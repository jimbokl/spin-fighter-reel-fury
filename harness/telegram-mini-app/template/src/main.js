import './styles.css';
import { createTelegramBridge } from './telegram-bridge.js';

var config = window.TELEGRAM_MINI_APP_CONFIG || {};

function byId(id) {
  return document.getElementById(id);
}

function text(id, value) {
  var element = byId(id);
  if (element) element.textContent = String(value);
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
  return config.appName || '__APP_NAME__';
}

text('appName', runtimeName());
text('environmentLabel', String(config.environment || 'development').toUpperCase() + ' HARNESS');
document.title = runtimeName();

var bridge = createTelegramBridge({
  config: config,
  onAttribution: function (attribution) {
    var current = attribution.current || attribution.lastTouch;
    text('actionNote', current ? 'Attributed launch: ' + current : 'Ready for your product flow.');
  }
});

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
  text('viewportValue', Math.round(state.viewportHeight) + ' px');
  text('viewportNote', 'Stable: ' + Math.round(state.viewportStableHeight) + ' px');
  text('safeAreaValue', insetText(state.contentSafeAreaInset));
  text('themeValue', state.colorScheme === 'light' ? 'Light theme' : 'Dark theme');
}

bridge.subscribe(render);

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

bridge.init().then(function () {
  render(bridge.getState());
});

window.TelegramMiniAppHarness = {
  bridge: bridge,
  config: config
};
