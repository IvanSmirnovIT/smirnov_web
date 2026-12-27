// Supabase Edge Function: submit-lead
// Принимает заявку из конструктора ТЗ (contact.html), сохраняет в public.project_leads
// и отправляет мгновенное уведомление в Telegram (если заданы TELEGRAM_BOT_TOKEN и TELEGRAM_CHAT_ID).
//
// Деплой:
//   supabase functions deploy submit-lead --no-verify-jwt
//   supabase secrets set TELEGRAM_BOT_TOKEN=... TELEGRAM_CHAT_ID=...

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type'
};

function jsonRes(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' }
  });
}

function clean(v: unknown, maxLen = 500): string {
  return String(v ?? '').trim().slice(0, maxLen);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return jsonRes({ ok: false, error: 'Method not allowed' }, 405);
  }

  try {
    const body = await req.json();

    // Антиспам honeypot
    if (clean(body.companyWebsiteHp, 100)) {
      return jsonRes({ ok: true, id: 'ignored', telegram_sent: false });
    }

    const clientName = clean(body.client_name, 160);
    const clientContact = clean(body.client_contact, 200);
    if (clientContact.length < 3) {
      return jsonRes({ ok: false, error: 'Укажите телефон, Telegram или email для связи.' }, 400);
    }

    const sections = Array.isArray(body.sections)
      ? body.sections.map((s: unknown) => clean(s, 120)).filter(Boolean).slice(0, 12)
      : [];

    const payload = {
      status: 'new',
      client_name: clientName,
      client_contact: clientContact,
      obj_type: clean(body.obj_type, 160),
      sections,
      cad: clean(body.cad, 160),
      area: clean(body.area, 80),
      power: clean(body.power, 80),
      stage: clean(body.stage, 120),
      note: clean(body.note, 1500),
      summary: clean(body.summary, 400),
      message: clean(body.message, 4000),
      source_url: clean(body.source_url, 300)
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
        return jsonRes({ ok: false, error: 'Ошибка сохранения в БД: ' + errTxt }, 500);
      }
      const rows = await dbRes.json();
      savedId = Array.isArray(rows) && rows[0] ? String(rows[0].id || '') : '';
    }

    // Мгновенное уведомление в Telegram
    const tgToken = Deno.env.get('TELEGRAM_BOT_TOKEN') || '';
    const tgChatId = Deno.env.get('TELEGRAM_CHAT_ID') || '';
    let telegramSent = false;

    if (tgToken && tgChatId) {
      const tgText = [
        '📩 Новая заявка с smirnovbim.ru',
        '',
        `👤 Клиент: ${payload.client_name || 'Не указано'}`,
        `📞 Контакт: ${payload.client_contact}`,
        `🏗 Объект: ${payload.obj_type || '—'}`,
        `⚡ Разделы: ${sections.join(', ') || '—'}`,
        `📐 Площадь: ${payload.area || 'уточняется'} · Мощность: ${payload.power || 'по ТУ'}`,
        `💻 Среда: ${payload.cad || '—'}`,
        `📌 Стадия: ${payload.stage || '—'}`,
        payload.note ? `📝 Задачи: ${payload.note}` : '',
        savedId ? `\nID: ${savedId.slice(0, 8)}` : ''
      ].filter(Boolean).join('\n');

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
    }

    return jsonRes({ ok: true, id: savedId, telegram_sent: telegramSent });
  } catch (e) {
    return jsonRes({ ok: false, error: String(e) }, 500);
  }
});
