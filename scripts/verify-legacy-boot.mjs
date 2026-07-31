import assert from 'node:assert/strict';
import { parse } from 'acorn';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const root = process.cwd();
const source = readFileSync(resolve(root, 'index.html'), 'utf8');
const marker = '// This watchdog intentionally stays ES5 and independent from the game bundle.';
const markerIndex = source.indexOf(marker);
assert.ok(markerIndex >= 0, 'ES5 boot watchdog is missing');
const scriptStart = source.lastIndexOf('<script>', markerIndex);
const scriptEnd = source.indexOf('</script>', markerIndex);
assert.ok(scriptStart >= 0 && scriptEnd > markerIndex, 'Cannot isolate boot watchdog');
const watchdogSource = source.slice(scriptStart + '<script>'.length, scriptEnd);

assert.ok(
  !/\b(?:const|let|class)\b|=>|\.\.\.|\?\.|\?\?/.test(watchdogSource),
  'Boot watchdog must remain parseable as ES5'
);
parse(watchdogSource, { ecmaVersion:5, sourceType:'script', allowReserved:true });
for (const relativePath of [
  'public/telegram-web-app.js',
  'public/runtime-config.js',
  'public/product-flow.js',
  'public/result-intelligence.js',
  'public/run-checkpoint.js'
]) {
  const classicSource = readFileSync(resolve(root, relativePath), 'utf8');
  parse(classicSource, { ecmaVersion:5, sourceType:'script', allowReserved:true });
}
assert.match(source, /<script type="module">\s*\/\/ ═+\s*\/\/  SPIN FIGHTER:/, 'The game engine must be a Vite-processed module');
assert.match(source, /id="bootShell" role="status" aria-live="polite"/, 'Accessible boot surface is missing');
const bootStyles = source.slice(source.indexOf('.boot-shell {'), source.indexOf('/* ── Живой фон комнаты'));
assert.match(bootStyles, /position:fixed; top:0; right:0; bottom:0; left:0;/, 'Boot surface must avoid unsupported inset shorthand');
assert.doesNotMatch(bootStyles, /\bwidth:min\(/, 'Boot surface must avoid unsupported CSS min()');

function bootHarness() {
  const scheduled = [];
  const listeners = {};
  const stored = {};
  let reloads = 0;
  const elements = {
    bootShell:{ className:'boot-shell', style:{}, attributes:{}, setAttribute(name, value) { this.attributes[name] = value; } },
    bootMessage:{ textContent:'Загружаю арену…' },
    bootRetry:{ onclick:null }
  };
  const context = {
    Date,
    document:{ getElementById(id) { return elements[id] || null; } },
    sessionStorage:{
      setItem(key, value) { stored[String(key)] = String(value); },
      getItem(key) { return stored[String(key)] || null; },
      removeItem(key) { delete stored[String(key)]; }
    },
    location:{ reload() { reloads += 1; } },
    console:{ error() {} },
    setTimeout(callback, delay) { scheduled.push({ callback, delay, cleared:false }); return scheduled.length; },
    clearTimeout(id) { if (scheduled[id - 1]) scheduled[id - 1].cleared = true; },
    addEventListener(type, listener) { listeners[type] = listener; }
  };
  context.window = context;
  vm.runInNewContext(watchdogSource, context, { filename:'boot-watchdog.js' });
  return { context, elements, listeners, scheduled, stored, reloads:() => reloads };
}

{
  const harness = bootHarness();
  assert.equal(harness.scheduled[0].delay, 3000, 'Slow-boot feedback must appear after three seconds');
  assert.equal(harness.scheduled[1].delay, 8000, 'Boot failure timeout must stay bounded');
  harness.scheduled[0].callback();
  assert.match(harness.elements.bootMessage.textContent, /дольше обычного/i);
  harness.scheduled[1].callback();
  assert.equal(harness.elements.bootShell.className, 'boot-shell failed');
  assert.equal(harness.elements.bootShell.attributes.role, 'alert');
  assert.equal(harness.elements.bootShell.attributes['aria-live'], 'assertive');
  assert.match(harness.elements.bootMessage.textContent, /не запустилась/i);
  assert.match(harness.stored['spin-fighter:boot:last'], /^timeout\|\d+$/, 'Boot failure must survive one retry for telemetry');
  harness.elements.bootRetry.onclick();
  assert.equal(harness.reloads(), 1, 'Retry must reload the document');
}

{
  const harness = bootHarness();
  harness.context.__spinMarkReady();
  assert.equal(harness.context.__spinGameReady, true);
  assert.equal(harness.elements.bootShell.className, 'boot-shell ready');
  assert.equal(harness.elements.bootShell.attributes.role, 'status');
  assert.equal(harness.elements.bootShell.attributes['aria-hidden'], 'true');
  assert.equal(harness.scheduled[0].cleared, true, 'Successful boot must cancel the failure timeout');
  assert.equal(harness.scheduled[1].cleared, true, 'Successful boot must cancel the slow failure timeout');
  harness.scheduled[2].callback();
  assert.equal(harness.elements.bootShell.style.display, 'none');
}

const distHtml = readFileSync(resolve(root, 'dist/index.html'), 'utf8');
assert.match(distHtml, /<script nomodule[^>]+id="vite-legacy-polyfill"/, 'Production HTML lacks a legacy polyfill entry');
assert.match(distHtml, /<script nomodule[^>]+id="vite-legacy-entry"/, 'Production HTML lacks a legacy game entry');
assert.match(distHtml, /id="bootShell"/, 'Production HTML lost the independent boot surface');
assert.match(source, /if \(document\.readyState === 'loading'\) document\.addEventListener\('DOMContentLoaded', bootGame, \{ once:true \}\);\s*else bootGame\(\);/, 'Legacy entry must boot even after DOMContentLoaded');

const assetsDir = resolve(root, 'dist/assets');
const assets = readdirSync(assetsDir);
const legacyEntry = assets.find(name => /^index-legacy-.*\.js$/.test(name));
const legacyPolyfills = assets.find(name => /^polyfills-legacy-.*\.js$/.test(name));
assert.ok(legacyEntry, 'Legacy game bundle was not emitted');
assert.ok(legacyPolyfills, 'Legacy polyfill bundle was not emitted');

const legacySource = readFileSync(resolve(assetsDir, legacyEntry), 'utf8');
// `?.6` can be emitted by minification for a ternary followed by a decimal,
// so optional-chaining is guarded in source and we only inspect unambiguous
// declaration/arrow syntax here.
assert.ok(!/=>|\bconst\s+[A-Za-z_$]|\blet\s+[A-Za-z_$]/.test(legacySource), 'Legacy game bundle contains unsupported syntax');
assert.ok(statSync(resolve(assetsDir, legacyEntry)).size < 180000, 'Legacy game bundle exceeds 180 KB');
assert.ok(statSync(resolve(assetsDir, legacyPolyfills)).size < 160000, 'Legacy polyfills exceed 160 KB');

console.log(`Legacy boot verified: ${legacyEntry}, ${legacyPolyfills}, 3s feedback and accessible 8s recovery.`);
