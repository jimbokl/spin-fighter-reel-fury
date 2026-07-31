(function (global) {
  'use strict';

  global.TELEGRAM_MINI_APP_CONFIG = {
    appName: "__APP_NAME_JS__",
    botUsername: '__BOT_USERNAME__',
    shortName: '__SHORT_NAME__',
    environment: 'development',
    expandOnStart: false,
    syncTelegramColors: true,
    enableHaptics: true,
    performanceMode: 'auto',
    lowPowerFps: 30,
    balancedFps: 60,
    highPerformanceFps: 60,
    minimumActiveTaskIntervalMs: 1000,
    adaptiveJankGuard: true,
    adaptiveJankCount: 3,
    adaptiveJankWindowMs: 10000,
    attributionStorageKey: '__SHORT_NAME__:startapp-attribution:v1'
  };
})(window);
