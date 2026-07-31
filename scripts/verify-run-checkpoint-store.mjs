import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../public/run-checkpoint.js', import.meta.url), 'utf8');
const legacyContext = vm.createContext({ globalThis:undefined });
vm.runInContext(source, legacyContext);
const checkpoint = legacyContext.SpinFighterRunCheckpoint;
assert.ok(checkpoint, 'classic checkpoint script must load without globalThis');

const NOW = 1_800_000_000_000;
const key = 'spin-fighter:run-checkpoint:v1:tg:42';
const profileKey = 'spin-fighter:reel-fury:v2';
const rarities = { common:{ mult:1 }, rare:{ mult:1.75 } };
const catalog = [
  { id:'wraps', slot:'gloves', name:'Бинты', mods:{ damageBonus:.03 } },
  { id:'boots', slot:'boots', name:'Ботинки', mods:{ nudgeDiscount:1 } },
  { id:'armor', slot:'guard', name:'Броня', mods:{ maxHp:7 } },
  { id:'visor', slot:'charm', name:'Визор', mods:{ maxFocus:1 } }
];

class FakeStorage {
  constructor(entries = {}) { this.map = new Map(Object.entries(entries)); }
  getItem(name) { return this.map.has(name) ? this.map.get(name) : null; }
  setItem(name, value) { this.map.set(name, String(value)); }
  removeItem(name) { this.map.delete(name); }
}

function item(id, rarity = 'common') {
  const base = catalog.find(entry => entry.id === id);
  return { ...base, rarity };
}

function run(stage, coins, victories) {
  return {
    stage,
    coins,
    victories,
    started:true,
    lootChosen:false,
    loadout:{ gloves:item('wraps', 'rare'), boots:null, guard:null, charm:null }
  };
}

{
  const storage = new FakeStorage({ [profileKey]:'profile-must-survive' });
  const store = checkpoint.createStore(storage, key, catalog, rarities, () => NOW);
  const sourceRun = run(3, 11, 2);
  const sourcePlayer = { hp:74, ultimate:37 };
  const battle = checkpoint.createBattle(sourceRun, sourcePlayer, catalog, rarities, NOW, 987654321);
  assert.equal(store.commit(battle), true);
  const committed = storage.getItem(key);

  // Simulate an incomplete fight and an unload. flush() may only rewrite the
  // frozen stable envelope; it must never capture mutable live battle state.
  sourceRun.coins = 999;
  sourcePlayer.hp = 1;
  assert.equal(store.flush(), true);
  assert.equal(storage.getItem(key), committed);

  const nextSession = checkpoint.createStore(storage, key, catalog, rarities, () => NOW + 1000);
  const restored = checkpoint.hydrate(nextSession.load(), catalog, rarities);
  assert.equal(restored.mode, 'battle');
  assert.equal(restored.run.coins, 11);
  assert.equal(restored.player.hp, 74);
  assert.equal(restored.rngState, 987654321);
  assert.equal(storage.getItem(profileKey), 'profile-must-survive');
}

{
  const storage = new FakeStorage();
  const store = checkpoint.createStore(storage, key, catalog, rarities, () => NOW);
  const campRun = run(3, 24, 3);
  const camp = checkpoint.createCamp(campRun, { hp:32, ultimate:81 }, {
    pendingLoot:[item('boots'), item('armor', 'rare'), item('visor')],
    lastReward:6,
    rewardRerolls:0,
    campHealUsed:false,
    campHealBonus:0,
    lastCampHealGain:0,
    lootResolution:'',
    selectedLoot:null,
    profileTotalWins:9,
    profileBestStage:5,
    stats:{ rounds:7, dealt:96, bestHit:21, combos:2 }
  }, catalog, rarities, NOW, 55);
  assert.equal(store.commit(camp), true);
  const settlementEnvelope = storage.getItem(key);

  const reloadA = checkpoint.createStore(storage, key, catalog, rarities, () => NOW + 20);
  const first = reloadA.load();
  assert.equal(first.mode, 'camp');
  assert.equal(first.run.coins, 24);
  assert.equal(first.run.victories, 3);
  assert.equal(first.camp.lastReward, 6);
  assert.equal(reloadA.commit(first), true);
  assert.equal(storage.getItem(key), settlementEnvelope, 're-entering a settled camp must be byte-idempotent');

  const reloadB = checkpoint.createStore(storage, key, catalog, rarities, () => NOW + 40);
  const second = reloadB.load();
  assert.deepEqual(JSON.parse(JSON.stringify(second)), JSON.parse(settlementEnvelope));
}

{
  const valid = checkpoint.createBattle(run(1, 0, 0), { hp:108, ultimate:0 }, catalog, rarities, NOW, 0);
  const storage = new FakeStorage({ [key]:JSON.stringify({ ...valid, schemaVersion:99 }), [profileKey]:'keep' });
  const store = checkpoint.createStore(storage, key, catalog, rarities, () => NOW);
  assert.equal(store.load(), null);
  assert.equal(store.issue(), 'invalid');
  assert.equal(storage.getItem(key), null);
  assert.equal(storage.getItem(profileKey), 'keep');
}

{
  const throwingRead = {
    getItem() { throw new Error('denied'); },
    setItem() {},
    removeItem() {}
  };
  const readStore = checkpoint.createStore(throwingRead, key, catalog, rarities, () => NOW);
  assert.equal(readStore.load(), null);
  assert.equal(readStore.issue(), 'read');

  const stale = new FakeStorage({ [key]:'stale' });
  stale.setItem = () => { throw new Error('quota'); };
  const writeStore = checkpoint.createStore(stale, key, catalog, rarities, () => NOW);
  const battle = checkpoint.createBattle(run(1, 0, 0), { hp:108, ultimate:0 }, catalog, rarities, NOW, 1);
  assert.equal(writeStore.commit(battle), false);
  assert.equal(writeStore.issue(), 'write');
  assert.equal(stale.getItem(key), null, 'failed replacement must remove a replayable stale checkpoint');
}

console.log('Run checkpoint lifecycle verified: stable-boundary flush, reload, settled-camp byte idempotency, isolation, and storage failures.');
