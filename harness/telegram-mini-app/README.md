# Telegram Mini App Harness

Самодостаточный шаблон Telegram Mini App: локальная разработка, проверка production-сборки и публикация на GitHub Pages без глобально установленных пакетов.

## Создание проекта

Нужны Node.js 20.19+ в ветке 20 или Node.js 22.12+ и npm. Из корня репозитория выполните:

```bash
node harness/telegram-mini-app/create.mjs ./my-mini-app \
  --name "My Mini App" \
  --bot @MyExampleBot \
  --short-name arena
```

Генератор:

- рекурсивно копирует `template/`;
- контекстно и безопасно заменяет название в HTML/JavaScript, а также `__BOT_USERNAME__`, `__SHORT_NAME__` и эквиваленты вида `{{APP_NAME}}`;
- принимает username бота с `@` или без него, но не записывает Bot Token;
- отказывается работать с файлом, ссылкой или непустой папкой назначения;
- собирает проект во временной папке и переносит его в назначение только после успешной проверки токенов;
- копирует lock-файл зависимостей и безопасный `.gitignore`, чтобы новый проект сразу собирался через `npm ci`;
- добавляет независимый ES5 boot shell и Vite legacy-сборку для старых Chromium WebView;
- использует только встроенные модули Node.js.

Справка:

```bash
node harness/telegram-mini-app/create.mjs --help
```

После генерации:

```bash
cd my-mini-app
npm ci
npm run dev
npm run verify
```

Новые приложения стартуют в стандартном окне Telegram (`expandOnStart:false`), и contract фиксирует этот безопасный default. Чтобы осознанно включить разворачивание, измените runtime config и собственный contract вместе; fullscreen и блокировка ориентации в starter запрещены.

`npm run verify` проверяет сборку, GitHub Pages paths и resilient boot: независимый ES5 watchdog, feedback через 3 секунды, alert/Retry через 8 секунд, ready/fail signals и наличие `nomodule` legacy entry в production. Также проверяется performance-контракт: lifecycle-паузы, общий frame scheduler, Telegram Android performance class, reduced motion, literal `<img>` в HTML и лимиты production-артефакта. Поведенческий тест эмулирует поток viewport-событий и цепочку `deactivated → zero frames/timers → activated`.

## Производительность и нагрев

В шаблоне есть готовый `src/performance.js`. Он:

- читает `LOW`, `AVERAGE` или `HIGH` из Telegram Android User-Agent;
- учитывает `prefers-reduced-motion`, `deviceMemory` и `hardwareConcurrency` с безопасным fallback;
- выставляет `data-performance-class` и `data-app-active` на `<html>`;
- ограничивает low-power устройства до 30 FPS;
- измеряет native refresh первыми двумя rAF и переходит на один paced timer, если target ниже 90/120 Hz дисплея;
- объединяет частые viewport/resize события в один пересчёт на кадр;
- прекращает собственные кадры при Telegram `deactivated`, `document.hidden`, `pagehide` и `freeze`;
- объединяет polling/periodic work в один lifecycle-aware timer через `createActiveTask()`;
- управляет Web Audio через `registerAudioContext()`: muted context не возобновляется, lifecycle всегда ставит enabled context на паузу;
- feature-detects `PerformanceObserver` и защёлкивает перегруженный `auto`/`balanced` controller в low profile;
- синхронно ставит на паузу video/socket/worker/sensors через `registerActivityResource()`;
- не запускает offscreen video/canvas/анимации до первого видимого `IntersectionObserver`-sample через `registerViewportResource()`;
- позволяет включить пользовательский battery saver через `setMode('low')` без перезагрузки;
- предоставляет `yieldToMain()` с `scheduler.yield()` и fallback для старых WebView.

Независимый boot shell находится прямо в `index.html`, виден до загрузки application CSS/JS и остаётся работоспособным при parse/network error основного бандла. Через 3 секунды он показывает slow-start feedback, через 8 — alert и Retry. Официальный versioned Telegram bridge подключён в `<head>` раньше application module, но с `defer`: медленный Telegram CDN не блокирует разбор и показ HTML-shell. Readiness promise ждёт `load/error` не дольше 2.5 секунды и затем fail-open; если SDK догрузится позже, отдельный load-сигнал автоматически переподключит bridge. После готовности essential HTML bridge сразу вызывает `Telegram.WebApp.ready()`; картинки, аналитика и продуктовые API этот вызов не задерживают.

