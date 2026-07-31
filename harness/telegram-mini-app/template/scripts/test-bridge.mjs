import assert from 'node:assert/strict';

function eventTarget(initial = {}) {
  const listeners = new Map();
  return Object.assign(initial, {
    addEventListener(name, listener) {
      const queue = listeners.get(name) || [];
      queue.push(listener);
      listeners.set(name, queue);
    },
    removeEventListener(name, listener) {
      const queue = listeners.get(name) || [];
      listeners.set(name, queue.filter(candidate => candidate !== listener));
    },
    dispatch(name, detail) {
      for (const listener of (listeners.get(name) || []).slice()) listener(detail || { type: name });
    },
    dispatchEvent(event) {
      this.dispatch(event.type, event);
      return true;
    },
    listenerCount(name) {
      return (listeners.get(name) || []).length;
    }
  });
}

let frameId = 1;
let timerId = 1000;
const frames = new Map();
const timers = new Map();
const storage = new Map();
const nativeEvents = new Map();
const nativeCallOrder = [];
const counters = {
  attributes: 0,
  css: 0,
  localStorageGet: 0,
  localStorageSet: 0,
  ready: 0,
  backShow: 0,
  backHide: 0,
  versionChecks: 0
};

const root = {
  clientHeight: 800,
  style: {
    setProperty() { counters.css += 1; }
  },
  setAttribute() { counters.attributes += 1; }
};
const fakeDocument = eventTarget({
  hidden: false,
  visibilityState: 'visible',
  documentElement: root
});
const visualViewport = eventTarget({ height: 800 });
const motionPreference = eventTarget({ matches: false });
const fakeWindow = eventTarget({
  innerHeight: 800,
  location: { search: '?tgWebAppVersion=9.1&tgWebAppPlatform=android', hash: '' },
  visualViewport,
  requestAnimationFrame(callback) {
    const id = frameId++;
    frames.set(id, callback);
    return id;
  },
  cancelAnimationFrame(id) { frames.delete(id); },
  setTimeout(callback, delay) {
    const id = timerId++;
    timers.set(id, { callback, delay: Number(delay) || 0 });
    return id;
  },
  clearTimeout(id) { timers.delete(id); },
  matchMedia() { return motionPreference; },
  performance: { now() { return 0; } },
  localStorage: {
    getItem(key) {
      counters.localStorageGet += 1;
      return storage.has(key) ? storage.get(key) : null;
    },
    setItem(key, value) {
      counters.localStorageSet += 1;
      storage.set(key, value);
    }
  },
  console
});

const webApp = {
  platform: 'android',
  version: '9.1',
  colorScheme: 'dark',
  themeParams: {
    bg_color: '#090d18',
    secondary_bg_color: '#11182a',
    text_color: '#f4f7ff',
    hint_color: '#9ca8c2',
    button_color: '#6c7cff',
    button_text_color: '#ffffff'
  },
  viewportHeight: 800,
  viewportStableHeight: 800,
  isExpanded: false,
  isActive: true,
  safeAreaInset: { top: 0, right: 0, bottom: 0, left: 0 },
  contentSafeAreaInset: { top: 8, right: 0, bottom: 12, left: 0 },
  initData: 'signed-init-data',
  initDataUnsafe: { start_param: 'bridge_test', user: { id: 42, first_name: 'Harness' } },
  isVersionAtLeast(version) {
    counters.versionChecks += 1;
    return version === '8.0';
  },
  ready() {
    counters.ready += 1;
    nativeCallOrder.push('ready');
  },
  onEvent(name, handler) {
    const queue = nativeEvents.get(name) || [];
    queue.push(handler);
    nativeEvents.set(name, queue);
  },
  offEvent(name, handler) {
    nativeEvents.set(name, (nativeEvents.get(name) || []).filter(candidate => candidate !== handler));
  },
  setBackgroundColor() { nativeCallOrder.push('background'); },
  setHeaderColor() { nativeCallOrder.push('header'); },
  BackButton: {
    onClick() {},
    offClick() {},
    show() {
      counters.backShow += 1;
      nativeCallOrder.push('back-show');
    },
    hide() {
      counters.backHide += 1;
      nativeCallOrder.push('back-hide');
    }
  }
};
fakeWindow.Telegram = { WebApp: webApp };

