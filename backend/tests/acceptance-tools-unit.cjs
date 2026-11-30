const { test } = require('node:test');
const assert = require('node:assert/strict');
const server = require('../tools/acceptance-server.cjs');
const ci = require('../tools/prepare-ci-database.cjs');
test('Docker CI orchestrator refuses a local invocation', () => {
  assert.throws(() => require('../tools/run-ci-integration.cjs').guard({}), { code:'CI_ONLY' });
});
test('test launcher refuses main and unspecified database before connecting', () => {
  for (const name of [undefined,'it_support_rag','other']) assert.throws(() => server.validate(name), { code: 'TEST_DATABASE_GUARD' });
  assert.equal(server.validate('it_support_rag_ticket_test_123456_abcdef'), 'it_support_rag_ticket_test_123456_abcdef');
});
test('CI preparation requires disposable CI service and explicit test target', () => {
  assert.throws(() => ci.validate({}), { code: 'CI_ONLY' });
  const env = { CI:'true', GITHUB_ACTIONS:'true', DB_NAME:'it_support_rag', DB_HOST:'127.0.0.1', DB_PORT:'3307', DB_USER:'root', DB_PASSWORD:'fixture-not-a-credential' };
  assert.throws(() => ci.validate(env), { code: 'TEST_DATABASE_GUARD' });
  env.DB_NAME = 'it_support_rag_ticket_test_123456_abcdef'; ci.validate(env);
  assert.throws(() => ci.validate({ ...env, DB_PORT:'3306' }), { code: 'CI_SERVICE_GUARD' });
});
test('nodemon patched dependency matches extensions and excludes ignored paths', () => {
  const match = require('nodemon/lib/monitor/match');
  const path = require('node:path');
  const included = path.resolve('src/example.js'), excluded = path.resolve('node_modules/example/index.js');
  const result = match([included, excluded, path.resolve('src/example.txt')], ['**/*','!**/node_modules/**'], 'js');
  const normalized = process.platform === 'win32' ? included[0].toLowerCase() + included.slice(1) : included;
  assert.deepEqual(result.result, [normalized]);
});
