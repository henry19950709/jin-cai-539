export function digitSum(number) {
  return Math.floor(number / 10) + (number % 10);
}

export function tailDigit(number) {
  return number % 10;
}

export function normalizeDraws(payload) {
  const rows = Array.isArray(payload) ? payload : payload?.draws;
  if (!Array.isArray(rows)) throw new Error('開獎資料格式不正確');

  const draws = rows.map((row) => {
    const period = Number(row.period);
    const numbers = row.numbers?.map(Number);
    if (!Number.isInteger(period) || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)
      || !Array.isArray(numbers) || numbers.length !== 5
      || new Set(numbers).size !== 5
      || numbers.some((n) => !Number.isInteger(n) || n < 1 || n > 39)) {
      throw new Error('開獎資料有無效的期別或號碼');
    }
    return { period, date: row.date, numbers };
  });
  draws.sort((a, b) => a.date.localeCompare(b.date) || a.period - b.period);
  return draws;
}

export function officialMonthDraws(payload) {
  const rows = payload?.content?.daily539Res;
  if (!Array.isArray(rows)) throw new Error('官方開獎資料格式不正確');
  return normalizeDraws(rows.map((row) => ({
    period: row.period,
    date: row.lotteryDate?.slice(0, 10),
    numbers: row.drawNumberSize?.slice(0, 5).sort((a, b) => Number(a) - Number(b)),
  })));
}

export function mergeDraws(existing, updates) {
  const byPeriod = new Map(existing.map((draw) => [draw.period, draw]));
  for (const draw of normalizeDraws(updates)) byPeriod.set(draw.period, draw);
  return normalizeDraws([...byPeriod.values()]);
}

export function distribution(numbers, mapper, first, last) {
  const counts = Object.fromEntries(
    Array.from({ length: last - first + 1 }, (_, i) => [first + i, 0]),
  );
  for (const number of numbers) counts[mapper(number)] += 1;
  return { counts, total: numbers.length };
}

export function analyzeDraws(draws, filter = {}) {
  const heValues = new Set(filter.heValues || []);
  const weiValues = new Set(filter.weiValues || []);
  const matchedDraws = draws.filter((draw) => {
    if (filter.year && Number(draw.date.slice(0, 4)) !== filter.year) return false;
    if (filter.month && Number(draw.date.slice(5, 7)) !== filter.month) return false;
    if (filter.periodFrom != null && draw.period < filter.periodFrom) return false;
    if (filter.periodTo != null && draw.period > filter.periodTo) return false;
    if (heValues.size && !draw.numbers.some((n) => heValues.has(digitSum(n)))) return false;
    if (weiValues.size && !draw.numbers.some((n) => weiValues.has(tailDigit(n)))) return false;
    return true;
  });
  const numbers = matchedDraws.flatMap((draw) => draw.numbers.filter((number) =>
    !filter.matchNumbersOnly
      || ((!heValues.size || heValues.has(digitSum(number)))
        && (!weiValues.size || weiValues.has(tailDigit(number)))),
  ));
  return {
    draws: matchedDraws,
    drawCount: matchedDraws.length,
    numberCount: numbers.length,
    he: distribution(numbers, digitSum, 1, 12),
    wei: distribution(numbers, tailDigit, 0, 9),
  };
}

export function weekdaySlot(dateText) {
  const [, year, month, day] = typeof dateText === 'string'
    ? dateText.match(/^(\d{4})-(\d{2})-(\d{2})$/) || []
    : [];
  if (!day) throw new Error('日期格式不正確');
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), 12));
  if (date.toISOString().slice(0, 10) !== dateText) throw new Error('日期格式不正確');
  return { weekday: date.getUTCDay(), nth: Math.ceil(Number(day) / 7) };
}

