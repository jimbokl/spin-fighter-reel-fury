import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const root = process.argv[2] || process.cwd();
const indexHtml = readFileSync(resolve(root, 'index.html'), 'utf8');
const mainSource = readFileSync(resolve(root, 'src/main.js'), 'utf8');
const marker = '// Telegram Mini App resilient boot watchdog: ES5 only.';
const markerIndex = indexHtml.indexOf(marker);

assert.ok(markerIndex >= 0, 'Resilient ES5 boot watchdog is missing');
const scriptStart = indexHtml.lastIndexOf('<script>', markerIndex);
const scriptEnd = indexHtml.indexOf('</script>', markerIndex);
assert.ok(scriptStart >= 0 && scriptEnd > markerIndex, 'Cannot isolate resilient boot watchdog');
const watchdogSource = indexHtml.slice(scriptStart + '<script>'.length, scriptEnd);

assert.doesNotMatch(
  watchdogSource,
  /\b(?:const|let|class|async|await)\b|=>|\.\.\.|\?\.|\?\?|`/,
  'Boot watchdog must remain ES5-compatible'
);
assert.ok(
  indexHtml.indexOf('id="telegramMiniAppBoot"') < indexHtml.indexOf('id="app"'),
  'Boot shell must be parsed before the application shell'
);
assert.match(mainSource, /TelegramMiniAppBootReady/, 'Application must signal successful startup');
assert.match(mainSource, /TelegramMiniAppBootFail/, 'Application must signal fatal startup failures');
assert.match(mainSource, /document\.readyState === 'loading'[\s\S]+DOMContentLoaded[\s\S]+else \{\s*startApplication\(\)/, 'Late legacy entry must start after DOMContentLoaded');

function createHarness() {
  const scheduled = [];
  const listeners = {};
  let reloads = 0;
  const elements = {
    telegramMiniAppBoot: {
      className: 'telegram-mini-app-boot',
      style: {},
      attributes: {},
      setAttribute(name, value) { this.attributes[name] = value; }
    },
    telegramMiniAppBootMessage: { textContent: 'Starting the Mini App…' },
    telegramMiniAppBootRetry: { onclick: null }
  };
  const context = {
    Date,
    document: {
      getElementById(id) { return elements[id] || null; }
    },
    location: {
      reload() { reloads += 1; }
    },
    setTimeout(callback, delay) {
      scheduled.push({ callback, delay, cleared: false });
      return scheduled.length;
    },
    clearTimeout(id) {
      if (scheduled[id - 1]) scheduled[id - 1].cleared = true;
    },
    addEventListener(type, listener) {
      listeners[type] = listener;
    }
  };
  context.window = context;
  vm.runInNewContext(watchdogSource, context, { filename: 'resilient-boot-watchdog.js' });
  return { context, elements, listeners, scheduled, reloads: () => reloads };
}

{
  const harness = createHarness();
  assert.equal(harness.scheduled[0].delay, 3000, 'Slow-start feedback must appear after three seconds');
  assert.equal(harness.scheduled[1].delay, 8000, 'Startup failure must become actionable after eight seconds');
  harness.scheduled[0].callback();
  assert.match(harness.elements.telegramMiniAppBootMessage.textContent, /longer than usual/i);
  harness.listeners.error({ message: 'legacy parse failed' });
  harness.scheduled[1].callback();
  assert.equal(harness.context.TelegramMiniAppBootError, 'script');
  assert.equal(harness.elements.telegramMiniAppBoot.className, 'telegram-mini-app-boot is-failed');
  assert.equal(harness.elements.telegramMiniAppBoot.attributes.role, 'alert');
  assert.equal(harness.elements.telegramMiniAppBoot.attributes['aria-live'], 'assertive');
  assert.match(harness.elements.telegramMiniAppBootMessage.textContent, /could not start/i);
  harness.elements.telegramMiniAppBootRetry.onclick();
  assert.equal(harness.reloads(), 1, 'Retry must reload the document');
}

{
  const harness = createHarness();
  harness.context.TelegramMiniAppBootReady();
  assert.equal(harness.context.TelegramMiniAppBootReadyState, true);
  assert.equal(harness.elements.telegramMiniAppBoot.className, 'telegram-mini-app-boot is-ready');
  assert.equal(harness.elements.telegramMiniAppBoot.attributes.role, 'status');
  assert.equal(harness.elements.telegramMiniAppBoot.attributes['aria-hidden'], 'true');
  assert.equal(harness.scheduled[0].cleared, true, 'Successful startup must clear the slow timer');
  assert.equal(harness.scheduled[1].cleared, true, 'Successful startup must clear the failure timer');
  harness.scheduled[2].callback();
  assert.equal(harness.elements.telegramMiniAppBoot.style.display, 'none');
}

console.log('Resilient boot verified: ES5 watchdog, 3s feedback, 8s recovery, and main ready/fail signals.');
