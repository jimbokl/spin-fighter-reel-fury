#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
import { evaluateProductionGuardrails, loadBalanceTargets } from './balance-guardrails.mjs';
import {
  POLICIES,
  loadProductionEngine,
  pairedSeed,
  runDuel,
  runParityChecks,
  wilson
} from './balance-engine.mjs';

const MODES = {
  smoke:{ samples:600, stages:[1,2,3,4,5,6], maxRounds:60 },
  nightly:{ samples:5000, stages:Array.from({ length:24 }, (_, index) => index + 1), maxRounds:80 }
};

function usage() {
  return `Usage: node scripts/balance-sim.mjs [options]

Options:
  --mode smoke|nightly       Preset (default: smoke)
  --samples N                Seeds per stage, shared across policies
  --stages 1-6,12,18-24      Stage list/ranges
  --policies auto,novice,forecast
  --seed N                   Base uint32 seed (default: 12648430)
  --max-rounds N             Mechanical timeout (preset default)
  --out FILE                 Write JSON report to FILE (JSON is stdout otherwise)
  --pretty                    Pretty-print JSON
  --summary-only              Print the human summary without emitting JSON
  --quiet                     Suppress human summary on stderr
  --help                      Show this message
`;
}

function parsePositiveInt(value, option) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) throw new Error(`${option} requires a positive integer`);
  return parsed;
}

function parseStages(value) {
  const stages = new Set();
  for (const token of String(value).split(',')) {
    const part = token.trim();
    if (!part) continue;
    const range = /^(\d+)-(\d+)$/.exec(part);
    if (range) {
      const start = parsePositiveInt(range[1], '--stages');
      const end = parsePositiveInt(range[2], '--stages');
      if (end < start) throw new Error(`Invalid descending stage range: ${part}`);
      for (let stage = start; stage <= end; stage++) stages.add(stage);
    } else stages.add(parsePositiveInt(part, '--stages'));
  }
  if (!stages.size) throw new Error('--stages did not contain any stages');
  return [...stages].sort((left, right) => left - right);
}

function parseArgs(argv) {
  const options = {
    mode:'smoke', samples:null, stages:null, policies:Object.keys(POLICIES),
    seed:0xC0FFEE, maxRounds:null, out:'', pretty:false, summaryOnly:false, quiet:false
  };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    const next = () => {
      if (index + 1 >= argv.length) throw new Error(`${arg} requires a value`);
      return argv[++index];
    };
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--mode') options.mode = next();
    else if (arg === '--samples') options.samples = parsePositiveInt(next(), '--samples');
    else if (arg === '--stages') options.stages = parseStages(next());
    else if (arg === '--policies') options.policies = next().split(',').map(value => value.trim()).filter(Boolean);
    else if (arg === '--seed') options.seed = Number(next()) >>> 0;
    else if (arg === '--max-rounds') options.maxRounds = parsePositiveInt(next(), '--max-rounds');
    else if (arg === '--out') options.out = next();
    else if (arg === '--pretty') options.pretty = true;
    else if (arg === '--summary-only' || arg === '--no-json') options.summaryOnly = true;
    else if (arg === '--quiet') options.quiet = true;
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (!MODES[options.mode]) throw new Error(`Unknown mode: ${options.mode}`);
  for (const policy of options.policies) {
    if (!POLICIES[policy]) throw new Error(`Unknown policy: ${policy}`);
  }
  if (!options.policies.length) throw new Error('At least one policy is required');
  if (options.summaryOnly && options.out) throw new Error('--summary-only cannot be combined with --out');
  const preset = MODES[options.mode];
  options.samples ??= preset.samples;
  options.stages ??= preset.stages;
  options.maxRounds ??= preset.maxRounds;
  return options;
}

function emptyAccumulator() {
  return {
    wins:0, losses:0, draws:0, timeouts:0, rounds:0,
    playerHp:0, enemyHp:0, nudges:0, ultUses:0, skullSelfDamage:0
  };
}

function addResult(accumulator, result) {
  if (result.outcome === 'win') accumulator.wins++;
  else if (result.outcome === 'draw') accumulator.draws++;
  else if (result.outcome === 'timeout') accumulator.timeouts++;
  else accumulator.losses++;
  accumulator.rounds += result.rounds;
  accumulator.playerHp += result.playerHp;
  accumulator.enemyHp += result.enemyHp;
  accumulator.nudges += result.nudges;
  accumulator.ultUses += result.ultUses;
  accumulator.skullSelfDamage += result.skullSelfDamage;
}

function metric(successes, total) {
  const interval = wilson(successes, total);
  return {
    count:successes,
    rate:interval.rate,
    ci95:{ lower:interval.lower, upper:interval.upper }
  };
}

function summarize(stage, policy, accumulator, samples) {
  return {
    stage,
    policy,
    samples,
    wins:metric(accumulator.wins, samples),
    losses:metric(accumulator.losses, samples),
    draws:metric(accumulator.draws, samples),
    timeouts:metric(accumulator.timeouts, samples),
    averages:{
      rounds:accumulator.rounds / samples,
      playerHp:accumulator.playerHp / samples,
      enemyHp:accumulator.enemyHp / samples,
      nudges:accumulator.nudges / samples,
      ultUses:accumulator.ultUses / samples,
      skullSelfDamage:accumulator.skullSelfDamage / samples
    }
  };
}

