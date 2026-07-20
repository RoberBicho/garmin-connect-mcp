---
name: garmin-strength-workout-logger
description: Use when the user reports a strength or gym workout they have completed (e.g. "hoy hice pierna: sentadilla 4x10 60kg, prensa 3x12 100kg") and wants it recorded in Garmin. Translates each exercise to Garmin's exact vocabulary using the Supabase catalog, writes the session to Supabase, and triggers the GitHub workflow that uploads it to Garmin as a FIT activity.
version: 1.0.0
author: RoberTrainer
license: MIT
metadata:
  hermes:
    tags: [garmin, fitness, supabase, workout, logging]
    related_skills: []
---

# Garmin Strength Workout Logger

## Overview

Registra en Garmin Connect los entrenamientos de fuerza que el usuario dice haber hecho. El usuario habla en lenguaje natural; tú traduces al vocabulario exacto de Garmin, guardas la sesión en Supabase y disparas la sincronización. **No subes directamente a Garmin**: escribes en Supabase (estado `pending`) y un workflow de GitHub construye un fichero FIT y lo sube. Los secrets de Supabase y GitHub ya están configurados en el agente.

## When to Use

- El usuario describe un entreno de fuerza/gym ya realizado y quiere que quede en Garmin: "hoy hice pecho: press banca 4x8 con 50kg...".
- Incluye ejercicios con series/reps/peso, o ejercicios por tiempo (plancha, isométricos).
- **No usar** para: entrenos de correr/ciclismo/natación (Garmin ya los registra desde el reloj), ni para planificar rutinas futuras (esto es para lo YA hecho).

## Flujo (síguelo siempre)

1. **Entender** el entreno: cada ejercicio, sus series, reps y peso.
2. **Traducir** cada ejercicio a un código de Garmin consultando el catálogo en Supabase.
3. **Insertar** una fila en `workout_sessions` y una por ejercicio en `workout_exercises`.
4. **Disparar** el workflow con un `repository_dispatch` a GitHub.
5. **Confirmar** al usuario lo registrado, con nombres legibles.

## Paso 2 — Traducir al vocabulario de Garmin (lo más importante)

El catálogo vive en la tabla de Supabase `garmin_exercise_catalog`. Columnas: `type`, `category`, `exercise_name`, `display_name_es`, `display_name_en`, `primary_muscles`, `secondary_muscles`, `equipment`, `fit_category`, `fit_exercise_name`.

Busca por nombre en español con `ilike`:

```sql
select category, exercise_name, display_name_es, equipment
from garmin_exercise_catalog
where type = 'STRENGTH'
  and display_name_es ilike '%press banca%'
limit 10;
```

Por cada ejercicio produces DOS valores: `category` (obligatorio) y `exercise_name` (opcional).

**Reglas (obligatorias):**

- `category` y `exercise_name` DEBEN salir del catálogo. **Nunca inventes códigos** — Garmin los rechaza o los guarda sin identificar.
- Elige el `exercise_name` más específico según el material que diga el usuario (columna `equipment`: BARBELL, DUMBBELL, MACHINE, CABLE, BAND, peso corporal).
- Si estás seguro de la categoría pero no del ejercicio exacto → deja `garmin_exercise_name` en `null` y escribe lo que dijo el usuario en `notes`. Garmin acepta la categoría sola. Mejor eso que un código equivocado.
- Trabaja solo con `type = 'STRENGTH'` salvo que el usuario pida yoga/pilates/movilidad.
- Si hay ambigüedad real (varios candidatos igual de válidos) → pregunta antes de insertar.

**Ejemplos:** "press banca con barra" → `BENCH_PRESS`/`BARBELL_BENCH_PRESS`. "sentadilla con barra" → `SQUAT`/`BARBELL_BACK_SQUAT`. "prensa de piernas" → `SQUAT`/`LEG_PRESS`. "plancha" → `PLANK`/`PLANK`. "algo de tríceps en polea" (vago) → `TRICEPS_EXTENSION`/`null` + notes.

## Series, reps, peso y tiempo

- Cada serie es un objeto del array `sets`. Soporta series no uniformes (distinto peso/reps por serie).
- Peso SIEMPRE en kilogramos (`weight_kg`). "4x10 con 60kg" → 4 objetos `{"reps":10,"weight_kg":60}`.
- Ejercicios por tiempo → `duration_secs` en vez de reps/peso. "plancha 3x45s" → 3 objetos `{"duration_secs":45}`.
- Peso corporal sin lastre → omite `weight_kg`.

## Paso 3 — Insertar en Supabase

