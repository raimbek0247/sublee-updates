# Защита SubLee: сервер подписки, подписи, сборка релиза

## Что защищено и как

| Попытка обхода | Что мешает |
|---|---|
| Поправить `~/.subflow/license.json` (продлить срок, «active») | Ответ сервера подписан закрытым ключом, который есть только на сервере. Плагин проверяет подпись. |
| Скопировать `license.json` на другой компьютер | Ответ привязан к ID компьютера. |
| Раздать один ключ всем | Сервер пускает не больше 3 компьютеров на ключ. Ключ можно отозвать (`revoke`), и он перестанет работать у всех при следующей проверке (≤ 12 ч в сети). |
| Возврат денег / окончание подписки | Сервер спрашивает Gumroad при каждой проверке. |
| Перевести часы назад или сидеть без интернета | Ответ сервера живёт 7 дней; часы, переведённые назад, блокируют. |
| Удалить `license.js`, поменять `license-config.json` | Настройки вшиты в код при сборке. Без `license.js` панель и движок не запускают распознавание. |
| Подправить `app.js` / `license.js` / `engine.js` | В релизе есть `integrity.json` — SHA-256 всех файлов, подписанный ключом релизов. Его проверяют независимо `license.js` и `engine.js`. |
| Читать код и искать проверку | `license.js`, `engine.js`, `secrets.js` сильно обфусцированы, `app.js` слегка. |
| Подсунуть поддельное обновление | `update.json` подписан, архив сверяется по размеру и SHA-256, только `https://`. |

**Честно:** плагин на JavaScript (CEP) работает на компьютере покупателя, поэтому полностью невзламываемым его сделать нельзя. Опытный человек может распутать обфусцированный код и вырезать все проверки сразу. Защита делает это долгим и неудобным, а взломанную копию нельзя обновлять. Ключ, утёкший в сеть, отключается одной командой.

## Один раз: ключи

```
cd scripts && npm ci
node sublee-keys.js keygen D:\sublee-keys        # папка ВНЕ репозитория, сделай резервную копию
```

Положи `release-public.pem` в репозиторий как `keys/release-public.pem` (открытый ключ, это безопасно, по нему CI проверяет подписи).
`*-private.pem` никогда не коммить и никому не отправляй.

## Один раз: сервер на Cloudflare (бесплатно)

1. Зарегистрируйся на cloudflare.com. Поставь Node.js, затем `npm i -g wrangler` и `wrangler login`.
2. `cd server`, затем `wrangler kv namespace create LIC` и раскомментируй блок `[[kv_namespaces]]` в `wrangler.toml` с выданным `id` (или согласись, чтобы wrangler добавил его сам).
3. В `wrangler.toml` впиши `GUMROAD_PRODUCT_ID` (Gumroad → товар → Content → License key → product_id).
4. Секреты:
   ```
   wrangler secret put LICENSE_PRIVATE_KEY     # вставь всё содержимое license-private.pem
   wrangler secret put ADMIN_TOKEN             # любая длинная случайная строка (≥ 24 символов), сохрани её
   ```
5. `wrangler deploy` выдаст адрес вида `https://sublee-license.<имя>.workers.dev`. Открой его в браузере, должно быть `{"service":"sublee-license","ok":true}`.

## Каждый релиз

`license-config.json` (лежит у тебя, не в архиве):
```json
{ "provider": "sublee", "serverUrl": "https://sublee-license.<имя>.workers.dev",
  "buyUrl": "https://<ты>.gumroad.com/l/sublee", "manageUrl": "https://app.gumroad.com/library",
  "supportEmail": "", "graceDays": 7, "recheckHours": 12, "maxDevices": 3,
  "updateUrl": "https://raw.githubusercontent.com/raimbek0247/sublee-releases/main/update.json" }
```
`updateUrl` вшивается в `version.json`: без него сборка не пойдёт, иначе кнопка обновления у покупателя будет пустой.
Сборка с `provider: "demo"` тоже остановится (демо-ключ пускает любого); для теста есть флаг `--allow-demo`.

```
node scripts/build-release.js --src <читаемая папка SubFlow или zip> --keys D:\sublee-keys --license license-config.json --out out
```
В `out/` будут `SubLee-update.zip` и подписанный `update.json`: их загружаешь в публичный репозиторий `sublee-releases` (CI там проверит подпись).
`node scripts/check-release.js` (и CI) проверяет, что релиз подписан, обфусцирован и с вшитыми ключами.

**Читаемые исходники храни отдельно.** `sublee-updates` теперь приватный (исходники, dev-сборки), а публичный `sublee-releases` получает только обфусцированные подписанные сборки.

Проверка без сети: `node scripts/test-protection.js <папка SubFlow>` собирает релиз тестовыми ключами и пробует обходы.

## Управление ключами (admin)

```
curl -X POST https://<сервер>/v1/admin -H "Authorization: Bearer <ADMIN_TOKEN>" \
     -H "content-type: application/json" -d "{\"action\":\"devices\",\"key\":\"<ключ>\"}"
```
`action`: `devices` (список компьютеров), `reset` (сбросить все), `unlink` (+ `"m"`: один компьютер), `revoke` (+ `"reason"`: отключить ключ), `unrevoke`.
