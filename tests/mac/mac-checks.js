#!/usr/bin/env node
/*
 * Проверки SubLee на настоящем macOS (GitHub Actions, macos-latest) — всё, что можно проверить без After Effects:
 *
 *   node tests/mac/mac-checks.js "<папка SubFlow, установленная install.command>"
 *
 * Запускать после installer/mac/install.command. Как в After Effects, запущенном из Dock, PATH урезан
 * до /usr/bin:/bin — так ищутся ffmpeg, whisper и ID компьютера у покупателя.
 * Часть проверок только на Mac (ioreg, pbcopy, say); на Linux они помечаются как пропущенные.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const crypto = require('crypto');

const EXT = path.resolve(process.argv[2] || path.join(os.homedir(), 'Library/Application Support/Adobe/CEP/extensions/SubFlow'));
const IS_MAC = process.platform === 'darwin';
let pass = 0, fail = 0, skip = 0;
function ok(cond, name, extra) { if (cond) { pass++; console.log('  ✓ ' + name + (extra ? ' — ' + extra : '')); } else { fail++; console.log('  ✗ ' + name + (extra ? ' — ' + extra : '')); } }
function skipped(name, why) { skip++; console.log('  - ' + name + ' (пропущено: ' + why + ')'); }
function section(t) { console.log('\n' + t); }

// PATH как у приложения из Dock (launchd): без /usr/sbin, /opt/homebrew/bin, /usr/local/bin
const FULL_PATH = process.env.PATH;
process.env.PATH = '/usr/bin:/bin';

async function main() {
  console.log('SubLee: проверки macOS для ' + EXT);
  ok(fs.existsSync(path.join(EXT, 'index.html')), 'панель установлена');
  const ver = JSON.parse(fs.readFileSync(path.join(EXT, 'version.json'), 'utf8')).version;
  console.log('  версия ' + ver + ', ' + os.platform() + ' ' + os.release() + ' ' + os.arch());

  /* ---------------------------------------------------------------- установка */
  section('Установка');
  if (IS_MAC) {
    const dbg = (v) => { try { return cp.execFileSync('/usr/bin/defaults', ['read', 'com.adobe.CSXS.' + v, 'PlayerDebugMode'], { encoding: 'utf8' }).trim(); } catch (e) { return ''; } };
    ok([9, 10, 11, 12, 13].every((v) => dbg(v) === '1'), 'PlayerDebugMode = 1 для CSXS 9–13 (After Effects покажет неподписанную панель)');
    let q = '';
    try { q = cp.execFileSync('/usr/bin/xattr', ['-r', EXT], { encoding: 'utf8' }); } catch (e) { q = ''; }
    ok(!/com\.apple\.quarantine/.test(q), 'на файлах панели нет карантина macOS');
  } else skipped('PlayerDebugMode и карантин', 'не macOS');
  ok(fs.accessSync(path.join(EXT, 'js', 'app.js'), fs.constants.W_OK) === undefined, 'папка панели доступна на запись (автообновление)');

  /* ---------------------------------------------------------------- модули */
  section('Модули панели в Node');
  const Engine = require(path.join(EXT, 'js', 'engine.js'));
  const Secrets = require(path.join(EXT, 'js', 'secrets.js'));
  const License = require(path.join(EXT, 'js', 'license.js'));
  const Core = require(path.join(EXT, 'js', 'core.js'));
  ok(typeof Engine.diagnose === 'function' && typeof Secrets.machineId === 'function', 'engine.js и secrets.js загружаются');

  /* ---------------------------------------------------------------- подписка */
  section('Подписка и ID компьютера');
  const id = Secrets.machineId();
  if (IS_MAC) {
    const io = cp.execFileSync('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], { encoding: 'utf8' });
    const uuid = (/"IOPlatformUUID"\s*=\s*"([^"]+)"/.exec(io) || [])[1];
    ok(!!uuid && id.indexOf(uuid + '|') === 0, 'ID Mac берётся из IOPlatformUUID даже с урезанным PATH', 'а не из имени компьютера (' + os.hostname() + ')');
  } else skipped('ID Mac из ioreg', 'не macOS');
  const enc = Secrets.encryptSecret('sk-test-ключ');
  ok(Secrets.decryptSecret(enc).value === 'sk-test-ключ', 'API-ключ шифруется и расшифровывается на этом компьютере');
  const st = License.status();
  ok(st.reason !== 'tampered', 'проверка целостности файлов проходит после установки', st.reason === 'tampered' ? st.msg : 'состояние: ' + (st.reason || 'активна'));
  fs.writeFileSync(path.join(EXT, '.DS_Store'), 'x');                     // Finder кладёт такие файлы в открытые папки
  Object.keys(require.cache).forEach((k) => { if (k.indexOf(EXT) === 0) delete require.cache[k]; });
  const st2 = require(path.join(EXT, 'js', 'license.js')).status();
  ok(st2.reason !== 'tampered', 'файл .DS_Store в папке панели не ломает проверку целостности', st2.msg || '');
  fs.unlinkSync(path.join(EXT, '.DS_Store'));

  /* ---------------------------------------------------------------- ffmpeg и whisper */
  section('ffmpeg, whisper и модель (поиск как в панели)');
  const d = Engine.diagnose({});
  ok(!!d.ffmpeg, 'ffmpeg найден', d.ffmpeg || '');
  ok(!!d.whisper, 'whisper-cli найден', d.whisper || '');
  ok(!!d.model, 'модель найдена', d.model || '');
  if (process.env.SUBLEE_EXPECT_BUNDLE === '1') {
    const own = path.join(os.homedir(), '.subflow', 'bin');
    ok(String(d.ffmpeg).indexOf(own) === 0 && String(d.whisper).indexOf(own) === 0, 'используются ffmpeg и whisper из архива SubLee (без Homebrew)', own);
  }

  if (IS_MAC && d.ffmpeg && d.whisper && d.model) {
    section('Распознавание (как кнопка «Сделать субтитры»)');
    const dir = path.join(os.tmpdir(), 'Тест папка SubLee');            // кириллица и пробелы в пути, как у пользователей
    fs.mkdirSync(dir, { recursive: true });
    const clip = path.join(dir, 'клип 1.aiff');
    cp.execFileSync('/usr/bin/say', ['-o', clip, 'Hello, this is a subtitle test. One, two, three.']);
    const dur = await Engine.probeDuration(d.ffmpeg, clip);
    ok(dur > 1, 'ffmpeg читает файл с кириллицей в пути', dur.toFixed(2) + ' с');
    const wav = path.join(dir, 'звук.wav');
    await Engine.extractAudio(d.ffmpeg, clip, 0, 0, wav, 'wav');
    ok(fs.statSync(wav).size > 1000, 'звук извлечён в WAV 16 кГц');
    const mp3 = path.join(dir, 'звук.mp3');
    await Engine.extractAudio(d.ffmpeg, clip, 0, 0, mp3, 'mp3');
    ok(fs.statSync(mp3).size > 1000, 'звук извлечён в MP3 (для распознавания через OpenAI)');
    // те же ключи, что в engine.js (пословные тайминги)
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-'));
    const t0 = Date.now();
    const r = cp.spawnSync(d.whisper, ['-m', d.model, '-f', wav, '-oj', '-of', path.join(work, 'out'), '-pp', '-l', 'en', '-ml', '1', '-sow'], { encoding: 'utf8' });
    const json = path.join(work, 'out.json');
    ok(r.status === 0 && fs.existsSync(json), 'whisper-cli распознал звук', ((Date.now() - t0) / 1000).toFixed(1) + ' с' + (r.status ? ', ' + String(r.stderr).split('\n').slice(-3).join(' | ') : ''));
    if (fs.existsSync(json)) {
      const parsed = Core.parseWhisperCpp(JSON.parse(fs.readFileSync(json, 'utf8')), true);
      const words = (parsed.segments || parsed.words || []);
      const text = JSON.stringify(parsed).toLowerCase();
      ok(/test|subtitle|hello/.test(text), 'в тексте есть сказанные слова', (parsed.text || '').slice(0, 80));
      ok(Array.isArray(words) && words.length > 0, 'есть пословные тайминги', words.length + ' шт.');
    }
  } else skipped('распознавание', IS_MAC ? 'нет ffmpeg/whisper/модели' : 'не macOS');

  /* ---------------------------------------------------------------- обновление */
  section('Автообновление');
  await updateChecks(Engine);

  /* ---------------------------------------------------------------- Cmd+V */
  section('Cmd+V / Cmd+C / Cmd+X / Cmd+A в полях');
  const MK = require(path.join(EXT, 'js', 'mackeys.js'));
  keyChecks(MK);
  if (IS_MAC) {
    const clip = MK.nodeClipboard(require);
    const sample = 'SUBLEE-Ключ-ҚҰӘ-123';
    clip.write(sample);
    ok(clip.read() === sample, 'системный буфер обмена: кириллица и казахские буквы не портятся');
  } else skipped('системный буфер обмена', 'не macOS');

  /* ---------------------------------------------------------------- подсказки */
  section('Подсказки Cmd вместо Ctrl');
  Object.defineProperty(globalThis, 'navigator', { value: { platform: 'MacIntel' }, configurable: true, writable: true });
  delete require.cache[require.resolve(path.join(EXT, 'js', 'i18n.js'))];
  const I = require(path.join(EXT, 'js', 'i18n.js'));
  ok(/Cmd\+Z/.test(I.tr('Удалено слоёв: 3 (Ctrl+Z вернёт)', 'ru')) && /Cmd\+Z/.test(I.tr('Удалено слоёв: 3 (Ctrl+Z вернёт)', 'en')), 'на Mac «Ctrl+Z» показывается как «Cmd+Z»');

  console.log('\n' + pass + ' ok, ' + fail + ' fail, ' + skip + ' пропущено');
  process.exit(fail ? 1 : 0);
}

