import { addDaysIST, getMonthStartIST, getTodayIST, getWeekStartIST } from './istDate';

export const ROUND_LITRES = (val) => Number((Number(val || 0)).toFixed(3));
export const DISPLAY_LITRES = (val) => Number((Number(val || 0)).toFixed(2));

/**
 * Normalizes a custom buffalo number for duplicate checks and search.
 */
export function normalizeBuffaloNumber(value) {
  return String(value || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

/**
 * Finds an existing buffalo with the same normalized buffalo number (case-insensitive).
 */
export function findDuplicateBuffaloNumber(buffaloes = [], rawNumber, excludeId = null) {
  const target = normalizeBuffaloNumber(rawNumber);
  if (!target) return null;
  return (
    buffaloes.find(
      (b) => b.id !== excludeId && normalizeBuffaloNumber(b.buffalo_number) === target
    ) || null
  );
}

/**
 * Validates buffalo collection quantity. Preserves distinction between missing (blank/null)
 * and confirmed numeric entry (>= 0), supporting up to 3 decimal places.
 */
export function validateCollectionQuantity(rawValue) {
  if (rawValue === '' || rawValue === null || rawValue === undefined) {
    return { valid: false, reason: 'Quantity is required.' };
  }
  const num = Number(rawValue);
  if (!Number.isFinite(num) || num < 0) {
    return { valid: false, reason: 'Quantity cannot be negative.' };
  }
  if (num > 100) {
    return { valid: false, reason: 'Please verify single-shift yield above 100 litres.' };
  }
  return { valid: true, value: ROUND_LITRES(num), reason: '' };
}

/**
 * Finds an existing milk collection row matching (buffalo_id, collection_date, shift)
 * to prevent duplicate entries and allow direct correction.
 */
export function findExistingCollectionRecord(collections = [], buffaloId, dateStr, shift) {
  if (!buffaloId || !dateStr || !shift) return null;
  return (
    collections.find(
      (c) =>
        c.buffalo_id === buffaloId &&
        c.collection_date === dateStr &&
        c.shift === shift
    ) || null
  );
}

/**
 * Evaluates a buffalo's vaccination status strictly from saved vaccination records.
 * Never marks a buffalo as vaccinated without an actual vaccination record.
 */
export function computeVaccinationStatus(
  vaccinations = [],
  todayStr = getTodayIST(),
  dueSoonDays = 7
) {
  if (!Array.isArray(vaccinations) || vaccinations.length === 0) {
    return {
      status: 'not_vaccinated',
      latestRecord: null,
      nextDueDate: null,
      daysUntilDue: null,
    };
  }

  const sortedDesc = [...vaccinations].sort((a, b) => {
    const cmp = String(b.vaccination_date || '').localeCompare(String(a.vaccination_date || ''));
    if (cmp !== 0) return cmp;
    return String(b.created_at || '').localeCompare(String(a.created_at || ''));
  });

  // Evaluate latest record per distinct vaccine name so multiple vaccines track accurately
  const latestByVaccine = new Map();
  for (const rec of sortedDesc) {
    const key = String(rec.vaccine_name || 'general').trim().toLowerCase();
    if (!latestByVaccine.has(key)) {
      latestByVaccine.set(key, rec);
    }
  }

  const latestOverall = sortedDesc[0];
  const soonCutoff = addDaysIST(todayStr, dueSoonDays);
  const dueDates = Array.from(latestByVaccine.values())
    .map((r) => r.next_due_date)
    .filter(Boolean)
    .sort();

  const nearestDue = dueDates[0] || null;
  let status = 'vaccinated';
  let daysUntilDue = null;

  if (nearestDue) {
    const msPerDay = 86400000;
    const diff = Math.round(
      (new Date(`${nearestDue}T00:00:00Z`).getTime() -
        new Date(`${todayStr}T00:00:00Z`).getTime()) /
        msPerDay
    );
    daysUntilDue = diff;
    if (nearestDue < todayStr) {
      status = 'overdue';
    } else if (nearestDue <= soonCutoff) {
      status = 'due_soon';
    }
  }

  return {
    status,
    latestRecord: latestOverall,
    nextDueDate: nearestDue,
    daysUntilDue,
  };
}

/**
 * Resolves quick filter preset date ranges in Asia/Kolkata (IST).
 */
export function resolveDatePresetRange(preset = 'today', customStart = '', customEnd = '', now = new Date()) {
  const today = getTodayIST(now);
  if (preset === 'yesterday') {
    const y = addDaysIST(today, -1);
    return { startDate: y, endDate: y };
  }
  if (preset === 'week') {
    return { startDate: getWeekStartIST(now), endDate: today };
  }
  if (preset === 'month') {
    return { startDate: getMonthStartIST(now), endDate: today };
  }
  if (preset === 'custom') {
    return {
      startDate: customStart || addDaysIST(today, -6),
      endDate: customEnd || today,
    };
  }
  return { startDate: today, endDate: today };
}

/**
 * Computes comprehensive dashboard KPIs, missing-shift lists, batch totals,
 * buffalo comparisons, and trend chart series from actual collection rows.
 */
export function computeMilkCollectionSummary(
  collections = [],
  buffaloes = [],
  batches = [],
  {
    startDate,
    endDate,
    shift = 'all',
    buffaloId = 'all',
    batchId = 'all',
    todayStr = getTodayIST(),
  } = {}
) {
  const buffaloMap = new Map((buffaloes || []).map((b) => [b.id, b]));
  const batchMap = new Map((batches || []).map((bt) => [bt.id, bt]));
  const activeBuffaloes = (buffaloes || []).filter((b) => b.is_active !== false);

  const filtered = (collections || []).filter((c) => {
    if (startDate && c.collection_date < startDate) return false;
    if (endDate && c.collection_date > endDate) return false;
    if (shift !== 'all' && c.shift !== shift) return false;
    if (buffaloId !== 'all' && c.buffalo_id !== buffaloId) return false;
    if (batchId !== 'all' && c.batch_id !== batchId) return false;
    return true;
  });

  let morningLitres = 0;
  let eveningLitres = 0;
  const byBuffalo = new Map();
  const byBatch = new Map();
  const byDate = new Map();

  for (const rec of filtered) {
    const qty = Number(rec.quantity_litres || 0);
    if (rec.shift === 'morning') morningLitres += qty;
    else if (rec.shift === 'evening') eveningLitres += qty;

    // Buffalo aggregate
    const buf = buffaloMap.get(rec.buffalo_id);
    const bufEntry = byBuffalo.get(rec.buffalo_id) || {
      buffaloId: rec.buffalo_id,
      buffalo_number: buf?.buffalo_number || 'Archived',
      buffalo_name: buf?.buffalo_name || '',
      is_active: buf ? buf.is_active !== false : false,
      morningLitres: 0,
      eveningLitres: 0,
      totalLitres: 0,
      entryCount: 0,
    };
    if (rec.shift === 'morning') bufEntry.morningLitres += qty;
    else bufEntry.eveningLitres += qty;
    bufEntry.totalLitres += qty;
    bufEntry.entryCount += 1;
    byBuffalo.set(rec.buffalo_id, bufEntry);

    // Batch aggregate (respecting snapshot if batch was archived/deleted)
    const bKey = rec.batch_id || rec.batch_name_snapshot || 'unassigned';
    const liveBatch = rec.batch_id ? batchMap.get(rec.batch_id) : null;
    const bName = rec.batch_name_snapshot || liveBatch?.name || 'Unassigned';
    const batchEntry = byBatch.get(bKey) || {
      batchKey: bKey,
      batchId: rec.batch_id || null,
      batchName: bName,
      morningLitres: 0,
      eveningLitres: 0,
      totalLitres: 0,
      buffaloIds: new Set(),
    };
    if (rec.shift === 'morning') batchEntry.morningLitres += qty;
    else batchEntry.eveningLitres += qty;
    batchEntry.totalLitres += qty;
    batchEntry.buffaloIds.add(rec.buffalo_id);
    byBatch.set(bKey, batchEntry);

    // Daily trend
    const dEntry = byDate.get(rec.collection_date) || {
      date: rec.collection_date,
      morning: 0,
      evening: 0,
      total: 0,
    };
    if (rec.shift === 'morning') dEntry.morning += qty;
    else dEntry.evening += qty;
    dEntry.total += qty;
    byDate.set(rec.collection_date, dEntry);
  }

  const buffaloBreakdown = Array.from(byBuffalo.values())
    .map((b) => ({
      ...b,
      morningLitres: ROUND_LITRES(b.morningLitres),
      eveningLitres: ROUND_LITRES(b.eveningLitres),
      totalLitres: ROUND_LITRES(b.totalLitres),
    }))
    .sort((a, b) => b.totalLitres - a.totalLitres);

  const recordedBuffaloCount = buffaloBreakdown.length;
  const totalLitres = ROUND_LITRES(morningLitres + eveningLitres);
  const averagePerBuffalo =
    recordedBuffaloCount > 0 ? ROUND_LITRES(totalLitres / recordedBuffaloCount) : 0;

  const highestBuffalo = buffaloBreakdown[0] || null;
  const lowestBuffalo =
    buffaloBreakdown.length > 0 ? buffaloBreakdown[buffaloBreakdown.length - 1] : null;

  // Missing shift detection for target date (defaults to endDate or todayStr)
  const targetMissingDate = endDate || todayStr;
  const targetRecords = (collections || []).filter((c) => {
    if (c.collection_date !== targetMissingDate) return false;
    if (buffaloId !== 'all' && c.buffalo_id !== buffaloId) return false;
    if (batchId !== 'all' && c.batch_id !== batchId) return false;
    return true;
  });

  const morningSet = new Set(targetRecords.filter((r) => r.shift === 'morning').map((r) => r.buffalo_id));
  const eveningSet = new Set(targetRecords.filter((r) => r.shift === 'evening').map((r) => r.buffalo_id));

  const targetActivePool = activeBuffaloes.filter((b) => {
    if (buffaloId !== 'all' && b.id !== buffaloId) return false;
    return true;
  });

  const missingShiftBuffaloes = [];
  for (const b of targetActivePool) {
    const missingMorning = (shift === 'all' || shift === 'morning') && !morningSet.has(b.id);
    const missingEvening = (shift === 'all' || shift === 'evening') && !eveningSet.has(b.id);
    if (missingMorning || missingEvening) {
      missingShiftBuffaloes.push({
        buffaloId: b.id,
        buffalo_number: b.buffalo_number,
        buffalo_name: b.buffalo_name || '',
        missingMorning,
        missingEvening,
      });
    }
  }

  const dailySeries = Array.from(byDate.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => ({
      ...d,
      morning: ROUND_LITRES(d.morning),
      evening: ROUND_LITRES(d.evening),
      total: ROUND_LITRES(d.total),
    }));

  // Aggregate weekly buckets
  const byWeek = new Map();
  const byMonth = new Map();
  for (const d of dailySeries) {
    const wk = getWeekStartIST(new Date(`${d.date}T12:00:00Z`));
    const wEntry = byWeek.get(wk) || { weekStart: wk, morning: 0, evening: 0, total: 0 };
    wEntry.morning += d.morning;
    wEntry.evening += d.evening;
    wEntry.total += d.total;
    byWeek.set(wk, wEntry);

    const mk = d.date.slice(0, 7);
    const mEntry = byMonth.get(mk) || { month: mk, morning: 0, evening: 0, total: 0 };
    mEntry.morning += d.morning;
    mEntry.evening += d.evening;
    mEntry.total += d.total;
    byMonth.set(mk, mEntry);
  }

  const batchBreakdown = Array.from(byBatch.values())
    .map((bt) => ({
      batchKey: bt.batchKey,
      batchId: bt.batchId,
      batchName: bt.batchName,
      morningLitres: ROUND_LITRES(bt.morningLitres),
      eveningLitres: ROUND_LITRES(bt.eveningLitres),
      totalLitres: ROUND_LITRES(bt.totalLitres),
      buffaloCount: bt.buffaloIds.size,
    }))
    .sort((a, b) => b.totalLitres - a.totalLitres);

  return {
    totalActiveBuffaloes: activeBuffaloes.length,
    morningLitres: ROUND_LITRES(morningLitres),
    eveningLitres: ROUND_LITRES(eveningLitres),
    totalLitres,
    recordedBuffaloCount,
    averagePerBuffalo,
    highestBuffalo,
    lowestBuffalo,
    missingShiftBuffaloes,
    targetMissingDate,
    buffaloBreakdown,
    batchBreakdown,
    dailySeries,
    weeklySeries: Array.from(byWeek.values()).map((w) => ({
      ...w,
      morning: ROUND_LITRES(w.morning),
      evening: ROUND_LITRES(w.evening),
      total: ROUND_LITRES(w.total),
    })),
    monthlySeries: Array.from(byMonth.values()).map((m) => ({
      ...m,
      morning: ROUND_LITRES(m.morning),
      evening: ROUND_LITRES(m.evening),
      total: ROUND_LITRES(m.total),
    })),
    filteredRecords: filtered,
  };
}

/**
 * Computes individual buffalo profile stats, averages, extremes, and day/week/month comparisons.
 */
export function computeBuffaloProfileStats(
  buffaloId,
  collections = [],
  todayStr = getTodayIST(),
  startDate = '',
  endDate = ''
) {
  const allForBuffalo = (collections || []).filter((c) => c.buffalo_id === buffaloId);

  const byDateAll = new Map();
  for (const rec of allForBuffalo) {
    const entry = byDateAll.get(rec.collection_date) || {
      date: rec.collection_date,
      morning: null,
      evening: null,
      total: 0,
    };
    const qty = Number(rec.quantity_litres || 0);
    if (rec.shift === 'morning') entry.morning = ROUND_LITRES((entry.morning ?? 0) + qty);
    if (rec.shift === 'evening') entry.evening = ROUND_LITRES((entry.evening ?? 0) + qty);
    entry.total = ROUND_LITRES((entry.morning ?? 0) + (entry.evening ?? 0));
    byDateAll.set(rec.collection_date, entry);
  }

  const allDaily = Array.from(byDateAll.values()).sort((a, b) => a.date.localeCompare(b.date));
  const rangedDaily = allDaily.filter((d) => {
    if (startDate && d.date < startDate) return false;
    if (endDate && d.date > endDate) return false;
    return true;
  });

  const morningSum = rangedDaily.reduce((s, d) => s + (d.morning ?? 0), 0);
  const eveningSum = rangedDaily.reduce((s, d) => s + (d.evening ?? 0), 0);
  const totalSum = ROUND_LITRES(morningSum + eveningSum);

  // Rolling 7-day and 30-day averages over ACTUAL recorded days (ignoring unrecorded days)
  const weekCutoff = addDaysIST(todayStr, -6);
  const prevWeekStart = addDaysIST(todayStr, -13);
  const prevWeekEnd = addDaysIST(todayStr, -7);
  const monthCutoff = addDaysIST(todayStr, -29);
  const prevMonthStart = addDaysIST(todayStr, -59);
  const prevMonthEnd = addDaysIST(todayStr, -30);
  const yesterdayStr = addDaysIST(todayStr, -1);

  const last7Days = allDaily.filter((d) => d.date >= weekCutoff && d.date <= todayStr);
  const prev7Days = allDaily.filter((d) => d.date >= prevWeekStart && d.date <= prevWeekEnd);
  const last30Days = allDaily.filter((d) => d.date >= monthCutoff && d.date <= todayStr);
  const prev30Days = allDaily.filter((d) => d.date >= prevMonthStart && d.date <= prevMonthEnd);

  const avg = (list) =>
    list.length > 0
      ? ROUND_LITRES(list.reduce((s, d) => s + d.total, 0) / list.length)
      : null;

  const sortedByYield = [...rangedDaily].sort((a, b) => b.total - a.total);
  const highestDay = sortedByYield[0] || null;
  const lowestDay = sortedByYield.length > 0 ? sortedByYield[sortedByYield.length - 1] : null;

  const todayRec = byDateAll.get(todayStr) || null;
  const yesterdayRec = byDateAll.get(yesterdayStr) || null;

  const buildComparison = (currVal, prevVal) => {
    if (currVal === null || prevVal === null) {
      return { current: currVal, previous: prevVal, delta: null, deltaPct: null };
    }
    const delta = ROUND_LITRES(currVal - prevVal);
    const deltaPct = prevVal > 0 ? Number(((delta / prevVal) * 100).toFixed(1)) : null;
    return { current: currVal, previous: prevVal, delta, deltaPct };
  };

  return {
    dailySeries: rangedDaily,
    morningTotal: ROUND_LITRES(morningSum),
    eveningTotal: ROUND_LITRES(eveningSum),
    rangeTotal: totalSum,
    recordedDaysCount: rangedDaily.length,
    weeklyAvgPerRecordedDay: avg(last7Days),
    monthlyAvgPerRecordedDay: avg(last30Days),
    highestDay,
    lowestDay,
    dayComparison: buildComparison(todayRec?.total ?? null, yesterdayRec?.total ?? null),
    weekComparison: buildComparison(avg(last7Days), avg(prev7Days)),
    monthComparison: buildComparison(avg(last30Days), avg(prev30Days)),
  };
}

/**
 * Computes collected, distributed, and remaining milk for a specific (date, shift),
 * guarding against over-distribution and showing undistributed milk warnings.
 */
export function calculateAvailableMilkForDistribution(
  collections = [],
  distributions = [],
  dateStr,
  shift,
  excludeDistributionId = null
) {
  const collectedLitres = ROUND_LITRES(
    (collections || [])
      .filter((c) => c.collection_date === dateStr && c.shift === shift)
      .reduce((sum, c) => sum + Number(c.quantity_litres || 0), 0)
  );

  const distributedLitres = ROUND_LITRES(
    (distributions || [])
      .filter(
        (d) =>
          d.distribution_date === dateStr &&
          d.shift === shift &&
          d.id !== excludeDistributionId
      )
      .reduce((sum, d) => sum + Number(d.quantity_litres || 0), 0)
  );

  const remainingLitres = ROUND_LITRES(Math.max(0, collectedLitres - distributedLitres));
  const overDistributed = distributedLitres > collectedLitres;

  return {
    collectedLitres,
    distributedLitres,
    remainingLitres,
    overDistributed,
    hasUndistributedMilk: remainingLitres >= 0.01,
  };
}

/**
 * Validates a distribution entry before saving so quantity never exceeds available collected milk.
 */
export function validateDistributionEntry(rawQty, remainingLitres) {
  if (rawQty === '' || rawQty === null || rawQty === undefined) {
    return { valid: false, reason: 'Distribution quantity is required.' };
  }
  const qty = Number(rawQty);
  if (!Number.isFinite(qty) || qty <= 0) {
    return { valid: false, reason: 'Distribution quantity must be greater than zero.' };
  }
  if (qty > Number(remainingLitres || 0) + 0.0001) {
    return {
      valid: false,
      reason: `Cannot distribute ${DISPLAY_LITRES(qty)} L because only ${DISPLAY_LITRES(
        remainingLitres
      )} L remains for this shift.`,
    };
  }
  return { valid: true, value: ROUND_LITRES(qty), reason: '' };
}

/**
 * Statistical forecasting helper grounded strictly in actual recorded collection rows.
 * Ignores missing dates rather than treating them as zero yield, clearly separates predicted
 * estimates from historical actuals, and exposes a clean feature payload ready for a future Python ML service.
 */
export function computeMilkProductionForecast(
  collections = [],
  buffaloes = [],
  batches = [],
  todayStr = getTodayIST(),
  horizonDays = 7
) {
  const historyStart = addDaysIST(todayStr, -29);
  const windowRecords = (collections || []).filter(
    (c) => c.collection_date >= historyStart && c.collection_date <= todayStr
  );

  const dailyTotalsMap = new Map();
  for (const r of windowRecords) {
    dailyTotalsMap.set(
      r.collection_date,
      ROUND_LITRES((dailyTotalsMap.get(r.collection_date) || 0) + Number(r.quantity_litres || 0))
    );
  }

  const recordedDays = Array.from(dailyTotalsMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, total]) => ({ date, actualLitres: total }));

  const insufficientData = recordedDays.length < 3;
  const recent7 = recordedDays.slice(-7);
  const prior7 = recordedDays.slice(-14, -7);

  const mean = (arr) =>
    arr.length > 0 ? arr.reduce((s, d) => s + d.actualLitres, 0) / arr.length : 0;

  const recent7Avg = ROUND_LITRES(mean(recent7));
  const prior7Avg = ROUND_LITRES(mean(prior7));

  // Simple least-squares daily slope over recorded days (index-based over actual recorded days, clamped conservatively)
  let slopePerDay = 0;
  if (recordedDays.length >= 3) {
    const n = recordedDays.length;
    const xMean = (n - 1) / 2;
    const yMean = mean(recordedDays);
    let num = 0;
    let den = 0;
    for (let i = 0; i < n; i += 1) {
      const dx = i - xMean;
      num += dx * (recordedDays[i].actualLitres - yMean);
      den += dx * dx;
    }
    const rawSlope = den > 0 ? num / den : 0;
    // Clamp trend dampening so sparse outlier days cannot project unrealistic growth or negative totals
    const maxStep = Math.max(0.5, recent7Avg * 0.08);
    slopePerDay = Math.max(-maxStep, Math.min(maxStep, rawSlope));
  }

  const predictedDailySeries = insufficientData
    ? []
    : Array.from({ length: horizonDays }, (_, i) => {
        const forecastDate = addDaysIST(todayStr, i + 1);
        const dampedDelta = slopePerDay * (i + 1) * 0.5;
        const expected = Math.max(0, ROUND_LITRES(recent7Avg + dampedDelta));
        return {
          date: forecastDate,
          predictedLitres: expected,
          isEstimate: true,
        };
      });

  const expectedNext7DaysTotal = ROUND_LITRES(
    predictedDailySeries.reduce((s, d) => s + d.predictedLitres, 0)
  );

  // Average production per recorded buffalo across the recent 7 recorded days
  const recentWindowDates = new Set(recent7.map((d) => d.date));
  const recentBuffaloRecs = windowRecords.filter((r) => recentWindowDates.has(r.collection_date));
  const distinctRecentBuffaloes = new Set(recentBuffaloRecs.map((r) => r.buffalo_id)).size;
  const avgDailyPerBuffalo =
    distinctRecentBuffaloes > 0 && recent7.length > 0
      ? ROUND_LITRES(
          recentBuffaloRecs.reduce((s, r) => s + Number(r.quantity_litres || 0), 0) /
            (distinctRecentBuffaloes * recent7.length)
        )
      : 0;

  // Individual buffalo trends & declining yield detector (last 7d vs previous 7d)
  const cutoff7 = addDaysIST(todayStr, -6);
  const prior7Start = addDaysIST(todayStr, -13);
  const prior7End = addDaysIST(todayStr, -7);

  const buffaloTrends = (buffaloes || [])
    .filter((b) => b.is_active !== false)
    .map((b) => {
      const bRecs = windowRecords.filter((r) => r.buffalo_id === b.id);
      const groupByDay = (subset) => {
        const map = new Map();
        for (const r of subset) {
          map.set(r.collection_date, (map.get(r.collection_date) || 0) + Number(r.quantity_litres || 0));
        }
        return Array.from(map.values());
      };
      const currDays = groupByDay(bRecs.filter((r) => r.collection_date >= cutoff7));
      const prevDays = groupByDay(
        bRecs.filter((r) => r.collection_date >= prior7Start && r.collection_date <= prior7End)
      );
      const currAvg =
        currDays.length > 0 ? ROUND_LITRES(currDays.reduce((a, c) => a + c, 0) / currDays.length) : null;
      const prevAvg =
        prevDays.length > 0 ? ROUND_LITRES(prevDays.reduce((a, c) => a + c, 0) / prevDays.length) : null;
      const delta = currAvg !== null && prevAvg !== null ? ROUND_LITRES(currAvg - prevAvg) : null;
      const deltaPct =
        delta !== null && prevAvg > 0 ? Number(((delta / prevAvg) * 100).toFixed(1)) : null;

      let trend = 'insufficient_data';
      if (currAvg !== null && prevAvg !== null) {
        if (deltaPct <= -10 && delta <= -0.4) trend = 'declining';
        else if (deltaPct >= 8 && delta >= 0.4) trend = 'rising';
        else trend = 'stable';
      }

      return {
        buffaloId: b.id,
        buffalo_number: b.buffalo_number,
        buffalo_name: b.buffalo_name || '',
        recentDailyAvg: currAvg,
        priorDailyAvg: prevAvg,
        deltaLitres: delta,
        deltaPct,
        recordedDays: currDays.length + prevDays.length,
        trend,
      };
    });

  const decliningBuffaloes = buffaloTrends.filter((t) => t.trend === 'declining');

  // Batch trends
  const batchTrends = (batches || [])
    .filter((bt) => bt.is_active !== false)
    .map((bt) => {
      const btRecs = windowRecords.filter((r) => r.batch_id === bt.id);
      const byDay = (list) => {
        const m = new Map();
        for (const r of list) {
          m.set(r.collection_date, (m.get(r.collection_date) || 0) + Number(r.quantity_litres || 0));
        }
        return Array.from(m.values());
      };
      const curr = byDay(btRecs.filter((r) => r.collection_date >= cutoff7));
      const prev = byDay(
        btRecs.filter((r) => r.collection_date >= prior7Start && r.collection_date <= prior7End)
      );
      const currAvg = curr.length > 0 ? ROUND_LITRES(curr.reduce((a, b) => a + b, 0) / curr.length) : null;
      const prevAvg = prev.length > 0 ? ROUND_LITRES(prev.reduce((a, b) => a + b, 0) / prev.length) : null;
      const delta = currAvg !== null && prevAvg !== null ? ROUND_LITRES(currAvg - prevAvg) : null;
      return {
        batchId: bt.id,
        batchName: bt.name,
        recentDailyAvg: currAvg,
        priorDailyAvg: prevAvg,
        deltaLitres: delta,
        recordedDays: curr.length,
      };
    });

  return {
    method: 'statistical_rolling_linear_trend',
    isMachineLearning: false,
    insufficientData,
    historicalPeriod: {
      startDate: recordedDays[0]?.date || historyStart,
      endDate: recordedDays[recordedDays.length - 1]?.date || todayStr,
      recordedDaysCount: recordedDays.length,
    },
    actualSevenDayHistory: recent7,
    recent7AvgDailyLitres: recent7Avg,
    prior7AvgDailyLitres: prior7Avg,
    avgDailyPerBuffalo,
    expectedNext7DaysTotal,
    predictedDailySeries,
    buffaloTrends,
    decliningBuffaloes,
    batchTrends,
    // Structured contract prepared for future optional Python ML microservice
    futureMlAdapterPayload: {
      horizonDays,
      dailySeries: recordedDays,
    },
  };
}

