import { Profile } from '@garmin/fitsdk';
import fs from 'node:fs';

const toCamel = (s) => s.toLowerCase().replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());

const catByCamel = new Map();
for (const [num, name] of Object.entries(Profile.types.exerciseCategory)) catByCamel.set(name, Number(num));

const catNum = (catKey) => catByCamel.get(toCamel(catKey));
function subNum(catKey, exKey) {
  const t = Profile.types[`${toCamel(catKey)}ExerciseName`];
  if (!t) return null;
  const camelEx = toCamel(exKey);
  for (const [num, name] of Object.entries(t)) if (name === camelEx) return Number(num);
  return null;
}

const path = 'garmin-exercise-catalog.json';
const cat = JSON.parse(fs.readFileSync(path, 'utf-8'));
let enc = 0, catOnly = 0, none = 0;
for (const x of cat) {
  if (x.type !== 'STRENGTH') { x.fitCategory = null; x.fitExerciseName = null; continue; }
  const c = catNum(x.category);
  const s = c === undefined ? null : subNum(x.category, x.exerciseName);
  x.fitCategory = c ?? null;
  x.fitExerciseName = s;
  if (c === undefined) none++;
  else if (s === null) catOnly++;
  else enc++;
}
fs.writeFileSync(path, JSON.stringify(cat, null, 2), 'utf-8');
console.log('STRENGTH fully encodable (cat+name):', enc);
console.log('category-only fallback:', catOnly);
console.log('not encodable (no FIT category):', none);
