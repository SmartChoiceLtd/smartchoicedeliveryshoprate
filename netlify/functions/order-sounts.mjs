import { getStore } from '@netlify/blobs';

// Order counts by day and shop for a date range (default: this month).
// Read-only. GET /api/order-counts?from=YYYY-MM-DD&to=YYYY-MM-DD[&format=csv]

function orderIsoDate(o) {
  const raw = o && (o.date || o.received_at);
  if (!raw) return null;
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const months = { jan:'01', feb:'02', mar:'03', apr:'04', may:'05', jun:'06', jul:'07', aug:'08', sep:'09', oct:'10', nov:'11', dec:'12' };
  let m = s.match(/^(\d{1,2})-([A-Za-z]{3})[A-Za-z]*-(\d{4})/);
  if (m && months[m[2].toLowerCase()]) return m[3] + '-' + months[m[2].toLowerCase()] + '-' + m[1].padStart(2, '0');
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
  const d = new Date(s);
  if (!isNaN(d.getTime())) return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  return null;
}

async function requireAuth(req) {
  const match = (req.headers.get('cookie') || '').match(/scd_session=([a-f0-9]+)/);
  if (!match) return null;
  const session = await getStore('flower-sessions').get(match[1], { type: 'json' });
  if (!session || new Date(session.expires_at) < new Date()) return null;
  return session.username;
}

const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });

export default async (req) => {
  try {
    if (!(await requireAuth(req))) return json({ error: 'Not authenticated' }, 401);
    const url = new URL(req.url);
    const now = new Date();
    const pad = n => String(n).padStart(2, '0');
    let from = url.searchParams.get('from') || (now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-01');
    let to = url.searchParams.get('to') || (now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate()));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return json({ error: 'from and to must be YYYY-MM-DD' }, 400);
    if (from > to) return json({ error: 'from is after to' }, 400);
    if ((new Date(to) - new Date(from)) / 86400000 > 400) return json({ error: 'Range too long (max 400 days)' }, 400);

    // Narrow the fetch by the key timestamp (padded -1 to +7 days for
    // late entries); the exact order date decides what is counted.
    const DAY = 86400000;
    const startMs = new Date(from + 'T00:00:00').getTime() - 8 * DAY;
    const endMs = new Date(to + 'T23:59:59').getTime() + 8 * DAY;
    const store = getStore('flower-orders');
    const { blobs } = await store.list();
    const keys = blobs.filter(b => {
      const m = b.key.match(/^order_(?:\d{4}-\d{2}-\d{2}_)?(\d+)_/);
      if (!m) return true; // unknown key shape: let the date check decide
      const ts = parseInt(m[1]);
      return ts >= startMs && ts <= endMs;
    });
    const orders = (await Promise.all(keys.map(b => store.get(b.key, { type: 'json' })))).filter(Boolean);

    const counts = {}; // day -> shop -> n
    const shops = {};
    let total = 0;
    for (const o of orders) {
      const d = orderIsoDate(o);
      if (!d || d < from || d > to) continue;
      const sc = String(o.shop_code || '').trim().toUpperCase() || '(none)';
      counts[d] = counts[d] || {};
      counts[d][sc] = (counts[d][sc] || 0) + 1;
      shops[sc] = (shops[sc] || 0) + 1;
      total++;
    }
    const days = Object.keys(counts).sort();
    const shopList = Object.keys(shops).sort((a, b) => shops[b] - shops[a] || a.localeCompare(b));

    if (url.searchParams.get('format') === 'csv') {
      const rows = [['Date', ...shopList, 'Total'].join(',')];
      for (const d of days) {
        const dayTotal = shopList.reduce((s, sc) => s + (counts[d][sc] || 0), 0);
        rows.push([d, ...shopList.map(sc => counts[d][sc] || 0), dayTotal].join(','));
      }
      rows.push(['Total', ...shopList.map(sc => shops[sc]), total].join(','));
      return new Response(rows.join('\n'), { headers: { 'content-type': 'text/csv', 'content-disposition': `attachment; filename="order-counts-${from}-to-${to}.csv"` } });
    }
    return json({ from, to, total, days, shops: shopList, shopTotals: shops, counts });
  } catch (err) {
    return json({ error: err.message }, 500);
  }
};

export const config = { path: '/api/order-counts' };
