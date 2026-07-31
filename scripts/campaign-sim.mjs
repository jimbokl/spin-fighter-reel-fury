#!/usr/bin/env node
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import {
  POLICIES,
  createHeadlessDuel,
  loadProductionEngine,
  pairedSeed,
  playHeadlessBattle,
  wilson
} from './balance-engine.mjs';

const MODES = {
  smoke:{ samples:800, maxStage:12, maxRounds:60 },
  nightly:{ samples:5000, maxStage:24, maxRounds:80 }
};
const CAMP_POLICIES = new Set(['rest', 'heal', 'build']);
const TARGET_PATH = new URL('./campaign-targets.json', import.meta.url);

function usage() {
  return `Usage: node scripts/campaign-sim.mjs [options]

Options:
  --mode smoke|nightly       Preset (default: smoke)
  --samples N                Paired seeds per combat/camp scenario
  --max-stage N              Last encounter in the simulated run
  --max-rounds N             Mechanical timeout per battle
  --policies auto,forecast   Combat decision policies
  --camps rest,heal,build    Camp policies
  --seed N                   Base uint32 seed (default: 5359482)
  --out FILE                 Write JSON report to FILE
  --pretty                    Pretty-print JSON
  --summary-only              Print only the human summary
  --quiet                     Suppress the human summary
  --help                      Show this message
`;
}

function positiveInt(value, option) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) throw new Error(`${option} requires a positive integer`);
  return parsed;
}

function list(value) {
  return String(value).split(',').map(item => item.trim()).filter(Boolean);
}

function parseArgs(argv) {
  const options = {
    mode:'smoke', samples:null, maxStage:null, maxRounds:null,
    policies:['auto', 'forecast'], camps:['rest', 'heal', 'build'],
    seed:0x51C0FA, out:'', pretty:false, summaryOnly:false, quiet:false
  };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    const next = () => {
      if (index + 1 >= argv.length) throw new Error(`${arg} requires a value`);
      return argv[++index];
    };
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--mode') options.mode = next();
    else if (arg === '--samples') options.samples = positiveInt(next(), '--samples');
    else if (arg === '--max-stage') options.maxStage = positiveInt(next(), '--max-stage');
    else if (arg === '--max-rounds') options.maxRounds = positiveInt(next(), '--max-rounds');
    else if (arg === '--policies') options.policies = list(next());
    else if (arg === '--camps') options.camps = list(next());
    else if (arg === '--seed') options.seed = Number(next()) >>> 0;
    else if (arg === '--out') options.out = next();
    else if (arg === '--pretty') options.pretty = true;
    else if (arg === '--summary-only' || arg === '--no-json') options.summaryOnly = true;
    else if (arg === '--quiet') options.quiet = true;
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (!MODES[options.mode]) throw new Error(`Unknown mode: ${options.mode}`);
  if (!options.policies.length || !options.camps.length) throw new Error('At least one combat and camp policy is required');
  for (const policy of options.policies) if (!POLICIES[policy]) throw new Error(`Unknown combat policy: ${policy}`);
  for (const policy of options.camps) if (!CAMP_POLICIES.has(policy)) throw new Error(`Unknown camp policy: ${policy}`);
  if (options.summaryOnly && options.out) throw new Error('--summary-only cannot be combined with --out');
  const preset = MODES[options.mode];
  options.samples ??= preset.samples;
  options.maxStage ??= preset.maxStage;
  options.maxRounds ??= preset.maxRounds;
  return options;
}

function loadoutValue(stats) {
  return stats.maxHp + stats.maxGuard * .45 + stats.guardAbsorption * 100 +
    stats.damageBonus * 250 + stats.heavyBonus * 178 + stats.guardDamage +
    stats.startFocus * 5 + stats.maxFocus * 6 + stats.startUlt * .12 +
    stats.ultBonus * 120 + stats.rewardCoins * 1.5 + stats.coinUltBonus * .4 +
    stats.healAfterFight * 1.2 - stats.nudgeCost * 8;
}

function requireRate(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
    throw new Error(`${label} must be a finite rate between 0 and 1`);
  }
}

function requireDeltaBand(band, label) {
  if (!band || !Number.isFinite(band.minClearRateDelta) || !Number.isFinite(band.maxClearRateDelta) ||
      band.minClearRateDelta > band.maxClearRateDelta) {
    throw new Error(`${label} must contain an ordered finite delta band`);
  }
}

