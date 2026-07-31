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

function detectProfile(config, reducedMotion, telegramClass, memory, cores) {
  var configured = normalizedMode(config.performanceMode);
  if (configured !== 'auto') return { profile: configured, reason: 'runtime-config' };
  if (reducedMotion) return { profile: 'low', reason: 'reduced-motion' };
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
  var listeners = [];
  var tasks = [];
  var telegramActive = true;
  var pageSuspended = false;
  var telegramClass = telegramAndroidClass(navigator.userAgent);
  var memory = Math.max(0, finiteNumber(navigator.deviceMemory, 0));
  var cores = Math.max(0, finiteNumber(navigator.hardwareConcurrency, 0));
  var state = {};
  var frameState = {};
  var observedFrameInterval = 0;
  var lastNativeFrameTime = -1;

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
    root.setAttribute('data-reduced-motion', state.reducedMotion ? 'true' : 'false');
    root.setAttribute('data-app-active', state.active ? 'true' : 'false');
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
    var detected = detectProfile(config, reducedMotion, telegramClass, memory, cores);
    var visible = documentVisible();
    var previous = JSON.stringify(state);
    state = {
      profile: detected.profile,
      reason: detected.reason,
      targetFps: fpsForProfile(detected.profile),
      telegramPerformanceClass: telegramClass,
      reducedMotion: reducedMotion,
      deviceMemory: memory,
      hardwareConcurrency: cores,
      active: visible && telegramActive,
      documentVisible: visible,
      telegramActive: telegramActive
    };
    frameState = snapshot();
    if (Object.freeze) Object.freeze(frameState);
    applyRootState();
    if (!state.active) {
      cancelFrame();
      resetTaskClocks();
    } else {
      if (wakeTimer) {
        window.clearTimeout(wakeTimer);
        wakeTimer = 0;
      }
      scheduleFrame();
    }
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
    refreshState(false);
    notify();
    return snapshot();
  }

  function destroy() {
    var index;
    if (destroyed) return;
    destroyed = true;
    cancelFrame();
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    document.removeEventListener('freeze', handlePageHide);
    document.removeEventListener('resume', handlePageShow);
    window.removeEventListener('pagehide', handlePageHide);
    window.removeEventListener('pageshow', handlePageShow);
    if (motionQuery) {
      if (isFunction(motionQuery.removeEventListener)) motionQuery.removeEventListener('change', handleMotionPreference);
      else if (isFunction(motionQuery.removeListener)) motionQuery.removeListener(handleMotionPreference);
    }
    state = {
      profile: state.profile,
      reason: 'destroyed',
      targetFps: state.targetFps,
      telegramPerformanceClass: state.telegramPerformanceClass,
      reducedMotion: state.reducedMotion,
      deviceMemory: state.deviceMemory,
      hardwareConcurrency: state.hardwareConcurrency,
      active: false,
      documentVisible: state.documentVisible,
      telegramActive: false
    };
    frameState = snapshot();
    if (Object.freeze) Object.freeze(frameState);
    applyRootState();
    notify();
    for (index = 0; index < tasks.length; index += 1) {
      tasks[index].running = false;
      tasks[index].destroyed = true;
    }
    tasks = [];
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
    createFrameLoop: createFrameLoop,
    yieldToMain: yieldToMain
  };
}
