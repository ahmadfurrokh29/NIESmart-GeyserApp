import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { addDays, percentChange, previousLabel, rangeNeeded, summarizePeriod } from './usageStats';

const HOUR = 3600;
const day = (gas: number, electric = 0) => ({ gasSeconds: gas, electricSeconds: electric });

// Wednesday 2 Dec 2026.
const TODAY = '2026-12-02';

describe('addDays', () => {
  it('crosses months and years', () => {
    assert.equal(addDays('2026-11-30', 1), '2026-12-01');
    assert.equal(addDays('2026-01-01', -1), '2025-12-31');
    assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  });
});

describe('summarizePeriod: week', () => {
  it('runs Monday to Sunday and labels days', () => {
    const s = summarizePeriod('week', 0, TODAY, {});
    assert.equal(s.start, '2026-11-30');
    assert.equal(s.end, '2026-12-06');
    assert.equal(s.title, '30 Nov – 6 Dec 2026');
    assert.deepEqual(s.buckets.map((b) => b.label), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    assert.deepEqual(s.buckets.map((b) => b.future), [false, false, false, true, true, true, true]);
    assert.equal(s.inProgress, true);
  });

  it('sums the week and averages over the days so far', () => {
    const s = summarizePeriod('week', 0, TODAY, {
      '2026-11-29': day(HOUR), // previous week
      '2026-11-30': day(HOUR, HOUR),
      '2026-12-01': day(0, HOUR),
      '2026-12-02': day(HOUR),
    });
    assert.deepEqual(s.totals, { gasSeconds: 2 * HOUR, electricSeconds: 2 * HOUR });
    assert.equal(s.averageSeconds, Math.round((4 * HOUR) / 3));
    assert.equal(s.averageUnit, 'day');
  });

  it('compares with last week up to the same weekday', () => {
    const s = summarizePeriod('week', 0, TODAY, {
      '2026-11-23': day(HOUR), // last Mon: counted
      '2026-11-25': day(HOUR), // last Wed: counted (same point)
      '2026-11-26': day(10 * HOUR), // last Thu: after the same point, not counted
      '2026-11-30': day(3 * HOUR),
    });
    assert.equal(s.comparison.previousSeconds, 2 * HOUR);
    assert.equal(s.comparison.percent, 50);
  });

  it('compares a finished week with the whole week before', () => {
    const s = summarizePeriod('week', -1, TODAY, {
      '2026-11-16': day(HOUR),
      '2026-11-22': day(HOUR),
      '2026-11-23': day(HOUR),
    });
    assert.equal(s.title, '23 – 29 Nov 2026');
    assert.equal(s.inProgress, false);
    assert.equal(s.comparison.previousSeconds, 2 * HOUR);
    assert.equal(s.comparison.percent, -50);
    assert.equal(s.averageSeconds, Math.round(HOUR / 7));
  });

  it('titles a week that crosses the year', () => {
    assert.equal(summarizePeriod('week', 0, '2026-01-01', {}).title, '29 Dec 2025 – 4 Jan 2026');
  });
});

describe('summarizePeriod: month', () => {
  it('has one bucket per day', () => {
    const s = summarizePeriod('month', -1, TODAY, {});
    assert.equal(s.title, 'November 2026');
    assert.equal(s.buckets.length, 30);
    assert.equal(s.buckets[0].label, '1');
    assert.equal(s.buckets[0].longLabel, 'Sun 1 Nov');
    assert.equal(summarizePeriod('month', -10, TODAY, {}).buckets.length, 28); // Feb 2026
  });

  it('compares with last month up to the same day (clamped)', () => {
    const s = summarizePeriod('month', 0, '2026-03-31', {
      '2026-02-28': day(HOUR),
      '2026-03-01': day(HOUR),
    });
    assert.equal(s.comparison.previousSeconds, HOUR);
    assert.equal(s.comparison.percent, 0);
  });
});

describe('summarizePeriod: year', () => {
  it('has 12 month buckets and a per-month average', () => {
    const s = summarizePeriod('year', 0, TODAY, {
      '2026-01-15': day(HOUR),
      '2026-11-29': day(0, 2 * HOUR),
      '2026-12-01': day(HOUR),
      '2025-12-31': day(5 * HOUR),
    });
    assert.equal(s.title, '2026');
    assert.equal(s.buckets.length, 12);
    assert.equal(s.buckets[0].gasSeconds, HOUR);
    assert.equal(s.buckets[10].electricSeconds, 2 * HOUR);
    assert.equal(s.buckets[11].future, false);
    assert.equal(s.averageUnit, 'month');
    assert.equal(s.averageSeconds, Math.round((4 * HOUR) / 12));
  });

  it('compares with last year up to the same date', () => {
    const s = summarizePeriod('year', 0, TODAY, {
      '2025-12-02': day(HOUR), // same date last year: counted
      '2025-12-03': day(HOUR), // after it: not counted
      '2026-05-01': day(2 * HOUR),
    });
    assert.equal(s.comparison.previousSeconds, HOUR);
    assert.equal(s.comparison.percent, 100);
  });

  it('marks future months', () => {
    const s = summarizePeriod('year', 0, '2026-03-10', {});
    assert.deepEqual(s.buckets.slice(0, 4).map((b) => b.future), [false, false, false, true]);
  });
});

describe('helpers', () => {
  it('percentChange is null without a previous value', () => {
    assert.equal(percentChange(10, 0), null);
    assert.equal(percentChange(5, 10), -50);
  });
  it('rangeNeeded covers this and the previous period', () => {
    assert.deepEqual(rangeNeeded('month', 0, TODAY), { from: '2026-11-01', to: '2026-12-31' });
    assert.deepEqual(rangeNeeded('week', 0, TODAY), { from: '2026-11-23', to: '2026-12-06' });
  });
  it('previousLabel wording', () => {
    assert.equal(previousLabel('week', 0), 'last week');
    assert.equal(previousLabel('year', -2), 'the year before');
  });
  it('ignores junk values', () => {
    const s = summarizePeriod('week', 0, TODAY, { '2026-12-01': { gasSeconds: 'x', electricSeconds: -5 } });
    assert.deepEqual(s.totals, { gasSeconds: 0, electricSeconds: 0 });
    assert.equal(summarizePeriod('week', 0, TODAY, null).totals.gasSeconds, 0);
  });
});