function keyChecks(MK) {
  function field(type, value, s, e) {
    return { tagName: type === 'textarea' ? 'TEXTAREA' : 'INPUT', type: type, getAttribute: (n) => (n === 'type' ? type : null), value: value, selectionStart: s, selectionEnd: e, maxLength: -1,
      setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; }, select() { this.selectionStart = 0; this.selectionEnd = this.value.length; },
      events: 0, dispatchEvent() { this.events++; } };
  }
  function key(code, key, extra) { return Object.assign({ metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, code: code, key: key, prevented: false, preventDefault() { this.prevented = true; } }, extra || {}); }
  let buf = 'ABCD-1234\n';
  const clip = { read: () => buf, write: (t) => { buf = t; } };
  const doc = {};
  let f = field('text', 'ключ: ', 6, 6), e = key('KeyV', 'м');                 // русская раскладка: e.key = «м»
  MK.handle(e, f, clip, doc);
  ok(f.value === 'ключ: ABCD-1234 ' && e.prevented && f.events === 1, 'Cmd+V вставляет на русской раскладке, без переноса строки в однострочном поле', JSON.stringify(f.value));
  f = field('text', 'hello world', 6, 11); e = key('KeyX', 'ч');
  MK.handle(e, f, clip, doc);
  ok(buf === 'world' && f.value === 'hello ', 'Cmd+X вырезает выделенное');
  f = field('password', 'secret', 0, 6); buf = 'x'; e = key('KeyC', 'с');
  MK.handle(e, f, clip, doc);
  ok(buf === 'x' && e.prevented, 'из поля пароля/ключа не копируется');
  f = field('textarea', 'a', 1, 1); buf = 'строка 1\nстрока 2'; e = key('KeyV', 'v');
  MK.handle(e, f, clip, doc);
  ok(f.value === 'aстрока 1\nстрока 2', 'в многострочное поле (словарь) переносы сохраняются');
  f = field('text', 'abc', 1, 1); e = key('KeyA', 'ф');
  MK.handle(e, f, clip, doc);
  ok(f.selectionStart === 0 && f.selectionEnd === 3, 'Cmd+A выделяет всё поле');
  f = field('text', 'abc', 3, 3); e = key('KeyZ', 'z');
  ok(!MK.handle(e, f, clip, doc) && !e.prevented, 'Cmd+Z не перехватывается (отмена в After Effects работает как раньше)');
  e = key('KeyV', 'v', { metaKey: false, ctrlKey: true });
  ok(!MK.handle(e, field('text', '', 0, 0), clip, doc), 'Ctrl+V на Mac не трогаем');
  ok(MK.MAC_KEYCODES.indexOf(6) < 0, 'After Effects не отдаёт панели Cmd+Z (код 6 не зарегистрирован)');
  let reg = null;
  const fakeDoc = { addEventListener() {}, activeElement: null };
  MK.install({ platform: 'darwin', doc: fakeDoc, cep: { registerKeyEventsInterest: (j) => { reg = JSON.parse(j); } }, clip: clip });
  ok(Array.isArray(reg) && reg.length === 4 && reg.every((k) => k.metaKey), 'панель просит у After Effects Cmd+A/C/V/X');
  ok(MK.install({ platform: 'win32', doc: fakeDoc, clip: clip }) === false, 'на Windows ничего не меняется');
}