Production-сборка использует официальный `@vitejs/plugin-legacy`: modern module дополняется `nomodule` polyfill и application entry для Chromium 49-era WebView. `Chrome >= 49` — это версия движка, а не обещание поддержки любой версии Android по номеру ОС. Реальный минимальный Telegram Android/WebView всё равно фиксируйте устройственным smoke-тестом.

Для визуального цикла используйте общий scheduler, а не `setInterval`:

```js
var loop = window.TelegramMiniAppHarness.performance.createFrameLoop(function (now, delta, state) {
  // Считайте движение по delta; после background delta уже ограничена.
  // Изменяйте transform/opacity, не top/left/width/height.
});

loop.start();
// На экране без анимации:
loop.stop();
// При удалении компонента:
loop.destroy();
```

Дорогой canvas, video или декоративную сцену, которая может уйти за пределы
экрана, подключайте к двойному lifecycle + visibility guard:

```js
var stopWatching = window.TelegramMiniAppHarness.performance.registerViewportResource(
  sceneElement,
  {
    resume: function () { scene.play(); },
    pause: function () { scene.pause(); }
  },
  { rootMargin: '80px' }
);

// При окончательном удалении сцены:
stopWatching();
```

Если `IntersectionObserver` недоступен, helper fail-open сохраняет функциональность.
При наличии API ресурс остаётся paused до первого видимого sample, не просыпается
во время Telegram `deactivated` и гарантированно отключает observer при cleanup.

Web Audio регистрируйте после user gesture и включайте явно:

```js
var audioContext = new AudioContext();
var audio = window.TelegramMiniAppHarness.performance.registerAudioContext(audioContext, {
  enabled: false
});

audio.setEnabled(true);  // resume только в active Mini App
audio.setEnabled(false); // немедленный suspend; lifecycle не оживит muted context
audio.destroy();
```

Переходы сериализованы: если `deactivated` пришёл во время pending `resume()`, итоговым состоянием всё равно будет suspended. При старте muted не создавайте сам `AudioContext` до первого включения звука.

Adaptive guard предпочитает `long-animation-frame`, откатывается на `longtask` и учитывает только active-записи со строго `duration > 50` мс. Default — три записи за 10 секунд. После срабатывания low profile остаётся до `destroy()`; неподдерживаемый WebView продолжает работу без observer. Диагностика доступна в `getState()` (`adaptiveDowngraded`, `adaptiveReason`, `adaptiveObserverType`) и в `data-performance-adaptive*` на `<html>`.

`destroy()` у controller, bridge и отдельного loop — terminal operation. Повторно не запускайте уничтоженный экземпляр; создайте новый. Это не даёт «оживить» объект без lifecycle-listeners и получить скрытую фоновую работу.

Настройки находятся в `public/runtime-config.js`:

```js
performanceMode: 'auto', // auto | low | balanced | high
lowPowerFps: 30,
balancedFps: 60,
highPerformanceFps: 60,
minimumActiveTaskIntervalMs: 1000,
adaptiveJankGuard: true,
adaptiveJankCount: 3,       // 1..20
adaptiveJankWindowMs: 10000 // 1000..60000
```

Лимиты сборки находятся в `performance-budget.json`. Начальные значения: HTML суммарно 100 KB, JavaScript суммарно 250 KB, CSS суммарно 125 KB, одна картинка 450 KB, все картинки 1.8 MB, favicon 16 KB, Apple touch icon 64 KB, каждая manifest icon 128 KB, каждый font 180 KB, каждый audio 750 KB, каждый video 2.5 MB, каждый WASM 500 KB, весь runtime без source maps 3 MB. Отдельно считаются взаимоисключающие cold-start пути: modern до 350 KB и legacy до 500 KB, initial CSS до 125 KB и eager-картинки до 600 KB. Они относятся к локальным файлам `dist`; удалённые CDN-ассеты проверяйте отдельно. Меняйте лимиты осознанно: проверка должна падать при случайном попадании тяжёлого ассета, а не молча пропускать регрессию.

