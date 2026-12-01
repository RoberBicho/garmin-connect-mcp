import { describe, it, expect } from 'vitest';
import heartRate from './fixtures/heart-rate.json';
import stress from './fixtures/stress.json';
import respiration from './fixtures/respiration.json';
import sleep from './fixtures/sleep.json';
import { parseHeartRate, parseStress, parseRespiration, parseSleepWindow, type IntradayRow } from './parse';

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function expectClean(rows: IntradayRow[]): void {
  expect(rows.length).toBeGreaterThan(0);
  for (const row of rows) {
    expect(row.ts).toMatch(ISO);
    expect(typeof row.value).toBe('number');
    expect(Number.isFinite(row.value)).toBe(true);
    expect(row.value).toBeGreaterThanOrEqual(0);
  }
}

describe('parseHeartRate', () => {
  it('returns one hr row per non-null point with ISO timestamps', () => {
    const rows = parseHeartRate(heartRate);
    expectClean(rows);
    expect(rows.every((r) => r.metric === 'hr')).toBe(true);
    const nonNull = heartRate.heartRateValues.filter((v) => v[1] !== null).length;
    expect(rows).toHaveLength(nonNull);
    expect(rows[0]).toEqual({ ts: new Date(heartRate.heartRateValues[0]![0] as number).toISOString(), metric: 'hr', value: heartRate.heartRateValues[0]![1] });
  });

  it('returns [] for unexpected shapes', () => {
    expect(parseHeartRate(null)).toEqual([]);
    expect(parseHeartRate({})).toEqual([]);
    expect(parseHeartRate({ heartRateValues: 'x' })).toEqual([]);
  });
});

describe('parseStress', () => {
  it('returns stress rows without negative codes and body_battery rows from the level column', () => {
    const rows = parseStress(stress);
    expectClean(rows);
    const stressRows = rows.filter((r) => r.metric === 'stress');
    const bbRows = rows.filter((r) => r.metric === 'body_battery');
    expect(stressRows).toHaveLength(stress.stressValuesArray.filter((v) => (v[1] as number) >= 0).length);
    expect(bbRows).toHaveLength(stress.bodyBatteryValuesArray.length);
    expect(bbRows[0]!.value).toBe(stress.bodyBatteryValuesArray[0]![2]);
  });

  it('skips body battery points with a null level', () => {
    const rows = parseStress({ bodyBatteryValuesArray: [[1795906800000, 'MEASURED', null, 2], [1795906980000, 'MEASURED', 40, 2]] });
    expect(rows).toEqual([{ ts: new Date(1795906980000).toISOString(), metric: 'body_battery', value: 40 }]);
  });
});

describe('parseRespiration', () => {
  it('returns respiration rows without negative codes', () => {
    const rows = parseRespiration(respiration);
    expectClean(rows);
    expect(rows.every((r) => r.metric === 'respiration')).toBe(true);
    expect(rows).toHaveLength(respiration.respirationValuesArray.filter((v) => (v[1] as number) >= 0).length);
  });
});

describe('parseSleepWindow', () => {
  it('returns the night with start before end, dated by the given date', () => {
    const w = parseSleepWindow(sleep, '2026-11-30');
    expect(w).not.toBeNull();
    expect(w!.date).toBe('2026-11-30');
    expect(w!.sleep_start).toMatch(ISO);
    expect(w!.sleep_end).toMatch(ISO);
    expect(w!.sleep_start < w!.sleep_end).toBe(true);
    expect(w!.sleep_start).toBe(new Date(sleep.dailySleepDTO.sleepStartTimestampGMT).toISOString());
  });

  it('returns null when there is no sleep', () => {
    expect(parseSleepWindow({}, '2026-11-30')).toBeNull();
    expect(parseSleepWindow({ dailySleepDTO: { sleepStartTimestampGMT: null, sleepEndTimestampGMT: null } }, '2026-11-30')).toBeNull();
  });
});