function loadTargets() {
  const targets = JSON.parse(readFileSync(TARGET_PATH, 'utf8'));
  if (!targets || targets.schemaVersion !== 1) throw new Error('Unsupported campaign target schema');
  if (!Number.isInteger(targets.minimumSamplesPerScenario) || targets.minimumSamplesPerScenario < 1) {
    throw new Error('minimumSamplesPerScenario must be a positive integer');
  }
  requireRate(targets.minFirstCampHealAffordabilityBeforeSpend, 'minFirstCampHealAffordabilityBeforeSpend');
  const diversity = targets.buildDiversity || {};
  if (!Number.isFinite(diversity.minEffectiveBuildCount) || diversity.minEffectiveBuildCount < 1) {
    throw new Error('buildDiversity.minEffectiveBuildCount must be at least one');
  }
  requireRate(diversity.maxTopBuildShare, 'buildDiversity.maxTopBuildShare');
  for (const [item, minimum] of Object.entries(diversity.minItemShare || {})) {
    requireRate(minimum, `buildDiversity.minItemShare.${item}`);
  }
  for (const [stance, band] of Object.entries(targets.autoStanceMix || {})) {
    requireRate(band.min, `autoStanceMix.${stance}.min`);
    requireRate(band.max, `autoStanceMix.${stance}.max`);
    if (band.min > band.max) throw new Error(`Invalid band: autoStanceMix.${stance}`);
  }
  for (const [policy, band] of Object.entries(targets.serviceLift || {})) requireDeltaBand(band, `serviceLift.${policy}`);
  requireDeltaBand(targets.buildVsHeal, 'buildVsHeal');
  for (const [key, scenario] of Object.entries(targets.scenarios || {})) {
    for (const metric of ['reachBoss1', 'clearCycle1']) {
      requireRate(scenario[metric] && scenario[metric].min, `scenarios.${key}.${metric}.min`);
      requireRate(scenario[metric] && scenario[metric].max, `scenarios.${key}.${metric}.max`);
      if (scenario[metric].min > scenario[metric].max) throw new Error(`Invalid band: scenarios.${key}.${metric}`);
    }
    if (scenario.clearCycle2) {
      requireRate(scenario.clearCycle2.min, `scenarios.${key}.clearCycle2.min`);
      requireRate(scenario.clearCycle2.max, `scenarios.${key}.clearCycle2.max`);
      if (scenario.clearCycle2.min > scenario.clearCycle2.max) throw new Error(`Invalid band: scenarios.${key}.clearCycle2`);
    }
  }
  return targets;
}

function bestLoot(game, choices) {
  const before = loadoutValue(game.getEffectiveGearStats());
  let best = null;
  for (const item of choices) {
    const loadout = Object.assign({}, game.run.loadout, { [item.slot]:item });
    const value = loadoutValue(game.getEffectiveGearStats(loadout));
    if (!best || value > best.value) best = { item, value, improvement:value - before };
  }
  return best;
}

function settleCamp(game, campPolicy, aggregate) {
  const reward = game.enemyChar.reward + game.gearStats.rewardCoins;
  game.run.coins += reward;
  game.player.coins = game.run.coins;
  game.run.victories++;
  let choices = game.rollLootChoices(game.run.stage);
  let choice = bestLoot(game, choices);

  if (game.run.stage === 1) {
    aggregate.firstWins++;
    if (game.run.coins >= game.__campaignHealCost) aggregate.firstCampHealAffordableBeforeSpend++;
  }

  if (campPolicy === 'build') {
    for (let reroll = 0; reroll < 2 && choice && choice.improvement <= .25; reroll++) {
      const cost = game.__campaignRerollBaseCost + reroll * game.__campaignRerollStepCost;
      if (game.run.coins < cost) break;
      game.run.coins -= cost;
      aggregate.rerolls++;
      choices = game.rollLootChoices(game.run.stage);
      choice = bestLoot(game, choices);
    }
  }

  if (choice && choice.improvement > 0) {
    game.run.loadout[choice.item.slot] = choice.item;
    aggregate.lootSelections++;
    aggregate.items[choice.item.id] = (aggregate.items[choice.item.id] || 0) + 1;
    aggregate.rarities[choice.item.rarity] = (aggregate.rarities[choice.item.rarity] || 0) + 1;
  } else {
    game.run.coins += game.__campaignSalvageReward;
    aggregate.salvages++;
  }
  game.player.coins = game.run.coins;

  let campHealBonus = 0;
  if (campPolicy !== 'rest') {
    const offer = game.getCampHealOffer();
    if (offer.gain > 0 && game.run.coins >= game.__campaignHealCost) {
      game.run.coins -= game.__campaignHealCost;
      game.player.coins = game.run.coins;
      campHealBonus = offer.gain;
      aggregate.heals++;
      aggregate.healedHp += offer.gain;
    }
  }

  return { hp:game.player.hp, ultimate:game.player.ultimate, campHealBonus };
}

