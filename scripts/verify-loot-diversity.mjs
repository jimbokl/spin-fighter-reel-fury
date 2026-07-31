#!/usr/bin/env node
import assert from 'node:assert/strict';
import {
  createHeadlessDuel,
  loadProductionEngine,
  pairedSeed,
  playHeadlessBattle
} from './balance-engine.mjs';

const SLOTS = ['gloves','boots','guard','charm'];
const RARITIES = ['common','uncommon','rare','epic','legendary'];
const SAMPLES = 800;
const BASE_SEED = 0xB017D5;
const MAX_SLOT_SPREAD = .10;

function equipped(item, rarity = 'rare') {
  return Object.assign({}, item, { mods:Object.assign({}, item.mods), rarity });
}

function profile(game, item, rarity) {
  const loadout = { gloves:null, boots:null, guard:null, charm:null };
  loadout[item.slot] = equipped(item, rarity);
  return JSON.stringify(game.getEffectiveGearStats(loadout));
}

function winRate(engine, catalog, candidate) {
  let wins = 0;
  for (let sample = 0; sample < SAMPLES; sample++) {
    const game = createHeadlessDuel(engine, { seed:pairedSeed(BASE_SEED, 6, sample), stage:6 });
    const loadout = {};
    for (const slot of SLOTS) loadout[slot] = equipped(catalog.get(slot)[0]);
    loadout[candidate.slot] = equipped(candidate);
    game.run.loadout = loadout;
    game.setupBattle(null);
    if (playHeadlessBattle(game, 'forecast', 60).outcome === 'win') wins++;
  }
  return wins / SAMPLES;
}

const engine = loadProductionEngine();
const items = Array.from(engine.runtime.LOOT_ITEMS);
const catalog = new Map(SLOTS.map(slot => [slot, items.filter(item => item.slot === slot)]));
const probe = createHeadlessDuel(engine, { seed:1, stage:1 });

assert.equal(items.length, 10, 'Production must expose ten loot bases');
assert.deepEqual(Object.fromEntries(SLOTS.map(slot => [slot, catalog.get(slot).length])), {
  gloves:2, boots:2, guard:3, charm:3
}, 'Every slot needs a meaningful choice');

const theoreticalBuilds = SLOTS.reduce((total, slot) => total * catalog.get(slot).length, 1);
assert.equal(theoreticalBuilds, 36, 'The full-build space regressed');

for (const item of items) {
  const profiles = new Set(RARITIES.map(rarity => profile(probe, item, rarity)));
  assert.equal(profiles.size, RARITIES.length, `${item.id} exposes a fake rarity tier`);
}

const rates = {};
for (const slot of SLOTS) {
  const rows = catalog.get(slot).map(item => ({ id:item.id, rate:winRate(engine, catalog, item) }));
  rates[slot] = rows;
  const values = rows.map(row => row.rate);
  const spread = Math.max(...values) - Math.min(...values);
  assert.ok(spread <= MAX_SLOT_SPREAD,
    `${slot} marginal win-rate spread ${(spread * 100).toFixed(2)}pp exceeds ${(MAX_SLOT_SPREAD * 100).toFixed(0)}pp`);
}

console.log(`Loot diversity verified: ${items.length} bases, ${theoreticalBuilds} full builds, ${items.length * RARITIES.length} distinct rarity profiles.`);
for (const slot of SLOTS) {
  console.log(`  ${slot}: ${rates[slot].map(row => `${row.id} ${(row.rate * 100).toFixed(1)}%`).join(' · ')}`);
}
