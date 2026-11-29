import fs from 'node:fs';
import path from 'node:path';
import { connect, guard, mainSnapshot, baselineFile } from './support.mjs';
export default async function setup() {
  const c = await connect();
  try { await guard(c); } finally { await c.end(); }
  fs.mkdirSync(path.dirname(baselineFile), { recursive: true });
  fs.writeFileSync(baselineFile, JSON.stringify(await mainSnapshot()));
}