function createAggregate(maxStage) {
  return {
    runs:0, totalWins:0, totalRounds:0, timeouts:0, endingCoins:0,
    firstWins:0, firstCampHealAffordableBeforeSpend:0,
    heals:0, healedHp:0, rerolls:0, salvages:0, lootSelections:0,
    stageAttempts:Array(maxStage + 1).fill(0),
    stageWins:Array(maxStage + 1).fill(0),
    items:{}, rarities:{},
    boss1Entries:0, boss1Builds:{}, boss1Items:{},
    stanceRounds:{ aggression:0, technique:0, defense:0 }
  };
}

function captureBoss1Build(game, aggregate) {
  aggregate.boss1Entries++;
  const slots = ['gloves','boots','guard','charm'];
  const build = [];
  for (const slot of slots) {
    const item = game.run.loadout[slot];
    const id = item ? item.id : 'empty';
    build.push(`${slot}:${id}`);
    if (item) aggregate.boss1Items[id] = (aggregate.boss1Items[id] || 0) + 1;
  }
  const key = build.join('|');
  aggregate.boss1Builds[key] = (aggregate.boss1Builds[key] || 0) + 1;
}

function effectiveCount(counts, total) {
  if (!total) return 0;
  let entropy = 0;
  for (const count of Object.values(counts)) {
    const probability = count / total;
    if (probability > 0) entropy -= probability * Math.log(probability);
  }
  return Math.exp(entropy);
}

function runCampaign(engine, options, aggregate) {
  const game = createHeadlessDuel(engine, { seed:options.seed, stage:1 });
  game.__campaignHealCost = engine.runtime.CAMP_HEAL_COST;
  game.__campaignRerollBaseCost = engine.runtime.CAMP_REROLL_BASE_COST;
  game.__campaignRerollStepCost = engine.runtime.CAMP_REROLL_STEP_COST;
  game.__campaignSalvageReward = engine.runtime.CAMP_SALVAGE_REWARD;
  let wins = 0;

  while (game.run.stage <= options.maxStage) {
    const stage = game.run.stage;
    aggregate.stageAttempts[stage]++;
    if (stage === 6) captureBoss1Build(game, aggregate);
    const battle = playHeadlessBattle(game, options.policy, options.maxRounds);
    aggregate.totalRounds += battle.rounds;
    for (const stance of ['aggression','technique','defense']) {
      aggregate.stanceRounds[stance] += game.stats.stanceRounds[stance] || 0;
    }
    if (battle.outcome === 'timeout') aggregate.timeouts++;
    if (battle.outcome !== 'win') break;
    wins++;
    aggregate.stageWins[stage]++;
    const carry = settleCamp(game, options.camp, aggregate);
    if (stage >= options.maxStage) break;
    game.run.stage++;
    game.setupBattle(carry);
  }

  aggregate.runs++;
  aggregate.totalWins += wins;
  aggregate.endingCoins += game.run.coins;
  return {
    wins,
    stage:game.run.stage,
    coins:game.run.coins,
    loadout:Object.fromEntries(Object.entries(game.run.loadout).map(([slot, item]) => [slot, item ? `${item.id}:${item.rarity}` : '']))
  };
}

function rate(count, total) {
  const interval = wilson(count, total);
  return { count, rate:interval.rate, ci95:{ lower:interval.lower, upper:interval.upper } };
}

