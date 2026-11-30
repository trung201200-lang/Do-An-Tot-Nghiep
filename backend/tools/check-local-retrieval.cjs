// Read-only real E5/MySQL probe, in a native Node process (outside browser transforms).
const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');
const db = require('./ticket-stage1-database.cjs');
const deploy = require('./ticket-deployment.cjs');
async function run(database) {
  db.ensure(db.TEST_NAME.test(database || '') && database !== db.SOURCE, 'TEST_DATABASE_GUARD');
  const log = console.log; try { console.log = () => {}; require('../src/config/env'); } finally { console.log = log; }
  db.ensure(['127.0.0.1','localhost','::1'].includes(process.env.DB_HOST), 'LOCAL_DATABASE_GUARD');
  const config = require('../src/rag/config');
  const root = path.join(config.CACHE_DIR, config.MODEL, config.REVISION);
  if (!['config.json','tokenizer.json','tokenizer_config.json','onnx/model_quantized.onnx'].every(f => fs.existsSync(path.join(root,f)))) return { status:'BLOCKED', code:'E5_CACHE_MISSING' };
  let networkCalls = 0;
  globalThis.fetch = async () => { networkCalls++; throw Object.assign(new Error('NETWORK_FORBIDDEN'), {code:'NETWORK_FORBIDDEN'}); };
  const c = await mysql.createConnection({ host:process.env.DB_HOST,port:Number(process.env.DB_PORT),user:process.env.DB_USER,password:process.env.DB_PASSWORD,database });
  let embedder;
  try {
    await deploy.target(c, database, 'test'); db.ensure((await deploy.inspect(c)).complete, 'SCHEMA_NOT_READY');
    embedder = await require('../src/rag/embedding').loadEmbedder();
    const corpus = await require('../src/rag/pipeline').runPipeline(c, embedder);
    const { THRESHOLD, TOP_K } = require('../src/rag/generationConfig');
    const results = [];
    for (const [label,question,expected] of [
      ['wifi','Máy tính không kết nối được Wi-Fi văn phòng, hãy hướng dẫn cách xử lý.','KB-000008'],
      ['printer','Tôi không in được tài liệu trên máy in văn phòng. Tôi nên kiểm tra những gì?','KB-000009'],
    ]) {
      const r = await require('../src/rag/retrieval').retrieve({question,vectors:corpus.vectors,embedder,k:TOP_K,threshold:THRESHOLD});
      db.ensure(r.accepted && r.topArticles.some(a=>a.code===expected), 'RETRIEVAL_EXPECTATION_FAILED');
      results.push({label,accepted:r.accepted,threshold:THRESHOLD,latencyMs:r.timing.totalMs,top:r.topArticles.map(a=>({code:a.code,score:a.similarity}))});
    }
    db.ensure(networkCalls === 0, 'NETWORK_FORBIDDEN');
    return {status:'PASS',networkCalls,articles:corpus.articles.length,results};
  } finally { if(embedder)await embedder.dispose();await c.end(); }
}
module.exports = {run};
if(require.main===module)run(process.argv.length===4&&process.argv[2]==='--database'?process.argv[3]:null)
  .then(r=>console.log(JSON.stringify(r))).catch(e=>{const allowed=['NETWORK_FORBIDDEN','RETRIEVAL_EXPECTATION_FAILED','TEST_DATABASE_GUARD','SCHEMA_NOT_READY'];console.log(JSON.stringify({status:'FAIL',code:allowed.includes(e.code)?e.code:'E5_PROBE_FAILED'}));process.exitCode=1;});
