(function (root) {
  'use strict';

  var SCHEMA_VERSION = 1;
  var MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
  var FUTURE_TOLERANCE_MS = 5 * 60 * 1000;
  var SLOTS = ['gloves', 'boots', 'guard', 'charm'];
  var RESOLUTIONS = { '':true, selected:true, salvaged:true };

  function own(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }

  function finiteNumber(value, fallback) {
    var parsed = Number(value);
    return isFinite(parsed) ? parsed : fallback;
  }

  function integer(value, min, max, fallback) {
    var parsed = finiteNumber(value, fallback);
    if (!isFinite(parsed)) return fallback;
    return Math.max(min, Math.min(max, Math.round(parsed)));
  }

  function findBase(id, catalog) {
    var items = Array.isArray(catalog) ? catalog : [];
    for (var i = 0; i < items.length; i++) {
      if (items[i] && items[i].id === id) return items[i];
    }
    return null;
  }

  function rarityExists(id, rarities) {
    return Boolean(id && rarities && own(rarities, id));
  }

  function itemRef(item, catalog, rarities, expectedSlot) {
    if (!item || typeof item !== 'object') return null;
    var base = findBase(String(item.id || ''), catalog);
    var rarity = String(item.rarity || '');
    if (!base || !rarityExists(rarity, rarities)) return null;
    if (expectedSlot && base.slot !== expectedSlot) return null;
    return { id:base.id, rarity:rarity };
  }

  function hydrateItem(ref, catalog, rarities, expectedSlot) {
    var normalized = itemRef(ref, catalog, rarities, expectedSlot);
    if (!normalized) return null;
    var base = findBase(normalized.id, catalog);
    var hydrated = {};
    for (var key in base) {
      if (!own(base, key)) continue;
      if (Array.isArray(base[key])) hydrated[key] = base[key].slice();
      else if (base[key] && typeof base[key] === 'object') {
        hydrated[key] = {};
        for (var child in base[key]) {
          if (own(base[key], child)) hydrated[key][child] = base[key][child];
        }
      } else hydrated[key] = base[key];
    }
    hydrated.rarity = normalized.rarity;
    return hydrated;
  }

  function normalizeLoadout(loadout, catalog, rarities) {
    var source = loadout || {};
    var out = {};
    for (var i = 0; i < SLOTS.length; i++) {
      var slot = SLOTS[i];
      out[slot] = itemRef(source[slot], catalog, rarities, slot);
    }
    return out;
  }

  function hydrateLoadout(loadout, catalog, rarities) {
    var source = loadout || {};
    var out = {};
    for (var i = 0; i < SLOTS.length; i++) {
      var slot = SLOTS[i];
      out[slot] = hydrateItem(source[slot], catalog, rarities, slot);
    }
    return out;
  }

  function normalizeRun(run, catalog, rarities) {
    var source = run || {};
    return {
      stage:integer(source.stage, 1, 999, 1),
      coins:integer(source.coins, 0, 999999, 0),
      victories:integer(source.victories, 0, 999, 0),
      loadout:normalizeLoadout(source.loadout, catalog, rarities)
    };
  }

  function normalizePlayer(player) {
    var source = player || {};
    return {
      hp:integer(source.hp, 0, 9999, 1),
      ultimate:integer(source.ultimate, 0, 100, 0)
    };
  }

  function normalizeStats(stats) {
    var source = stats || {};
    return {
      rounds:integer(source.rounds, 0, 999, 0),
      dealt:integer(source.dealt, 0, 999999, 0),
      bestHit:integer(source.bestHit, 0, 999999, 0),
      combos:integer(source.combos, 0, 999999, 0)
    };
  }

  function uint32(value, fallback) {
    var parsed = finiteNumber(value, fallback);
    if (!isFinite(parsed) || parsed < 0 || parsed > 4294967295) return fallback;
    return Math.round(parsed) >>> 0;
  }

  function baseCheckpoint(mode, run, player, catalog, rarities, now, rngState) {
    return {
      schemaVersion:SCHEMA_VERSION,
      savedAt:integer(now, 1, 9007199254740991, Date.now()),
      mode:mode,
      rngState:uint32(rngState, 0),
      run:normalizeRun(run, catalog, rarities),
      player:normalizePlayer(player),
      enteringLoot:null,
      camp:null
    };
  }

  function createBattle(run, player, catalog, rarities, now, rngState, enteringLoot) {
    var checkpoint = baseCheckpoint('battle', run, player, catalog, rarities, now, rngState);
    if (checkpoint.player.hp <= 0) checkpoint.player.hp = 1;
    var enteringRef = itemRef(enteringLoot, catalog, rarities);
    if (enteringRef) {
      var enteringBase = findBase(enteringRef.id, catalog);
      if (enteringBase && sameRef(checkpoint.run.loadout[enteringBase.slot], enteringRef)) {
        checkpoint.enteringLoot = enteringRef;
      }
    }
    return checkpoint;
  }

  function createCamp(run, player, camp, catalog, rarities, now, rngState) {
    var checkpoint = baseCheckpoint('camp', run, player, catalog, rarities, now, rngState);
    var source = camp || {};
    var pending = [];
    var rawPending = Array.isArray(source.pendingLoot) ? source.pendingLoot : [];
    for (var i = 0; i < rawPending.length && i < 3; i++) {
      var ref = itemRef(rawPending[i], catalog, rarities);
      if (ref) pending.push(ref);
    }
    var resolution = String(source.lootResolution || '');
    if (!own(RESOLUTIONS, resolution)) resolution = '';
    checkpoint.camp = {
      pendingLoot:pending,
      lastReward:integer(source.lastReward, 0, 999999, 0),
      rewardRerolls:integer(source.rewardRerolls, 0, 2, 0),
      campHealUsed:Boolean(source.campHealUsed),
      campHealBonus:integer(source.campHealBonus, 0, 9999, 0),
      lastCampHealGain:integer(source.lastCampHealGain, 0, 9999, 0),
      lootResolution:resolution,
      selectedLoot:itemRef(source.selectedLoot, catalog, rarities),
      profileTotalWins:integer(source.profileTotalWins, 0, 999999, 0),
      profileBestStage:integer(source.profileBestStage, 1, 999, 1),
      stats:normalizeStats(source.stats)
    };
    return checkpoint;
  }

  function hasUniquePendingLoot(pending) {
    if (!Array.isArray(pending) || pending.length !== 3) return false;
    var seen = {};
    for (var i = 0; i < pending.length; i++) {
      var key = pending[i].id;
      if (seen[key]) return false;
      seen[key] = true;
    }
    return true;
  }

  function sameRef(a, b) {
    return Boolean(a && b && a.id === b.id && a.rarity === b.rarity);
  }

  function plainObject(value) {
    return Boolean(value && typeof value === 'object' && !Array.isArray(value));
  }

  function exactInteger(value, min, max) {
    return typeof value === 'number' && isFinite(value) && Math.floor(value) === value && value >= min && value <= max;
  }

  function strictRef(value, catalog, rarities, expectedSlot) {
    if (!plainObject(value) || typeof value.id !== 'string' || typeof value.rarity !== 'string') return null;
    var normalized = itemRef(value, catalog, rarities, expectedSlot);
    if (!normalized || normalized.id !== value.id || normalized.rarity !== value.rarity) return null;
    return normalized;
  }

  function strictLoadout(value, catalog, rarities) {
    if (!plainObject(value)) return null;
    var out = {};
    for (var i = 0; i < SLOTS.length; i++) {
      var slot = SLOTS[i];
      if (!own(value, slot)) return null;
      if (value[slot] === null) out[slot] = null;
      else {
        out[slot] = strictRef(value[slot], catalog, rarities, slot);
        if (!out[slot]) return null;
      }
    }
    return out;
  }

  function strictStats(value) {
    if (!plainObject(value)) return null;
    var keys = ['rounds', 'dealt', 'bestHit', 'combos'];
    var max = [999, 999999, 999999, 999999];
    var out = {};
    for (var i = 0; i < keys.length; i++) {
      if (!exactInteger(value[keys[i]], 0, max[i])) return null;
      out[keys[i]] = value[keys[i]];
    }
    return out;
  }

  function normalizeParsed(value, catalog, rarities, now) {
    if (!plainObject(value)) return null;
    if (value.schemaVersion !== SCHEMA_VERSION) return null;
    if (value.mode !== 'battle' && value.mode !== 'camp') return null;
    var currentTime = now === undefined ? Date.now() : now;
    if (!exactInteger(currentTime, 1, 9007199254740991)) return null;
    if (!exactInteger(value.savedAt, 1, 9007199254740991)) return null;
    var savedAt = value.savedAt;
    if (!savedAt || savedAt > currentTime + FUTURE_TOLERANCE_MS || currentTime - savedAt > MAX_AGE_MS) return null;
    if (!exactInteger(value.rngState, 0, 4294967295)) return null;
    if (!plainObject(value.run) || !plainObject(value.player)) return null;
    if (!exactInteger(value.run.stage, 1, 999) || !exactInteger(value.run.coins, 0, 999999) || !exactInteger(value.run.victories, 0, 999)) return null;
    if (!exactInteger(value.player.hp, 1, 9999) || !exactInteger(value.player.ultimate, 0, 100)) return null;
    if (value.mode === 'battle' && value.run.victories !== value.run.stage - 1) return null;
    if (value.mode === 'camp' && value.run.victories !== value.run.stage) return null;
    var loadout = strictLoadout(value.run.loadout, catalog, rarities);
    if (!loadout) return null;
    var checkpoint = {
      schemaVersion:SCHEMA_VERSION,
      savedAt:savedAt,
      mode:value.mode,
      rngState:value.rngState,
      run:{
        stage:value.run.stage,
        coins:value.run.coins,
        victories:value.run.victories,
        loadout:loadout
      },
      player:{ hp:value.player.hp, ultimate:value.player.ultimate },
      enteringLoot:null,
      camp:null
    };
    if (value.mode === 'battle') {
      if (value.camp !== null) return null;
      if (value.enteringLoot !== undefined && value.enteringLoot !== null) {
        var enteringLoot = strictRef(value.enteringLoot, catalog, rarities);
        if (!enteringLoot) return null;
        var enteringBase = findBase(enteringLoot.id, catalog);
        if (!enteringBase || !sameRef(loadout[enteringBase.slot], enteringLoot)) return null;
        checkpoint.enteringLoot = enteringLoot;
      }
      return checkpoint;
    }

    if (value.enteringLoot !== undefined && value.enteringLoot !== null) return null;

    var camp = value.camp;
    if (!plainObject(camp) || !Array.isArray(camp.pendingLoot) || camp.pendingLoot.length !== 3) return null;
    var pendingLoot = [];
    for (var p = 0; p < camp.pendingLoot.length; p++) {
      var pendingRef = strictRef(camp.pendingLoot[p], catalog, rarities);
      if (!pendingRef) return null;
      pendingLoot.push(pendingRef);
    }
    if (!hasUniquePendingLoot(pendingLoot)) return null;
    if (!exactInteger(camp.lastReward, 0, 999999) || !exactInteger(camp.rewardRerolls, 0, 2)) return null;
    if (typeof camp.campHealUsed !== 'boolean') return null;
    if (!exactInteger(camp.campHealBonus, 0, 9999) || !exactInteger(camp.lastCampHealGain, 0, 9999)) return null;
    if (typeof camp.lootResolution !== 'string' || !own(RESOLUTIONS, camp.lootResolution)) return null;
    if (!exactInteger(camp.profileTotalWins, 0, 999999) || !exactInteger(camp.profileBestStage, 1, 999)) return null;
    var stats = strictStats(camp.stats);
    if (!stats) return null;
    var selectedLoot = camp.selectedLoot === null ? null : strictRef(camp.selectedLoot, catalog, rarities);
    if (camp.selectedLoot !== null && !selectedLoot) return null;
    checkpoint.camp = {
      pendingLoot:pendingLoot,
      lastReward:camp.lastReward,
      rewardRerolls:camp.rewardRerolls,
      campHealUsed:camp.campHealUsed,
      campHealBonus:camp.campHealBonus,
      lastCampHealGain:camp.lastCampHealGain,
      lootResolution:camp.lootResolution,
      selectedLoot:selectedLoot,
      profileTotalWins:camp.profileTotalWins,
      profileBestStage:camp.profileBestStage,
      stats:stats
    };
    if (checkpoint.camp.lootResolution === 'selected') {
      if (!checkpoint.camp.selectedLoot) return null;
      var selectedWasOffered = false;
      for (var s = 0; s < pendingLoot.length; s++) {
        if (sameRef(pendingLoot[s], checkpoint.camp.selectedLoot)) selectedWasOffered = true;
      }
      if (!selectedWasOffered) return null;
      var selectedBase = findBase(checkpoint.camp.selectedLoot.id, catalog);
      var equipped = checkpoint.run.loadout[selectedBase.slot];
      if (!sameRef(equipped, checkpoint.camp.selectedLoot)) return null;
    } else if (checkpoint.camp.selectedLoot) return null;
    if (checkpoint.camp.lootResolution === '' && checkpoint.camp.campHealUsed) return null;
    if (!checkpoint.camp.campHealUsed && (checkpoint.camp.campHealBonus !== 0 || checkpoint.camp.lastCampHealGain !== 0)) return null;
    if (checkpoint.camp.campHealUsed && checkpoint.camp.campHealBonus !== checkpoint.camp.lastCampHealGain) return null;
    return checkpoint;
  }

  function parse(raw, catalog, rarities, now) {
    if (!raw) return null;
    try {
      var value = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return normalizeParsed(value, catalog, rarities, now);
    } catch (_) {
      return null;
    }
  }

  function serialize(checkpoint) {
    try { return JSON.stringify(checkpoint); } catch (_) { return ''; }
  }

  function createStore(storage, key, catalog, rarities, clock) {
    var cached = '';
    var issue = '';
    var now = typeof clock === 'function' ? clock : function() { return Date.now(); };

    function removeStale(nextIssue) {
      cached = '';
      issue = nextIssue || '';
      try { storage.removeItem(key); } catch (_) { if (!issue) issue = 'clear'; }
    }

    return {
      load:function() {
        issue = '';
        var raw;
        try { raw = storage.getItem(key); }
        catch (_) { issue = 'read'; return null; }
        if (!raw) { cached = ''; return null; }
        var record = parse(raw, catalog, rarities, now());
        if (!record) { removeStale('invalid'); return null; }
        cached = serialize(record);
        return record;
      },
      commit:function(record) {
        issue = '';
        var canonical = parse(record, catalog, rarities, now());
        var encoded = canonical ? serialize(canonical) : '';
        if (!encoded) { removeStale('invalid'); return false; }
        try {
          storage.setItem(key, encoded);
          cached = encoded;
          return true;
        } catch (_) {
          removeStale('write');
          return false;
        }
      },
      flush:function() {
        if (!cached) return true;
        try { storage.setItem(key, cached); return true; }
        catch (_) { issue = 'write'; return false; }
      },
      clear:function() { removeStale(''); return issue === ''; },
      issue:function() { return issue; },
      serialized:function() { return cached; }
    };
  }

  function hydrate(checkpoint, catalog, rarities) {
    var normalized = parse(checkpoint, catalog, rarities, checkpoint && checkpoint.savedAt);
    if (!normalized) return null;
    var run = {
      stage:normalized.run.stage,
      coins:normalized.run.coins,
      victories:normalized.run.victories,
      lootChosen:Boolean(normalized.camp && normalized.camp.lootResolution),
      started:true,
      loadout:hydrateLoadout(normalized.run.loadout, catalog, rarities)
    };
    var result = {
      mode:normalized.mode,
      savedAt:normalized.savedAt,
      rngState:normalized.rngState,
      run:run,
      player:{ hp:normalized.player.hp, ultimate:normalized.player.ultimate },
      enteringLoot:hydrateItem(normalized.enteringLoot, catalog, rarities),
      camp:null
    };
    if (normalized.camp) {
      result.camp = {
        pendingLoot:normalized.camp.pendingLoot.map(function(ref) {
          return hydrateItem(ref, catalog, rarities);
        }),
        lastReward:normalized.camp.lastReward,
        rewardRerolls:normalized.camp.rewardRerolls,
        campHealUsed:normalized.camp.campHealUsed,
        campHealBonus:normalized.camp.campHealBonus,
        lastCampHealGain:normalized.camp.lastCampHealGain,
        lootResolution:normalized.camp.lootResolution,
        selectedLoot:hydrateItem(normalized.camp.selectedLoot, catalog, rarities),
        profileTotalWins:normalized.camp.profileTotalWins,
        profileBestStage:normalized.camp.profileBestStage,
        stats:normalizeStats(normalized.camp.stats)
      };
    }
    return result;
  }

  root.SpinFighterRunCheckpoint = {
    schemaVersion:SCHEMA_VERSION,
    maxAgeMs:MAX_AGE_MS,
    createBattle:createBattle,
    createCamp:createCamp,
    createStore:createStore,
    parse:parse,
    serialize:serialize,
    hydrate:hydrate
  };
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this));