function summarize(policy, camp, aggregate, maxStage) {
  const funnel = [];
  for (let stage = 1; stage <= maxStage; stage++) {
    const attempts = aggregate.stageAttempts[stage];
    const wins = aggregate.stageWins[stage];
    funnel.push({
      stage,
      reached:rate(attempts, aggregate.runs),
      won:rate(wins, aggregate.runs),
      conditionalWin:rate(wins, attempts)
    });
  }
  const wins = Math.max(1, aggregate.totalWins);
  const stanceTotal = Object.values(aggregate.stanceRounds).reduce((total, count) => total + count, 0);
  const buildCounts = Object.values(aggregate.boss1Builds);
  const topBuildCount = buildCounts.length ? Math.max(...buildCounts) : 0;
  const itemShares = {};
  for (const [id, count] of Object.entries(aggregate.boss1Items)) {
    itemShares[id] = aggregate.boss1Entries ? count / aggregate.boss1Entries : 0;
  }
  return {
    policy, camp, samples:aggregate.runs,
    averageWins:aggregate.totalWins / aggregate.runs,
    averageRounds:aggregate.totalRounds / aggregate.runs,
    averageEndingCoins:aggregate.endingCoins / aggregate.runs,
    firstCampHealAffordabilityBeforeSpend:rate(aggregate.firstCampHealAffordableBeforeSpend, aggregate.firstWins),
    firstCycle:{
      reachedBoss:rate(aggregate.stageAttempts[6] || 0, aggregate.runs),
      cleared:rate(aggregate.stageWins[6] || 0, aggregate.runs)
    },
    secondCycle:{
      reachedBoss:rate(aggregate.stageAttempts[12] || 0, aggregate.runs),
      cleared:rate(aggregate.stageWins[12] || 0, aggregate.runs)
    },
    sinks:{
      healsPerWin:aggregate.heals / wins,
      healedHpPerWin:aggregate.healedHp / wins,
      rerollsPerWin:aggregate.rerolls / wins,
      salvagesPerWin:aggregate.salvages / wins,
      lootSelectionsPerWin:aggregate.lootSelections / wins
    },
    items:aggregate.items,
    rarities:aggregate.rarities,
    boss1BuildDiversity:{
      entries:aggregate.boss1Entries,
      effectiveBuildCount:effectiveCount(aggregate.boss1Builds, aggregate.boss1Entries),
      topBuildShare:aggregate.boss1Entries ? topBuildCount / aggregate.boss1Entries : 0,
      distinctBuilds:buildCounts.length,
      itemShares:itemShares
    },
    stanceMix:{
      rounds:stanceTotal,
      aggression:stanceTotal ? aggregate.stanceRounds.aggression / stanceTotal : 0,
      technique:stanceTotal ? aggregate.stanceRounds.technique / stanceTotal : 0,
      defense:stanceTotal ? aggregate.stanceRounds.defense / stanceTotal : 0
    },
    funnel
  };
}

function row(rows, policy, camp) {
  return rows.find(item => item.policy === policy && item.camp === camp);
}

