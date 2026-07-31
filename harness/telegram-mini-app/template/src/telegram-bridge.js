var DEFAULT_SDK_URL = 'https://telegram.org/js/telegram-web-app.js';
var DEFAULT_ATTRIBUTION_KEY = 'telegram-mini-app:startapp-attribution:v1';

function isFunction(value) {
  return typeof value === 'function';
}

function isFiniteNumber(value) {
  return typeof value === 'number' && isFinite(value);
}

function copyObject(source) {
  var target = {};
  var key;
  if (!source || typeof source !== 'object') return target;
  for (key in source) {
    if (Object.prototype.hasOwnProperty.call(source, key)) target[key] = source[key];
  }
  return target;
}

function mergeObjects(left, right) {
  var result = copyObject(left);
  var key;
  if (!right || typeof right !== 'object') return result;
  for (key in right) {
    if (Object.prototype.hasOwnProperty.call(right, key)) result[key] = right[key];
  }
  return result;
}

function getWebApp() {
  if (!window.Telegram || !window.Telegram.WebApp) return null;
  return window.Telegram.WebApp;
}

function safeCall(target, methodName, args) {
  try {
    if (target && isFunction(target[methodName])) return target[methodName].apply(target, args || []);
  } catch (error) {
    return null;
  }
  return null;
}

function parseQueryValue(name) {
  var query = window.location.search || '';
  var escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  var match = new RegExp('[?&]' + escaped + '=([^&#]*)').exec(query);
  if (!match) return '';
  try {
    return decodeURIComponent(match[1].replace(/\+/g, ' '));
  } catch (error) {
    return match[1];
  }
}

function safeStartParam(value) {
  var token = String(value || '').replace(/^\s+|\s+$/g, '');
  return /^[A-Za-z0-9_-]{1,512}$/.test(token) ? token : '';
}

function readStartParam(webApp) {
  var token = '';
  try {
    if (webApp && webApp.initDataUnsafe) token = safeStartParam(webApp.initDataUnsafe.start_param);
  } catch (error) {
    token = '';
  }
  if (!token) token = safeStartParam(parseQueryValue('tgWebAppStartParam'));
  if (!token) token = safeStartParam(parseQueryValue('startapp'));
  if (!token) token = safeStartParam(parseQueryValue('start_param'));
  return token;
}

function readStoredAttribution(storageKey) {
  var empty = { firstTouch: '', lastTouch: '', firstSeenAt: 0, lastSeenAt: 0, current: '' };
  try {
    var raw = window.localStorage.getItem(storageKey);
    var parsed = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== 'object') return empty;
    return {
      firstTouch: safeStartParam(parsed.firstTouch),
      lastTouch: safeStartParam(parsed.lastTouch),
      firstSeenAt: Number(parsed.firstSeenAt) || 0,
      lastSeenAt: Number(parsed.lastSeenAt) || 0,
      current: ''
    };
  } catch (error) {
    return empty;
  }
}

function resolveAttribution(webApp, storageKey) {
  var now = Date.now();
  var current = readStartParam(webApp);
  var attribution = readStoredAttribution(storageKey);
  attribution.current = current;
  if (current) {
    if (!attribution.firstTouch) {
      attribution.firstTouch = current;
      attribution.firstSeenAt = now;
    }
    attribution.lastTouch = current;
    attribution.lastSeenAt = now;
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(attribution));
    } catch (error) {
      // Storage can be unavailable in privacy-restricted WebViews.
    }
  }
  return attribution;
}

function createCustomEvent(name, detail) {
  try {
    return new CustomEvent(name, { detail: detail });
  } catch (error) {
    var event = document.createEvent('CustomEvent');
    event.initCustomEvent(name, false, false, detail);
    return event;
  }
}

function safeColor(value) {
  var color = String(value || '');
  return /^#[0-9a-fA-F]{6}$/.test(color) ? color : '';
}

function insetValue(inset, side) {
  if (!inset || !isFiniteNumber(inset[side])) return 0;
  return Math.max(0, Math.round(inset[side]));
}

