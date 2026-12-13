import { getStore } from '@netlify/blobs';
import { sendAlertSms } from '../lib/sms.mjs';

// Reminder for delivery requests nobody has acted on. Runs every 15 minutes (UTC clock; the Calgary hour is checked below).
// A request still marked "new" gets an email reminder:
//   first   30 minutes after it arrived (15 minutes for a same-day request sent after the cut-off)
//   then    every hour, up to 3 reminders in all
// Nothing is sent between 9 PM and 6 AM Calgary time; whatever is waiting goes out in the first run after 6 AM.
// It stops by itself as soon as a request is accepted, sent to drivers, done or cancelled.
// Goes to the same address(es) as the request alert: REQUEST_ALERT_EMAIL (one or several, separated by commas).

const FIRST_MIN = 30, FIRST_MIN_AFTER_CUTOFF = 15, REPEAT_MIN = 60, MAX_REMINDERS = 3;
const QUIET_FROM = 21, QUIET_TO = 6; // Calgary hours: quiet from 21:00 up to 06:00
const ALERT_TO = (process.env.REQUEST_ALERT_EMAIL || 'smartchoicedelivery@yahoo.com').split(',').map(s => s.trim()).filter(Boolean);

function calgaryParts(d = new Date()) {
  const p = {};
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Edmonton', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false }).formatToParts(d).forEach(x => { p[x.type] = x.value; });
  return { day: p.year + '-' + p.month + '-' + p.day, hour: parseInt(p.hour, 10) % 24 };
}
function addDays(day, n) { const d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function waited(mins) { return mins < 90 ? Math.round(mins) + ' min' : (Math.round(mins / 6) / 10) + ' h'; }

export function isDue(rec, nowMs) {
  if (!rec || rec.status !== 'new' || !rec.submitted_at) return false;
  const count = rec.remind_count || 0;
  if (count >= MAX_REMINDERS) return false;
  const age = (nowMs - new Date(rec.submitted_at).getTime()) / 60000;
  if (count === 0) return age >= (rec.after_cutoff ? FIRST_MIN_AFTER_CUTOFF : FIRST_MIN);
  const since = (nowMs - new Date(rec.last_reminded_at || rec.submitted_at).getTime()) / 60000;
  return since >= REPEAT_MIN - 2; // 2 minutes of slack so a 15-minute run does not slip a whole cycle
}

export async function runReminders({ now = new Date(), send } = {}) {
  const t = calgaryParts(now);
  if (t.hour >= QUIET_FROM || t.hour < QUIET_TO) return { skipped: 'quiet hours' };
  const store = getStore('flower-requests');
  const { blobs } = await store.list({ prefix: 'req_' });
  const from = addDays(t.day, -7); // older rows are stale, so they are not even opened
  const keys = blobs.map(b => b.key).filter(k => { const m = /^req_(\d{4}-\d{2}-\d{2})_/.exec(k); return m && m[1] >= from && m[1] <= addDays(t.day, 400); });
  const recs = (await Promise.all(keys.map(k => store.get(k, { type: 'json' }).catch(() => null)))).filter(Boolean);
  const nowMs = now.getTime();
  const due = recs.filter(r => r.date >= t.day && isDue(r, nowMs)); // a request for a day already past is left alone
  if (!due.length) return { sent: 0 };
  due.sort((a, b) => (a.date + a.submitted_at).localeCompare(b.date + b.submitted_at));

  const shops = {};
  due.forEach(r => { (shops[r.shop_code] = shops[r.shop_code] || { name: r.shop_name || r.shop_code, rows: [] }).rows.push(r); });
  const html = '<div style="font-family:Arial,sans-serif;font-size:15px"><p><strong>' + due.length + ' delivery request' + (due.length === 1 ? ' is' : 's are') + ' still waiting.</strong></p>' +
    Object.keys(shops).map(c => '<p style="margin:10px 0 2px"><strong>' + esc(shops[c].name) + '</strong></p><ul style="margin:0">' + shops[c].rows.slice(0, 12).map(r =>
      '<li><strong>' + esc(r.date) + '</strong> ' + esc(r.name) + ', ' + esc((r.unit ? r.unit + ' - ' : '') + r.address) +
      (r.after_cutoff ? ' <strong style="color:#B8472B">AFTER CUT-OFF</strong>' : '') +
      ' <span style="color:#666">(waiting ' + waited((nowMs - new Date(r.submitted_at).getTime()) / 60000) + ')</span></li>').join('') +
      (shops[c].rows.length > 12 ? '<li>...and ' + (shops[c].rows.length - 12) + ' more</li>' : '') + '</ul>').join('') +
    '<p><a href="https://quotes.smartchoicedelivery.ca/requests.html">Open the request list</a></p>' +
    '<p style="color:#666;font-size:13px">Reminder only. It stops once a request is accepted, sent to drivers, done or cancelled.</p></div>';
  // Short plain-text version: this is what a phone's email-to-text address (for example 4035551234@msg.telus.com) turns into the text message.
  const text = 'Reminder: ' + due.length + ' delivery request' + (due.length === 1 ? '' : 's') + ' waiting (' + Object.keys(shops).map(c => c + ' ' + shops[c].rows.length).join(', ') + '). quotes.smartchoicedelivery.ca/requests.html';
  const msg = { from: 'requests@smartchoicedelivery.ca', to: ALERT_TO, subject: 'Reminder: ' + due.length + ' delivery request' + (due.length === 1 ? '' : 's') + ' waiting', html, text };
  if (send) await send(msg);
  else {
    await sendAlertSms(text); // text message too, if an SMS account is set up (never throws)
    if (!process.env.RESEND_API_KEY) return { skipped: 'no RESEND_API_KEY' };
    const { Resend } = await import('resend');
    const result = await new Resend(process.env.RESEND_API_KEY).emails.send(msg);
    if (result && result.error) throw new Error(result.error.message || JSON.stringify(result.error));
  }
  // Count the reminder on each request, re-reading first so a status change made a moment ago is never overwritten.
  for (const r of due) {
    try {
      const fresh = await store.get(r.id, { type: 'json', consistency: 'strong' });
      if (fresh && fresh.status === 'new') {
        fresh.remind_count = (fresh.remind_count || 0) + 1; fresh.last_reminded_at = now.toISOString();
        await store.setJSON(r.id, fresh);
      }
    } catch (e) { console.error('reminder count failed:', e.message); }
  }
  return { sent: due.length };
}

export default async () => {
  try { const out = await runReminders(); if (out.sent) console.log('request reminder sent for', out.sent); }
  catch (e) { console.error('request reminder failed:', e.message); }
};
// Runs every 15 minutes, but only from about 5 AM to 10 PM Calgary time (UTC hours 12-04). The Calgary quiet-hours check above still decides what is sent.
export const config = { schedule: '*/15 12-23,0-4 * * *' };
