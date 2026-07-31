import assert from 'node:assert/strict';

await import('../public/product-flow.js');

const flow = globalThis.SpinFighterProductFlow;
assert.ok(flow, 'SpinFighterProductFlow was not attached to globalThis');

assert.deepEqual(flow.normalizeProfile(null), {
  schemaVersion:3,
  bestStage:0,
  totalWins:0,
  totalRuns:0,
  seenGuide:false,
  firstFightCoachDone:false
});

assert.deepEqual(flow.normalizeProfile({
  schemaVersion:2,
  bestStage:4,
  totalWins:3,
  totalRuns:1,
  seenGuide:false
}), {
  schemaVersion:3,
  bestStage:4,
  totalWins:3,
  totalRuns:1,
  seenGuide:false,
  firstFightCoachDone:true
}, 'Existing players must not be surprised by the new first-fight coach');

assert.equal(flow.normalizeProfile({ schemaVersion:2, bestStage:1 }).bestStage, 0, 'Fresh profiles must not claim a record');
assert.equal(flow.runProgress(1).encounter, 1);
assert.equal(flow.runProgress(6).boss, true);
assert.equal(flow.runProgress(6).nextCycle, 2);
assert.equal(flow.runProgress(7).encounter, 1);
assert.equal(flow.runProgress(7).cycle, 2);

assert.equal(flow.firstFightCoachStep(true, 'prepare', 1, 0, 0), 1);
assert.equal(flow.firstFightCoachStep(true, 'spin', 1, 0, 0), 1);
assert.equal(flow.firstFightCoachStep(true, 'correction', 1, 0, 0), 2);
assert.equal(flow.firstFightCoachStep(true, 'correction', 1, 1, 0), 3);
assert.equal(flow.firstFightCoachStep(true, 'correction', 1, 0, 1), 3);
assert.equal(flow.firstFightCoachStep(true, 'resolve', 1, 0, 0), 3);
assert.equal(flow.firstFightCoachStep(true, 'prepare', 2, 0, 0), 0);
assert.equal(flow.firstFightCoachStep(false, 'prepare', 1, 0, 0), 0);

console.log('Product flow verified: profile migration, six-fight route, and contextual coach state.');
