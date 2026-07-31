import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = resolve(SCRIPT_DIR, '..');

function classListStub() {
  const values = new Set();
  return {
    add(...names) { for (const name of names) values.add(name); },
    remove(...names) { for (const name of names) values.delete(name); },
    contains(name) { return values.has(name); },
    toggle(name, force) {
      const enabled = force === undefined ? !values.has(name) : Boolean(force);
      if (enabled) values.add(name);
      else values.delete(name);
      return enabled;
    }
  };
}

function elementStub() {
  const attributes = new Map();
  return {
    classList:classListStub(),
    style:{ setProperty() {}, removeProperty() {} },
    dataset:{},
    hidden:false,
    disabled:false,
    checked:false,
    value:'',
    textContent:'',
    innerHTML:'',
    clientWidth:800,
    clientHeight:600,
    parentElement:null,
    appendChild() {},
    remove() {},
    focus() {},
    click() {},
    addEventListener() {},
    removeEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    setAttribute(name, value) { attributes.set(name, String(value)); },
    removeAttribute(name) { attributes.delete(name); },
    getAttribute(name) { return attributes.has(name) ? attributes.get(name) : null; },
    getBoundingClientRect() { return { left:0, top:0, width:80, height:80 }; }
  };
}

function storageStub() {
  const values = new Map();
  return {
    getItem(key) { return values.has(String(key)) ? values.get(String(key)) : null; },
    setItem(key, value) { values.set(String(key), String(value)); },
    removeItem(key) { values.delete(String(key)); },
    clear() { values.clear(); }
  };
}

function createSandbox() {
  const listeners = new Map();
  const documentElement = elementStub();
  const document = {
    hidden:false,
    readyState:'loading',
    documentElement,
    body:elementStub(),
    addEventListener(type, listener) {
      // DOMContentLoaded is intentionally retained but never dispatched. This
      // keeps the production bootstrap from constructing the visual Game.
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(listener);
    },
    removeEventListener() {},
    getElementById() { return elementStub(); },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    createElement() { return elementStub(); }
  };

  const sandbox = {
    console:{ log() {}, warn() {}, error() {} },
    document,
    navigator:{ userAgent:'balance-harness', hardwareConcurrency:8, deviceMemory:8 },
    localStorage:storageStub(),
    location:{ search:'', href:'https://balance.invalid/' },
    matchMedia(query) {
      return {
        media:String(query), matches:String(query).includes('prefers-reduced-motion'),
        addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}
      };
    },
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(listener);
    },
    removeEventListener() {},
    setTimeout(callback) { if (typeof callback === 'function') callback(); return 0; },
    clearTimeout() {},
    setInterval() { return 0; },
    clearInterval() {},
    requestAnimationFrame() { return 0; },
    cancelAnimationFrame() {},
    getComputedStyle() { return { getPropertyValue() { return '30'; } }; },
    performance:{ now() { return 0; } },
    crypto:undefined,
    fetch:undefined,
    innerWidth:800,
    innerHeight:600,
    devicePixelRatio:1,
    Telegram:undefined,
    SPIN_FIGHTER_CONFIG:{},
    Uint32Array,
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    structuredClone:globalThis.structuredClone
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  return sandbox;
}

