// Source attribution regression with synthetic articles only. No DB, model or network.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs'), Module = require('node:module');
const read = fs.readFileSync, load = Module._load;
const forbidden = () => { throw new Error('EXTERNAL_ACCESS_FORBIDDEN'); };
fs.readFileSync = function(file, ...args) { if (/[\\/]\.env(?:$|\.)/.test(String(file))) return forbidden(); return read.call(this, file, ...args); };
Module._load = function(id, ...args) {
  if (id === '../config/env') return {};
  if (/^mysql2(?:\/|$)|^@huggingface\/transformers$/.test(id)) return forbidden();
  return load.call(this, id, ...args);
};
global.fetch = forbidden;
require('node:net').Socket.prototype.connect = forbidden;
for (const key of Object.keys(process.env)) if (/KEY|SECRET|PASSWORD|TOKEN|^RAG_|^OLLAMA_/.test(key)) delete process.env[key];
const { normalizeOutput } = require('../src/rag/generationOutput');
const { selectContext } = require('../src/rag/generationContext');
const config = require('../src/rag/generationConfig');
const wifi = 'Kiểm tra Wi-Fi đã bật và chế độ máy bay đã tắt.';
const network = 'Kiểm tra kết nối mạng trước khi truy cập tài nguyên nội bộ.';
const printer = 'Kiểm tra máy in đã bật nguồn và còn giấy trong khay.';
const articles = [
  { id: 8, code: 'KB-000008', title: 'Wi-Fi kiểm thử', content: wifi, status: 'PUBLISHED' },
  { id: 13, code: 'KB-000013', title: 'Kết nối kiểm thử', content: network, status: 'PUBLISHED' },
  { id: 9, code: 'KB-000009', title: 'Máy in kiểm thử', content: printer, status: 'PUBLISHED' },
];
const ranking = articles.map((a, i) => ({ articleId: a.id, code: a.code, title: a.title, similarity: 0.96 - i * 0.01 }));
const context = selectContext(ranking, articles);
const output = (answer, evidence) => JSON.stringify({ answered: true, answer, evidence });

test('Retrieval/context inclusion alone never makes KB-000013 a displayed Wi-Fi source', () => {
  assert.equal(context.length, 3);
  const result = normalizeOutput(output(wifi, [wifi]), context);
  assert.deepEqual(result.response.sources.map(s => s.code), ['KB-000008']);
  assert.deepEqual(result.evidence[0].codes, ['KB-000008']);
});
test('Two distinct sources require matching evidence; source codes and titles come from context', () => {
  const result = normalizeOutput(output(wifi + '\n' + network, [wifi, network]), context);
  assert.deepEqual(result.response.sources.map(s => s.code), ['KB-000008', 'KB-000013']);
  assert.deepEqual(result.evidence.map(e => e.codes), [['KB-000008'], ['KB-000013']]);
  for (const source of result.response.sources) {
    const selected = context.find(c => c.code === source.code);
    assert.equal(source.title, selected.title); assert.equal(source.score, selected.score);
    assert.ok(result.evidence.some(e => e.codes.includes(source.code) && selected.text.includes(e.quote)));
  }
});
test('A shared exact passage can legitimately match both articles at the textual level', () => {
  const shared = context.map(c => c.code === 'KB-000013' ? { ...c, text: c.text + '\n' + wifi } : c);
  const result = normalizeOutput(output(wifi, [wifi]), shared);
  assert.deepEqual(result.evidence[0].codes, ['KB-000008', 'KB-000013']);
  assert.deepEqual(result.response.sources.map(s => s.code), ['KB-000008', 'KB-000013']);
  // This proves a substring match, not semantic entailment for every answer claim.
});
test('Printer evidence selects KB-000009 and excludes other retrieved articles', () => {
  const result = normalizeOutput(output(printer, [printer]), context);
  assert.deepEqual(result.response.sources.map(s => s.code), ['KB-000009']);
});
test('Invented, cross-article concatenated or partially valid evidence is rejected in full', () => {
  for (const evidence of [[wifi + ' Chi tiết không có trong bài.'], [wifi + network], [wifi, 'Một hướng dẫn không tồn tại trong bất kỳ nguồn nào.']]) {
    assert.throws(() => normalizeOutput(output(wifi, evidence), context), e => e.validationReason === 'EVIDENCE_NOT_IN_CONTEXT');
  }
});
test('Model-written KB codes and source metadata cannot override backend attribution', () => {
  assert.throws(() => normalizeOutput(output('Theo KB-000013: ' + wifi, [wifi]), context), e => e.validationReason === 'ANSWER_CONTAINS_KB_CODE');
  assert.throws(() => normalizeOutput(JSON.stringify({ answered: true, answer: wifi, evidence: [wifi], sources: [{ code: 'KB-000013' }] }), context), e => e.code === 'GENERATION_INVALID_OUTPUT');
});
test('Threshold, publication checks and refusal keep their existing rules', () => {
  assert.equal(config.THRESHOLD, 0.8504602347669256);
  assert.deepEqual(selectContext(ranking.map(r => ({ ...r, similarity: config.THRESHOLD - 0.001 })), articles), []);
  assert.throws(() => selectContext(ranking, articles.map(a => ({ ...a, status: 'ARCHIVED' }))), e => e.code === 'STALE_SOURCE');
  const result = normalizeOutput(JSON.stringify({ answered: false, answer: 'Thiếu thông tin.', evidence: [] }), context);
  assert.equal(result.response.answered, false); assert.deepEqual(result.response.sources, []);
});
