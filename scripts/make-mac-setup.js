#!/usr/bin/env node
/*
 * Архив установки SubLee для Mac из готовой (подписанной) сборки:
 *
 *   node scripts/make-mac-setup.js --release out/SubLee-update.zip --out out/SubLee-Setup-Mac-2.5.1.zip
 *
 * Внутри: SubLee-Setup-Mac/{install.command, uninstall.command, README.txt, SubFlow/…}.
 * Права записываются как в Unix (команды исполняемые), даже если архив собирается на Windows:
 * иначе «Архиватор» macOS распакует install.command без права на запуск.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');

function arg(name) { const i = process.argv.indexOf('--' + name); return i < 0 ? '' : process.argv[i + 1] || ''; }
function die(m) { console.error('Ошибка: ' + m); process.exit(1); }

const release = arg('release'), out = arg('out');
if (!release || !out) die('нужны --release <SubLee-update.zip> и --out <SubLee-Setup-Mac-x.y.z.zip>');
const MAC = path.join(__dirname, '..', 'installer', 'mac');
const TOP = 'SubLee-Setup-Mac/';
const UNIX_MADE = 0x0314;                         // «создано в Unix», версия 2.0
const MODE_FILE = 0o100644, MODE_EXEC = 0o100755, MODE_DIR = 0o040755;

const src = new AdmZip(release);
const ents = src.getEntries();
if (!ents.some((e) => e.entryName === 'SubFlow/index.html')) die(release + ': нет SubFlow/index.html');
if (!ents.some((e) => e.entryName === 'SubFlow/integrity.json')) console.warn('Внимание: в сборке нет integrity.json (это не релизная сборка?)');
let ver = '';
try { ver = JSON.parse(src.readAsText('SubFlow/version.json')).version; } catch (e) { /* ignore */ }

const zip = new AdmZip();
function add(name, data, mode) {
  zip.addFile(name, data);
  const e = zip.getEntry(name);
  e.header.made = UNIX_MADE;
  e.header.attr = (mode << 16) >>> 0;
}
const dirs = new Set();
function addDirs(rel) {
  const parts = rel.split('/'); parts.pop();
  for (let i = 1; i <= parts.length; i++) {
    const d = parts.slice(0, i).join('/') + '/';
    if (!dirs.has(d)) { dirs.add(d); add(TOP + d, Buffer.alloc(0), MODE_DIR); }
  }
}
add(TOP, Buffer.alloc(0), MODE_DIR);
for (const f of ['install.command', 'uninstall.command', 'README.txt']) {
  const data = fs.readFileSync(path.join(MAC, f));
  if (/\r\n/.test(data.toString('utf8'))) die(f + ': переводы строк Windows (CRLF) сломают скрипт на Mac');
  add(TOP + f, data, /\.command$/.test(f) ? MODE_EXEC : MODE_FILE);
}
for (const e of ents) {
  if (e.isDirectory) continue;
  addDirs(e.entryName);
  add(TOP + e.entryName, e.getData(), MODE_FILE);
}
fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
zip.writeZip(out);
console.log('Готово: ' + out + (ver ? ' (SubLee ' + ver + ')' : '') + ', файлов: ' + zip.getEntries().length);
