import { Decoder, Stream } from '@garmin/fitsdk';
import { GarminClient } from './client';
import { buildStrengthFit, type WorkoutExerciseDto } from './fit-builder';

const GARMIN_EMAIL = process.env.GARMIN_EMAIL;
const GARMIN_PASSWORD = process.env.GARMIN_PASSWORD;
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const DRY_RUN = process.env.DRY_RUN === 'true';

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('Error: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
  process.exit(1);
}

if (!DRY_RUN && (!GARMIN_EMAIL || !GARMIN_PASSWORD)) {
  console.error('Error: GARMIN_EMAIL and GARMIN_PASSWORD are required (unless DRY_RUN=true)');
  process.exit(1);
}

type SupabaseSet = {
  reps?: number | null;
  weight_kg?: number | null;
  duration_secs?: number | null;
};

type SupabaseExercise = {
  exercise_order: number;
  garmin_category: string;
  garmin_exercise_name: string | null;
  sets: SupabaseSet[];
};

type SupabaseSession = {
  id: string;
  performed_at: string;
  name: string | null;
  workout_exercises: SupabaseExercise[];
};

const supabaseHeaders = {
  apikey: SUPABASE_SERVICE_ROLE_KEY,
  Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
  'Content-Type': 'application/json',
};

async function fetchPendingSessions(): Promise<SupabaseSession[]> {
  const url =
    `${SUPABASE_URL}/rest/v1/workout_sessions` +
    `?sync_status=eq.pending` +
    `&select=id,performed_at,name,workout_exercises(exercise_order,garmin_category,garmin_exercise_name,sets)` +
    `&order=performed_at.asc`;

  const res = await fetch(url, { headers: supabaseHeaders });
  if (!res.ok) throw new Error(`Supabase fetch failed ${res.status}: ${await res.text()}`);
  return (await res.json()) as SupabaseSession[];
}

async function markSession(
  id: string,
  patch: Record<string, unknown>,
): Promise<void> {
  const url = `${SUPABASE_URL}/rest/v1/workout_sessions?id=eq.${id}`;
  const res = await fetch(url, {
    method: 'PATCH',
    headers: { ...supabaseHeaders, Prefer: 'return=minimal' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(`Supabase patch failed ${res.status}: ${await res.text()}`);
}

function toExercises(session: SupabaseSession): WorkoutExerciseDto[] {
  return [...session.workout_exercises]
    .sort((a, b) => a.exercise_order - b.exercise_order)
    .map((exercise) => ({
      category: exercise.garmin_category,
      exerciseName: exercise.garmin_exercise_name,
      sets: (exercise.sets ?? []).map((set) => ({
        reps: set.reps ?? null,
        weightKg: set.weight_kg ?? null,
        durationSecs: set.duration_secs ?? null,
      })),
    }));
}

function extractActivityId(uploadResult: unknown): number | null {
  const result = uploadResult as {
    detailedImportResult?: { successes?: Array<{ internalId?: number }> };
  };
  const internalId = result?.detailedImportResult?.successes?.[0]?.internalId;
  return typeof internalId === 'number' ? internalId : null;
}

function validateFit(bytes: Uint8Array): void {
  const stream = Stream.fromByteArray(bytes);
  const decoder = new Decoder(stream);
  if (!decoder.checkIntegrity()) throw new Error('FIT integrity check failed');
  const { errors } = decoder.read();
  if (errors.length > 0) throw new Error(`FIT decode errors: ${errors.join(', ')}`);
}

async function main(): Promise<void> {
  const sessions = await fetchPendingSessions();
  console.error(`Pending sessions: ${sessions.length}${DRY_RUN ? ' (DRY_RUN)' : ''}`);

  if (sessions.length === 0) return;

  const client = DRY_RUN ? null : new GarminClient(GARMIN_EMAIL!, GARMIN_PASSWORD!);

  for (const session of sessions) {
    const label = `${session.name ?? 'workout'} @ ${session.performed_at} (${session.id})`;
    try {
      const exercises = toExercises(session);
      const totalSets = exercises.reduce((sum, e) => sum + e.sets.length, 0);
      const fit = buildStrengthFit({
        performedAt: new Date(session.performed_at),
        name: session.name,
        exercises,
      });
      validateFit(fit);
      console.error(`Built FIT for ${label}: ${exercises.length} exercises, ${totalSets} sets, ${fit.length} bytes`);

      if (DRY_RUN) continue;

      const uploadResult = await client!.uploadActivity(fit, `${session.id}.fit`);
      const activityId = extractActivityId(uploadResult);
      await markSession(session.id, {
        sync_status: 'synced',
        garmin_activity_id: activityId,
        synced_at: new Date().toISOString(),
        error_message: null,
      });
      console.error(`Synced ${label}${activityId ? ` -> activity ${activityId}` : ''}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`Failed ${label}: ${message}`);
      if (!DRY_RUN) {
        await markSession(session.id, { sync_status: 'error', error_message: message }).catch(() => {});
      }
    }
  }

  console.error('Workout sync complete.');
}

main().catch((error) => {
  console.error('Fatal error during workout sync:', error);
  process.exit(1);
});
