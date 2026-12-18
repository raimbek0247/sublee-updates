#!/bin/bash
# SubLee — установщик для macOS (After Effects).
#
# Как запустить: открой «Терминал», напиши  bash  и пробел, перетащи этот файл в окно и нажми Enter.
# (Двойной щелчок тоже работает, если macOS разрешит запуск файла из интернета.)
#
# Что делает:
#   1. копирует панель SubFlow в ~/Library/Application Support/Adobe/CEP/extensions (папка пользователя:
#      туда автообновление SubLee может писать без прав администратора);
#   2. снимает с неё карантин macOS и включает неподписанные панели в After Effects (PlayerDebugMode);
#   3. ставит ffmpeg и whisper-cli (свои сборки для Apple Silicon и Intel; Homebrew не нужен);
#   4. скачивает модель распознавания в ~/.subflow/models и проверяет её SHA-256;
#   5. пробует распознать секунду тишины, чтобы убедиться, что whisper запускается.
#
# Ключи:  --model accurate|light|skip   модель (по умолчанию accurate, 547 МБ; light — 181 МБ)
#         --no-tools                     не ставить ffmpeg и whisper
#         --yes                          ничего не спрашивать
#         --source <папка SubFlow | SubLee-update.zip>
#         --skip-test                    не запускать пробное распознавание
#
# Bash 3.2 (стоит в macOS по умолчанию): без ассоциативных массивов и ${x,,}.

set -u

MODEL_CHOICE="accurate"
INSTALL_TOOLS=1
ASSUME_YES=0
RUN_TEST=1
SOURCE=""

while [ $# -gt 0 ]; do
  case "$1" in
    --model) MODEL_CHOICE="${2:-accurate}"; shift ;;
    --no-tools) INSTALL_TOOLS=0 ;;
    --yes|-y) ASSUME_YES=1 ;;
    --source) SOURCE="${2:-}"; shift ;;
    --skip-test) RUN_TEST=0 ;;
    -h|--help) sed -n '2,25p' "$0"; exit 0 ;;
    *) echo "Неизвестный ключ: $1"; exit 2 ;;
  esac
  shift
done

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
LOG_DIR="$HOME/.subflow"
mkdir -p "$LOG_DIR"
LOG="$LOG_DIR/install-mac.log"
: > "$LOG"

say_() { printf '%s\n' "$*"; printf '%s\n' "$*" >> "$LOG"; }
step() { printf '\n\033[1m%s\033[0m\n' "$*"; printf '\n== %s\n' "$*" >> "$LOG"; }
ok()   { printf '  \033[32m✓\033[0m %s\n' "$*"; printf '  OK %s\n' "$*" >> "$LOG"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$*"; printf '  WARN %s\n' "$*" >> "$LOG"; }
fail() {
  printf '\n  \033[31m✗ %s\033[0m\n' "$*"; printf '  FAIL %s\n' "$*" >> "$LOG"
  printf '\nПодробности: %s\nПришли этот файл в поддержку SubLee, если не получилось.\n' "$LOG"
  pause_end; exit 1
}
pause_end() { if [ "$ASSUME_YES" = 0 ] && [ -t 0 ]; then printf '\nНажми Enter, чтобы закрыть окно.'; read -r _; fi; }
ask() {   # ask "вопрос" → 0 = да
  if [ "$ASSUME_YES" = 1 ] || [ ! -t 0 ]; then return 0; fi
  printf '%s [Y/n] ' "$1"; read -r a
  case "$a" in n|N|н|Н|no|No|нет|Нет) return 1 ;; *) return 0 ;; esac
}

{ echo "SubLee installer for macOS"; date; sw_vers 2>/dev/null; uname -m; } >> "$LOG" 2>&1

printf '\033[1mSubLee для After Effects — установка на Mac\033[0m\n'

if [ "$(uname -s)" != "Darwin" ]; then fail "Этот установщик только для macOS. Для Windows есть install.bat."; fi

# ---------------------------------------------------------------- 1. панель
step "1/5 Панель SubLee"

TMP="$(mktemp -d "${TMPDIR:-/tmp}/sublee-install.XXXXXX")" || fail "Не удалось создать временную папку."
trap 'rm -rf "$TMP"' EXIT