/**
 * Generates report columns & rows cleanly for CSV/PDF export across all 10 required reports.
 */
export function buildMilkInventoryReportData(
  reportType,
  {
    collections = [],
    distributions = [],
    buffaloes = [],
    batches = [],
    vaccinations = [],
    todayStr = getTodayIST(),
    startDate = '',
    endDate = '',
  } = {}
) {
  const buffaloMap = new Map((buffaloes || []).map((b) => [b.id, b]));
  const summary = computeMilkCollectionSummary(collections, buffaloes, batches, {
    startDate,
    endDate,
    todayStr,
  });

  switch (reportType) {
    case 'morning_collection':
    case 'evening_collection':
    case 'daily_collection': {
      const targetShift =
        reportType === 'morning_collection'
          ? 'morning'
          : reportType === 'evening_collection'
          ? 'evening'
          : 'all';
      const rows = (collections || [])
        .filter((r) => {
          if (startDate && r.collection_date < startDate) return false;
          if (endDate && r.collection_date > endDate) return false;
          if (targetShift !== 'all' && r.shift !== targetShift) return false;
          return true;
        })
        .map((r) => {
          const buf = buffaloMap.get(r.buffalo_id);
          return {
            Date: r.collection_date,
            Shift: r.shift,
            'Buffalo No': buf?.buffalo_number || 'Archived',
            'Buffalo Name': buf?.buffalo_name || '',
            Batch: r.batch_name_snapshot || 'Unassigned',
            'Milk (Litres)': DISPLAY_LITRES(r.quantity_litres),
            Time: r.collection_time || '',
            Notes: r.notes || '',
          };
        });
      return {
        title:
          reportType === 'morning_collection'
            ? 'Morning Milk Collection Report'
            : reportType === 'evening_collection'
            ? 'Evening Milk Collection Report'
            : 'Daily Milk Collection Report',
        headers: ['Date', 'Shift', 'Buffalo No', 'Buffalo Name', 'Batch', 'Milk (Litres)', 'Time', 'Notes'],
        rows,
      };
    }

    case 'weekly_production':
      return {
        title: 'Weekly Milk Production Summary',
        headers: ['Week Start', 'Morning (L)', 'Evening (L)', 'Total (L)'],
        rows: summary.weeklySeries.map((w) => ({
          'Week Start': w.weekStart,
          'Morning (L)': DISPLAY_LITRES(w.morning),
          'Evening (L)': DISPLAY_LITRES(w.evening),
          'Total (L)': DISPLAY_LITRES(w.total),
        })),
      };

    case 'monthly_production':
      return {
        title: 'Monthly Milk Production Summary',
        headers: ['Month', 'Morning (L)', 'Evening (L)', 'Total (L)'],
        rows: summary.monthlySeries.map((m) => ({
          Month: m.month,
          'Morning (L)': DISPLAY_LITRES(m.morning),
          'Evening (L)': DISPLAY_LITRES(m.evening),
          'Total (L)': DISPLAY_LITRES(m.total),
        })),
      };

    case 'batch_production':
      return {
        title: 'Batch-Wise Milk Production Report',
        headers: ['Batch', 'Recorded Buffaloes', 'Morning (L)', 'Evening (L)', 'Total (L)'],
        rows: summary.batchBreakdown.map((b) => ({
          Batch: b.batchName,
          'Recorded Buffaloes': b.buffaloCount,
          'Morning (L)': DISPLAY_LITRES(b.morningLitres),
          'Evening (L)': DISPLAY_LITRES(b.eveningLitres),
          'Total (L)': DISPLAY_LITRES(b.totalLitres),
        })),
      };

    case 'buffalo_production':
      return {
        title: 'Buffalo-Wise Milk Production Report',
        headers: ['Buffalo No', 'Buffalo Name', 'Morning (L)', 'Evening (L)', 'Total (L)', 'Entries'],
        rows: summary.buffaloBreakdown.map((b) => ({
          'Buffalo No': b.buffalo_number,
          'Buffalo Name': b.buffalo_name,
          'Morning (L)': DISPLAY_LITRES(b.morningLitres),
          'Evening (L)': DISPLAY_LITRES(b.eveningLitres),
          'Total (L)': DISPLAY_LITRES(b.totalLitres),
          Entries: b.entryCount,
        })),
      };

    case 'milk_distribution': {
      const rows = (distributions || [])
        .filter((d) => {
          if (startDate && d.distribution_date < startDate) return false;
          if (endDate && d.distribution_date > endDate) return false;
          return true;
        })
        .map((d) => ({
          Date: d.distribution_date,
          Shift: d.shift,
          Destination: d.destination_name_snapshot,
          'Quantity (L)': DISPLAY_LITRES(d.quantity_litres),
          Time: d.distribution_time || '',
          Notes: d.notes || '',
        }));
      return {
        title: 'Milk Distribution Report',
        headers: ['Date', 'Shift', 'Destination', 'Quantity (L)', 'Time', 'Notes'],
        rows,
      };
    }

    case 'remaining_milk': {
      const slotMap = new Map();
      for (const c of collections || []) {
        if (startDate && c.collection_date < startDate) continue;
        if (endDate && c.collection_date > endDate) continue;
        const key = `${c.collection_date}|${c.shift}`;
        const slot = slotMap.get(key) || {
          date: c.collection_date,
          shift: c.shift,
          collected: 0,
          distributed: 0,
        };
        slot.collected += Number(c.quantity_litres || 0);
        slotMap.set(key, slot);
      }
      for (const d of distributions || []) {
        if (startDate && d.distribution_date < startDate) continue;
        if (endDate && d.distribution_date > endDate) continue;
        const key = `${d.distribution_date}|${d.shift}`;
        const slot = slotMap.get(key) || {
          date: d.distribution_date,
          shift: d.shift,
          collected: 0,
          distributed: 0,
        };
        slot.distributed += Number(d.quantity_litres || 0);
        slotMap.set(key, slot);
      }
      const rows = Array.from(slotMap.values())
        .sort((a, b) => `${b.date}|${b.shift}`.localeCompare(`${a.date}|${a.shift}`))
        .map((s) => ({
          Date: s.date,
          Shift: s.shift,
          'Collected (L)': DISPLAY_LITRES(s.collected),
          'Distributed (L)': DISPLAY_LITRES(s.distributed),
          'Remaining (L)': DISPLAY_LITRES(Math.max(0, s.collected - s.distributed)),
        }));
      return {
        title: 'Remaining Undistributed Milk Report',
        headers: ['Date', 'Shift', 'Collected (L)', 'Distributed (L)', 'Remaining (L)'],
        rows,
      };
    }

    case 'vaccination_due': {
      const byBuffalo = new Map();
      for (const v of vaccinations || []) {
        if (!byBuffalo.has(v.buffalo_id)) byBuffalo.set(v.buffalo_id, []);
        byBuffalo.get(v.buffalo_id).push(v);
      }
      const rows = (buffaloes || [])
        .filter((b) => b.is_active !== false)
        .map((b) => {
          const evalRes = computeVaccinationStatus(byBuffalo.get(b.id) || [], todayStr);
          return {
            'Buffalo No': b.buffalo_number,
            'Buffalo Name': b.buffalo_name || '',
            'Health Status': b.health_status,
            'Vaccination Status': evalRes.status,
            'Last Vaccine': evalRes.latestRecord?.vaccine_name || 'None',
            'Last Date': evalRes.latestRecord?.vaccination_date || '—',
            'Next Due Date': evalRes.nextDueDate || '—',
          };
        })
        .filter((r) => r['Vaccination Status'] !== 'vaccinated');
      return {
        title: 'Vaccination Due & Unvaccinated Buffaloes',
        headers: [
          'Buffalo No',
          'Buffalo Name',
          'Health Status',
          'Vaccination Status',
          'Last Vaccine',
          'Last Date',
          'Next Due Date',
        ],
        rows,
      };
    }

    default:
      return { title: 'Milk Inventory Report', headers: [], rows: [] };
  }
}
