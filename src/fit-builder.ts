import { Encoder, Profile } from '@garmin/fitsdk';

export type WorkoutSetDto = {
  reps?: number | null;
  weightKg?: number | null;
  durationSecs?: number | null;
};

export type WorkoutExerciseDto = {
  category: string;
  exerciseName?: string | null;
  sets: WorkoutSetDto[];
};

export type StrengthWorkoutDto = {
  performedAt: Date;
  name?: string | null;
  exercises: WorkoutExerciseDto[];
};

const DEFAULT_SET_DURATION_SECS = 60;

function toCamel(value: string): string {
  return value.toLowerCase().replace(/_([a-z0-9])/g, (_, char: string) => char.toUpperCase());
}

const exerciseCategoryByName = new Map<string, number>();
for (const [num, name] of Object.entries(Profile.types.exerciseCategory ?? {})) {
  exerciseCategoryByName.set(name, Number(num));
}

export function resolveCategory(category: string): number | undefined {
  return exerciseCategoryByName.get(toCamel(category));
}

export function resolveExerciseName(category: string, exerciseName: string): number | undefined {
  const table = Profile.types[`${toCamel(category)}ExerciseName`];
  if (!table) return undefined;
  const target = toCamel(exerciseName);
  for (const [num, name] of Object.entries(table)) {
    if (name === target) return Number(num);
  }
  return undefined;
}

export function buildStrengthFit(workout: StrengthWorkoutDto): Uint8Array {
  const encoder = new Encoder();
  const start = workout.performedAt;

  const emit = (mesgNum: number, mesg: Record<string, unknown>): void => {
    encoder.onMesg(mesgNum, mesg as unknown as Parameters<typeof encoder.onMesg>[1]);
  };

  emit(Profile.MesgNum.FILE_ID, {
    type: 'activity',
    manufacturer: 'garmin',
    product: 0,
    timeCreated: start,
    serialNumber: Math.floor(Math.random() * 1_000_000_000),
  });

  let cursor = new Date(start);
  let messageIndex = 0;

  for (const exercise of workout.exercises) {
    const categoryNumber = resolveCategory(exercise.category);
    if (categoryNumber === undefined) {
      throw new Error(`Unknown Garmin exercise category: ${exercise.category}`);
    }

    const exerciseNumber = exercise.exerciseName
      ? resolveExerciseName(exercise.category, exercise.exerciseName)
      : undefined;

    for (const set of exercise.sets) {
      const durationSecs = set.durationSecs ?? DEFAULT_SET_DURATION_SECS;
      emit(Profile.MesgNum.SET, {
        timestamp: cursor,
        startTime: cursor,
        setType: 'active',
        duration: durationSecs,
        repetitions: set.reps ?? null,
        weight: set.weightKg ?? null,
        category: [categoryNumber],
        categorySubtype: exerciseNumber === undefined ? null : [exerciseNumber],
        weightDisplayUnit: 'kilogram',
        messageIndex,
        wktStepIndex: messageIndex,
      });
      cursor = new Date(cursor.getTime() + durationSecs * 1000);
      messageIndex += 1;
    }
  }

  const totalTimerTime = Math.max(1, Math.round((cursor.getTime() - start.getTime()) / 1000));

  emit(Profile.MesgNum.LAP, {
    messageIndex: 0,
    timestamp: cursor,
    startTime: start,
    totalElapsedTime: totalTimerTime,
    totalTimerTime,
    event: 'lap',
    eventType: 'stop',
  });

  emit(Profile.MesgNum.SESSION, {
    messageIndex: 0,
    timestamp: cursor,
    startTime: start,
    totalElapsedTime: totalTimerTime,
    totalTimerTime,
    sport: 'training',
    subSport: 'strengthTraining',
    firstLapIndex: 0,
    numLaps: 1,
    event: 'session',
    eventType: 'stop',
  });

  emit(Profile.MesgNum.ACTIVITY, {
    timestamp: cursor,
    totalTimerTime,
    numSessions: 1,
    type: 'manual',
    event: 'activity',
    eventType: 'stop',
  });

  return encoder.close();
}
