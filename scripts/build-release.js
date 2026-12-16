#!/usr/bin/env node
/*
 * Сборка релиза SubLee с защитой.
 *
 *   cd scripts && npm ci
 *   node build-release.js --src <папка SubFlow | архив .zip> --keys <папка с ключами> --license <license-config.json> \
 *        --out <папка> [--update-url https://…/update.json] [--url-zip SubLee-update.zip] [--restart]
 *        [--log-keep 5] [--no-obfuscate] [--allow-demo]
 *
 * Что делает:
 *  1. копирует плагин во временную папку;
 *  2. вшивает настройки подписки и открытые ключи в js/license.js и js/engine.js (license-config.json из сборки убирается);
 *  3. обфусцирует js/license.js, js/engine.js, js/secrets.js (сильно) и js/app.js (легко);
 *  4. пишет SubFlow/integrity.json: SHA-256 каждого файла, подписанный release-private.pem;
 *  5. собирает SubLee-update.zip и подписанный update.json (version, size, sha256, sig).
 *
 * Адрес обновлений (updateUrl из license-config.json или --update-url) вшивается в version.json, чтобы кнопка
 * обновления у покупателя работала без настроек. В version.json для покупателя остаются только последние
 * записи журнала изменений (--log-keep, по умолчанию 5).
 *
 * Читаемые исходники в релиз не попадают: храни их отдельно (не в публичном репозитории).
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const AdmZip = require('adm-zip');

function arg(name, def) { const i = process.argv.indexOf('--' + name); return i < 0 ? def : (process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : true); }
function die(msg) { console.error('Ошибка: ' + msg); process.exit(1); }

const src = arg('src'), keys = arg('keys'), licFile = arg('license'), out = arg('out');
if (!src || !keys || !licFile || !out) die('нужны --src, --keys, --license, --out');
const obfuscate = !arg('no-obfuscate', false);

const read = (p) => fs.readFileSync(p, 'utf8');
const releasePriv = read(path.join(keys, 'release-private.pem'));
const releasePub = read(path.join(keys, 'release-public.pem'));
const licensePub = fs.existsSync(path.join(keys, 'license-public.pem')) ? read(path.join(keys, 'license-public.pem')) : '';
// закрытый и открытый ключ релизов должны быть парой
{ const s = crypto.sign('sha256', Buffer.from('pair'), releasePriv); if (!crypto.verify('sha256', Buffer.from('pair'), releasePub, s)) die('release-private.pem и release-public.pem не пара'); }

/* 1. копия */
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sublee-build-'));
const root = path.join(work, 'SubFlow');
if (/\.zip$/i.test(src)) {
  new AdmZip(src).extractAllTo(work, true);
  if (!fs.existsSync(path.join(root, 'index.html'))) die('в архиве нет SubFlow/index.html');
} else {
  fs.cpSync(src, root, { recursive: true });
}
const ver = JSON.parse(read(path.join(root, 'version.json'))).version;
if (!/^\d+(\.\d+){0,3}$/.test(ver)) die('нет версии в version.json');