function extractEngine(html) {
  const matches = [...html.matchAll(/<script\s+type=["']module["']\s*>([\s\S]*?)<\/script>/gi)];
  assert.ok(matches.length, 'Could not find the production <script type="module"> engine');
  return matches[matches.length - 1][1];
}

function injectExports(engineSource) {
  const close = engineSource.lastIndexOf('})();');
  assert.ok(close > 0, 'Could not find the production engine IIFE boundary');
  const exportSource = `
window.__SPIN_BALANCE_INTERNALS__ = {
  Game:Game,
  createGameRng:createGameRng,
  SYMBOLS:SYMBOLS,
  INTERACTIONS:INTERACTIONS,
  STANCES:STANCES,
  CHARACTERS:CHARACTERS,
  ENEMY_ROSTER:ENEMY_ROSTER,
  RARITIES:RARITIES,
  LOOT_ITEMS:LOOT_ITEMS,
  CAMP_REST_FLOOR:CAMP_REST_FLOOR,
  CAMP_HEAL_COST:CAMP_HEAL_COST,
  CAMP_REROLL_BASE_COST:CAMP_REROLL_BASE_COST,
  CAMP_REROLL_STEP_COST:CAMP_REROLL_STEP_COST,
  CAMP_SALVAGE_REWARD:CAMP_SALVAGE_REWARD,
  Sfx:Sfx,
  Fx:Fx,
  TelegramBridge:TelegramBridge
};
`;
  return engineSource.slice(0, close) + exportSource + engineSource.slice(close);
}

function silencePresentation(runtime) {
  const noop = function() {};
  const sfxMethods = ['init','resume','suspend','tone','noise','click','lever','tick','reelStop','hit','block','heal','combo','jackpot','win','lose'];
  for (const method of sfxMethods) runtime.Sfx[method] = noop;
  runtime.Sfx.enabled = false;
  const fxMethods = ['init','resize','pause','scheduleNext','ensureRunning','makeDust','burst','ring','confetti','loop'];
  for (const method of fxMethods) runtime.Fx[method] = noop;
  for (const method of ['impact','selection','notification']) runtime.TelegramBridge[method] = noop;
}

export function loadProductionEngine(root = PROJECT_ROOT, options = {}) {
  const indexPath = resolve(root, 'index.html');
  const html = readFileSync(indexPath, 'utf8');
  const engineSource = extractEngine(html);
  const sandbox = createSandbox();
  const context = vm.createContext(sandbox, { name:'spin-fighter-balance' });

  for (const relativePath of ['public/product-flow.js', 'public/result-intelligence.js', 'public/run-checkpoint.js']) {
    const source = readFileSync(resolve(root, relativePath), 'utf8');
    vm.runInContext(source, context, { filename:relativePath });
  }
  vm.runInContext(injectExports(engineSource), context, { filename:'index.html#game-engine' });

  const runtime = sandbox.__SPIN_BALANCE_INTERNALS__;
  assert.ok(runtime && runtime.Game && runtime.createGameRng, 'Injected production balance exports are unavailable');
  if (options.silencePresentation !== false) silencePresentation(runtime);
  return {
    root,
    indexPath,
    engineHash:createHash('sha256').update(engineSource).digest('hex'),
    engineSource,
    context,
    sandbox,
    runtime
  };
}

function reelViewStub() {
  return {
    el:elementStub(),
    setInstant() {},
    nudge(_target, _direction, onDone) { if (typeof onDone === 'function') onDone(); },
    spinTo(_target, _duration, _onTick, onDone) { if (typeof onDone === 'function') onDone(); }
  };
}

function installHeadlessSurface(game, runtime) {
  const noOp = function() {};
  game.el = {
    collision:elementStub(), arena:elementStub(), flash:elementStub(), game:elementStub(),
    playerPanel:elementStub(), enemyPanel:elementStub(), round:elementStub(),
    combo:elementStub(), lever:elementStub(), ultimateBtn:elementStub(), resultOverlay:elementStub(),
    resultCoach:elementStub(), feed:elementStub(), autoSpinToggle:elementStub()
  };
  game.pViews = [reelViewStub(), reelViewStub(), reelViewStub()];
  game.eViews = [reelViewStub(), reelViewStub(), reelViewStub()];
  game.render = noOp;
  game.renderEvents = noOp;
  game.addEvent = noOp;
  game.impact = noOp;
  game.showBlock = noOp;
  game.showCombo = noOp;
  game.popup = noOp;
  game.flashChip = noOp;
  game.buildReels = noOp;
  game.scheduleAutoAction = noOp;
  game.setResultBackgroundInert = noOp;
  game.rel = function() { return { x:0, y:0 }; };
  game.endGame = function() {
    if (this.gameOver) return;
    this.gameOver = true;
    this.phase = 'result';
    const draw = this.enemy.hp <= 0 && this.player.hp <= 0;
    const win = this.enemy.hp <= 0 && !draw;
    this.lastResultWin = win;
    this.lastOutcome = win ? 'win' : (draw ? 'draw' : 'loss');
  };
  // Keep the exact production transition and status/regen logic while removing
  // UI scheduling from the end of a synchronous Monte Carlo round.
  game.endRound = function() {
    if (this.gameOver) return;
    runtime.Game.prototype.postResolve.call(this);
    if (this.player.hp <= 0 || this.enemy.hp <= 0) {
      this.endGame();
      return;
    }
    this.round++;
    this.phase = 'prepare';
    this.currentRoundDecision = null;
  };
}

export function createHeadlessDuel(engine, options = {}) {
  const { runtime } = engine;
  const game = Object.create(runtime.Game.prototype);
  const stage = Math.max(1, Math.round(Number(options.stage) || 1));
  installHeadlessSurface(game, runtime);
  game.rng = runtime.createGameRng(Number(options.seed) >>> 0);
  game.run = {
    stage, coins:0, victories:0, lootChosen:false, started:true,
    loadout:Object.assign({ gloves:null, boots:null, guard:null, charm:null }, options.loadout || {})
  };
  game.runToken = 0;
  game.autoSpin = false;
  game.autoSpinTimer = null;
  game.advancing = false;
  game.tacticalSignature = '';
  // Use the exact production setup path; the adapter only supplies the UI
  // surface that setupBattle expects to clear.
  game.setupBattle(null);
  return game;
}

export function spinHeadless(game) {
  assert.equal(game.phase, 'prepare', 'A headless spin must start in prepare');
  game.doSpin();
  assert.equal(game.phase, 'correction', 'Production doSpin did not finish synchronously in the headless adapter');
  return game;
}

function netForecast(game, line) {
  const result = game.forecastExchange(line);
  return { result, net:result.dealt - result.danger };
}

function activateUsefulUltimate(game, minimumDamage = 1) {
  if (game.player.ultimate < game.player.maxUltimate || game.ultimateActive) return false;
  const line = game.getActiveLine(game.playerVisible);
  const before = game.forecastExchange(line);
  if (before.dealt < minimumDamage) return false;
  game.activateUltimate();
  return game.ultimateActive;
}

export const POLICIES = {
  auto: {
    prepare(game) {
      game.applyAutoStance();
    },
    correction(game) {
      // scheduleAutoAction calls autoCorrect again after the one-nudge animation.
      // The headless adapter has no animation, so exhaust that exact state
      // machine synchronously (currently at most one true iteration).
      while (game.autoCorrect()) {}
    }
  },
  novice: {
    prepare(game) {
      game.stance = game.player.hp / game.player.maxHp < .35 ? 'defense' : 'technique';
    },
    correction(game) {
      activateUsefulUltimate(game, 8);
      if (game.isControlled(game.player)) return;
      const line = game.getActiveLine(game.playerVisible);
      const base = netForecast(game, line);
      const dangerSlot = base.result.matchups.findIndex(item => item.tone === 'danger');
      if (dangerSlot < 0) return;
      const visible = game.playerVisible[dangerSlot];
      const candidates = [
        { direction:'up', symbol:visible.top },
        { direction:'down', symbol:visible.bottom }
      ];
      let best = null;
      for (const candidate of candidates) {
        const candidateLine = line.slice();
        candidateLine[dangerSlot] = candidate.symbol;
        const forecast = netForecast(game, candidateLine);
        if (!best || forecast.net > best.net) best = { direction:candidate.direction, net:forecast.net };
      }
      const cost = game.playerNudgedThisRound ? 2 : game.gearStats.nudgeCost;
      if (best && best.net > base.net && game.player.focus >= cost) game.doNudge(dangerSlot, best.direction);
    }
  },
  forecast: {
    prepare(game) {
      const playerRatio = game.player.hp / game.player.maxHp;
      const enemyRatio = game.enemy.hp / game.enemy.maxHp;
      game.stance = playerRatio < .45 ? 'defense' : (enemyRatio < .30 ? 'aggression' : 'technique');
    },
    correction(game) {
      activateUsefulUltimate(game, 1);
      if (game.isControlled(game.player)) return;
      for (let action = 0; action < 3; action++) {
        const line = game.getActiveLine(game.playerVisible);
        const base = game.forecastExchange(line);
        const best = game.bestLegalNudgeForecast(line, base);
        if (!best) break;
        const beforeFocus = game.player.focus;
        game.doNudge(best.reel - 1, best.direction);
        if (game.player.focus >= beforeFocus) break;
      }
    }
  }
};

function assertFighterState(fighter, label) {
  for (const key of ['hp','maxHp','guard','maxGuard','focus','maxFocus','ultimate','maxUltimate']) {
    if (!Number.isFinite(fighter[key])) throw new Error(`${label}.${key} is not finite`);
  }
  if (fighter.hp < 0 || fighter.hp > fighter.maxHp) throw new Error(`${label}.hp is out of bounds`);
  if (fighter.guard < 0 || fighter.guard > fighter.maxGuard) throw new Error(`${label}.guard is out of bounds`);
  if (fighter.focus < 0 || fighter.focus > fighter.maxFocus) throw new Error(`${label}.focus is out of bounds`);
  if (fighter.ultimate < 0 || fighter.ultimate > fighter.maxUltimate) throw new Error(`${label}.ultimate is out of bounds`);
}

export function snapshotDuel(game) {
  return {
    outcome:game.lastOutcome || (game.gameOver ? 'loss' : 'timeout'),
    stage:game.run.stage,
    enemy:game.enemyChar.id,
    rounds:game.stats.rounds,
    playerHp:game.player.hp,
    enemyHp:game.enemy.hp,
    playerGuard:game.player.guard,
    enemyGuard:game.enemy.guard,
    playerFocus:game.player.focus,
    enemyFocus:game.enemy.focus,
    playerUltimate:game.player.ultimate,
    enemyUltimate:game.enemy.ultimate,
    nudges:game.stats.nudges,
    ultUses:game.stats.ultUses,
    skullSelfDamage:game.stats.skullSelfDamage
  };
}

export function runDuel(engine, options = {}) {
  const game = createHeadlessDuel(engine, options);
  return playHeadlessBattle(game, options.policy || 'auto', options.maxRounds);
}

export function playHeadlessBattle(game, policyName = 'auto', maxRoundsValue = 60) {
  const policy = POLICIES[policyName];
  assert.ok(policy, `Unknown balance policy: ${policyName}`);
  const maxRounds = Math.max(1, Math.round(Number(maxRoundsValue) || 60));
  game.autoSpin = policyName === 'auto';

  while (!game.gameOver && game.round <= maxRounds) {
    policy.prepare(game);
    spinHeadless(game);
    policy.correction(game);
    game.resolve();
    assertFighterState(game.player, 'player');
    assertFighterState(game.enemy, 'enemy');
  }
  if (!game.gameOver) game.lastOutcome = 'timeout';
  return snapshotDuel(game);
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function referenceRng(seed) {
  let state = Number(seed) >>> 0;
  return function() {
    state = (state + 0x6D2B79F5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export function runParityChecks(engine) {
  const { runtime } = engine;
  const checks = [];
  const check = (name, callback) => {
    callback();
    checks.push(name);
  };

  check('headless sandbox defers the visual DOM bootstrap', () => {
    assert.equal(engine.sandbox.document.readyState, 'loading');
    assert.equal(engine.sandbox.game, undefined);
    assert.notEqual(engine.sandbox.__spinGameReady, true);
  });

  check('engine methods are injected from current index.html', () => {
    for (const name of ['applyAutoStance','autoCorrect','evaluateCombo','calcDamage','applyDamage','resolve','postResolve','aiTurn','rollRarity']) {
      assert.equal(typeof runtime.Game.prototype[name], 'function', `Missing production method ${name}`);
      assert.match(String(runtime.Game.prototype[name]), new RegExp(name));
    }
  });

  check('auto policy delegates to the production AutoSpin decision state machine', () => {
    let prepareCalls = 0;
    let correctionCalls = 0;
    const fakeGame = {
      applyAutoStance() { prepareCalls++; },
      autoCorrect() { correctionCalls++; return correctionCalls === 1; }
    };
    POLICIES.auto.prepare(fakeGame);
    POLICIES.auto.correction(fakeGame);
    assert.equal(prepareCalls, 1);
    assert.equal(correctionCalls, 2);
  });

  check('auto stance announcements match the selected finisher and recovery states', () => {
    const game = createHeadlessDuel(engine, { seed:0xA170, stage:2 });
    const announcements = [];
    game.addEvent = (_type, message) => announcements.push(message);

    game.stance = 'technique';
    game.player.hp = game.player.maxHp;
    game.enemy.hp = Math.floor(game.enemy.maxHp * .2);
    game.applyAutoStance();
    assert.equal(game.stance, 'aggression');
    assert.equal(announcements.pop(), '🤖 Автобой: Агрессия');

    game.enemy.hp = game.enemy.maxHp;
    game.player.hp = Math.floor(game.player.maxHp * .2);
    game.applyAutoStance();
    assert.equal(game.stance, 'defense');
    assert.equal(announcements.pop(), '🤖 Автобой: Оборона');
  });

  check('seeded RNG matches independent Mulberry32 reference', () => {
    const actual = runtime.createGameRng(0xC0FFEE);
    const expected = referenceRng(0xC0FFEE);
    for (let index = 0; index < 32; index++) assert.equal(actual(), expected());
  });

  check('headless initialization runs the production setupBattle path', () => {
    const game = createHeadlessDuel(engine, { seed:0x12345678, stage:2 });
    assert.equal(game.runToken, 1);
    assert.equal(game.battleStartRngState, 0x12345678);
    assert.equal(game.playerChar.id, 'reeves');
    assert.equal(game.enemyChar.id, 'bastion');
    assert.equal(game.player.hp, 108);
    assert.equal(game.player.guard, 58);
    assert.equal(game.player.focus, 2);
    assert.equal(game.stance, 'aggression');
    assert.equal(game.phase, 'prepare');
  });

  check('combo multipliers match the production table', () => {
    const game = createHeadlessDuel(engine, { seed:1, stage:1 });
    assert.deepEqual(plain(game.evaluateCombo(['jab','jab','jab'])), { name:'Джекпот-приём', mult:2.25, type:'jackpot' });
    assert.equal(game.evaluateCombo(['jab','hook','uppercut']).mult, 1.8);
    assert.equal(game.evaluateCombo(['jab','hook','lowKick']).mult, 1.5);
    assert.equal(game.evaluateCombo(['jab','jab','block']).mult, 1.2);
    assert.equal(game.evaluateCombo(['jab','block','focus']).mult, .9);
  });

  check('damage multipliers, traits and caps match independent arithmetic', () => {
    const game = createHeadlessDuel(engine, { seed:2, stage:1 });
    const neutral = runtime.INTERACTIONS.strike.strike;
    assert.equal(game.calcDamage(runtime.SYMBOLS.jab, neutral, { mult:1 }, false, 'player'), 5);
    game.player.statuses.push({ id:'counter', duration:2 });
    assert.equal(game.calcDamage(runtime.SYMBOLS.jab, neutral, { mult:1 }, true, 'player'), 8);
    game.player.statuses = [];
    assert.equal(game.calcDamage(runtime.SYMBOLS.uppercut, neutral, { mult:100 }, false, 'player'), 46);
    game.round = 3;
    assert.equal(game.calcDamage(runtime.SYMBOLS.hook, neutral, { mult:1 }, false, 'enemy'), 10);
  });

  check('guard absorption and ignoresGuard use production state transitions', () => {
    const game = createHeadlessDuel(engine, { seed:3, stage:1 });
    const guarded = { hp:100, maxHp:100, guard:58, maxGuard:58, guardAbsorption:.55 };
    assert.deepEqual(plain(game.applyDamage(guarded, 10, 'player', 0, false)), { hpDamage:4, absorbed:6, guardBroke:false });
    assert.equal(guarded.hp, 96);
    assert.equal(guarded.guard, 52);
    const grabbed = { hp:100, maxHp:100, guard:58, maxGuard:58, guardAbsorption:.55 };
    assert.deepEqual(plain(game.applyDamage(grabbed, 10, 'player', 0, true)), { hpDamage:10, absorbed:0, guardBroke:false });
    assert.equal(grabbed.guard, 58);
  });

  check('full synchronous resolve matches a hand-calculated fixture', () => {
    const game = createHeadlessDuel(engine, { seed:4, stage:1 });
    const cell = (center) => ({ top:center, center, bottom:center, centerIdx:0, len:12 });
    game.playerVisible = [cell('jab'), cell('jab'), cell('jab')];
    game.enemyVisible = [cell('focus'), cell('focus'), cell('focus')];
    game.phase = 'correction';
    game.resolve();
    assert.equal(game.enemy.hp, 77);
    assert.equal(game.enemy.guard, 20);
    assert.equal(game.player.hp, 108);
    assert.equal(game.player.ultimate, 5);
    assert.equal(game.enemy.ultimate, 4);
    assert.equal(game.round, 2);
  });

  check('AI accurate branch selects the production maximum-scoring legal plan', () => {
    const game = createHeadlessDuel(engine, { seed:5, stage:3 });
    game.playerVisible = game.getVisible(game.playerReels, [0, 3, 6]);
    game.enemyVisible = game.getVisible(game.enemyReels, [0, 3, 6]);
    game.enemy.focus = game.enemy.maxFocus;
    const choices = game.enemyVisible.map(visible => [
      { idx:visible.centerIdx, symbol:visible.center, cost:0 },
      { idx:(visible.centerIdx - 1 + visible.len) % visible.len, symbol:visible.top, cost:2 },
      { idx:(visible.centerIdx + 1) % visible.len, symbol:visible.bottom, cost:2 }
    ]);
    const plans = [];
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) for (let c = 0; c < 3; c++) {
      const plan = [choices[0][a], choices[1][b], choices[2][c]];
      const nudges = plan.filter(choice => choice.cost > 0).length;
      const cost = nudges * 2;
      if (nudges <= game.enemyChar.maxNudges && cost <= game.enemy.focus) {
        plans.push({ plan, score:game.scoreEnemyLine(plan.map(choice => choice.symbol)) });
      }
    }
    plans.sort((left, right) => right.score - left.score);
    const draws = [0, 1];
    game.rng = () => draws.shift() ?? 1;
    game.aiTurn();
    assert.deepEqual(
      plain(game.enemyVisible.map(item => item.centerIdx)),
      plain(plans[0].plan.map(item => item.idx))
    );
  });

  check('enemy scaling cap and reward tail match current progression', () => {
    const game = createHeadlessDuel(engine, { seed:6, stage:1 });
    const stage19 = game.getEnemyForStage(19);
    const stage25 = game.getEnemyForStage(25);
    assert.equal(stage19.id, 'brawler');
    assert.equal(stage25.id, 'brawler');
    assert.equal(stage19.hp, stage25.hp);
    assert.equal(stage19.guard, stage25.guard);
    assert.equal(stage19.power, stage25.power);
    assert.equal(stage25.reward, stage19.reward + 3);
  });

  check('boss-cycle loot guarantee produces at least one legendary choice', () => {
    for (let seed = 0; seed < 64; seed++) {
      const game = createHeadlessDuel(engine, { seed, stage:12 });
      const choices = game.rollLootChoices(12);
      assert.ok(choices.some(choice => choice.rarity === 'legendary'));
    }
  });

  check('headless policy replay is deterministic', () => {
    for (const policy of Object.keys(POLICIES)) {
      const first = runDuel(engine, { seed:0xBADC0DE, stage:4, policy, maxRounds:60 });
      const second = runDuel(engine, { seed:0xBADC0DE, stage:4, policy, maxRounds:60 });
      assert.deepEqual(first, second);
    }
  });

  return { ok:true, engineHash:engine.engineHash, checks };
}

export function wilson(successes, total, z = 1.959963984540054) {
  if (!total) return { rate:0, lower:0, upper:0 };
  const rate = successes / total;
  const z2 = z * z;
  const denominator = 1 + z2 / total;
  const center = (rate + z2 / (2 * total)) / denominator;
  const margin = z * Math.sqrt((rate * (1 - rate) + z2 / (4 * total)) / total) / denominator;
  return { rate, lower:Math.max(0, center - margin), upper:Math.min(1, center + margin) };
}

export function pairedSeed(baseSeed, stage, sample) {
  let value = (Number(baseSeed) ^ Math.imul(stage + 1, 0x9E3779B1) ^ Math.imul(sample + 1, 0x85EBCA6B)) >>> 0;
  value ^= value >>> 16;
  value = Math.imul(value, 0x7FEB352D);
  value ^= value >>> 15;
  value = Math.imul(value, 0x846CA68B);
  value ^= value >>> 16;
  return value >>> 0;
}
