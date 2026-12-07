// Real loopback Express/bcrypt/JWT, synthetic SQL/E5/Ollama. No MySQL, .env read,
// real model call or evidence file write. Exercises the complete interactive lab.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),Module=require('node:module'),crypto=require('node:crypto');
const read=fs.readFileSync,stat=fs.statSync,write=fs.writeFileSync,append=fs.appendFileSync,load=Module._load;
const originalFetch=global.fetch,freemem=require('node:os').freemem;
const quote='Synthetic TEST instruction: check the device safely and contact IT if the problem continues.';
const email='it-a@evidence.invalid',password=crypto.randomBytes(24).toString('hex');
const saved=[],logs=[],journal=[];let database,article=null,modelCalls=0,embeds=0;
const initialArticle={id:1,code:'KB-TEST-BASE',title:'Synthetic base',content:quote,status:'PUBLISHED',updated_at:'synthetic'};
const user={id:1,name:'Synthetic IT',email,password:require('bcrypt').hashSync(password,4),role:'IT',status:'ACTIVE'};
const pool={
 async query(sql){
  if(sql.startsWith('SELECT DATABASE()'))return [[{db:database,account:'synthetic_test@127.0.0.1'}]];
  if(sql.startsWith('SHOW COLUMNS'))return [[{Field:'id',Type:'int'}]];
  const m=/^SELECT \* FROM `(\w+)` ORDER BY id$/.exec(sql);if(m)return [m[1]==='users'?[{...user}]:m[1]==='knowledge_articles'?[{...initialArticle},...(article?[{...article}]:[])]:[]];
  assert.fail('Unexpected synthetic SQL query');
 },
 async execute(sql,args){
  if(sql.includes('WHERE code = ? OR title = ?'))return [[]];
  if(sql.includes('FROM users WHERE email'))return [[{...user}]];
  if(sql.includes('FROM users WHERE id')){const {password:_,...safe}=user;return [[safe]];}
  if(sql.startsWith('INSERT INTO knowledge_articles')){assert.equal(article,null);const [code,title,content,status,created_by]=args;article={id:11,code,title,content,status,created_by,updated_at:'initial'};return [{insertId:11,affectedRows:1}];}
  if(sql.startsWith('UPDATE knowledge_articles SET title')){assert.equal(args[3],11);Object.assign(article,{title:args[0],content:args[1],updated_by:args[2],updated_at:'updated'});return [{affectedRows:1}];}
  if(sql.startsWith('UPDATE knowledge_articles SET status')){assert.equal(args[2],11);Object.assign(article,{status:args[0],updated_by:args[1],updated_at:args[0]});return [{affectedRows:1}];}
  if(sql.startsWith('SELECT id FROM knowledge_articles WHERE id')||sql.startsWith('SELECT status FROM knowledge_articles WHERE id'))return [[{...article}]];
  if(sql.startsWith('SELECT a.*'))return [[{...article,creator_name:'Synthetic IT',updater_name:'Synthetic IT'}]];
  if(sql.startsWith('SELECT id,code,title,content,status,updated_at FROM'))return [[{...article}]];
  if(sql.includes("FROM knowledge_articles WHERE status = ?")){let rows=[initialArticle,...(article?[article]:[])].filter(r=>r.status===args[0]);if(sql.includes('id IN'))rows=rows.filter(r=>args.slice(1).includes(r.id));return [rows.map(r=>({...r}))];}
  assert.fail('Unexpected synthetic SQL execute');
 },
 async getConnection(){return {...pool,beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release:()=>{}};},async end(){}
};
test('Full lab performs real HTTP authentication and five stages against only synthetic dependencies',async()=>{
 const originalLog=console.log;
 try{
  fs.readFileSync=function(file,...args){if(/[\\/]\.env$/.test(String(file)))return Buffer.from('RAG_PROVIDER=ollama\nOLLAMA_MODEL=qwen2.5:1.5b\nOLLAMA_BASE_URL=http://127.0.0.1:11434\nOLLAMA_TIMEOUT_MS=5000\n');return read.call(this,file,...args);};
  fs.statSync=function(file,...args){if(String(file).includes('multilingual-e5-small'))return {size:1};return stat.call(this,file,...args);};
  fs.writeFileSync=function(file,...args){if(String(file).endsWith('.progress.jsonl'))return;assert.fail('Unexpected filesystem write');};
  fs.appendFileSync=function(file,data){assert.ok(String(file).endsWith('.progress.jsonl'));journal.push(data);};
  require('node:os').freemem=()=>3*2**30;
  Module._load=function(id,...args){if(id==='mysql2/promise')return {createPool:options=>{assert.equal(options.user,'synthetic_test');assert.equal(options.host,'127.0.0.1');assert.notEqual(options.database,'it_support_rag');database=options.database;return pool;}};if(id.startsWith('@huggingface'))assert.fail('Real model forbidden');return load.call(this,id,...args);};
  const embeddingId=require.resolve('../src/rag/embedding'),originalEmbedding=require(embeddingId);
  require.cache[embeddingId].exports={...originalEmbedding,loadEmbedder:async()=>({countTokens:()=>100,embed:async()=>{embeds++;const v=Array(384).fill(0);v[0]=1;return v;},dispose:async()=>{}})};
  const x=require('../tools/rag-evidence.cjs');
  x.prompt=async label=>{
   if(label.startsWith('MySQL TEST user'))return 'synthetic_test';
   if(label.startsWith('Website TEST IT/ADMIN'))return email;
   if(label.includes('password'))return password;
   if(label.includes('APPROVE LONG'))return 'APPROVE LONG TEST KB';
   const m=/type (.+): $/.exec(label);assert.ok(m);return m[1];
  };
  x.save=(r,secrets=[])=>{const clean=x.sanitize(r,secrets);assert.ok(!JSON.stringify(clean).includes(password));saved.push(structuredClone(clean));return 'backend/.cache/rag-evidence/'+r.runId+'.json';};
  console.log=line=>logs.push(String(line));
  global.fetch=async(url,options)=>{
   const u=new URL(url);assert.equal(u.hostname,'127.0.0.1');
   if(u.port==='11434'){if(u.pathname==='/api/tags')return {ok:true,json:async()=>({models:[{name:'qwen2.5:1.5b'}]})};modelCalls++;return {ok:true,status:200,json:async()=>({done:true,done_reason:'stop',message:{content:JSON.stringify({answered:true,answer:quote,evidence:[quote]})}})};}
   return originalFetch(url,options);
  };
  await require('../tools/rag-evidence-lab.cjs').runLifecycle('it_support_rag_ticket_test_1900000000000_abcdef');
  const result=saved.at(-1);assert.equal(result.status,'COMPLETE_EXECUTION_NOT_GRADED');assert.equal(result.mainAccessed,false);assert.equal(result.existingRowsPreserved,true);assert.equal(article.status,'ARCHIVED');
  const traces=saved.filter(r=>r.scope==='HTTP_TEST_REAL_AUTH');assert.deepEqual(traces.map(r=>r.stage),['ABSENT','DRAFT','PUBLISHED','UPDATED','ARCHIVED']);
  assert.equal(traces[1].embeddingObservation.delta.passages,0);assert.ok(traces[2].embeddingObservation.delta.passages>0);assert.ok(traces[3].embeddingObservation.delta.passages>0);
  assert.equal(traces[0].corpusFingerprint,traces[4].corpusFingerprint);assert.notEqual(traces[2].corpusFingerprint,traces[3].corpusFingerprint);
  assert.equal(traces[2].overlap.status,'PASS');assert.equal(modelCalls,5);assert.ok(embeds>5);
  assert.equal(result.events.filter(e=>e.kind==='SQL_FIXTURE_INSERT').length,1);
  assert.ok(result.events.some(e=>e.path==='/api/auth/login'&&e.status===200&&e.response.role==='IT'));
  assert.ok(!JSON.stringify({saved,logs,journal}).includes(password));assert.ok(!JSON.stringify({saved,logs,journal}).includes(user.password));
 }finally{console.log=originalLog;global.fetch=originalFetch;fs.readFileSync=read;fs.statSync=stat;fs.writeFileSync=write;fs.appendFileSync=append;Module._load=load;require('node:os').freemem=freemem;}
});