function evaluateGuardrails(rows, options, targets) {
  if (options.samples < targets.minimumSamplesPerScenario) {
    return {
      applied:false, ok:true, reason:'insufficient_samples',
      requiredSamplesPerScenario:targets.minimumSamplesPerScenario,
      actualSamplesPerScenario:options.samples,
      checks:[], failures:[]
    };
  }
  const checks = [];
  const add = check => checks.push(Object.assign({}, check, { pass:Boolean(check.pass) }));
  for (const [key, band] of Object.entries(targets.scenarios)) {
    const [policy, camp] = key.split(':');
    if (!options.policies.includes(policy) || !options.camps.includes(camp)) continue;
    const current = row(rows, policy, camp);
    add({ id:`clear-cycle-1:${key}`, actual:current && current.firstCycle.cleared.rate, min:band.clearCycle1.min, max:band.clearCycle1.max,
      pass:Boolean(current) && current.firstCycle.cleared.rate >= band.clearCycle1.min && current.firstCycle.cleared.rate <= band.clearCycle1.max });
    add({ id:`reach-boss-1:${key}`, actual:current && current.firstCycle.reachedBoss.rate, min:band.reachBoss1.min, max:band.reachBoss1.max,
      pass:Boolean(current) && current.firstCycle.reachedBoss.rate >= band.reachBoss1.min && current.firstCycle.reachedBoss.rate <= band.reachBoss1.max });
    if (band.clearCycle2) {
      add({ id:`clear-cycle-2:${key}`, actual:current && current.secondCycle.cleared.rate, min:band.clearCycle2.min, max:band.clearCycle2.max,
        pass:Boolean(current) && current.secondCycle.cleared.rate >= band.clearCycle2.min && current.secondCycle.cleared.rate <= band.clearCycle2.max });
    }
  }
  for (const [policy, band] of Object.entries(targets.serviceLift)) {
    if (!options.policies.includes(policy) || !options.camps.includes('rest') || !options.camps.includes('heal')) continue;
    const rest = row(rows, policy, 'rest');
    const heal = row(rows, policy, 'heal');
    const delta = heal.firstCycle.cleared.rate - rest.firstCycle.cleared.rate;
    add({ id:`service-lift:${policy}`, delta, minDelta:band.minClearRateDelta, maxDelta:band.maxClearRateDelta,
      pass:delta >= band.minClearRateDelta && delta <= band.maxClearRateDelta });
  }
  if (options.camps.includes('heal') && options.camps.includes('build')) {
    for (const policy of options.policies) {
      const heal = row(rows, policy, 'heal');
      const build = row(rows, policy, 'build');
      const delta = build.firstCycle.cleared.rate - heal.firstCycle.cleared.rate;
      add({ id:`build-vs-heal:${policy}`, delta,
        minDelta:targets.buildVsHeal.minClearRateDelta, maxDelta:targets.buildVsHeal.maxClearRateDelta,
        pass:delta >= targets.buildVsHeal.minClearRateDelta && delta <= targets.buildVsHeal.maxClearRateDelta });
    }
  }
  for (const current of rows) {
    if (current.camp === 'rest') continue;
    const diversity = current.boss1BuildDiversity;
    add({ id:`effective-builds:${current.policy}:${current.camp}`, actual:diversity.effectiveBuildCount,
      min:targets.buildDiversity.minEffectiveBuildCount,
      pass:diversity.effectiveBuildCount >= targets.buildDiversity.minEffectiveBuildCount });
    add({ id:`top-build-share:${current.policy}:${current.camp}`, actual:diversity.topBuildShare,
      max:targets.buildDiversity.maxTopBuildShare,
      pass:diversity.topBuildShare <= targets.buildDiversity.maxTopBuildShare });
    for (const [item, minimum] of Object.entries(targets.buildDiversity.minItemShare)) {
      const actual = diversity.itemShares[item] || 0;
      add({ id:`boss1-item-share:${item}:${current.policy}:${current.camp}`, actual, min:minimum, pass:actual >= minimum });
    }
  }
  for (const current of rows.filter(item => item.policy === 'auto')) {
    for (const [stance, band] of Object.entries(targets.autoStanceMix)) {
      const actual = current.stanceMix[stance];
      add({ id:`auto-stance:${stance}:${current.camp}`, actual, min:band.min, max:band.max,
        pass:actual >= band.min && actual <= band.max });
    }
  }
  for (const current of rows) {
    add({ id:`timeouts:${current.policy}:${current.camp}`, actual:current.timeouts || 0, max:0, pass:!(current.timeouts > 0) });
  }
  for (const policy of options.policies) {
    const current = row(rows, policy, options.camps.includes('rest') ? 'rest' : options.camps[0]);
    add({ id:`first-camp-heal-affordability-before-spend:${policy}`, actual:current.firstCampHealAffordabilityBeforeSpend.rate,
      min:targets.minFirstCampHealAffordabilityBeforeSpend,
      pass:current.firstCampHealAffordabilityBeforeSpend.rate >= targets.minFirstCampHealAffordabilityBeforeSpend });
  }
  const failures = checks.filter(check => !check.pass);
  return { applied:true, ok:failures.length === 0, checks, failures };
}

function pct(value) { return `${(value * 100).toFixed(1)}%`; }

