(function (global) {
  'use strict';

  global.TELEGRAM_MINI_APP_CONFIG = {
    appName: '__APP_NAME__',
    botUsername: '__BOT_USERNAME__',
    shortName: '__SHORT_NAME__',
    environment: 'development',
    telegramSdkUrl: 'https://telegram.org/js/telegram-web-app.js',
    telegramSdkTimeoutMs: 3000,
    expandOnStart: true,
    syncTelegramColors: true,
    enableHaptics: true,
    attributionStorageKey: '__SHORT_NAME__:startapp-attribution:v1'
  };
})(window);
