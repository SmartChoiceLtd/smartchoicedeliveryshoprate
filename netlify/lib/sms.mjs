// Text-message sender for alerts. Provider-neutral: uses whichever account is set up in Netlify's environment variables.
//   ALERT_SMS_TO       phone number(s) to text, e.g. +14038809822 (several separated by commas)
//   Telnyx:            TELNYX_API_KEY, TELNYX_FROM  (optional TELNYX_PROFILE_ID)
//   Twilio:            TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM
// Telnyx is used if its settings are there, otherwise Twilio. With neither set up, nothing is sent and nothing breaks.

function e164(n) {
  const d = String(n || '').replace(/[^0-9+]/g, '');
  if (!d) return '';
  if (d.startsWith('+')) return d;
  if (d.length === 10) return '+1' + d;
  if (d.length === 11 && d.startsWith('1')) return '+' + d;
  return '+' + d;
}

export function smsConfigured(env = process.env) {
  if (!env.ALERT_SMS_TO) return null;
  if (env.TELNYX_API_KEY && env.TELNYX_FROM) return 'telnyx';
  if (env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_FROM) return 'twilio';
  return null;
}

// Returns { provider, sent, failed } or { skipped }. Never throws: a text that fails must not stop the email or the reminder count.
export async function sendAlertSms(body, { env = process.env, fetchFn = fetch } = {}) {
  const provider = smsConfigured(env);
  if (!provider) return { skipped: 'sms not set up' };
  const to = String(env.ALERT_SMS_TO).split(',').map(e164).filter(Boolean);
  const text = String(body).slice(0, 300);
  let sent = 0, failed = 0;
  for (const num of to) {
    try {
      let res;
      if (provider === 'telnyx') {
        const payload = { from: e164(env.TELNYX_FROM), to: num, text };
        if (env.TELNYX_PROFILE_ID) payload.messaging_profile_id = env.TELNYX_PROFILE_ID;
        res = await fetchFn('https://api.telnyx.com/v2/messages', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + env.TELNYX_API_KEY }, body: JSON.stringify(payload) });
      } else {
        const form = new URLSearchParams({ From: e164(env.TWILIO_FROM), To: num, Body: text });
        res = await fetchFn('https://api.twilio.com/2010-04-01/Accounts/' + env.TWILIO_ACCOUNT_SID + '/Messages.json', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: 'Basic ' + Buffer.from(env.TWILIO_ACCOUNT_SID + ':' + env.TWILIO_AUTH_TOKEN).toString('base64') }, body: form.toString() });
      }
      if (res.ok) sent++; else { failed++; console.error('sms failed (' + provider + '):', res.status, (await res.text()).slice(0, 200)); }
    } catch (e) { failed++; console.error('sms failed (' + provider + '):', e.message); }
  }
  return { provider, sent, failed };
}
