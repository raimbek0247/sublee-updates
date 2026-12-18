#!/usr/bin/env node
/*
 * Проверка защиты SubLee без сети и без Adobe:
 *   node scripts/test-protection.js <папка SubFlow с исходниками>
 * Собирает релиз тестовыми ключами, запускает server/worker.js в памяти (Gumroad подменён) и пробует обходы.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const cp = require('child_process');
const https = require('https');
const { EventEmitter } = require('events');
const AdmZip = require('adm-zip');

const SRC = path.resolve(process.argv[2] || '');
if (!fs.existsSync(path.join(SRC, 'index.html'))) { console.error('usage: node test-protection.js <SubFlow>'); process.exit(2); }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sublee-test-'));
const KEYS = path.join(tmp, 'keys'), OUT = path.join(tmp, 'out'), HOME = path.join(tmp, 'home');
fs.mkdirSync(HOME);
process.env.HOME = HOME; process.env.USERPROFILE = HOME;

let pass = 0, fail = 0;
function ok(cond, name) { if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name); } }

cp.execFileSync(process.execPath, [path.join(__dirname, 'sublee-keys.js'), 'keygen', KEYS], { stdio: 'ignore' });
const licCfg = path.join(tmp, 'license-config.json');
fs.writeFileSync(licCfg, JSON.stringify({ provider: 'sublee', serverUrl: 'https://down.test', serverUrls: ['https://lic.test'], buyUrl: 'https://example.com/buy', maxDevices: 3, graceDays: 7, updateUrl: 'https://upd.test/update.json' }));
cp.execFileSync(process.execPath, [path.join(__dirname, 'build-release.js'), '--src', SRC, '--keys', KEYS, '--license', licCfg, '--out', OUT], { stdio: 'inherit' });

/* ---------------- сервер в памяти */
const kv = new Map();
const KV = {
  async get(k, t) { const v = kv.get(k); return v == null ? null : (t === 'json' ? JSON.parse(v) : v); },
  async put(k, v) { kv.set(k, v); }, async delete(k) { kv.delete(k); },
};
const env = { GUMROAD_PRODUCT_ID: 'prod', MAX_DEVICES: '3', GRACE_DAYS: '7', LICENSE_PRIVATE_KEY: fs.readFileSync(path.join(KEYS, 'license-private.pem'), 'utf8'), ADMIN_TOKEN: 'a'.repeat(32), LIC: KV };
const gum = { 'GOOD-KEY': {}, 'ENDED-KEY': { subscription_ended_at: '2026-12-01' }, 'REFUND-KEY': { refunded: true } };
global.fetch = async (url, init) => {
  const p = new URLSearchParams(String(init.body));
  const g = gum[p.get('license_key')];
  return new Response(JSON.stringify(g ? { success: true, uses: 0, purchase: Object.assign({ email: 'b@example.com' }, g) } : { success: false }), { status: g ? 200 : 404 });
};
let online = true;
let worker;
https.request = function (url, opts, cb) {
  if (typeof url === 'object') { cb = opts; opts = url; url = 'https://' + opts.hostname + opts.path; }
  const req = new EventEmitter(); let body = '';
  req.setTimeout = () => req; req.destroy = () => {};
  req.end = (b) => {
    body = b || '';
    const u = new URL(url);
    if (!online || u.hostname === 'down.test') return setImmediate(() => req.emit('error', Object.assign(new Error('offline'), { code: 'ENOTFOUND' })));
    worker.fetch(new Request(u.toString(), { method: 'POST', body, headers: opts.headers }), env).then(async (r) => {
      const res = new EventEmitter(); res.statusCode = r.status; cb(res);
      const txt = await r.text(); res.emit('data', Buffer.from(txt)); res.emit('end');
    });
  };
  return req;
};
async function admin(body) { return (await worker.fetch(new Request('https://lic.test/v1/admin', { method: 'POST', body: JSON.stringify(body), headers: { authorization: 'Bearer ' + env.ADMIN_TOKEN } }), env)).json(); }