function diagnostics(rows, policies, stages) {
  const notes = [];
  for (const policy of policies) {
    const ordered = stages.map(stage => rows.find(row => row.policy === policy && row.stage === stage)).filter(Boolean);
    for (let index = 1; index < ordered.length; index++) {
      const previous = ordered[index - 1];
      const current = ordered[index];
      const delta = current.wins.rate - previous.wins.rate;
      if (delta > .05) notes.push({
        kind:'difficulty_reversal', policy, fromStage:previous.stage, toStage:current.stage, delta
      });
    }
  }
  for (const stage of stages) {
    const auto = rows.find(row => row.stage === stage && row.policy === 'auto');
    const forecast = rows.find(row => row.stage === stage && row.policy === 'forecast');
    if (auto && forecast && forecast.wins.rate - auto.wins.rate > .30) notes.push({
      kind:'policy_skill_gap', stage, delta:forecast.wins.rate - auto.wins.rate
    });
    for (const row of rows.filter(item => item.stage === stage)) {
      if (row.draws.rate > .03) notes.push({ kind:'high_draw_rate', stage, policy:row.policy, rate:row.draws.rate });
    }
  }
  return notes;
}

function humanPercent(value) {
  return `${(value * 100).toFixed(1)}%`;
}

function printSummary(report) {
  console.error(`Balance ${report.config.mode}: ${report.meta.totalFights} exact-runtime fights, engine ${report.meta.engineHash.slice(0, 12)}`);
  for (const row of report.rows) {
    console.error(
      `  S${row.stage} ${row.policy.padEnd(8)} win ${humanPercent(row.wins.rate)}` +
      ` [${humanPercent(row.wins.ci95.lower)}, ${humanPercent(row.wins.ci95.upper)}]` +
      ` draw ${humanPercent(row.draws.rate)} rounds ${row.averages.rounds.toFixed(1)}`
    );
  }
  if (report.diagnostics.length) console.error(`  diagnostics: ${report.diagnostics.length} non-gating observations`);
  if (report.productionGuardrails.applied) {
    console.error(
      `  production guardrails: ${report.productionGuardrails.ok ? 'PASS' : 'FAIL'}` +
      ` (${report.productionGuardrails.checks.length} checks)`
    );
    for (const failure of report.productionGuardrails.failures) console.error(`    ! ${failure.id}`);
  } else {
    console.error(
      `  production guardrails: SKIP (${report.productionGuardrails.reason}; ` +
      `${report.productionGuardrails.actualSamplesPerStage}/${report.productionGuardrails.requiredSamplesPerStage} samples)`
    );
  }
  console.error(`  gate: ${report.gate.ok ? 'PASS' : 'FAIL'}`);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(usage());
    return;
  }

  const startedAt = Date.now();
  const engine = loadProductionEngine();
  const parity = runParityChecks(engine);
  const rows = [];
  let totalTimeouts = 0;
  let determinismFailures = 0;

  for (const stage of options.stages) {
    for (const policy of options.policies) {
      const accumulator = emptyAccumulator();
      for (let sample = 0; sample < options.samples; sample++) {
        const seed = pairedSeed(options.seed, stage, sample);
        const result = runDuel(engine, { stage, policy, seed, maxRounds:options.maxRounds });
        addResult(accumulator, result);
        if (result.outcome === 'timeout') totalTimeouts++;
        if (sample === 0) {
          const replay = runDuel(engine, { stage, policy, seed, maxRounds:options.maxRounds });
          if (JSON.stringify(result) !== JSON.stringify(replay)) determinismFailures++;
        }
      }
      rows.push(summarize(stage, policy, accumulator, options.samples));
    }
  }

  const totalFights = options.samples * options.stages.length * options.policies.length;
  const targets = loadBalanceTargets();
  const productionGuardrails = evaluateProductionGuardrails(rows, {
    samplesPerStage:options.samples,
    stages:options.stages,
    policies:options.policies
  }, targets);
  const gateFailures = [];
  if (!parity.ok) gateFailures.push('runtime_parity');
  if (determinismFailures) gateFailures.push(`determinism:${determinismFailures}`);
  if (totalTimeouts) gateFailures.push(`timeouts:${totalTimeouts}`);
  for (const failure of productionGuardrails.failures) gateFailures.push(`production:${failure.id}`);
  const report = {
    schemaVersion:2,
    meta:{
      generatedAt:new Date().toISOString(),
      elapsedMs:Date.now() - startedAt,
      engineHash:engine.engineHash,
      engineSource:'index.html#game-engine',
      exactRuntimeMethods:true,
      runtimeMethodCoverage:[
        'setupBattle','getEnemyForStage','createFighter','doSpin','aiTurn',
        'forecastExchange','doNudge','activateUltimate','resolve','calcDamage',
        'applyDamage','applySymbolEffects','postResolve'
      ],
      scenario:'fresh-duel-no-carry-no-loot-no-camp',
      totalFights,
      uniquePairedSeeds:options.samples * options.stages.length
    },
    config:{
      mode:options.mode,
      baseSeed:options.seed,
      samplesPerStage:options.samples,
      stages:options.stages,
      policies:options.policies,
      maxRounds:options.maxRounds
    },
    parity,
    rows,
    diagnostics:diagnostics(rows, options.policies, options.stages),
    diagnosticsAreGating:false,
    productionGuardrails:{
      source:'scripts/balance-targets.json',
      calibration:targets.calibration,
      ...productionGuardrails
    },
    gate:{ ok:gateFailures.length === 0, failures:gateFailures }
  };

  if (!options.quiet) printSummary(report);
  if (!options.summaryOnly) {
    const json = JSON.stringify(report, null, options.pretty ? 2 : 0) + '\n';
    if (options.out) writeFileSync(options.out, json);
    else process.stdout.write(json);
  }
  if (!report.gate.ok) process.exitCode = 1;
}

main().catch(error => {
  console.error(`Balance simulation failed: ${error && error.stack ? error.stack : error}`);
  process.exitCode = 1;
});
