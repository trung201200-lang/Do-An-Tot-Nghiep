// Isolated regression: synthetic PUBLISHED corpus, fake E5/provider, no DB/model/secret access.
const assert = require('node:assert/strict');
const fs = require('node:fs'), Module = require('node:module');
const read = fs.readFileSync, load = Module._load;
const forbidden = () => { throw new Error('EXTERNAL_ACCESS_FORBIDDEN'); };
fs.readFileSync = function(file, ...args) { if (/[\\/]\.env(?:$|\.)/.test(String(file))) return forbidden(); return read.call(this, file, ...args); };
for (const name of ['writeFileSync', 'appendFileSync', 'mkdirSync', 'createWriteStream']) fs[name] = forbidden;
Module._load = function(id, ...args) {
  if (id === '../config/env') return {};
  if (id === '../config/db') return { execute: forbidden };
  if (/^mysql2(?:\/|$)|^@huggingface\/transformers$/.test(id)) return forbidden();
  return load.call(this, id, ...args);
};
global.fetch = forbidden;
require('node:net').Socket.prototype.connect = forbidden;
for (const key of Object.keys(process.env)) if (/KEY|SECRET|PASSWORD|TOKEN|^RAG_|^OLLAMA_/.test(key)) delete process.env[key];
const { createRagService } = require('../src/rag/generationService');
const { normalizeOutput } = require('../src/rag/generationOutput');
const { createRagRouter } = require('../src/routes/ragRoutes');
const { RagError } = require('../src/rag/generationSafety');
const { withRagDiagnostics, logRagError } = require('../src/rag/ragDiagnostics');
const { createOllamaClient } = require('../src/rag/ollamaClient');
const { buildOllamaPrompt, OLLAMA_RESPONSE_SCHEMA } = require('../src/rag/ollamaPrompt');
const question = 'Tôi không in được tài liệu trên máy in văn phòng. Tôi nên kiểm tra những gì?';
const quote = 'Kiểm tra máy in đã bật nguồn và còn giấy. Xác nhận đã chọn đúng máy in trước khi gửi lại lệnh in.';
const article = { id: 900001, code: 'KB-900001', title: 'Máy in kiểm thử', content: quote, status: 'PUBLISHED' };
const context = [{ articleId: article.id, code: article.code, title: article.title, score: 1, text: quote }];
function fixture(output, name = 'ollama') {
  const state = { calls: 0, sourceChecks: 0, stale: false, lowScore: false, providerError: null };
  const pool = { async execute(sql) {
    assert.ok(sql.startsWith('SELECT '));
    if (sql.includes('id IN')) { state.sourceChecks++; if (state.stale && state.sourceChecks === 2) return [[]]; }
    return [[article]];
  } };
  const provider = { name, model: 'fixture-only', async generate() {
    state.calls++; if (state.providerError) throw state.providerError;
    return { text: typeof output === 'string' ? output : JSON.stringify(output), usage: {} };
  } };
  const loadEmbedding = async () => ({ countTokens: () => 10, dispose() {},
    embed: async text => Array.from({ length: 384 }, (_, i) => +(i === (state.lowScore && text.startsWith('query:') ? 1 : 0))) });
  return { state, service: createRagService(pool, { provider, loadEmbedding }) };
}
async function request(service) {
  const router = createRagRouter(() => service);
  const handler = router.stack.find(layer => layer.route?.path === '/ask').route.stack[0].handle;
  const result = { status: 200 };
  await handler({ body: { question } }, { status(value) { result.status = value; return this; }, json(value) { result.body = value; } });
  return result;
}
const invalid = [
  ['MISSING_EVIDENCE', { answered: true, answer: quote, evidence: [] }],
  ['ANSWER_CONTAINS_KB_CODE', { answered: true, answer: 'Theo KB-900001: ' + quote, evidence: [quote] }],
  ['EVIDENCE_NOT_STRING', { answered: true, answer: quote, evidence: [null] }],
  ['EVIDENCE_TOO_SHORT', { answered: true, answer: quote, evidence: ['Máy in'] }],
  ['EVIDENCE_NOT_IN_CONTEXT', { answered: true, answer: quote, evidence: ['Nội dung từ một nguồn khác không có trong context máy in.'] }],
  ['EVIDENCE_NOT_IN_CONTEXT', { answered: true, answer: quote, evidence: [quote + ' Phần bổ sung không được nguồn xác nhận.'] }],
];
async function main() {
  let passed = 0;
  const check = async (label, run) => { await run(); passed++; console.log('PASS ' + label); };
  const mockClient = output => createOllamaClient({
    settings: { endpoint: 'http://127.0.0.1:11434/api/chat', model: 'fixture-only', timeoutMs: 1000 },
    fetchImpl: async (url, options) => {
      assert.equal(url, 'http://127.0.0.1:11434/api/chat');
      assert.deepEqual(JSON.parse(options.body).format, OLLAMA_RESPONSE_SCHEMA);
      return { ok: true, status: 200, json: async () => ({ done: true, done_reason: 'stop', message: { content: JSON.stringify(output) } }) };
    },
  });
  await check('Ollama grammar permits refusal but requires evidence for supported answers', () => {
    assert.equal(OLLAMA_RESPONSE_SCHEMA.anyOf.length, 2);
    for (const branch of OLLAMA_RESPONSE_SCHEMA.anyOf) {
      const supported = branch.properties.answered.const;
      assert.equal(typeof supported, 'boolean');
      assert.equal(branch.properties.evidence.minItems, supported ? 1 : 0);
      assert.equal(branch.properties.evidence.maxItems, supported ? 3 : 0);
      assert.deepEqual(branch.properties.evidence.items, { type: 'string', minLength: 20, maxLength: 500 });
      assert.deepEqual(Object.keys(branch.properties), ['answered', 'answer', 'evidence']);
      assert.deepEqual(branch.required, ['answered', 'answer', 'evidence']);
      assert.equal(branch.additionalProperties, false);
    }
    assert.deepEqual(OLLAMA_RESPONSE_SCHEMA.anyOf.map(b => b.properties.answered.const), [true, false]);
  });
  await check('Absent or null evidence is invalid schema, never MISSING_EVIDENCE', async () => {
    for (const output of [{ answered: true, answer: quote }, { answered: true, answer: quote, evidence: null }]) {
      await assert.rejects(mockClient(output).generate(buildOllamaPrompt(question, context)), e => e.code === 'OLLAMA_INVALID_OUTPUT');
      assert.throws(() => normalizeOutput(JSON.stringify(output), context), e => e.code === 'GEMINI_INVALID_OUTPUT' && e.validationReason === undefined);
    }
  });
  await check('Adapter never fabricates evidence when a model ignores the grammar', async () => {
    const output = { answered: true, answer: quote, evidence: [] };
    const generated = await mockClient(output).generate(buildOllamaPrompt(question, context));
    assert.equal(generated.text, JSON.stringify(output));
    assert.throws(() => normalizeOutput(generated.text, context), e => e.validationReason === 'MISSING_EVIDENCE');
    const result = await fixture(generated.text).service.ask(question);
    assert.equal(result.response.answered, false); assert.deepEqual(result.response.sources, []);
    assert.equal(result.trace.validationReason, 'MISSING_EVIDENCE');
  });
  await check('Real parser preserves a valid quote and permits answered=false without evidence', async () => {
    const output = { answered: true, answer: quote, evidence: [quote] };
    const generated = await mockClient(output).generate(buildOllamaPrompt(question, context));
    assert.equal(generated.text, JSON.stringify(output));
    const result = normalizeOutput(generated.text, context);
    assert.equal(result.response.answered, true); assert.equal(result.response.sources[0].code, article.code);
    const refusal = await mockClient({ answered: false, answer: 'Không có thông tin được yêu cầu.', evidence: [] }).generate(buildOllamaPrompt(question, context));
    assert.equal(normalizeOutput(refusal.text, context).reason, 'INSUFFICIENT_CONTEXT');
  });
  await check('No PUBLISHED context skips Ollama and keeps existing fallback', async () => {
    let calls = 0;
    const service = createRagService({ execute: async sql => { assert.ok(sql.startsWith('SELECT ')); return [[]]; } }, {
      provider: { name: 'ollama', model: 'fixture-only', generate: async () => { calls++; throw new Error('UNEXPECTED_GENERATION'); } },
      loadEmbedding: async () => ({ countTokens: () => 10, embed: async () => Array.from({ length: 384 }, (_, i) => +(i === 0)), dispose() {} }),
    });
    const result = await service.ask(question);
    assert.equal(result.response.answered, false); assert.deepEqual(result.response.sources, []);
    assert.equal(calls, 0); assert.equal(result.trace.providerCalled, false); await service.dispose();
  });
  await check('Printer evidence rejection becomes safe fallback with no model answer or sources', async () => {
    const f = fixture(invalid[4][1]); const r = await f.service.ask(question);
    assert.equal(r.response.answered, false); assert.deepEqual(r.response.sources, []);
    assert.equal(r.response.answer.includes(quote), false);
    assert.equal(r.trace.reason, 'INVALID_EVIDENCE'); assert.equal(r.trace.providerCalled, true);
    assert.equal(r.trace.geminiCalled, false); assert.equal(f.state.calls, 1);
    assert.equal(f.state.sourceChecks, 2); assert.deepEqual(r.trace.evidence, []);
    assert.deepEqual(Object.keys(r.response).sort(), ['answer', 'answered', 'sources']);
  });
  for (const [index, [reason, output]] of invalid.entries()) await check('Strict rejection and safe subreason ' + reason + ' case ' + index, async () => {
    assert.throws(() => normalizeOutput(JSON.stringify(output), context), e => e.code === 'GEMINI_INVALID_EVIDENCE' && e.validationReason === reason);
    const f = fixture(output); const r = await f.service.ask(question);
    assert.equal(r.response.answered, false); assert.equal(r.trace.validationReason, reason);
    assert.equal(r.trace.validationCode, 'OLLAMA_INVALID_EVIDENCE'); assert.deepEqual(r.response.sources, []);
  });
  await check('Mixed valid and invalid evidence never publishes a partial answer', async () => {
    const r = await fixture({ answered: true, answer: quote, evidence: [quote, invalid[4][1].evidence[0]] }).service.ask(question);
    assert.equal(r.response.answered, false); assert.deepEqual(r.response.sources, []); assert.deepEqual(r.trace.evidence, []);
  });
  await check('Valid printer evidence still generates a sourced answer', async () => {
    const r = await fixture({ answered: true, answer: quote, evidence: [quote] }).service.ask(question);
    assert.equal(r.response.answered, true); assert.equal(r.response.sources[0].code, article.code);
    assert.equal(r.trace.reason, 'GENERATED'); assert.equal(r.trace.validationReason, undefined);
  });
  await check('Low score and answered=false keep their existing fallback paths', async () => {
    const f = fixture({ answered: true, answer: quote, evidence: [quote] }); f.state.lowScore = true;
    assert.equal((await f.service.ask(question)).trace.reason, 'BELOW_THRESHOLD'); assert.equal(f.state.calls, 0);
    const r = await fixture({ answered: false, answer: quote, evidence: [quote] }).service.ask(question);
    assert.equal(r.trace.reason, 'INSUFFICIENT_CONTEXT'); assert.deepEqual(r.response.sources, []);
  });
  await check('Gemini invalid evidence and malformed Ollama output remain errors', async () => {
    await assert.rejects(fixture(invalid[4][1], 'gemini').service.ask(question), e => e.code === 'GEMINI_INVALID_EVIDENCE');
    await assert.rejects(fixture('invalid JSON').service.ask(question), e => e.code === 'OLLAMA_INVALID_OUTPUT');
  });
  await check('Provider failures are not swallowed or retried', async () => {
    const f = fixture(null); f.state.providerError = new RagError('OLLAMA_TIMEOUT', 504, 'Timeout');
    await assert.rejects(f.service.ask(question), e => e.code === 'OLLAMA_TIMEOUT'); assert.equal(f.state.calls, 1);
  });
  await check('Source verification still rejects stale KB after evidence failure', async () => {
    const f = fixture(invalid[4][1]); f.state.stale = true;
    await assert.rejects(f.service.ask(question), e => e.code === 'STALE_SOURCE');
  });
  await check('HTTP fallback logs only allowed metadata; frontend receives no debug or raw generation', async () => {
    const original = console.error, logs = [];
    process.env.NODE_ENV = 'development'; process.env.RAG_DIAGNOSTICS = 'true';
    console.error = line => logs.push(JSON.parse(line.slice('[rag-diagnostic] '.length)));
    try {
      const r = await request(fixture(invalid[4][1]).service);
      assert.equal(r.status, 200); assert.equal(r.body.answered, false);
      assert.equal(logs.length, 1); assert.equal(logs[0].stage, 'output_validation');
      assert.equal(logs[0].error.code, 'OLLAMA_INVALID_EVIDENCE'); assert.equal(logs[0].validationReason, 'EVIDENCE_NOT_IN_CONTEXT');
      assert.equal(logs[0].provider, 'ollama'); assert.equal(logs[0].providerCalled, true);
      const serialized = JSON.stringify({ logs, body: r.body });
      for (const value of [question, quote, invalid[4][1].evidence[0], article.code]) assert.equal(serialized.includes(value), false);
      const hostile = Object.assign(new RagError('OLLAMA_INVALID_EVIDENCE', 502, 'not logged'), { validationReason: 'untrusted-field-value' });
      await withRagDiagnostics(() => logRagError(hostile));
      assert.equal(logs[1].validationReason, 'UNKNOWN'); assert.equal(JSON.stringify(logs).includes('untrusted-field-value'), false);
    } finally { console.error = original; delete process.env.RAG_DIAGNOSTICS; delete process.env.NODE_ENV; }
  });
  console.log(`Printer evidence regression: ${passed}/${passed} PASS; mock only, no real DB/model.`);
}
main().catch(() => { console.error('PRINTER_EVIDENCE_REGRESSION_FAILED'); process.exitCode = 1; });
