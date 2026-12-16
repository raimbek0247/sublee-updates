/*
 * SubLee — сервер подписки (Cloudflare Workers, бесплатный тариф).
 *
 * Что делает:
 *  - проверяет ключ у Gumroad (POST /v2/licenses/verify), смотрит возврат / окончание подписки;
 *  - ведёт список компьютеров ключа (не больше MAX_DEVICES), компьютер можно отвязать из плагина;
 *  - даёт отозвать ключ вручную (admin);
 *  - отвечает плагину токеном, подписанным закрытым ключом сервера (ECDSA P-256). Плагин знает только открытый ключ,
 *    поэтому подделать ответ «подписка активна» на компьютере пользователя нельзя.
 *
 * Настройки (wrangler.toml и `wrangler secret put`):
 *  vars:    GUMROAD_PRODUCT_ID, MAX_DEVICES (3), GRACE_DAYS (7), SEEN_DAYS (3, как часто обновлять «был в сети»)
 *  secrets: LICENSE_PRIVATE_KEY (PKCS8 PEM из scripts/sublee-keys.js), ADMIN_TOKEN (длинная случайная строка)
 *  KV:      LIC
 *
 * KV: d:<keyHash> → { devices: [{ m, name, at, seen, ver }] }   r:<keyHash> → { reason, at }
 *
 * API (POST, JSON):
 *  /v1/license    { key, m, name, ver } → { token } | { error, code, devices? }
 *  /v1/deactivate { key, m }            → { ok }
 *  /v1/admin      { action: 'devices'|'reset'|'unlink'|'revoke'|'unrevoke', key | kh, m?, reason? }
 *                 заголовок Authorization: Bearer <ADMIN_TOKEN>
 */

const DAY = 86400000;
const enc = new TextEncoder();

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}
function hex(buf) { return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join(''); }
async function sha256hex(s) { return hex(await crypto.subtle.digest('SHA-256', enc.encode(s))); }
async function keyHash(key) { return (await sha256hex(String(key).trim().toUpperCase())).slice(0, 32); }
function b64(bytes) { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); }
function b64url(str) { return b64(enc.encode(str)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }

/* WebCrypto отдаёт подпись ECDSA как r||s (64 байта); Node в плагине ждёт DER. */
function p1363ToDer(sig) {
  const s = new Uint8Array(sig);
  const int = (b) => { let i = 0; while (i < b.length - 1 && b[i] === 0) i++; b = b.slice(i); return b[0] & 0x80 ? Uint8Array.of(0, ...b) : b; };
  const r = int(s.slice(0, 32)), t = int(s.slice(32));
  return Uint8Array.of(0x30, r.length + t.length + 4, 0x02, r.length, ...r, 0x02, t.length, ...t);
}

let keyCache = null;
async function signingKey(env) {
  if (keyCache) return keyCache;
  const pem = String(env.LICENSE_PRIVATE_KEY || '').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  keyCache = await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  return keyCache;
}
async function makeToken(env, payload) {
  const part = b64url(JSON.stringify(payload));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, await signingKey(env), enc.encode('SubLee-license/1\n' + part));
  return part + '.' + b64(p1363ToDer(sig));
}

async function gumroad(env, key) {
  const body = new URLSearchParams({ product_id: env.GUMROAD_PRODUCT_ID, license_key: key, increment_uses_count: 'false' });
  const r = await fetch('https://api.gumroad.com/v2/licenses/verify', { method: 'POST', body });
  if (r.status >= 500) throw new Error('gumroad ' + r.status);
  let j = {};
  try { j = await r.json(); } catch (e) { if (r.status !== 404) throw new Error('gumroad bad json'); }
  if (!j.success) return { valid: false };
  const p = j.purchase || {}, out = { valid: true, st: 'active', email: p.email || '', msg: '', warn: '' };
  if (p.refunded || p.chargebacked || p.disputed) { out.st = 'inactive'; out.msg = 'Покупка по этому ключу возвращена или оспорена.'; }
  else if (p.subscription_ended_at) { out.st = 'inactive'; out.msg = 'Подписка закончилась. Продли её, и плагин снова заработает.'; }
  else if (p.subscription_failed_at) out.warn = 'Не прошла оплата подписки. Обнови карту, иначе подписка скоро отключится.';
  else if (p.subscription_cancelled_at) out.warn = 'Подписка отменена и не продлится. Плагин работает до конца оплаченного периода.';
  return out;
}

async function getDevices(env, kh) { return (await env.LIC.get('d:' + kh, 'json')) || { devices: [] }; }
async function putDevices(env, kh, d) { await env.LIC.put('d:' + kh, JSON.stringify(d)); }

