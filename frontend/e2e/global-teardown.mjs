import fs from 'node:fs';
import path from 'node:path';
import { mainSnapshot, baselineFile, db, ensure } from './support.mjs';
export default async function teardown() {
  const before = JSON.parse(fs.readFileSync(baselineFile, 'utf8'));
  const after = await mainSnapshot();
  const unchanged = before.scope === after.scope && (before.scope === 'CI_NO_MAIN_DATABASE' ||
    (JSON.stringify(before.data) === JSON.stringify(after.data) && db.sameSchema(before.schema, after.schema)));
  fs.writeFileSync(path.resolve('.cache/main-integrity-result.json'), JSON.stringify({ scope: before.scope, unchanged, checkedAt: new Date().toISOString(), counts: before.data ? Object.fromEntries(Object.entries(before.data).map(([k,v]) => [k,v.count])) : undefined }, null, 2));
  ensure(unchanged, 'MAIN_DATA_OR_SCHEMA_CHANGED');
}
