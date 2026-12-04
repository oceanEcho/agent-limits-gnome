# AGENTS.md

Инструкции для AI-агентов, работающих с этим репозиторием. Описание для пользователей — в README.md.

## Что это

Расширение GNOME Shell 50 на TypeScript. Показывает в верхней панели лимиты использования AI-агентов (Codex, Cursor, OpenCode Go). UUID: `agent-limits@oceanEcho.github.io`.

## Команды

Пакетный менеджер — только pnpm.

```sh
pnpm install
pnpm typecheck   # обязательно перед коммитом
pnpm test        # обязательно перед коммитом
pnpm build       # dist/ — собранное расширение
pnpm probe       # реальные данные всех провайдеров через gjs, JSON в stdout
pnpm zip         # zip для gnome-extensions install
```

Не используйте `pnpm pack` для сборки расширения: это встроенная команда pnpm, она создаёт npm-архив.

CI (`.github/workflows/ci.yml`) запускает typecheck, test, build и упаковку zip. Изменения должны проходить все шаги.

## Архитектура

- `src/core/` — чистый TypeScript без импортов `gi://` и `resource://`. Типы (`types.ts`), интерфейс ввода-вывода (`io.ts`), опрос провайдеров с таймаутом и сохранением последнего удачного результата (`poller.ts`), форматирование (`format.ts`).
- `src/providers/` — по модулю на агента. Провайдер работает с внешним миром только через `ProviderContext` (HTTP, чтение файлов, листинг каталогов, поиск и запуск программ). Поэтому провайдеры тестируются под Node без GNOME.
- `src/io/gio.ts` — единственная реализация `ProviderContext` на Soup 3 и Gio.
- `src/extension.ts` — индикатор (`PanelMenu.Button`), таймер, меню. `src/prefs.ts` — настройки на Adw; выполняется в отдельном процессе, импортировать модули `resource:///org/gnome/shell/ui/*` в нём нельзя.
- Сборка (`scripts/build.mjs`): esbuild собирает `extension.js` и `prefs.js` в ESM, `gi://*` и `resource://*` остаются внешними. `static/` копируется в `dist/`, схема компилируется через `glib-compile-schemas`.

## Правила

- Весь ввод-вывод в коде расширения асинхронный. Синхронный вызов в процессе Shell подвешивает весь рабочий стол.
- Всё, что создано в `enable()`, освобождается в `disable()`: таймеры, обработчики сигналов, сетевые запросы (`GioContext.destroy()`), виджеты.
- Индикатор держит `PanelMenu.Button` через композицию, а не наследование. Не добавляйте поля классов в подклассы GObject: инициализаторы полей выполняются после `_init` и затирают значения.
- Токены агентов никогда не логируются, не попадают в сообщения об ошибках, кэш и фикстуры. Фикстуры в `tests/fixtures/` обезличены (email, user_id, account_id, id организации заменены).
- Ожидаемые сбои провайдер сообщает через `ProviderError`: `not-installed` (агент скрывается из панели), `unauthorized` (данные сбрасываются, в меню показывается, что сделать), `error` (остаются прежние данные с пометкой «устарело»).
- Тексты интерфейса на русском, комментарии и идентификаторы в коде на английском.
- Новая логика в `core/` и `providers/` покрывается тестами в `tests/`.

## Зависимости

`@girs/gnome-shell` закреплён на 50.x под GNOME Shell 50. Остальные пакеты `@girs/*` должны быть той же мажорной версии, что и зависимости `@girs/gnome-shell` (сейчас 4.x). При расхождении версий tsc падает на несовместимых типах GObject. Обновляйте их вместе.

У тестов отдельный `tests/tsconfig.json` с типами Node; в основном tsconfig только GJS-типы. Смешивать их нельзя: конфликтуют глобальные `setTimeout` и подобные.

## Проверка в GNOME Shell

- На Wayland запущенный Shell не перезагружает расширения. Новая или изменённая версия загружается только после выхода из сессии и повторного входа.
- Быстрая проверка без перелогина: `dbus-run-session gnome-shell --devkit --wayland`, внутри той же `dbus-run-session` — `gnome-extensions info agent-limits@oceanEcho.github.io` (ожидается `State: ACTIVE`). Без пакета `mutter-devkit` вложенный Shell работает без окна.
- Логи: `journalctl -o cat /usr/bin/gnome-shell | grep agent-limits`.

## Особенности API агентов

- Codex: `GET https://chatgpt.com/backend-api/wham/usage`, заголовки `Authorization: Bearer <tokens.access_token>`, `ChatGPT-Account-Id: <tokens.account_id>`. Окна в `rate_limit.primary_window` и `secondary_window`, `reset_at` в секундах. Запасной источник — события `payload.rate_limits` в `~/.codex/sessions/YYYY/MM/DD/*.jsonl` (`window_minutes`, `resets_at` в секундах).
- Cursor: Connect-JSON, `POST https://api2.cursor.sh/aiserver.v1.DashboardService/<Method>` с телом `{}` и `Connect-Protocol-Version: 1`. Токен `accessToken` из `~/.config/cursor/auth.json`. Денежные суммы в центах, временные метки — строки с миллисекундами.
- OpenCode Go: `opencode api GET /api/experimental/usage/limits` (операция `experimental.usage.limits` в `/openapi.json` локального сервера). `data: null` означает, что вход в OpenCode Console не выполнен. `resetsAt` в миллисекундах.
- Эти API внутренние и могут меняться. При изменении формата ответа сначала обновите фикстуру реальным (обезличенным) ответом, потом парсер.