async function license(env, b) {
  const key = String(b.key || '').trim(), m = String(b.m || '');
  if (!key || key.length > 200 || !/^[0-9a-f]{32}$/.test(m)) return json({ error: 'Неверный запрос.', code: 'bad' }, 400);
  const kh = await keyHash(key);
  const revoked = await env.LIC.get('r:' + kh, 'json');
  if (revoked) return json({ error: 'Этот ключ отключён' + (revoked.reason ? ': ' + revoked.reason : '') + '.', code: 'revoked' });
  const g = await gumroad(env, key);
  if (!g.valid) return json({ error: 'Ключ не подошёл: такого ключа нет, он отключён или подписка закончилась.', code: 'invalid' });

  const now = Date.now(), max = Number(env.MAX_DEVICES || 3);
  const d = await getDevices(env, kh);
  let dev = d.devices.find((x) => x.m === m), changed = false;
  if (!dev) {
    if (g.st === 'active' && max > 0 && d.devices.length >= max)
      return json({ error: 'Достигнут лимит компьютеров.', code: 'devices', devices: d.devices.map((x) => ({ name: x.name, seen: x.seen })) });
    dev = { m, name: String(b.name || '').slice(0, 40), at: now };
    d.devices.push(dev);
    changed = true;
  }
  const ver = String(b.ver || '').slice(0, 20);
  if (dev.ver !== ver) { dev.ver = ver; changed = true; }
  /* Бесплатный KV даёт 1000 записей в сутки. Плагин проверяет ключ раз в 12 ч, поэтому пишем только при
   * изменении списка или версии, а «когда был в сети» обновляем не чаще раза в SEEN_DAYS дней. */
  if (!dev.seen || now - dev.seen > Number(env.SEEN_DAYS || 3) * DAY) { dev.seen = now; changed = true; }
  if (changed) await putDevices(env, kh, d);

  const grace = Number(env.GRACE_DAYS || 7) * DAY;
  const token = await makeToken(env, { v: 1, kh, m, st: g.st, msg: g.msg, warn: g.warn, email: g.email, iat: now, exp: now + grace });
  return json({ token });
}

async function deactivate(env, b) {
  const key = String(b.key || '').trim(), m = String(b.m || '');
  if (!key || !m) return json({ error: 'Неверный запрос.', code: 'bad' }, 400);
  const g = await gumroad(env, key);                      // отвязать может только тот, у кого настоящий ключ
  if (!g.valid) return json({ error: 'Ключ не подошёл.', code: 'invalid' });
  const kh = await keyHash(key), d = await getDevices(env, kh);
  d.devices = d.devices.filter((x) => x.m !== m);
  await putDevices(env, kh, d);
  return json({ ok: true });
}

/* сравнение токена за постоянное время: сравниваем хеши, а не строки */
async function sameSecret(a, b) {
  const [x, y] = await Promise.all([a, b].map((v) => crypto.subtle.digest('SHA-256', enc.encode(String(v)))));
  const p = new Uint8Array(x), q = new Uint8Array(y);
  let diff = 0;
  for (let i = 0; i < p.length; i++) diff |= p[i] ^ q[i];
  return diff === 0;
}

async function admin(env, req, b) {
  const auth = req.headers.get('authorization') || '';
  if (!env.ADMIN_TOKEN || env.ADMIN_TOKEN.length < 24 || !(await sameSecret(auth, 'Bearer ' + env.ADMIN_TOKEN))) return json({ error: 'forbidden' }, 403);
  const kh = b.kh ? String(b.kh) : await keyHash(b.key || '');
  if (b.action === 'devices') return json({ kh, revoked: await env.LIC.get('r:' + kh, 'json'), ...(await getDevices(env, kh)) });
  if (b.action === 'reset') { await env.LIC.delete('d:' + kh); return json({ ok: true, kh }); }
  if (b.action === 'unlink') { const d = await getDevices(env, kh); d.devices = d.devices.filter((x) => x.m !== b.m); await putDevices(env, kh, d); return json({ ok: true, kh, devices: d.devices }); }
  if (b.action === 'revoke') { await env.LIC.put('r:' + kh, JSON.stringify({ reason: String(b.reason || ''), at: Date.now() })); return json({ ok: true, kh }); }
  if (b.action === 'unrevoke') { await env.LIC.delete('r:' + kh); return json({ ok: true, kh }); }
  return json({ error: 'unknown action' }, 400);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === 'GET' && url.pathname === '/') return json({ service: 'sublee-license', ok: true });
    if (req.method !== 'POST') return json({ error: 'method' }, 405);
    let b;
    try { b = await req.json(); } catch (e) { return json({ error: 'Неверный запрос.', code: 'bad' }, 400); }
    try {
      if (url.pathname === '/v1/license') return await license(env, b);
      if (url.pathname === '/v1/deactivate') return await deactivate(env, b);
      if (url.pathname === '/v1/admin') return await admin(env, req, b);
      return json({ error: 'not found' }, 404);
    } catch (e) {
      return json({ error: 'Сервер подписки временно недоступен.', code: 'server' }, 502);   // плагин считает это «нет связи»
    }
  },
};
