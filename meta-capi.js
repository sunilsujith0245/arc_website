const crypto = require('node:crypto');

function hash(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function parseCookies(cookieHeader = '') {
  return cookieHeader.split(';').reduce((cookies, item) => {
    const separator = item.indexOf('=');
    if (separator === -1) return cookies;
    const name = item.slice(0, separator).trim();
    const value = item.slice(separator + 1).trim();
    if (name) cookies[name] = decodeURIComponent(value);
    return cookies;
  }, {});
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers: { Allow: 'POST' }, body: 'Method not allowed' };
  }

  const pixelId = process.env.META_PIXEL_ID;
  const accessToken = process.env.META_ACCESS_TOKEN;
  if (!pixelId || !accessToken) {
    console.error('Meta CAPI is missing required environment variables.');
    return { statusCode: 500, body: JSON.stringify({ ok: false }) };
  }

  let body;
  try {
    body = JSON.parse(event.body || '{}');
  } catch {
    return { statusCode: 400, body: JSON.stringify({ ok: false }) };
  }

  const eventId = typeof body.event_id === 'string' ? body.event_id.slice(0, 100) : '';
  const firstName = typeof body.first_name === 'string' ? body.first_name.trim().toLowerCase() : '';
  let phone = typeof body.phone === 'string' ? body.phone.replace(/\D/g, '') : '';
  // This portfolio uses an Indian WhatsApp number. Treat a 10-digit form number as India (+91).
  if (phone.length === 10) phone = `91${phone}`;
  const service = typeof body.service === 'string' ? body.service.trim().slice(0, 100) : '';
  const pageUrl = typeof body.event_source_url === 'string' ? body.event_source_url.slice(0, 2048) : '';

  if (!eventId || (!firstName && !phone)) {
    return { statusCode: 400, body: JSON.stringify({ ok: false }) };
  }

  const cookies = parseCookies(event.headers.cookie);
  const userData = {
    client_ip_address: event.headers['x-nf-client-connection-ip'] || event.headers['x-forwarded-for']?.split(',')[0]?.trim(),
    client_user_agent: event.headers['user-agent'],
  };

  if (firstName) userData.fn = [hash(firstName)];
  if (phone) userData.ph = [hash(phone)];
  if (cookies._fbp) userData.fbp = cookies._fbp;
  if (cookies._fbc) userData.fbc = cookies._fbc;

  const capiEvent = {
    event_name: 'Lead',
    event_time: Math.floor(Date.now() / 1000),
    event_id: eventId,
    action_source: 'website',
    event_source_url: pageUrl,
    user_data: userData,
    custom_data: service ? { content_name: service } : undefined,
  };

  const graphVersion = process.env.META_GRAPH_API_VERSION || 'v23.0';
  const requestBody = { data: [capiEvent] };
  // Add META_TEST_EVENT_CODE temporarily while testing in Meta Events Manager.
  if (process.env.META_TEST_EVENT_CODE) requestBody.test_event_code = process.env.META_TEST_EVENT_CODE;

  const response = await fetch(
    `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(pixelId)}/events?access_token=${encodeURIComponent(accessToken)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody),
    },
  );

  if (!response.ok) {
    console.error('Meta CAPI request failed:', response.status);
    return { statusCode: 502, body: JSON.stringify({ ok: false }) };
  }

  return {
    statusCode: 200,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: JSON.stringify({ ok: true }),
  };
};
