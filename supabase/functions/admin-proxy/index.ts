// Supabase Edge Function: admin-proxy
// Безопасный серверный прокси для разделов «Заявки» и «Пользователи» в admin.html.
// Проверяет права администратора по GitHub Token (права push в IvanSmirnovIT/smirnov_web)
// и обращается к Supabase от имени серверного SUPABASE_SERVICE_ROLE_KEY (без передачи ключа в браузер).

const ALLOWED_REPO = 'IvanSmirnovIT/smirnov_web';
const ALLOWED_ORIGINS = new Set([
  'https://smirnovbim.ru',
  'https://www.smirnovbim.ru',
  'https://ivansmirnovit.github.io'
]);

const TOKEN_CACHE_TTL_MS = 5 * 60 * 1000;
const verifiedTokens = new Map<string, number>();

function resolveCorsOrigin(req: Request): string {
  const origin = (req.headers.get('origin') || '').trim();
  if (!origin) return 'https://smirnovbim.ru';
  if (ALLOWED_ORIGINS.has(origin)) return origin;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return origin;
  return 'https://smirnovbim.ru';
}

function corsHeaders(req: Request): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': resolveCorsOrigin(req),
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-github-token',
    'Vary': 'Origin'
  };
}

function jsonRes(req: Request, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), 'Content-Type': 'application/json; charset=utf-8' }
  });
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
  if (cleanToken.length < 10 || cleanToken.length > 300) return false;

  const hash = await sha256Hex(cleanToken);
  const now = Date.now();
  const cachedUntil = verifiedTokens.get(hash);
  if (cachedUntil && cachedUntil > now) return true;

  try {
    const ghRes = await fetch(`https://api.github.com/repos/${ALLOWED_REPO}`, {
      headers: {
        'Accept': 'application/vnd.github+json',
        'Authorization': `Bearer ${cleanToken}`,
        'User-Agent': 'smirnovbim-admin-proxy'
      }
    });
    if (!ghRes.ok) return false;
    const repo = await ghRes.json();
    const canPush = Boolean(repo && repo.permissions && repo.permissions.push === true);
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

function isAllowedAdminRequest(method: string, path: string): boolean {
  if (!path || !path.startsWith('/') || path.includes('..') || path.includes('\r') || path.includes('\n')) {
    return false;
  }
  const m = method.toUpperCase();
  if (m === 'GET') {
    return (
      /^\/rest\/v1\/project_leads(\?[\w=&.*,%-]+)?$/.test(path) ||
      /^\/rest\/v1\/course_progress(\?[\w=&.*,%-]+)?$/.test(path) ||
      /^\/rest\/v1\/enrollments(\?[\w=&.*,%-]+)?$/.test(path) ||
      /^\/auth\/v1\/admin\/users(\?page=\d+&per_page=\d+)?$/.test(path)
    );
  }
  if (m === 'PATCH' || m === 'DELETE') {
    if (/^\/rest\/v1\/project_leads\?id=eq\.[0-9a-fA-F-]{36}$/.test(path)) return true;
  }
  if (m === 'PUT' || m === 'DELETE') {
    if (/^\/auth\/v1\/admin\/users\/[0-9a-fA-F-]{36}$/.test(path)) return true;
  }
  return false;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders(req) });
  }
  if (req.method !== 'POST') {
    return jsonRes(req, { error: 'Метод не поддерживается.' }, 405);
  }

  const ghToken = (req.headers.get('x-github-token') || '').trim();
  if (!ghToken) {
    return jsonRes(req, { error: 'Отсутствует токен администратора.' }, 401);
  }

  let reqData: { path?: unknown; method?: unknown; body?: unknown };
  try {
    reqData = await req.json();
  } catch {
    return jsonRes(req, { error: 'Некорректный JSON запроса.' }, 400);
  }

  const targetPath = String(reqData.path || '').trim();
  const targetMethod = String(reqData.method || 'GET').trim().toUpperCase();

  if (!isAllowedAdminRequest(targetMethod, targetPath)) {
    return jsonRes(req, { error: 'Запрошенный маршрут администратора не разрешён.' }, 403);
  }

  const isAdmin = await verifyGitHubAdmin(ghToken);
  if (!isAdmin) {
    return jsonRes(req, { error: 'Нет прав записи в репозиторий. Проверьте GitHub Token.' }, 403);
  }

  const sbUrl = (Deno.env.get('SUPABASE_URL') || '').replace(/\/+$/, '');
  const sbKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  if (!sbUrl || !sbKey) {
    return jsonRes(req, { error: 'Серверная конфигурация Supabase не задана.' }, 500);
  }

  try {
    const headers: Record<string, string> = {
      'apikey': sbKey,
      'Authorization': `Bearer ${sbKey}`
    };
    let forwardBody: string | undefined;
    if (reqData.body !== undefined && targetMethod !== 'GET' && targetMethod !== 'HEAD') {
      headers['Content-Type'] = 'application/json';
      forwardBody = typeof reqData.body === 'string' ? reqData.body : JSON.stringify(reqData.body);
    }

    const upstream = await fetch(sbUrl + targetPath, {
      method: targetMethod,
      headers,
      body: forwardBody
    });

    if (upstream.status === 204) {
      return new Response(null, { status: 204, headers: corsHeaders(req) });
    }

    const text = await upstream.text();
    return new Response(text, {
      status: upstream.status,
      headers: {
        ...corsHeaders(req),
        'Content-Type': upstream.headers.get('content-type') || 'application/json; charset=utf-8'
      }
    });
  } catch (err) {
    console.error('admin-proxy upstream error:', err);
    return jsonRes(req, { error: 'Временная ошибка при обращении к базе Supabase.' }, 502);
  }
});
