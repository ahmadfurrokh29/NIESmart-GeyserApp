import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { nextTempAlert, parseTemperature } from './tempAlertLogic';

describe('parseTemperature', () => {
  it('reads numbers and numeric strings', () => {
    assert.equal(parseTemperature('42'), 42);
    assert.equal(parseTemperature('42.6'), 43);
    assert.equal(parseTemperature(101), 101);
  });
  it('rejects sensor errors and junk', () => {
    assert.equal(parseTemperature('-127'), null);
    assert.equal(parseTemperature('187'), null);
    assert.equal(parseTemperature(''), null);
    assert.equal(parseTemperature(undefined), null);
    assert.equal(parseTemperature('abc'), null);
  });
});

describe('nextTempAlert', () => {
  it('does nothing at normal temperatures', () => {
    assert.deepEqual(nextTempAlert(false, 60), { alerted: false, fire: false, clear: false });
  });
  it('does not fire at exactly 100', () => {
    assert.deepEqual(nextTempAlert(false, 100), { alerted: false, fire: false, clear: false });
  });
  it('fires once above 100', () => {
    assert.deepEqual(nextTempAlert(false, 101), { alerted: true, fire: true, clear: false });
    assert.deepEqual(nextTempAlert(true, 105), { alerted: true, fire: false, clear: false });
  });
  it('does not fire again while it stays between 95 and 100', () => {
    assert.deepEqual(nextTempAlert(true, 97), { alerted: true, fire: false, clear: false });
    assert.deepEqual(nextTempAlert(true, 101), { alerted: true, fire: false, clear: false });
  });
  it('resets below 95, then can fire again', () => {
    const cooled = nextTempAlert(true, 94);
    assert.deepEqual(cooled, { alerted: false, fire: false, clear: true });
    assert.deepEqual(nextTempAlert(cooled.alerted, 102), { alerted: true, fire: true, clear: false });
  });
  it('ignores sensor errors', () => {
    assert.deepEqual(nextTempAlert(true, null), { alerted: true, fire: false, clear: false });
    assert.deepEqual(nextTempAlert(false, null), { alerted: false, fire: false, clear: false });
  });
});
