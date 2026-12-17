import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  analyzeDraws, digitSum, mergeDraws, normalizeDraws, officialMonthDraws, referenceGroups,
  resolveAnchor, weekdaySlot,
} from '../docs/logic.mjs';

const sample = normalizeDraws({
  draws: [
    { period: 115000194, date: '2026-08-11', numbers: [1, 2, 3, 4, 5] },
    { period: 114000194, date: '2025-08-11', numbers: [10, 11, 12, 13, 14] },
    { period: 113000194, date: '2024-08-11', numbers: [19, 20, 21, 28, 39] },
    { period: 115000195, date: '2026-08-12', numbers: [30, 31, 32, 33, 34] },
  ],
});

test('官方近期資料可補入並更新已發布的開獎紀錄', () => {
  const official = officialMonthDraws({ content: { daily539Res: [
    { period: 115000195, lotteryDate: '2026-08-12T00:00:00', drawNumberSize: [34, 33, 32, 31, 30] },
    { period: 115000196, lotteryDate: '2026-08-13T00:00:00', drawNumberSize: [6, 1, 15, 27, 28] },
  ] } });
  const merged = mergeDraws(sample, official);
  assert.equal(merged.length, sample.length + 1);
  assert.deepEqual(merged.at(-1), {
    period: 115000196, date: '2026-08-13', numbers: [1, 6, 15, 27, 28],
  });
  assert.throws(() => officialMonthDraws({ content: {} }), /官方開獎資料格式不正確/);
});

test('合數與只統計符合號碼的篩選與 Python 語意一致', () => {
  assert.equal(digitSum(19), 10);
  assert.equal(digitSum(28), 10);
  const periodFilter = analyzeDraws(sample, { year: 2024, heValues: [10], weiValues: [9] });
  assert.equal(periodFilter.drawCount, 1);
  assert.equal(periodFilter.numberCount, 5);
  const numberFilter = analyzeDraws(sample, {
    year: 2024, heValues: [10], weiValues: [9], matchNumbersOnly: true,
  });
  assert.equal(numberFilter.drawCount, 1);
  assert.equal(numberFilter.numberCount, 1);
  assert.equal(numberFilter.he.counts[10], 1);
  assert.equal(numberFilter.wei.counts[9], 1);
});

test('跨年同期數參照不包含基準年', () => {
  const anchor = resolveAnchor(sample, { period: 115000194 });
  const groups = referenceGroups(sample, anchor);
  assert.deepEqual(groups[0].matches.map((draw) => draw.period), [114000194, 113000194]);
  assert.equal(weekdaySlot('2026-08-11').nth, 2);
});

test('未開獎日期仍以所選日期作歷史參照', () => {
  const target = resolveAnchor(sample, { date: '2026-08-13' });
  assert.equal(target.date, '2026-08-13');
  assert.equal(target.period, 115000196);
  assert.equal(target.pending, true);
  assert.deepEqual(target.numbers, []);
  assert.throws(() => resolveAnchor(sample, { period: 999 }), /找不到期別/);
  assert.throws(() => resolveAnchor(sample, { date: '2026-02-30' }), /日期格式不正確/);
});

test('真實資料可正確計算所有期別與 2024 年的統計', async () => {
  const payload = JSON.parse(await readFile(new URL('../data/daily539_cache.json', import.meta.url), 'utf8'));
  const draws = normalizeDraws(payload);
  assert.ok(draws.length >= 5955);
  const all = analyzeDraws(draws);
  assert.equal(all.numberCount, draws.length * 5);
  assert.equal(analyzeDraws(draws, { year: 2024 }).drawCount, 314);
});

test('11 月 18 至 24 日可在開獎前查閱各日期的歷史參照', async () => {
  const payload = JSON.parse(await readFile(new URL('../data/daily539_cache.json', import.meta.url), 'utf8'));
  const beforeDraw = normalizeDraws(payload).filter((draw) => draw.date <= '2026-10-27');
  const expected = [
    ['2026-11-18', '2026-11-18', 279],
    ['2026-11-19', '2026-11-19', 280],
    ['2026-11-20', '2026-11-20', 281],
    ['2026-11-21', '2026-11-21', 282],
    ['2026-11-22', '2026-11-23', 283],
    ['2026-11-23', '2026-11-23', 283],
    ['2026-11-24', '2026-11-24', 284],
  ];
  for (const [requested, targetDate, issue] of expected) {
    const anchor = resolveAnchor(beforeDraw, { date: requested });
    assert.equal(anchor.date, targetDate);
    assert.equal(anchor.period, 115000000 + issue);
    assert.equal(anchor.pending, true);
    const groups = referenceGroups(beforeDraw, anchor);
    assert.equal(groups.length, 5);
    assert.ok(groups[0].matches.every((draw) => draw.period % 1000 === issue));
    assert.ok(groups.slice(0, 3).every((group) => group.matches.every((draw) =>
      Number(draw.date.slice(0, 4)) >= 2021 && Number(draw.date.slice(0, 4)) <= 2025)));
  }
  const manual = resolveAnchor(beforeDraw, { date: '2026-11-18', period: 279 });
  assert.equal(manual.period, 115000279);
  assert.equal(manual.periodEstimated, false);
  const published = resolveAnchor(normalizeDraws(payload), { date: '2026-11-18' });
  assert.equal(published.period, 115000279);
  assert.equal(published.pending, undefined);
  const sunday = resolveAnchor(normalizeDraws(payload), { date: '2026-11-22' });
  assert.equal(sunday.date, '2026-11-23');
  assert.equal(sunday.period, 115000283);
});
