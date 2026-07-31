# Spin Fighter 2.4 — Safe Run и battery audit

Дата проверки: 31 июля 2026.

## Результат

- Забег восстанавливается после перезагрузки в начале боя и в лагере после победы.
- Начисленная награда идемпотентна: повторное открытие лагеря не добавляет монеты второй раз.
- Выбранный или разобранный трофей сохраняется отдельно от самой награды.
- Повреждённые, просроченные и несовместимые checkpoint-данные отклоняются без поломки запуска.
- На мобильном Telegram включается облегчённый visual profile; Rust/WASM для этой причины нагрева не требуется.

## Что снижает нагрев

- Один paced scheduler для барабанов с фактическим сном между кадрами; low profile ограничен 30 FPS.
- Canvas-эффекты работают до 20 FPS только во время коротких событий и не держат постоянный dust loop.
- В battery mode отключены бесконечный размытый прожектор, blur/backdrop-filter, collision-line и тяжёлые landed/hurt эффекты.
- `deactivated`, `visibilitychange`, `pagehide`, `freeze` и заблокированная компактная landscape-ориентация останавливают app-owned animation, timers и Web Audio.
- Stable Telegram viewport events объединяются в один кадр и не перераспределяют canvas на каждом промежуточном resize.
- Автоспин не планирует новый ход в фоне или поверх открытого справочника и использует готовый REEL FURY перед SPIN.

## Проверенный сценарий

Viewport: 320×568, локальная production-equivalent сборка.

1. Продолжен сохранённый бой 1.
2. Smart autospin самостоятельно активировал готовый REEL FURY.
3. Победа получена в раунде 18 с 5 HP; награда `+4`, баланс `6` монет.
4. После перезагрузки восстановлены те же три трофея и тот же баланс `6`.
5. Выбрана «Счастливая фишка»; после второй перезагрузки предмет остался экипирован, баланс остался `6`, CTA изменился на «Продолжить забег».

## Автоматические проверки

`npm run verify` проверяет:

- 16 боевых символов, 6 типов противников, 9 базовых предметов и 32 WebP-ассета;
- Result IQ, строгую схему checkpoint, детерминированный RNG и storage lifecycle;
- production build и все локальные/удалённые ссылки;
- reusable harness: Telegram lifecycle, performance profiles, coalesced frame/task schedulers, resource pause/resume и asset budgets.

## Основа performance-контракта

- Telegram Mini Apps: lifecycle events, viewport и Android performance class — https://core.telegram.org/bots/webapps
- WebKit: влияние timers, animation, paint и blur на power usage — https://webkit.org/blog/8970/how-web-content-can-affect-power-usage/
- MDN: `requestAnimationFrame`, Page Visibility и `AudioContext.suspend()`.
- Chrome Page Lifecycle и web.dev animation/long-task guidance.

Полная reusable-инструкция находится в `harness/telegram-mini-app/template/docs/performance-and-battery.md`.
