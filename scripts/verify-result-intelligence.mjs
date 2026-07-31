import assert from 'node:assert/strict';

await import('../public/result-intelligence.js');

const intelligence = globalThis.SpinFighterResultIntelligence;
assert.ok(intelligence, 'SpinFighterResultIntelligence was not attached to globalThis');

const rarities = {
  common:{ name:'Обычный', mult:1 },
  uncommon:{ name:'Необычный', mult:1.35 },
  rare:{ name:'Редкий', mult:1.75 },
  epic:{ name:'Эпический', mult:2.2 },
  legendary:{ name:'Легендарный', mult:2.8 }
};
const baseChar = { hp:108, guard:58, focusStart:2, focusMax:5 };
const slotNames = { gloves:'Перчатки', boots:'Обувь', guard:'Защита', charm:'Талисман' };

const armor = { id:'armor', name:'Бронежилет арены', slot:'guard', mods:{ maxHp:7 } };
const injector = { id:'med-injector', name:'Боевой инъектор', slot:'guard', mods:{ maxHp:3, healAfterFight:5 } };
const visor = { id:'focus-visor', name:'Визор фокуса', slot:'charm', mods:{ startFocus:.55, maxFocus:.55 } };
const boots = { id:'phase-boots', name:'Фазовые ботинки', slot:'boots', mods:{ nudgeDiscount:1, startFocus:.3 } };

function item(base, rarity) {
  return { ...base, mods:{ ...base.mods }, rarity };
}

function delta(comparison, key) {
  return comparison.deltas.find(entry => entry.key === key);
}

{
  const loadout = { gloves:null, boots:null, guard:null, charm:null };
  const comparison = intelligence.compareLoot(item(armor, 'common'), loadout, rarities, baseChar, slotNames);
  assert.equal(comparison.status, 'new');
  assert.equal(comparison.currentItem, null);
  assert.equal(delta(comparison, 'maxHp').delta, 7);
  assert.equal(delta(comparison, 'maxHp').tone, 'positive');
  assert.match(comparison.accessibleSummary, /Макс\. HP \+7 HP/);
}

{
  const equipped = item(armor, 'legendary');
  const loadout = { gloves:null, boots:null, guard:equipped, charm:null };
  const comparison = intelligence.compareLoot(item(injector, 'epic'), loadout, rarities, baseChar, slotNames);
  assert.equal(comparison.status, 'tradeoff');
  assert.equal(comparison.currentItem, equipped);
  assert.equal(delta(comparison, 'maxHp').delta, -13);
  assert.equal(delta(comparison, 'maxHp').tone, 'negative');
  assert.equal(delta(comparison, 'healAfterFight').delta, 11);
  assert.equal(delta(comparison, 'healAfterFight').tone, 'positive');
}

{
  const rareVisor = item(visor, 'rare');
  const legendaryVisor = item(visor, 'legendary');
  const loadout = { gloves:null, boots:null, guard:null, charm:rareVisor };
  const before = intelligence.getEffectiveGearStats(loadout, rarities, baseChar);
  const after = intelligence.getEffectiveGearStats({ ...loadout, charm:legendaryVisor }, rarities, baseChar);
  const comparison = intelligence.compareLoot(legendaryVisor, loadout, rarities, baseChar, slotNames);
  assert.equal(after.maxFocus - before.maxFocus, 0, 'maxFocus cap must remove the nominal rarity increase');
  assert.equal(after.startFocus - before.startFocus, 1);
  assert.equal(delta(comparison, 'maxFocus'), undefined, 'zero effective deltas must stay hidden');
  assert.equal(delta(comparison, 'startFocus').delta, 1);
}

{
  const commonBoots = item(boots, 'common');
  const legendaryBoots = item(boots, 'legendary');
  const loadout = { gloves:null, boots:commonBoots, guard:null, charm:null };
  const before = intelligence.getEffectiveGearStats(loadout, rarities, baseChar);
  const after = intelligence.getEffectiveGearStats({ ...loadout, boots:legendaryBoots }, rarities, baseChar);
  const comparison = intelligence.compareLoot(legendaryBoots, loadout, rarities, baseChar, slotNames);
  assert.equal(after.nudgeCost - before.nudgeCost, 0, 'nudge cost cannot fall below one Focus');
  assert.equal(after.startFocus - before.startFocus, 1);
  assert.equal(delta(comparison, 'nudgeCost'), undefined);
  assert.equal(delta(comparison, 'startFocus').delta, 1);

  const emptyComparison = intelligence.compareLoot(
    commonBoots,
    { gloves:null, boots:null, guard:null, charm:null },
    rarities,
    baseChar,
    slotNames
  );
  assert.equal(delta(emptyComparison, 'nudgeCost').delta, -1);
  assert.equal(delta(emptyComparison, 'nudgeCost').tone, 'positive', 'a lower nudge cost is an upgrade');
}

