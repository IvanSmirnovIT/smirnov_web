// Supabase Edge Function: submit-lead
// Принимает заявки из модального окна, главной страницы и конструктора ТЗ (contact.html),
// валидирует и санитизирует поля, сохраняет в public.project_leads и отправляет уведомление в Telegram.

const ALLOWED_ORIGINS = new Set([
  'https://smirnovbim.ru',
  'https://www.smirnovbim.ru',
  'https://ivansmirnovit.github.io'
]);

const MAX_BODY_BYTES = 32_768;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX_REQUESTS = 6;
const BURST_COOLDOWN_MS = 3_500;
const DEDUPE_TTL_MS = 90_000;

const ipBuckets = new Map<string, number[]>();
const recentLeads = new Map<string, { id: string; expiresAt: number }>();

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
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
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

function cleanText(v: unknown, maxLen = 500, multiline = false): string {
  let s = String(v ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  if (multiline) {
    s = s.replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{4,}/g, '\n\n\n');
  } else {
    s = s.replace(/\s+/g, ' ');
  }
  return s.trim().slice(0, maxLen);
}

function cleanSourceUrl(v: unknown, maxLen = 450): string {
  const s = cleanText(v, maxLen, false);
  if (!s) return '';
  if (/^(javascript|data|vbscript|file):/i.test(s)) return '';
  return s;
}

function isValidContact(contact: string): boolean {
  if (contact.length < 3 || contact.length > 200) return false;
  if (/<script|<\/|javascript:|onerror=|onload=/i.test(contact)) return false;

  const digitCount = (contact.match(/\d/g) || []).length;
  if (digitCount >= 5) return true; // Телефон / WhatsApp

  if (/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/i.test(contact)) return true; // Email
  if (/@[a-zA-Z0-9_]{3,32}/.test(contact)) return true; // @Telegram
  if (/(?:t\.me|telegram\.me|vk\.com|wa\.me)\/[a-zA-Z0-9_+.-]{3,}/i.test(contact)) return true;
  if (/^[a-zA-Z][a-zA-Z0-9_]{3,32}$/.test(contact)) return true; // Telegram ник без @

  // Осмысленная текстовая строка контакта (например: "Телеграм ivan_petrov")
  const alphaNumCount = (contact.match(/[a-zA-Zа-яА-ЯёЁ0-9]/g) || []).length;
  return alphaNumCount >= 5 && /[a-zA-Z0-9@]/.test(contact);
}

function getClientIp(req: Request): string {
  const cfIp = (req.headers.get('cf-connecting-ip') || '').trim();
  if (cfIp) return cfIp;
  const xff = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim();
  if (xff) return xff;
  return 'unknown';
}