Source/dist contract требует у literal `<img>` явные `width`, `height`, `alt`, `loading` и `decoding`, запрещает конфликт `loading="lazy"` + `fetchpriority="high"`, а у `<audio>/<video>` требует консервативный `preload="none"` или `metadata`. Выбор политики по смыслу проверяется вручную перед релизом: hero/LCP-картинка должна быть `loading="eager"`, изображения ниже экрана — `loading="lazy"`.

30 FPS для `LOW`, adaptive count/window, защёлкивание low, hardware thresholds, запрет `setInterval` в starter и конкретные bundle budgets — политика этого harness, а не численные требования Telegram. Официальные рекомендации дают сигналы адаптации и советуют плавный интерфейс; выбранные здесь консервативные defaults уменьшают нагрев игры и могут быть ужесточены под продукт.

Практические правила:

- останавливайте audio/video, polling, timers, WebSocket, WebRTC, canvas и Telegram Accelerometer/DeviceOrientation/Gyroscope одновременно с lifecycle-паузой;
- для offscreen media/canvas используйте `registerViewportResource()`, чтобы активный, но невидимый экран не расходовал CPU/GPU;
- анимируйте преимущественно `transform` и `opacity`; blur, большие тени и particles отключайте в low profile;
- не ставьте `will-change` на десятки элементов постоянно;
- указывайте `width`, `height` и `alt` для каждого `<img>`;
- hero/LCP картинку загружайте eager, а offscreen-картинки — `loading="lazy"`; отдавайте подходящий мобильный размер через `srcset`;
- держите отдельный маленький favicon и лёгкую manifest-иконку первой в `icons`; браузер может запросить оба ресурса на cold start;
- большие чистые вычисления разбивайте через `yieldToMain()` или переносите в Worker;
- Rust/WASM полезен для тяжёлой математики, но не исправляет дорогой DOM, paint, blur, canvas DPR или лишние кадры.

Перед релизом прогоните игру 5–10 минут на реальном Android в Telegram: отдельно low/balanced profile, нагрев, заряд, keyboard/viewport, сворачивание на 30 секунд и возврат. В background не должно оставаться собственных animation frames, media или polling.

