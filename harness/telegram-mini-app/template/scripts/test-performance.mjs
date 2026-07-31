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
    dispatch(name) {
      for (const listener of (listeners.get(name) || []).slice()) listener({ type: name });
    },
    listenerCount(name) {
      return (listeners.get(name) || []).length;
    }
  });
}

let nextTicket = 1;
let monotonicTime = 0;
const frames = new Map();
const timers = new Map();
const rootAttributes = new Map();
const reportedErrors = [];
const fakeDocument = eventTarget({
  hidden: false,
  visibilityState: 'visible',
  documentElement: {
    setAttribute(name, value) { rootAttributes.set(name, value); }
  }
});
const motionPreference = eventTarget({ matches: false });
const fakeWindow = eventTarget({
  requestAnimationFrame(callback) {
    const id = nextTicket++;
    frames.set(id, callback);
    return id;
  },
  cancelAnimationFrame(id) {
    frames.delete(id);
  },
  setTimeout(callback, delay) {
    const id = nextTicket++;
    timers.set(id, { callback, delay: Number(delay) || 0 });
    return id;
  },
  clearTimeout(id) {
    timers.delete(id);
  },
  matchMedia() { return motionPreference; },
  performance: { now() { return monotonicTime; } },
  console: {
    error(...args) { reportedErrors.push(args); }
  }
});

function installPerformanceObserver(supportedEntryTypes, rejectedEntryTypes = []) {
  const instances = [];
  function FakePerformanceObserver(callback) {
    this.callback = callback;
    this.observing = false;
    this.observedType = '';
    this.observeCalls = 0;
    this.disconnectCalls = 0;
    this.takeRecordsCalls = 0;
    instances.push(this);
  }
  FakePerformanceObserver.supportedEntryTypes = supportedEntryTypes.slice();
  FakePerformanceObserver.prototype.observe = function (options) {
    const type = options.type || (options.entryTypes && options.entryTypes[0]) || '';
    if (rejectedEntryTypes.includes(type)) throw new Error(`Unsupported observer type: ${type}`);
    this.observing = true;
    this.observedType = type;
    this.observeCalls += 1;
  };
  FakePerformanceObserver.prototype.disconnect = function () {
    this.observing = false;
    this.disconnectCalls += 1;
  };
  FakePerformanceObserver.prototype.takeRecords = function () {
    this.takeRecordsCalls += 1;
    return [];
  };
  FakePerformanceObserver.prototype.deliver = function (entries) {
    this.callback({ getEntries() { return entries.slice(); } }, this);
  };
  fakeWindow.PerformanceObserver = FakePerformanceObserver;
  return instances;
}

function installIntersectionObserver() {
  const instances = [];
  function FakeIntersectionObserver(callback, options) {
    this.callback = callback;
    this.options = options || {};
    this.targets = [];
    this.disconnectCalls = 0;
    instances.push(this);
  }
  FakeIntersectionObserver.prototype.observe = function (target) {
    this.targets.push(target);
  };
  FakeIntersectionObserver.prototype.disconnect = function () {
    this.targets = [];
    this.disconnectCalls += 1;
  };
  FakeIntersectionObserver.prototype.deliver = function (entries) {
    this.callback(entries.slice(), this);
  };
  fakeWindow.IntersectionObserver = FakeIntersectionObserver;
  return instances;
}

globalThis.window = fakeWindow;
globalThis.document = fakeDocument;
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    userAgent: 'Telegram-Android/12.0 (Example Phone; Android 16; SDK 36; LOW)',
    deviceMemory: 8,
    hardwareConcurrency: 8
  }
});

const { createFrameScheduler, createPerformanceController } = await import('../src/performance.js');

function flushFrame(timestamp = 16.7) {
  assert.equal(frames.size, 1, 'Expected exactly one queued animation frame');
  const [id, callback] = frames.entries().next().value;
  frames.delete(id);
  callback(timestamp);
}

let calls = 0;
const scheduler = createFrameScheduler(() => { calls += 1; });
for (let index = 0; index < 100; index += 1) scheduler.schedule();
assert.equal(frames.size, 1, 'An event storm must coalesce into one animation frame');
flushFrame();
assert.equal(calls, 1, 'A coalesced event storm must invoke its callback once');

