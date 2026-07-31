#!/usr/bin/env node
import { loadProductionEngine, runParityChecks } from './balance-engine.mjs';

try {
  const engine = loadProductionEngine();
  const result = runParityChecks(engine);
  console.log(`Balance runtime parity: ${result.checks.length}/${result.checks.length} checks passed`);
  console.log(`Engine SHA-256: ${result.engineHash}`);
  for (const check of result.checks) console.log(`  ✓ ${check}`);
} catch (error) {
  console.error(`Balance runtime parity failed: ${error && error.stack ? error.stack : error}`);
  process.exitCode = 1;
}