Официальная основа этих guards: [Telegram design и Android performance class](https://core.telegram.org/bots/webapps#design-guidelines), [Telegram lifecycle events](https://core.telegram.org/bots/webapps#events-available-for-mini-apps), [MDN Page Visibility](https://developer.mozilla.org/en-US/docs/Web/API/Document/visibilitychange_event), [MDN requestAnimationFrame](https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame), [WebKit power usage](https://webkit.org/blog/8970/how-web-content-can-affect-power-usage/), [web.dev animations](https://web.dev/articles/animations-guide), [web.dev long tasks](https://web.dev/articles/optimize-long-tasks) и [web.dev image loading](https://web.dev/articles/browser-level-image-lazy-loading).

## BotFather

Перед настройкой подготовьте публичный HTTPS URL приложения, название, короткое описание, квадратный аватар и обложку 640×360.

- [ ] Создайте бота командой `/newbot` или выберите существующего.
- [ ] Не копируйте выданный Bot Token в HTML, JavaScript, `.env` с префиксом `VITE_` или GitHub Pages.
- [ ] Выполните `/newapp`, выберите бота и заполните название, описание, медиа, HTTPS URL и short name.
- [ ] Выполните `/setmenubutton`, укажите тот же HTTPS URL и подпись кнопки, например `Играть`.
- [ ] В `/mybots` → Bot Settings → Configure Mini App включите Main Mini App и укажите тот же URL.
- [ ] Проверьте прямую ссылку `https://t.me/BOT_USERNAME/SHORT_NAME`.
- [ ] Проверьте основную ссылку `https://t.me/BOT_USERNAME?startapp`.
- [ ] Откройте приложение минимум в Telegram Android, iOS и Desktop/Web.

BotFather хранит настройки отдельно от репозитория. После смены GitHub Pages URL обновите `/newapp`, menu button и Main Mini App.

## GitHub Pages

В созданном проекте:

```bash
git init
git add .
git commit -m "Initial Telegram Mini App"
git branch -M main
git remote add origin git@github.com:USER/REPOSITORY.git
git push -u origin main
```

Затем:

- [ ] Откройте GitHub → Settings → Pages.
- [ ] Выберите Source: **GitHub Actions**.
- [ ] Убедитесь, что workflow сборки завершился успешно.
- [ ] Откройте `https://USER.github.io/REPOSITORY/` в обычном приватном окне.
- [ ] Проверьте, что HTML, JavaScript, CSS, manifest, изображения и Telegram SDK отвечают `200`.
- [ ] Вставьте этот URL в BotFather и заново проверьте обе Telegram-ссылки.

Для project Pages все пути к frontend-ресурсам должны учитывать `/REPOSITORY/`. Шаблон использует относительные пути и production-проверки; не заменяйте их путями от корня вида `/assets/...` без соответствующей настройки base path.

## HTTPS и мобильный WebView

Telegram открывает Mini App только с публичного HTTPS origin.

- [ ] В production-коде нет `localhost`, `127.0.0.1` и HTTP-ресурсов.
- [ ] Все API, картинки, шрифты и аудио загружаются по HTTPS; mixed content отсутствует.
- [ ] `Telegram.WebApp.ready()` вызывается после essential HTML и не ждёт картинок, аналитики, оффера или продуктового API.
- [ ] Ошибка или отсутствие Telegram SDK не оставляет вечный белый экран в обычном браузере.
- [ ] Интерфейс учитывает viewport и safe-area Telegram.
- [ ] Проверены узкие Android WebView и портретная ориентация.
- [ ] В DevTools нет ошибок JavaScript, CSP, CORS и `404` на ассеты.

GitHub Pages подходит для статического frontend. Секреты, доверенная идентификация, платежи и авторитетное сохранение прогресса требуют отдельного HTTPS backend.

## Проверка `initData` на backend

`Telegram.WebApp.initDataUnsafe` удобно для отображения имени и аватара, но ему нельзя доверять при авторизации. Frontend должен отправить на backend исходную строку `Telegram.WebApp.initData` без самостоятельного изменения.

Backend обязан:

1. Извлечь `hash`, а остальные пары отсортировать по ключу и соединить через `\n` в `data_check_string`.
2. Получить secret key через HMAC-SHA256 с ключом `WebAppData` и значением Bot Token.
3. Посчитать HMAC-SHA256 от `data_check_string` с полученным secret key.
4. Сравнить подписи constant-time способом.
5. Проверить `auth_date`; типичный TTL сессии — 5–15 минут в зависимости от сценария риска.
6. Только после этого доверять `user.id`, `query_id` и другим полям и создавать собственную серверную сессию.

Bot Token должен храниться только в secret/environment backend или GitHub Actions secret, который не попадает в Pages artifact. Переменные `VITE_*` публичны по определению.

Официальное описание алгоритма: [Validating data received via the Mini App](https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app).

Минимальный безопасный обмен:

```text
Telegram WebView
  → frontend читает WebApp.initData
  → POST /api/session { initData }
  → backend проверяет подпись и auth_date
  → backend возвращает короткоживущую сессию
```

Статическая демоверсия без backend может использовать Telegram theme, viewport и haptics, но не должна выдавать награды, хранить платёжный баланс или принимать административные решения на основании `initDataUnsafe`.

## Финальный чеклист

- [ ] `npm run verify` проходит с чистой production-сборкой.
- [ ] В production artifact есть boot shell, legacy polyfill и `nomodule` application entry; fault-injection показывает slow-state через 3 секунды и Retry через 8.
- [ ] GitHub Pages deployment зелёный, live URL отвечает `200`.
- [ ] BotFather содержит актуальный HTTPS URL и short name.
- [ ] Main Mini App и menu button открывают нужную версию.
- [ ] Bot Token отсутствует в Git, `dist/`, source maps и браузерных запросах.
- [ ] Backend валидирует `initData` и срок `auth_date`.
- [ ] Протестированы новый пользователь, возврат в приложение, Back Button и повторное открытие.
- [ ] Low profile отключает необязательные эффекты и держит visual loops не выше 30 FPS.
- [ ] После `deactivated`/hidden нет app-owned кадров, media и polling.
- [ ] Все изображения имеют размеры; hero не lazy, offscreen-изображения lazy.
- [ ] `performance-budget.json` проходит без необоснованного увеличения лимитов.
