// Allowlist of existing mock/pure unit suites. No DB integration/backup scripts.
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const suites = ['login-rate-limit.cjs','rag-answer-grounding.cjs','ollama-only.cjs','stage7-1-providers.cjs','stage7-2-ollama.cjs','rag-diagnostics.cjs',
  'stage7-2-2-grounding.cjs','rag-printer-evidence.cjs','rag-source-attribution.cjs',
  'ticket-deployment-unit.cjs','acceptance-tools-unit.cjs','product-mvp.cjs','rag-evidence.cjs','rag-evidence-lifecycle.cjs','rag-evidence-reset.cjs','ticket-evidence.cjs'];
let failed = false;
for (const name of suites) {
  const r = spawnSync(process.execPath, [path.join(__dirname, '../tests', name)], { encoding:'utf8', windowsHide:true, timeout:120000 });
  const output = r.stdout || '';
  // Keep summary counts only; never forward raw errors or test sentinel values.
  const summaries = output.split(/\r?\n/).filter(line => /\d+\/\d+ PASS|^# (tests|pass|fail|skipped) \d+$/.test(line));
  console.log(JSON.stringify({ suite:name, status:r.status===0?'PASS':'FAIL', summaries }));
  if (r.status !== 0) failed = true;
}
if (failed) process.exitCode = 1;