function normalizeInset(inset) {
  return {
    top: insetValue(inset, 'top'),
    right: insetValue(inset, 'right'),
    bottom: insetValue(inset, 'bottom'),
    left: insetValue(inset, 'left')
  };
}

function viewportHeight() {
  if (window.visualViewport && isFiniteNumber(window.visualViewport.height)) return window.visualViewport.height;
  return window.innerHeight || document.documentElement.clientHeight || 0;
}

function userSnapshot(webApp) {
  var user;
  try {
    user = webApp && webApp.initDataUnsafe ? webApp.initDataUnsafe.user : null;
  } catch (error) {
    user = null;
  }
  if (!user) return null;
  return {
    id: user.id || 0,
    firstName: String(user.first_name || ''),
    lastName: String(user.last_name || ''),
    username: String(user.username || ''),
    languageCode: String(user.language_code || '')
  };
}

function loadTelegramSdk(url, timeoutMs, onLateLoad) {
  return new Promise(function (resolve) {
    var current = getWebApp();
    if (current) {
      resolve(current);
      return;
    }

    var selector = 'script[data-telegram-mini-app-sdk]';
    var script = document.querySelector(selector);
    var resolved = false;
    var shouldAppend = false;
    var timer;

    function settle() {
      var webApp = getWebApp();
      if (webApp && isFunction(onLateLoad)) onLateLoad(webApp);
      if (!resolved) {
        resolved = true;
        window.clearTimeout(timer);
        resolve(webApp);
      }
    }

    if (!script) {
      script = document.createElement('script');
      script.src = url || DEFAULT_SDK_URL;
      script.async = true;
      script.setAttribute('data-telegram-mini-app-sdk', 'true');
      shouldAppend = true;
    }

    script.addEventListener('load', settle);
    script.addEventListener('error', settle);
    if (shouldAppend) document.head.appendChild(script);
    timer = window.setTimeout(function () {
      if (!resolved) {
        resolved = true;
        resolve(getWebApp());
      }
    }, Math.max(500, Number(timeoutMs) || 3000));
  });
}

