// Supabase Edge Function: admin-proxy
// Безопасный серверный прокси для разделов «Заявки» и «Пользователи» в admin.html.
// Проверяет права администратора по GitHub Token (право push в IvanSmirnovIT/smirnov_web)
// и обращается к Supabase от имени серверного SUPABASE_SERVICE_ROLE_KEY (без передачи секретного ключа в браузер).

const ALLOWED_REPO = 'IvanSmirnovIT/smirnov_web';
const ALLOWED_ORIGINS = new Set([
  'https://smirnovbim.ru',
  'https://www.smirnovbim.ru',
  'https://ivansmirnovit.github.io'
]);

const MAX_BODY_BYTES = 32_768;
const TOKEN_CACHE_TTL_MS = 5 * 60 * 1000;
const AUTH_FAIL_WINDOW_MS = 10 * 60 * 1000;
const AUTH_FAIL_MAX = 12;

const verifiedTokens = new Map<string, number>();
const failedAuthBuckets = new Map<string, number[]>();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_LEAD_STATUSES = new Set(['new', 'in_progress', 'done', 'archived']);
const SAFE_QUERY_KEY_RE = /^[a-z_][a-z0-9_]{0,40}$/i;
const SAFE_QUERY_VAL_RE = /^[\w.*(),:=%+\-\s]{0,240}$/;

function isOriginAllowed(origin: string): boolean {
  if (!origin) return true;
  if (ALLOWED_ORIGINS.has(origin)) return true;
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
}

function resolveCorsOrigin(req: Request): string {
  const origin = (req.headers.get('origin') || '').trim();
  if (origin && isOriginAllowed(origin)) return origin;
  return 'https://smirnovbim.ru';
}

function corsHeaders(req: Request): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': resolveCorsOrigin(req),
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-github-token, prefer',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
}

function jsonRes(req: Request, body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders(req),
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

function getClientIp(req: Request): string {
  const cfIp = (req.headers.get('cf-connecting-ip') || '').trim();
  if (cfIp) return cfIp;
  const xff = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim();
  if (xff) return xff;
  return 'unknown';
}

function isAuthRateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (failedAuthBuckets.get(ip) || []).filter((ts) => now - ts < AUTH_FAIL_WINDOW_MS);
  failedAuthBuckets.set(ip, recent);
  return recent.length >= AUTH_FAIL_MAX;
}

