(function (root) {
  'use strict';

  var SLOT_ORDER = ['gloves', 'boots', 'guard', 'charm'];
  var PERCENT_KEYS = {
    damageBonus:true,
    heavyBonus:true,
    guardAbsorption:true,
    ultBonus:true
  };
  var STAT_META = [
    { key:'maxHp', label:'Макс. HP', suffix:' HP' },
    { key:'maxGuard', label:'Макс. Guard', suffix:' Guard' },
    { key:'guardAbsorption', label:'Поглощение гварда', percent:true },
    { key:'damageBonus', label:'Общий урон', percent:true },
    { key:'heavyBonus', label:'Hook / Uppercut', percent:true },
    { key:'guardDamage', label:'Урон гварду', suffix:'' },
    { key:'startFocus', label:'Стартовый Focus', suffix:' Focus' },
    { key:'maxFocus', label:'Макс. Focus', suffix:' Focus' },
    { key:'startUlt', label:'Стартовая ULT', suffix:' ULT' },
    { key:'ultBonus', label:'Сила REEL FURY', percent:true },
    { key:'rewardCoins', label:'Монеты за победу', suffix:' 🪙' },
    { key:'coinUltBonus', label:'ULT с Coin', suffix:' ULT' },
    { key:'healAfterFight', label:'Лечение между боями', suffix:' HP' },
    { key:'nudgeCost', label:'Стоимость первого нуджа', suffix:' Focus', lowerIsBetter:true }
  ];

  function own(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }

  function number(value, fallback) {
    var parsed = Number(value);
    return isFinite(parsed) ? parsed : (fallback === undefined ? 0 : fallback);
  }

  function count(value) {
    return Math.max(0, Math.round(number(value, 0)));
  }

  function cloneLoadout(loadout) {
    var clone = {};
    var source = loadout || {};
    for (var key in source) {
      if (own(source, key)) clone[key] = source[key];
    }
    return clone;
  }

  function getGearStats(loadout, rarities) {
    var out = {
      damageBonus:0,
      heavyBonus:0,
      guardDamage:0,
      maxHp:0,
      maxGuard:0,
      guardAbsorption:0,
      startFocus:0,
      maxFocus:0,
      startUlt:0,
      ultBonus:0,
      rewardCoins:0,
      coinUltBonus:0,
      healAfterFight:0,
      nudgeDiscount:0
    };
    var source = loadout || {};
    var rarityMap = rarities || {};

    for (var i = 0; i < SLOT_ORDER.length; i++) {
      var item = source[SLOT_ORDER[i]];
      if (!item) continue;
      var rarity = rarityMap[item.rarity] || rarityMap.common || { mult:1 };
      var multiplier = number(rarity.mult, 1);
      var mods = item.mods || {};
      for (var key in mods) {
        if (own(mods, key) && own(out, key)) out[key] += number(mods[key], 0) * multiplier;
      }
    }

    // Keep these transforms in lockstep with Game#getGearStats in index.html.
    out.damageBonus = Math.min(.25, out.damageBonus);
    out.maxHp = Math.min(30, Math.round(out.maxHp));
    out.maxGuard = Math.min(25, Math.round(out.maxGuard));
    out.guardAbsorption = Math.min(.12, out.guardAbsorption);
    out.maxFocus = Math.min(1, Math.round(out.maxFocus));
    out.startFocus = Math.round(out.startFocus);
    out.startUlt = Math.min(30, Math.round(out.startUlt));
    out.ultBonus = Math.min(.25, out.ultBonus);
    out.rewardCoins = Math.round(out.rewardCoins);
    out.coinUltBonus = Math.min(6, Math.round(out.coinUltBonus));
    out.healAfterFight = Math.round(out.healAfterFight);
    out.nudgeCost = Math.max(1, 2 - Math.floor(out.nudgeDiscount));
    return out;
  }

  function getEffectiveGearStats(loadout, rarities, baseChar) {
    var gear = getGearStats(loadout, rarities);
    var character = baseChar || {};
    var maxFocus = Math.min(6, (number(character.focusMax, 5) || 5) + gear.maxFocus);
    var startFocus = Math.min(maxFocus, (number(character.focusStart, 2) || 2) + gear.startFocus);

    return {
      damageBonus:gear.damageBonus,
      heavyBonus:gear.heavyBonus,
      guardDamage:gear.guardDamage,
      maxHp:number(character.hp, 0) + gear.maxHp,
      maxGuard:number(character.guard, 0) + gear.maxGuard,
      guardAbsorption:Math.min(.67, .55 + gear.guardAbsorption),
      startFocus:startFocus,
      maxFocus:maxFocus,
      startUlt:gear.startUlt,
      ultBonus:gear.ultBonus,
      rewardCoins:gear.rewardCoins,
      coinUltBonus:gear.coinUltBonus,
      healAfterFight:gear.healAfterFight,
      nudgeCost:gear.nudgeCost
    };
  }

  function rounded(value, digits) {
    var power = Math.pow(10, digits || 0);
    var result = Math.round(value * power) / power;
    return result === 0 ? 0 : result;
  }

  function displayNumber(value) {
    var result = rounded(value, 2);
    return String(result);
  }

  function deltaText(meta, delta) {
    var displayed = meta.percent || PERCENT_KEYS[meta.key]
      ? displayNumber(Math.abs(delta) * 100) + '%'
      : displayNumber(Math.abs(delta)) + (meta.suffix || '');
    return (delta > 0 ? '+' : '−') + displayed;
  }

  function compareLoot(item, loadout, rarities, baseChar, slotNames) {
    if (!item || !item.slot) {
      return {
        status:'invalid',
        currentItem:null,
        slot:null,
        slotName:'',
        deltas:[],
        accessibleSummary:'Трофей недоступен для сравнения.'
      };
    }

    var source = loadout || {};
    var currentItem = source[item.slot] || null;
    var candidateLoadout = cloneLoadout(source);
    candidateLoadout[item.slot] = item;
    var before = getEffectiveGearStats(source, rarities, baseChar);
    var after = getEffectiveGearStats(candidateLoadout, rarities, baseChar);
    var deltas = [];
    var positiveCount = 0;
    var negativeCount = 0;

    for (var i = 0; i < STAT_META.length; i++) {
      var meta = STAT_META[i];
      var rawDelta = number(after[meta.key], 0) - number(before[meta.key], 0);
      if (Math.abs(rawDelta) < 1e-9) continue;
      var delta = rounded(rawDelta, 6);
      var positive = meta.lowerIsBetter ? delta < 0 : delta > 0;
      var tone = positive ? 'positive' : 'negative';
      if (positive) positiveCount++;
      else negativeCount++;
      deltas.push({
        key:meta.key,
        label:meta.label,
        before:before[meta.key],
        after:after[meta.key],
        delta:delta,
        valueText:deltaText(meta, delta),
        tone:tone
      });
    }

    var status;
    if (!deltas.length) status = 'same';
    else if (!currentItem) status = 'new';
    else if (positiveCount && negativeCount) status = 'tradeoff';
    else if (positiveCount) status = 'upgrade';
    else status = 'downgrade';

    var names = slotNames || {};
    var slotName = names[item.slot] || item.slot;
    var rarity = (rarities && (rarities[item.rarity] || rarities.common)) || null;
    var summaryParts = [];
    if (rarity && rarity.name) summaryParts.push(String(rarity.name));
    summaryParts.push(String(item.name || 'Трофей'));
    summaryParts.push(currentItem
      ? 'заменит ' + String(currentItem.name || 'текущий предмет')
      : 'свободный слот ' + String(slotName));
    if (deltas.length) {
      for (var d = 0; d < deltas.length; d++) {
        summaryParts.push(deltas[d].label + ' ' + deltas[d].valueText);
      }
    } else {
      summaryParts.push('эффективные характеристики без изменений');
    }

    return {
      status:status,
      currentItem:currentItem,
      slot:item.slot,
      slotName:slotName,
      before:before,
      after:after,
      deltas:deltas,
      accessibleSummary:summaryParts.join('. ') + '.'
    };
  }

  function approximate(value) {
    return '≈' + displayNumber(number(value, 0));
  }

  function forecastText(forecast) {
    if (!forecast) return '';
    return 'урон ' + approximate(forecast.dealt) + ', риск ' + approximate(forecast.danger);
  }

  function makeCard(id, kicker, title, body, tone) {
    return { id:id, kicker:kicker, title:title, body:body, tone:tone };
  }

  function buildFightCoach(outcome, stats, finalFighter) {
    var normalized = outcome === 'win' ? 'win' : (outcome === 'draw' ? 'draw' : 'loss');
    if (normalized === 'win') {
      return { hidden:true, outcome:'win', title:'', cards:[] };
    }

    var source = stats || {};
    var last = source.lastDecision || {};
    var cards = [];
    var skullDamage = count(source.skullSelfDamage);
    var remainingHold = count(source.holdsSet) - count(source.holdsCancelled) - count(source.holdsConsumed);
    var finalHoldFocus = count(last.holdFocus);
    var finalForecast = last.forecast || null;
    var startForecast = last.startForecast || null;
    var bestNudge = last.bestNudge || null;

    if (source.skullKO === true) {
      cards.push(makeCard(
        'skull_ko',
        'РИСК ЛИНИИ',
        'Череп добил бойца',
        skullDamage > 0
          ? 'Черепы сняли ' + skullDamage + ' HP. Они усиливают линию, но самоурон применяется до столкновения.'
          : 'Самоурон Черепа применяется до столкновения. На критическом HP выбирай безопасную коррекцию.',
        'danger'
      ));
    }

    if (finalHoldFocus > 0 || remainingHold > 0) {
      cards.push(makeCard(
        'final_hold',
        'ПОСЛЕДНЕЕ РЕШЕНИЕ',
        'Холд работает со следующего SPIN',
        finalHoldFocus > 0
          ? 'В последней коррекции на Холд ушло ' + finalHoldFocus + ' Focus. Он сохраняет символ для следующего SPIN и не меняет текущую смертельную линию.'
          : 'Забег закончился с неиспользованным Холдом. Он сохраняет символ только для следующего SPIN и не защищает текущую линию.',
        'danger'
      ));
    }

    // Only the pre-resolve snapshot can prove that ULT was available in time.
    // Final charge may have reached 100 during the fatal exchange.
    if (last.ultReadyMissed === true) {
      cards.push(makeCard(
        'unused_ult',
        'REEL FURY',
        'ULT осталась неиспользованной',
        'Перед последним столкновением REEL FURY была готова. Активируй её до разрешения линии, чтобы усилить весь обмен.',
        'opportunity'
      ));
    }

    if (bestNudge && number(bestNudge.improvement, 0) > 0) {
      var reel = Math.max(1, Math.min(3, count(bestNudge.reel) || 1));
      var direction = bestNudge.direction === 'up' ? '▲' : (bestNudge.direction === 'down' ? '▼' : '');
      var nudgeBefore = bestNudge.before || startForecast;
      var nudgeAfter = bestNudge.after || finalForecast;
      var nudgeBody = 'Нудж барабана ' + reel + (direction ? ' ' + direction : '') + ' за ' + count(bestNudge.cost) + ' Focus давал лучший прогноз.';
      if (nudgeBefore && nudgeAfter) {
        nudgeBody += ' Было: ' + forecastText(nudgeBefore) + '. После нуджа: ' + forecastText(nudgeAfter) + '.';
      }
      cards.push(makeCard(
        'better_nudge',
        'КОРРЕКЦИЯ',
        'Был более сильный нудж',
        nudgeBody,
        'opportunity'
      ));
    }

    if (count(source.autoRiskyResolves) > 0) {
      var autoBody = 'Автоспин провёл ' + count(source.autoRiskyResolves) + ' рискованных столкновений без ручной коррекции.';
      if (last.autoSpin && finalForecast) autoBody += ' Последний прогноз: ' + forecastText(finalForecast) + '.';
      cards.push(makeCard(
        'auto_high_risk',
        'АВТОСПИН',
        'Опасные линии лучше остановить',
        autoBody,
        'danger'
      ));
    }

    if (count(source.aggressionRiskyResolves) > 0) {
      var aggressionRounds = count(source.stanceRounds && source.stanceRounds.aggression);
      cards.push(makeCard(
        'aggression_high_risk',
        'СТОЙКА',
        'Агрессия усилила входящий риск',
        'В Агрессии прошло ' + aggressionRounds + ' раундов и ' + count(source.aggressionRiskyResolves) + ' рискованных столкновений. На опасной линии Оборона уменьшает входящий урон.',
        'danger'
      ));
    }

    if (count(source.correctionWorsened) > 0) {
      var correctionBody = count(source.correctionWorsened) + ' коррекций ухудшили итоговый прогноз.';
      if (startForecast && finalForecast) {
        correctionBody += ' До коррекции: ' + forecastText(startForecast) + '. После: ' + forecastText(finalForecast) + '.';
      }
      cards.push(makeCard(
        'correction_worsened',
        'ПРОГНОЗ',
        'Коррекция повысила риск',
        correctionBody,
        'danger'
      ));
    }

    if (count(source.focusBankedResolves) > 0) {
      cards.push(makeCard(
        'focus_bank',
        'ФОКУС',
        'Ресурс остался в банке',
        count(source.focusBankedResolves) + ' опасных линий были разрешены с доступным Focus. Перед боем проверь нудж: один сдвиг может одновременно поднять урон и снизить риск.',
        'opportunity'
      ));
    }

    if (last.controlled === true || count(source.controlledResolves) > 0) {
      cards.push(makeCard(
        'controlled_final',
        'КОНТРОЛЬ',
        'Коррекция была заблокирована',
        last.controlled === true
          ? 'На последней линии контроль отключил нудж и Холд. После снятия контроля заранее копи Guard и выбирай более безопасную стойку.'
          : count(source.controlledResolves) + ' столкновений прошли без коррекции из-за контроля. Закладывай защиту до следующего такого раунда.',
        'opportunity'
      ));
    }

    if (!cards.length) {
      cards.push(makeCard(
        'fallback',
        normalized === 'draw' ? 'РАВНЫЙ БОЙ' : 'ПЛАН НА РЕВАНШ',
        normalized === 'draw' ? 'Решил последний обмен одновременно' : 'Сверяй атаку и риск',
        normalized === 'draw'
          ? 'Оба бойца упали в одном столкновении. Перед разрешением линии ищи вариант, который снижает входящий риск, не обнуляя атаку.'
          : 'Перед разрешением линии сравни прогноз атаки и входящего риска. Если риск выше, проверь нудж или защитную стойку.',
        'opportunity'
      ));
    }

    return {
      hidden:false,
      outcome:normalized,
      title:normalized === 'draw' ? 'Нейтральный разбор ничьей' : 'Разбор поражения',
      cards:cards.slice(0, 2)
    };
  }

  root.SpinFighterResultIntelligence = {
    getGearStats:getGearStats,
    getEffectiveGearStats:getEffectiveGearStats,
    compareLoot:compareLoot,
    buildFightCoach:buildFightCoach
  };
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this));