globalThis.window = fakeWindow;
globalThis.document = fakeDocument;
globalThis.CustomEvent = class CustomEvent {
  constructor(type, init) {
    this.type = type;
    this.detail = init && init.detail;
  }
};
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    userAgent: 'Telegram-Android/12.0 (Example Phone; Android 16; SDK 36; LOW)',
    deviceMemory: 8,
    hardwareConcurrency: 8
  }
});

const { createTelegramBridge } = await import('../src/telegram-bridge.js');
const { createPerformanceController } = await import('../src/performance.js');

function emitNative(name, detail) {
  for (const handler of (nativeEvents.get(name) || []).slice()) handler(detail);
}

function flushOnlyFrame(timestamp) {
  assert.equal(frames.size, 1, 'Expected one coalesced frame');
  const [id, callback] = frames.entries().next().value;
  frames.delete(id);
  callback(timestamp);
}

function resetWorkCounters() {
  counters.attributes = 0;
  counters.css = 0;
  counters.localStorageGet = 0;
  counters.localStorageSet = 0;
}

const bridge = createTelegramBridge({
  config: {
    attributionStorageKey: 'bridge-test-attribution',
    expandOnStart: false,
    syncTelegramColors: true
  }
});
let notifications = 0;
let latestState = null;
bridge.subscribe(state => {
  notifications += 1;
  latestState = state;
});
await bridge.init();
assert.equal(counters.ready, 1, 'Telegram ready() must run once during early bridge connect');
assert.equal(nativeCallOrder[0], 'ready', 'Telegram ready() must precede native visual synchronization');
assert.equal(counters.backHide, 1, 'Initial bridge connect must synchronize the hidden BackButton state');
assert.equal(counters.versionChecks, 1, 'Bot API 8.0 features must be version-gated');
assert.equal(latestState.connected, true);
assert.equal(latestState.viewportStableHeight, 800);
assert.equal((nativeEvents.get('deactivated') || []).length, 1, 'Telegram lifecycle events were not bound');

notifications = 0;
resetWorkCounters();
for (let index = 0; index < 100; index += 1) {
  webApp.viewportHeight = 701 + index;
  emitNative('viewportChanged', { isStateStable: false });
  fakeWindow.dispatch('resize');
  visualViewport.dispatch('resize');
}
assert.equal(frames.size, 1, '300 viewport signals must coalesce into one app frame');
flushOnlyFrame(100);
assert.equal(notifications, 1, 'A viewport storm must notify subscribers once with final state');
assert.equal(latestState.viewportHeight, 800);
assert.equal(latestState.viewportStateStable, false);
assert.equal(counters.localStorageGet, 0, 'Geometry sync must not re-read attribution storage');
assert.equal(counters.localStorageSet, 0, 'Geometry sync must not rewrite attribution storage');
assert.equal(counters.css, 0, 'Unstable viewport updates must not rewrite stable layout variables');

notifications = 0;
resetWorkCounters();
for (let index = 0; index < 100; index += 1) emitNative('viewportChanged', { isStateStable: false });
flushOnlyFrame(200);
assert.equal(notifications, 0, 'An identical state storm must not notify subscribers');
assert.equal(counters.css, 0, 'An identical state storm must not rewrite CSS');

webApp.viewportHeight = 820;
webApp.viewportStableHeight = 820;
emitNative('viewportChanged', { isStateStable: true });
flushOnlyFrame(300);
assert.equal(latestState.viewportStateStable, true);
assert.equal(latestState.viewportStableHeight, 820);
assert.equal(counters.css, 2, 'A stable viewport commit should update live and stable height once each');

const controller = createPerformanceController({ performanceMode: 'auto', lowPowerFps: 30 });
controller.init();
const unsubscribePerformance = bridge.subscribe(state => controller.setTelegramActive(state.isActive));
let visualFrames = 0;
const visualLoop = controller.createFrameLoop(() => { visualFrames += 1; });
visualLoop.start();
flushOnlyFrame(400);
assert.equal(visualFrames, 1);
flushOnlyFrame(416.7);
assert.equal(visualFrames, 1, 'Refresh-rate probe must not run LOW work early');
assert.equal(timers.size, 1, 'Active LOW loop must sleep until the next due frame');

