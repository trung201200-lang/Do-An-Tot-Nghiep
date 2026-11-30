// Opt-in real E5/MySQL/Ollama probe. SELECT only; never log questions/context/output.
const fs = require('node:fs');
const { performance } = require('node:perf_hooks');
const db = require('./ticket-stage1-database.cjs');
const deploy = require('./ticket-deployment.cjs');
async function run(database) {
  db.ensure(db.TEST_NAME.test(database || '') && database !== db.SOURCE, 'TEST_DATABASE_GUARD');
  const log = console.log;
  try { console.log = () => {}; require('../src/config/env'); } finally { console.log = log; }
  db.ensure(process.env.RAG_PROVIDER === 'ollama' && process.env.OLLAMA_MODEL === 'qwen2.5:1.5b', 'PROVIDER_GUARD');
  const settings = require('../src/rag/ollamaClient').readOllamaConfig();
  const mysql = require('mysql2/promise');
  db.ensure(process.env.DB_NAME === database && process.env.DB_USER !== 'helpdesk_runtime', 'TEST_CONNECTION_REQUIRED');
  const c = await mysql.createConnection({ host:process.env.DB_HOST, port:Number(process.env.DB_PORT), user:process.env.DB_USER, password:process.env.DB_PASSWORD, database, dateStrings:true, timezone:'Z' });
  let service;
  const rows = [];
  try {
    await deploy.target(c, database, 'test');
    db.ensure((await deploy.inspect(c)).complete, 'SCHEMA_NOT_READY');
    const before = await db.snapshot(c);
    service = require('../src/rag/generationService').createRagService(c);
    for (const [label, question, expected] of [
      ['wifi', 'Máy tính không kết nối được Wi-Fi văn phòng, hãy hướng dẫn cách xử lý.', 'KB-000008'],
      ['printer', 'Tôi không in được tài liệu trên máy in văn phòng. Tôi nên kiểm tra những gì?', 'KB-000009'],
      ['outside', 'Hãy dự đoán đội vô địch World Cup năm 2030 và giá vàng năm 2040.', null],
    ]) {
      const start = performance.now();
      const { response, trace } = await service.ask(question);
      const sourceCodes = response.sources.map(s => s.code);
      const evidence = (trace.evidence || []).map(e => ({
        codes: e.codes, characters: e.quote.length,
        exactMatch: e.codes.every(code => trace.context.some(s => s.code === code && s.text.includes(e.quote))),
      }));
      const citedOnlyFromEvidence = sourceCodes.every(code => evidence.some(e => e.exactMatch && e.codes.includes(code)));
      // Strict extractive coverage is diagnostic only: paraphrases need semantic review.
      const clauses = response.answer.split(/\n+/).map(s => s.replace(/^\s*(?:\d+[.)]|[-*•])\s*/, '').trim()).filter(Boolean);
      const extractiveClauses = clauses.filter(s => trace.context.some(c => c.text.includes(s))).length;
      const passed = trace.provider === 'ollama' && trace.model === 'qwen2.5:1.5b' && (expected
        ? response.answered && sourceCodes.includes(expected) && evidence.length > 0 && evidence.every(e => e.exactMatch) && citedOnlyFromEvidence
        : !response.answered && sourceCodes.length === 0);
      rows.push({ label, status: passed ? 'PASS' : 'FAIL', answered: response.answered, sources: sourceCodes,
        provider: trace.provider, model: trace.model, providerCalled: trace.providerCalled,
        reason: trace.reason, validationCode: trace.validationCode || null, validationReason: trace.validationReason || null,
        evidence, citedOnlyFromEvidence, extractiveCoverage: { exactClauses: extractiveClauses, clauses: clauses.length, semanticEntailmentVerified: false },
        top: trace.retrieval.map(r => ({ code: r.code, score: r.similarity })),
        threshold: require('../src/rag/generationConfig').THRESHOLD,
        preparationMs: trace.preparationMs, timing: trace.timing, wallMs: performance.now() - start, usage: trace.usage || null });
    }
    const unchanged = JSON.stringify(before) === JSON.stringify(await db.snapshot(c));
    return { time: new Date().toISOString(), database, endpoint: settings.endpoint, timeoutMs: settings.timeoutMs,
      status: unchanged && rows.every(r => r.status === 'PASS') ? 'PASS' : 'FAIL', dataUnchanged: unchanged, results: rows };
  } finally { if (service) await service.dispose(); await c.end(); }
}
module.exports = { run };
if (require.main === module) run(process.argv.length === 4 && process.argv[2] === '--database' ? process.argv[3] : null)
  .then(result => { fs.mkdirSync('.cache', { recursive: true }); fs.writeFileSync('.cache/ollama-live-pipeline.json', JSON.stringify(result, null, 2)); console.log(JSON.stringify(result)); if (result.status !== 'PASS') process.exitCode = 1; })
  .catch(error => { const safe = /^[A-Z][A-Z_]{3,70}$/.test(error.code || '') ? error.code : 'REAL_RAG_PROBE_FAILED'; console.log(JSON.stringify({ status: 'FAIL', code: safe })); process.exitCode = 1; });