if [ -z "$SOURCE" ]; then
  if [ -f "$SCRIPT_DIR/SubFlow/index.html" ]; then SOURCE="$SCRIPT_DIR/SubFlow"
  elif [ -f "$SCRIPT_DIR/SubLee-update.zip" ]; then SOURCE="$SCRIPT_DIR/SubLee-update.zip"
  else fail "Рядом с установщиком нет папки SubFlow. Распакуй архив SubLee целиком и запусти install.command из него."
  fi
fi
if [ -f "$SOURCE" ]; then
  /usr/bin/ditto -x -k "$SOURCE" "$TMP/src" >> "$LOG" 2>&1 || fail "Не удалось распаковать $SOURCE"
  if [ -f "$TMP/src/SubFlow/index.html" ]; then SRC_DIR="$TMP/src/SubFlow"; else SRC_DIR="$TMP/src"; fi
else
  SRC_DIR="$SOURCE"
fi
[ -f "$SRC_DIR/index.html" ] && [ -f "$SRC_DIR/CSXS/manifest.xml" ] || fail "В $SOURCE нет панели SubLee (index.html и CSXS/manifest.xml)."
VERSION="$(/usr/bin/sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([0-9.]*\)".*/\1/p' "$SRC_DIR/version.json" 2>/dev/null | head -1)"
say_ "  Версия: ${VERSION:-?}"

if /usr/bin/pgrep -qf "After Effects" 2>/dev/null; then
  warn "After Effects открыт. Панель появится после его перезапуска."
fi

EXT_ROOT="$HOME/Library/Application Support/Adobe/CEP/extensions"
DEST="$EXT_ROOT/SubFlow"
SYS_DEST="/Library/Application Support/Adobe/CEP/extensions/SubFlow"
mkdir -p "$EXT_ROOT" || fail "Не удалось создать $EXT_ROOT"

if [ -d "$DEST" ]; then
  BK="$LOG_DIR/backup/SubFlow-$(date +%Y%m%d-%H%M%S)"
  mkdir -p "$LOG_DIR/backup"
  /bin/mv "$DEST" "$BK" || fail "Не удалось убрать старую версию из $DEST (закрой After Effects и попробуй снова)."
  say_ "  Старая версия сохранена: $BK"
fi
/usr/bin/ditto "$SRC_DIR" "$DEST" >> "$LOG" 2>&1 || fail "Не удалось скопировать панель в $DEST"
# свои whisper/ffmpeg/модели из старой версии не теряем
if [ -n "${BK:-}" ]; then
  for d in bin models; do [ -d "$BK/$d" ] && [ ! -e "$DEST/$d" ] && /usr/bin/ditto "$BK/$d" "$DEST/$d"; done
fi
/usr/bin/xattr -dr com.apple.quarantine "$DEST" 2>/dev/null
# папка панели и её файлы должны быть доступны на запись: так работает автообновление
/bin/chmod -R u+rwX "$DEST" 2>/dev/null
ok "Панель: $DEST"

if [ -d "$SYS_DEST" ]; then
  warn "Есть вторая копия SubLee в общей папке: $SYS_DEST"
  warn "Две копии мешают друг другу, а в общую папку не ставятся обновления. Удаляю её (нужен пароль администратора)."
  if [ "$ASSUME_YES" = 0 ] && [ -t 0 ] && ask "Удалить $SYS_DEST?"; then
    /usr/bin/sudo /bin/rm -rf "$SYS_DEST" && ok "Удалено" || warn "Не удалось. Удали папку вручную: sudo rm -rf \"$SYS_DEST\""
  else
    warn "Удали её вручную: sudo rm -rf \"$SYS_DEST\""
  fi
fi

# ---------------------------------------------------------------- 2. разрешить панель
step "2/5 Разрешаю панель в After Effects"
# SubLee не подписан сертификатом Adobe (ZXP), поэтому After Effects показывает его только в режиме PlayerDebugMode.
# CSXS.9…13 = After Effects 2019…2026+.
for v in 9 10 11 12 13; do
  /usr/bin/defaults write "com.adobe.CSXS.$v" PlayerDebugMode 1 >> "$LOG" 2>&1 || fail "Не удалось включить PlayerDebugMode (CSXS.$v)"
