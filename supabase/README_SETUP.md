# Настройка и безопасность серверной части Supabase (`smirnovbim.ru`)

Документация по развёртыванию таблиц PostgreSQL, RLS-политик и серверных Edge Functions для приёма заявок/ТЗ, личного кабинета обучения и админ-панели портала **smirnovbim.ru** (проект Supabase: `jpokxqmxkqhkiikwrjgv`).

> **Правило безопасности (`AGENTS.md`):** В репозитории хранится только публичный ключ `sb_publishable_...` в `assets/auth-config.js`. Секретные ключи `SUPABASE_SERVICE_ROLE_KEY` (`sb_secret_...`), `TELEGRAM_BOT_TOKEN` и GitHub Personal Access Token **никогда не коммитятся** в код — они задаются только в секретах окружения Supabase Edge Functions и локальном хранилище браузера администратора.

---

## Шаг 1. Инициализация таблиц и RLS-политик в PostgreSQL

1. Откройте [Supabase Dashboard](https://supabase.com/dashboard) → проект `jpokxqmxkqhkiikwrjgv`.
2. Перейдите в **SQL Editor → New query**.
3. Последовательно выполните оба идемпотентных скрипта (их безопасно запускать повторно при обновлениях):
   - `supabase/project_leads.sql` — таблица заявок и ТЗ `public.project_leads`, индексы по дате и статусу, строгие права `INSERT`-only.
   - `supabase/security_hardening.sql` — таблицы `public.course_progress` и `public.enrollments`, оптимизированные RLS-политики `((select auth.uid()) = user_id)` и отзыв лишних привилегий у публичных ролей.

### Модель разграничения доступа (Defense-in-Depth)
- **`public.project_leads`**: у ролей `anon` и `authenticated` полностью отозваны права `SELECT`, `UPDATE`, `DELETE`, `TRUNCATE`. Разрешён только `INSERT` со статусом `'new'`, обязательным контактом (3–200 символов) и ограничением длины всех полей. Чтение, смена статуса и удаление заявок выполняются только на сервере через роль `service_role`.
- **`public.course_progress` и `public.enrollments`**: доступны только роли `authenticated` строго в пределах собственного `auth.uid()`.

---

## Шаг 2. Развёртывание Edge Function `submit-lead` (приём заявок + Telegram)

Функция `supabase/functions/submit-lead/index.ts` принимает заявки из быстрых модальных форм и 7-шагового конструктора ТЗ (`contact.html`), проверяет Origin, лимит размера тела (32 КБ), honeypot-ловушки, идемпотентность (защиту от двойного клика на 90 с) и частоту запросов по IP, сохраняет запись в `public.project_leads` и отправляет уведомление в Telegram.

1. Создайте бота через `@BotFather` в Telegram и получите `TELEGRAM_BOT_TOKEN`, а также определите свой `TELEGRAM_CHAT_ID`.
2. Привяжите проект и задеплойте функцию через Supabase CLI:
   ```powershell
   npx supabase login
   npx supabase link --project-ref jpokxqmxkqhkiikwrjgv
   npx supabase secrets set TELEGRAM_BOT_TOKEN="ВАШ_ТОКЕН_БОТА" TELEGRAM_CHAT_ID="ВАШ_CHAT_ID"
   npx supabase functions deploy submit-lead --no-verify-jwt
   ```
   *(Системные переменные `SUPABASE_URL` и `SUPABASE_SERVICE_ROLE_KEY` доступны внутри среды Supabase Edge Functions автоматически.)*

---

## Шаг 3. Развёртывание Edge Function `admin-proxy` (админ-панель без утечки ключей)

Функция `supabase/functions/admin-proxy/index.ts` обслуживает вкладки **«Заявки»** и **«Пользователи»** в `admin.html`:
- Проверяет заголовок `X-GitHub-Token` через GitHub API на наличие права записи (`permissions.push === true`) в репозиторий `IvanSmirnovIT/smirnov_web` (с кэшированием SHA-256 хеша токена на 5 минут и защитой от перебора по IP).
- Пропускает только строго верифицированный белый список маршрутов и полей, обращаясь к БД и Supabase Auth Admin API с серверным `SUPABASE_SERVICE_ROLE_KEY`.

Развёртывание:
```powershell
npx supabase functions deploy admin-proxy --no-verify-jwt
```

### Контракт запросов `POST /functions/v1/admin-proxy`
Заголовки:
- `Content-Type: application/json`
- `apikey: <publishable_key>`
- `Authorization: Bearer <publishable_key>`
- `X-GitHub-Token: <github_pat_with_repo_push>`

Поддерживаемые форматы тела JSON:
1. **Маршрутный формат (`{ path, method, body }`)** — основной контракт `assets/admin.js`:
   - `GET /rest/v1/project_leads?select=*&order=created_at.desc&limit=300` (поддерживаются `select`, `order`, `limit`, `offset`, `status`, `id`, `created_at`, `obj_type`, `client_contact`, `or`).
   - `PATCH /rest/v1/project_leads?id=eq.<uuid>` с телом `{ status: "new" | "in_progress" | "done" | "archived", note?, summary? }` (возвращает обновлённую запись).
   - `DELETE /rest/v1/project_leads?id=eq.<uuid>`.
   - `GET /rest/v1/course_progress?...` и `GET /rest/v1/enrollments?...`.
   - `GET /auth/v1/admin/users?page=<n>&per_page=<n>`, а также `GET`, `PUT`, `DELETE /auth/v1/admin/users/<uuid>`.
2. **Именованные действия (`{ action, ... }`)**:
   - `{ "action": "health" }` — проверка связи с `admin-proxy` и серверной конфигурацией Supabase.
   - `{ "action": "leads.list", "status": "new", "limit": 250 }`
   - `{ "action": "leads.update", "id": "<uuid>", "status": "in_progress" }`
   - `{ "action": "leads.delete", "id": "<uuid>" }`

Все ошибки возвращаются в едином безопасном формате `{ "error": "Понятное описание без утечки внутренних деталей" }`.