webApp.isActive = false;
emitNative('deactivated');
flushOnlyFrame(420);
assert.equal(controller.getState().active, false, 'Telegram deactivated must pause the performance controller');
assert.equal(frames.size, 0, 'Deactivated Mini App must have no app-owned animation frame');
assert.equal(timers.size, 0, 'Deactivated Mini App must cancel pending frame wake timers');

webApp.isActive = true;
emitNative('activated');
flushOnlyFrame(440);
assert.equal(controller.getState().active, true, 'Telegram activated must resume the performance controller');
assert.equal(frames.size, 1, 'A running visual loop should resume with one frame');
visualLoop.stop();
unsubscribePerformance();
controller.destroy();

notifications = 0;
bridge.destroy();
webApp.viewportHeight = 900;
emitNative('viewportChanged', { isStateStable: true });
fakeWindow.dispatch('resize');
visualViewport.dispatch('resize');
assert.equal(frames.size, 0, 'Destroyed bridge must not schedule work');
assert.equal(notifications, 0, 'Destroyed bridge must not notify subscribers');
assert.equal((nativeEvents.get('viewportChanged') || []).length, 0, 'Destroyed bridge must unbind native events');
await assert.rejects(bridge.init(), /terminal/, 'Destroyed bridge must not pretend to reinitialize');

webApp.version = '7.10';
webApp.isVersionAtLeast = function () { return false; };
const legacyBridge = createTelegramBridge({ config: { expandOnStart: false } });
await legacyBridge.init();
assert.equal((nativeEvents.get('viewportChanged') || []).length, 1, 'Baseline viewport event must stay available');
assert.equal((nativeEvents.get('safeAreaChanged') || []).length, 0, 'Bot API 8.0 safe-area event must be gated');
assert.equal((nativeEvents.get('deactivated') || []).length, 0, 'Bot API 8.0 lifecycle event must be gated');
legacyBridge.destroy();

delete fakeWindow.Telegram;
fakeWindow.location = { search: '', hash: '' };
let settleSdk;
fakeWindow.TelegramSdkReadyPromise = new Promise(resolve => { settleSdk = resolve; });
const failOpenBridge = createTelegramBridge({ config: { expandOnStart: false } });
let failOpenResolved = false;
const failOpenInit = failOpenBridge.init().then(() => { failOpenResolved = true; });
await Promise.resolve();
assert.equal(failOpenResolved, false, 'Bridge init must await the head SDK readiness signal');
assert.equal(failOpenBridge.getState().connected, false, 'HTML shell must remain in standalone preview while SDK is pending');
settleSdk();
await failOpenInit;
assert.equal(failOpenResolved, true, 'SDK error/timeout signal must release bridge initialization');
assert.equal(failOpenBridge.getState().connected, false, 'SDK failure must fail open to standalone mode');
failOpenBridge.showBackButton();
const backShowsBeforeLateLoad = counters.backShow;
webApp.version = '9.1';
webApp.isVersionAtLeast = function (version) { return version === '8.0'; };
fakeWindow.Telegram = { WebApp: webApp };
const readyBeforeLateLoad = counters.ready;
fakeWindow.dispatch('telegram-mini-app:sdk-loaded');
assert.equal(failOpenBridge.getState().connected, true, 'Late SDK load must reconnect a fail-open bridge');
assert.equal(counters.ready, readyBeforeLateLoad + 1, 'Late SDK load must call ready exactly once');
assert.equal(counters.backShow, backShowsBeforeLateLoad + 1, 'Late SDK load must replay requested BackButton state');
fakeWindow.dispatch('telegram-mini-app:sdk-loaded');
assert.equal(counters.ready, readyBeforeLateLoad + 1, 'Duplicate SDK load signal must not call ready twice');
const backHidesBeforeDestroy = counters.backHide;
failOpenBridge.destroy();
assert.equal(counters.backHide, backHidesBeforeDestroy + 1, 'Destroy must hide a visible native BackButton');
assert.equal(failOpenBridge.isBackButtonVisible(), false, 'Destroy must reset BackButton state');

console.log('Telegram bridge contract verified: early ready, event coalescing, stable viewport and inactive zero-work.');