fakeDocument.hidden = true;
fakeDocument.visibilityState = 'hidden';
fakeDocument.dispatch('visibilitychange');
for (let index = 0; index < 100; index += 1) scheduler.schedule();
assert.equal(frames.size, 0, 'A hidden page must not queue app animation frames');
assert.equal(calls, 1, 'A hidden page must not execute app frame callbacks');

fakeDocument.hidden = false;
fakeDocument.visibilityState = 'visible';
fakeDocument.dispatch('visibilitychange');
flushFrame(100);
assert.equal(calls, 2, 'Visibility restore must flush the latest pending state once');

scheduler.schedule();
assert.equal(frames.size, 1);
scheduler.destroy();
assert.equal(frames.size, 0, 'Destroy must cancel a queued animation frame');
assert.equal(fakeDocument.listenerCount('visibilitychange'), 0, 'Destroy must remove visibility listeners');
assert.equal(fakeWindow.listenerCount('pagehide'), 0, 'Destroy must remove pagehide listeners');
assert.equal(fakeWindow.listenerCount('pageshow'), 0, 'Destroy must remove pageshow listeners');
scheduler.schedule();
assert.equal(frames.size, 0, 'A destroyed scheduler must stay inert');

let visualFrames = 0;
let visualFrameState = null;
const controller = createPerformanceController({
  performanceMode: 'auto',
  lowPowerFps: 120,
  balancedFps: 60,
  highPerformanceFps: 60
});
const detected = controller.init();
assert.equal(detected.telegramPerformanceClass, 'LOW', 'Telegram Android LOW class must be detected');
assert.equal(detected.profile, 'low', 'Telegram Android LOW must select the low profile');
assert.equal(detected.targetFps, 30, 'Low profile must cap callbacks at 30 FPS even after a bad override');
const visualLoop = controller.createFrameLoop((now, delta, state) => {
  visualFrames += 1;
  visualFrameState = state;
});
visualLoop.start();
flushFrame(200);
assert.equal(visualFrames, 1);
assert.equal(Object.isFrozen(visualFrameState), true, 'Frame state must be immutable');
assert.equal(Reflect.set(visualFrameState, 'active', false), false, 'Consumer must not mutate controller state');
assert.equal(controller.getState().active, true);
assert.equal(frames.size, 1, 'First native frame must be followed by one refresh-rate probe');
flushFrame(216.7);
assert.equal(visualFrames, 1, '120/60 Hz probe must not run the 30 FPS task early');
assert.equal(frames.size, 0, 'Low profile must not keep a display-rate rAF loop alive');
assert.equal(timers.size, 1, 'Low profile must sleep until the next due frame');
const [wakeId, wake] = timers.entries().next().value;
assert.ok(wake.delay > 5 && wake.delay < 25, `Low-profile wake delay is invalid: ${wake.delay}`);
timers.delete(wakeId);
monotonicTime = 234;
wake.callback();
assert.equal(visualFrames, 2, 'The paced low-profile loop must resume on its due frame');

fakeWindow.dispatch('pagehide');
assert.equal(controller.getState().active, false, 'pagehide must pause visual work');
assert.equal(frames.size, 0);
assert.equal(timers.size, 0);
fakeWindow.dispatch('pageshow');
assert.equal(controller.getState().active, true, 'pageshow must resume visual work');
flushFrame(270);

fakeDocument.dispatch('freeze');
assert.equal(controller.getState().active, false, 'freeze must pause visual work');
assert.equal(frames.size, 0);
assert.equal(timers.size, 0);
fakeDocument.dispatch('resume');
flushFrame(304);
motionPreference.matches = true;
motionPreference.dispatch('change');
assert.equal(controller.getState().reason, 'reduced-motion', 'Reduced motion must force the conservative profile');
visualLoop.stop();
assert.equal(frames.size, 0);
assert.equal(timers.size, 0);

