import { parseHeartRate, parseRespiration, parseSleepWindow, parseStress, type IntradayRow, type SleepWindow } from './parse';

export * from './parse';

export type IntradaySource = {
  getHeartRate(date: string): Promise<unknown>;
  getStress(date: string): Promise<unknown>;
  getRespiration(date: string): Promise<unknown>;
  getSleepData(date: string): Promise<unknown>;
};

export type Upsert = (table: string, rows: unknown[], onConflict: string) => Promise<void>;

export type IntradaySyncResult = { intraday: number; sleepWindows: number };

const BATCH_SIZE = 1000;

export function nextDate(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

// One day of intraday series -> garmin_intraday, plus the nights that end on
// `date` and on the next day -> sleep_windows (Garmin files a night under its
// wake-up date, so the night after `date` is stored as date + 1).
export async function syncIntraday(source: IntradaySource, date: string, upsert: Upsert): Promise<IntradaySyncResult> {
  const rows: IntradayRow[] = [
    ...parseHeartRate(await source.getHeartRate(date)),
    ...parseStress(await source.getStress(date)),
    ...parseRespiration(await source.getRespiration(date)),
  ];
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    await upsert('garmin_intraday', rows.slice(i, i + BATCH_SIZE), 'ts,metric');
  }

  const windows: SleepWindow[] = [];
  for (const d of [date, nextDate(date)]) {
    const w = parseSleepWindow(await source.getSleepData(d), d);
    if (w) windows.push(w);
  }
  if (windows.length > 0) await upsert('sleep_windows', windows, 'date');

  return { intraday: rows.length, sleepWindows: windows.length };
}