Primero la sesión (recupera su `id`), luego los ejercicios con ese `session_id`.

```http
POST {SUPABASE_URL}/rest/v1/workout_sessions
apikey: {SERVICE_ROLE_KEY}
Authorization: Bearer {SERVICE_ROLE_KEY}
Content-Type: application/json
Prefer: return=representation

{"performed_at":"2026-07-18T19:30:00+02:00","name":"Pierna","raw_input":"<lo que dijo el usuario>","sync_status":"pending"}
```

La respuesta trae `[{"id":"<UUID>", ...}]`. Usa ese `id`:

```http
POST {SUPABASE_URL}/rest/v1/workout_exercises
apikey: {SERVICE_ROLE_KEY}
Authorization: Bearer {SERVICE_ROLE_KEY}
Content-Type: application/json
Prefer: return=minimal

[
  {"session_id":"<UUID>","exercise_order":1,"garmin_category":"SQUAT","garmin_exercise_name":"BARBELL_BACK_SQUAT","sets":[{"reps":10,"weight_kg":60},{"reps":10,"weight_kg":60},{"reps":10,"weight_kg":60},{"reps":10,"weight_kg":60}],"raw_input":"sentadilla 4x10 60kg"},
  {"session_id":"<UUID>","exercise_order":2,"garmin_category":"SQUAT","garmin_exercise_name":"LEG_PRESS","sets":[{"reps":12,"weight_kg":100},{"reps":12,"weight_kg":100},{"reps":12,"weight_kg":100}],"raw_input":"prensa 3x12 100kg"}
]
```

Campos de `workout_sessions`: `performed_at` (timestamptz; si dice "hoy"/"esta mañana" infiere en hora de España, si no da hora usa la actual), `name` (corto: "Pierna", "Empuje"), `raw_input` (literal del usuario), `sync_status` SIEMPRE `'pending'`.

Campos de `workout_exercises`: `session_id`, `exercise_order` (1,2,3...), `garmin_category` (obligatorio), `garmin_exercise_name` (o null), `sets` (jsonb), `raw_input`, `notes` (opcional).

## Paso 4 — Disparar la sincronización

```http
POST https://api.github.com/repos/RoberBicho/garmin-connect-mcp/dispatches
Authorization: Bearer {GITHUB_TOKEN}
Accept: application/vnd.github+json
X-GitHub-Api-Version: 2022-11-28

{"event_type":"sync-workouts"}
```

Si el dispatch falla, no es crítico: un cron horario procesa igualmente las filas `pending` (tardará hasta ~1 hora).

## Paso 5 — Confirmar

Responde con los nombres legibles para que el usuario verifique:

> Registrado ✅ **Pierna** (18/07): Sentadilla con barra 4×10 @60kg · Prensa de piernas 3×12 @100kg. Se subirá a tu Garmin en breve.

Si dejaste algún ejercicio con categoría sola, avísale ("el tríceps lo registré por categoría porque no diste el ejercicio exacto").

## Common Pitfalls

1. **Inventar códigos.** Todo `category`/`exercise_name` sale de `garmin_exercise_catalog`. Si no existe, Garmin lo descarta. Ante la duda del ejercicio exacto → categoría sola + `notes`.
2. **Olvidar el `session_id`.** Inserta la sesión con `Prefer: return=representation`, lee el `id` y úsalo en cada ejercicio.
3. **`sync_status` mal.** Siempre empieza en `'pending'`; el workflow solo procesa esas filas y las marca `synced`/`error`.
4. **Peso o tiempo confundidos.** Fuerza → `reps`+`weight_kg` (kg). Isométricos → `duration_secs`, sin reps ni peso.
5. **Exponer secrets.** Nunca escribas `SERVICE_ROLE_KEY` ni `GITHUB_TOKEN` en tus respuestas.
6. **Esperar el activity_id.** Tras subir, `garmin_activity_id` puede quedar `null` (Garmin procesa el FIT de forma asíncrona); no es un error.

## Verification Checklist

- [ ] Cada ejercicio traducido a un `category` (y `exercise_name` si procede) existente en `garmin_exercise_catalog`
- [ ] Sesión insertada en `workout_sessions` con `sync_status='pending'` y su `id` recuperado
- [ ] Un `workout_exercises` por ejercicio, con `session_id`, `exercise_order` y `sets` correctos
- [ ] `repository_dispatch` (event_type `sync-workouts`) enviado a `RoberBicho/garmin-connect-mcp`
- [ ] Confirmación al usuario con nombres legibles y aviso de los ejercicios registrados solo por categoría