done
if [ "$(/usr/bin/defaults read com.adobe.CSXS.12 PlayerDebugMode 2>/dev/null)" = "1" ]; then ok "PlayerDebugMode = 1 (CSXS 9–13)"; else fail "PlayerDebugMode не записался"; fi

# ---------------------------------------------------------------- 3. ffmpeg и whisper
step "3/5 ffmpeg и whisper"

find_bin() {   # find_bin имя… → путь
  local n d
  for n in "$@"; do
    for d in "$HOME/.subflow/bin" /opt/homebrew/bin /usr/local/bin; do
      if [ -x "$d/$n" ]; then echo "$d/$n"; return 0; fi
    done
    d="$(command -v "$n" 2>/dev/null)"; if [ -n "$d" ] && [ -x "$d" ]; then echo "$d"; return 0; fi
  done
  return 1
}
find_brew() {
  local b
  for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do [ -x "$b" ] && { echo "$b"; return 0; }; done
  b="$(command -v brew 2>/dev/null)"; [ -n "$b" ] && { echo "$b"; return 0; }
  return 1
}

# Свои сборки ffmpeg и whisper-cli (GitHub Actions этого репозитория, без Homebrew и пароля администратора).
# Homebrew для Mac с Intel больше не выпускает готовых программ, поэтому на него не полагаемся.
TOOLS_BASE="https://github.com/raimbek0247/sublee-updates/releases/download/mac-tools-1"
case "$(uname -m)" in
  arm64)  TOOLS_FILE="sublee-tools-macos-arm64.tar.gz";  TOOLS_SHA="@SHA_ARM64@" ;;
  x86_64) TOOLS_FILE="sublee-tools-macos-x86_64.tar.gz"; TOOLS_SHA="@SHA_X86_64@" ;;
  *) TOOLS_FILE=""; TOOLS_SHA="" ;;
esac

install_bundle() {
  [ -n "$TOOLS_FILE" ] || return 1
  say_ "  Скачиваю ffmpeg и whisper ($TOOLS_FILE)…"
  /usr/bin/curl -fL --retry 5 --retry-delay 3 -s -S -o "$TMP/$TOOLS_FILE" "$TOOLS_BASE/$TOOLS_FILE" >> "$LOG" 2>&1 || { warn "Не удалось скачать $TOOLS_BASE/$TOOLS_FILE"; return 1; }
  [ "$(/usr/bin/shasum -a 256 "$TMP/$TOOLS_FILE" | cut -d' ' -f1)" = "$TOOLS_SHA" ] || { warn "Архив ffmpeg/whisper скачался с ошибкой (контрольная сумма)"; return 1; }
  /usr/bin/tar -xzf "$TMP/$TOOLS_FILE" -C "$TMP" >> "$LOG" 2>&1 || return 1
  mkdir -p "$HOME/.subflow/bin"
  local b
  for b in ffmpeg whisper-cli; do
    if [ "$b" = ffmpeg ] && [ -n "$FFMPEG" ]; then continue; fi
    if [ "$b" = whisper-cli ] && [ -n "$WHISPER" ]; then continue; fi
    /bin/cp -f "$TMP/sublee-tools/$b" "$HOME/.subflow/bin/$b" || return 1
    /bin/chmod 755 "$HOME/.subflow/bin/$b"
    /usr/bin/xattr -d com.apple.quarantine "$HOME/.subflow/bin/$b" 2>/dev/null
  done
  /bin/mkdir -p "$HOME/.subflow/bin/licenses" && /bin/cp -f "$TMP/sublee-tools/licenses/"* "$TMP/sublee-tools/README.txt" "$HOME/.subflow/bin/licenses/" 2>/dev/null
  return 0
}

