function isFunction(value) {
  return typeof value === 'function';
}

function finiteNumber(value, fallback) {
  var number = Number(value);
  return isFinite(number) ? number : fallback;
}

function clampFps(value, fallback) {
  return Math.max(1, Math.min(120, finiteNumber(value, fallback)));
}

function monotonicNow() {
  if (window.performance && isFunction(window.performance.now)) return window.performance.now();
  return Date.now();
}

function telegramAndroidClass(userAgent) {
  var match = /Telegram-Android\/[^)]*\b(LOW|AVERAGE|HIGH)\b/i.exec(String(userAgent || ''));
  return match ? match[1].toUpperCase() : '';
}

function mediaQuery() {
  if (!isFunction(window.matchMedia)) return null;
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)');
  } catch (error) {
    return null;
  }
}

function normalizedMode(value) {
  var mode = String(value || 'auto').toLowerCase();
  return /^(?:auto|low|balanced|high)$/.test(mode) ? mode : 'auto';
}

function detectProfile(config, reducedMotion, telegramClass, memory, cores, modeOverride, adaptiveDowngraded) {
  var configured = normalizedMode(modeOverride || config.performanceMode);
  if (reducedMotion) return { profile: 'low', reason: 'reduced-motion' };
  if (adaptiveDowngraded) return { profile: 'low', reason: 'adaptive-jank' };
  if (configured !== 'auto') {
    return { profile: configured, reason: modeOverride ? 'runtime-override' : 'runtime-config' };
  }
  if (telegramClass === 'LOW') return { profile: 'low', reason: 'telegram-low' };
  if (telegramClass === 'AVERAGE') return { profile: 'balanced', reason: 'telegram-average' };
  if (telegramClass === 'HIGH') return { profile: 'high', reason: 'telegram-high' };
  if ((memory > 0 && memory <= 2) || (cores > 0 && cores <= 4)) {
    return { profile: 'low', reason: 'device-capability' };
  }
  if (memory >= 8 && cores >= 8) return { profile: 'high', reason: 'device-capability' };
  return { profile: 'balanced', reason: 'safe-default' };
}

function frameApi() {
  var request = window.requestAnimationFrame;
  var cancel = window.cancelAnimationFrame;
  var nativeFrames = isFunction(request);
  if (!isFunction(request)) {
    request = function (callback) {
      return window.setTimeout(function () { callback(monotonicNow()); }, 16);
    };
  }
  if (!isFunction(cancel)) cancel = window.clearTimeout;
  return {
    native: nativeFrames,
    request: function (callback) { return request.call(window, callback); },
    cancel: function (id) { cancel.call(window, id); }
  };
}

export function createFrameScheduler(callback) {
  if (!isFunction(callback)) throw new TypeError('createFrameScheduler requires a callback');
  var destroyed = false;
  var dirty = false;
  var pageHidden = document.visibilityState === 'hidden' || document.hidden;
  var frameId = 0;
  var timerId = 0;

  function cancelTicket() {
    if (frameId && isFunction(window.cancelAnimationFrame)) window.cancelAnimationFrame(frameId);
    if (timerId) window.clearTimeout(timerId);
    frameId = 0;
    timerId = 0;
  }

  function flush(timestamp) {
    frameId = 0;
    timerId = 0;
    if (destroyed || pageHidden || !dirty) return;
    dirty = false;
    callback(timestamp || monotonicNow());
  }

  function requestTicket() {
    if (destroyed || pageHidden || frameId || timerId || !dirty) return;
    if (isFunction(window.requestAnimationFrame)) frameId = window.requestAnimationFrame(flush);
    else timerId = window.setTimeout(function () { flush(monotonicNow()); }, 32);
  }

  function schedule() {
    if (destroyed) return;
    dirty = true;
    requestTicket();
  }

  function handleVisibility() {
    pageHidden = document.visibilityState === 'hidden' || document.hidden;
    if (pageHidden) cancelTicket();
    else requestTicket();
  }

  function handlePageHide() {
    pageHidden = true;
    dirty = true;
    cancelTicket();
  }

  function handlePageShow() {
    pageHidden = document.visibilityState === 'hidden' || document.hidden;
    requestTicket();
  }

  document.addEventListener('visibilitychange', handleVisibility);
  window.addEventListener('pagehide', handlePageHide);
  window.addEventListener('pageshow', handlePageShow);

  return {
    schedule: schedule,
    destroy: function () {
      if (destroyed) return;
      destroyed = true;
      dirty = false;
      cancelTicket();
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('pageshow', handlePageShow);
    }
  };
}

