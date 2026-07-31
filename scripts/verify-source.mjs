import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = process.cwd();
const source = readFileSync(resolve(root, 'index.html'), 'utf8');
const checkpointSource = readFileSync(resolve(root, 'public/run-checkpoint.js'), 'utf8');

function between(start, end) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `Missing source section: ${start}`);
  return source.slice(from, to);
}

function idsIn(section) {
  return [...section.matchAll(/\bid:'([^']+)'/g)].map(match => match[1]);
}

assert.match(source, /version:'2\.5\.0'/, 'v2.5.0 runtime contract is missing');
assert.match(source, /id="bootShell" role="status" aria-live="polite" data-build="2\.5\.0"/, 'Independent boot surface is missing');
assert.match(source, /<script type="module">\s*\/\/ ═+\s*\/\/  SPIN FIGHTER:/, 'The game engine must be transformed by Vite');
assert.match(source, /document\.readyState === 'loading'[\s\S]+DOMContentLoaded[\s\S]+else bootGame\(\)/, 'Late legacy bundles must boot after DOMContentLoaded');
assert.match(source, /recovered_boot:Boolean\(recoveredBootError\)/, 'Recovered boot failures must reach local telemetry');
assert.ok(!source.includes('?.'), 'Optional chaining can break older Telegram Android WebViews');
assert.ok(!source.includes('??'), 'Nullish coalescing can break older Telegram Android WebViews');
assert.ok(!source.includes("call('requestFullscreen')"), 'The Mini App must stay in Telegram standard view');
assert.ok(!source.includes("call('lockOrientation')"), 'The Mini App must not lock orientation in standard view');
assert.match(source, /id="demoOfferCard"/, 'The AdCombo demo placement is missing');
assert.ok(source.indexOf('id="restartBtn"') < source.indexOf('id="demoOfferCard"'), 'Game progression CTA must precede the demo offer');
assert.match(source, /--app-viewport-height/, 'Telegram viewport height synchronization is missing');
assert.match(source, /viewportStableHeight/, 'Stable Telegram viewport height must avoid resize churn');
assert.match(source, /event\.isStateStable === false/, 'Unstable Telegram viewport events must not reallocate the scene');
assert.match(source, /tg-content-safe-area-inset-bottom/, 'Telegram bottom content safe-area is missing');
assert.match(source, /window\.location\.assign\(target\)/, 'Offer CTA needs a popup-blocker fallback');
assert.match(source, /id="salvageLootBtn"/, 'Loot salvage fallback is missing');
assert.match(source, /hp:92, guard:36[^\n]+power:\.98, aiAccuracy:\.58/, 'First-fight balance guardrail is missing');
assert.match(source, /id="autoSpinToggle"/, 'Autospin control is missing');
assert.match(source, /id="tacticalPanel"/, 'Collision forecast panel is missing');
assert.match(source, /id="tacticalPanel" role="status"[^>]+aria-atomic="true"/, 'Collision forecast needs one consolidated live announcement');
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
assert.ok(existsSync(resolve(root, 'public/run-checkpoint.js')), 'Run checkpoint module is missing');
assert.match(source, /src="\.\/run-checkpoint\.js"/, 'Run checkpoint module is not loaded');
assert.ok(source.indexOf('src="./run-checkpoint.js"') < source.indexOf("const RUN_CHECKPOINT ="), 'Checkpoint module must load before the game engine');
assert.ok(source.indexOf('window.__spinTelegramReady = true') < source.indexOf('src="./runtime-config.js"'), 'Telegram ready guard must run before nonessential support scripts');
assert.match(source, /id="introOverlay" role="dialog" aria-modal="true"/, 'Intro screen needs modal dialog semantics');
assert.match(source, /id="resetRunOverlay" aria-hidden="true"/, 'Saved-run reset confirmation is missing');
assert.match(source, /RUN_CHECKPOINT_KEY \+ \(\/\^\\d\{1,20\}\$\//, 'Run checkpoint must be scoped to the Telegram user');
assert.match(source, /if \(win\) this\.saveCampCheckpoint\(\);\s*else this\.clearRunCheckpoint\(\);\s*this\.saveProfile\(\);/, 'Victory must commit before profile persistence and loss must clear the run');
assert.match(source, /this\.setupBattle\(carry\);\s*this\.saveBattleCheckpoint\(\);/, 'Next battle must replace the camp checkpoint after setup');
assert.match(source, /this\.presentResult\('win', true\);/, 'Settled camp restore must use the side-effect-free result presenter');
assert.ok(!/\b(?:const|let|class)\b|=>|\.\.\.|\?\.|\?\?/.test(checkpointSource), 'Checkpoint module must stay ES5-compatible');
assert.ok(!source.includes('id="resolveBtn"'), 'Resolve must reuse the primary SPIN slot');
assert.match(source, /const LITE_EFFECTS =/, 'Adaptive WebView effects mode is missing');
assert.ok(source.includes('Telegram-Android\\/[^)]*\\b(LOW|AVERAGE|HIGH)\\b'), 'Telegram Android performance class detection is missing');
assert.match(source, /const TELEGRAM_MOBILE = TELEGRAM_PLATFORM === 'android' \|\| TELEGRAM_PLATFORM === 'ios'/, 'Telegram mobile clients must default to battery mode');
assert.match(source, /html\.effects-lite \.arena::after/, 'Mobile battery mode must disable the animated blurred spotlight');
assert.match(source, /html\.effects-lite \.collision-zone\.clash \.collision-line/, 'Mobile battery mode must disable the animated collision line');
assert.match(source, /const APP_ACTIVITY =/, 'Unified Telegram and page activity gate is missing');
assert.match(source, /const ORIENTATION_BLOCKED =/, 'Compact landscape must suspend app-owned work');
assert.match(source, /data-app-active/, 'Inactive CSS animation pause is missing');
assert.match(source, /this\.scheduleNext\(LITE_EFFECTS \? 50 : 0\)/, 'Canvas effects must use a truly paced low-power wake');
assert.match(source, /if \(delay > 4\) this\.timer = setTimeout\(request, delay\)/, 'Reel scheduler must sleep between low-power frames');
assert.match(source, /this\.app\.onEvent\('deactivated'/, 'Telegram deactivation must stop app-owned work');
assert.match(source, /Sfx\.suspend\(\)/, 'Inactive Mini App must suspend Web Audio');
assert.match(source, /if \(!APP_ACTIVITY\.active \|\| !this\.enabled \|\| !this\.ctx\) return;/, 'Sound generation must stop for an inactive Mini App');
assert.match(source, /if \(!this\.autoSpin \|\| this\.gameOver \|\| !APP_ACTIVITY\.active \|\| \(guide && guide\.classList\.contains\('show'\)\)\) return;/, 'Autospin must not schedule work while the Mini App is inactive or the guide is open');
assert.match(source, /applyAutoStance\(\)/, 'Autospin must choose a survivable stance');
assert.match(source, /autoCorrect\(\)/, 'Autospin must correct an obviously weak line');
assert.match(source, /if \(forecast\.dealt > 0\) this\.activateUltimate\(\);/, 'Autospin must only arm a ready ultimate after seeing a useful line');
assert.match(source, /getNudgeLimit\(\) \{ return this\.stance === 'technique' \? 2 : 1; \}/, 'Technique must own the second nudge');
assert.match(source, /getHoldLimit\(\) \{ return this\.stance === 'technique' \? 2 : 1; \}/, 'Technique must own the second hold');
assert.match(source, /for \(let rep = 0; rep < 2; rep\+\+\)/, 'Reel DOM must stay at two seamless copies');
assert.match(source, /const MotionFrame =/, 'Shared reel animation scheduler is missing');
assert.match(source, /slot < 5/, 'Mobile reel window must stay at five cells');
assert.match(source, /\.stance-row \{\s*display:grid; grid-template-columns:repeat\(5,minmax\(0,1fr\)\)/, 'Compact stance controls must use a bounded five-column grid');
assert.match(source, /\.reel-control-row \{\s*display:grid; grid-template-columns:repeat\(6,minmax\(0,1fr\)\)/, 'Compact reel controls must use a bounded six-column grid');
assert.match(source, /updateAccessibleLine\(centerIdx\)/, 'Each reel must announce one consolidated visible line');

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
