// Shared Telegram notifier for every static site using this codebase.
// Secrets are read from Cloudflare Pages env; nothing is stored in the repo.
const LIMITS = { message: 4000, identity: 120, email: 200, phone: 80, pageTitle: 200, pageUrl: 500, siteName: 120, token: 200, threadId: 50 };
const KINDS = new Set(['feedback', 'contact', 'comment']);

export async function onRequestPost(context) {
  const { request, env } = context;
  const origin = new URL(request.url).origin;

  let form;
  try {
    form = await request.formData();
  } catch {
    return html(badPage('تعذّر قراءة النموذج. حاول مرة أخرى.', origin), 400);
  }

  const kind = String(form.get('kind') || 'feedback').toLowerCase();
  if (!KINDS.has(kind)) return html(badPage('نوع الرسالة غير معروف.', origin), 400);

  const cleanValue = (value, max) => String(value || '')
    .replace(/\u0000/g, '')
    .trim()
    .slice(0, max);
  const clean = (key, max) => cleanValue(form.get(key), max);

  // Honeypot: spam bots fill hidden fields. Reply quietly without notifying.
  if (String(form.get('website') || '').trim()) {
    return html(thanks(kind, backLink(clean(form.get('pageUrl'), LIMITS.pageUrl), origin)), 200);
  }

  const message = clean('message', LIMITS.message);
  if (!message) return html(badPage('اكتب رسالتك أولاً.', origin), 400);

  const identity = clean('identity', LIMITS.identity);
  const email = clean('email', LIMITS.email);
  const phone = clean('phone', LIMITS.phone);
  const pageTitle = clean('pageTitle', LIMITS.pageTitle);
  const pageUrl = clean('pageUrl', LIMITS.pageUrl);
  const siteName = cleanValue(env.SITE_NAME, LIMITS.siteName) || 'Quran Voice';

  const text = buildMessage({
    kind, siteName, identity, email, phone, message, pageTitle, pageUrl,
    sentAt: new Date().toISOString()
  });

  const token = cleanValue(env.TELEGRAM_BOT_TOKEN, LIMITS.token);
  const chatIds = String(env.TELEGRAM_CHAT_ID || '')
    .split(',')
    .map(id => id.trim())
    .filter(Boolean);

  if (!token || !chatIds.length) {
    return html(badPage('إعداد البوت غير مكتمل على الموقع. الرجاء المحاولة لاحقاً.', origin), 500);
  }

  const rawThread = cleanValue(env.TELEGRAM_THREAD_ID, LIMITS.threadId);
  const threadId = rawThread && Number.isFinite(Number(rawThread)) ? Number(rawThread) : null;

  const results = await Promise.allSettled(chatIds.map(chatId => sendTelegram(token, chatId, text, threadId)));
  if (results.every(result => result.status === 'rejected')) {
    return html(badPage('تعذّر إرسال الرسالة الآن. حاول بعد قليل.', origin), 502);
  }

  return html(thanks(kind, backLink(pageUrl, origin)), 200);
}

export function onRequestGet() {
  return new Response('Method Not Allowed', {
    status: 405,
    headers: { Allow: 'POST' }
  });
}

async function sendTelegram(token, chatId, text, threadId) {
  const body = { chat_id: chatId, text };
  if (threadId !== null) body.message_thread_id = threadId;

  const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });

  if (!response.ok) throw new Error(`Telegram ${response.status}: ${await response.text()}`);
  return response.json();
}

function buildMessage({ kind, siteName, identity, email, phone, message, pageTitle, pageUrl, sentAt }) {
  const who = identity || email || phone;
  const label = who || 'New transmission';
  const contact = [email, phone].filter(Boolean).join(' / ') || '—';

  if (kind === 'feedback') {
    return [
      `New feedback — ${siteName}`,
      '',
      `Site: ${siteName}`,
      `Identity: ${identity || 'Anonymous'}`,
      `Feedback: ${message}`,
      `Page: ${pageTitle || pageUrl || '—'}`,
      sentAt
    ].join('\n');
  }

  if (kind === 'comment') {
    return [
      `New comment — ${siteName}`,
      '',
      `Site: ${siteName}`,
      `Article: ${pageTitle || '—'}`,
      `URL: ${pageUrl || '—'}`,
      `Identity: ${who || 'Anonymous'}`,
      `Comment: ${message}`,
      sentAt
    ].join('\n');
  }

  return [
    `New request — ${siteName}`,
    '',
    `Site: ${siteName}`,
    `Identity: ${label}`,
    `${who ? 'Purpose/Message' : 'Message'}: ${message}`,
    `Reply to: ${contact}`,
    sentAt
  ].join('\n');
}

function backLink(raw, origin) {
  try {
    const url = new URL(raw);
    return url.origin === origin ? url.pathname + url.search + url.hash : '/';
  } catch {
    return '/';
  }
}

function thanks(kind, back) {
  const text = {
    feedback: 'شكراً، وصلت ملاحظتك.',
    contact: 'شكراً، وصلت رسالتك. سأرد عليك لاحقاً.',
    comment: 'شكراً، وصل تعليقك.'
  }[kind] || 'شكراً، وصلت رسالتك.';

  return page('تم الإرسال ✓', text, back, '#sent');
}

function badPage(text, origin) {
  return page('لم يتم الإرسال', text, '/', '');
}

function page(title, text, back, hash) {
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <link rel="icon" href="/assets/img/logo.webp" type="image/webp">
  <style>
    body{margin:0;display:grid;place-items:center;min-height:100vh;background:#f4f4f2;color:#253b35;font-family:Tajawal,system-ui,sans-serif}
    .box{max-width:520px;margin:20px;padding:34px;background:#fff;border:1px solid #d7ded2;border-radius:12px;box-shadow:0 8px 30px rgba(37,59,53,.08);text-align:center}
    h1{margin:0 0 10px;font-family:Amiri,serif;font-size:2rem}p{margin:0 0 20px;color:#4A5568}
    a{display:inline-block;padding:9px 18px;border-radius:6px;background:#40645c;color:#fff;text-decoration:none;font-weight:700}
  </style>
</head>
<body>
  <div class="box">
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(text)}</p>
    <a href="${escapeHtml(back + hash)}">العودة إلى الموقع</a>
  </div>
</body>
</html>`;
}

function html(body, status) {
  return new Response(body, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
