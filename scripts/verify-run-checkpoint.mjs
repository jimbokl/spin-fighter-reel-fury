import assert from 'node:assert/strict';

await import('../public/run-checkpoint.js');

const checkpoint = globalThis.SpinFighterRunCheckpoint;
assert.ok(checkpoint, 'SpinFighterRunCheckpoint was not attached to globalThis');
assert.equal(checkpoint.schemaVersion, 1);

const NOW = 1_800_000_000_000;
const rarities = {
  common:{ mult:1 },
  rare:{ mult:1.75 },
  legendary:{ mult:2.8 }
};
const catalog = [
  { id:'wraps', name:'Бинты натиска', slot:'gloves', mods:{ damageBonus:.035 } },
  { id:'phase-boots', name:'Фазовые ботинки', slot:'boots', mods:{ nudgeDiscount:1 } },
  { id:'armor', name:'Бронежилет арены', slot:'guard', mods:{ maxHp:7 } },
  { id:'focus-visor', name:'Визор фокуса', slot:'charm', mods:{ startFocus:.55 } }
];

function item(id, rarity) {
  const base = catalog.find(entry => entry.id === id);
  return { ...base, mods:{ ...base.mods }, rarity };
}

function run(overrides = {}) {
  return {
    stage:4,
    coins:17,
    victories:3,
    started:true,
    lootChosen:false,
    loadout:{
      gloves:item('wraps', 'rare'),
      boots:null,
      guard:item('armor', 'common'),
      charm:null
    },
    ...overrides
  };
}

{
  const sourceRun = run();
  const sourcePlayer = { hp:71, ultimate:43 };
  const before = structuredClone({ sourceRun, sourcePlayer, catalog, rarities });
  const enteringLoot = item('wraps', 'rare');
  const created = checkpoint.createBattle(sourceRun, sourcePlayer, catalog, rarities, NOW, 4_123_456_789, enteringLoot);
  const parsed = checkpoint.parse(checkpoint.serialize(created), catalog, rarities, NOW + 1000);
  const hydrated = checkpoint.hydrate(parsed, catalog, rarities);

  assert.equal(parsed.mode, 'battle');
  assert.equal(parsed.rngState, 4_123_456_789);
  assert.deepEqual(parsed.run.loadout.gloves, { id:'wraps', rarity:'rare' });
  assert.deepEqual(parsed.enteringLoot, { id:'wraps', rarity:'rare' });
  assert.equal(hydrated.run.started, true);
  assert.equal(hydrated.run.lootChosen, false);
  assert.equal(hydrated.run.loadout.gloves.name, 'Бинты натиска');
  assert.equal(hydrated.enteringLoot.name, 'Бинты натиска');
  assert.notEqual(hydrated.enteringLoot, hydrated.run.loadout.gloves);
  assert.notEqual(hydrated.run.loadout.gloves, sourceRun.loadout.gloves);
  hydrated.run.loadout.gloves.mods.damageBonus = 99;
  assert.equal(catalog[0].mods.damageBonus, .035, 'hydrated item modifiers must not share catalog references');
  assert.deepEqual({ sourceRun, sourcePlayer, catalog, rarities }, before, 'checkpoint operations must not mutate inputs');
}

{
  const created = checkpoint.createBattle(run(), { hp:71, ultimate:43 }, catalog, rarities, NOW, 22);
  const legacy = structuredClone(created);
  delete legacy.enteringLoot;
  const hydratedLegacy = checkpoint.hydrate(legacy, catalog, rarities);
  assert.equal(hydratedLegacy.enteringLoot, null, 'older v1 battle checkpoints remain valid');

  const mismatched = structuredClone(created);
  mismatched.enteringLoot = { id:'phase-boots', rarity:'rare' };
  assert.equal(checkpoint.parse(JSON.stringify(mismatched), catalog, rarities, NOW), null, 'entering loot must be equipped');
}

