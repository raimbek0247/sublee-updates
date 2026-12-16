#!/usr/bin/env node
/*
 * Ключи SubLee (ECDSA P-256). Запускать один раз:
 *   node scripts/sublee-keys.js keygen <папка вне репозитория>
 *
 * Создаёт:
 *   release-private.pem  — подпись релизов (update.json + integrity.json). Хранить только у себя, с резервной копией.
 *   release-public.pem   — вшивается в плагин при сборке.
 *   license-private.pem  — подпись ответов сервера подписки. Кладётся в Cloudflare: wrangler secret put LICENSE_PRIVATE_KEY
 *   license-public.pem   — вшивается в плагин при сборке.
 * Закрытые ключи никогда не коммитить и не загружать в GitHub.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const [cmd, dir] = process.argv.slice(2);
if (cmd !== 'keygen' || !dir) { console.error('usage: node sublee-keys.js keygen <dir>'); process.exit(2); }
fs.mkdirSync(dir, { recursive: true });
for (const name of ['release', 'license']) {
  const priv = path.join(dir, name + '-private.pem');
  if (fs.existsSync(priv)) { console.error('Уже есть ' + priv + ' — не перезаписываю.'); process.exit(1); }
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  fs.writeFileSync(priv, privateKey, { mode: 0o600 });
  fs.writeFileSync(path.join(dir, name + '-public.pem'), publicKey);
}
console.log('Готово: ' + path.resolve(dir));
