# __APP_NAME__

Telegram Mini App для [@__BOT_USERNAME__](https://t.me/__BOT_USERNAME__).

Шаблон и его contract фиксируют стандартное окно Telegram: `expandOnStart:false`. Для осознанного opt-in измените runtime config и собственный contract вместе; fullscreen API starter запрещает.

- Direct Mini App: https://t.me/__BOT_USERNAME__/__SHORT_NAME__
- Main Mini App: https://t.me/__BOT_USERNAME__?startapp

## Локальный запуск

Нужны Node.js 20.19+ в ветке 20 или Node.js 22.12+ и npm.

```bash
npm ci
npm run dev
```

Перед публикацией:

```bash
npm run verify
```

## Resilient startup

`index.html` содержит независимый ES5 boot shell: он рисуется до application module и не зависит от CSS/JS-бандла. Через 3 секунды shell сообщает о медленном запуске, а через 8 секунд показывает доступный alert и кнопку Retry. `src/main.js` безопасно снимает shell после готовности essential UI или переводит его в error-state при фатальной ошибке; поздний legacy entry запускается и после уже завершившегося `DOMContentLoaded`.

Production-сборка использует официальный `@vitejs/plugin-legacy` с отдельными `nomodule` polyfill/application entry для Chromium 49-era WebView. Это не делает весь legacy bundle ES5: ES5 остаётся только маленький независимый watchdog. Удалённый versioned Telegram SDK сохраняет readiness timeout и fail-open режим, поэтому отсутствие SDK переводит приложение в browser preview, а поздняя загрузка SDK переподключает bridge.

`npm run verify:boot` поведенчески проверяет таймеры 3/8 секунд, Retry, ready/fail signals и ES5-совместимость watchdog. `npm run verify:dist` дополнительно требует boot shell и оба `nomodule` entry в собранном Pages artifact.

## Performance harness

`src/performance.js` автоматически выбирает `low`, `balanced` или `high`, учитывая Telegram Android `LOW/AVERAGE/HIGH`, reduced motion и возможности устройства. Он измеряет refresh rate, не оставляет 60 FPS target крутиться на 120 rAF/s и останавливает общий scheduler, когда Mini App скрыт или деактивирован. Versioned Telegram SDK загружается с `defer` в `<head>` и имеет fail-open readiness timeout, а bridge вызывает `ready()` сразу после essential UI. Текущее состояние доступно через:

```js
window.TelegramMiniAppHarness.performance.getState();
```

Создавайте visual loops через `createFrameLoop(callback)`, периодическую работу — через `createActiveTask(callback)`, а video/socket/worker/sensors подключайте через `registerActivityResource()`. Если дорогой canvas, video или анимация может уйти за пределы экрана, используйте `registerViewportResource(element, {pause, resume})`: он объединяет Telegram/page lifecycle с `IntersectionObserver`, до первого видимого sample держит ресурс paused и fail-open работает в старом WebView без observer. Для Web Audio используйте `registerAudioContext(context, {enabled:false})`: muted context не будет возобновлён lifecycle-событием, `deactivated` всегда завершится через `suspend()`, а включение звука возобновит context только в active Mini App. Создавайте сам `AudioContext` после user gesture и вызывайте `destroy()` при удалении компонента. Не используйте приватные rAF-циклы и `setInterval`.

Feature-detected adaptive guard предпочитает `long-animation-frame`, откатывается на `longtask` и по умолчанию защёлкивает `auto`/`balanced` controller в `low` после трёх active-записей со строго `duration > 50` мс за 10 секунд. Настройки: `adaptiveJankGuard`, `adaptiveJankCount`, `adaptiveJankWindowMs`; результат виден в `getState()` и `data-performance-adaptive*`. Неподдерживаемый WebView просто работает без observer. Это консервативная политика harness, а не требование Telegram.

`destroy()` terminal: для повторной инициализации создайте новый bridge/controller/loop.

Профиль и FPS можно переопределить в `public/runtime-config.js` или во время работы через `window.TelegramMiniAppHarness.performance.setMode('low')`; вернуть автоопределение можно через `window.TelegramMiniAppHarness.performance.setMode('auto')`. Профиль `LOW` намеренно остаётся не выше 30 FPS. Adaptive downgrade остаётся low до уничтожения controller. Лимиты production-сборки находятся в `performance-budget.json`; modern и legacy initial request paths считаются отдельно, а favicon, Apple touch icon, manifest icons, initial CSS и eager images имеют собственные потолки. `npm run verify` поведенчески проверяет scheduler, offscreen resource guard, audio lifecycle, adaptive guard и Telegram lifecycle, а также literal HTML media policy и bundle budgets. 30 FPS, capability thresholds и конкретные budgets — консервативная политика starter, не требования Telegram.

Полный практический контракт, рецепты и сценарий замера на телефоне: [docs/performance-and-battery.md](./docs/performance-and-battery.md).

Рекомендации: [Telegram performance class](https://core.telegram.org/bots/webapps#additional-data-in-user-agent), [Telegram lifecycle events](https://core.telegram.org/bots/webapps#events-available-for-mini-apps), [MDN rAF](https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame), [web.dev animation performance](https://web.dev/articles/animations-guide).

## Публикация

1. Отправьте репозиторий в GitHub.
2. В Settings → Pages выберите GitHub Actions.
3. Дождитесь успешного deployment и проверьте HTTPS URL.
4. Укажите URL в `/newapp`, `/setmenubutton` и Main Mini App через BotFather.

Bot Token нельзя хранить во frontend. Для доверенной авторизации отправляйте `Telegram.WebApp.initData` на backend и проверяйте подпись по [официальному алгоритму Telegram](https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app).