{
  const pendingLoot = [
    item('phase-boots', 'rare'),
    item('focus-visor', 'legendary'),
    item('wraps', 'common')
  ];
  const equipped = item('focus-visor', 'legendary');
  const campRun = run({
    stage:4,
    coins:28,
    victories:4,
    lootChosen:true,
    loadout:{ ...run().loadout, charm:equipped }
  });
  const created = checkpoint.createCamp(campRun, { hp:38, ultimate:100 }, {
    pendingLoot,
    lastReward:7,
    rewardRerolls:1,
    campHealUsed:true,
    campHealBonus:19,
    lastCampHealGain:19,
    lootResolution:'selected',
    selectedLoot:equipped,
    profileTotalWins:12,
    profileBestStage:7,
    stats:{ rounds:8, dealt:121, bestHit:34, combos:2 }
  }, catalog, rarities, NOW, 77);
  const parsed = checkpoint.parse(checkpoint.serialize(created), catalog, rarities, NOW);
  const hydrated = checkpoint.hydrate(parsed, catalog, rarities);

  assert.equal(hydrated.mode, 'camp');
  assert.equal(hydrated.rngState, 77);
  assert.equal(hydrated.run.lootChosen, true);
  assert.equal(hydrated.camp.lootResolution, 'selected');
  assert.equal(hydrated.camp.pendingLoot.length, 3);
  assert.equal(hydrated.camp.selectedLoot.id, 'focus-visor');
  assert.equal(hydrated.camp.profileTotalWins, 12);
  assert.equal(hydrated.camp.profileBestStage, 7);
  assert.deepEqual(hydrated.camp.stats, { rounds:8, dealt:121, bestHit:34, combos:2 });
}

{
  const created = checkpoint.createCamp(run({ victories:4 }), { hp:50, ultimate:20 }, {
    pendingLoot:[item('wraps', 'common'), item('phase-boots', 'rare'), item('armor', 'common')],
    lootResolution:'salvaged',
    selectedLoot:null,
    profileTotalWins:4,
    profileBestStage:4,
    stats:{}
  }, catalog, rarities, NOW, 1);
  const parsed = checkpoint.parse(checkpoint.serialize(created), catalog, rarities, NOW);
  const hydrated = checkpoint.hydrate(parsed, catalog, rarities);
  assert.equal(hydrated.run.lootChosen, true);
  assert.equal(hydrated.camp.lootResolution, 'salvaged');
  assert.equal(hydrated.camp.selectedLoot, null);
}

{
  const battle = checkpoint.createBattle(run({
    stage:9999,
    coins:-8,
    victories:9999,
    loadout:{ gloves:{ id:'removed-item', rarity:'rare' }, boots:null, guard:null, charm:null }
  }), { hp:99999, ultimate:999 }, catalog, rarities, NOW, 0);
  assert.equal(battle.run.stage, 999);
  assert.equal(battle.run.coins, 0);
  assert.equal(battle.run.victories, 999);
  assert.equal(battle.run.loadout.gloves, null);
  assert.equal(battle.player.hp, 9999);
  assert.equal(battle.player.ultimate, 100);
}

