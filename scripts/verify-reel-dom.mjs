import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import { loadProductionEngine } from './balance-engine.mjs';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(SCRIPT_DIR, '..');
const engine = loadProductionEngine(ROOT);
const boundary = engine.engineSource.lastIndexOf('})();');

assert.ok(boundary > 0, 'Could not find the production engine IIFE boundary');

const testExport = `
window.__SPIN_REEL_DOM_INTERNALS__ = {
  ReelView:ReelView,
  SYMBOLS:SYMBOLS,
  strip:CHARACTERS.reeves.reels[0]
};
`;

vm.runInContext(
  engine.engineSource.slice(0, boundary) + testExport + engine.engineSource.slice(boundary),
  engine.context,
  { filename:'index.html#reel-dom-verifier' }
);

const internals = engine.sandbox.__SPIN_REEL_DOM_INTERNALS__;
assert.ok(internals && internals.ReelView, 'Production ReelView test export is unavailable');

const writes = {
  className:0,
  src:0,
  title:0,
  role:0,
  ariaLabel:0,
  transform:0,
  filter:0
};

function resetWrites() {
  for (const key of Object.keys(writes)) writes[key] = 0;
}

function snapshotWrites() {
  return {
    className:writes.className,
    src:writes.src,
    title:writes.title,
    role:writes.role,
    ariaLabel:writes.ariaLabel,
    transform:writes.transform,
    filter:writes.filter
  };
}

function assertWrites(expected, message) {
  assert.deepEqual(snapshotWrites(), expected, message);
}

function trackedStyle() {
  let transform = '';
  let filter = '';
  const style = {};
  Object.defineProperty(style, 'transform', {
    enumerable:true,
    get() { return transform; },
    set(value) { writes.transform++; transform = String(value); }
  });
  Object.defineProperty(style, 'filter', {
    enumerable:true,
    get() { return filter; },
    set(value) { writes.filter++; filter = String(value); }
  });
  return style;
}

function trackedElement(tagName) {
  const attributes = new Map();
  const children = [];
  let className = '';
  let title = '';
  let src = '';
  let innerHTML = '';

  const element = {
    tagName:String(tagName || '').toUpperCase(),
    children,
    style:trackedStyle(),
    alt:'',
    draggable:false,
    appendChild(child) { children.push(child); return child; },
    querySelector() { return null; },
    setAttribute(name, value) {
      const key = String(name);
      if (key === 'role') writes.role++;
      if (key === 'aria-label') writes.ariaLabel++;
      attributes.set(key, String(value));
    },
    getAttribute(name) {
      const key = String(name);
      if (key === 'src') return src || null;
      return attributes.has(key) ? attributes.get(key) : null;
    }
  };

  Object.defineProperties(element, {
    className:{
      enumerable:true,
      get() { return className; },
      set(value) { writes.className++; className = String(value); }
    },
    title:{
      enumerable:true,
      get() { return title; },
      set(value) { writes.title++; title = String(value); }
    },
    src:{
      enumerable:true,
      get() { return src; },
      set(value) {
        writes.src++;
        src = String(value);
        attributes.set('src', src);
      }
    },
    innerHTML:{
      enumerable:true,
      get() { return innerHTML; },
      set(value) {
        innerHTML = String(value);
        if (!innerHTML) children.length = 0;
      }
    }
  });

  return element;
}

engine.sandbox.document.createElement = function(tagName) {
  return trackedElement(tagName);
};

const stripElement = trackedElement('div');
const reelElement = trackedElement('div');
reelElement.querySelector = function(selector) {
  return selector === '.reel-strip' ? stripElement : null;
};

const reel = new internals.ReelView(reelElement, internals.strip, 30);

assert.equal(reel.liteCells.length, 5, 'Thermal reel must retain exactly five recycled cells');
assert.equal(stripElement.children.length, 5, 'Thermal reel DOM must contain exactly five cells');
assertWrites(
  { className:10, src:0, title:0, role:1, ariaLabel:0, transform:0, filter:0 },
  'Construction must set static cell classes and the strip role exactly once'
);

resetWrites();
reel.setInstant(4);
assertWrites(
  { className:5, src:5, title:0, role:0, ariaLabel:1, transform:1, filter:0 },
  'Initial render must populate five cells without redundant title or role writes'
);

resetWrites();
reel.renderLite(5);
assertWrites(
  { className:2, src:3, title:0, role:0, ariaLabel:1, transform:0, filter:0 },
  'Adjacent center transition must update only two families and three assets'
);

const expectedIds = ['hook', 'hook', 'block', 'block', 'dodge'];
for (let slot = 0; slot < reel.liteCells.length; slot++) {
  const expected = internals.SYMBOLS[expectedIds[slot]];
  const entry = reel.liteCells[slot];
  assert.equal(entry.cell.className, `cell sym-${expected.family}`, `Cell ${slot + 1} family is stale`);
  assert.equal(entry.image.src, expected.asset, `Cell ${slot + 1} asset is stale`);
  assert.equal(entry.cell.title, '', `Cell ${slot + 1} must not write a title while aria-hidden`);
}
assert.equal(
  stripElement.getAttribute('aria-label'),
  'Сверху Хук. На линии Блок. Снизу Блок.',
  'The consolidated reel announcement must describe the visible line'
);

resetWrites();
reel.renderLite(5);
reel.updateAccessibleLine(5);
assertWrites(
  { className:0, src:0, title:0, role:0, ariaLabel:0, transform:0, filter:0 },
  'Rendering the same center and label must perform zero DOM writes'
);

resetWrites();
reel.setInstant(5);
assertWrites(
  { className:0, src:0, title:0, role:0, ariaLabel:0, transform:1, filter:0 },
  'An unchanged instant center may position the strip but must not rewrite metadata'
);

console.log(
  'Reel DOM verified: build 10 class/1 role; initial 5 class/5 src/1 label; ' +
  'adjacent 2 class/3 src/1 label; repeated center 0 metadata writes.'
);
