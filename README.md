# Agent Limits

Расширение GNOME Shell, которое показывает в верхней панели Ubuntu лимиты использования AI-агентов для программирования: Codex, Cursor и OpenCode Go.

```
Cx 87%   Cu 6%   Go 100%
```

Для каждого агента в панели выводится самое загруженное окно лимита. Цвет зависит от загрузки: зелёный, жёлтый (по умолчанию с 70%) и красный (с 90% или если лимит исчерпан). По клику открывается меню с подробностями:

- все окна лимитов агента (5 часов, неделя, месяц, расчётный период) с полосками прогресса;
- время до сброса каждого окна;
- тариф, лимиты расходов команды и бюджеты;
- ссылка на страницу расхода агента (клик по названию агента);
- кнопки «Обновить сейчас» и «Настройки».

Данные обновляются по таймеру (по умолчанию раз в 60 секунд) и при открытии меню, если им больше 30 секунд. Если запрос не удался, показываются последние полученные значения с пометкой «устарело».

## Требования

- Ubuntu с GNOME Shell 50 (Wayland или X11).
- Для сборки: Node.js и pnpm, `glib-compile-schemas` (пакет `libglib2.0-bin`).
- Установленные и авторизованные агенты, лимиты которых нужно показывать. Не установленные агенты в панели не отображаются.

## Источники данных

| Агент | Откуда берутся данные | Что показывается |
|-------|-----------------------|------------------|
| Codex | `chatgpt.com/backend-api/wham/usage` с токеном из `~/.codex/auth.json`. Если API недоступен, используется последнее событие `rate_limits` из `~/.codex/sessions/**.jsonl` | окна 5 часов и неделя, кредиты |
| Cursor | `api2.cursor.sh`, методы `DashboardService/GetCurrentPeriodUsage` и `GetPlanInfo` с токеном из `~/.config/cursor/auth.json` (создаётся командой `agent login`) | расход за расчётный период (всего, Auto, API-модели), лимит команды, тариф |
| OpenCode Go | `opencode api GET /api/experimental/usage/limits`, локальный сервер OpenCode, без работы с токенами | окна 5 часов, неделя и месяц, бюджеты OpenCode Console |

Токены читаются локально при каждом опросе и отправляются только в API того агента, которому принадлежат. Расширение их не логирует и не сохраняет.

## Установка

```sh
git clone git@github.com:oceanEcho/agent-limits-gnome.git
cd agent-limits-gnome
pnpm install
pnpm zip
gnome-extensions install --force agent-limits@oceanEcho.github.io.shell-extension.zip
```

После этого выйдите из сессии и войдите снова: на Wayland GNOME Shell подхватывает новые и изменённые расширения только при входе. Затем включите расширение:

```sh
gnome-extensions enable agent-limits@oceanEcho.github.io
```

Готовый zip также собирается в CI и доступен как artifact сборки.

Для разработки удобнее установить симлинк на `dist/`, тогда после каждой сборки достаточно перелогиниться:

```sh
pnpm install-ext
```

## Настройки

Окно настроек открывается из меню виджета или командой `gnome-extensions prefs agent-limits@oceanEcho.github.io`:

- интервал опроса (от 30 до 3600 секунд);
- пороги жёлтого и красного цвета;
- какие агенты показывать.

## Разработка

```sh
pnpm typecheck   # проверка типов: код расширения (GJS) и тесты (Node)
pnpm test        # vitest: провайдеры на фикстурах и фейковом контексте
pnpm build       # сборка в dist/
pnpm probe       # прогон всех провайдеров в gjs на реальных данных, вывод JSON
pnpm zip         # zip для gnome-extensions install
```

Логи расширения: `journalctl -f -o cat /usr/bin/gnome-shell | grep agent-limits`.

Проверить загрузку без перелогина можно во вложенном GNOME Shell:

```sh
dbus-run-session gnome-shell --devkit --wayland
```

Окно вложенной сессии появляется только при установленном `mutter-devkit`. Без него Shell работает без окна, но состояние расширения можно узнать командой `gnome-extensions info` внутри той же `dbus-run-session`.

### Структура

```
src/
  core/        типы, опрос с таймаутами и кэшем, форматирование; без импортов GI
  providers/   по модулю на агента
  io/gio.ts    реализация ProviderContext на Soup 3 и Gio
  extension.ts индикатор в панели и меню
  prefs.ts     окно настроек (Adw)
  cli.ts       отладочный запуск провайдеров (pnpm probe)
static/        metadata.json, stylesheet.css, GSettings-схема
tests/         vitest-тесты и обезличенные фикстуры ответов API
scripts/       сборка, упаковка, установка
```

### Как добавить агента

1. Добавьте идентификатор в `AgentId` в `src/core/types.ts`.
2. Создайте `src/providers/<agent>.ts` с экспортом объекта `Provider`. Он возвращает `AgentLimits` с одним `LimitWindow` на каждое окно лимита, а при ожидаемых сбоях бросает `ProviderError` с видом `not-installed`, `unauthorized` или `error`. С внешним миром провайдер работает только через `ProviderContext`.
3. Зарегистрируйте провайдер в `src/providers/index.ts` и добавьте идентификатор в значение по умолчанию ключа `enabled-agents` в схеме.
4. Добавьте обезличенную фикстуру и тесты в `tests/providers.test.ts`.

## Лицензия

MIT
