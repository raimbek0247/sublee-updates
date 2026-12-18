#!/bin/bash
# SubLee — удаление с macOS. Запуск: в «Терминале» напиши  bash  , пробел, перетащи этот файл и нажми Enter.
# Удаляет панель. Настройки, ключ подписки и модели в ~/.subflow удаляются только с ключом --all.
# ffmpeg и whisper-cpp (Homebrew) остаются: их можно убрать командой  brew uninstall ffmpeg whisper-cpp
set -u
ALL=0; [ "${1:-}" = "--all" ] && ALL=1
DEST="$HOME/Library/Application Support/Adobe/CEP/extensions/SubFlow"
if [ -d "$DEST" ]; then /bin/rm -rf "$DEST" && echo "✓ Панель удалена: $DEST"; else echo "Панели нет в $DEST"; fi
SYS="/Library/Application Support/Adobe/CEP/extensions/SubFlow"
[ -d "$SYS" ] && echo "! Есть ещё копия в общей папке. Удалить: sudo rm -rf \"$SYS\""
if [ "$ALL" = 1 ]; then /bin/rm -rf "$HOME/.subflow" && echo "✓ Удалена папка настроек и моделей ~/.subflow"; fi
echo "Перезапусти After Effects."