function recordAuthFailure(ip: string): void {
  const now = Date.now();
  const recent = (failedAuthBuckets.get(ip) || []).filter((ts) => now - ts < AUTH_FAIL_WINDOW_MS);
  recent.push(now);
  failedAuthBuckets.set(ip, recent);
  if (failedAuthBuckets.size > 300) {
    for (const [k, list] of failedAuthBuckets.entries()) {
      const active = list.filter((ts) => now - ts < AUTH_FAIL_WINDOW_MS);
      if (active.length === 0) failedAuthBuckets.delete(k);
      else failedAuthBuckets.set(k, active);
    }
  }
}

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const hashBuf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function verifyGitHubAdmin(token: string): Promise<boolean> {
  const cleanToken = token.trim();
  if (cleanToken.length < 15 || cleanToken.length > 300 || /[\s\r\n\0]/.test(cleanToken)) {
    return false;
  }

  const hash = await sha256Hex(cleanToken);
  const now = Date.now();
  const cachedUntil = verifiedTokens.get(hash);
  if (cachedUntil && cachedUntil > now) return true;

  try {
    const ghRes = await fetch(`https://api.github.com/repos/${ALLOWED_REPO}`, {
      headers: {
        'Accept': 'application/vnd.github+json',
        'Authorization': `Bearer ${cleanToken}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'smirnovbim-admin-proxy'
      },
      signal: AbortSignal.timeout(7000)
    });
    if (!ghRes.ok) return false;
    const repo = await ghRes.json();
    const sameRepo = String(repo?.full_name || '').toLowerCase() === ALLOWED_REPO.toLowerCase();
    const perms = repo && typeof repo.permissions === 'object' ? repo.permissions : null;
    const canPush = Boolean(sameRepo && perms && (perms.push === true || perms.admin === true || perms.maintain === true));
    if (canPush) {
      verifiedTokens.set(hash, now + TOKEN_CACHE_TTL_MS);
      if (verifiedTokens.size > 100) {
        for (const [k, exp] of verifiedTokens.entries()) {
          if (exp <= now) verifiedTokens.delete(k);
        }
      }
    }
    return canPush;
  } catch {
    return false;
  }
}

function stripControlChars(v: unknown, maxLen: number): string {
  return String(v ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
}

function validateSafeQuery(search: string, allowedKeys: Set<string>): boolean {
  if (!search) return true;
  const params = new URLSearchParams(search);
  for (const [k, v] of params.entries()) {
    if (!SAFE_QUERY_KEY_RE.test(k) || !allowedKeys.has(k)) return false;
    if (!SAFE_QUERY_VAL_RE.test(v) || v.includes('..') || /[\r\n\0]/.test(v)) return false;
  }
  return true;
}

interface ValidatedTarget {
  ok: boolean;
  error?: string;
  status?: number;
  method?: string;
  normalizedPath?: string;
  sanitizedBody?: string;
  preferRepresentation?: boolean;
}

function validateAdminTarget(rawMethod: string, rawPath: string, rawBody: unknown): ValidatedTarget {
  if (!rawPath || !rawPath.startsWith('/') || rawPath.startsWith('//')) {
    return { ok: false, error: 'Некорректный путь запроса.', status: 400 };
  }
  if (/(\.\.|%2e|%2f|%5c|[\r\n\0\\@])/i.test(rawPath)) {
    return { ok: false, error: 'Недопустимые символы в маршруте запроса.', status: 403 };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawPath, 'https://internal.supabase.local');
  } catch {
    return { ok: false, error: 'Некорректный URL маршрута.', status: 400 };
  }
  if (parsed.origin !== 'https://internal.supabase.local') {
    return { ok: false, error: 'Недопустимый маршрут.', status: 403 };
  }

  const method = rawMethod.toUpperCase();
  const pathname = parsed.pathname;
  const search = parsed.search;

  // 1. Чтение списков из таблиц REST API
  if (method === 'GET') {
    if (pathname === '/rest/v1/project_leads') {
      const allowed = new Set(['select', 'order', 'limit', 'offset', 'status', 'id', 'created_at', 'obj_type', 'client_contact', 'or']);
      if (!validateSafeQuery(search, allowed)) {
        return { ok: false, error: 'Недопустимые параметры фильтрации заявок.', status: 400 };
      }
      return { ok: true, method, normalizedPath: pathname + search };
    }
    if (pathname === '/rest/v1/course_progress') {
      const allowed = new Set(['select', 'order', 'limit', 'offset', 'user_id', 'course_id', 'lesson_num']);
      if (!validateSafeQuery(search, allowed)) {
        return { ok: false, error: 'Недопустимые параметры запроса прогресса.', status: 400 };
      }
      return { ok: true, method, normalizedPath: pathname + search };
    }
    if (pathname === '/rest/v1/enrollments') {
      const allowed = new Set(['select', 'order', 'limit', 'offset', 'user_id', 'course_id', 'status']);
      if (!validateSafeQuery(search, allowed)) {
        return { ok: false, error: 'Недопустимые параметры запроса доступов.', status: 400 };
      }
      return { ok: true, method, normalizedPath: pathname + search };
    }
    if (pathname === '/auth/v1/admin/users') {
      const allowed = new Set(['page', 'per_page']);
      if (!validateSafeQuery(search, allowed)) {
        return { ok: false, error: 'Недопустимые параметры пагинации пользователей.', status: 400 };
      }
      return { ok: true, method, normalizedPath: pathname + search };
    }
    const singleUserMatch = pathname.match(/^\/auth\/v1\/admin\/users\/([0-9a-fA-F-]{36})$/);
    if (singleUserMatch && UUID_RE.test(singleUserMatch[1]) && !search) {
      return { ok: true, method, normalizedPath: pathname };
    }
    return { ok: false, error: 'Запрошенный маршрут чтения не разрешён.', status: 403 };
  }

  // 2. Обновление статуса / заметки заявки project_leads
  if (method === 'PATCH' && pathname === '/rest/v1/project_leads') {
    const params = new URLSearchParams(search);
    const idParam = params.get('id') || '';
    const uuid = idParam.startsWith('eq.') ? idParam.slice(3) : '';
    if ([...params.keys()].length !== 1 || !UUID_RE.test(uuid)) {
      return { ok: false, error: 'Для обновления заявки требуется точный параметр id=eq.<uuid>.', status: 400 };
    }

    let bodyObj: Record<string, unknown>;
    try {
      const parsedBody = typeof rawBody === 'string' ? JSON.parse(rawBody) : rawBody;
      if (!parsedBody || typeof parsedBody !== 'object' || Array.isArray(parsedBody)) {
        return { ok: false, error: 'Тело обновления заявки должно быть JSON-объектом.', status: 400 };
      }
      bodyObj = parsedBody as Record<string, unknown>;
    } catch {
      return { ok: false, error: 'Некорректный JSON тела обновления заявки.', status: 400 };
    }

    const cleanPatch: Record<string, unknown> = {};
    if (bodyObj.status !== undefined) {
      const st = String(bodyObj.status || '').trim();
      if (!VALID_LEAD_STATUSES.has(st)) {
        return { ok: false, error: 'Недопустимый статус заявки (ожидается new, in_progress, done или archived).', status: 400 };
      }
      cleanPatch.status = st;
    }
    if (bodyObj.note !== undefined) {
      cleanPatch.note = stripControlChars(bodyObj.note, 2500);
    }
    if (bodyObj.summary !== undefined) {
      cleanPatch.summary = stripControlChars(bodyObj.summary, 500);
    }
    if (Object.keys(cleanPatch).length === 0) {
      return { ok: false, error: 'Не переданы разрешённые поля для обновления заявки.', status: 400 };
    }

    return {
      ok: true,
      method,
      normalizedPath: `/rest/v1/project_leads?id=eq.${uuid}`,
      sanitizedBody: JSON.stringify(cleanPatch),
      preferRepresentation: true
    };
  }

  // 3. Удаление заявки project_leads
  if (method === 'DELETE' && pathname === '/rest/v1/project_leads') {
    const params = new URLSearchParams(search);
    const idParam = params.get('id') || '';
    const uuid = idParam.startsWith('eq.') ? idParam.slice(3) : '';
    if ([...params.keys()].length !== 1 || !UUID_RE.test(uuid)) {
      return { ok: false, error: 'Для удаления заявки требуется точный параметр id=eq.<uuid>.', status: 400 };
    }
    return {
      ok: true,
      method,
      normalizedPath: `/rest/v1/project_leads?id=eq.${uuid}`
    };
  }

  // 4. Управление пользователями Supabase Auth Admin API
  const userMatch = pathname.match(/^\/auth\/v1\/admin\/users\/([0-9a-fA-F-]{36})$/);
  if (userMatch && UUID_RE.test(userMatch[1]) && !search) {
    const userId = userMatch[1];
    if (method === 'DELETE') {
      return { ok: true, method, normalizedPath: `/auth/v1/admin/users/${userId}` };
    }
    if (method === 'PUT') {
      let bodyObj: Record<string, unknown>;
      try {
        const parsedBody = typeof rawBody === 'string' ? JSON.parse(rawBody) : rawBody;
        if (!parsedBody || typeof parsedBody !== 'object' || Array.isArray(parsedBody)) {
          return { ok: false, error: 'Тело обновления пользователя должно быть JSON-объектом.', status: 400 };
        }
        bodyObj = parsedBody as Record<string, unknown>;
      } catch {
        return { ok: false, error: 'Некорректный JSON тела обновления пользователя.', status: 400 };
      }

      const cleanUserPatch: Record<string, unknown> = {};
      if (bodyObj.password !== undefined) {
        const pwd = String(bodyObj.password || '');
        if (pwd.length < 6 || pwd.length > 128) {
          return { ok: false, error: 'Пароль должен содержать от 6 до 128 символов.', status: 400 };
        }
        cleanUserPatch.password = pwd;
      }
      if (bodyObj.user_metadata !== undefined) {
        if (!bodyObj.user_metadata || typeof bodyObj.user_metadata !== 'object' || Array.isArray(bodyObj.user_metadata)) {
          return { ok: false, error: 'Поле user_metadata должно быть объектом.', status: 400 };
        }
        cleanUserPatch.user_metadata = bodyObj.user_metadata;
      }
      if (typeof bodyObj.email_confirm === 'boolean') {
        cleanUserPatch.email_confirm = bodyObj.email_confirm;
      }
      if (typeof bodyObj.ban_duration === 'string') {
        cleanUserPatch.ban_duration = stripControlChars(bodyObj.ban_duration, 32);
      }
      if (Object.keys(cleanUserPatch).length === 0) {
        return { ok: false, error: 'Не указаны разрешённые поля для обновления пользователя.', status: 400 };
      }

      return {
        ok: true,
        method,
        normalizedPath: `/auth/v1/admin/users/${userId}`,
        sanitizedBody: JSON.stringify(cleanUserPatch)
      };
    }
  }

  return { ok: false, error: 'Запрошенный маршрут администратора не разрешён.', status: 403 };
}

function sanitizeUpstreamError(status: number, rawText: string): string {
  try {
    const parsed = JSON.parse(rawText);
    const candidate = String(
      parsed?.msg || parsed?.message || parsed?.error_description || parsed?.error || ''
    ).trim();
    if (candidate && !/sb_secret_|service_role|eyJ[a-zA-Z0-9_-]{10,}|postgres:\/\//i.test(candidate)) {
      return candidate.slice(0, 280);
    }
  } catch {
    // ignore non-JSON upstream errors
  }
  if (status === 404) return 'Запрошенный объект не найден.';
  if (status === 422) return 'Некорректные параметры операции.';
  return `Ошибка выполнения операции в базе данных (${status}).`;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { status: 200, headers: corsHeaders(req) });
  }
  if (req.method !== 'POST') {
    return jsonRes(req, { error: 'Метод не поддерживается.' }, 405);
  }

  const origin = (req.headers.get('origin') || '').trim();
  if (origin && !isOriginAllowed(origin)) {
    return jsonRes(req, { error: 'Недопустимый источник запроса.' }, 403);
  }

  const ip = getClientIp(req);
  if (isAuthRateLimited(ip)) {
    return jsonRes(req, { error: 'Слишком много неуспешных попыток авторизации. Подождите 10 минут.' }, 429);
  }

  const ghToken = (req.headers.get('x-github-token') || '').trim();
  if (!ghToken) {
    return jsonRes(req, { error: 'Отсутствует токен администратора.' }, 401);
  }

  const contentLength = Number(req.headers.get('content-length') || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return jsonRes(req, { error: 'Слишком большой размер запроса.' }, 413);
  }

  let rawPayloadText = '';
  try {
    rawPayloadText = await req.text();
  } catch {
    return jsonRes(req, { error: 'Не удалось прочитать тело запроса.' }, 400);
  }
  if (new TextEncoder().encode(rawPayloadText).length > MAX_BODY_BYTES) {
    return jsonRes(req, { error: 'Слишком большой размер запроса.' }, 413);
  }

  let reqData: { action?: unknown; path?: unknown; method?: unknown; body?: unknown; status?: unknown; id?: unknown; note?: unknown; limit?: unknown };
  try {
    const parsed = JSON.parse(rawPayloadText);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return jsonRes(req, { error: 'Ожидался JSON-объект запроса.' }, 400);
    }
    reqData = parsed;
  } catch {
    return jsonRes(req, { error: 'Некорректный JSON запроса.' }, 400);
  }

  const isAdmin = await verifyGitHubAdmin(ghToken);
  if (!isAdmin) {
    recordAuthFailure(ip);
    return jsonRes(req, { error: 'Нет прав записи в репозиторий. Проверьте GitHub Token.' }, 403);
  }

  const sbUrl = (Deno.env.get('SUPABASE_URL') || '').replace(/\/+$/, '');
  const sbKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '').trim();
  if (!sbUrl || !sbKey) {
    return jsonRes(req, { error: 'Серверная конфигурация Supabase не задана.' }, 500);
  }

  const action = typeof reqData.action === 'string' ? reqData.action.trim() : '';
  if (action === 'health' || action === 'ping') {
    return jsonRes(req, {
      ok: true,
      service: 'admin-proxy',
      repo: ALLOWED_REPO,
      supabase_configured: true
    });
  }

  // Поддержка как прямого REST-маршрута { path, method, body }, так и именованных действий action
  let targetPath = String(reqData.path || '').trim();
  let targetMethod = String(reqData.method || 'GET').trim().toUpperCase();
  let targetBody: unknown = reqData.body;

  if (!targetPath && action) {
    if (action === 'leads.list') {
      const lim = Math.min(500, Math.max(1, Number(reqData.limit) || 250));
      const st = typeof reqData.status === 'string' && VALID_LEAD_STATUSES.has(reqData.status) ? `&status=eq.${reqData.status}` : '';
      targetPath = `/rest/v1/project_leads?select=*&order=created_at.desc&limit=${lim}${st}`;
      targetMethod = 'GET';
    } else if (action === 'leads.update') {
      const id = String(reqData.id || '').trim();
      targetPath = `/rest/v1/project_leads?id=eq.${id}`;
      targetMethod = 'PATCH';
      targetBody = {
        ...(reqData.status !== undefined ? { status: reqData.status } : {}),
        ...(reqData.note !== undefined ? { note: reqData.note } : {})
      };
    } else if (action === 'leads.delete') {
      const id = String(reqData.id || '').trim();
      targetPath = `/rest/v1/project_leads?id=eq.${id}`;
      targetMethod = 'DELETE';
    }
  }

  const validated = validateAdminTarget(targetMethod, targetPath, targetBody);
  if (!validated.ok || !validated.normalizedPath || !validated.method) {
    return jsonRes(req, { error: validated.error || 'Маршрут не разрешён.' }, validated.status || 403);
  }

  try {
    const headers: Record<string, string> = {
      'apikey': sbKey,
      'Authorization': `Bearer ${sbKey}`
    };
    if (validated.preferRepresentation) {
      headers['Prefer'] = 'return=representation';
    }
    if (validated.sanitizedBody !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    const upstream = await fetch(sbUrl + validated.normalizedPath, {
      method: validated.method,
      headers,
      body: validated.sanitizedBody,
      signal: AbortSignal.timeout(10000)
    });

    if (upstream.status === 204) {
      return new Response(null, { status: 204, headers: corsHeaders(req) });
    }

    const text = await upstream.text();
    if (!upstream.ok) {
      return jsonRes(req, { error: sanitizeUpstreamError(upstream.status, text) }, upstream.status);
    }

    return new Response(text, {
      status: upstream.status,
      headers: {
        ...corsHeaders(req),
        'Content-Type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
        'Cache-Control': 'no-store'
      }
    });
  } catch (err) {
    console.error('admin-proxy upstream error:', err instanceof Error ? err.message : 'unknown');
    return jsonRes(req, { error: 'Временная ошибка соединения с базой данных Supabase.' }, 502);
  }
});
