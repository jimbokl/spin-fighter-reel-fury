# Performance & battery contract

Этот starter исходит из простого правила: скрытый или деактивированный Telegram Mini App не должен выполнять необязательную работу. Это важнее выбора языка — Rust/WASM ускоряет тяжёлую математику, но не устраняет лишние кадры, paint, blur, media и частые CPU wakeups.

## Готовые примитивы

### Визуальные циклы

Используйте единый scheduler. Он учитывает Telegram Android performance class, reduced motion, 60/90/120 Гц экраны и полностью останавливается в background.

```js
var loop = window.TelegramMiniAppHarness.performance.createFrameLoop(function (now, delta, state) {
  // Считайте прогресс по delta. Меняйте transform/opacity, а не layout-свойства.
});

loop.start();
loop.stop();
loop.destroy();
```

Запускайте loop только когда сцена действительно меняется. Статичный экран не должен держать постоянный rAF.

### Polling и другая периодическая работа

Не используйте `setInterval`. `createActiveTask` объединяет задачи в один wake timer, не допускает интервал короче `minimumActiveTaskIntervalMs` и отменяет wakeups при `deactivated`, hidden, `pagehide` или freeze.

```js
var refreshTask = window.TelegramMiniAppHarness.performance.createActiveTask(function () {
  return refreshData(); // Promise не будет запущен повторно, пока предыдущий не завершён.
}, {
  interval: 30000,
  runImmediately: true
});

refreshTask.start();
refreshTask.stop();
refreshTask.destroy();
```

Если сервер умеет push, предпочитайте серверное событие периодическому polling. На окончательной паузе отменяйте незавершённый fetch через `AbortController`.

### AudioContext

Создавайте `AudioContext` только после пользовательского действия, затем регистрируйте его через специализированный helper. Он по умолчанию muted, сериализует переходы, не вызывает `resume()` при выключенном звуке и гарантирует `suspend()` при Telegram `deactivated`, hidden/pagehide/freeze. Даже если deactivation пришёл во время незавершённого `resume()`, следующий переход завершит цепочку в suspended-state.

```js
var audioContext = new AudioContext();
var audioResource = window.TelegramMiniAppHarness.performance.registerAudioContext(audioContext, {
  enabled: false
});

// Вызывать из обработчика пользовательского действия:
audioResource.setEnabled(true).catch(function () {
  // Autoplay policy может потребовать следующего user gesture.
});

// Mute сразу ставит running context на паузу. Lifecycle больше не оживит его.
audioResource.setEnabled(false);

// При окончательном удалении компонента ресурс также останется suspended.
audioResource.destroy();
```

Если приложение стартует muted, вообще не создавайте `AudioContext` до первого включения звука. Для video, WebSocket/WebRTC, Worker, canvas, а также Telegram Accelerometer, DeviceOrientation и Gyroscope используйте общий `registerActivityResource({pause, resume})`.

### Offscreen video, canvas и сцены

Активный Mini App всё ещё может тратить CPU/GPU на контент ниже экрана. WebKit
рекомендует запускать непрерывную анимацию только когда она видима. Для этого
объединяйте page/Telegram lifecycle и `IntersectionObserver` одним helper:

```js
var unregisterScene = window.TelegramMiniAppHarness.performance.registerViewportResource(
  document.getElementById('animatedScene'),
  {
    resume: function () { sceneLoop.start(); },
    pause: function () { sceneLoop.stop(); }
  },
  { rootMargin: '80px' }
);

// При окончательном удалении элемента:
unregisterScene();
```

При доступном `IntersectionObserver` ресурс остаётся paused до первого видимого
sample. `deactivated`, hidden, `pagehide` и freeze всегда сильнее пересечения:
изменение visibility в background не разбудит ресурс. В старом WebView без API
helper fail-open вызывает `resume()`, сохраняя функциональность. `unregisterScene()`
и `window.TelegramMiniAppHarness.performance.destroy()` ставят ресурс на паузу и отключают observer.

### Adaptive heat/jank guard

Controller feature-detects `PerformanceObserver`, предпочитает записи `long-animation-frame` и использует `longtask` как fallback. По умолчанию три записи со строго `duration > 50` мс за 10 секунд переводят `auto` или `balanced` controller в `low`. Записи во время hidden/deactivated/pagehide/freeze не учитываются, а observer на паузе отключается. Если API или оба entry type отсутствуют, guard остаётся inert и не ломает старый WebView.

Downgrade защёлкивается до `destroy()`: последующий `setMode('high')` его не снимает, поэтому для полного reset нужен новый controller. Изначально явно выбранные `low` и `high` не накапливают adaptive samples. Состояние диагностики доступно в `getState()` через `adaptiveDowngraded`, `adaptiveReason`, `adaptiveObserverType` и на `<html>` через `data-performance-adaptive`, `data-performance-adaptive-reason`, `data-performance-adaptive-observer`.

Настройки в `public/runtime-config.js`:

```js
adaptiveJankGuard: true,
adaptiveJankCount: 3,       // ограничивается диапазоном 1..20
adaptiveJankWindowMs: 10000 // ограничивается диапазоном 1000..60000
```

Граница `> 50` мс намеренно фиксирована; `adaptiveJankCount` и `adaptiveJankWindowMs` позволяют настраивать чувствительность без признания ровно 50 мс нарушением. Это защитная политика harness для снижения нагрева и jank, а не требование или метрика Telegram.