{
  const valid = checkpoint.createBattle(run(), { hp:71, ultimate:43 }, catalog, rarities, NOW, 123);
  assert.equal(checkpoint.parse('{broken', catalog, rarities, NOW), null);
  assert.equal(checkpoint.parse(JSON.stringify({ ...valid, schemaVersion:2 }), catalog, rarities, NOW), null);
  assert.equal(checkpoint.parse(JSON.stringify({ ...valid, mode:'resolve' }), catalog, rarities, NOW), null);
  assert.equal(checkpoint.parse(JSON.stringify({ ...valid, savedAt:NOW - checkpoint.maxAgeMs - 1 }), catalog, rarities, NOW), null);
  assert.equal(checkpoint.parse(JSON.stringify({ ...valid, savedAt:NOW + 300_001 }), catalog, rarities, NOW), null);
  assert.equal(checkpoint.parse(JSON.stringify({ ...valid, rngState:-1 }), catalog, rarities, NOW), null);
  assert.equal(checkpoint.parse(JSON.stringify({ ...valid, player:{ hp:0, ultimate:43 } }), catalog, rarities, NOW), null);
  assert.equal(checkpoint.parse(JSON.stringify({ ...valid, run:{ ...valid.run, stage:'4' } }), catalog, rarities, NOW), null);
  assert.equal(checkpoint.parse(JSON.stringify({ ...valid, run:{ ...valid.run, coins:1.5 } }), catalog, rarities, NOW), null);
  assert.equal(checkpoint.parse(JSON.stringify({ ...valid, run:{ ...valid.run, victories:4 } }), catalog, rarities, NOW), null);
  const unknownItem = structuredClone(valid);
  unknownItem.run.loadout.gloves = { id:'removed-item', rarity:'rare' };
  assert.equal(checkpoint.parse(JSON.stringify(unknownItem), catalog, rarities, NOW), null);
  const wrongSlot = structuredClone(valid);
  wrongSlot.run.loadout.boots = { id:'wraps', rarity:'common' };
  assert.equal(checkpoint.parse(JSON.stringify(wrongSlot), catalog, rarities, NOW), null);
}

{
  const pending = [item('wraps', 'common'), item('phase-boots', 'rare'), item('armor', 'common')];
  const baseCamp = checkpoint.createCamp(run({ victories:4 }), { hp:50, ultimate:20 }, {
    pendingLoot:pending,
    lootResolution:'',
    selectedLoot:null,
    profileTotalWins:4,
    profileBestStage:4,
    stats:{}
  }, catalog, rarities, NOW, 8);
  assert.ok(checkpoint.parse(checkpoint.serialize(baseCamp), catalog, rarities, NOW));

  const missingChoice = structuredClone(baseCamp);
  missingChoice.camp.pendingLoot.pop();
  assert.equal(checkpoint.parse(JSON.stringify(missingChoice), catalog, rarities, NOW), null);

  const duplicateChoice = structuredClone(baseCamp);
  duplicateChoice.camp.pendingLoot[2] = { ...duplicateChoice.camp.pendingLoot[0], rarity:'rare' };
  assert.equal(checkpoint.parse(JSON.stringify(duplicateChoice), catalog, rarities, NOW), null);

  const healBeforeLoot = structuredClone(baseCamp);
  healBeforeLoot.camp.campHealUsed = true;
  assert.equal(checkpoint.parse(JSON.stringify(healBeforeLoot), catalog, rarities, NOW), null);

  const selectedWithoutEquipping = structuredClone(baseCamp);
  selectedWithoutEquipping.camp.lootResolution = 'selected';
  selectedWithoutEquipping.camp.selectedLoot = { ...selectedWithoutEquipping.camp.pendingLoot[1] };
  assert.equal(checkpoint.parse(JSON.stringify(selectedWithoutEquipping), catalog, rarities, NOW), null);

  const stringBoolean = structuredClone(baseCamp);
  stringBoolean.camp.campHealUsed = 'false';
  assert.equal(checkpoint.parse(JSON.stringify(stringBoolean), catalog, rarities, NOW), null);

  const unknownResolution = structuredClone(baseCamp);
  unknownResolution.camp.lootResolution = 'claimed';
  assert.equal(checkpoint.parse(JSON.stringify(unknownResolution), catalog, rarities, NOW), null);

  const tooManyChoices = structuredClone(baseCamp);
  tooManyChoices.camp.pendingLoot.push({ id:'focus-visor', rarity:'legendary' });
  assert.equal(checkpoint.parse(JSON.stringify(tooManyChoices), catalog, rarities, NOW), null);
}

console.log('Run checkpoint verified: canonical refs, strict corruption rejection, deterministic RNG state, and settled camp envelopes.');