let slowDelta = 0;
const slowLoop = controller.createFrameLoop((now, delta) => { slowDelta = delta; }, { fps: 1 });
slowLoop.start();
flushFrame(1304);
assert.equal(slowDelta, 1000, 'A 1 FPS loop must receive its full expected delta');
slowLoop.destroy();
controller.destroy();
assert.equal(controller.getState().active, false, 'Destroyed controller must report inactive');
assert.equal(rootAttributes.get('data-app-active'), 'false', 'Destroyed controller must pause CSS animations');
assert.throws(() => controller.init(), /terminal/);
assert.throws(() => visualLoop.start(), /destroyed/);
motionPreference.matches = false;
motionPreference.dispatch('change');

let balancedFrames = 0;
const balancedController = createPerformanceController({ performanceMode: 'balanced', balancedFps: 60 });
balancedController.init();
const balancedLoop = balancedController.createFrameLoop(() => { balancedFrames += 1; });
balancedLoop.start();
flushFrame(2000);
flushFrame(2008.3);
assert.equal(balancedFrames, 1, 'A 120 Hz display must not run a 60 FPS task on the probe frame');
assert.equal(frames.size, 0, '60 FPS target on 120 Hz must not keep an immediate rAF chain');
assert.equal(timers.size, 1, '60 FPS target on 120 Hz must use one paced wake');
const [balancedWakeId, balancedWake] = timers.entries().next().value;
timers.delete(balancedWakeId);
monotonicTime = 2016.7;
balancedWake.callback();
assert.equal(balancedFrames, 2);
assert.equal(frames.size, 0);
assert.equal(timers.size, 1, 'Paced 60 FPS must continue with one timer, not display-rate rAF');
balancedLoop.stop();
balancedController.destroy();

let activeTaskRuns = 0;
let resourcePauses = 0;
let resourceResumes = 0;
const activityController = createPerformanceController({
  performanceMode: 'balanced',
  minimumActiveTaskIntervalMs: 1000
});
activityController.init();
activityController.registerActivityResource({
  pause() { resourcePauses += 1; },
  resume() { resourceResumes += 1; }
});
assert.equal(resourceResumes, 1, 'A registered media/network resource must synchronize to active state');
const activeTaskA = activityController.createActiveTask(() => { activeTaskRuns += 1; }, {
  interval: 100,
  runImmediately: true
});
const activeTaskB = activityController.createActiveTask(() => { activeTaskRuns += 1; }, {
  interval: 100,
  runImmediately: true
});
activeTaskA.start();
activeTaskB.start();
assert.equal(timers.size, 1, 'Periodic work must share one coalesced wake timer');
const [activeWakeId, activeWake] = timers.entries().next().value;
assert.equal(activeWake.delay, 0, 'Immediate active tasks should share one immediate wake');
timers.delete(activeWakeId);
activeWake.callback();
assert.equal(activeTaskRuns, 2, 'All due active tasks must run from the shared wake');
assert.equal(timers.size, 1, 'Periodic work must keep exactly one future wake');
const nextActiveWake = timers.values().next().value;
assert.ok(nextActiveWake.delay >= 999, 'Periodic work must honor the conservative minimum interval');

activityController.setTelegramActive(false);
assert.equal(timers.size, 0, 'Telegram deactivated must cancel periodic task wakeups');
assert.equal(resourcePauses, 1, 'Telegram deactivated must pause registered resources');
activityController.setMode('low');
assert.equal(activityController.getState().profile, 'low', 'Runtime battery mode must switch to low profile');
assert.equal(activityController.getState().reason, 'runtime-override');
activityController.setTelegramActive(true);
assert.equal(resourceResumes, 2, 'Telegram activated must resume registered resources once');
assert.equal(timers.size, 1, 'Active periodic tasks must resume with one shared wake');
activeTaskA.destroy();
activeTaskB.destroy();
assert.equal(timers.size, 0);
activityController.destroy();
assert.equal(resourcePauses, 2, 'Destroy must pause live registered resources');

const intersectionObservers = installIntersectionObserver();
let viewportPauses = 0;
let viewportResumes = 0;
const viewportElement = { id: 'expensive-scene' };
const viewportController = createPerformanceController({ performanceMode: 'balanced' });
viewportController.init();
const unregisterViewport = viewportController.registerViewportResource(
  viewportElement,
  {
    pause() { viewportPauses += 1; },
    resume() { viewportResumes += 1; }
  },
  { rootMargin: '120px' }
);
assert.equal(intersectionObservers.length, 1, 'Viewport resources need a visibility observer');
const viewportObserver = intersectionObservers[0];
assert.deepEqual(viewportObserver.targets, [viewportElement]);
assert.equal(viewportObserver.options.rootMargin, '120px');
assert.equal(viewportPauses, 1, 'A viewport resource must stay paused until its first visible sample');
assert.equal(viewportResumes, 0);

