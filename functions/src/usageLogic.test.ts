import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  activeHeatSource,
  formatDuration,
  HEARTBEAT_MS,
  MAX_GAP_MS,
  parseSession,
  planUsage,
  splitByDay,
  todayUsage,
} from './usageLogic';

/** Milliseconds for a wall-clock time in Pakistan (UTC+5, no daylight saving). */
function pkt(date: string, time: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const [h, min, sec = 0] = time.split(':').map(Number);
  return Date.UTC(y, m - 1, d, h - 5, min, sec);
}

const DAY = '2026-11-29';
const MIN = 60_000;

describe('activeHeatSource', () => {
  it('counts only while on with a known source', () => {
    assert.equal(activeHeatSource({ isOn: true, Heat_source: 0 }), 0);
    assert.equal(activeHeatSource({ isOn: true, Heat_source: 1 }), 1);
    assert.equal(activeHeatSource({ isOn: true, Heat_source: '1' }), 1);
    assert.equal(activeHeatSource({ isOn: false, Heat_source: 0 }), null);
    assert.equal(activeHeatSource({ isOn: true }), null);
    assert.equal(activeHeatSource({ isOn: true, Heat_source: 2 }), null);
    assert.equal(activeHeatSource({ isOn: true, Heat_source: '' }), null);
    assert.equal(activeHeatSource(null), null);
  });
});

describe('parseSession', () => {
  it('rejects broken sessions', () => {
    assert.equal(parseSession(null), null);
    assert.equal(parseSession({ source: 5, since: 1, seenAt: 2 }), null);
    assert.equal(parseSession({ source: 0, since: 10, seenAt: 5 }), null);
    assert.deepEqual(parseSession({ source: 1, since: 10 }), { source: 1, since: 10, seenAt: 10 });
  });
});

describe('splitByDay', () => {
  it('keeps a same-day interval on one day', () => {
    assert.deepEqual(splitByDay(pkt(DAY, '10:00'), pkt(DAY, '11:02')), { [DAY]: 62 * 60 });
  });
  it('splits at local midnight (Asia/Karachi)', () => {
    assert.deepEqual(splitByDay(pkt(DAY, '23:50'), pkt('2026-11-30', '00:20')), {
      [DAY]: 10 * 60,
      '2026-11-30': 20 * 60,
    });
  });
  it('returns nothing for an empty or backwards interval', () => {
    assert.deepEqual(splitByDay(pkt(DAY, '10:00'), pkt(DAY, '10:00')), {});
    assert.deepEqual(splitByDay(pkt(DAY, '11:00'), pkt(DAY, '10:00')), {});
  });
});

describe('planUsage', () => {
  const t0 = pkt(DAY, '07:00');

  it('starts a count when the geyser turns on with gas', () => {
    const plan = planUsage(null, { isOn: true, Heat_source: 0 }, t0);
    assert.equal(plan.sessionChanged, true);
    assert.deepEqual(plan.session, { source: 0, since: t0, seenAt: t0 });
    assert.deepEqual(plan.add, {});
  });

  it('does nothing while off and nothing is counted', () => {
    const plan = planUsage(null, { isOn: false, Heat_source: 0 }, t0);
    assert.equal(plan.sessionChanged, false);
    assert.equal(plan.session, null);
  });

  it('only refreshes the heartbeat while the same source keeps heating', () => {
    const session = { source: 0, since: t0, seenAt: t0 };
    const early = planUsage(session, { isOn: true, Heat_source: 0 }, t0 + HEARTBEAT_MS - 1);
    assert.equal(early.sessionChanged, false);
    const later = planUsage(session, { isOn: true, Heat_source: 0 }, t0 + HEARTBEAT_MS);
    assert.equal(later.sessionChanged, true);
    assert.deepEqual(later.session, { source: 0, since: t0, seenAt: t0 + HEARTBEAT_MS });
    assert.deepEqual(later.add, {});
  });

  it('adds the time when the geyser turns off', () => {
    const session = { source: 0, since: t0, seenAt: t0 + 2 * MIN };
    const plan = planUsage(session, { isOn: false, Heat_source: 0 }, t0 + 3 * MIN);
    assert.equal(plan.session, null);
    assert.deepEqual(plan.add, { [DAY]: { gasSeconds: 180 } });
  });

  it('switches from gas to electric (hybrid)', () => {
    const session = { source: 0, since: t0, seenAt: t0 + 2 * MIN };
    const now = t0 + 2 * MIN + 30_000;
    const plan = planUsage(session, { isOn: true, Heat_source: 1 }, now);
    assert.deepEqual(plan.add, { [DAY]: { gasSeconds: 150 } });
    assert.deepEqual(plan.session, { source: 1, since: now, seenAt: now });
  });

  it('counts only until the last heartbeat after a long gap (phone was off)', () => {
    const session = { source: 1, since: t0, seenAt: t0 + 10 * MIN };
    const now = t0 + 10 * MIN + MAX_GAP_MS + 1;
    const plan = planUsage(session, { isOn: true, Heat_source: 1 }, now);
    assert.deepEqual(plan.add, { [DAY]: { electricSeconds: 600 } });
    // Still heating: a fresh count starts now.
    assert.deepEqual(plan.session, { source: 1, since: now, seenAt: now });
  });

  it('splits a count across midnight', () => {
    const since = pkt(DAY, '23:58');
    const session = { source: 0, since, seenAt: since + 2 * MIN };
    const plan = planUsage(session, { isOn: false }, since + 3 * MIN);
    assert.deepEqual(plan.add, { [DAY]: { gasSeconds: 120 }, '2026-11-30': { gasSeconds: 60 } });
  });

  it('treats a broken session as none', () => {
    const plan = planUsage({ source: 9 }, { isOn: true, Heat_source: 1 }, t0);
    assert.deepEqual(plan.add, {});
    assert.deepEqual(plan.session, { source: 1, since: t0, seenAt: t0 });
  });
});

describe('todayUsage', () => {
  const now = pkt(DAY, '12:00');

  it('adds the running count to the stored totals', () => {
    const usage = todayUsage({ gasSeconds: 3600, electricSeconds: 0 }, { source: 0, since: now - 5 * MIN, seenAt: now - MIN }, now);
    assert.deepEqual(usage, { gasSeconds: 3900, electricSeconds: 0 });
  });

  it('counts only today\'s part of a session that began yesterday', () => {
    const since = pkt('2026-11-28', '23:30');
    const usage = todayUsage(null, { source: 1, since, seenAt: pkt(DAY, '00:20') }, pkt(DAY, '00:21'));
    assert.deepEqual(usage, { gasSeconds: 0, electricSeconds: 21 * 60 });
  });

  it('stops at the heartbeat when nobody is watching', () => {
    const usage = todayUsage(null, { source: 0, since: now - 60 * MIN, seenAt: now - 30 * MIN }, now);
    assert.deepEqual(usage, { gasSeconds: 30 * 60, electricSeconds: 0 });
  });

  it('handles missing data', () => {
    assert.deepEqual(todayUsage(undefined, undefined, now), { gasSeconds: 0, electricSeconds: 0 });
  });
});

describe('formatDuration', () => {
  it('formats like "1 hr 2 min"', () => {
    assert.equal(formatDuration(0), '0 min');
    assert.equal(formatDuration(30), '< 1 min');
    assert.equal(formatDuration(45 * 60), '45 min');
    assert.equal(formatDuration(62 * 60), '1 hr 2 min');
    assert.equal(formatDuration(120 * 60), '2 hr');
  });
});