export function createTelegramBridge(options) {
  var settings = options || {};
  var runtimeConfig = window.TELEGRAM_MINI_APP_CONFIG || {};
  var config = mergeObjects(runtimeConfig, settings.config || {});
  var app = null;
  var initialized = false;
  var destroyed = false;
  var listeners = [];
  var backListeners = [];
  var appBindings = [];
  var emittedAttribution = '';
  var backButtonVisible = false;
  var state = {
    connected: false,
    platform: 'browser',
    version: '',
    colorScheme: 'dark',
    themeParams: {},
    viewportHeight: viewportHeight(),
    viewportStableHeight: viewportHeight(),
    isExpanded: false,
    safeAreaInset: normalizeInset(null),
    contentSafeAreaInset: normalizeInset(null),
    user: null,
    attribution: resolveAttribution(null, config.attributionStorageKey || DEFAULT_ATTRIBUTION_KEY)
  };

  function snapshot() {
    return {
      connected: state.connected,
      platform: state.platform,
      version: state.version,
      colorScheme: state.colorScheme,
      themeParams: copyObject(state.themeParams),
      viewportHeight: state.viewportHeight,
      viewportStableHeight: state.viewportStableHeight,
      isExpanded: state.isExpanded,
      safeAreaInset: copyObject(state.safeAreaInset),
      contentSafeAreaInset: copyObject(state.contentSafeAreaInset),
      user: state.user ? copyObject(state.user) : null,
      attribution: copyObject(state.attribution)
    };
  }

  function notify() {
    var current = snapshot();
    var queue = listeners.slice();
    var index;
    for (index = 0; index < queue.length; index += 1) {
      try {
        queue[index](current);
      } catch (error) {
        // One consumer must not prevent other consumers from receiving state.
      }
    }
  }

  function applyCssState() {
    var root = document.documentElement;
    var height = Math.max(0, Math.round(state.viewportHeight || viewportHeight()));
    var stableHeight = Math.max(0, Math.round(state.viewportStableHeight || height));
    var safe = state.safeAreaInset;
    var contentSafe = state.contentSafeAreaInset;
    var theme = state.themeParams || {};
    var colorMap = {
      bg_color: '--tma-bg',
      secondary_bg_color: '--tma-surface',
      text_color: '--tma-text',
      hint_color: '--tma-muted',
      button_color: '--tma-accent',
      button_text_color: '--tma-accent-text'
    };
    var key;

    root.style.setProperty('--tma-viewport-height', height + 'px');
    root.style.setProperty('--tma-viewport-stable-height', stableHeight + 'px');
    root.style.setProperty('--tma-safe-top', safe.top + 'px');
    root.style.setProperty('--tma-safe-right', safe.right + 'px');
    root.style.setProperty('--tma-safe-bottom', safe.bottom + 'px');
    root.style.setProperty('--tma-safe-left', safe.left + 'px');
    root.style.setProperty('--tma-content-safe-top', contentSafe.top + 'px');
    root.style.setProperty('--tma-content-safe-right', contentSafe.right + 'px');
    root.style.setProperty('--tma-content-safe-bottom', contentSafe.bottom + 'px');
    root.style.setProperty('--tma-content-safe-left', contentSafe.left + 'px');
    root.setAttribute('data-telegram', state.connected ? 'connected' : 'standalone');
    root.setAttribute('data-color-scheme', state.colorScheme || 'dark');

    for (key in colorMap) {
      if (Object.prototype.hasOwnProperty.call(colorMap, key)) {
        var color = safeColor(theme[key]);
        if (color) root.style.setProperty(colorMap[key], color);
      }
    }
  }

  function emitAttribution() {
    var detail = copyObject(state.attribution);
    var signature = [detail.current, detail.firstTouch, detail.lastTouch].join('|');
    if (signature === emittedAttribution) return;
    emittedAttribution = signature;
    if (isFunction(settings.onAttribution)) safeCall({ call: settings.onAttribution }, 'call', [detail]);
    window.dispatchEvent(createCustomEvent('telegram-mini-app:attribution', detail));
  }

  function syncState() {
    var fallbackHeight = viewportHeight();
    state.connected = !!app;
    state.platform = app ? String(app.platform || 'telegram') : 'browser';
    state.version = app ? String(app.version || '') : '';
    state.colorScheme = app ? String(app.colorScheme || 'dark') : 'dark';
    state.themeParams = app ? copyObject(app.themeParams) : {};
    state.viewportHeight = app && isFiniteNumber(app.viewportHeight) ? app.viewportHeight : fallbackHeight;
    state.viewportStableHeight = app && isFiniteNumber(app.viewportStableHeight) ? app.viewportStableHeight : state.viewportHeight;
    state.isExpanded = !!(app && app.isExpanded);
    state.safeAreaInset = normalizeInset(app ? app.safeAreaInset : null);
    state.contentSafeAreaInset = normalizeInset(app ? app.contentSafeAreaInset : null);
    state.user = userSnapshot(app);
    state.attribution = resolveAttribution(app, config.attributionStorageKey || DEFAULT_ATTRIBUTION_KEY);
    applyCssState();
    emitAttribution();
    notify();
  }

  function bindAppEvent(name) {
    if (!app || !isFunction(app.onEvent)) return;
    var handler = function () {
      syncState();
    };
    safeCall(app, 'onEvent', [name, handler]);
    appBindings.push({ name: name, handler: handler });
  }

  function handleNativeBack() {
    var queue = backListeners.slice();
    var index;
    for (index = 0; index < queue.length; index += 1) {
      try {
        queue[index]();
      } catch (error) {
        // Back handling stays available even if one listener fails.
      }
    }
  }

  function connect(webApp) {
    if (!webApp || destroyed) return;
    if (app === webApp) {
      syncState();
      return;
    }
    app = webApp;
    safeCall(app, 'ready');
    if (config.expandOnStart !== false) safeCall(app, 'expand');
    bindAppEvent('themeChanged');
    bindAppEvent('viewportChanged');
    bindAppEvent('safeAreaChanged');
    bindAppEvent('contentSafeAreaChanged');
    if (app.BackButton && isFunction(app.BackButton.onClick)) safeCall(app.BackButton, 'onClick', [handleNativeBack]);
    if (config.syncTelegramColors !== false) {
      if (app.themeParams && safeColor(app.themeParams.bg_color)) safeCall(app, 'setBackgroundColor', [app.themeParams.bg_color]);
      if (app.themeParams && safeColor(app.themeParams.secondary_bg_color)) safeCall(app, 'setHeaderColor', [app.themeParams.secondary_bg_color]);
    }
    syncState();
  }

  function handleResize() {
    syncState();
  }

  function init() {
    if (initialized) return Promise.resolve(snapshot());
    initialized = true;
    destroyed = false;
    window.addEventListener('resize', handleResize);
    if (window.visualViewport) window.visualViewport.addEventListener('resize', handleResize);
    var current = getWebApp();
    if (current) {
      connect(current);
      return Promise.resolve(snapshot());
    }
    syncState();
    return loadTelegramSdk(
      config.telegramSdkUrl || DEFAULT_SDK_URL,
      config.telegramSdkTimeoutMs,
      connect
    ).then(function (webApp) {
      if (webApp) connect(webApp);
      return snapshot();
    });
  }

  function destroy() {
    var index;
    destroyed = true;
    window.removeEventListener('resize', handleResize);
    if (window.visualViewport) window.visualViewport.removeEventListener('resize', handleResize);
    if (app && isFunction(app.offEvent)) {
      for (index = 0; index < appBindings.length; index += 1) {
        safeCall(app, 'offEvent', [appBindings[index].name, appBindings[index].handler]);
      }
    }
    if (app && app.BackButton && isFunction(app.BackButton.offClick)) safeCall(app.BackButton, 'offClick', [handleNativeBack]);
    appBindings = [];
    listeners = [];
    backListeners = [];
  }

  function subscribe(listener) {
    if (!isFunction(listener)) return function () {};
    listeners.push(listener);
    listener(snapshot());
    return function () {
      var index = listeners.indexOf(listener);
      if (index >= 0) listeners.splice(index, 1);
    };
  }

  function onBack(listener) {
    if (!isFunction(listener)) return function () {};
    backListeners.push(listener);
    return function () {
      var index = backListeners.indexOf(listener);
      if (index >= 0) backListeners.splice(index, 1);
    };
  }

  function showBackButton() {
    backButtonVisible = true;
    if (app && app.BackButton) safeCall(app.BackButton, 'show');
    return backButtonVisible;
  }

  function hideBackButton() {
    backButtonVisible = false;
    if (app && app.BackButton) safeCall(app.BackButton, 'hide');
    return backButtonVisible;
  }

  function toggleBackButton() {
    if (backButtonVisible) return hideBackButton();
    return showBackButton();
  }

  function haptic(kind) {
    if (config.enableHaptics === false || !app || !app.HapticFeedback) return false;
    var feedback = app.HapticFeedback;
    var normalized = String(kind || 'light');
    if (normalized === 'selection') safeCall(feedback, 'selectionChanged');
    else if (normalized === 'success' || normalized === 'warning' || normalized === 'error') safeCall(feedback, 'notificationOccurred', [normalized]);
    else safeCall(feedback, 'impactOccurred', [normalized]);
    return true;
  }

  function expand() {
    if (!app) return false;
    safeCall(app, 'expand');
    syncState();
    return true;
  }

  function close() {
    if (!app) return false;
    safeCall(app, 'close');
    return true;
  }

  function getInitData() {
    return app ? String(app.initData || '') : '';
  }

  return {
    init: init,
    destroy: destroy,
    subscribe: subscribe,
    onBack: onBack,
    getState: snapshot,
    getWebApp: function () { return app; },
    getInitData: getInitData,
    getAttribution: function () { return copyObject(state.attribution); },
    showBackButton: showBackButton,
    hideBackButton: hideBackButton,
    toggleBackButton: toggleBackButton,
    isBackButtonVisible: function () { return backButtonVisible; },
    haptic: haptic,
    expand: expand,
    close: close
  };
}