viewportObserver.deliver([{ target: viewportElement, isIntersecting: true, intersectionRatio: 1 }]);
assert.equal(viewportResumes, 1, 'A visible viewport resource must resume once');
viewportObserver.deliver([{ target: viewportElement, isIntersecting: true, intersectionRatio: 1 }]);
assert.equal(viewportResumes, 1, 'Repeated visible samples must not duplicate resume work');
viewportObserver.deliver([{ target: viewportElement, isIntersecting: false, intersectionRatio: 0 }]);
assert.equal(viewportPauses, 2, 'An offscreen viewport resource must pause immediately');

viewportObserver.deliver([{ target: viewportElement, isIntersecting: true, intersectionRatio: 1 }]);
viewportController.setTelegramActive(false);
assert.equal(viewportPauses, 3, 'Telegram deactivation must pause a visible viewport resource');
viewportObserver.deliver([{ target: viewportElement, isIntersecting: false, intersectionRatio: 0 }]);
viewportObserver.deliver([{ target: viewportElement, isIntersecting: true, intersectionRatio: 1 }]);
assert.equal(viewportResumes, 2, 'Visibility changes while inactive must not wake the resource');
viewportController.setTelegramActive(true);
assert.equal(viewportResumes, 3, 'Activation may resume only the currently visible resource');
unregisterViewport();
assert.equal(viewportPauses, 4, 'Unregister must leave an active viewport resource paused');
assert.equal(viewportObserver.disconnectCalls, 1, 'Unregister must disconnect IntersectionObserver');
const autoCleanupElement = { id: 'auto-cleanup-scene' };
viewportController.registerViewportResource(autoCleanupElement, {
  pause() { viewportPauses += 1; },
  resume() { viewportResumes += 1; }
});
const autoCleanupObserver = intersectionObservers[1];
autoCleanupObserver.deliver([{ target: autoCleanupElement, isIntersecting: true, intersectionRatio: 1 }]);
viewportController.destroy();
assert.equal(autoCleanupObserver.disconnectCalls, 1, 'Controller destroy must disconnect viewport observers');
assert.equal(viewportPauses, 6, 'Controller destroy must leave its viewport resource paused');

delete fakeWindow.IntersectionObserver;
let fallbackPauses = 0;
let fallbackResumes = 0;
const viewportFallbackController = createPerformanceController({ performanceMode: 'balanced' });
viewportFallbackController.init();
const unregisterViewportFallback = viewportFallbackController.registerViewportResource(
  viewportElement,
  {
    pause() { fallbackPauses += 1; },
    resume() { fallbackResumes += 1; }
  }
);
assert.equal(fallbackResumes, 1, 'Old WebViews without IntersectionObserver must fail open');
unregisterViewportFallback();
assert.equal(fallbackPauses, 1, 'Fallback viewport resources still need deterministic cleanup');
viewportFallbackController.destroy();

let throwingObserverCallback = null;
fakeWindow.IntersectionObserver = function ThrowingDisconnectObserver(callback) {
  throwingObserverCallback = callback;
};
fakeWindow.IntersectionObserver.prototype.observe = function () {};
fakeWindow.IntersectionObserver.prototype.disconnect = function () {
  throw new Error('Synthetic disconnect failure');
};
let throwingObserverPauses = 0;
let throwingObserverResumes = 0;
const throwingObserverController = createPerformanceController({ performanceMode: 'balanced' });
throwingObserverController.init();
const unregisterThrowingObserver = throwingObserverController.registerViewportResource(viewportElement, {
  pause() { throwingObserverPauses += 1; },
  resume() { throwingObserverResumes += 1; }
});
throwingObserverCallback([{ target: viewportElement, isIntersecting: true, intersectionRatio: 1 }]);
assert.equal(throwingObserverResumes, 1);
const errorsBeforeThrowingCleanup = reportedErrors.length;
assert.doesNotThrow(unregisterThrowingObserver, 'Observer cleanup errors must not leak the resource');
assert.equal(throwingObserverPauses, 2, 'Cleanup must pause the resource even when observer.disconnect() throws');
assert.equal(reportedErrors.length, errorsBeforeThrowingCleanup + 1, 'Disconnect failure must remain observable');
throwingObserverController.destroy();