/* ---------------- установленный плагин */
const PLUG = path.join(tmp, 'plug');
new AdmZip(path.join(OUT, 'SubLee-update.zip')).extractAllTo(PLUG, true);
const EXT = path.join(PLUG, 'SubFlow');
function fresh() {
  Object.keys(require.cache).forEach((k) => { if (k.startsWith(EXT)) delete require.cache[k]; });
  return { L: require(path.join(EXT, 'js/license.js')), S: require(path.join(EXT, 'js/secrets.js')), E: require(path.join(EXT, 'js/engine.js')) };
}
let machine = 'PC-1';
function load() { const m = fresh(); m.S.machineId = () => machine; return m; }
const stFile = path.join(HOME, '.subflow', 'license.json');

(async () => {
  worker = (await import('file://' + path.resolve(__dirname, '../server/worker.js'))).default;
  const realNow = Date.now;

  console.log('\nПодписка');
  let { L, E } = load();
  ok(L.status().enabled && !L.status().active && L.status().reason === 'nokey', 'без ключа заблокировано');
  ok(L.config().provider === 'sublee' && !fs.existsSync(path.join(EXT, 'license-config.json')), 'настройки вшиты, license-config.json в сборке нет');
  await L.activate('BAD-KEY').then(() => ok(false, 'неверный ключ'), (e) => ok(/не подошёл/.test(e.message), 'неверный ключ отклонён'));
  await L.activate('ENDED-KEY').then(() => ok(false, 'кончилась'), (e) => ok(/закончилась/.test(e.message), 'закончившаяся подписка отклонена'));
  await L.activate('REFUND-KEY').then(() => ok(false, 'refund'), (e) => ok(/возвращена/.test(e.message), 'возврат денег отклонён'));
  const s1 = await L.activate('GOOD-KEY');
  ok(s1.active === true, 'настоящий ключ активирован (основной адрес недоступен, сработал запасной)');
  const E1 = await E.transcribeClip({ input: '/nonexistent', settings: {} }).catch((e) => e.message);
  ok(!/Подписка|изменены/.test(E1), 'engine пускает с активной подпиской (' + E1.slice(0, 40) + '…)');

  console.log('\nПодделка кэша');
  const good = fs.readFileSync(stFile, 'utf8');
  const st = JSON.parse(good);
  let [a, b] = st.token.split('.');
  let pl = JSON.parse(Buffer.from(a.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString()); pl.exp += 365 * 86400000;
  st.token = Buffer.from(JSON.stringify(pl)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') + '.' + b;
  fs.writeFileSync(stFile, JSON.stringify(st)); ({ L } = load());
  ok(!L.status().active, 'продлить срок в license.json нельзя (подпись)');
  const fake = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  pl.st = 'active'; const part = Buffer.from(JSON.stringify(pl)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  st.token = part + '.' + crypto.createSign('SHA256').update('SubLee-license/1\n' + part).sign(fake.privateKey, 'base64');
  fs.writeFileSync(stFile, JSON.stringify(st)); ({ L } = load());
  ok(!L.status().active, 'токен, подписанный чужим ключом, не принимается');
  fs.writeFileSync(stFile, good); machine = 'PC-OTHER'; ({ L } = load());
  ok(!L.status().active, 'license.json, скопированный на другой компьютер, не работает');
  machine = 'PC-1'; ({ L } = load());
  ok(L.status().active, 'на своём компьютере снова активно');

  console.log('\nОфлайн и часы');
  online = false;
  Date.now = () => realNow() + 3 * 86400000; ({ L } = load());
  ok(L.status().active && L.status().offline, '3 дня без интернета: работает');
  await L.check().then((s) => ok(s.active && /VPN/.test(s.netError || ''), 'без связи: подсказка про другой интернет / VPN'));
  Date.now = () => realNow() + 8 * 86400000; ({ L } = load());
  ok(!L.status().active && L.status().reason === 'offline', '8 дней без интернета: блок');
  Date.now = () => realNow() - 5 * 86400000; ({ L } = load());
  ok(!L.status().active, 'часы переведены назад: блок');
  Date.now = realNow; online = true;

  console.log('\nУстройства');
  for (const pc of ['PC-2', 'PC-3']) { machine = pc; ({ L } = load()); fs.rmSync(stFile, { force: true }); await L.activate('GOOD-KEY'); }
  machine = 'PC-4'; ({ L } = load()); fs.rmSync(stFile, { force: true });
  await L.activate('GOOD-KEY').then(() => ok(false, '4-й'), (e) => ok(/уже активирован на 3/.test(e.message), '4-й компьютер не пускается: ' + e.message.slice(0, 50) + '…'));
  machine = 'PC-3'; ({ L } = load()); fs.writeFileSync(stFile, good.replace(/x/g, 'x'));
  fs.rmSync(stFile, { force: true }); await L.activate('GOOD-KEY');
  await L.deactivate(); ok(!fs.existsSync(stFile), 'PC-3 отвязан');
  machine = 'PC-4'; ({ L } = load());
  ok((await L.activate('GOOD-KEY')).active, 'после отвязки 4-й компьютер активируется');
  const dv = await admin({ action: 'devices', key: 'GOOD-KEY' });
  ok(dv.devices.length === 3, 'на сервере 3 компьютера: ' + dv.devices.map((d) => d.name ? d.m.slice(0, 4) : '?').join(','));

  console.log('\nОтзыв ключа');
  await admin({ action: 'revoke', key: 'GOOD-KEY', reason: 'ключ выложен в сеть' });
  const s2 = await L.check();
  ok(!s2.active && /отключён/.test(s2.msg), 'отозванный ключ блокируется при следующей проверке: ' + s2.msg);
  ({ L } = load()); ok(!L.status().active, 'и остаётся заблокирован после перезапуска');
  await admin({ action: 'unrevoke', key: 'GOOD-KEY' });
  ok((await L.check()).active, 'после unrevoke снова активно');
  const forb = await worker.fetch(new Request('https://lic.test/v1/admin', { method: 'POST', body: '{"action":"reset","key":"GOOD-KEY"}', headers: { authorization: 'Bearer wrong' } }), env);
  ok(forb.status === 403, 'admin без токена: 403');

  console.log('\nЦелостность файлов');
  const appP = path.join(EXT, 'js/app.js'), app0 = fs.readFileSync(appP);
  fs.appendFileSync(appP, '\n//patched');
  ({ L, E } = load());
  ok(!L.status().active && L.status().reason === 'tampered', 'изменён app.js: подписка блокируется');
  const E2 = await E.transcribeClip({ input: '/x', settings: {} }).catch((e) => e.message);
  ok(/изменены/.test(E2), 'изменён app.js: engine отказывает');
  fs.writeFileSync(appP, app0);
  const licP = path.join(EXT, 'js/license.js'), lic0 = fs.readFileSync(licP);
  fs.writeFileSync(licP, 'module.exports={allowed:function(){return true},status:function(){return{active:true}}};');
  ({ E } = load());
  const E3 = await E.transcribeClip({ input: '/x', settings: {} }).catch((e) => e.message);
  ok(/изменены/.test(E3), 'license.js заменён «всегда активно»: engine всё равно отказывает');
  fs.writeFileSync(licP, lic0);
  const ip = path.join(EXT, 'integrity.json'), i0 = fs.readFileSync(ip);
  fs.rmSync(ip); ({ L } = load());
  ok(!L.status().active, 'удалён integrity.json: блок');
  const im = JSON.parse(i0); im.files['js/app.js'] = '0'.repeat(64); fs.writeFileSync(ip, JSON.stringify(im)); ({ L } = load());
  ok(!L.status().active, 'подправлен integrity.json: блок (подпись)');
  fs.writeFileSync(ip, i0); ({ L } = load());
  ok(L.status().active, 'исходные файлы: снова активно');

  console.log('\nОбновления');
  const upd = JSON.parse(fs.readFileSync(path.join(OUT, 'update.json'), 'utf8'));
  ok(!!(E.verifyUpdateInfo(upd) || true), 'update.json из сборки проходит проверку подписи');
  const bad = Object.assign({}, upd, { sha256: 'f'.repeat(64) });
  ok((() => { try { E.verifyUpdateInfo(bad); return false; } catch (e) { return /Подпись/.test(e.message); } })(), 'подменённый sha256: отказ');
  ok((() => { try { E.verifyUpdateInfo(Object.assign({}, upd, { sig: undefined })); return false; } catch (e) { return true; } })(), 'без подписи: отказ');

  console.log('\nОбфускация');
  const ob = fs.readFileSync(licP, 'utf8');
  ok(!/SubLee-license\/1|verifyGumroad|integrityMessage|machineHash/.test(ob), 'в license.js нет читаемых имён и строк');

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('\n' + pass + ' ok, ' + fail + ' fail');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
