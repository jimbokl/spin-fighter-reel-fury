(function (root) {
  'use strict';

  function number(value, fallback) {
    var parsed = Number(value);
    return isFinite(parsed) ? parsed : fallback;
  }

  function integer(value, minimum, maximum, fallback) {
    return Math.max(minimum, Math.min(maximum, Math.round(number(value, fallback))));
  }

  function normalizeProfile(saved) {
    var source = saved && typeof saved === 'object' ? saved : {};
    var totalWins = integer(source.totalWins, 0, 999999, 0);
    var totalRuns = integer(source.totalRuns, 0, 999999, 0);
    var seenGuide = source.seenGuide === true;
    var schemaVersion = integer(source.schemaVersion, 0, 99, 0);
    var hasHistory = totalRuns > 0 || totalWins > 0;
    var bestStage = hasHistory ? integer(source.bestStage, 1, 999, 1) : 0;
    var migratedCoach = schemaVersion > 0 && schemaVersion < 3 && (hasHistory || seenGuide);

    return {
      schemaVersion:3,
      bestStage:bestStage,
      totalWins:totalWins,
      totalRuns:totalRuns,
      seenGuide:seenGuide,
      firstFightCoachDone:source.firstFightCoachDone === true || migratedCoach
    };
  }

  function runProgress(stage) {
    var absoluteStage = integer(stage, 1, 999, 1);
    var encounter = ((absoluteStage - 1) % 6) + 1;
    var cycle = Math.floor((absoluteStage - 1) / 6) + 1;
    return {
      stage:absoluteStage,
      encounter:encounter,
      cycle:cycle,
      boss:encounter === 6,
      cleared:encounter === 6,
      winsUntilBoss:6 - encounter,
      nextEncounter:encounter === 6 ? 1 : encounter + 1,
      nextCycle:encounter === 6 ? cycle + 1 : cycle
    };
  }

  function firstFightCoachStep(active, phase, round, nudges, holdsSet) {
    if (!active || integer(round, 1, 999, 1) !== 1) return 0;
    if (phase === 'prepare' || phase === 'spin') return 1;
    if (phase === 'correction') {
      return number(nudges, 0) > 0 || number(holdsSet, 0) > 0 ? 3 : 2;
    }
    if (phase === 'resolve') return 3;
    return 0;
  }

  root.SpinFighterProductFlow = {
    normalizeProfile:normalizeProfile,
    runProgress:runProgress,
    firstFightCoachStep:firstFightCoachStep
  };
})(typeof window !== 'undefined' ? window : globalThis);