{
  const loadout = { gloves:null, boots:item(boots, 'common'), guard:item(armor, 'rare'), charm:null };
  const candidate = item(injector, 'legendary');
  const before = structuredClone({ loadout, candidate, rarities, baseChar, slotNames });
  intelligence.getGearStats(loadout, rarities);
  intelligence.getEffectiveGearStats(loadout, rarities, baseChar);
  intelligence.compareLoot(candidate, loadout, rarities, baseChar, slotNames);
  assert.deepEqual({ loadout, candidate, rarities, baseChar, slotNames }, before, 'result intelligence must not mutate inputs');
}

function stats(overrides = {}) {
  return {
    nudges:0,
    holdsSet:0,
    holdsCancelled:0,
    holdsConsumed:0,
    focusSpentNudge:0,
    focusSpentHold:0,
    ultUses:0,
    playerBlocked:0,
    enemyBlocked:0,
    skullSelfDamage:0,
    skullKO:false,
    riskyResolves:0,
    autoRiskyResolves:0,
    aggressionRiskyResolves:0,
    focusBankedResolves:0,
    controlledResolves:0,
    correctionWorsened:0,
    stanceRounds:{ aggression:0, technique:0, defense:0 },
    lastDecision:null,
    ...overrides
  };
}

const fighter = { hp:0, focus:3, ultimate:100, maxUltimate:100 };

{
  const coach = intelligence.buildFightCoach('win', stats({ skullKO:true }), fighter);
  assert.equal(coach.hidden, true);
  assert.equal(coach.title, '');
  assert.deepEqual(coach.cards, []);
}

{
  const coach = intelligence.buildFightCoach('loss', stats({
    skullKO:true,
    skullSelfDamage:10,
    holdsSet:1,
    lastDecision:{ holdFocus:1, ultReadyMissed:true }
  }), fighter);
  assert.equal(coach.cards.length, 2);
  assert.deepEqual(coach.cards.map(card => card.id), ['skull_ko', 'final_hold']);
  assert.match(coach.cards[0].body, /10 HP/);
}

{
  const coach = intelligence.buildFightCoach('loss', stats({
    lastDecision:{
      ultReadyMissed:true,
      bestNudge:{
        reel:2,
        direction:'down',
        cost:2,
        improvement:7,
        before:{ dealt:6, danger:18 },
        after:{ dealt:11, danger:10 }
      }
    }
  }), fighter);
  assert.deepEqual(coach.cards.map(card => card.id), ['unused_ult', 'better_nudge']);
  assert.match(coach.cards[1].body, /урон ≈6, риск ≈18/);
  assert.match(coach.cards[1].body, /урон ≈11, риск ≈10/);
}

{
  const coach = intelligence.buildFightCoach('loss', stats({
    autoRiskyResolves:2,
    aggressionRiskyResolves:3,
    correctionWorsened:4,
    stanceRounds:{ aggression:5, technique:0, defense:0 },
    lastDecision:{ autoSpin:true, forecast:{ dealt:4, danger:17 } }
  }), { hp:0, focus:0, ultimate:20, maxUltimate:100 });
  assert.deepEqual(coach.cards.map(card => card.id), ['auto_high_risk', 'aggression_high_risk']);
  assert.match(coach.cards[0].body, /урон ≈4, риск ≈17/);
}

{
  const coach = intelligence.buildFightCoach('loss', stats({
    correctionWorsened:2,
    focusBankedResolves:3,
    controlledResolves:4,
    lastDecision:{
      startForecast:{ dealt:12, danger:8 },
      forecast:{ dealt:7, danger:15 },
      controlled:true
    }
  }), { hp:0, focus:4, ultimate:20, maxUltimate:100 });
  assert.deepEqual(coach.cards.map(card => card.id), ['correction_worsened', 'focus_bank']);
  assert.match(coach.cards[0].body, /урон ≈12, риск ≈8/);
  assert.match(coach.cards[0].body, /урон ≈7, риск ≈15/);
}

{
  const coach = intelligence.buildFightCoach(
    'loss',
    stats({ controlledResolves:1, lastDecision:{ controlled:true } }),
    { hp:0, focus:0, ultimate:0, maxUltimate:100 }
  );
  assert.deepEqual(coach.cards.map(card => card.id), ['controlled_final']);
}

{
  const coach = intelligence.buildFightCoach(
    'loss',
    stats({ lastDecision:{ ultReadyMissed:false } }),
    { hp:0, focus:0, ultimate:100, maxUltimate:100 }
  );
  assert.ok(!coach.cards.some(card => card.id === 'unused_ult'), 'late charge must not be reported as a missed ULT');
}

{
  const coach = intelligence.buildFightCoach('draw', stats(), { hp:0, focus:0, ultimate:0, maxUltimate:100 });
  assert.equal(coach.hidden, false);
  assert.match(coach.title, /ничь/i);
  assert.deepEqual(coach.cards.map(card => card.id), ['fallback']);
  assert.equal(coach.cards[0].tone, 'opportunity');
}

console.log('Result intelligence verified: effective loot deltas, immutability, and deterministic coaching priorities.');
