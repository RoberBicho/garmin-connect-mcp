import { GarminClient } from './client';

const GARMIN_EMAIL = process.env.GARMIN_EMAIL;
const GARMIN_PASSWORD = process.env.GARMIN_PASSWORD;
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const SUPABASE_TABLE = process.env.SUPABASE_CALORIES_TABLE || 'daily_calories';

if (!GARMIN_EMAIL || !GARMIN_PASSWORD) {
  console.error('Error: GARMIN_EMAIL and GARMIN_PASSWORD are required');
  process.exit(1);
}

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('Error: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
  process.exit(1);
}

function todayString(): string {
  return new Date().toISOString().split('T')[0]!;
}

async function upsertToSupabase(row: Record<string, unknown>): Promise<void> {
  const url = `${SUPABASE_URL}/rest/v1/${SUPABASE_TABLE}?on_conflict=date`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY!,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify(row),
  });
  if (!res.ok) {
    throw new Error(`Supabase returned ${res.status}: ${await res.text()}`);
  }
}

async function syncCalories(client: GarminClient, date: string): Promise<void> {
  console.error(`Syncing calories for ${date}...`);

  const summaryRaw = await client.getDailySummary(date).catch(() => null);
  const summary = summaryRaw as Record<string, unknown> | null;

  const row = {
    date,
    total_kcal: summary?.totalKilocalories ?? null,
    active_kcal: summary?.activeKilocalories ?? null,
    bmr_kcal: summary?.bmrKilocalories ?? null,
  };

  await upsertToSupabase(row);
  console.error(`Calories row upserted: ${JSON.stringify(row)}`);
}

async function main(): Promise<void> {
  const date = process.env.SYNC_DATE || todayString();
  const client = new GarminClient(GARMIN_EMAIL!, GARMIN_PASSWORD!);

  console.error(`Starting Garmin calories sync for date: ${date}`);

  await syncCalories(client, date);

  console.error('Calories sync complete.');
}

main().catch((error) => {
  console.error('Fatal error during calories sync:', error);
  process.exit(1);
});
