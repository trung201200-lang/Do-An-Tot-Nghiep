// Only GitHub's disposable MySQL service. Never reads .env or existing DB data.
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const mysql = require('mysql2/promise');
const bcrypt = require('bcrypt');
const db = require('./ticket-stage1-database.cjs');
const deployment = require('./ticket-deployment.cjs');
function validate(env) {
  db.ensure(env.CI === 'true' && env.GITHUB_ACTIONS === 'true', 'CI_ONLY');
  db.ensure(db.TEST_NAME.test(env.DB_NAME || '') && env.DB_NAME !== db.SOURCE, 'TEST_DATABASE_GUARD');
  db.ensure(env.DB_HOST === '127.0.0.1' && env.DB_PORT === '3307', 'CI_SERVICE_GUARD');
  db.ensure(env.DB_USER === 'root' && env.DB_PASSWORD, 'CI_CREDENTIALS_REQUIRED');
}
async function prepare(env = process.env) {
  validate(env);
  const c = await mysql.createConnection({ host: env.DB_HOST, port: Number(env.DB_PORT), user: env.DB_USER, password: env.DB_PASSWORD });
  try {
    // No IF NOT EXISTS: refuse reuse. No DROP or cleanup of existing data.
    await c.query(`CREATE DATABASE \`${env.DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    await c.changeUser({ database: env.DB_NAME });
    await deployment.target(c, env.DB_NAME, 'test');
    const contract = deployment.contract();
    for (const table of ['users','tickets','ticket_history','knowledge_articles']) await c.query(contract.base[table]);
    await deployment.run(c, { database: env.DB_NAME, mode: 'test', execute: true });
    db.ensure((await deployment.inspect(c)).complete, 'SCHEMA_NOT_READY');
    const accounts = {};
    for (const [key, role] of [['employee','EMPLOYEE'],['itA','IT'],['itB','IT'],['admin','ADMIN'],['otherEmployee','EMPLOYEE']]) {
      const password = randomBytes(24).toString('base64url'), email = `${key.toLowerCase()}@ci.invalid`;
      const [saved] = await c.execute('INSERT INTO users (name,email,password,role,status) VALUES (?,?,?,?,?)',
        [`CI ${key}`, email, await bcrypt.hash(password, 12), role, 'ACTIVE']);
      accounts[key] = { id: saved.insertId, name: `CI ${key}`, email, password, role };
    }
    await c.execute("INSERT INTO tickets (code,title,description,created_by,status,priority) VALUES ('TKT-CI-OTHER','CI ownership fixture','Synthetic CI fixture',?,'NEW','LOW')", [accounts.otherEmployee.id]);
    for (const [code,title,content] of [['KB-000008','Wi-Fi CI','Kiểm tra Wi-Fi đã bật.'],['KB-000009','Máy in CI','Kiểm tra nguồn và kết nối máy in.']]) {
      await c.execute("INSERT INTO knowledge_articles (code,title,content,status,created_by) VALUES (?,?,?,'PUBLISHED',?)", [code,title,content,accounts.admin.id]);
    }
    delete accounts.otherEmployee;
    const file = path.resolve(__dirname, '../.cache/playwright-accounts.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(accounts), { flag: 'wx', mode: 0o600 });
    console.log(JSON.stringify({ status: 'CI_DATABASE_READY', database: env.DB_NAME, schemaComplete: true, syntheticFixtures: true }));
  } finally { await c.end(); }
}
module.exports = { validate, prepare };
if (require.main === module) prepare().catch(() => { console.error('CI_PREPARATION_FAILED'); process.exitCode = 1; });
