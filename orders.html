import { getStore } from '@netlify/blobs';

const BAKERY_DRIVER = { BAKV:{ upTo:3, low:9.5, over:12.5 }, BAKS:{ upTo:3, low:9.5, over:12.5 }, BAKP:{ upTo:3, low:9.5, over:12.5 } }; // city bakery flat driver pay: one amount up to 3 pieces, another from 4 up

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
}

async function requireAuth(req) {
  const cookieHeader = req.headers.get('cookie') || '';
  const match = cookieHeader.match(/scd_session=([a-f0-9]+)/);
  if (!match) return null;
  const sessionsStore = getStore('flower-sessions');
  const session = await sessionsStore.get(match[1], { type: 'json' });
  if (!session || new Date(session.expires_at) < new Date()) return null;
  return session.username;
}

// A shop's code is the first word of its name ("KF Kensington Flowers" -> "KF").
function codeOfName(name) {
  return String(name || '').trim().split(/\s+/)[0].toUpperCase();
}

// Wholesalers are not in the shop registry: they are a fixed list in the driver
// form's "Pick Up From (Wholesaler)" dropdown, and an order billed to one stores that
// dropdown label as its shop name. KEEP IN STEP with that list in driver.html.
const WHOLESALERS = {
  AM: 'AM AMAZING FLORAL WHOLESALE',
  WFW: 'WFW WEAVER FLORAL WHOLESALE',
  BA: 'BA BERNARD ANDERSON',
  FC: 'FC FLOWER CENTER',
  FS: 'FS FLORISTS SUPPLY',
  SV: 'SV SAVANAH',
  QF: 'QF QFRESH LOGISTICS',
  SB: 'SB SBE WHOLESALE'
};

// The full name that belongs with a shop / billed-to code, or null if nothing uses
// that code. The free wholesaler list is checked first so those lookups cost nothing.
async function nameForCode(code) {
  if (WHOLESALERS[code]) return WHOLESALERS[code];
  const shopStore = getStore('flower-shops');
  const { blobs } = await shopStore.list();
  const shops = await Promise.all(blobs.map(b => shopStore.get(b.key, { type: 'json' })));
  const shop = shops.filter(Boolean).find(sh => codeOfName(sh.name) === code);
  return shop ? shop.name : null;
}

