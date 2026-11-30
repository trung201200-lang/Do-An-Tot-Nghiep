// In-memory tests only: block .env, database drivers, model loader and network.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const originalRead = fs.readFileSync;
fs.readFileSync = function(file, ...args) {
  if (/[\\/]\.env$/.test(String(file))) throw new Error('ENV_READ_FORBIDDEN');
  return originalRead.call(this, file, ...args);
};
const originalLoad = Module._load;
Module._load = function(id, ...args) {
  if (/^mysql2(?:\/|$)|^@huggingface\/transformers$/.test(id)) throw new Error('EXTERNAL_DEPENDENCY_FORBIDDEN');
  return originalLoad.call(this, id, ...args);
};
global.fetch = async () => { throw new Error('NETWORK_FORBIDDEN'); };
require('node:http').request = require('node:https').request = () => { throw new Error('NETWORK_FORBIDDEN'); };
require('node:net').Socket.prototype.connect = () => { throw new Error('NETWORK_FORBIDDEN'); };
// Isolated process; never read or use the developer's real credentials.
for (const key of Object.keys(process.env)) if (/KEY|SECRET|PASSWORD|TOKEN/.test(key)) delete process.env[key];
delete process.env.RAG_PROVIDER;
process.env.OLLAMA_MODEL = 'fixture:local';
process.env.OLLAMA_BASE_URL = 'http://127.0.0.1:11434';
process.env.OLLAMA_TIMEOUT_MS = '30000';