/* 2. вшиваем настройки и ключи */
const lc = JSON.parse(read(licFile));
const cfg = {};
['provider', 'productId', 'serverUrl', 'serverUrls', 'buyUrl', 'manageUrl', 'supportEmail', 'graceDays', 'recheckHours', 'maxDevices'].forEach((k) => { if (lc[k] !== undefined) cfg[k] = lc[k]; });
cfg.provider = String(cfg.provider || '').toLowerCase();
if (!['sublee', 'gumroad', 'demo'].includes(cfg.provider)) die('provider в license-config.json должен быть sublee, gumroad или demo');
if (cfg.provider === 'sublee' && !/^https:\/\//.test(cfg.serverUrl || '')) die('для provider "sublee" нужен serverUrl https://…');
if (cfg.provider === 'sublee' && !licensePub) die('для provider "sublee" нужен license-public.pem');
if (cfg.provider === 'gumroad' && !cfg.productId) die('для provider "gumroad" нужен productId');
if (cfg.provider === 'demo' && !arg('allow-demo', false)) die('provider "demo" пускает любого с демо-ключом: такой релиз выкладывать нельзя (для теста добавь --allow-demo)');
const updateUrl = String(arg('update-url', '') || lc.updateUrl || '').trim();
if (!/^https:\/\/[^\s]+$/.test(updateUrl)) die('нужен адрес обновлений https://…/update.json: поле updateUrl в license-config.json или --update-url');
const BUILD = { version: ver, cfg, licenseKey: licensePub, releaseKey: releasePub };

function bake(rel, marker, replacement) {
  const p = path.join(root, rel), s = read(p);
  const i = s.indexOf(marker);
  if (i < 0 || s.indexOf(marker, i + 1) >= 0) die(rel + ': метка ' + marker + ' не найдена или встречается дважды');
  fs.writeFileSync(p, s.replace(marker, replacement));
}
bake('js/license.js', 'var BUILD = null; /*@SUBLEE_BUILD@*/', 'var BUILD = ' + JSON.stringify(BUILD) + ';');
bake('js/engine.js', "var UPDATE_PUBKEY = ''; /*@SUBLEE_RELEASE_PUBKEY@*/", 'var UPDATE_PUBKEY = ' + JSON.stringify(releasePub) + ';');
fs.rmSync(path.join(root, 'license-config.json'), { force: true });

/* 2б. адрес обновлений и короткий журнал изменений для покупателя */
{
  const vp = path.join(root, 'version.json'), vj = JSON.parse(read(vp));
  vj.updateUrl = updateUrl;
  const keep = Number(arg('log-keep', 5));
  if (Array.isArray(vj.log) && keep > 0) vj.log = vj.log.slice(0, keep);
  fs.writeFileSync(vp, JSON.stringify(vj, null, 2) + '\n');
}

/* 3. обфускация */
if (obfuscate) {
  const JO = require('javascript-obfuscator');
  const strong = {
    target: 'node', compact: true, controlFlowFlattening: true, controlFlowFlatteningThreshold: 0.5,
    deadCodeInjection: true, deadCodeInjectionThreshold: 0.2, stringArray: true, stringArrayEncoding: ['base64'],
    stringArrayThreshold: 1, splitStrings: true, splitStringsChunkLength: 8, identifierNamesGenerator: 'hexadecimal',
    // модули CommonJS: «глобальные» имена на самом деле локальны для файла
    renameGlobals: true,
    selfDefending: false, transformObjectKeys: true, numbersToExpressions: true, unicodeEscapeSequence: false,
  };
  const light = {
    target: 'browser', compact: true, controlFlowFlattening: false, deadCodeInjection: false, stringArray: true,
    stringArrayThreshold: 0.5, identifierNamesGenerator: 'hexadecimal', renameGlobals: false, unicodeEscapeSequence: false,
  };
  const plan = { 'js/license.js': strong, 'js/engine.js': strong, 'js/secrets.js': strong, 'js/app.js': light };
  for (const [rel, opt] of Object.entries(plan)) {
    const p = path.join(root, rel);
    if (!fs.existsSync(p)) continue;
    fs.writeFileSync(p, JO.obfuscate(read(p), Object.assign({ seed: crypto.randomInt(1, 2 ** 31) }, opt)).getObfuscatedCode());
  }
}

/* 4. integrity.json */
function walk(dir, base = '') {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const rel = base ? base + '/' + e.name : e.name;
    return e.isDirectory() ? walk(path.join(dir, e.name), rel) : [rel];
  });
}
const files = {};
walk(root).filter((rel) => rel !== 'integrity.json').sort().forEach((rel) => {
  files[rel] = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, rel))).digest('hex');
});
const imsg = 'SubLee-integrity/1\n' + Object.keys(files).sort().map((k) => k + ' ' + files[k] + '\n').join('');
const isig = crypto.createSign('SHA256').update(imsg, 'utf8').sign(releasePriv, 'base64');
fs.writeFileSync(path.join(root, 'integrity.json'), JSON.stringify({ v: 1, version: ver, files, sig: isig }, null, 1));

/* 5. архив + update.json */
fs.mkdirSync(out, { recursive: true });
const zipName = arg('url-zip', 'SubLee-update.zip');
const zipPath = path.join(out, path.basename(zipName));
const zip = new AdmZip();
zip.addLocalFolder(root, 'SubFlow');
zip.writeZip(zipPath);
const buf = fs.readFileSync(zipPath);
const info = { version: ver, zip: zipName, restart: !!arg('restart', false), size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') };
info.sig = crypto.createSign('SHA256').update('SubLee-update/1\n' + info.version + '\n' + info.size + '\n' + info.sha256 + '\n', 'utf8').sign(releasePriv, 'base64');
fs.writeFileSync(path.join(out, 'update.json'), JSON.stringify(info, null, 1) + '\n');
fs.rmSync(work, { recursive: true, force: true });
console.log('Готово: ' + zipPath + ' (' + buf.length + ' байт), update.json v' + ver + ', файлов в integrity.json: ' + Object.keys(files).length);