// ---- Week lock (see week-lock.mjs) -----------------------------------------------------------
function isoDay(raw) {
  if (!raw) return null;
  const t = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
  const months = { jan:'01', feb:'02', mar:'03', apr:'04', may:'05', jun:'06', jul:'07', aug:'08', sep:'09', oct:'10', nov:'11', dec:'12' };
  let m = t.match(/^(\d{1,2})-([A-Za-z]{3})[A-Za-z]*-(\d{4})/);
  if (m && months[m[2].toLowerCase()]) return m[3] + '-' + months[m[2].toLowerCase()] + '-' + m[1].padStart(2, '0');
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
  return null;
}
function weekEndOf(order) {
  const day = isoDay(order && order.date) || isoDay(order && order.received_at);
  if (!day) return null;
  const d = new Date(day + 'T12:00:00');
  d.setDate(d.getDate() + ((7 - d.getDay()) % 7));
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
// Returns { locked:[records], response } - response is a 423 when a closed week is touched without a reason.
async function lockCheck(weeks, reason) {
  const locks = getStore('flower-week-locks');
  const hit = [];
  for (const w of [...new Set(weeks.filter(Boolean))]) {
    const rec = await locks.get(w, { type: 'json' }).catch(() => null);
    if (rec && rec.locked) hit.push(rec);
  }
  if (hit.length && !String(reason || '').trim()) {
    return { locked: hit, response: new Response(JSON.stringify({ error: 'Week ending ' + hit[0].week_end + ' is closed (paid). Give a reason to change it.', code: 'week_locked', week_end: hit[0].week_end }), { status: 423, headers: { 'content-type': 'application/json' } }) };
  }
  return { locked: hit, response: null };
}
async function lockLog(recs, entry) {
  const locks = getStore('flower-week-locks');
  for (const rec of recs) {
    rec.changes = rec.changes || [];
    rec.changes.push({ at: new Date().toISOString(), ...entry });
    await locks.setJSON(rec.week_end, rec);
  }
}


// ---- Manual delivery notice ----------------------------------------------------------------------------------
// For an order whose automatic notice was not sent (for example the driver left the shop off and it was added later).
// Same email as orders.mjs sends at submit time; keep the two in step.
const escH = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function fmtTime12(t) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(t || ''));
  if (!m) return '';
  const h = parseInt(m[1], 10);
  return ((h % 12) || 12) + ':' + m[2] + ' ' + (h >= 12 ? 'PM' : 'AM');
}
async function sendNoticeNow(order, photoDataUrl) {
  if (!process.env.RESEND_API_KEY) throw new Error('Email is not set up (no RESEND_API_KEY).');
  if (!order.shop_code) throw new Error('This order has no shop. Set the shop first.');
  const code = String(order.shop_code).toUpperCase();
  const store = getStore('flower-shops');
  const { blobs } = await store.list();
  const shops = (await Promise.all(blobs.map(b => store.get(b.key, { type: 'json' })))).filter(Boolean);
  const shop = shops.find(s => s.name && String(s.name).split(' ')[0].toUpperCase() === code);
  if (!shop) throw new Error('No shop found with code ' + code + '.');
  if (!shop.notify_enabled || !shop.notify_email) throw new Error(shop.name + ' does not have delivery notices turned on (Admin > Shops > Edit).');
  const when = fmtTime12(order.delivery_time) || (order.received_at ? new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Edmonton', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(order.received_at)).replace(/\./g, '').toUpperCase() : '');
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

export default async (req) => {
  const username = await requireAuth(req);
  if (!username) return json({ error: 'Not authenticated' }, 401);

  const url = new URL(req.url);
  const id = decodeURIComponent(url.pathname.split('/').filter(Boolean).pop());
  const store = getStore('flower-orders');

  if (req.method === 'GET') {
    const order = await store.get(id, { type: 'json' });
    if (!order) return json({ error: 'Order not found' }, 404);
    return json(order);
  }

  if (req.method === 'POST' && url.searchParams.get('action') === 'notice') {
    const order = await store.get(id, { type: 'json' });
    if (!order) return json({ error: 'Order not found' }, 404);
    let photo = '';
    if (order.has_photo) { try { photo = (await getStore('flower-order-photos').get(id, { type: 'text' })) || ''; } catch (e) { photo = ''; } }
    try {
      const to = await sendNoticeNow(order, photo);
      order.notice_sent_at = new Date().toISOString();
      order.notice_to = to;
      order.notice_manual_by = username;
      delete order.notice_error;
      await store.setJSON(id, order);
      return json(order);
    } catch (e) {
      return json({ error: String(e.message || e).slice(0, 300) }, 400);
    }
  }

  if (req.method === 'PUT') {
    const existing = await store.get(id, { type: 'json' });
    if (!existing) return json({ error: 'Order not found' }, 404);
    let body;
    try { body = await req.json(); } catch (e) { return json({ error: 'Invalid JSON body' }, 400); }
    const lockReason = body.lock_reason; delete body.lock_reason;
    // A corrected driver must be a real driver code (legacy imports left some wrong ones). Only checked
    // when the driver is actually being changed, so saving other edits on an order whose old code is
    // still wrong does not get blocked. Every change is kept in driver_history.
    let driverChange = null;
    if (body.driver !== undefined) {
      const newDriver = String(body.driver || '').trim().toUpperCase();
      const oldDriver = String(existing.driver || '').trim();
      if (newDriver === oldDriver.toUpperCase()) { delete body.driver; }
      else {
        if (!newDriver) return json({ error: 'Driver cannot be blank' }, 400);
        const dStore = getStore('flower-drivers');
        const rec = await dStore.get(newDriver.toLowerCase(), { type: 'json', consistency: 'strong' }).catch(() => null);
        if (!rec) return json({ error: 'No driver with code ' + newDriver + '. Check the code in Admin > Drivers.' }, 400);
        body.driver = rec.code || newDriver;
        driverChange = { from: oldDriver || null, to: body.driver };
      }
    }
    // Date and Order ID can be corrected from the Edit screen. The date must be a real calendar day (YYYY-MM-DD); the order ID cannot be blank.
    if (body.date !== undefined) {
      const dd = String(body.date || '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dd) || isNaN(new Date(dd + 'T12:00:00Z')) || new Date(dd + 'T12:00:00Z').toISOString().slice(0, 10) !== dd) return json({ error: 'Date must be a real day in the form YYYY-MM-DD' }, 400);
      body.date = dd;
      // Reports, pay and exports find an order by the week in its key, or (if it was filed under another week) by when it was created, up to
      // 7 days after the week ends. A date moved further out than that would drop the order out of every report, so refuse it.
      if (dd !== String(existing.date || '').slice(0, 10)) {
        const km = /^order_(?:(\d{4}-\d{2}-\d{2})_)?(\d+)_/.exec(id);
        if (km) {
          const t = new Date(dd + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + ((7 - t.getUTCDay()) % 7));
          const newWeekEnd = t.toISOString().slice(0, 10);
          if (km[1] !== newWeekEnd) {
            const s = new Date(newWeekEnd + 'T12:00:00Z'); s.setUTCDate(s.getUTCDate() - 6);
            const created = parseInt(km[2], 10);
            if (created < new Date(s.toISOString().slice(0, 10) + 'T00:00:00Z').getTime() - 86400000 || created > new Date(newWeekEnd + 'T23:59:59Z').getTime() + 7 * 86400000) {
              return json({ error: 'This order was entered too long before or after ' + dd + ' to move it there; it would drop out of the reports for that week. Delete it and enter it again with the right date.' }, 400);
            }
          }
        }
      }
    }
    if (body.order_id !== undefined) {
      const oid = String(body.order_id == null ? '' : body.order_id).replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, 60);
      if (!oid) return json({ error: 'Order ID cannot be blank' }, 400);
      body.order_id = oid;
    }
    let updated = { ...existing, ...body, id };
    if (driverChange) updated.driver_history = (existing.driver_history || []).concat([{ ...driverChange, at: new Date().toISOString(), by: username }]);
    const lc = await lockCheck([weekEndOf(existing), weekEndOf(updated)], lockReason);
    if (lc.response) return lc.response;

    // The Override screen sends only a shop CODE. Without this, the stored shop NAME
    // stayed whatever the order was created with, so a corrected order showed the new
    // code beside the old shop's name. The name is now looked up from the code whenever
    // the code changes - and also when the stored name doesn't belong to the code at all
    // (an order corrected before this fix), which repairs it the next time it is saved.
    // A name the caller sends explicitly is respected.
    if (body.shop_code !== undefined && body.shop_full === undefined) {
      const newCode = String(body.shop_code || '').trim().toUpperCase();
      if (newCode) {
        updated.shop_code = newCode;
        const codeChanged = newCode !== String(existing.shop_code || '').trim().toUpperCase();
        const storedName = existing.shop_full || existing.shop || '';
        const nameMismatch = !!storedName && codeOfName(storedName) !== newCode;
        if (codeChanged) {
          // A delivery notice already sent went to the OLD shop. Keep that as history but do not let it pass for a notice to the new shop.
          if (existing.notice_sent_at) updated.notice_prev = { shop: String(existing.shop_code || '').toUpperCase(), to: existing.notice_to || '', at: existing.notice_sent_at };
          delete updated.notice_sent_at; delete updated.notice_to; delete updated.notice_manual_by; delete updated.notice_error;
        }
        if (codeChanged || nameMismatch) {
          try {
            const name = await nameForCode(newCode);
            if (name) updated.shop_full = name;
            // A code nothing uses must not keep the previous shop's name - that is the
            // bug. Blank it (the screen then shows just the code) rather than mislead.
            else if (codeChanged) updated.shop_full = '';
          } catch (e) {
            // Saving a new code beside the old name would recreate the bug, so refuse and
            // let them retry. A repair-only lookup failing shouldn't block their other edits.
            if (codeChanged) return json({ error: 'Could not look up the shop name for ' + newCode + '. Nothing was saved - please try again.' }, 502);
          }
        }
      }
    }

    // If pieces or zone changed, recompute driver_pay from current rates
    // rather than leaving the old stored value in place - reports.mjs
    // prefers a stored driver_pay over recalculating, so a stale value
    // here would silently ignore a corrected piece count or zone.
    const piecesChanged = body.total_pieces !== undefined && body.total_pieces !== existing.total_pieces;
    const zoneChanged = body.zone_code !== undefined && body.zone_code !== existing.zone_code;

    // Christmas greens: set or correct how many pieces are greens. The per-piece rates are taken from the seasonal
    // settings the first time greens are added to an order, then kept with the order, so later rate changes never
    // alter an order already priced. Not for planters or an order tied to an event quote (their price is already set).
    let xmasChanged = false;
    {
      const totalPcs = Math.max(1, parseInt(updated.total_pieces || 1, 10) || 1);
      const noGreens = updated.zone_code === 'SPL' || updated.zone_code === 'SPLO' || !!updated.quote_id || !!updated.shop_pay_source;
      let want = body.xmas_pieces !== undefined ? (parseInt(body.xmas_pieces, 10) || 0) : (parseInt(existing.xmas_pieces, 10) || 0);
      want = noGreens ? 0 : Math.max(0, Math.min(want, totalPcs));
      updated.xmas_pieces = want;
      if (want !== (parseInt(existing.xmas_pieces, 10) || 0)) {
        xmasChanged = true;
        if (want > 0 && !(existing.xmas_driver_rate || existing.xmas_shop_rate)) {
          let xs = { driver_rate: 1.5, shop_rate: 2 };
          try { const st = await getStore('flower-settings').get('seasonal', { type: 'json' }); if (st && st.xmas) xs = { ...xs, ...st.xmas }; } catch (e) {}
          updated.xmas_driver_rate = xs.driver_rate || 0;
          updated.xmas_shop_rate = xs.shop_rate || 0;
        }
        if (want === 0) { updated.xmas_driver_rate = 0; updated.xmas_shop_rate = 0; }
      }
    }
    if (piecesChanged || zoneChanged || xmasChanged) {
      try {
        let r;
        if (zoneChanged) {
          // No historical rate exists for a zone the order never used
          // before - current rates are the only option here. Update the
          // snapshot too, so this becomes the new historical record for
          // this order going forward rather than silently drifting on
          // every future report run.
          const ratesStore = getStore('flower-rates');
          const rates = await ratesStore.get('rates', { type: 'json' }) || {};
          r = rates[updated.zone_code] || {};
          updated.rate_snapshot = r;
        } else {
          // Pieces-only correction: use the rate actually in effect when
          // this order was originally created, not today's rate table -
          // otherwise correcting a typo months later would retroactively
          // apply a rate change that had nothing to do with the mistake.
          // Falls back to current rates only for older orders that predate
          // rate snapshotting entirely.
          if (existing.rate_snapshot) {
            r = existing.rate_snapshot;
          } else {
            const ratesStore = getStore('flower-rates');
            const rates = await ratesStore.get('rates', { type: 'json' }) || {};
            r = rates[updated.zone_code] || {};
          }
        }
        const pieces = parseInt(updated.total_pieces || 1);
        const dist = updated.distance_km ?? null;
        const base = ((updated.zone_code === 'RURALKM' || updated.zone_code === 'WRU') && dist != null)
          ? (r.drate || 0) + (r.perkm || 0) * dist
          : (r.drate || 0);
        const hotR = updated.hot_rate_snapshot || {};
        const rushPremium = updated.rush ? (hotR.drate || 0) : 0;
        const bd = BAKERY_DRIVER[updated.zone_code];
        const baseX = bd ? (pieces > bd.upTo ? bd.over : bd.low) : base, extraX = bd ? 0 : (pieces - 1) * (r.dratex || 0);
        updated.driver_pay = baseX + extraX + (r.gdpi || 0) + rushPremium + (updated.xmas_pieces || 0) * (updated.xmas_driver_rate || 0);
      } catch (e) { /* keep existing driver_pay if rates lookup fails */ }
    }

    await store.setJSON(id, updated);
    if (lc.locked.length) {
      const changedKeys = Object.keys(body).filter(k => JSON.stringify(body[k]) !== JSON.stringify(existing[k]));
      await lockLog(lc.locked, { by: username, id, order_id: existing.order_id, action: 'edited', fields: changedKeys, reason: String(lockReason).trim().slice(0, 300) });
    }
    return json(updated);
  }

  if (req.method === 'DELETE') {
    const existing = await store.get(id, { type: 'json' });
    if (!existing) return json({ error: 'Order not found' }, 404);
    const delReason = url.searchParams.get('reason');
    const dl = await lockCheck([weekEndOf(existing)], delReason);
    if (dl.response) return dl.response;
    if (dl.locked.length) await lockLog(dl.locked, { by: username, id, order_id: existing.order_id, action: 'deleted', reason: String(delReason).trim().slice(0, 300) });
    // Soft delete: keep a copy in the Deleted bin (30 days) so a mistaken delete can be undone.
    await getStore('flower-deleted-orders').setJSON(id, { id, deleted_at: new Date().toISOString(), deleted_by: username, order: existing });
    await store.delete(id);
    if (existing.quote_id) { // free the quote's slot so the delivery can be entered again
      try {
        const qs = getStore('flower-event-quotes'), q = await qs.get(existing.quote_id, { type: 'json', consistency: 'strong' });
        if (q) { q.linked = (q.linked || []).filter(l => l.id !== id); await qs.setJSON(q.id, q); }
      } catch (e) { console.error('quote unlink failed:', e.message); }
    }
    return new Response(null, { status: 204 });
  }

  return json({ error: 'Method not allowed' }, 405);
};

export const config = { path: '/api/orders/*' };
