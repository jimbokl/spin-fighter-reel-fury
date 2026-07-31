# Spin Fighter v2.6 — performance и campaign audit

Дата: 2026-07-31.

## Итог

Rust/WASM не требуется: профиль показал, что нагрев создавали частые DOM/canvas кадры, лишние rAF-пробуждения, слишком крупные bitmap-ресурсы и возобновление Web Audio при выключенном звуке. Эти затраты находятся вокруг игровой логики, поэтому перенос самой логики в Rust не устранил бы узкое место и добавил бы отдельный WASM-файл на холодный путь.

## Что изменено

- мобильные барабаны: общий paced scheduler до 24 FPS;
- canvas-эффекты: около 15 FPS и только пока есть активные частицы;
- Telegram `deactivated`, Page Visibility и компактный landscape полностью останавливают app-owned frames, timers и audio;
- выключенный звук не создаёт и не возобновляет `AudioContext`;
- шум ударов использует один переиспользуемый buffer;
- 32 WebP приведены к реальному размеру UI, отдельные favicon/install icons получили собственные бюджеты;
- полный campaign smoke исполняет production-методы боя, перенос HP/ULT, монеты, лут и лагерь;
- бесплатный отдых гарантирует минимум 85% HP следующего боя, перевязка стоит 4 монеты;
- нативные Enter/Space снова принадлежат кнопкам и checkbox, а не глобальным игровым hotkeys.

## Измерения

Сравнение в изолированном Chromium-профиле, viewport 390×844, CPU throttling ×4:

| Метрика активного боя | v2.5 baseline | v2.6 sound on | Изменение |
|---|---:|---:|---:|
| Main-thread work | 324,9 ms | 274,6 ms | −15,5% |
| Script | 47,7 ms | 38,6 ms | −19,1% |
| rAF callbacks | 74 | 48 | −35,1% |
| DOM mutations | 2 551 | 1 888 | −26,0% |
| Новые AudioBuffer | 4 | 0 | устранены |

С выключенным звуком main-thread work составил 243,4 ms (−25,1%), script — 32,0 ms (−32,9%), AudioContext/handlers/buffers — 0. Idle и три цикла deactivate/activate не оставили кадров, таймеров или утечек. Измеренный cold transfer уменьшился с медианы 710 444 B до 206 919 B (−70,9%); boot ready — 459 ms, load — 622 ms, long tasks и runtime errors — 0.

## Основание решений

- [Telegram Mini Apps](https://core.telegram.org/bots/webapps): safe area, lifecycle `activated`/`deactivated`, Android performance class и рекомендация уменьшать эффекты на слабых устройствах.
- [Chrome Page Lifecycle](https://developer.chrome.com/docs/web-platform/page-lifecycle-api): при hidden/frozen нужно прекращать UI-обновления, timers, polling и другие фоновые задачи.
- [MDN requestAnimationFrame](https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame): rAF следует синхронизировать с repaint и явно управлять собственным циклом.
- [MDN AudioContext.suspend](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/suspend): suspended audio context освобождает CPU для обработки аудио.
- [web.dev animations](https://web.dev/articles/animations-and-performance): transform/opacity дешевле layout/paint, а `will-change` нельзя применять без разбора.
- [web.dev image policies](https://web.dev/articles/image-policies): bitmap больше фактического экранного размера тратит сеть и память.

## Следующий product-pass

Оставшиеся P1 не блокируют performance-релиз: поднять мелкий критический текст на 320×568, сделать выбранный трофей заметным в следующем бою и расширить разнообразие жизнеспособных loot-builds. Их нужно проверять тем же мобильным сценарием и campaign harness, не ослабляя новые бюджеты.
