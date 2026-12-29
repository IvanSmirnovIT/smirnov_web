// Supabase Edge Function: submit-lead
// Принимает заявки из модального окна, главной страницы и конструктора ТЗ (contact.html),
// сохраняет в public.project_leads и отправляет уведомление в Telegram.

const ALLOWED_ORIGINS = new Set([
  'https://smirnovbim.ru',
  'https://www.smirnovbim.ru',
  'https://ivansmirnovit.github.io'
]);

const MAX_BODY_BYTES = 32_768;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX_REQUESTS = 6;
const ipBuckets = new Map<string, number[]>();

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
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Vary': 'Origin'
  };
}

function jsonRes(req: Request, body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), 'Content-Type': 'application/json; charset=utf-8' }
  });
}

function clean(v: unknown, maxLen = 500): string {
  return String(v ?? '').trim().slice(0, maxLen);
}

function getClientIp(req: Request): string {
  const cfIp = (req.headers.get('cf-connecting-ip') || '').trim();
  if (cfIp) return cfIp;
  const xff = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim();
  if (xff) return xff;
  return 'unknown';
}

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const prev = (ipBuckets.get(ip) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (prev.length >= RATE_MAX_REQUESTS) {
    ipBuckets.set(ip, prev);
    return true;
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
  return false;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders(req) });
  }
  if (req.method !== 'POST') {
    return jsonRes(req, { ok: false, error: 'Метод не поддерживается.' }, 405);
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

    // Антиспам honeypot
    if (clean(body.companyWebsiteHp, 100)) {
      return jsonRes(req, { ok: true, id: 'ignored', telegram_sent: false });
    }

    const ip = getClientIp(req);
    if (isRateLimited(ip)) {
      return jsonRes(req, {
        ok: false,
        error: 'Слишком много отправок подряд. Пожалуйста, подождите несколько минут перед повторной заявкой.'
      }, 429);
    }

    const clientName = clean(body.client_name, 180);
    const clientContact = clean(body.client_contact, 200);
    if (clientContact.length < 3) {
      return jsonRes(req, { ok: false, error: 'Укажите телефон, @Telegram или email для связи.' }, 400);
    }

    const sections = Array.isArray(body.sections)
      ? body.sections.map((s: unknown) => clean(s, 120)).filter(Boolean).slice(0, 12)
      : [];

    const payload = {
      status: 'new',
      client_name: clientName,
      client_contact: clientContact,
      obj_type: clean(body.obj_type, 180),
      sections,
      cad: clean(body.cad, 180),
      area: clean(body.area, 90),
      power: clean(body.power, 90),
      stage: clean(body.stage, 140),
      note: clean(body.note, 2200),
      summary: clean(body.summary, 450),
      message: clean(body.message, 6000),
      source_url: clean(body.source_url, 450)
    };

    const sbUrl = Deno.env.get('SUPABASE_URL') || '';
    const sbKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
    let savedId = '';

    if (sbUrl && sbKey) {
      const dbRes = await fetch(`${sbUrl.replace(/\/+$/, '')}/rest/v1/project_leads`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': sbKey,
          'Authorization': `Bearer ${sbKey}`,
          'Prefer': 'return=representation'
        },
        body: JSON.stringify(payload)
      });
      if (!dbRes.ok) {
        const errTxt = await dbRes.text();
        console.error('project_leads insert error:', dbRes.status, errTxt);
        return jsonRes(req, { ok: false, error: 'Не удалось сохранить заявку. Попробуйте ещё раз чуть позже.' }, 500);
      }
      const rows = await dbRes.json();
      savedId = Array.isArray(rows) && rows[0] ? String(rows[0].id || '') : '';
    }

    // Мгновенное уведомление в Telegram
    const tgToken = Deno.env.get('TELEGRAM_BOT_TOKEN') || '';
    const tgChatId = Deno.env.get('TELEGRAM_CHAT_ID') || '';
    let telegramSent = false;

    if (tgToken && tgChatId) {
      const isQuick = !payload.cad && !payload.area && !payload.power && sections.length === 0;
      const tgText = [
        isQuick ? '⚡ Быстрая заявка с smirnovbim.ru' : '📩 Новая заявка с smirnovbim.ru',
        '',
        `👤 Клиент: ${payload.client_name || 'Не указано'}`,
        `📞 Контакт: ${payload.client_contact}`,
        payload.obj_type ? `🏗 Объект: ${payload.obj_type}` : '',
        sections.length ? `⚡ Разделы: ${sections.join(', ')}` : '',
        (payload.area || payload.power) ? `📐 Площадь: ${payload.area || 'уточняется'} · Мощность: ${payload.power || 'по ТУ'}` : '',
        payload.cad ? `💻 Среда: ${payload.cad}` : '',
        payload.stage ? `📌 Стадия / формат: ${payload.stage}` : '',
        payload.summary ? `🎯 Контекст: ${payload.summary}` : '',
        payload.note ? `📝 Задачи: ${payload.note}` : '',
        payload.source_url ? `🔗 Страница: ${payload.source_url}` : '',
        savedId ? `\nID: ${savedId.slice(0, 8)}` : ''
      ].filter(Boolean).join('\n');

      try {
        const tgRes = await fetch(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: tgChatId,
            text: tgText,
            disable_web_page_preview: true
          })
        });
        telegramSent = tgRes.ok;
      } catch (tgErr) {
        console.error('Telegram notification error:', tgErr);
      }
    }

    return jsonRes(req, { ok: true, id: savedId, telegram_sent: telegramSent });
  } catch (e) {
    console.error('submit-lead unhandled error:', e);
    return jsonRes(req, { ok: false, error: 'Временная ошибка сервера при отправке заявки.' }, 500);
  }
});