function nextDrawDate(dateText) {
  const date = new Date(`${dateText}T12:00:00Z`);
  if (date.getUTCDay() === 0) date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

function estimatePeriod(draws, dateText) {
  const latest = draws.at(-1);
  const year = Number(dateText.slice(0, 4));
  const latestYear = Number(latest.date.slice(0, 4));
  const start = year === latestYear
    ? new Date(`${latest.date}T12:00:00Z`)
    : new Date(Date.UTC(year, 0, 0, 12));
  let issue = year === latestYear ? latest.period % 1000000 : 0;
  const end = new Date(`${dateText}T12:00:00Z`);
  while (start < end) {
    start.setUTCDate(start.getUTCDate() + 1);
    if (start.getUTCDay() !== 0) issue += 1;
  }
  return (year - 1911) * 1000000 + issue;
}

export function resolveAnchor(draws, { date, period } = {}) {
  if (!draws.length) return null;
  const hasPeriod = period != null && period !== '';
  if (hasPeriod && (!Number.isInteger(Number(period)) || Number(period) < 1)) {
    throw new Error('請輸入有效期別');
  }
  if (hasPeriod) {
    const requested = Number(period);
    const found = draws.find((draw) => draw.period === requested);
    if (found) return found;
    if (!date) throw new Error(`找不到期別 ${period}`);
  }
  weekdaySlot(date);
  if (date < draws[0].date) throw new Error('所選日期早於資料庫的第一期');
  const targetDate = nextDrawDate(date);
  const exact = draws.find((draw) => draw.date === targetDate);
  if (hasPeriod) {
    const requested = Number(period);
    const fullPeriod = requested < 1000
      ? (Number(targetDate.slice(0, 4)) - 1911) * 1000000 + requested
      : requested;
    if (exact && exact.period !== fullPeriod) throw new Error('輸入期別與所選日期不符');
    if (exact) return exact;
    return { date: targetDate, period: fullPeriod, numbers: [], pending: true, periodEstimated: false };
  }
  if (exact) return exact;
  if (targetDate <= draws.at(-1).date) {
    const next = draws.find((draw) => draw.date > targetDate);
    if (next) return next;
    throw new Error('所選日期沒有開獎紀錄');
  }
  return {
    date: targetDate,
    period: estimatePeriod(draws, targetDate),
    numbers: [],
    pending: true,
    periodEstimated: true,
  };
}

function shiftMonth(year, month, offset) {
  const date = new Date(Date.UTC(year, month - 1 - offset, 1, 12));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1 };
}

export function referenceGroups(draws, anchor) {
  const year = Number(anchor.date.slice(0, 4));
  const month = Number(anchor.date.slice(5, 7));
  const day = Number(anchor.date.slice(8, 10));
  const slot = weekdaySlot(anchor.date);
  const previousYears = new Set(Array.from({ length: 5 }, (_, i) => year - i - 1));
  const previousMonths = new Set(Array.from({ length: 12 }, (_, i) => {
    const shifted = shiftMonth(year, month, i + 1);
    return `${shifted.year}-${String(shifted.month).padStart(2, '0')}`;
  }));
  const inPreviousYear = (draw) => previousYears.has(Number(draw.date.slice(0, 4)));
  const sameSlot = (draw) => {
    const candidate = weekdaySlot(draw.date);
    return candidate.weekday === slot.weekday && candidate.nth === slot.nth;
  };
  const groups = [
    { key: 'period', title: '前五年・同期數', description: `每年的第 ${anchor.period % 1000} 期`, matches: draws.filter((draw) =>
      inPreviousYear(draw) && draw.period % 1000 === anchor.period % 1000) },
    { key: 'date', title: '前五年・同日期', description: `${month} 月 ${day} 日`, matches: draws.filter((draw) =>
      inPreviousYear(draw) && Number(draw.date.slice(5, 7)) === month && Number(draw.date.slice(8, 10)) === day) },
    { key: 'weekday', title: '前五年・同週次', description: `同月第 ${slot.nth} 個星期${'日一二三四五六'[slot.weekday]}`, matches: draws.filter((draw) =>
      inPreviousYear(draw) && Number(draw.date.slice(5, 7)) === month && sameSlot(draw)) },
    { key: 'month-date', title: '前十二月・同日期', description: `每月 ${day} 日`, matches: draws.filter((draw) =>
      previousMonths.has(draw.date.slice(0, 7)) && Number(draw.date.slice(8, 10)) === day) },
    { key: 'month-weekday', title: '前十二月・同週次', description: `每月第 ${slot.nth} 個星期${'日一二三四五六'[slot.weekday]}`, matches: draws.filter((draw) =>
      previousMonths.has(draw.date.slice(0, 7)) && sameSlot(draw)) },
  ];
  return groups.map((group) => ({ ...group, matches: group.matches.reverse() }));
}