let audioResumes = 0;
let audioSuspends = 0;
const fakeAudioContext = {
  state: 'running',
  resume() {
    audioResumes += 1;
    this.state = 'running';
    return Promise.resolve();
  },
  suspend() {
    audioSuspends += 1;
    this.state = 'suspended';
    return Promise.resolve();
  }
};
const audioController = createPerformanceController({ performanceMode: 'balanced' });
audioController.init();
assert.throws(
  () => audioController.registerAudioContext({}),
  /AudioContext-like/,
  'Audio helper must reject objects without resume/suspend'
);
const audioResource = audioController.registerAudioContext(fakeAudioContext);
await audioResource.whenSettled();
assert.equal(audioResumes, 0, 'Registering muted audio must never resume its AudioContext');
assert.equal(audioSuspends, 1, 'Registering muted running audio must suspend it');
assert.equal(audioResource.getState().enabled, false);

await audioResource.setEnabled(true);
assert.equal(audioResumes, 1, 'Enabling audio while active must resume once');
assert.equal(audioResource.getState().active, true);
audioController.setTelegramActive(false);
await audioResource.whenSettled();
assert.equal(audioSuspends, 2, 'Telegram deactivated must suspend enabled audio');
assert.equal(audioResource.getState().active, false);
audioController.setTelegramActive(true);
await audioResource.whenSettled();
assert.equal(audioResumes, 2, 'Telegram activated must resume enabled audio once');

audioController.setTelegramActive(false);
audioController.setTelegramActive(true);
await audioResource.whenSettled();
assert.equal(audioSuspends, 3, 'A same-tick lifecycle pause must still suspend enabled audio');
assert.equal(audioResumes, 3, 'Audio may resume after that pause only because it remains enabled');

await audioResource.setEnabled(false);
assert.equal(audioSuspends, 4, 'Muting active audio must suspend it');
audioController.setTelegramActive(false);
audioController.setTelegramActive(true);
await audioResource.whenSettled();
assert.equal(audioResumes, 3, 'Lifecycle restore must not resume muted audio');
await audioResource.destroy();
assert.throws(() => audioResource.setEnabled(true), /destroyed/);
audioController.destroy();

let pendingResume = null;
let racingResumes = 0;
let racingSuspends = 0;
const racingAudioContext = {
  state: 'suspended',
  resume() {
    var context = this;
    racingResumes += 1;
    return new Promise(resolve => {
      pendingResume = function () {
        context.state = 'running';
        resolve();
      };
    });
  },
  suspend() {
    racingSuspends += 1;
    this.state = 'suspended';
    return Promise.resolve();
  }
};
const racingController = createPerformanceController({ performanceMode: 'balanced' });
racingController.init();
const racingAudio = racingController.registerAudioContext(racingAudioContext, { enabled: true });
await Promise.resolve();
assert.equal(racingResumes, 1, 'Enabled active audio must begin its resume transition');
racingController.setTelegramActive(false);
pendingResume();
await racingAudio.whenSettled();
assert.equal(racingSuspends, 1, 'A deactivation racing a pending resume must finish suspended');
assert.equal(racingAudioContext.state, 'suspended');
await racingAudio.destroy();
racingController.destroy();

motionPreference.matches = true;
const reducedOverrideController = createPerformanceController({ performanceMode: 'high' });
reducedOverrideController.init();
assert.equal(
  reducedOverrideController.getState().profile,
  'low',
  'Reduced motion must win over a forced high-performance config'
);
reducedOverrideController.destroy();
motionPreference.matches = false;

