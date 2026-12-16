#!/usr/bin/env node
/*
 * Проверяет, что в репозитории лежит защищённый релиз (запускается в CI перед публикацией):
 *  - update.json содержит size, sha256 и подпись sig, и они сходятся с SubLee-update.zip;
 *  - архив собран scripts/build-release.js: есть SubFlow/integrity.json, ключи вшиты, исходники обфусцированы;
 *  - в SubFlow/version.json вшит адрес обновлений https://… (updateUrl);
 *  - если в репозитории есть keys/release-public.pem, подписи update.json и integrity.json проверяются им.
 * Только встроенные модули Node: зависимостей ставить не нужно.
 */
'use strict';
const fs = require('fs');
const zlib = require('zlib');
const crypto = require('crypto');

const problems = [];
const upd = JSON.parse(fs.readFileSync('update.json', 'utf8'));
const zipBuf = fs.readFileSync(upd.zip && !/^https?:/.test(upd.zip) ? upd.zip : 'SubLee-update.zip');

/* минимальное чтение zip (central directory) */
function readZip(buf) {
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('не zip');
  const n = buf.readUInt16LE(eocd + 10); let p = buf.readUInt32LE(eocd + 16); const out = {};
  for (let i = 0; i < n; i++) {
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), nlen = buf.readUInt16LE(p + 28);
    const elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nlen).toString('utf8');
    const lh = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    const data = buf.slice(lh, lh + csize);
    if (!name.endsWith('/')) out[name] = method === 8 ? zlib.inflateRawSync(data) : data;
    p += 46 + nlen + elen + clen;
  }
  return out;
}
const files = readZip(zipBuf);
const get = (n) => files['SubFlow/' + n];

if (upd.size !== zipBuf.length) problems.push('update.json size ' + upd.size + ' ≠ размер архива ' + zipBuf.length);
const sha = crypto.createHash('sha256').update(zipBuf).digest('hex');
if (upd.sha256 !== sha) problems.push('update.json sha256 не совпадает с архивом (' + sha + ')');
if (!upd.sig) problems.push('update.json не подписан (нет sig)');
const integ = get('integrity.json');
if (!integ) problems.push('в архиве нет SubFlow/integrity.json — архив собран не через build-release.js');
const eng = get('js/engine.js'), lic = get('js/license.js');
if (!eng || eng.includes('/*@SUBLEE_RELEASE_PUBKEY@*/')) problems.push('js/engine.js без вшитого ключа релизов');
if (!lic || lic.includes('/*@SUBLEE_BUILD@*/')) problems.push('js/license.js без вшитых настроек подписки');
if (lic && /function checkIntegrity|verifyGumroad/.test(lic)) problems.push('js/license.js не обфусцирован');
if (get('license-config.json')) problems.push('в релизе остался license-config.json');
{
  let vj = null;
  try { vj = JSON.parse(String(get('version.json') || '')); } catch (e) { /* ниже */ }
  if (!vj) problems.push('в архиве нет читаемого SubFlow/version.json');
  else {
    if (String(vj.version) !== String(upd.version)) problems.push('версия в архиве (' + vj.version + ') ≠ update.json (' + upd.version + ')');
    if (!/^https:\/\/\S+$/.test(String(vj.updateUrl || ''))) problems.push('в version.json не вшит адрес обновлений (updateUrl): кнопка обновления у покупателя будет пустой');
  }
}

if (fs.existsSync('keys/release-public.pem')) {
  const pub = fs.readFileSync('keys/release-public.pem', 'utf8');
  const v = (msg, sig) => { try { return crypto.createVerify('SHA256').update(msg, 'utf8').verify(pub, String(sig || ''), 'base64'); } catch (e) { return false; } };
  if (upd.sig && !v('SubLee-update/1\n' + upd.version + '\n' + upd.size + '\n' + upd.sha256 + '\n', upd.sig)) problems.push('подпись update.json не сходится с keys/release-public.pem');
  if (integ) {
    const m = JSON.parse(integ.toString('utf8'));
    const msg = 'SubLee-integrity/1\n' + Object.keys(m.files).sort().map((k) => k + ' ' + m.files[k] + '\n').join('');
    if (!v(msg, m.sig)) problems.push('подпись integrity.json не сходится с keys/release-public.pem');
    for (const [k, h] of Object.entries(m.files)) {
      const f = get(k);
      if (!f || crypto.createHash('sha256').update(f).digest('hex') !== h) problems.push('integrity.json: не сходится ' + k);
    }
  }
} else problems.push('нет keys/release-public.pem: подписи проверить нечем');

if (problems.length) { console.log('Релиз НЕ готов к публикации:\n - ' + problems.join('\n - ')); process.exit(1); }
console.log('OK: релиз подписан и защищён.');