function printSummary(report) {
  console.error(`Campaign ${report.config.mode}: ${report.meta.totalRuns} exact-runtime runs, ${report.meta.totalBattles} battles, engine ${report.meta.engineHash.slice(0, 12)}`);
  for (const current of report.rows) {
    console.error(
      `  ${current.policy.padEnd(8)} + ${current.camp.padEnd(5)} ` +
      `boss ${pct(current.firstCycle.reachedBoss.rate)} clear ${pct(current.firstCycle.cleared.rate)} ` +
      `S12 ${pct(current.secondCycle.cleared.rate)} wins ${current.averageWins.toFixed(2)} ` +
      `heal-ready ${pct(current.firstCampHealAffordabilityBeforeSpend.rate)} ` +
      `builds ${current.boss1BuildDiversity.effectiveBuildCount.toFixed(1)} top ${pct(current.boss1BuildDiversity.topBuildShare)}`
    );
  }
  console.error(`  campaign guardrails: ${report.guardrails.applied ? (report.guardrails.ok ? 'PASS' : 'FAIL') : 'SKIP'} (${report.guardrails.checks.length} checks)`);
  for (const failure of report.guardrails.failures) console.error(`    ! ${failure.id}`);
  console.error(`  gate: ${report.gate.ok ? 'PASS' : 'FAIL'}`);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) { console.log(usage()); return; }
  const startedAt = Date.now();
  const engine = loadProductionEngine();
  assert.equal(engine.runtime.CAMP_REST_FLOOR, .65, 'Campaign harness must run the production rest floor');
  assert.equal(engine.runtime.CAMP_HEAL_COST, 4, 'Campaign harness must run the production heal cost');
  assert.equal(engine.runtime.CAMP_REROLL_BASE_COST, 4, 'Campaign harness must run the production reroll base cost');
  assert.equal(engine.runtime.CAMP_REROLL_STEP_COST, 3, 'Campaign harness must run the production reroll step cost');
  assert.equal(engine.runtime.CAMP_SALVAGE_REWARD, 2, 'Campaign harness must run the production salvage reward');
  const rows = [];
  let totalBattles = 0;
  let determinismFailures = 0;

  for (const policy of options.policies) {
    for (const camp of options.camps) {
      const aggregate = createAggregate(options.maxStage);
      for (let sample = 0; sample < options.samples; sample++) {
        const seed = pairedSeed(options.seed, 1, sample);
        const result = runCampaign(engine, { ...options, policy, camp, seed }, aggregate);
        if (sample === 0) {
          const replayAggregate = createAggregate(options.maxStage);
          const replay = runCampaign(engine, { ...options, policy, camp, seed }, replayAggregate);
          if (JSON.stringify(result) !== JSON.stringify(replay)) determinismFailures++;
        }
      }
      totalBattles += aggregate.stageAttempts.reduce((total, count) => total + count, 0);
      const summary = summarize(policy, camp, aggregate, options.maxStage);
      summary.timeouts = aggregate.timeouts;
      rows.push(summary);
    }
  }

  const targets = loadTargets();
  const guardrails = evaluateGuardrails(rows, options, targets);
  const failures = [];
  if (determinismFailures) failures.push(`determinism:${determinismFailures}`);
  if (rows.some(current => current.timeouts)) failures.push('timeouts');
  for (const failure of guardrails.failures) failures.push(`campaign:${failure.id}`);
  const report = {
    schemaVersion:1,
    meta:{
      generatedAt:new Date().toISOString(), elapsedMs:Date.now() - startedAt,
      engineHash:engine.engineHash, exactRuntimeMethods:true,
      totalRuns:options.samples * options.policies.length * options.camps.length,
      uniquePairedSeeds:options.samples,
      totalBattles,
      runtimeCoverage:['setupBattle','doSpin','aiTurn','resolve','postResolve','rollLootChoices','getEffectiveGearStats','getCampHealOffer']
    },
    config:{
      mode:options.mode, samplesPerScenario:options.samples, maxStage:options.maxStage,
      maxRounds:options.maxRounds, policies:options.policies, camps:options.camps, baseSeed:options.seed
    },
    rows,
    guardrails,
    gate:{ ok:failures.length === 0, failures }
  };

  if (!options.quiet) printSummary(report);
  const json = JSON.stringify(report, null, options.pretty ? 2 : 0) + '\n';
  if (options.out) writeFileSync(options.out, json);
  else if (!options.summaryOnly) process.stdout.write(json);
  if (!report.gate.ok) process.exitCode = 1;
}

main().catch(error => {
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