navigator.userAgent = 'Telegram-Android/12.0 (Example Phone; Android 16; SDK 36; AVERAGE)';
const averageController = createPerformanceController({ performanceMode: 'auto' });
assert.equal(averageController.init().profile, 'balanced', 'Telegram AVERAGE must select balanced profile');
averageController.destroy();
navigator.userAgent = 'Telegram-Android/12.0 (Example Phone; Android 16; SDK 36; HIGH)';
const highController = createPerformanceController({ performanceMode: 'auto' });
assert.equal(highController.init().profile, 'high', 'Telegram HIGH must select high profile');
highController.destroy();
navigator.userAgent = 'Mozilla/5.0 Mobile';
navigator.deviceMemory = 1;
navigator.hardwareConcurrency = 2;
const capabilityController = createPerformanceController({ performanceMode: 'not-a-profile' });
const capabilityState = capabilityController.init();
assert.equal(capabilityState.profile, 'low', 'Invalid config must fall back to capability detection');
assert.equal(capabilityState.reason, 'device-capability');
capabilityController.destroy();
navigator.deviceMemory = 8;
navigator.hardwareConcurrency = 8;

const adaptiveObservers = installPerformanceObserver(['long-animation-frame', 'longtask']);
const adaptiveController = createPerformanceController({
  performanceMode: 'auto',
  adaptiveJankGuard: true,
  adaptiveJankCount: 3,
  adaptiveJankWindowMs: 1000
});
const adaptiveInitialState = adaptiveController.init();
const adaptiveObserver = adaptiveObservers[0];
assert.equal(adaptiveInitialState.profile, 'high', 'Auto mode must start from device capability before jank evidence');
assert.equal(adaptiveInitialState.adaptiveDowngraded, false);
assert.equal(adaptiveInitialState.adaptiveObserverType, 'long-animation-frame');
assert.equal(adaptiveObserver.observedType, 'long-animation-frame', 'Long animation frames must be preferred');
assert.equal(rootAttributes.get('data-performance-adaptive'), 'false');
assert.equal(rootAttributes.get('data-performance-adaptive-reason'), 'none');
assert.equal(rootAttributes.get('data-performance-adaptive-observer'), 'long-animation-frame');

adaptiveObserver.deliver([{ entryType: 'long-animation-frame', duration: 50, startTime: 100 }]);
assert.equal(adaptiveController.getState().profile, 'high', 'Exactly 50 ms must not count as a long frame');
adaptiveController.setTelegramActive(false);
adaptiveObserver.deliver([{ entryType: 'long-animation-frame', duration: 200, startTime: 200 }]);
assert.equal(adaptiveController.getState().adaptiveDowngraded, false, 'Inactive observations must be ignored');
assert.equal(adaptiveObserver.observing, false, 'The optional observer must pause while inactive');
adaptiveController.setTelegramActive(true);
assert.equal(adaptiveObserver.observing, true, 'The observer must restart with the active lifecycle');

adaptiveObserver.deliver([{ entryType: 'long-animation-frame', duration: 51, startTime: 100 }]);
adaptiveObserver.deliver([{ entryType: 'long-animation-frame', duration: 80, startTime: 1200 }]);
adaptiveObserver.deliver([{ entryType: 'long-animation-frame', duration: 90, startTime: 1300 }]);
assert.equal(adaptiveController.getState().profile, 'high', 'Expired jank samples must not satisfy the count window');
adaptiveObserver.deliver([{ entryType: 'long-animation-frame', duration: 60, startTime: 1400 }]);
const adaptiveLowState = adaptiveController.getState();
assert.equal(adaptiveLowState.profile, 'low', 'Three >50 ms frames inside the window must latch low mode');
assert.equal(adaptiveLowState.reason, 'adaptive-jank');
assert.equal(adaptiveLowState.adaptiveDowngraded, true);
assert.equal(adaptiveLowState.adaptiveReason, 'long-animation-frame');
assert.equal(rootAttributes.get('data-performance-adaptive'), 'true');
assert.equal(rootAttributes.get('data-performance-adaptive-reason'), 'long-animation-frame');
adaptiveController.setMode('high');
assert.equal(adaptiveController.getState().profile, 'low', 'An adaptive downgrade must stay latched for controller lifetime');
adaptiveController.destroy();

