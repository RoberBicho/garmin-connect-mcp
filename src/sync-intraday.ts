import { GarminClient } from './client';
import { syncIntraday } from './intraday';

// Garmin intraday series (HR, stress, body battery, respiration) and sleep windows
// -> Supabase garmin_intraday / sleep_windows (MGC project). Default: yesterday.

const GARMIN_EMAIL = process.env.GARMIN_EMAIL;
const GARMIN_PASSWORD = process.env.GARMIN_PASSWORD;
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!GARMIN_EMAIL || !GARMIN_PASSWORD) {
  console.error('Error: GARMIN_EMAIL and GARMIN_PASSWORD are required');
  process.exit(1);
}

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('Error: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
  process.exit(1);
}

function yesterdayString(): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().split('T')[0]!;
}

async function upsertToSupabase(table: string, rows: unknown[], onConflict: string): Promise<void> {
  const url = `${SUPABASE_URL}/rest/v1/${table}?on_conflict=${onConflict}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY!,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify(rows),
  });
  if (!res.ok) {
    throw new Error(`Supabase ${table} returned ${res.status}: ${await res.text()}`);
  }
}

async function main(): Promise<void> {
  const date = process.env.SYNC_DATE || yesterdayString();
  const client = new GarminClient(GARMIN_EMAIL!, GARMIN_PASSWORD!);

  console.error(`Starting Garmin intraday sync for date: ${date}`);
  const result = await syncIntraday(client, date, upsertToSupabase);
  console.error(`Intraday sync complete: ${result.intraday} intraday rows, ${result.sleepWindows} sleep windows.`);
}

main().catch((error) => {
  console.error('Fatal error during intraday sync:', error);
  process.exit(1);
});
