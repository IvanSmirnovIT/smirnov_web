# Настройка бэкенда заявок в Supabase (smirnovbim.ru)

## Шаг 1. Создать таблицу `project_leads` (1 минута)
1. Откройте [Supabase Dashboard](https://supabase.com/dashboard) → ваш проект (`jpokxqmxkqhkiikwrjgv`).
2. Перейдите в **SQL Editor → New query**.
3. Скопируйте содержимое файла `supabase/project_leads.sql` и нажмите **Run**.

После этого заявки с `contact.html` уже начнут сохраняться в таблицу `project_leads` и отображаться во вкладке **«📋 Заявки»** в `admin.html`.

## Шаг 2. Включить мгновенные уведомления в Telegram (по желанию, 3 минуты)
1. Создайте бота у `@BotFather` в Telegram (`/newbot`) и получите `TELEGRAM_BOT_TOKEN`.
2. Узнайте свой `TELEGRAM_CHAT_ID` (например, написав боту `@userinfobot` или своему новому боту и открыв `https://api.telegram.org/bot<TOKEN>/getUpdates`).
3. Разверните Edge Function `supabase/functions/submit-lead/index.ts` через Supabase CLI:
   ```powershell
   npx supabase login
   npx supabase link --project-ref jpokxqmxkqhkiikwrjgv
   npx supabase secrets set TELEGRAM_BOT_TOKEN="ВАШ_ТОКЕН" TELEGRAM_CHAT_ID="ВАШ_CHAT_ID"
   npx supabase functions deploy submit-lead --no-verify-jwt
   ```
После этого каждая новая заявка с сайта будет одновременно:
- сохраняться в PostgreSQL (`project_leads`) с отображением в админке;
- мгновенно прилетать вам в Telegram.