const fallbackObservers = installPerformanceObserver(
  ['long-animation-frame', 'longtask'],
  ['long-animation-frame']
);
const fallbackAdaptiveController = createPerformanceController({
  performanceMode: 'balanced',
  adaptiveJankCount: 1,
  adaptiveJankWindowMs: 1000
});
fallbackAdaptiveController.init();
const fallbackAdaptiveObserver = fallbackObservers[0];
assert.equal(
  fallbackAdaptiveController.getState().adaptiveObserverType,
  'longtask',
  'A rejected long-animation-frame observer must fall back to longtask'
);
fallbackAdaptiveObserver.deliver([{ entryType: 'longtask', duration: 50, startTime: 2000 }]);
assert.equal(fallbackAdaptiveController.getState().profile, 'balanced');
fallbackAdaptiveObserver.deliver([{ entryType: 'longtask', duration: 50.1, startTime: 2100 }]);
assert.equal(fallbackAdaptiveController.getState().profile, 'low', 'Longtask fallback must use strict >50 ms semantics');
assert.equal(fallbackAdaptiveController.getState().adaptiveReason, 'longtask');
fallbackAdaptiveController.destroy();

const explicitHighObservers = installPerformanceObserver(['longtask']);
const explicitHighController = createPerformanceController({
  performanceMode: 'high',
  adaptiveJankCount: 1,
  adaptiveJankWindowMs: 1000
});
explicitHighController.init();
const explicitHighObserver = explicitHighObservers[0];
explicitHighObserver.deliver([{ entryType: 'longtask', duration: 500, startTime: 3000 }]);
assert.equal(explicitHighController.getState().profile, 'high', 'Explicit high mode must not be auto-downgraded');
assert.equal(explicitHighController.getState().adaptiveDowngraded, false);
assert.equal(explicitHighObserver.observing, false, 'Explicit high mode must not keep an unused observer active');
explicitHighController.destroy();
assert.equal(explicitHighObserver.observing, false, 'Destroy must disconnect the adaptive observer');
assert.ok(explicitHighObserver.disconnectCalls >= 1);

const disabledAdaptiveObservers = installPerformanceObserver(['long-animation-frame']);
const disabledAdaptiveController = createPerformanceController({
  performanceMode: 'balanced',
  adaptiveJankGuard: false
});
const disabledAdaptiveState = disabledAdaptiveController.init();
assert.equal(disabledAdaptiveObservers.length, 0, 'Disabled guard must not construct a PerformanceObserver');
assert.equal(disabledAdaptiveState.adaptiveObserverType, '');
disabledAdaptiveController.destroy();
delete fakeWindow.PerformanceObserver;

delete fakeWindow.requestAnimationFrame;
delete fakeWindow.cancelAnimationFrame;
const fallbackScheduler = createFrameScheduler(() => { calls += 1; });
for (let index = 0; index < 100; index += 1) fallbackScheduler.schedule();
assert.equal(timers.size, 1, 'Old WebViews must receive one timer fallback, not one per event');
fallbackScheduler.destroy();
assert.equal(timers.size, 0, 'Destroy must clear the timer fallback');

let fallbackFrames = 0;
const fallbackController = createPerformanceController({ performanceMode: 'low', lowPowerFps: 30 });
fallbackController.init();
const fallbackLoopA = fallbackController.createFrameLoop(() => { fallbackFrames += 1; });
const fallbackLoopB = fallbackController.createFrameLoop(() => { fallbackFrames += 1; });
fallbackLoopA.start();
fallbackLoopB.start();
assert.equal(timers.size, 1, 'Two old-WebView loops must share one fallback frame ticket');
const [fallbackFrameId, fallbackFrame] = timers.entries().next().value;
timers.delete(fallbackFrameId);
monotonicTime = 100;
fallbackFrame.callback();
assert.equal(fallbackFrames, 2);
fallbackLoopA.stop();
assert.equal(timers.size, 1, 'Stopping one fallback loop must keep one bounded wake for the other');
const remainingWake = timers.values().next().value;
assert.ok(remainingWake.delay > 0 && remainingWake.delay < 1000, `Fallback wake delay is invalid: ${remainingWake.delay}`);
fallbackLoopB.stop();
fallbackController.destroy();
assert.equal(timers.size, 0);

console.log('Performance contract verified: paced frames, adaptive jank guard, muted audio lifecycle and fallbacks are deterministic.');