async function updateChecks(Engine) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sublee-upd-'));
  // 1) папка только для чтения (как /Library/... без прав администратора) — понятная ошибка сразу
  const ro = path.join(tmp, 'ro'); fs.mkdirSync(path.join(ro, 'js'), { recursive: true });
  fs.writeFileSync(path.join(ro, 'js', 'app.js'), '//'); fs.chmodSync(path.join(ro, 'js', 'app.js'), 0o444); fs.chmodSync(path.join(ro, 'js'), 0o555); fs.chmodSync(ro, 0o555);
  let err = null;
  if (typeof Engine.checkWritable !== 'function') { ok(false, 'есть проверка записи в папку плагина (engine.checkWritable)'); }
  else if (process.getuid && process.getuid() === 0) skipped('папка только для чтения', 'root пишет куда угодно');
  else {
    try { Engine.checkWritable(ro); } catch (e) { err = e; }
    ok(err && err.readOnly && /защищена от записи/.test(err.message), 'папка только для чтения: обновление сразу объясняет, что делать', err ? err.message.slice(0, 90) + '…' : 'ошибки нет');
  }
  fs.chmodSync(ro, 0o755); fs.chmodSync(path.join(ro, 'js'), 0o755);
  // 2) полное обновление: подпись → скачивание по https → sha256 → unzip → копирование
  if (!IS_MAC) return skipped('установка обновления', 'не macOS');
  const target = path.join(tmp, 'SubFlow');
  cp.execFileSync('/usr/bin/ditto', [EXT, target]);
  const pkg = path.join(tmp, 'pkg', 'SubFlow');
  cp.execFileSync('/usr/bin/ditto', [EXT, pkg]);
  const vj = JSON.parse(fs.readFileSync(path.join(pkg, 'version.json'), 'utf8'));
  const newVer = vj.version.replace(/(\d+)$/, (m) => String(+m + 100));
  vj.version = newVer; fs.writeFileSync(path.join(pkg, 'version.json'), JSON.stringify(vj));
  fs.writeFileSync(path.join(pkg, 'js', 'new-file.txt'), 'new');
  const zip = path.join(tmp, 'SubLee-update.zip');
  cp.execFileSync('/usr/bin/ditto', ['-c', '-k', '--keepParent', pkg, zip]);
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pub = publicKey.export({ type: 'spki', format: 'pem' });
  const buf = fs.readFileSync(zip);
  const info = { version: newVer, size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') };
  info.sig = crypto.createSign('SHA256').update(Engine.updateMessage(info), 'utf8').sign(privateKey, 'base64');
  // локальный https-сервер с самоподписанным сертификатом (только в этой проверке)
  cp.execFileSync('/usr/bin/openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=localhost', '-days', '1', '-keyout', path.join(tmp, 'k.pem'), '-out', path.join(tmp, 'c.pem')], { stdio: 'ignore' });
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  const https = require('https');
  const srv = https.createServer({ key: fs.readFileSync(path.join(tmp, 'k.pem')), cert: fs.readFileSync(path.join(tmp, 'c.pem')) }, (q, s) => { s.writeHead(200); s.end(buf); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  info.zip = 'https://127.0.0.1:' + srv.address().port + '/SubLee-update.zip';
  try {
    const res = await Engine.installUpdate(info, target, pub);
    const got = JSON.parse(fs.readFileSync(path.join(target, 'version.json'), 'utf8')).version;
    ok(got === newVer && fs.existsSync(path.join(target, 'js', 'new-file.txt')), 'обновление скачалось, проверилось и распаковалось (unzip macOS)', res.files + ' файлов');
  } catch (e) { ok(false, 'обновление скачалось, проверилось и распаковалось', e.message); }
  info.sha256 = '0'.repeat(64);
  info.sig = crypto.createSign('SHA256').update(Engine.updateMessage(info), 'utf8').sign(privateKey, 'base64');
  try { await Engine.installUpdate(info, target, pub); ok(false, 'архив с чужой контрольной суммой отклонён'); }
  catch (e) { ok(/Размер|Контрольная/.test(e.message), 'архив с чужой контрольной суммой отклонён'); }
  srv.close();
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '1';
}

main().catch((e) => { console.error(e); process.exit(1); });
