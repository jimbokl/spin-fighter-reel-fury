import './styles.css';
import { createTelegramBridge } from './telegram-bridge.js';
import { createPerformanceController } from './performance.js';

var config = window.TELEGRAM_MINI_APP_CONFIG || {};
var performanceController = null;
var bridge = null;
var applicationStarted = false;

function byId(id) {
  return document.getElementById(id);
}

function text(id, value) {
  var element = byId(id);
  var next = String(value);
  if (element && element.textContent !== next) element.textContent = next;
}

function displayName(user) {
  if (!user) return 'Preview visitor';
  var name = [user.firstName, user.lastName].join(' ').replace(/^\s+|\s+$/g, '');
  if (name) return name;
  if (user.username) return '@' + user.username;
  return 'Telegram user';
}

function insetText(inset) {
  return 'T' + inset.top + ' · R' + inset.right + ' · B' + inset.bottom + ' · L' + inset.left;
}

function runtimeName() {
  return config.appName || "__APP_NAME_JS__";
}

function signalBootReady() {
  try {
    if (typeof window.TelegramMiniAppBootReady === 'function') window.TelegramMiniAppBootReady();
  } catch (error) {
    // The application is usable even if a custom boot surface was removed.
  }
}

function signalBootFailure(reason, error) {
  try {
    if (typeof window.TelegramMiniAppBootFail === 'function') window.TelegramMiniAppBootFail(reason || 'init');
  } catch (bootError) {
    // Reporting must never replace the original startup failure.
  }
  if (window.console && typeof window.console.error === 'function') {
    window.console.error('Telegram Mini App startup failed', error);
  }
}

function render(state) {
  var badge = byId('connectionBadge');
  var launchParam = state.attribution.current || state.attribution.lastTouch;
  var platform = state.connected ? state.platform : 'Browser preview';
  var version = state.version ? ' · SDK ' + state.version : '';

  if (badge) badge.className = state.connected ? 'connection-badge is-connected' : 'connection-badge';
  text('connectionText', state.connected ? 'Telegram connected' : 'Preview mode');
  text('userValue', displayName(state.user));
  text('platformValue', platform + version);
  text('launchValue', launchParam ? 'Attributed launch' : 'Direct launch');
  text('attributionValue', launchParam || 'No startapp parameter');
  if (state.viewportStateStable) {
    text('viewportValue', Math.round(state.viewportHeight) + ' px');
    text('viewportNote', 'Stable: ' + Math.round(state.viewportStableHeight) + ' px');
  }
  text('safeAreaValue', insetText(state.contentSafeAreaInset));
  text('themeValue', state.colorScheme === 'light' ? 'Light theme' : 'Dark theme');
  performanceController.setTelegramActive(state.isActive);
}

function renderPerformance(state) {
  var profile = state.profile.charAt(0).toUpperCase() + state.profile.slice(1);
  var source = state.telegramPerformanceClass
    ? 'Telegram Android: ' + state.telegramPerformanceClass
    : 'Auto: ' + state.reason;
  text('performanceValue', profile + ' · ' + state.targetFps + ' FPS');
  text('performanceNote', source);
  text('lifecycleValue', state.active ? 'Active' : 'Paused');
  text('lifecycleNote', state.active ? 'Animation scheduler is available' : 'Frames and UI work are suspended');
}

function startApplication() {
  if (applicationStarted) return;
  applicationStarted = true;

  try {
    text('appName', runtimeName());
    text('environmentLabel', String(config.environment || 'development').toUpperCase() + ' HARNESS');
    document.title = runtimeName();

    performanceController = createPerformanceController(config);
    performanceController.init();

    bridge = createTelegramBridge({
      config: config,
      onAttribution: function (attribution) {
        var current = attribution.current || attribution.lastTouch;
        text('actionNote', current ? 'Attributed launch: ' + current : 'Ready for your product flow.');
      }
    });

    bridge.subscribe(render);
    performanceController.subscribe(renderPerformance);

    bridge.onBack(function () {
      bridge.hideBackButton();
      text('backButton', 'Show BackButton');
      text('actionNote', 'Native BackButton handled inside the Mini App.');
      bridge.haptic('selection');
    });

    byId('hapticButton').addEventListener('click', function () {
      var didHaptic = bridge.haptic('success');
      text('actionNote', didHaptic ? 'Telegram haptic delivered.' : 'Haptics become available inside Telegram.');
    });

    byId('backButton').addEventListener('click', function () {
      var visible = bridge.toggleBackButton();
      var connected = bridge.getState().connected;
      text('backButton', visible ? 'Hide BackButton' : 'Show BackButton');
      if (!connected) text('actionNote', 'BackButton preview requires Telegram.');
      else text('actionNote', visible ? 'Native BackButton is visible.' : 'Native BackButton is hidden.');
    });

    window.addEventListener('telegram-mini-app:attribution', function (event) {
      var detail = event.detail || {};
      if (detail.current) text('actionNote', 'Startapp hook received: ' + detail.current);
    });

    window.TelegramMiniAppHarness = {
      bridge: bridge,
      performance: performanceController,
      config: config
    };

    var startup = bridge.init().then(function () {
      render(bridge.getState());
      signalBootReady();
    });
    startup.then(null, function (error) {
      signalBootFailure('bridge', error);
    });
  } catch (error) {
    signalBootFailure('init', error);
  }
}

// The entry lives after the shell, so it can start before a slow deferred SDK
// settles. If an integrator moves it into <head>, the same code remains safe;
// a SystemJS legacy entry that arrives after DOMContentLoaded starts immediately.
if (document.readyState === 'loading' && !byId('app')) {
  document.addEventListener('DOMContentLoaded', startApplication, false);
} else {
  startApplication();
}
