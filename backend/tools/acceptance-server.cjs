// Test-only launcher. No migrations, seeds or fallback to the main database.
const { randomBytes } = require('node:crypto');
const mysql = require('mysql2/promise');
const db = require('./ticket-stage1-database.cjs');
const deployment = require('./ticket-deployment.cjs');

function validate(database) {
  db.ensure(db.TEST_NAME.test(database || '') && database !== db.SOURCE, 'TEST_DATABASE_GUARD');
  return database;
}
async function start(database) {
  validate(database);
  const log = console.log;
  try { console.log = () => {}; require('../src/config/env'); } finally { console.log = log; }
  db.ensure(['127.0.0.1','localhost','::1'].includes(process.env.DB_HOST), 'LOCAL_DATABASE_GUARD');
  // Set before importing the application/pool. Never print inherited credentials.
  process.env.DB_NAME = database;
  process.env.JWT_SECRET = randomBytes(48).toString('hex');
  const c = await mysql.createConnection({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, password: process.env.DB_PASSWORD, database });
  try {
    await deployment.target(c, database, 'test');
    db.ensure((await deployment.inspect(c)).complete, 'SCHEMA_NOT_READY');
  } finally { await c.end(); }
  const app = require('../src/app');
  const server = app.listen(5001, '127.0.0.1', () => console.log(JSON.stringify({ status: 'TEST_SERVER_READY', database, port: 5001 })));
  server.on('error', () => { console.error('TEST_SERVER_BIND_FAILED'); process.exitCode = 1; require('../src/config/db').end(); });
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal, () => server.close(() => require('../src/config/db').end().then(() => process.exit(0))));
  return server;
}
module.exports = { validate, start };
if (require.main === module) {
  const verify = process.argv.length === 4 && process.argv[2] === '--verify-mvp';
  const task = verify ? Promise.resolve().then(() => {
    const database=validate(process.argv[3]);
    db.ensure(process.env.DB_NAME===database && process.env.DB_USER && process.env.DB_PASSWORD,'EXPLICIT_TEST_CREDENTIALS_REQUIRED');
    return require('../tests/product-mvp-mysql.cjs').run(database);
  }) : start(process.argv.length === 4 && process.argv[2] === '--database' ? process.argv[3] : null);
  task.catch(() => { console.error(verify?'MVP_MYSQL_FAILED':'TEST_SERVER_START_FAILED'); process.exitCode = 1; });
}
