import { getStore } from '@netlify/blobs';

const BAKERY_DRIVER = { BAKV:{ upTo:3, low:9.5, over:12.5 }, BAKS:{ upTo:3, low:9.5, over:12.5 }, BAKP:{ upTo:3, low:9.5, over:12.5 } }; // city bakery flat driver pay: one amount up to 3 pieces, another from 4 up

// Christmas greens: a per-piece upcharge for deliveries dated Nov 1 to Jan 31, while the office switch (Seasonal page) is on.
// The server decides whether it applies and at what rate; the driver form only collects the number of green pieces.
const XMAS_DEFAULTS = { enabled: true, driver_rate: 1.5, shop_rate: 2 };
const inXmasSeason = iso => { const m = parseInt(String(iso || '').slice(5, 7), 10); return m === 11 || m === 12 || m === 1; };
async function xmasSettings() {
  try { const s = await getStore('flower-settings').get('seasonal', { type: 'json' }); return { ...XMAS_DEFAULTS, ...((s && s.xmas) || {}) }; }
  catch (e) { return { ...XMAS_DEFAULTS }; }
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

// Map Zoho's "Shop (with Group Name)" to shop code
// Format from Zoho: "AC ACADIA GROWER DIRECT" — first token is the code
function extractShopCode(shopWithGroup) {
  if (!shopWithGroup) return null;
  return shopWithGroup.trim().split(/\s+/)[0].toUpperCase();
}

// Map Zoho's "Zone (with Group Name)" to zone code
// Format from Zoho: "C3 City Basic" or "BAK1 Bakery SCV ML YANNS" — first token is the code
function extractZoneCode(zoneWithGroup) {
  if (!zoneWithGroup) return null;
  return zoneWithGroup.trim().split(/\s+/)[0].toUpperCase();
}

// Determine if zone needs auto-calculation
function needsZoneCalculation(zoneCode) {
  if (!zoneCode || zoneCode === '' || zoneCode === '-SELECT-' || zoneCode === 'SELECT') return true;
  return false;
}

// Event-type pricing codes from driver.html's Event Type overlay (Special
// Event / Wedding / Funeral). These are never geographic zones - WED/SPEC/FUN
// are flat in-town rates, WEDO/FUNO borrow a geographic zone's base rate but
// are tracked under their own code. None of them should ever be
// re-suggested or overwritten by the address-based zone matcher below.
const EVENT_ZONE_CODES = ['SPEC', 'WED', 'WEDO', 'FUN', 'FUNO', 'SPL', 'SPLO'];
function isEventZoneCode(zoneCode) {
  return !!zoneCode && EVENT_ZONE_CODES.includes(zoneCode.toUpperCase());
}

// City bakery flat-rate zones (set by driver.html for in-city bakery shop orders). Like event codes, they are
// authoritative as entered: the address matcher must not turn them back into a community zone (C1-C5).
const BAKERY_ZONE_CODES = ['BAKV', 'BAKS', 'BAKP'];
function isBakeryZoneCode(zoneCode) {
  return !!zoneCode && BAKERY_ZONE_CODES.includes(String(zoneCode).toUpperCase());
}

// Returns the Sunday (YYYY-MM-DD) that ends the Mon-Sun week containing
// the given date. Embedded directly in each order's storage key so a
// specific week's orders can be found via a fast, server-side prefix
// filter on .list() instead of fetching and filtering every order ever
// created - which became a real bottleneck once the store grew into the
// thousands of records.
// Normalizes the date formats an order can arrive with to YYYY-MM-DD.
// Driver-form orders send ISO dates, but the Zoho webhook sends
// DD-Mon-YYYY (or D/M/YYYY) - the same formats reports.mjs and orders.html
// already parse. Without this, those orders' week key came out wrong.
// Returns null if the format isn't recognized.
function normalizeOrderDate(raw) {
  if (!raw) return null;
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const months = { jan:'01', feb:'02', mar:'03', apr:'04', may:'05', jun:'06', jul:'07', aug:'08', sep:'09', oct:'10', nov:'11', dec:'12' };
  let m = s.match(/^(\d{1,2})-([A-Za-z]{3})[A-Za-z]*-(\d{4})/);
  if (m && months[m[2].toLowerCase()]) return m[3] + '-' + months[m[2].toLowerCase()] + '-' + m[1].padStart(2, '0');
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
  return null;
}

function weekEndingSunday(dateStr) {
  let d = dateStr ? new Date(dateStr + 'T12:00:00') : null;
  // An unparseable date must still land on a real Sunday - previously this
  // returned today's date as-is, which is almost never a Sunday, so the
  // order got filed under a week key that no weekly report or pay run
  // would ever look up.
  if (!d || isNaN(d.getTime())) d = new Date();
  const day = d.getDay(); // 0=Sun,1=Mon,...,6=Sat
  const daysToSunday = day === 0 ? 0 : 7 - day;
  d.setDate(d.getDate() + daysToSunday);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

async function suggestZone(address, shopLat, shopLng, key) {
  try {
    const params = new URLSearchParams({ address, shop_lat: shopLat, shop_lng: shopLng });
    const res = await fetch(`https://smartchoicedeliveryshoprate.netlify.app/api/suggest-zone-v2?${params}`);
    if (!res.ok) return null;
    return res.json();
  } catch (e) {
    return null;
  }
}

// ---- Optional delivery notice ------------------------------------------------------------------------------
// A shop can ask to be emailed when a delivery is entered (Admin > Shops > Edit: send notices + email). Off by default.
// Sent from here, at the moment the driver submits, so the delivery time in the email is the time the driver entered.
const escH = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function fmtTime12(t) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(t || ''));
  if (!m) return '';
  const h = parseInt(m[1], 10);
  return ((h % 12) || 12) + ':' + m[2] + ' ' + (h >= 12 ? 'PM' : 'AM');
}
async function sendDeliveryNotice(order, photoDataUrl) {
  if (!process.env.RESEND_API_KEY || !order.shop_code) return null;
  const code = String(order.shop_code).toUpperCase();
  const store = getStore('flower-shops');
  const { blobs } = await store.list();
  const shops = (await Promise.all(blobs.map(b => store.get(b.key, { type: 'json' })))).filter(Boolean);
  const shop = shops.find(s => s.name && String(s.name).split(' ')[0].toUpperCase() === code);
  if (!shop || !shop.notify_enabled || !shop.notify_email) return null;
  const when = fmtTime12(order.delivery_time) || new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Edmonton', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(order.received_at)).replace(/\./g, '').toUpperCase();
  const statuses = Array.isArray(order.delivery_status) ? order.delivery_status.join(', ') : (order.delivery_status || '');
  const rows = [
    ['Recipient', order.name], ['Address', (order.unit ? order.unit + ' - ' : '') + (order.address || '')],
    ['Your order #', order.order_id], ['Delivered', (order.date || '') + (when ? ' at ' + when : '')],
    ['How', statuses], ['Left with neighbour at', order.neighboured_to || ''], ['Received by', order.accepted_by || ''],
  ].filter(r => r[1]);
  const html = '<div style="font-family:Arial,sans-serif;font-size:15px;color:#222">' +
    '<p>Your delivery to <strong>' + escH(order.name || 'your customer') + '</strong> has been completed.</p>' +
    '<table style="border-collapse:collapse">' + rows.map(r => '<tr><td style="padding:3px 14px 3px 0;color:#666">' + escH(r[0]) + '</td><td style="padding:3px 0">' + escH(r[1]) + '</td></tr>').join('') + '</table>' +
    (photoDataUrl ? '<p style="color:#666">Delivery photo attached.</p>' : '') +
    '<p style="color:#666">Smart Choice Delivery &middot; 403 880 9822 &middot; text is best</p></div>';
  const msg = { from: 'delivery@smartchoicedelivery.ca', to: shop.notify_email, reply_to: 'smartchoicedelivery@yahoo.com', subject: 'Delivered: ' + (order.name || 'delivery') + (order.address ? ' - ' + order.address : ''), html };
  const pm = /^data:image\/(\w+);base64,(.+)$/.exec(photoDataUrl || '');
  if (pm) msg.attachments = [{ filename: 'delivery-photo.' + (pm[1] === 'jpeg' ? 'jpg' : pm[1]), content: pm[2] }];
  const { Resend } = await import('resend');
  const result = await new Resend(process.env.RESEND_API_KEY).emails.send(msg);
  if (result && result.error) throw new Error(result.error.message || JSON.stringify(result.error));
  return shop.notify_email;
}