### Ручной режим экономии

UI приложения может дать пользователю переключатель без перезагрузки:

```js
window.TelegramMiniAppHarness.performance.setMode('low');  // максимум 30 FPS
window.TelegramMiniAppHarness.performance.setMode('auto'); // снова автоопределение
```

`prefers-reduced-motion: reduce` всегда сильнее принудительного `high` и оставляет controller в low profile.

## Профили визуальной сложности

| Параметр | low | balanced | high |
|---|---:|---:|---:|
| Visual loop | до 30 FPS | до 60 FPS | до 60 FPS по умолчанию |
| Canvas DPR | 1 или ниже | до 1.5 | максимум 2 после замера |
| Частицы | нет/короткий burst | умеренно | только после профилирования |
| blur/backdrop/shadow | выключить | точечно | точечно |
| Бесконечный декор | выключить | только дешёвый compositor | только если idle CPU близок к нулю |
| Polling | редкий/event-driven | редкий/event-driven | редкий/event-driven |

Числа, adaptive count/window и защёлкивание low — консервативная политика harness, а не норматив Telegram. `LOW`, `AVERAGE`, `HIGH` берутся из Android Telegram User-Agent; для других платформ используется безопасный fallback.

## Обязательные правила реализации

- Анимируйте преимущественно `transform` и `opacity`. Не держите постоянный `will-change` на множестве элементов.
- Отключайте большие blur/filter/backdrop-filter, тени и particles в low profile.
- Для canvas рисуйте только при изменениях, ограничивайте DPR и количество объектов; не держите пустой цикл.
- Для offscreen video/canvas/анимаций используйте `registerViewportResource()`; `display:none` сам по себе не гарантирует остановку вашего JavaScript.
- Делите JavaScript-задачи, приближающиеся к 50 мс, через `await window.TelegramMiniAppHarness.performance.yieldToMain()` или Worker.
- Указывайте `width`, `height` и `alt` у `<img>`; hero загружайте eager, offscreen media — lazy.
- У literal `<img>` явно задавайте `loading` и `decoding`; не сочетайте `loading="lazy"` с `fetchpriority="high"`. Для `<audio>/<video>` задавайте `preload="none"` или `metadata`.
- Не используйте один тяжёлый 512px PNG одновременно как favicon и стартовую manifest-иконку. Браузер может запросить оба объявления при cold start: держите отдельный маленький favicon и лёгкую manifest-иконку первой в `icons`.
- Версионируйте статические asset URL и кэшируйте immutable-файлы; не делайте периодические запросы ради «проверки обновлений».
- На inactive CSS-анимации должны останавливаться селектором `html[data-app-active="false"]`.
- Не увеличивайте `performance-budget.json`, не разобрав причину превышения. Отдельно ограничены favicon, Apple touch icon, manifest icons, image, font, audio, video и WASM.
- Проверяйте modern и legacy initial request paths отдельно: пользователь загружает только один из них, а сумма обоих одновременно скрывает реальную цену cold start. Harness отдельно ограничивает initial CSS и eager images.
- Перед изменением adaptive count/window воспроизводите один и тот же активный сценарий; background-записи guard намеренно игнорирует.

## Проверка на реальном телефоне

Проверяйте Android и iOS именно внутри Telegram WebView:

1. Одинаковая яркость, сеть и начальный заряд; включите low profile.
2. Запишите cold start, 5–10 минут активной игры/работы и минимум 15 секунд foreground-idle.
3. Сверните Mini App на 30 секунд. В background не должно остаться app-owned rAF, timers, media, polling или sensor updates.
4. Вернитесь и убедитесь, что нет скачка `delta`, двойных listeners/tasks и повторно открытых AudioContext/WebSocket.
5. Повторите open → use → minimize → resume несколько раз: heap и число DOM/listeners должны стабилизироваться.
6. Сравнивайте нагрев и расход батареи только при одинаковом сценарии; одного FPS недостаточно.

Telegram описывает remote inspection через `chrome://inspect` на Android и Safari Develop на iOS. В Chrome смотрите Performance/Performance Monitor; в Safari — Timelines и Energy Impact.

## Официальные источники

- [Telegram Mini Apps: design, lifecycle, Android performance class и debugging](https://core.telegram.org/bots/webapps)
- [MDN: requestAnimationFrame](https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame)
- [MDN: visibilitychange](https://developer.mozilla.org/en-US/docs/Web/API/Document/visibilitychange_event)
- [Chrome: Page Lifecycle API](https://developer.chrome.com/docs/web-platform/page-lifecycle-api)
- [W3C: Long Animation Frames API](https://w3c.github.io/long-animation-frames/)
- [WebKit: How Web Content Can Affect Power Usage](https://webkit.org/blog/8970/how-web-content-can-affect-power-usage/)
- [MDN: IntersectionObserver](https://developer.mozilla.org/en-US/docs/Web/API/IntersectionObserver)
- [web.dev: animation performance](https://web.dev/articles/animations-guide)
- [web.dev: optimize long tasks](https://web.dev/articles/optimize-long-tasks)
- [MDN: optimizing canvas](https://developer.mozilla.org/en-US/docs/Web/API/Canvas_API/Tutorial/Optimizing_canvas)
- [MDN: AudioContext.suspend](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/suspend)
