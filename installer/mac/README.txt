SubLee для After Effects — установка на Mac
===========================================

1. Распакуй архив (двойной щелчок по .zip).
2. Открой «Терминал» (Программы → Утилиты → Терминал).
3. Напиши  bash  и пробел, перетащи в окно файл install.command из распакованной папки и нажми Enter.
4. Установщик сам:
   • поставит панель SubLee и разрешит её в After Effects;
   • поставит ffmpeg и whisper через Homebrew (если Homebrew нет, предложит его поставить — понадобится пароль от Mac);
   • скачает модель распознавания (547 МБ). Лёгкая модель (181 МБ):  bash install.command --model light
5. Перезапусти After Effects: Window → Extensions → SubLee. Введи ключ из письма о покупке (Cmd+V работает).

Если что-то пошло не так, пришли файл ~/.subflow/install-mac.log в поддержку.
Удаление:  bash uninstall.command  (с ключом --all удалит и настройки с моделями).

Требования: macOS 13 или новее, Apple Silicon (M1 и новее) или Intel, After Effects 2022 или новее.


SubLee for After Effects — installing on a Mac
==============================================

1. Unzip the archive (double-click the .zip).
2. Open Terminal (Applications → Utilities → Terminal).
3. Type  bash  and a space, drag install.command from the unzipped folder into the window, press Enter.
4. The installer will:
   • install the SubLee panel and allow it in After Effects;
   • install ffmpeg and whisper with Homebrew (if Homebrew is missing it offers to install it; you'll need your Mac password);
   • download the speech model (547 MB). Light model (181 MB):  bash install.command --model light
5. Restart After Effects: Window → Extensions → SubLee. Enter the key from your purchase email (Cmd+V works).

If something goes wrong, send ~/.subflow/install-mac.log to support.
Uninstall:  bash uninstall.command  (--all also removes settings and models).

Requirements: macOS 13 or later, Apple Silicon (M1 or later) or Intel, After Effects 2022 or later.
