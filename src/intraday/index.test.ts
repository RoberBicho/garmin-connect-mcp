import { describe, it, expect } from 'vitest';
import { syncIntraday, nextDate, type IntradaySource, type Upsert } from './index';

function hrPoints(n: number): [number, number][] {
  return Array.from({ length: n }, (_, i) => [1795906800000 + i * 60000, 60]);
}

function fakeSource(hrCount: number): IntradaySource & { sleepDates: string[] } {
  const sleepDates: string[] = [];
  return {
    sleepDates,
    getHeartRate: async () => ({ heartRateValues: hrPoints(hrCount) }),
    getStress: async () => ({ stressValuesArray: [[1795906800000, 20], [1795906980000, -1]], bodyBatteryValuesArray: [[1795906800000, 'MEASURED', 50, 2]] }),
    getRespiration: async () => ({ respirationValuesArray: [[1795906800000, 14]] }),
    getSleepData: async (d: string) => {
      sleepDates.push(d);
      return d === '2026-11-30'
        ? { dailySleepDTO: { sleepStartTimestampGMT: 1795990680000, sleepEndTimestampGMT: 1796022360000 } }
        : {};
    },
  };
}

function recorder(): Upsert & { calls: { table: string; onConflict: string; rows: unknown[] }[] } {
  const calls: { table: string; onConflict: string; rows: unknown[] }[] = [];
  const fn = (async (table: string, rows: unknown[], onConflict: string) => {
    calls.push({ table, onConflict, rows });
  }) as Upsert & { calls: typeof calls };
  fn.calls = calls;
  return fn;
}

describe('nextDate', () => {
  it('adds one calendar day across month ends', () => {
    expect(nextDate('2026-11-30')).toBe('2026-12-01');
    expect(nextDate('2026-12-31')).toBe('2027-01-01');
  });
});

describe('syncIntraday', () => {
  it('upserts intraday rows in batches of 1000 on (ts, metric)', async () => {
    const upsert = recorder();
    const result = await syncIntraday(fakeSource(2500), '2026-11-29', upsert);
    const intraday = upsert.calls.filter((c) => c.table === 'garmin_intraday');
    expect(intraday.map((c) => c.rows.length)).toEqual([1000, 1000, 503]);
    expect(intraday.every((c) => c.onConflict === 'ts,metric')).toBe(true);
    expect(result.intraday).toBe(2503);
  });

  it('reads sleep for the date and the next day and upserts the nights found on date', async () => {
    const upsert = recorder();
    const source = fakeSource(1);
    const result = await syncIntraday(source, '2026-11-29', upsert);
    expect(source.sleepDates.sort()).toEqual(['2026-11-29', '2026-11-30']);
    const sleep = upsert.calls.filter((c) => c.table === 'sleep_windows');
    expect(sleep).toHaveLength(1);
    expect(sleep[0]!.onConflict).toBe('date');
    expect(sleep[0]!.rows).toEqual([
      { date: '2026-11-30', sleep_start: new Date(1795990680000).toISOString(), sleep_end: new Date(1796022360000).toISOString() },
    ]);
    expect(result.sleepWindows).toBe(1);
  });

  it('propagates Garmin errors so the job fails', async () => {
    const source = { ...fakeSource(1), getStress: async () => { throw new Error('429'); } };
    await expect(syncIntraday(source, '2026-11-29', recorder())).rejects.toThrow('429');
  });
});