const { createGenerationProvider } = require('../src/rag/generationProvider');
const { createOllamaClient } = require('../src/rag/ollamaClient');
const { createRagService, answerQuestion } = require('../src/rag/generationService');
const { fallback } = require('../src/rag/generationOutput');
const { RagError } = require('../src/rag/generationSafety');
const config = require('../src/rag/generationConfig');
const quote = 'Kiểm tra Wi-Fi đã bật và chế độ máy bay đã tắt.';
const article = { id: 8, code: 'KB-000008', title: 'Wi-Fi', content: quote, status: 'PUBLISHED' };
const axis = i => Array.from({ length: 384 }, (_, j) => +(i === j));
const valid = JSON.stringify({ answered: true, answer: quote, evidence: [quote] });
function fixture({ rejectQuery = false, rows = [article] } = {}) {
  const state = { calls: 0, disposed: 0, prompts: [] };
  const pool = { async execute(sql) { assert.ok(sql.startsWith('SELECT ')); return [rows]; } };
  const provider = { name: 'ollama', model: 'fixture-v1', async generate(prompt) {
    state.calls++; state.prompts.push(prompt); return { text: valid, usage: {} };
  } };
  const loadEmbedding = async () => ({ countTokens: () => 10,
    embed: async text => axis(rejectQuery && text.startsWith('query:') ? 1 : 0),
    dispose() { state.disposed++; } });
  return { state, pool, provider, loadEmbedding };
}
async function main() {
  let passed = 0;
  async function check(name, run) { await run(); passed++; console.log('PASS ' + name); }
  await check('Default Ollama, lazy adapter initialization and cached client', async () => {
    let initialized = 0, calls = 0;
    const p = createGenerationProvider({ ollamaFactory: () => { initialized++; return { generate: async () => { calls++; return { text: valid }; } }; } });
    assert.equal(p.name, 'ollama'); assert.equal(p.model, 'fixture:local'); assert.equal(initialized, 0);
    await p.generate({}); await p.generate({}); assert.equal(initialized, 1); assert.equal(calls, 2);
  });
  await check('Backend env selection, unknown/empty provider rejected without SDK', () => {
    process.env.RAG_PROVIDER = 'ollama'; assert.equal(createGenerationProvider().name, 'ollama');
    for (const name of ['', 'unknown', 'gemini', 'Gemini', 'OLLAMA', 'http://untrusted', null]) {
      assert.throws(() => createGenerationProvider({ name, ollamaFactory: () => { throw new Error('HTTP_UNEXPECTED'); } }), e => e.code === 'GENERATION_PROVIDER_CONFIGURATION');
    }
    delete process.env.RAG_PROVIDER;
  });
  await check('Ollama selection is lazy and never selects Gemini', async () => {
    process.env.RAG_PROVIDER = 'ollama';
    process.env.OLLAMA_MODEL = 'fixture:local';
    process.env.OLLAMA_BASE_URL = 'http://127.0.0.1:11434';
    process.env.OLLAMA_TIMEOUT_MS = '30000';
    let calls = 0;
    const provider = createGenerationProvider({ ollamaFactory: () => ({ async generate() { calls++; return { text: valid }; } }) });
    assert.equal(provider.name, 'ollama'); assert.equal(calls, 0);
    await provider.generate({}); assert.equal(calls, 1);
    delete process.env.RAG_PROVIDER;
  });
  await check('Service injection, actual provider trace, unchanged public response', async () => {
    const f = fixture(); const s = createRagService(f.pool, f);
    const r = await s.ask('Kiểm tra Wi-Fi?');
    assert.equal(f.state.calls, 1); assert.equal(r.trace.provider, 'ollama'); assert.equal(r.trace.model, 'fixture-v1');
    assert.equal(r.trace.providerCalled, true); assert.equal(r.trace.provider, 'ollama');
    assert.deepEqual(Object.keys(r.response).sort(), ['answer', 'answered', 'sources']);
    assert.equal(r.response.answer, quote); assert.equal(r.response.sources[0].code, article.code);
    assert.equal(JSON.parse(f.state.prompts[0].contents[0].parts[0].text).CONTEXT[0].content, quote);
    await s.dispose(); assert.equal(f.state.disposed, 1);
  });
  await check('Service threshold fallback never invokes provider', async () => {
    const f = fixture({ rejectQuery: true }); const s = createRagService(f.pool, f);
    const r = await s.ask('Ngoài KB'); assert.deepEqual(r.response, fallback());
    assert.equal(f.state.calls, 0); assert.equal(r.trace.providerCalled, false); assert.equal(r.trace.provider, 'ollama'); await s.dispose();
  });
  await check('Empty KB never invokes provider', async () => {
    const f = fixture({ rows: [] }); const s = createRagService(f.pool, f);
    assert.deepEqual((await s.ask('Hỏi')).response, fallback()); assert.equal(f.state.calls, 0); await s.dispose();
  });
  await check('No-context fallback never invokes provider', async () => {
    const f = fixture(); const s = createRagService(f.pool, f); const prepared = await s.prepare();
    const corpus = { ...prepared.corpus, articles: [{ ...article, content: 'x'.repeat(config.MAX_CONTEXT_CHARACTERS + 1) }] };
    const r = await answerQuestion({ question: 'Hỏi', corpus, embedder: prepared.embedder, generate: () => { throw new Error('LLM_UNEXPECTED'); } });
    assert.equal(r.trace.reason, 'NO_CONTEXT'); assert.equal(r.trace.providerCalled, false); await s.dispose();
  });
  await check('Injected provider failure propagates; busy resets; no alternate provider', async () => {
    const f = fixture(); const failure = new RagError('LOCAL_UNAVAILABLE', 503, 'Mock unavailable');
    f.provider.generate = async () => { f.state.calls++; throw failure; };
    const s = createRagService(f.pool, f);
    for (let i = 0; i < 2; i++) await assert.rejects(s.ask('Hỏi'), e => e === failure);
    assert.equal(f.state.calls, 2); await s.dispose();
  });
  await check('Invalid injected adapter rejected instead of default provider', () => {
    for (const provider of [null, {}, { name: 'mock', generate() {} }])
      assert.throws(() => createRagService({}, { provider }), e => e.code === 'GENERATION_PROVIDER_CONFIGURATION');
  });
  await check('Ollama HTTP compatibility through factory and service', async () => {
    const f = fixture(); let calls = 0;
    const provider = createGenerationProvider({ ollamaFactory: options => createOllamaClient({ ...options, fetchImpl: async (url, request) => {
      calls++; const body = JSON.parse(request.body);
      assert.equal(body.model, 'fixture:local'); assert.equal(body.stream, false);
      assert.equal(body.options.num_predict, config.MAX_OUTPUT_TOKENS);
      return { ok: true, status: 200, json: async () => ({ done: true, message: { content: valid } }) };
    } }) });
    const s = createRagService(f.pool, { ...f, provider }); const r = await s.ask('H?i');
    assert.equal(calls, 1); assert.equal(r.trace.providerCalled, true); assert.equal(r.trace.provider, 'ollama'); assert.equal(r.response.answered, true); await s.dispose();
  });
  await check('Default service fallback needs no API key', async () => {
    const f = fixture({ rejectQuery: true });
    const s = createRagService(f.pool, { loadEmbedding: f.loadEmbedding });
    assert.deepEqual((await s.ask('Hỏi')).response, fallback()); await s.dispose();
  });
  for (const file of ['stage5-2-logic.cjs', 'stage5-3-logic.cjs', 'stage5-4-logic.cjs', 'stage6-3-fixes.cjs']) {
    const rows = await require('./' + file).runLogic();
    assert.ok(rows.every(t => t.status === 'PASS')); console.log('REGRESSION ' + file + ': ' + rows.length + '/' + rows.length + ' PASS');
  }
  console.log('Stage 7.1: ' + passed + '/' + passed + ' PASS; no network, database, model downloads or report writes.');
}
main().catch(e => { console.error('STAGE71_FAILED ' + e.name + ': ' + e.message); process.exitCode = 1; });