// ---- Close the loop on a delivery request --------------------------------------------------------------------
// When a driver submits a delivery, an open request from the same shop, for that date, at the same address is marked done.
// Matching is deliberately cautious: the street number AND a street-name word must agree, and exactly one request must fit.
// Anything unclear is left open on the request list for the office to close by hand. Never fails the order.
const ADDR_SKIP = new Set(['street', 'avenue', 'drive', 'road', 'place', 'court', 'crescent', 'close', 'boulevard', 'trail', 'calgary', 'alberta', 'suite', 'unit', 'apt', 'north', 'south', 'east', 'west']);
function addrKey(a) {
  const t = String(a || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
  return { nums: new Set(t.filter(x => /^\d+$/.test(x))), words: new Set(t.filter(x => /^[a-z]{4,}$/.test(x) && !ADDR_SKIP.has(x))) };
}
function sameAddress(a, b) {
  const x = addrKey(a), y = addrKey(b);
  return [...x.nums].some(n => y.nums.has(n)) && [...x.words].some(w => y.words.has(w));
}
async function closeRequestFor(order, orderKey) {
  if (!order.shop_code || !order.date) return;
  if (/undeliverable/i.test(JSON.stringify(order.delivery_status || ''))) return; // not delivered: the request stays open
  const rs = getStore('flower-requests');
  const code = String(order.shop_code).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const { blobs } = await rs.list({ prefix: 'req_' + order.date + '_' + code + '_' });
  const recs = (await Promise.all(blobs.map(b => rs.get(b.key, { type: 'json' }).catch(() => null)))).filter(r => r && (r.status === 'new' || r.status === 'accepted'));
  const hits = recs.filter(r => sameAddress(order.address, r.address));
  if (hits.length !== 1) return;
  const rec = hits[0];
  rec.status = 'done'; rec.done_by = 'delivery entry'; rec.done_at = new Date().toISOString(); rec.order_key = orderKey; rec.delivered_by = order.driver || '';
  await rs.setJSON(rec.id, rec);
}

async function getShopLocation(shopCode) {
  try {
    const store = getStore('flower-shops');
    const { blobs } = await store.list();
    const shops = await Promise.all(blobs.map(b => store.get(b.key, { type: 'json' })));
    const match = shops.filter(Boolean).find(s =>
      s.name && s.name.toUpperCase().startsWith(shopCode.toUpperCase())
    );
    return match ? { lat: match.lat, lng: match.lng } : null;
  } catch (e) {
    return null;
  }
}


// When a delivery is entered, clear the matching stop from every driver's route. A stop is "the same delivery" when the
// recipient name and the street address both match and, if both carry a shop code, the shop matches too. Handoffs
// (Driver A passes it to Driver B) and a failed "mark finished" call from the phone used to leave the stop on a route.
// Looks only at stops from the last 3 days, never throws, and never blocks the order from being saved.
function stopKey(v) { return String(v || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }
function sameText(a, b) { return !!a && !!b && (a === b || (Math.min(a.length, b.length) >= 5 && (a.includes(b) || b.includes(a)))); }
// An address reduced to its street numbers plus the first two letters of the street name, so "2015-35 Street SE" and
// "2015 35 St SE, Calgary, AB" give the same key. Needs a number to be usable.
function stopAddrKey(v) {
  const t = String(v || '').toLowerCase().replace(/(\d)(st|nd|rd|th)\b/g, '$1').replace(/^#\s*/, '');
  const head = t.split(',')[0];
  const digits = (head.match(/\d+/g) || []).join('');
  const word = (head.match(/[a-z]{2,}/) || [''])[0].slice(0, 2);
  return digits ? digits + word : '';
}
async function clearMatchingStops(order, orderId, stopId) {
  try {
    let cleared = 0;
    // The driver form sends the id of the stop it was working on, so that exact stop is cleared first, whatever the
    // name and address say. (Handoffs and manual edits are then caught by the name-and-address match below.)
    const sid = String(stopId || '');
    if (/^stop_\d+_[a-z0-9]+$/.test(sid)) {
      const ss = getStore('flower-stops');
      const st = await ss.get(sid, { type: 'json' }).catch(() => null);
      if (st && st.status === 'pending') {
        await ss.setJSON(sid, { ...st, status: 'fulfilled', fulfilled_at: new Date().toISOString(), order_id: st.order_id || order.order_id || null, linked_order: orderId, fulfilled_by: order.driver || null, auto_cleared: true });
        cleared++;
      }
    }
    const nm = stopKey(order.name), ad = stopAddrKey(order.address);
    if (!nm || !ad) return cleared;
    const stopStore = getStore('flower-stops');
    const { blobs } = await stopStore.list();
    const cutoff = Date.now() - 3 * 86400000;
    const keys = blobs.map(b => b.key).filter(k => { const m = /^stop_(\d+)_/.exec(k); return !m || Number(m[1]) >= cutoff; });
    const stops = (await Promise.all(keys.map(k => stopStore.get(k, { type: 'json' }).catch(() => null)))).filter(Boolean);
    const shop = String(order.shop_code || '').toUpperCase();
    for (const st of stops) {
      if (st.status !== 'pending') continue;
      if (!sameText(stopKey(st.name), nm) || stopAddrKey(st.address) !== ad) continue;
      const ss = String(st.shop_code || '').toUpperCase();
      if (shop && ss && shop !== ss) continue;
      await stopStore.setJSON(st.id, { ...st, status: 'fulfilled', fulfilled_at: new Date().toISOString(), order_id: st.order_id || order.order_id || null, linked_order: orderId, fulfilled_by: order.driver || null, auto_cleared: true });
      cleared++;
    }
    return cleared;
  } catch (e) { return 0; }
}

export default async (req) => {
  // Handle GET — list all orders. NOT auth-gated: this is shared with
  // driver-summary.html (driver-facing, no login system at all) in
  // addition to orders.html's dashboard - same category as shops.mjs/
  // rates.mjs/stops.mjs, which were deliberately left open for the same
  // reason. Protecting the dashboard relies on its page-level login
  // redirect instead of blocking this endpoint outright.
  if (req.method === 'GET') {
    try {
      const store = getStore('flower-orders');
      const url = new URL(req.url);
      const limitParam = parseInt(url.searchParams.get('limit') || '500');
      // week_end=YYYY-MM-DD returns EVERY order filed under that week. Order keys start with
      // order_<week-ending>_, so this is a fast prefix lookup and is not affected by the
      // 'most recent N orders' cap below (which silently hid older weeks once there were
      // more than 500 orders in total).
      const weekEnd = url.searchParams.get('week_end');
      const weekPrefix = weekEnd && /^\d{4}-\d{2}-\d{2}$/.test(weekEnd) ? 'order_' + weekEnd + '_' : null;
      if (weekPrefix) {
        // Orders saved before the week-in-the-key scheme (and any filed under a different week)
        // have no matching prefix, so the prefix lookup alone misses them. Same recovery the
        // reports use: take other keys whose embedded timestamp is near this week, fetch them,
        // and let the order's own date decide whether it belongs.
        const DAY = 86400000;
        const endD = new Date(weekEnd + 'T12:00:00');
        const startD = new Date(endD); startD.setDate(startD.getDate() - 6);
        const startIso = startD.getFullYear() + '-' + String(startD.getMonth() + 1).padStart(2, '0') + '-' + String(startD.getDate()).padStart(2, '0');
        const startMs = new Date(startIso + 'T00:00:00').getTime() - DAY;
        const endMs = new Date(weekEnd + 'T23:59:59').getTime() + 7 * DAY;
        const { blobs: prefixed } = await store.list({ prefix: weekPrefix });
        const { blobs: all } = await store.list();
        const fallback = all.filter(b => {
          if (b.key.startsWith(weekPrefix)) return false;
          const m = b.key.match(/^order_(?:\d{4}-\d{2}-\d{2}_)?(\d+)_/);
          if (!m) return false;
          const ts = parseInt(m[1]);
          return ts >= startMs && ts <= endMs;
        });
        const fetched = (await Promise.all(prefixed.concat(fallback).map(b => store.get(b.key, { type: 'json' })))).filter(Boolean);
        const inWeek = fetched.filter(o => {
          const d = normalizeOrderDate(o.date) || (o.received_at ? String(o.received_at).slice(0, 10) : null);
          return d && d >= startIso && d <= weekEnd;
        });
        return json(inWeek.sort((a, b) => new Date(b.received_at) - new Date(a.received_at)));
      }
      const { blobs } = await store.list();
      const picked = blobs.slice(-Math.min(limitParam, 5000));
      const orders = await Promise.all(
        picked.map(b => store.get(b.key, { type: 'json' }))
      );
      return json(orders.filter(Boolean).sort((a, b) => new Date(b.received_at) - new Date(a.received_at)));
    } catch (e) {
      return json({ error: 'Could not load orders: ' + e.message }, 500);
    }
  }  
  // Handle POST — receive Zoho webhook
  if
   (req.method === 'POST') {
    const key = (process.env.GOOGLE_MAPS_SERVER_KEY || process.env.GOOGLE_MAPS_KEY);
    const ratesStore = getStore('flower-rates');
    let ratesData = {};
    try { ratesData = await ratesStore.get('rates', { type: 'json' }) || {}; } catch(e) {}
    ratesData = { SPL: { drate: 14, dratex: 2.5, gdpi: 0, srate: 20, sratex: 5 }, SPLO: { drate: 14, dratex: 2.5, gdpi: 0, srate: 25, sratex: 5 }, ...ratesData }; // seasonal planters, until saved on the rates page
   let body;
    try {
      body = await req.json();
    } catch (e) {
      return json({ error: 'Invalid JSON payload' }, 400);
    }

      // Map Zoho field names to our internal structure
    const raw = {
      date:             body['Date']                     || body['date']              || null,
      order_id:         body['Order ID']                 || body['order_id']          || null,
      name:             body['Name']                     || body['name']              || null,
      address: body['Address - Street Address'] || body['Address'] || body['address'] || null,
      unit: body.unit || body['Unit'] || null,
      time_request: body.time_request || body['Time Request'] || null,
      rush: !!body.rush,
      shop:             body['Shop']                     || body['shop']              || null,
     shop_full: body['Shop (with Group Name)'] || body['Shop'] || body['shop'] || null,
      driver:           body['Driver']                   || body['driver']            || null,
      driver_pay: body.driver_pay || body['driver_pay'] || 0,
     total_pieces: body['Pcs'] || body['Total Pieces'] || body['total_pieces'] || body['pcs'] || null,
      distance_km: (body.distance_km !== undefined && body.distance_km !== null) ? parseFloat(body.distance_km) : null,
      zone:             body['Zone']                     || body['zone']              || null,
      zone_full:        body['Zone (with Group Name)']   || null,
      delivery_status: body['Delivery Status'] || body['delivery_status'] || null,
      delivery_time:    body['Delivery Time']            || body.delivery_time    || null,
      contact_method:   body['Recipient Contact Method'] || body.contact_method   || null,
      neighboured_to:   body['Neighboured To']           || body.neighboured_to   || null,
      accepted_by:      body['Delivery Accepted By']     || body.accepted_by      || null,
      comments:         body['Comments']                 || null,
    };

    const shopCode = extractShopCode(raw.shop_full) || extractShopCode(raw.shop) || raw.shop_code;
    const enteredZoneCode = extractZoneCode(raw.zone_full) || extractZoneCode(raw.zone) || raw.zone;

    // Wholesale deliveries use their own separate zone system (WPU, WAI,
    // WCO, etc. - determined by driver.html's own wholesale zone logic, or
    // entered directly from Zoho). Checked BEFORE zone determination below:
    // the retail suggest-zone.mjs matcher only knows about C1-C5/TSA/RVN/
    // etc, and re-running a wholesale order's address through it could
    // silently overwrite a correct wholesale code with an unrelated retail
    // one - the same category of bug we already fixed for event-type codes.
    const isWholesale = (raw.delivery_type === 'wholesale') ||
      (enteredZoneCode && enteredZoneCode.toUpperCase().startsWith('W'));

    // Auto-calculate zone if not entered or flagged as needing calculation
    let zoneCode = enteredZoneCode;
    let zoneSource = 'manual';
    let zoneSuggestion = null;

    if (isWholesale) {
      // Wholesale zone codes are authoritative as entered - never
      // re-suggested against the retail address matcher. If no zone was
      // entered at all, this needs a human to fill in rather than guessing
      // a retail zone that doesn't apply to wholesale pricing.
      if (enteredZoneCode) {
        zoneCode = enteredZoneCode.toUpperCase();
        zoneSource = 'manual';
      } else {
        zoneSource = 'needs_review';
      }
    } else if (isEventZoneCode(enteredZoneCode) || isBakeryZoneCode(enteredZoneCode)) {
      // Event-type code (SPEC/WED/WEDO/FUN/FUNO) - authoritative as entered,
      // never re-suggested/overwritten. Still look up the address for its
      // community name (for tracking/reports), but ignore any suggested
      // zone code that comes back with it.
      zoneCode = enteredZoneCode.toUpperCase();
      zoneSource = 'manual';
      if (raw.address && key) {
        const shopLoc = shopCode ? await getShopLocation(shopCode) : null;
        zoneSuggestion = await suggestZone(
          raw.address,
          shopLoc?.lat || 51.0447,
          shopLoc?.lng || -114.0719,
          key
        );
      }
    } else if (raw.address && key && needsZoneCalculation(enteredZoneCode)) {
      const shopLoc = shopCode ? await getShopLocation(shopCode) : null;
      zoneSuggestion = await suggestZone(
        raw.address,
        shopLoc?.lat || 51.0447,
        shopLoc?.lng || -114.0719,
        key
      );
      if (zoneSuggestion?.suggested && zoneSuggestion.confidence !== 'manual') {
        zoneCode = zoneSuggestion.suggested;
        zoneSource = 'auto';
      } else {
        zoneSource = 'needs_review';
      }
  } else if (enteredZoneCode) {
      if (raw.address && key) {
        const shopLoc = shopCode ? await getShopLocation(shopCode) : null;
        zoneSuggestion = await suggestZone(
          raw.address,
          shopLoc?.lat || 51.0447,
          shopLoc?.lng || -114.0719,
          key
        );
        if (zoneSuggestion?.suggested && zoneSuggestion.confidence === 'high') {
          zoneCode = zoneSuggestion.suggested;
          zoneSource = 'auto';
        } else {
          zoneCode = enteredZoneCode;
          zoneSource = 'manual';
        }
      } else {
        zoneCode = enteredZoneCode;
        zoneSource = 'manual';
      }
    }
  
    

    // Flag if manual zone differs from suggestion
    const zoneConflict = !isWholesale &&
      !isEventZoneCode(enteredZoneCode) && !isBakeryZoneCode(enteredZoneCode) &&
      zoneSuggestion?.suggested &&
      enteredZoneCode &&
      zoneSuggestion.suggested !== enteredZoneCode &&
      zoneSuggestion.confidence === 'high';

    const weekEnd = weekEndingSunday(normalizeOrderDate(raw.date));
    const xs = await xmasSettings();
    const xmasOn = !!xs.enabled && inXmasSeason(normalizeOrderDate(raw.date));
    const xmasPcs = (xmasOn && zoneCode !== 'SPL' && zoneCode !== 'SPLO') ? Math.max(0, Math.min(parseInt(body.xmas_pieces, 10) || 0, parseInt(raw.total_pieces || 1, 10) || 1)) : 0;
    const orderId = `order_${weekEnd}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const order = {
      id: orderId,
      received_at: new Date().toISOString(),
      date: raw.date,
      order_id: raw.order_id,
      name: raw.name,
      address: raw.address,
      unit: raw.unit || null,
      time_request: raw.time_request || null,
      formatted_address: zoneSuggestion?.formatted_address || raw.address,
      community: zoneSuggestion?.community || null,
      distance_km: raw.distance_km ?? zoneSuggestion?.distance_km ?? null,
      shop_code: shopCode,
      shop_full: raw.shop_full || raw.shop || null,
      driver: raw.driver,
      driver_pay: (function() {
        if (raw.driver_pay) return parseFloat(raw.driver_pay);
        const r = ratesData ? ratesData[zoneCode] : null;
        if (!r) return 0;
        const pieces = parseInt(raw.total_pieces || 1);
        const dist = raw.distance_km ?? zoneSuggestion?.distance_km ?? null;
        const base = ((zoneCode === 'RURALKM' || zoneCode === 'WRU') && dist != null)
          ? (r.drate || 0) + (r.perkm || 0) * dist
          : (r.drate || 0);
        const rushPremium = raw.rush ? ((ratesData && ratesData['HOT']) ? (ratesData['HOT'].drate || 0) : 0) : 0;
        const bd = BAKERY_DRIVER[zoneCode];
        const baseX = bd ? (pieces > bd.upTo ? bd.over : bd.low) : base, extraX = bd ? 0 : (pieces - 1) * (r.dratex || 0);
        return baseX + extraX + (r.gdpi || 0) + rushPremium + xmasPcs * (xs.driver_rate || 0);
      })(),
      total_pieces: raw.total_pieces,
      zone_entered: enteredZoneCode,
      zone_code: zoneCode,
      zone_source: zoneSource,          // 'manual', 'auto', 'needs_review'
      zone_conflict: zoneConflict,      // true if driver zone ≠ suggested zone
      zone_suggestion: zoneSuggestion,  // full suggestion object for reference
      rush: !!raw.rush,
      // Snapshot of the rate table entry actually in effect for this zone
      // at the moment this order was created. Reports should prefer this
      // over a live rate-table lookup - otherwise, changing a rate later
      // would silently rewrite what an already-invoiced order says every
      // time a shop report gets re-run, which is a real billing-integrity
      // problem, not just a cosmetic one.
      rate_snapshot: (ratesData && ratesData[zoneCode]) ? ratesData[zoneCode] : null,
      // Same historical-accuracy reasoning applies to the rush premium -
      // if HOT's rate changes later, old rush orders shouldn't silently
      // reflect the new amount.
      hot_rate_snapshot: (raw.rush && ratesData && ratesData['HOT']) ? ratesData['HOT'] : null,
      delivery_status: raw.delivery_status,
      delivery_time: raw.delivery_time,
      contact_method: raw.contact_method,
      neighboured_to: raw.neighboured_to,
      accepted_by: raw.accepted_by,
      comments: raw.comments,
      has_photo: !!body.photo_base64,
      // Christmas greens: how many of the pieces, and the rates in force when the order was entered.
      xmas_pieces: xmasPcs || 0,
      xmas_driver_rate: xmasPcs ? (xs.driver_rate || 0) : 0,
      xmas_shop_rate: xmasPcs ? (xs.shop_rate || 0) : 0,
    };

    // Seasonal planters: the shop is charged here, because SPLO's base is the underlying zone's rate, which reports cannot see later.
    //   SPL  = base $20 + $5 per extra piece.   SPLO = the zone's shop rate + $5 per extra piece.   (No Christmas greens charge: planters are greens already.)
    if (zoneCode === 'SPL' || zoneCode === 'SPLO') {
      const pcs = Math.max(1, parseInt(raw.total_pieces || 1, 10) || 1);
      const sr = ratesData.SPL || {}, so = ratesData.SPLO || {};
      let baseShop;
      if (zoneCode === 'SPL') baseShop = sr.srate != null ? sr.srate : 20;
      else {
        const uz = String(body.underlying_zone || '').toUpperCase();
        const ur = uz && ratesData[uz] ? ratesData[uz] : null;
        const dist = raw.distance_km ?? zoneSuggestion?.distance_km ?? null;
        baseShop = ur ? (((uz === 'RURALKM' || uz === 'WRU') && dist != null) ? (ur.srate || 0) + (ur.sperkm || 0) * dist : (ur.srate || 0)) : (so.srate != null ? so.srate : 25);
      }
      const extraShop = zoneCode === 'SPL' ? (sr.sratex != null ? sr.sratex : 5) : (so.sratex != null ? so.sratex : 5);
      order.shop_pay = Math.round((baseShop + (pcs - 1) * extraShop ) * 100) / 100;
      order.shop_pay_source = 'planter';
      order.underlying_zone = String(body.underlying_zone || '').toUpperCase() || null;
    }

    // A delivery entered against an event quote (Q-2026-0001): the quote decides who is billed, what the shop is
    // charged for this delivery, and the driver's pay. Checked here, on the server, so a phone cannot change them.
    let linkedQuote = null;
    const quoteId = String(body.quote_id || '').trim().toUpperCase();
    if (quoteId) {
      const q = await getStore('flower-event-quotes').get(quoteId, { type: 'json', consistency: 'strong' }).catch(() => null);
      if (!q) return json({ error: 'Quote ' + quoteId + ' was not found. Check the number.' }, 400);
      if (!['sent', 'accepted'].includes(q.status)) return json({ error: 'Quote ' + q.id + ' is ' + q.status + ', not accepted. Ask the office.' }, 400);
      const trips = Math.max(1, (q.event && q.event.trips) || 1);
      if ((q.linked || []).length >= trips) return json({ error: 'Quote ' + q.id + ' already has all ' + trips + ' of its deliveries entered. If there is another, ask the office to raise the number of trips on the quote.' }, 409);
      if (!(q.customer && q.customer.code)) return json({ error: 'Quote ' + q.id + ' has no shop code, so it cannot be billed. Ask the office.' }, 400);
      linkedQuote = q;
      order.quote_id = q.id;
      order.shop_code = String(q.customer.code).toUpperCase();
      order.shop_pay = Math.round((q.subtotal / trips) * 100) / 100;
      order.xmas_pieces = 0; order.xmas_driver_rate = 0; order.xmas_shop_rate = 0; // the quote already sets the price and the pay
      if (q.driver_pay > 0) { order.driver_pay = q.driver_pay; order.driver_pay_from_quote = true; }
    }

    try {
      const store = getStore('flower-orders');
      await store.setJSON(orderId, order);
      if (order.driver) { const n = await clearMatchingStops(order, orderId, body.stop_id); if (n) { order.stops_cleared = n; await store.setJSON(orderId, order); } }
      if (linkedQuote) { // count this delivery against the quote
        try {
          const qs = getStore('flower-event-quotes');
          const fresh = (await qs.get(linkedQuote.id, { type: 'json', consistency: 'strong' })) || linkedQuote;
          fresh.linked = (fresh.linked || []).concat([{ id: orderId, at: order.received_at, driver: order.driver || '', order_id: order.order_id || '' }]);
          await qs.setJSON(fresh.id, fresh);
        } catch (e) { console.error('quote link failed:', e.message); }
      }
      // Photo is stored in a separate blob store, not embedded in the order
      // record itself - GET /api/orders loads every order's full JSON on
      // every page view, so embedding potentially-large photo data there
      // would slow that down for every order, viewed or not. The photo is
      // only fetched on-demand when someone actually wants to view it.
      if (body.photo_base64) {
        try {
          const photoStore = getStore('flower-order-photos');
          await photoStore.set(orderId, body.photo_base64);
        } catch (e) {
          // Order itself already saved successfully - don't fail the whole
          // submission just because the photo couldn't be stored, but the
          // has_photo flag above would then be misleading. Downgrade it.
          order.has_photo = false;
          await store.setJSON(orderId, order);
        }
      }
      // Delivery notice to the shop, only for shops that asked for it. A failure here never fails the order.
      if (!isWholesale || isEventZoneCode(zoneCode)) { // wholesale pickups get no notice; WED/WEDO are events, not wholesale
        try {
          const to = await sendDeliveryNotice(order, body.photo_base64 || '');
          if (to) { order.notice_sent_at = new Date().toISOString(); order.notice_to = to; await store.setJSON(orderId, order); }
        } catch (e) {
          console.error('delivery notice failed:', e.message);
          try { order.notice_error = String(e.message || e).slice(0, 200); await store.setJSON(orderId, order); } catch (e2) {}
        }
      }
      if (!isWholesale || isEventZoneCode(zoneCode)) { try { await closeRequestFor(order, orderId); } catch (e) { console.error('request close failed:', e.message); } }
      // has_photo reports whether the photo was actually stored (it is downgraded to
      // false above if the photo write failed), so the driver form can tell the driver
      // the truth instead of assuming the photo made it.
      // If this week has been closed, list the late order against it (not blocked - just visible).
      try {
        const lockStore = getStore('flower-week-locks');
        const lk = await lockStore.get(weekEnd, { type: 'json' });
        if (lk && lk.locked) {
          lk.changes = lk.changes || [];
          lk.changes.push({ at: new Date().toISOString(), by: 'new entry', id: orderId, order_id: order.order_id, action: 'added', reason: 'Order entered after the week was closed' });
          await lockStore.setJSON(weekEnd, lk);
        }
      } catch (e) { /* the order is saved; logging is best-effort */ }
      return json({ success: true, order_id: orderId, zone_code: zoneCode, zone_source: zoneSource, has_photo: !!order.has_photo }, 201);
    } catch (e) {
      return json({ error: 'Could not store order: ' + e.message }, 500);
   }
  }
  return json({ error: 'Method not allowed' }, 405);
};

export const config = { path: '/api/orders' };