export function createPerformanceController(options) {
  var config = options || window.TELEGRAM_MINI_APP_CONFIG || {};
  var motionQuery = mediaQuery();
  var frames = frameApi();
  var initialized = false;
  var destroyed = false;
  var frameRequest = 0;
  var wakeTimer = 0;
  var activeTaskTimer = 0;
  var listeners = [];
  var tasks = [];
  var activeTasks = [];
  var resources = [];
  var viewportCleanups = [];
  var telegramActive = true;
  var pageSuspended = false;
  var modeOverride = '';
  var telegramClass = telegramAndroidClass(navigator.userAgent);
  var memory = Math.max(0, finiteNumber(navigator.deviceMemory, 0));
  var cores = Math.max(0, finiteNumber(navigator.hardwareConcurrency, 0));
  var state = {};
  var frameState = {};
  var observedFrameInterval = 0;
  var lastNativeFrameTime = -1;
  var adaptiveObserver = null;
  var adaptiveObserverType = '';
  var adaptiveObserverTypes = [];
  var adaptiveObserving = false;
  var adaptiveDowngraded = false;
  var adaptiveReason = '';
  var adaptiveJankTimes = [];

  function documentVisible() {
    return !pageSuspended && document.visibilityState !== 'hidden' && !document.hidden;
  }

  function fpsForProfile(profile) {
    if (profile === 'low') return Math.min(30, clampFps(config.lowPowerFps, 30));
    if (profile === 'high') return clampFps(config.highPerformanceFps, 60);
    return clampFps(config.balancedFps, 60);
  }

  function snapshot() {
    return {
      profile: state.profile,
      reason: state.reason,
      targetFps: state.targetFps,
      telegramPerformanceClass: state.telegramPerformanceClass,
      reducedMotion: state.reducedMotion,
      deviceMemory: state.deviceMemory,
      hardwareConcurrency: state.hardwareConcurrency,
      adaptiveDowngraded: state.adaptiveDowngraded,
      adaptiveReason: state.adaptiveReason,
      adaptiveObserverType: state.adaptiveObserverType,
      active: state.active,
      documentVisible: state.documentVisible,
      telegramActive: state.telegramActive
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
        // One subscriber must not interrupt the shared scheduler.
      }
    }
  }

  function applyRootState() {
    var root = document.documentElement;
    root.setAttribute('data-performance-class', state.profile);
    root.setAttribute('data-performance-reason', state.reason);
    root.setAttribute('data-performance-adaptive', state.adaptiveDowngraded ? 'true' : 'false');
    root.setAttribute('data-performance-adaptive-reason', state.adaptiveReason || 'none');
    root.setAttribute('data-performance-adaptive-observer', state.adaptiveObserverType || 'none');
    root.setAttribute('data-reduced-motion', state.reducedMotion ? 'true' : 'false');
    root.setAttribute('data-app-active', state.active ? 'true' : 'false');
  }

  function adaptiveGuardEnabled() {
    return config.adaptiveJankGuard !== false;
  }

  function adaptiveModeEligible() {
    var configured = normalizedMode(modeOverride || config.performanceMode);
    return configured === 'auto' || configured === 'balanced';
  }

  function adaptiveJankCountLimit() {
    return Math.max(1, Math.min(20, Math.floor(finiteNumber(config.adaptiveJankCount, 3))));
  }

  function adaptiveJankWindow() {
    return Math.max(1000, Math.min(60000, finiteNumber(config.adaptiveJankWindowMs, 10000)));
  }

  function includesEntryType(types, name) {
    var index;
    if (!types || typeof types.length !== 'number') return false;
    for (index = 0; index < types.length; index += 1) {
      if (String(types[index]) === name) return true;
    }
    return false;
  }

  function tryObserveAdaptiveType(type) {
    try {
      adaptiveObserver.observe({ type: type, buffered: false });
      return true;
    } catch (typeError) {
      try {
        adaptiveObserver.observe({ entryTypes: [type] });
        return true;
      } catch (entryTypesError) {
        try { adaptiveObserver.disconnect(); } catch (disconnectError) {}
        return false;
      }
    }
  }

  function startAdaptiveObserver() {
    if (!adaptiveObserver || adaptiveObserving || adaptiveDowngraded || !state.active) return;
    var index;
    for (index = 0; index < adaptiveObserverTypes.length; index += 1) {
      if (!tryObserveAdaptiveType(adaptiveObserverTypes[index])) continue;
      adaptiveObserverType = adaptiveObserverTypes[index];
      adaptiveObserving = true;
      return;
    }
    adaptiveObserver = null;
    adaptiveObserverType = '';
    adaptiveObserverTypes = [];
  }

  function pauseAdaptiveObserver(forceDisconnect) {
    adaptiveJankTimes = [];
    if (!adaptiveObserver || (!adaptiveObserving && forceDisconnect !== true)) return;
    try {
      if (isFunction(adaptiveObserver.takeRecords)) adaptiveObserver.takeRecords();
    } catch (error) {
      // Draining records is optional.
    }
    try {
      adaptiveObserver.disconnect();
    } catch (error) {
      // Observation is an optional hint; lifecycle work must continue.
    }
    adaptiveObserving = false;
  }

  function triggerAdaptiveDowngrade(entryType) {
    if (adaptiveDowngraded || destroyed) return;
    adaptiveDowngraded = true;
    adaptiveReason = entryType || adaptiveObserverType || 'long-frame';
    pauseAdaptiveObserver();
    refreshState(true);
  }

  function handleAdaptiveEntries(list) {
    if (destroyed || adaptiveDowngraded || !state.active || !adaptiveModeEligible()) return;
    if (state.profile === 'low') return;
    var entries = list && isFunction(list.getEntries) ? list.getEntries() : [];
    var windowMs = adaptiveJankWindow();
    var countLimit = adaptiveJankCountLimit();
    var index;
    for (index = 0; index < entries.length; index += 1) {
      var entry = entries[index] || {};
      // Both supported entry types use the Long Tasks boundary. Exactly 50 ms
      // is not counted; only work strictly over 50 ms contributes to the guard.
      if (finiteNumber(entry.duration, 0) <= 50) continue;
      var time = Math.max(0, finiteNumber(entry.startTime, currentTime()));
      if (adaptiveJankTimes.length && time < adaptiveJankTimes[adaptiveJankTimes.length - 1]) {
        time = adaptiveJankTimes[adaptiveJankTimes.length - 1];
      }
      while (adaptiveJankTimes.length && time - adaptiveJankTimes[0] > windowMs) {
        adaptiveJankTimes.shift();
      }
      adaptiveJankTimes.push(time);
      if (adaptiveJankTimes.length >= countLimit) {
        triggerAdaptiveDowngrade(String(entry.entryType || adaptiveObserverType));
        return;
      }
    }
  }

  function initAdaptiveObserver() {
    if (!adaptiveGuardEnabled() || adaptiveObserver || destroyed) return;
    var Observer = window.PerformanceObserver;
    if (!isFunction(Observer)) return;
    var supported;
    try {
      supported = Observer.supportedEntryTypes;
    } catch (error) {
      return;
    }
    if (includesEntryType(supported, 'long-animation-frame')) {
      adaptiveObserverTypes.push('long-animation-frame');
    }
    if (includesEntryType(supported, 'longtask')) adaptiveObserverTypes.push('longtask');
    if (!adaptiveObserverTypes.length) return;
    try {
      adaptiveObserver = new Observer(handleAdaptiveEntries);
      adaptiveObserverType = adaptiveObserverTypes[0];
    } catch (error) {
      adaptiveObserver = null;
      adaptiveObserverType = '';
      adaptiveObserverTypes = [];
    }
  }

  function effectiveFps(task) {
    var requested = task.fps ? clampFps(task.fps, state.targetFps) : state.targetFps;
    return Math.min(requested, state.targetFps);
  }

  function hasRunningTasks() {
    var index;
    for (index = 0; index < tasks.length; index += 1) {
      if (tasks[index].running) return true;
    }
    return false;
  }

  function currentTime() {
    return monotonicNow();
  }

  function minimumActiveTaskInterval() {
    return Math.max(250, finiteNumber(config.minimumActiveTaskIntervalMs, 1000));
  }

  function nextTaskTiming(now) {
    var timing = { delay: Infinity, interval: Infinity };
    var index;
    for (index = 0; index < tasks.length; index += 1) {
      var task = tasks[index];
      if (!task.running) continue;
      var interval = 1000 / effectiveFps(task);
      if (task.lastTime < 0) return { delay: 0, interval: interval };
      var delay = Math.max(0, interval - (now - task.lastTime));
      if (delay < timing.delay) timing = { delay: delay, interval: interval };
    }
    return timing;
  }

  function requestFrame() {
    if (frameRequest || !state.active || !hasRunningTasks() || destroyed) return;
    frameRequest = frames.request(function (now) { runFrame(now, frames.native); });
  }

  function scheduleFrame(now) {
    if (frameRequest || wakeTimer || !state.active || !hasRunningTasks() || destroyed) return;
    var timing = nextTaskTiming(isFinite(now) ? now : currentTime());
    if (!isFinite(timing.delay)) return;
    if (timing.delay <= 4) {
      requestFrame();
      return;
    }
    if (frames.native && !observedFrameInterval) {
      requestFrame();
      return;
    }
    if (frames.native && timing.interval <= observedFrameInterval * 1.25) {
      requestFrame();
      return;
    }
    wakeTimer = window.setTimeout(function () {
      wakeTimer = 0;
      runFrame(monotonicNow(), false);
    }, Math.max(0, timing.delay));
  }

  function cancelFrame() {
    if (frameRequest) frames.cancel(frameRequest);
    if (wakeTimer) window.clearTimeout(wakeTimer);
    frameRequest = 0;
    wakeTimer = 0;
  }

  function resetTaskClocks() {
    var index;
    for (index = 0; index < tasks.length; index += 1) tasks[index].lastTime = -1;
    observedFrameInterval = 0;
    lastNativeFrameTime = -1;
  }

  function reportFrameError(error) {
    if (window.console && isFunction(window.console.error)) {
      window.console.error('Telegram Mini App frame callback failed', error);
    }
  }

  function reportActiveTaskError(error) {
    if (window.console && isFunction(window.console.error)) {
      window.console.error('Telegram Mini App active task failed', error);
    }
  }

  function cancelActiveTaskTimer() {
    if (activeTaskTimer) window.clearTimeout(activeTaskTimer);
    activeTaskTimer = 0;
  }

  function resetActiveTaskClocks() {
    var index;
    for (index = 0; index < activeTasks.length; index += 1) {
      if (!activeTasks[index].busy) activeTasks[index].nextTime = -1;
    }
  }

  function hasRunningActiveTasks() {
    var index;
    for (index = 0; index < activeTasks.length; index += 1) {
      if (activeTasks[index].running && !activeTasks[index].busy) return true;
    }
    return false;
  }

  function scheduleActiveTasks(now) {
    if (activeTaskTimer || !state.active || !hasRunningActiveTasks() || destroyed) return;
    var current = isFinite(now) ? now : currentTime();
    var nextTime = Infinity;
    var index;
    for (index = 0; index < activeTasks.length; index += 1) {
      var task = activeTasks[index];
      if (!task.running || task.busy) continue;
      if (task.nextTime < 0) task.nextTime = current + (task.runImmediately ? 0 : task.interval);
      nextTime = Math.min(nextTime, task.nextTime);
    }
    if (!isFinite(nextTime)) return;
    activeTaskTimer = window.setTimeout(function () {
      activeTaskTimer = 0;
      runActiveTasks();
    }, Math.max(0, nextTime - current));
  }

  function settleActiveTask(task) {
    if (task.destroyed) return;
    task.busy = false;
    task.nextTime = currentTime() + task.interval;
    scheduleActiveTasks();
  }

  function watchActiveTask(task, result) {
    result.then(
      function () { settleActiveTask(task); },
      function (error) { reportActiveTaskError(error); settleActiveTask(task); }
    );
  }

  function runActiveTasks() {
    if (!state.active || destroyed) return;
    var now = currentTime();
    var queue = activeTasks.slice();
    var index;
    for (index = 0; index < queue.length; index += 1) {
      var task = queue[index];
      if (!task.running || task.busy || task.destroyed || activeTasks.indexOf(task) < 0) continue;
      if (task.nextTime > now + 1) continue;
      task.nextTime = now + task.interval;
      try {
        var result = task.callback(frameState);
        if (result && isFunction(result.then)) {
          task.busy = true;
          watchActiveTask(task, result);
        }
      } catch (error) {
        reportActiveTaskError(error);
      }
    }
    scheduleActiveTasks(now);
  }

  function syncResource(resource, active) {
    if (resource.destroyed || resource.active === active) return;
    resource.active = active;
    try {
      var result = null;
      if (active && resource.resume) result = resource.resume(frameState);
      if (!active && resource.pause) result = resource.pause(frameState);
      if (result && isFunction(result.then)) result.then(null, reportActiveTaskError);
    } catch (error) {
      reportActiveTaskError(error);
    }
  }

  function syncResources(active) {
    var queue = resources.slice();
    var index;
    for (index = 0; index < queue.length; index += 1) syncResource(queue[index], active);
  }

  function runFrame(now, fromNativeFrame) {
    var queue;
    var index;
    frameRequest = 0;
    if (!state.active || destroyed) return;
    if (fromNativeFrame) {
      if (lastNativeFrameTime >= 0) {
        var sample = now - lastNativeFrameTime;
        if (sample >= 4 && sample <= 50) {
          observedFrameInterval = observedFrameInterval
            ? observedFrameInterval * 0.75 + sample * 0.25
            : sample;
        }
      }
      lastNativeFrameTime = now;
    }
    queue = tasks.slice();
    for (index = 0; index < queue.length; index += 1) {
      var task = queue[index];
      if (!task.running || tasks.indexOf(task) < 0) continue;
      var interval = 1000 / effectiveFps(task);
      var elapsed = task.lastTime >= 0 ? now - task.lastTime : interval;
      if (task.lastTime >= 0 && elapsed < interval - 0.5) continue;
      task.lastTime = now;
      try {
        task.callback(now, Math.min(elapsed, Math.max(250, interval)), frameState);
      } catch (error) {
        reportFrameError(error);
      }
    }
    scheduleFrame(now);
  }

  function refreshState(shouldNotify) {
    var reducedMotion = !!(motionQuery && motionQuery.matches);
    var detected = detectProfile(
      config,
      reducedMotion,
      telegramClass,
      memory,
      cores,
      modeOverride,
      adaptiveDowngraded
    );
    var visible = documentVisible();
    var previous = JSON.stringify(state);
    var wasActive = state.active;
    state = {
      profile: detected.profile,
      reason: detected.reason,
      targetFps: fpsForProfile(detected.profile),
      telegramPerformanceClass: telegramClass,
      reducedMotion: reducedMotion,
      deviceMemory: memory,
      hardwareConcurrency: cores,
      adaptiveDowngraded: adaptiveDowngraded,
      adaptiveReason: adaptiveReason,
      adaptiveObserverType: adaptiveObserverType,
      active: visible && telegramActive,
      documentVisible: visible,
      telegramActive: telegramActive
    };
    if (initialized) {
      if (state.active && adaptiveModeEligible() && state.profile !== 'low') startAdaptiveObserver();
      else pauseAdaptiveObserver();
      state.adaptiveObserverType = adaptiveObserverType;
    }
    frameState = snapshot();
    if (Object.freeze) Object.freeze(frameState);
    applyRootState();
    if (!state.active) {
      cancelFrame();
      resetTaskClocks();
      cancelActiveTaskTimer();
      resetActiveTaskClocks();
    } else {
      if (wakeTimer) {
        window.clearTimeout(wakeTimer);
        wakeTimer = 0;
      }
      scheduleFrame();
      scheduleActiveTasks();
    }
    if (wasActive !== state.active) syncResources(state.active);
    if (shouldNotify !== false && JSON.stringify(state) !== previous) notify();
  }

  function handleVisibilityChange() {
    refreshState(true);
  }

  function handleMotionPreference() {
    refreshState(true);
  }

  function handlePageHide() {
    pageSuspended = true;
    refreshState(true);
  }

  function handlePageShow() {
    pageSuspended = false;
    refreshState(true);
  }

  function init() {
    if (destroyed) throw new Error('Performance controller destroy() is terminal; create a new controller');
    if (initialized) return snapshot();
    initialized = true;
    destroyed = false;
    document.addEventListener('visibilitychange', handleVisibilityChange);
    document.addEventListener('freeze', handlePageHide);
    document.addEventListener('resume', handlePageShow);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('pageshow', handlePageShow);
    if (motionQuery) {
      if (isFunction(motionQuery.addEventListener)) motionQuery.addEventListener('change', handleMotionPreference);
      else if (isFunction(motionQuery.addListener)) motionQuery.addListener(handleMotionPreference);
    }
    initAdaptiveObserver();
    refreshState(false);
    notify();
    return snapshot();
  }

  function destroy() {
    var index;
    if (destroyed) return;
    destroyed = true;
    cancelFrame();
    cancelActiveTaskTimer();
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    document.removeEventListener('freeze', handlePageHide);
    document.removeEventListener('resume', handlePageShow);
    window.removeEventListener('pagehide', handlePageHide);
    window.removeEventListener('pageshow', handlePageShow);
    if (motionQuery) {
      if (isFunction(motionQuery.removeEventListener)) motionQuery.removeEventListener('change', handleMotionPreference);
      else if (isFunction(motionQuery.removeListener)) motionQuery.removeListener(handleMotionPreference);
    }
    pauseAdaptiveObserver(true);
    adaptiveObserver = null;
    adaptiveObserverTypes = [];
    state = {
      profile: state.profile,
      reason: 'destroyed',
      targetFps: state.targetFps,
      telegramPerformanceClass: state.telegramPerformanceClass,
      reducedMotion: state.reducedMotion,
      deviceMemory: state.deviceMemory,
      hardwareConcurrency: state.hardwareConcurrency,
      adaptiveDowngraded: adaptiveDowngraded,
      adaptiveReason: adaptiveReason,
      adaptiveObserverType: adaptiveObserverType,
      active: false,
      documentVisible: state.documentVisible,
      telegramActive: false
    };
    frameState = snapshot();
    if (Object.freeze) Object.freeze(frameState);
    applyRootState();
    notify();
    syncResources(false);
    var viewportQueue = viewportCleanups.slice();
    viewportCleanups = [];
    for (index = 0; index < viewportQueue.length; index += 1) viewportQueue[index]();
    for (index = 0; index < tasks.length; index += 1) {
      tasks[index].running = false;
      tasks[index].destroyed = true;
    }
    tasks = [];
    for (index = 0; index < activeTasks.length; index += 1) {
      activeTasks[index].running = false;
      activeTasks[index].destroyed = true;
    }
    for (index = 0; index < resources.length; index += 1) resources[index].destroyed = true;
    activeTasks = [];
    resources = [];
    listeners = [];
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

  function setTelegramActive(active) {
    if (destroyed) return snapshot();
    var next = active !== false;
    if (next === telegramActive) return snapshot();
    telegramActive = next;
    refreshState(true);
    return snapshot();
  }

  function setMode(mode) {
    if (destroyed) return snapshot();
    modeOverride = normalizedMode(mode);
    refreshState(true);
    return snapshot();
  }

  function createFrameLoop(callback, taskOptions) {
    if (destroyed) throw new Error('Performance controller is destroyed');
    if (!isFunction(callback)) throw new TypeError('createFrameLoop requires a callback');
    var settings = taskOptions || {};
    var task = {
      callback: callback,
      fps: settings.fps ? clampFps(settings.fps, state.targetFps) : 0,
      lastTime: -1,
      running: false,
      destroyed: false
    };
    tasks.push(task);
    return {
      start: function () {
        if (destroyed || task.destroyed) throw new Error('Frame loop is destroyed');
        task.running = true;
        task.lastTime = -1;
        if (wakeTimer) {
          window.clearTimeout(wakeTimer);
          wakeTimer = 0;
        }
        scheduleFrame();
        return this;
      },
      stop: function () {
        if (task.destroyed) return this;
        task.running = false;
        task.lastTime = -1;
        cancelFrame();
        scheduleFrame();
        return this;
      },
      setFps: function (fps) {
        if (destroyed || task.destroyed) throw new Error('Frame loop is destroyed');
        task.fps = clampFps(fps, state.targetFps);
        task.lastTime = -1;
        if (wakeTimer) {
          window.clearTimeout(wakeTimer);
          wakeTimer = 0;
        }
        scheduleFrame();
        return this;
      },
      isRunning: function () { return !task.destroyed && task.running; },
      destroy: function () {
        if (task.destroyed) return;
        var index = tasks.indexOf(task);
        task.running = false;
        task.destroyed = true;
        if (index >= 0) tasks.splice(index, 1);
        cancelFrame();
        scheduleFrame();
      }
    };
  }

  function createActiveTask(callback, taskOptions) {
    if (destroyed) throw new Error('Performance controller is destroyed');
    if (!isFunction(callback)) throw new TypeError('createActiveTask requires a callback');
    var settings = taskOptions || {};
    var task = {
      callback: callback,
      interval: Math.max(minimumActiveTaskInterval(), finiteNumber(settings.interval, 30000)),
      runImmediately: settings.runImmediately === true,
      nextTime: -1,
      running: false,
      busy: false,
      destroyed: false
    };
    activeTasks.push(task);
    return {
      start: function () {
        if (destroyed || task.destroyed) throw new Error('Active task is destroyed');
        task.running = true;
        task.nextTime = -1;
        cancelActiveTaskTimer();
        scheduleActiveTasks();
        return this;
      },
      stop: function () {
        if (task.destroyed) return this;
        task.running = false;
        task.nextTime = -1;
        cancelActiveTaskTimer();
        scheduleActiveTasks();
        return this;
      },
      setInterval: function (interval) {
        if (destroyed || task.destroyed) throw new Error('Active task is destroyed');
        task.interval = Math.max(minimumActiveTaskInterval(), finiteNumber(interval, task.interval));
        task.nextTime = -1;
        cancelActiveTaskTimer();
        scheduleActiveTasks();
        return this;
      },
      isRunning: function () { return !task.destroyed && task.running; },
      destroy: function () {
        if (task.destroyed) return;
        var index = activeTasks.indexOf(task);
        task.running = false;
        task.destroyed = true;
        if (index >= 0) activeTasks.splice(index, 1);
        cancelActiveTaskTimer();
        scheduleActiveTasks();
      }
    };
  }

  function registerActivityResource(resource) {
    if (destroyed) throw new Error('Performance controller is destroyed');
    var target = resource || {};
    if (!isFunction(target.pause) && !isFunction(target.resume)) {
      throw new TypeError('registerActivityResource requires pause and/or resume');
    }
    var entry = {
      pause: isFunction(target.pause) ? target.pause : null,
      resume: isFunction(target.resume) ? target.resume : null,
      active: !state.active,
      destroyed: false
    };
    resources.push(entry);
    syncResource(entry, !!state.active);
    return function () {
      if (entry.destroyed) return;
      if (entry.active) syncResource(entry, false);
      entry.destroyed = true;
      var index = resources.indexOf(entry);
      if (index >= 0) resources.splice(index, 1);
    };
  }

  function registerViewportResource(element, resource, viewportOptions) {
    if (destroyed) throw new Error('Performance controller is destroyed');
    if (!element) throw new TypeError('registerViewportResource requires an element');
    var target = resource || {};
    if (!isFunction(target.pause) && !isFunction(target.resume)) {
      throw new TypeError('registerViewportResource requires pause and/or resume');
    }
    var Observer = window.IntersectionObserver;
    var observer = null;
    var disposed = false;
    var targetActive = null;
    // If IntersectionObserver exists, wait for its first sample before waking
    // video, canvas or another expensive offscreen resource.
    var visible = !isFunction(Observer);

    function syncTarget(active) {
      var next = active === true;
      if (disposed || targetActive === next) return;
      targetActive = next;
      try {
        var result = null;
        if (next && target.resume) result = target.resume(frameState);
        if (!next && target.pause) result = target.pause(frameState);
        if (result && isFunction(result.then)) result.then(null, reportActiveTaskError);
      } catch (error) {
        reportActiveTaskError(error);
      }
    }

    var unregisterActivity = registerActivityResource({
      pause: function () { syncTarget(false); },
      resume: function () { syncTarget(visible); }
    });

    function handleIntersection(entries) {
      if (disposed) return;
      var nextVisible = false;
      var index;
      for (index = 0; index < entries.length; index += 1) {
        var entry = entries[index] || {};
        if (entry.target && entry.target !== element) continue;
        if (entry.isIntersecting === true || finiteNumber(entry.intersectionRatio, 0) > 0) {
          nextVisible = true;
          break;
        }
      }
      if (nextVisible === visible) return;
      visible = nextVisible;
      if (state.active) syncTarget(visible);
    }

    function disconnectObserver() {
      var currentObserver = observer;
      observer = null;
      if (!currentObserver || !isFunction(currentObserver.disconnect)) return;
      try {
        currentObserver.disconnect();
      } catch (error) {
        reportActiveTaskError(error);
      }
    }

    if (isFunction(Observer)) {
      try {
        observer = new Observer(handleIntersection, viewportOptions || {});
        observer.observe(element);
      } catch (error) {
        disconnectObserver();
        visible = true;
        if (state.active) syncTarget(true);
      }
    }

    function cleanup() {
      if (disposed) return;
      disconnectObserver();
      syncTarget(false);
      unregisterActivity();
      disposed = true;
      var index = viewportCleanups.indexOf(cleanup);
      if (index >= 0) viewportCleanups.splice(index, 1);
    }

    viewportCleanups.push(cleanup);
    return cleanup;
  }

  function registerAudioContext(audioContext, audioOptions) {
    if (destroyed) throw new Error('Performance controller is destroyed');
    if (!audioContext || !isFunction(audioContext.suspend) || !isFunction(audioContext.resume)) {
      throw new TypeError('registerAudioContext requires an AudioContext-like object');
    }
    var settings = audioOptions || {};
    // Audio is opt-in: constructing/registering a context must not unmute it.
    var enabled = settings.enabled === true;
    var disposed = false;
    var operationTail = Promise.resolve();

    function shouldRun() {
      return !disposed && !destroyed && enabled && !!state.active;
    }

    function applyAudioState(forceSuspend) {
      var contextState = String(audioContext.state || '');
      if (contextState === 'closed') return undefined;
      if (!forceSuspend && shouldRun()) {
        if (contextState === 'running') return undefined;
        return audioContext.resume();
      }
      if (contextState === 'suspended') return undefined;
      return audioContext.suspend();
    }

    function synchronize(forceSuspend) {
      // Serialize transitions. A lifecycle pause remains an explicit suspend
      // even if activation follows in the same tick. Resume transitions still
      // inspect the latest enabled/active state, so muted audio never resumes.
      var apply = function () { return applyAudioState(forceSuspend === true); };
      var operation = operationTail.then(apply, apply);
      operationTail = operation.then(function () {}, function () {});
      return operation;
    }

    var unregister = registerActivityResource({
      pause: function () { return synchronize(true); },
      resume: function () { return synchronize(false); }
    });

    return {
      setEnabled: function (nextEnabled) {
        if (disposed) throw new Error('Audio context resource is destroyed');
        enabled = nextEnabled === true;
        return synchronize(false);
      },
      isEnabled: function () { return !disposed && enabled; },
      getState: function () {
        return {
          enabled: !disposed && enabled,
          active: shouldRun(),
          contextState: String(audioContext.state || '')
        };
      },
      whenSettled: function () { return operationTail; },
      destroy: function () {
        if (disposed) return operationTail;
        disposed = true;
        unregister();
        return operationTail;
      }
    };
  }

  function yieldToMain() {
    var scheduler = window.scheduler;
    if (scheduler && isFunction(scheduler.yield)) {
      try {
        return scheduler.yield();
      } catch (error) {
        // Older WebViews fall back to a zero-delay task.
      }
    }
    return new Promise(function (resolve) { window.setTimeout(resolve, 0); });
  }

  refreshState(false);

  return {
    init: init,
    destroy: destroy,
    subscribe: subscribe,
    getState: snapshot,
    setTelegramActive: setTelegramActive,
    setMode: setMode,
    createFrameLoop: createFrameLoop,
    createActiveTask: createActiveTask,
    registerActivityResource: registerActivityResource,
    registerViewportResource: registerViewportResource,
    registerAudioContext: registerAudioContext,
    yieldToMain: yieldToMain
  };
}
