// Parsers for Garmin intraday series (heart rate, stress, body battery, respiration)
// and the sleep window. Input is the raw JSON from GarminClient; output rows go to
// Supabase `garmin_intraday` / `sleep_windows` (MGC project).

export type IntradayMetric = 'hr' | 'stress' | 'body_battery' | 'respiration';

export type IntradayRow = {
  ts: string;
  metric: IntradayMetric;
  value: number;
};

export type SleepWindow = {
  date: string;
  sleep_start: string;
  sleep_end: string;
};

function field(raw: unknown, key: string): unknown {
  return raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>)[key] : undefined;
}

function toIso(ms: unknown): string | null {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

// Reads [timestampMs, ..., value at valueIndex, ...] tuples. Drops nulls and the
// negative codes Garmin uses for "no data" (-1 off wrist, -2 motion, ...).
function series(raw: unknown, key: string, metric: IntradayMetric, valueIndex: number): IntradayRow[] {
  const arr = field(raw, key);
  if (!Array.isArray(arr)) return [];
  const rows: IntradayRow[] = [];
  for (const item of arr) {
    if (!Array.isArray(item)) continue;
    const ts = toIso(item[0]);
    const value = item[valueIndex];
    if (ts === null || typeof value !== 'number' || !Number.isFinite(value) || value < 0) continue;
    rows.push({ ts, metric, value });
  }
  return rows;
}

export function parseHeartRate(raw: unknown): IntradayRow[] {
  return series(raw, 'heartRateValues', 'hr', 1);
}

export function parseStress(raw: unknown): IntradayRow[] {
  return [
    ...series(raw, 'stressValuesArray', 'stress', 1),
    // [timestamp, status, level, version]
    ...series(raw, 'bodyBatteryValuesArray', 'body_battery', 2),
  ];
}

export function parseRespiration(raw: unknown): IntradayRow[] {
  return series(raw, 'respirationValuesArray', 'respiration', 1);
}

// `date` is the wake-up date: Garmin files the night under the morning it ends.
export function parseSleepWindow(raw: unknown, date: string): SleepWindow | null {
  const dto = field(raw, 'dailySleepDTO');
  const start = toIso(field(dto, 'sleepStartTimestampGMT'));
  const end = toIso(field(dto, 'sleepEndTimestampGMT'));
  if (start === null || end === null || start >= end) return null;
  return { date, sleep_start: start, sleep_end: end };
}
