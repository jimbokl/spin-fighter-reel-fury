import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = process.cwd();
const source = readFileSync(resolve(root, 'index.html'), 'utf8');

function between(start, end) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `Missing source section: ${start}`);
  return source.slice(from, to);
}

function idsIn(section) {
  return [...section.matchAll(/\bid:'([^']+)'/g)].map(match => match[1]);
}

assert.match(source, /version:'2\.3\.0'/, 'v2.3.0 runtime contract is missing');
assert.ok(!source.includes('?.'), 'Optional chaining can break older Telegram Android WebViews');
assert.ok(!source.includes('??'), 'Nullish coalescing can break older Telegram Android WebViews');
assert.ok(!source.includes("call('requestFullscreen')"), 'The Mini App must stay in Telegram standard view');
assert.ok(!source.includes("call('lockOrientation')"), 'The Mini App must not lock orientation in standard view');
assert.match(source, /id="demoOfferCard"/, 'The AdCombo demo placement is missing');
assert.match(source, /--app-viewport-height/, 'Telegram viewport height synchronization is missing');
assert.match(source, /tg-content-safe-area-inset-bottom/, 'Telegram bottom content safe-area is missing');
assert.match(source, /window\.location\.assign\(target\)/, 'Offer CTA needs a popup-blocker fallback');
assert.match(source, /id="salvageLootBtn"/, 'Loot salvage fallback is missing');
assert.match(source, /hp:92, guard:36[^\n]+power:\.98, aiAccuracy:\.58/, 'First-fight balance guardrail is missing');
assert.match(source, /id="autoSpinToggle"/, 'Autospin control is missing');
assert.match(source, /id="tacticalPanel"/, 'Collision forecast panel is missing');
assert.match(source, /forecastExchange\(playerLine\)/, 'Side-effect-free collision forecast is missing');
assert.match(source, /renderTacticalForecast\(\)/, 'Collision forecast renderer is missing');
assert.match(source, /guide-catalog/, 'The full symbol catalog must stay collapsed on first view');
assert.match(source, /setGuideBackgroundInert\(true\)/, 'Guide must isolate background controls');
assert.match(source, /completed && !this\.profile\.seenGuide/, 'Dismissed guide must not be persisted as completed');
assert.ok(existsSync(resolve(root, 'public/result-intelligence.js')), 'Result intelligence module is missing');
assert.match(source, /src="\.\/result-intelligence\.js"/, 'Result intelligence module is not loaded');
assert.match(source, /id="resultOverlay" role="dialog" aria-modal="true"/, 'Result screen needs modal dialog semantics');
assert.match(source, /id="resultCoach" role="region"/, 'Personalized fight coach is missing');
assert.match(source, /getLootComparison\(item\)/, 'Effective loot comparison is missing');
assert.match(source, /captureResolveDecision\(playerLine\)/, 'Fight decision instrumentation is missing');
assert.match(source, /const interactive = target && target\.closest/, 'Result keyboard guard is missing');
assert.ok(!source.includes('id="resolveBtn"'), 'Resolve must reuse the primary SPIN slot');
assert.match(source, /const LITE_EFFECTS =/, 'Adaptive WebView effects mode is missing');
assert.match(source, /for \(let rep = 0; rep < 2; rep\+\+\)/, 'Reel DOM must stay at two seamless copies');
assert.match(source, /const MotionFrame =/, 'Shared reel animation scheduler is missing');
assert.match(source, /slot < 5/, 'Mobile reel window must stay at five cells');

const symbolSection = between('const SYMBOLS = {', 'const FAM_COLOR');
const symbolIds = [...symbolSection.matchAll(/^\s{2}([A-Za-z][A-Za-z0-9]*):\s*\{/gm)].map(match => match[1]);
assert.equal(symbolIds.length, 16, 'Expected exactly 16 combat symbols');
assert.equal(new Set(symbolIds).size, symbolIds.length, 'Duplicate combat symbol ID');

const enemySection = between('const ENEMY_ROSTER = [', 'const RARITIES');
const enemyIds = idsIn(enemySection);
assert.equal(enemyIds.length, 6, 'Expected exactly six enemy archetypes');
assert.equal(new Set(enemyIds).size, enemyIds.length, 'Duplicate enemy ID');

const lootSection = between('const LOOT_ITEMS = [', 'const SLOT_NAMES');
const lootIds = idsIn(lootSection);
assert.equal(lootIds.length, 9, 'Expected exactly nine loot bases');
assert.equal(new Set(lootIds).size, lootIds.length, 'Duplicate loot ID');

const reelSource = between('const CHARACTERS = {', 'const RARITIES');
const reelArrays = [...reelSource.matchAll(/\[((?:\s*'[A-Za-z][A-Za-z0-9]*'\s*,?)+)\]/g)]
  .map(match => [...match[1].matchAll(/'([^']+)'/g)].map(item => item[1]))
  .filter(items => items.length >= 10);
assert.equal(reelArrays.length, 24, 'Expected player, six enemies, and boss phase reels');
for (const reel of reelArrays) {
  assert.equal(reel.length, 12, 'Every reel must contain exactly 12 symbols');
  for (const symbol of reel) assert.ok(symbolIds.includes(symbol), `Dangling reel symbol: ${symbol}`);
}

const artRefs = [...source.matchAll(/ART\.(portraits|symbols|loot)\+'([^']+)'/g)]
  .map(match => `public/art/${match[1]}/${match[2]}`);
const uniqueArtRefs = [...new Set(artRefs)];
assert.equal(uniqueArtRefs.length, 32, 'Expected all 32 generated WebP assets to be referenced');
for (const path of uniqueArtRefs) assert.ok(existsSync(resolve(root, path)), `Missing art asset: ${path}`);

console.log(`Source verified: ${symbolIds.length} symbols, ${enemyIds.length} enemies, ${lootIds.length} loot bases, ${uniqueArtRefs.length} art assets.`);
