// No database/model/.env access. Startup uses an isolated child and real loopback HTTP.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
function child(code) {
  const env = {};
  for (const key of ['SystemRoot','WINDIR','PATH','Path','TEMP','TMP']) if (process.env[key]) env[key] = process.env[key];
  const prelude = `
    const assert=require('node:assert/strict'),fs=require('node:fs');
    const read=fs.readFileSync;
    fs.readFileSync=function(file,...args){if(/[\\\\/]\\.env$/.test(String(file)))throw Error('ENV_FORBIDDEN');return read.call(this,file,...args);};
    require.cache[require.resolve('./src/config/env')]={exports:{}};
    Object.assign(process.env,{DB_HOST:'127.0.0.1',DB_PORT:'1',DB_NAME:'isolated_no_database',DB_USER:'unused',DB_PASSWORD:'unused',JWT_SECRET:require('crypto').randomBytes(32).toString('hex'),OLLAMA_MODEL:'fixture:local'});
  `;
  const r = spawnSync(process.execPath, ['-e', prelude + code], { cwd:root, env, encoding:'utf8', windowsHide:true, timeout:20000 });
  assert.equal(r.status, 0, 'Isolated check failed; raw child output withheld');
  assert.equal(r.stdout.trim(), 'PASS');
}
test('Backend starts without SDK/key; real health and unauthenticated routes remain available', () => child(`
  (async()=>{let server;const pool=require('./src/config/db');
    pool.query=pool.execute=pool.getConnection=()=>{throw Error('DATABASE_FORBIDDEN');};
    try{
      assert.throws(()=>require.resolve('@google/genai'),e=>e.code==='MODULE_NOT_FOUND');
      const app=require('./src/app');server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
      const origin='http://127.0.0.1:'+server.address().port;
      const h=await fetch(origin+'/api/health');assert.equal(h.status,200);assert.equal((await h.json()).success,true);
      for(const route of ['/auth/me','/tickets','/knowledge','/users','/notifications'])assert.equal((await fetch(origin+'/api'+route)).status,401);
      assert.equal((await fetch(origin+'/api/rag/ask',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question:'test'})})).status,401);
      console.log('PASS');
    }finally{if(server)await new Promise(r=>server.close(r));await pool.end();}
  })().catch(()=>{process.exitCode=1;});
`));
test('Absent provider selects Ollama; empty, Gemini and unsupported providers are rejected', () => child(`
  const {createGenerationProvider,validateProvider}=require('./src/rag/generationProvider');
  delete process.env.RAG_PROVIDER;assert.equal(createGenerationProvider().name,'ollama');
  for(const value of ['', 'gemini', 'Gemini', 'OLLAMA', 'unknown']){process.env.RAG_PROVIDER=value;assert.throws(()=>createGenerationProvider(),e=>e.code==='GENERATION_PROVIDER_CONFIGURATION'&&e.status===503);}
  assert.throws(()=>validateProvider({name:'gemini',model:'fixture',generate(){}}),e=>e.code==='GENERATION_PROVIDER_CONFIGURATION');
  console.log('PASS');
`));
test('Direct answer API rejects unsupported provider before embedding or generation', () => child(`
  const {answerQuestion}=require('./src/rag/generationService');
  (async()=>{await assert.rejects(answerQuestion({providerName:'gemini',question:'test',generate(){throw Error('UNEXPECTED_CALL');}}),e=>e.code==='GENERATION_PROVIDER_CONFIGURATION');console.log('PASS');})().catch(()=>{process.exitCode=1;});
`));
test('Google-key and JWT pattern protection survives provider removal', () => child(`
  const {ensureNoSecrets}=require('./src/rag/generationSafety');
  assert.throws(()=>ensureNoSecrets('AIza'+'a'.repeat(35)),e=>e.code==='SENSITIVE_DATA');
  const token=require('jsonwebtoken').sign({},process.env.JWT_SECRET,{algorithm:'HS256'});
  assert.throws(()=>ensureNoSecrets(token),e=>e.code==='SENSITIVE_DATA');console.log('PASS');
`));
