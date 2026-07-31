import { readFileSync } from 'node:fs';

export const DEFAULT_BALANCE_TARGETS = new URL('./balance-targets.json', import.meta.url);

function requireRate(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
    throw new Error(`${label} must be a finite rate between 0 and 1`);
  }
}

function validateTargets(targets) {
  if (!targets || targets.schemaVersion !== 1) throw new Error('Unsupported balance target schema');
  if (!Number.isInteger(targets.minimumSamplesPerStage) || targets.minimumSamplesPerStage < 1) {
    throw new Error('minimumSamplesPerStage must be a positive integer');
  }
  requireRate(targets.maxDrawRate, 'maxDrawRate');
  if (typeof targets.maxAverageRounds !== 'number' || targets.maxAverageRounds <= 0) {
    throw new Error('maxAverageRounds must be positive');
  }
  requireRate(targets.monotonic.maxWinRateIncrease, 'monotonic.maxWinRateIncrease');
  for (const [policy, stages] of Object.entries(targets.winRateBands)) {
    for (const [stage, band] of Object.entries(stages)) {
      requireRate(band.min, `winRateBands.${policy}.${stage}.min`);
      requireRate(band.max, `winRateBands.${policy}.${stage}.max`);
      requireRate(band.baseline, `winRateBands.${policy}.${stage}.baseline`);
      if (band.min > band.max || band.baseline < band.min || band.baseline > band.max) {
        throw new Error(`Invalid win-rate band for ${policy} stage ${stage}`);
      }
    }
  }
  return targets;
}

export function loadBalanceTargets(source = DEFAULT_BALANCE_TARGETS) {
  return validateTargets(JSON.parse(readFileSync(source, 'utf8')));
}

function rowKey(policy, stage) {
  return `${policy}:${Number(stage)}`;
}

export function evaluateProductionGuardrails(rows, config, targets) {
  const requiredSamples = targets.minimumSamplesPerStage;
  if (config.samplesPerStage < requiredSamples) {
    return {
      ok:true,
      applied:false,
      reason:'insufficient_samples',
      requiredSamplesPerStage:requiredSamples,
      actualSamplesPerStage:config.samplesPerStage,
      checks:[],
      failures:[],
      skipped:[]
    };
  }

  const byKey = new Map(rows.map(row => [rowKey(row.policy, row.stage), row]));
  const selectedStages = new Set(config.stages.map(Number));
  const selectedPolicies = new Set(config.policies);
  const checks = [];
  const skipped = [];
  const add = check => checks.push({ ...check, pass:Boolean(check.pass) });

  for (const [policy, stages] of Object.entries(targets.winRateBands)) {
    for (const [stageText, band] of Object.entries(stages)) {
      const stage = Number(stageText);
      if (!selectedPolicies.has(policy) || !selectedStages.has(stage)) {
        skipped.push({ kind:'win_rate_band', policy, stage, reason:'not_selected' });
        continue;
      }
      const row = byKey.get(rowKey(policy, stage));
      if (!row) {
        add({ id:`win-rate:${policy}:s${stage}`, kind:'win_rate_band', policy, stage, pass:false, reason:'missing_row' });
        continue;
      }
      const actual = row.wins.rate;
      add({
        id:`win-rate:${policy}:s${stage}`,
        kind:'win_rate_band',
        policy,
        stage,
        actual,
        min:band.min,
        max:band.max,
        baseline:band.baseline,
        pass:actual >= band.min && actual <= band.max
      });
    }
  }

  for (const row of rows) {
    add({
      id:`draw-rate:${row.policy}:s${row.stage}`,
      kind:'max_draw_rate',
      policy:row.policy,
      stage:row.stage,
      actual:row.draws.rate,
      max:targets.maxDrawRate,
      pass:row.draws.rate <= targets.maxDrawRate
    });
    add({
      id:`avg-rounds:${row.policy}:s${row.stage}`,
      kind:'max_average_rounds',
      policy:row.policy,
      stage:row.stage,
      actual:row.averages.rounds,
      max:targets.maxAverageRounds,
      pass:row.averages.rounds <= targets.maxAverageRounds
    });
  }

  const monotonicStages = targets.monotonic.stages.map(Number);
  for (const policy of targets.monotonic.policies) {
    for (let index = 1; index < monotonicStages.length; index++) {
      const fromStage = monotonicStages[index - 1];
      const toStage = monotonicStages[index];
      if (!selectedPolicies.has(policy) || !selectedStages.has(fromStage) || !selectedStages.has(toStage)) {
        skipped.push({ kind:'monotonic_win_rate', policy, fromStage, toStage, reason:'not_selected' });
        continue;
      }
      const previous = byKey.get(rowKey(policy, fromStage));
      const current = byKey.get(rowKey(policy, toStage));
      if (!previous || !current) {
        add({
          id:`monotonic:${policy}:s${fromStage}-s${toStage}`,
          kind:'monotonic_win_rate',
          policy,
          fromStage,
          toStage,
          pass:false,
          reason:'missing_row'
        });
        continue;
      }
      const delta = current.wins.rate - previous.wins.rate;
      const tolerance = targets.monotonic.maxWinRateIncrease;
      add({
        id:`monotonic:${policy}:s${fromStage}-s${toStage}`,
        kind:'monotonic_win_rate',
        policy,
        fromStage,
        toStage,
        delta,
        maxIncrease:tolerance,
        pass:delta <= tolerance + Number.EPSILON
      });
    }
  }

  const failures = checks.filter(check => !check.pass);
  return {
    ok:failures.length === 0,
    applied:true,
    targetSchemaVersion:targets.schemaVersion,
    requiredSamplesPerStage:requiredSamples,
    checks,
    failures,
    skipped
  };
}