function checkRateLimit(ip: string): 'ok' | 'burst' | 'window' {
  const now = Date.now();
  const prev = (ipBuckets.get(ip) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (prev.length >= RATE_MAX_REQUESTS) {
    ipBuckets.set(ip, prev);
    return 'window';
  }
  const lastTs = prev.length > 0 ? prev[prev.length - 1] : 0;
  if (lastTs && now - lastTs < BURST_COOLDOWN_MS) {
    ipBuckets.set(ip, prev);
    return 'burst';
  }
  prev.push(now);
  ipBuckets.set(ip, prev);

  if (ipBuckets.size > 500) {
    for (const [k, list] of ipBuckets.entries()) {
      const active = list.filter((ts) => now - ts < RATE_WINDOW_MS);
      if (active.length === 0) ipBuckets.delete(k);
      else ipBuckets.set(k, active);
    }
  }
  return 'ok';
}

async function computeFingerprint(parts: string[]): Promise<string> {
  const raw = new TextEncoder().encode(parts.join('|'));
  const digest = await crypto.subtle.digest('SHA-256', raw);
  return Array.from(new Uint8Array(digest))
    .slice(0, 16)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { status: 200, headers: corsHeaders(req) });
  }
  if (req.method !== 'POST') {
    return jsonRes(req, { ok: false, error: 'Метод не поддерживается.' }, 405);
  }

  const origin = (req.headers.get('origin') || '').trim();
  if (origin && !isOriginAllowed(origin)) {
    return jsonRes(req, { ok: false, error: 'Недопустимый источник запроса.' }, 403);
  }

  try {
    const contentLength = Number(req.headers.get('content-length') || 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
      return jsonRes(req, { ok: false, error: 'Слишком большой объём данных заявки.' }, 413);
    }

    const rawText = await req.text();
    if (new TextEncoder().encode(rawText).length > MAX_BODY_BYTES) {
      return jsonRes(req, { ok: false, error: 'Слишком большой объём данных заявки.' }, 413);
    }

    let body: Record<string, unknown>;
    try {
      const parsed = JSON.parse(rawText);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return jsonRes(req, { ok: false, error: 'Некорректный формат заявки.' }, 400);
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return jsonRes(req, { ok: false, error: 'Некорректный JSON в запросе.' }, 400);
    }

    // Антиспам honeypot (несколько стандартных ловушек)
    if (cleanText(body.companyWebsiteHp, 100) || cleanText(body.website, 100) || cleanText(body.hp, 100)) {
      return jsonRes(req, { ok: true, id: 'ignored', telegram_sent: false });
    }

    const clientName = cleanText(body.client_name, 180, false);
    const clientContact = cleanText(body.client_contact, 200, false);
    if (!isValidContact(clientContact)) {
      return jsonRes(req, {
        ok: false,
        error: 'Укажите корректный телефон, @Telegram или email для обратной связи.'
      }, 400);
    }

    const objType = cleanText(body.obj_type, 180, false);
    const note = cleanText(body.note, 2200, true);
    const ip = getClientIp(req);

    // Защита от случайного двойного клика (идемпотентность на 90 секунд)
    const now = Date.now();
    const fp = await computeFingerprint([ip, clientContact.toLowerCase(), objType, note.slice(0, 200)]);
    const cached = recentLeads.get(fp);
    if (cached && cached.expiresAt > now) {
      return jsonRes(req, { ok: true, id: cached.id, telegram_sent: false, deduplicated: true });
    }

    const rateState = checkRateLimit(ip);
    if (rateState !== 'ok') {
      return jsonRes(req, {
        ok: false,
        error: rateState === 'burst'
          ? 'Заявка уже обрабатывается. Подождите несколько секунд перед повторной отправкой.'
          : 'Слишком много отправок подряд. Пожалуйста, подождите несколько минут перед повторной заявкой.'
      }, 429);
    }

    const rawSections = Array.isArray(body.sections) ? body.sections : [];
    const seenSections = new Set<string>();
    const sections: string[] = [];
    for (const item of rawSections) {
      const s = cleanText(item, 120, false);
      if (s && !seenSections.has(s)) {
        seenSections.add(s);
        sections.push(s);
        if (sections.length >= 12) break;
      }
    }

    const payload = {
      status: 'new',
      client_name: clientName,
      client_contact: clientContact,
      obj_type: objType,
      sections,
      cad: cleanText(body.cad, 180, false),
      area: cleanText(body.area, 90, false),
      power: cleanText(body.power, 90, false),
      stage: cleanText(body.stage, 140, false),
      note,
      summary: cleanText(body.summary, 450, false),
      message: cleanText(body.message, 6000, true),
      source_url: cleanSourceUrl(body.source_url, 450)
    };

    const sbUrl = (Deno.env.get('SUPABASE_URL') || '').replace(/\/+$/, '');
    const sbKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '').trim();
    if (!sbUrl || !sbKey) {
      return jsonRes(req, { ok: false, error: 'Сервер приёма заявок временно не настроен.' }, 503);
    }

    let savedId = '';
    const dbRes = await fetch(`${sbUrl}/rest/v1/project_leads`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': sbKey,
        'Authorization': `Bearer ${sbKey}`,
        'Prefer': 'return=representation'
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000)
    });

    if (!dbRes.ok) {
      console.error('project_leads insert error status:', dbRes.status);
      return jsonRes(req, {
        ok: false,
        error: 'Не удалось сохранить заявку на сервере. Попробуйте ещё раз чуть позже.'
      }, 500);
    }

    try {
      const rows = await dbRes.json();
      savedId = Array.isArray(rows) && rows[0] ? String(rows[0].id || '') : '';
    } catch {
      savedId = '';
    }

    recentLeads.set(fp, { id: savedId, expiresAt: now + DEDUPE_TTL_MS });
    if (recentLeads.size > 300) {
      for (const [k, v] of recentLeads.entries()) {
        if (v.expiresAt <= now) recentLeads.delete(k);
      }
    }

    // Мгновенное уведомление в Telegram (не блокирует успешное сохранение в БД при сбое сети Telegram)
    const tgToken = (Deno.env.get('TELEGRAM_BOT_TOKEN') || '').trim();
    const tgChatId = (Deno.env.get('TELEGRAM_CHAT_ID') || '').trim();
    let telegramSent = false;

    if (tgToken && tgChatId) {
      const isQuick = !payload.cad && !payload.area && !payload.power && sections.length === 0;
      const tgText = [
        isQuick ? '⚡ Быстрая заявка с smirnovbim.ru' : '📩 Новая заявка (ТЗ) с smirnovbim.ru',
        '',
        `👤 Клиент: ${payload.client_name || 'Не указано'}`,
        `📞 Контакт: ${payload.client_contact}`,
        payload.obj_type ? `🏗 Объект: ${payload.obj_type}` : '',
        sections.length ? `⚡ Разделы: ${sections.join(', ')}` : '',
        (payload.area || payload.power) ? `📐 Площадь: ${payload.area || 'уточняется'} · Мощность: ${payload.power || 'по ТУ'}` : '',
        payload.cad ? `💻 Среда: ${payload.cad}` : '',
        payload.stage ? `📌 Стадия / формат: ${payload.stage}` : '',
        payload.summary ? `🎯 Вектор: ${payload.summary}` : '',
        payload.note ? `📝 Задачи: ${payload.note}` : '',
        payload.source_url ? `🔗 Страница: ${payload.source_url}` : '',
        savedId ? `\nID: ${savedId.slice(0, 8)}` : ''
      ].filter(Boolean).join('\n').slice(0, 3900);

      try {
        const tgRes = await fetch(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: tgChatId,
            text: tgText,
            disable_web_page_preview: true
          }),
          signal: AbortSignal.timeout(6000)
        });
        telegramSent = tgRes.ok;
      } catch (tgErr) {
        console.error('Telegram notification failed:', tgErr instanceof Error ? tgErr.message : 'unknown');
      }
    }

    return jsonRes(req, { ok: true, id: savedId, telegram_sent: telegramSent });
  } catch (e) {
    console.error('submit-lead unhandled error:', e instanceof Error ? e.message : 'unknown');
    return jsonRes(req, { ok: false, error: 'Временная ошибка сервера при отправке заявки.' }, 500);
  }
});