FFMPEG="$(find_bin ffmpeg)"; WHISPER="$(find_bin whisper-cli whisper-cpp)"
if [ "$INSTALL_TOOLS" = 1 ] && { [ -z "$FFMPEG" ] || [ -z "$WHISPER" ]; }; then
  if ! install_bundle; then
    BREW="$(find_brew)"
    if [ -n "$BREW" ] && [ "$(uname -m)" = arm64 ]; then
      say_ "  Пробую через Homebrew…"
      PKGS=""; [ -z "$FFMPEG" ] && PKGS="$PKGS ffmpeg"; [ -z "$WHISPER" ] && PKGS="$PKGS whisper-cpp"
      # shellcheck disable=SC2086
      HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1 "$BREW" install $PKGS >> "$LOG" 2>&1
    fi
  fi
  FFMPEG="$(find_bin ffmpeg)"; WHISPER="$(find_bin whisper-cli whisper-cpp)"
fi
[ -n "$FFMPEG" ] && ok "ffmpeg: $FFMPEG" || { [ "$INSTALL_TOOLS" = 1 ] && fail "ffmpeg не установился. Проверь интернет и запусти установщик снова."; warn "ffmpeg не найден"; }
[ -n "$WHISPER" ] && ok "whisper: $WHISPER" || { [ "$INSTALL_TOOLS" = 1 ] && fail "whisper не установился. Проверь интернет и запусти установщик снова."; warn "whisper не найден"; }

# ---------------------------------------------------------------- 4. модель
step "4/5 Модель распознавания"
MODELS="$HOME/.subflow/models"
mkdir -p "$MODELS"
case "$MODEL_CHOICE" in
  accurate) MFILE="ggml-large-v3-turbo-q5_0.bin"; MSHA="394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2"; MSIZE="547 МБ" ;;
  light)    MFILE="ggml-small-q5_1.bin";          MSHA="ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb"; MSIZE="181 МБ" ;;
  tiny)     MFILE="ggml-tiny-q5_1.bin";           MSHA="818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7"; MSIZE="31 МБ" ;;   # только для проверок
  skip)     MFILE="" ;;
  *) fail "--model: accurate, light или skip" ;;
esac
sha_ok() { [ "$(/usr/bin/shasum -a 256 "$1" 2>/dev/null | cut -d' ' -f1)" = "$2" ]; }
MODEL=""
if [ -n "$MFILE" ]; then
  MODEL="$MODELS/$MFILE"
  if [ -f "$MODEL" ] && sha_ok "$MODEL" "$MSHA"; then
    ok "Уже скачана: $MODEL"
  else
    say_ "  Скачиваю $MFILE ($MSIZE)…"
    URL="https://huggingface.co/ggerganov/whisper.cpp/resolve/main/$MFILE"
    /usr/bin/curl -fL --retry 5 --retry-delay 3 -C - --progress-bar -o "$MODEL.part" "$URL" || /usr/bin/curl -fL --retry 5 -o "$MODEL.part" "$URL" || fail "Не удалось скачать модель ($URL). Проверь интернет и запусти установщик снова."
    sha_ok "$MODEL.part" "$MSHA" || { rm -f "$MODEL.part"; fail "Модель скачалась с ошибкой (не совпала контрольная сумма). Запусти установщик снова."; }
    /bin/mv -f "$MODEL.part" "$MODEL"
    ok "Модель: $MODEL"
  fi
else
  warn "Модель пропущена (--model skip)"
fi

# ---------------------------------------------------------------- 5. проверка
step "5/5 Проверка"
if [ "$RUN_TEST" = 1 ] && [ -n "$FFMPEG" ] && [ -n "$WHISPER" ] && [ -n "$MODEL" ]; then
  "$FFMPEG" -nostdin -hide_banner -loglevel error -f lavfi -i "anullsrc=r=16000:cl=mono" -t 1 -c:a pcm_s16le "$TMP/t.wav" >> "$LOG" 2>&1 || fail "ffmpeg не запускается (см. журнал)"
  ok "ffmpeg запускается"
  if "$WHISPER" -m "$MODEL" -f "$TMP/t.wav" -l ru -oj -of "$TMP/t" >> "$LOG" 2>&1 && [ -f "$TMP/t.json" ]; then
    ok "whisper запускается и читает модель"
  else
    fail "whisper не смог распознать пробный звук (см. журнал)"
  fi
else
  warn "Пробное распознавание пропущено"
fi

printf '\n\033[1;32mГотово.\033[0m Перезапусти After Effects и открой Window → Extensions → SubLee.\n'
printf 'Журнал установки: %s\n' "$LOG"
pause_end
exit 0
