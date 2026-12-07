// Synthetic dependencies only. No MySQL, network, model load or .env.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), Module = require('node:module');
const read = fs.readFileSync, load = Module._load;
fs.readFileSync = function(file,...args) { if (/[\\/]\.env$/.test(String(file))) throw Error('ENV_FORBIDDEN'); return read.call(this,file,...args); };
Module._load = function(id,...args) { if (id === '../config/env') return {};
  if (/^mysql2|^@huggingface\/transformers/.test(id)) throw Error('LIVE_DEPENDENCY_FORBIDDEN'); return load.call(this,id,...args); };
global.fetch = () => { throw Error('NETWORK_FORBIDDEN'); };
const { guard, collect, sanitize, readOnlyPool, save } = require('../tools/rag-evidence.cjs');
const { createRagService } = require('../src/rag/generationService');
const { PUBLISHED_SQL } = require('../src/rag/pipeline');
const { observe } = require('../src/rag/observation');
const database = 'it_support_rag_ticket_test_1900000000000_abcdef';
const quote = 'Kiểm tra máy in đã bật nguồn và còn giấy trong khay.';
function fixture({ empty=false, outside=false, invalid=false, refuse=false }={}) {
  const article={id:9,code:'KB-000009',title:'Máy in TEST',content:quote,status:'PUBLISHED',updated_at:'2026-01-01'};
  const vector = n => Array.from({length:384},(_,i)=>i===n?1:0);
  const calls={model:0,embedding:0,disposed:0};
  const pool={execute:async sql=>{assert.ok(sql.startsWith('SELECT '));return [empty?[]:[article]];}};
  const loadEmbedding=async()=>({countTokens:()=>20,embed:async input=>{calls.embedding++;return vector(outside&&input.startsWith('query:')?1:0);},dispose:async()=>{calls.disposed++;}});
  const provider={name:'ollama',model:'fixture:local',generate:async()=>{calls.model++;return {text:JSON.stringify({answered:!refuse,answer:quote,evidence:refuse?[]:invalid?['Một trích dẫn bịa không nằm trong nội dung nguồn.']:[quote]}),usage:{inputTokens:1,outputTokens:1}};}};
  return {pool,loadEmbedding,provider,calls};
}
test('MAIN, wrong host and privileged runtime identities are refused before any dependency',async()=>{
  for(const name of ['it_support_rag','','it_support_rag_ticket_test_bad']) {
    assert.throws(()=>guard(name));await assert.rejects(collect({database:name}));
  }
  assert.throws(()=>guard(database,'remote'));assert.throws(()=>guard(database,'localhost','root'));
  assert.throws(()=>guard(database,'localhost','helpdesk_runtime'));guard(database);
  assert.throws(()=>save({runId:'../../outside'}));
});
test('Read-only SQL allowlist rejects writes and reads of credential tables',async()=>{
  const calls=[];const p=readOnlyPool({execute:async sql=>{calls.push(sql);return [[]];}},PUBLISHED_SQL);
  await p.execute(PUBLISHED_SQL,['PUBLISHED']);
  for(const sql of ['UPDATE tickets SET status=1','SELECT * FROM users','DELETE FROM knowledge_articles','SELECT 1; INSERT INTO tickets VALUES (1)'])assert.throws(()=>p.execute(sql,[]));
  assert.equal(calls.length,1);
});
test('Enabled trace preserves answer, source and model call count for fixed model output',async()=>{
  const plain=fixture(),service=createRagService(plain.pool,plain);
  const expected=await service.ask('Máy in không in được');await service.dispose();
  const traced=fixture(),r=await collect({database,question:'Máy in không in được',...traced});
  assert.deepEqual(r.result.response,expected.response);assert.equal(traced.calls.model,plain.calls.model);assert.equal(traced.calls.embedding,plain.calls.embedding);
});

test('Trace parity also holds for low scores, empty corpus, invalid evidence and refusal',async()=>{
 for(const options of [{outside:true},{empty:true},{invalid:true},{refuse:true}]) {
  const plain=fixture(options),service=createRagService(plain.pool,plain);
  const expected=await service.ask('Synthetic question');await service.dispose();
  const traced=fixture(options),report=await collect({database,question:'Synthetic question',...traced});
  assert.deepEqual(report.result.response,expected.response);assert.equal(report.result.trace.reason,expected.trace.reason);
  assert.equal(traced.calls.model,plain.calls.model);assert.equal(traced.calls.embedding,plain.calls.embedding);
 }
});
test('Same-run chunks, query, context, prompt, raw output, parse and evidence are captured',async()=>{
  const r=await collect({database,question:'Máy in TEST',...fixture()});
  assert.equal(r.status,'CAPTURED');assert.equal(r.chunkCount,1);assert.equal(r.chunks[0].dimension,384);assert.equal(r.chunks[0].norm,1);
  assert.equal(r.chunks[0].first8.length,8);assert.equal(r.chunks[0].chunk_text,quote);
  assert.ok(r.events.every(e=>e.runId===r.runId));assert.equal(r.events.find(e=>e.event==='retrieval').data.queryVector.length,384);
  assert.equal(r.events.find(e=>e.event==='context').data.context[0].text,quote);
  const prompt=r.events.find(e=>e.event==='prompt').data;assert.equal(JSON.parse(prompt.contents[0].parts[0].text).QUESTION,r.question);
  assert.deepEqual(r.parse.value.evidence,[quote]);assert.equal(r.validation.status,'PASS');assert.equal(r.articleDecisions[0].reason,'IN_CONTEXT');
  assert.equal(r.events.filter(e=>e.event==='source_verification').length,2);assert.ok(r.timing.validationMs>=0);assert.ok(r.timing.preparationMs>=0);
});
test('Low score fallback has no prompt, raw output or LLM call',async()=>{
  const f=fixture({outside:true}),r=await collect({database,question:'Ngoài phạm vi',...f});
  assert.equal(r.result.response.answered,false);assert.deepEqual(r.result.response.sources,[]);assert.equal(f.calls.model,0);
  assert.equal(r.result.trace.reason,'BELOW_THRESHOLD');assert.equal(r.parse.status,'NOT_REACHED');assert.equal(r.articleDecisions[0].reason,'BELOW_THRESHOLD');
});
test('Empty corpus records zero chunks and skips generation',async()=>{
  const f=fixture({empty:true}),r=await collect({database,question:'Không có tài liệu',...f});
  assert.equal(r.chunkCount,0);assert.equal(f.calls.model,0);assert.equal(r.result.response.answered,false);
});
test('Invalid evidence still discards the complete answer',async()=>{
  const r=await collect({database,question:'Máy in',...fixture({invalid:true})});
  assert.equal(r.validation.status,'REJECTED');assert.equal(r.validation.reason,'EVIDENCE_NOT_IN_CONTEXT');
  assert.equal(r.result.response.answered,false);assert.deepEqual(r.result.response.sources,[]);assert.equal(r.result.trace.reason,'INVALID_EVIDENCE');
});
test('Model refusal is distinct from missing evidence',async()=>{
  const r=await collect({database,question:'Máy in',...fixture({refuse:true})});
  assert.equal(r.result.trace.reason,'INSUFFICIENT_CONTEXT');assert.equal(r.validation.status,'PASS');assert.equal(r.parse.value.answered,false);
});
test('Parallel captures do not mix request IDs or questions',async()=>{
  const results=await Promise.all(['Question A','Question B'].map(question=>collect({database,question,...fixture()})));
  assert.notEqual(results[0].runId,results[1].runId);
  for(const r of results)assert.equal(JSON.parse(r.events.find(e=>e.event==='prompt').data.contents[0].parts[0].text).QUESTION,r.question);
});
test('Observer mutation, exceptions and rejected promises cannot affect source objects',async()=>{
  const original={value:1};observe((_,v)=>{v.value=2;throw Error('sink failure');},'test',original);
  observe(async()=>{throw Error('async sink failure');},'test',original);assert.equal(original.value,1);
  const f=fixture(),s=createRagService(f.pool,{...f,observer:()=>{throw Error('sink failure');}});
  assert.equal((await s.ask('Máy in')).response.answered,true);await s.dispose();
});
test('Secrets and authorization tokens are removed before serialization',()=>{
  const secret=require('node:crypto').randomBytes(24).toString('hex');
  const r=sanitize({raw:secret,prompt:'Bearer synthetic-test-token',nested:{password:secret}},[secret]);
  assert.ok(!JSON.stringify(r).includes(secret));assert.ok(!JSON.stringify(r).includes('synthetic-test-token'));assert.equal(r.evidenceCompleteness,'PARTIAL_REDACTED');
  const privateText=sanitize({text:'Cookie: session=PRIVATE_COOKIE\npassword=PRIVATE_PASSWORD',headers:{authorization:'PRIVATE_AUTH'}},[]);
  for(const sentinel of ['PRIVATE_COOKIE','PRIVATE_PASSWORD','PRIVATE_AUTH'])assert.ok(!JSON.stringify(privateText).includes(sentinel));
});
test('Provider failure exports only safe error code, never raw exception details',async()=>{
  const f=fixture();f.provider.generate=async()=>{throw Object.assign(Error('PRIVATE_SENTINEL'),{code:'OLLAMA_UNAVAILABLE'});};
  const r=await collect({database,question:'Máy in',...f});assert.equal(r.status,'REQUEST_FAILED');assert.equal(r.safeCode,'OLLAMA_UNAVAILABLE');
  assert.ok(!JSON.stringify(r).includes('PRIVATE_SENTINEL'));assert.equal(f.calls.disposed,1);
});

test('Optional full chunk vector preserves the result and permits independent cosine calculation',async()=>{
  const compact=await collect({database,question:'Printer',...fixture()});
  const full=await collect({database,question:'Printer',...fixture(),exportVector:{code:'KB-000009',chunkIndex:0}});
  assert.deepEqual(full.result.response,compact.result.response);assert.equal(compact.fullChunkVector,undefined);
  const a=full.fullChunkVector.vector,b=full.events.find(e=>e.event==='retrieval').data.queryVector;
  assert.equal(a.length,384);assert.equal(full.fullChunkVector.scope,'SAME_RUN_TEST_CHUNK');
  const norm=v=>Math.sqrt(v.reduce((s,x)=>s+x*x,0));
  const score=a.reduce((s,x,i)=>s+x*b[i],0)/(norm(a)*norm(b));
  assert.ok(Math.abs(score-full.articleDecisions[0].score)<1e-12);
  await assert.rejects(collect({database,question:'Printer',...fixture(),exportVector:{code:'KB-ABSENT',chunkIndex:0}}),/EXPORT_CHUNK_NOT_FOUND/);
  await assert.rejects(collect({database,exportVector:{code:'../.env',chunkIndex:0}}),/INVALID_CHUNK_SELECTOR/);
});

test('CLI experiment arguments require baseline, allowlisted values and unique flags',()=>{
 const {parseOptions}=require('../tools/rag-evidence.cjs');
 assert.deepEqual(parseOptions([]),{});
 for(const args of [['--top-k','5'],['--threshold','0.85'],['--context','none'],['--unknown','x'],['--full-vector'],['--full-vector','../.env'],['--baseline-report','../.env'],['--full-vector','KB-000009:0','--full-vector','KB-000008:0']])assert.throws(()=>parseOptions(args));
 const id='d5332643-9881-4a10-85b7-6e2f6cdfedc1';
 for(const [flag,value] of [['--top-k','2'],['--threshold','0'],['--context','free']])assert.throws(()=>parseOptions(['--baseline-report',id,flag,value]));
 assert.equal(parseOptions(['--baseline-report',id,'--top-k','5','--threshold','0.70','--context','none']).topK,5);
 const {configureExperiment}=require('../tools/rag-evidence.cjs');
 assert.throws(()=>configureExperiment('it_support_rag',{topK:5,baselineId:id}),/TEST_ONLY/);
 assert.throws(()=>configureExperiment(database,{topK:5,baselineId:id}),/EXPERIMENT_REQUIRES_FRESH_PROCESS/);
});

test('Phase 2 matrix uses production service in isolated mock processes and leaves defaults intact',()=>{
 const {spawnSync}=require('node:child_process'),path=require('node:path');
 const script=String.raw`
  const assert=require('node:assert/strict'),Module=require('node:module'),load=Module._load;
  Module._load=function(id,...args){if(id==='../config/env')return {};if(/^mysql2|^@huggingface/.test(id))throw Error('LIVE_FORBIDDEN');return load.call(this,id,...args);};
  global.fetch=()=>{throw Error('NETWORK_FORBIDDEN');};
  const x=require('./backend/tools/rag-evidence.cjs'),options=JSON.parse(process.argv[1]);
  const database='it_support_rag_ticket_test_1900000000000_abcdef';
  x.configureExperiment(database,options);
  const config=require('./backend/src/rag/generationConfig');assert.equal(config.TOP_K,options.topK);assert.equal(config.THRESHOLD,options.threshold);
  const scores=[0.92,0.88,0.86,0.80,0.60],quotes=scores.map((_,i)=>'Synthetic TEST instruction number '+i+' with a valid long evidence sentence.');
  const articles=quotes.map((content,i)=>({id:i+1,code:'KB-00000'+(i+1),title:'Article '+i,content,status:'PUBLISHED'}));
  let modelCalls=0;
  x.collect({database,question:'Synthetic question',pool:{execute:async()=>[articles]},loadEmbedding:async()=>({countTokens:()=>30,embed:async input=>{const v=Array(384).fill(0);if(input.startsWith('query:'))v[0]=1;else{const i=quotes.findIndex(q=>input.includes(q));assert.ok(i>=0);v[0]=scores[i];v[1]=Math.sqrt(1-scores[i]**2);}return v;},dispose:async()=>{}}),provider:{name:'ollama',model:'synthetic',generate:async()=>{modelCalls++;return {text:JSON.stringify({answered:true,answer:quotes[0],evidence:[quotes[0]]})};}}}).then(r=>{
   const expected=options.context==='none'?0:scores.slice(0,options.topK).filter(s=>s>=options.threshold).length;
   assert.equal(r.result.trace.context.length,expected);assert.equal(modelCalls,expected?1:0);assert.equal(r.result.response.answered,!!expected);
   if(options.context==='none')assert.equal(r.result.trace.reason,'NO_CONTEXT');
   else if(!expected)assert.equal(r.result.trace.reason,'BELOW_THRESHOLD');
   assert.equal(r.events.find(e=>e.event==='retrieval').data.k,options.topK);
   assert.equal(r.events.find(e=>e.event==='retrieval').data.threshold,options.threshold);
  }).catch(()=>{process.exitCode=1;});`;
 const variants=[...[1,3,5].flatMap(topK=>[0.70,0.85,0.95].map(threshold=>({topK,threshold}))),{topK:3,threshold:0.85,context:'none'}];
 for(const variant of variants){const r=spawnSync(process.execPath,['-e',script,JSON.stringify({...variant,baselineId:'synthetic-baseline'})],{cwd:path.resolve(__dirname,'../..'),encoding:'utf8',timeout:15000,windowsHide:true});assert.equal(r.status,0,'Isolated matrix variant '+JSON.stringify(variant));}
 const defaults=require('../src/rag/generationConfig');assert.equal(defaults.TOP_K,3);assert.equal(defaults.THRESHOLD,0.8504602347669256);
});

test('Batch plans freeze the same three questions across all nine matrix cells and three comparison modes',()=>{
 const {makeJobs}=require('../tools/rag-evidence-batch.cjs');
 const plan=JSON.parse(read.call(fs,require('node:path').resolve(__dirname,'../../docs/rag-evidence-20-plan.json'),'utf8'));
 const jobs=makeJobs('phase2',{question:'Baseline printer'},plan);
 assert.equal(jobs.length,36);assert.equal(new Set(jobs.map(j=>j.jobId)).size,36);
 for(const id of ['BASE_PRINTER','D01','O01']) {
  const selected=jobs.filter(j=>j.questionId===id);assert.equal(selected.length,12);assert.equal(new Set(selected.map(j=>j.question)).size,1);
  assert.equal(selected.filter(j=>[0.70,0.85,0.95].includes(j.threshold)).length,9);
 }
 assert.equal(makeJobs('compare',{question:'Baseline'},plan).length,9);
 const twenty=makeJobs('questions20',{},plan);assert.equal(twenty.length,20);
 for(const [g,n] of Object.entries({DIRECT:8,PARAPHRASE:5,OUT_OF_KB:4,AMBIGUOUS:3}))assert.equal(twenty.filter(j=>j.group===g).length,n);
 assert.throws(()=>makeJobs('questions20',{}, {...plan,questions:plan.questions.slice(1)}));
});

test('Batch executes sequentially, reuses only matched jobs and stops on resource or result failure',async()=>{
 const {sequential}=require('../tools/rag-evidence-batch.cjs');let running=0,maximum=0,calls=0;
 const jobs=[{jobId:'old'},{jobId:'new'},{jobId:'fail'},{jobId:'never'}];
 const rows=await sequential(jobs,{lookup:j=>j.jobId==='old'?{status:'CAPTURED'}:null,canRun:()=>true,
  execute:async j=>{calls++;maximum=Math.max(maximum,++running);await new Promise(r=>setTimeout(r,2));running--;return {status:j.jobId==='fail'?'BLOCKED':'CAPTURED'};},
  record:async(j,r,reused)=>({jobId:j.jobId,execution:r.status,reused})});
 assert.equal(maximum,1);assert.equal(calls,2);assert.equal(rows.length,3);assert.equal(rows[0].reused,true);
 const low=await sequential(jobs,{lookup:()=>null,canRun:()=>false,execute:()=>assert.fail('LOW_RAM must not start worker'),record:async(j,r)=>({execution:r.status})});assert.equal(low.length,1);
 let count=0;await sequential(jobs,{lookup:()=>null,canRun:()=>true,execute:async()=>{count++;return {status:'CAPTURED'};},record:async()=>({execution:'BLOCKED'})});assert.equal(count,1);
});

test('Reuse requires matching TEST, corpus, mode and parameters, not a favorable answer',()=>{
 const {reusable,csvCell}=require('../tools/rag-evidence-batch.cjs');
 const baseline={database,corpusBefore:'frozen',configuration:{chunkSize:800,overlap:120,contextBudget:12000},ollama:{model:'fixture'},e5:{model:'e5',revision:'pinned',dtype:'q8'}};
 const job={question:'Q',topK:1,threshold:0.70,context:'retrieved'};
 const r={...baseline,status:'CAPTURED',scope:'DIRECT_SERVICE_TEST',mode:'LIVE_E5_OLLAMA',question:'Q',corpusSnapshotUnchanged:true,indexFingerprint:'frozen',corpusFingerprint:'frozen',configuration:{...baseline.configuration,topK:1,threshold:0.70},result:{response:{answered:false}}};
 assert.equal(reusable(r,job,baseline),true);
 for(const changed of [{database:'it_support_rag'},{status:'REQUEST_FAILED'},{question:'other'},{corpusBefore:'changed'},{corpusSnapshotUnchanged:false},{comparisonEligible:false},{experiment:{contextMode:'none'}},{scope:'STANDALONE_LLM_TEST'},{configuration:{...r.configuration,threshold:0.85}}])assert.equal(reusable({...r,...changed},job,baseline),false);
 assert.equal(csvCell('=1+1'),'"\'=1+1"');assert.equal(csvCell('  +cmd'),'"\'  +cmd"');assert.equal(csvCell('Tiếng Việt, "TEST"'),'"Tiếng Việt, ""TEST"""');
});

test('Standalone LLM has no retrieved context/schema/evidence claim, and preserves real failure states',async()=>{
 const {collectStandalone}=require('../tools/rag-evidence.cjs');
 const settings={model:'synthetic',endpoint:'http://127.0.0.1:11434/api/chat',timeoutMs:1000};let calls=0;
 const r=await collectStandalone({database,question:'Printer question',settings,fetchImpl:async(url,opts)=>{
  calls++;const body=JSON.parse(opts.body);assert.equal(body.format,undefined);assert.equal(body.messages.length,2);assert.equal(body.messages[1].content,'Printer question');
  assert.ok(!JSON.stringify(body).includes('KB-000009'));return {ok:true,status:200,json:async()=>({done:true,message:{content:'Synthetic ungrounded answer'}})};
 }});
 assert.equal(calls,1);assert.equal(r.scope,'STANDALONE_LLM_TEST');assert.equal(r.mode,'LIVE_OLLAMA_ONLY');assert.equal(r.validation.status,'NOT_APPLICABLE');assert.equal(r.result.response.answered,null);assert.deepEqual(r.result.response.sources,[]);
 const fail=await collectStandalone({database,question:'Printer',settings,fetchImpl:async()=>{throw Error('PRIVATE_FAILURE');}});assert.equal(fail.status,'REQUEST_FAILED');assert.equal(fail.safeCode,'OLLAMA_UNAVAILABLE');assert.ok(!JSON.stringify(fail).includes('PRIVATE_FAILURE'));
 await assert.rejects(collectStandalone({database:'it_support_rag',question:'Q',settings}),/TEST_ONLY/);
});

test('Batch worker transmits credential only over IPC and waits for exit, not just result message',async()=>{
 const {worker}=require('../tools/rag-evidence-batch.cjs'),{EventEmitter}=require('node:events');
 const secret=require('node:crypto').randomBytes(24).toString('hex');let exited=false;
 const result=await worker({database,user:'synthetic_test',password:secret},{forkImpl:(file,args,options)=>{
  assert.ok(!JSON.stringify({file,args,options}).includes(secret));assert.deepEqual(args,['--batch-worker']);assert.deepEqual(options.stdio,['ignore','ignore','ignore','ipc']);
  const child=new EventEmitter();child.kill=()=>assert.fail('Should not kill completed worker');child.send=(request,callback)=>{
   assert.equal(request.password,secret);callback(null);setImmediate(()=>{child.emit('message',{status:'CAPTURED',file:'synthetic.json'});setImmediate(()=>{exited=true;child.emit('exit',0);});});
  };return child;
 }});
 assert.equal(result.status,'CAPTURED');assert.equal(exited,true);assert.ok(!JSON.stringify(result).includes(secret));
});
test('Worker startup failure and timeout produce safe BLOCKED without error details',async()=>{
 const {worker}=require('../tools/rag-evidence-batch.cjs'),{EventEmitter}=require('node:events');
 const failed=await worker({database},{forkImpl:()=>{throw Error('PRIVATE_STARTUP_DETAIL');}});assert.equal(failed.safeCode,'WORKER_START_FAILED');assert.ok(!JSON.stringify(failed).includes('PRIVATE'));
 let killed=0;const timed=await worker({database},{timeoutMs:5,forkImpl:()=>{const child=new EventEmitter();child.send=(_,cb)=>cb(null);child.kill=()=>{killed++;child.emit('exit',null);};return child;}});
 assert.equal(killed,1);assert.equal(timed.status,'BLOCKED');
});

test('Long reviewed TEST fixture produces multiple chunks and exact overlap using the real chunker',async()=>{
 const {fixture:longFixture,overlapEvidence}=require('../tools/rag-evidence-lab.cjs'),{chunkArticle}=require('../src/rag/text');const f=longFixture();
 const article={id:100,code:f.code,title:f.title,status:'PUBLISHED',content:f.content(1)};
 const chunks=await chunkArticle(article,()=>300);const result=overlapEvidence(chunks,article);
 assert.ok(chunks.length>1);assert.equal(result.status,'PASS');assert.ok(result.pairs.every(p=>p.actualCodePoints<=120));
 assert.ok(result.pairs.some(p=>p.exact&&p.actualCodePoints>0));assert.ok(!f.content(2).includes(f.version1));assert.ok(f.content(2).includes(f.version2));
 const bad=structuredClone(chunks);bad[1].chunk_text='broken';assert.equal(overlapEvidence(bad,article).status,'NOT_DEMONSTRATED');
});
test('Lifecycle makes exactly one new fixture, uses five ordered observations and never retries a failed write',async()=>{
 const {lifecycleFlow}=require('../tools/rag-evidence-lab.cjs'),calls=[];
 const io={observe:async s=>calls.push(s),confirm:async s=>calls.push(s),create:async()=>calls.push('INSERT'),publish:async()=>calls.push('PATCH_PUBLISH'),update:async()=>calls.push('PUT'),archive:async()=>calls.push('PATCH_ARCHIVE')};
 await lifecycleFlow(io);assert.deepEqual(calls,['ABSENT','CREATE ONE TEST KB ARTICLE','INSERT','DRAFT','NEXT PUBLISHED','PATCH_PUBLISH','PUBLISHED','NEXT UPDATED','PUT','UPDATED','NEXT ARCHIVED','PATCH_ARCHIVE','ARCHIVED']);
 calls.length=0;await assert.rejects(lifecycleFlow({...io,publish:async()=>{calls.push('FAIL');throw Error('SYNTHETIC');}}));assert.equal(calls.filter(c=>c==='INSERT').length,1);assert.ok(!calls.includes('PUT'));assert.ok(!calls.includes('PATCH_ARCHIVE'));
 calls.length=0;await assert.rejects(lifecycleFlow({...io,confirm:async()=>{throw Error('CANCELLED');}}));assert.deepEqual(calls,['ABSENT']);
});
test('Five validator scenarios reject unsupported answer without claiming controlled output came from a model',async()=>{
 const {validatorCases}=require('../tools/rag-evidence-lab.cjs');const context=[{articleId:9,code:'KB-000009',title:'TEST',score:1,text:quote}];
 const raw=JSON.stringify({answered:true,answer:quote,evidence:[quote]});
 const r=await validatorCases(raw,context,async()=>{throw Object.assign(Error('PRIVATE_ERROR'),{code:'OLLAMA_UNAVAILABLE'});});
 assert.equal(r.length,5);assert.equal(r[0].validator,'ACCEPTED');assert.equal(r[1].reason,'EVIDENCE_NOT_IN_CONTEXT');assert.equal(r[2].code,'GENERATION_INVALID_OUTPUT');
 assert.equal(r[3].validator,'REJECTED');assert.equal(r[3].reason,'ANSWER_NOT_EXTRACTIVE');assert.equal(r[4].outcome,'EXPECTED_FAILURE_OBSERVED');assert.ok(!JSON.stringify(r).includes('PRIVATE_ERROR'));
 const unexpected=await validatorCases(raw,context,async()=>({text:'unexpected'}));assert.equal(unexpected[4].outcome,'UNEXPECTED_RESPONSE');
});

function loginDiagnosticFixture({role='ADMIN',status='ACTIVE',missing=false,badHash=false,lab=false,changed=false}={}) {
 const crypto=require('node:crypto'),bcrypt=require('bcrypt'),candidate=crypto.randomBytes(18).toString('hex');
 const user={id:5,email:'admin@evidence.invalid',role,status,password:badHash?'invalid-format':bcrypt.hashSync(candidate,4)};
 const names=['users','tickets','ticket_history','knowledge_articles','ticket_solutions','ticket_feedback','ticket_assignments','ticket_notifications'];
 const rows=Object.fromEntries(names.map(n=>[n,n==='users'&&!missing?[user]:[]]));
 const digest=v=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
 const before=Object.fromEntries(names.map(n=>[n,{count:rows[n].length,digest:digest(rows[n])}]));
 if(lab)rows.knowledge_articles.push({id:11,code:'KB-EVIDENCE-LONG',status:'DRAFT'});
 if(changed)rows.tickets.push({id:1,status:'NEW'});
 const sql=[];
 const connection={execute:async(statement,args)=>{sql.push(statement);assert.ok(statement.startsWith('SELECT '));
  if(statement.includes('FROM users')){assert.deepEqual(args,['admin@evidence.invalid']);return [rows.users];}
  assert.deepEqual(args,['KB-EVIDENCE-LONG']);return [rows.knowledge_articles];},
  query:async statement=>{sql.push(statement);const match=/^SELECT \* FROM `(\w+)` ORDER BY id$/.exec(statement);assert.ok(match);return [rows[match[1]]];}};
 return {connection,before,candidate,user,sql};
}
test('Read-only login diagnostic verifies real bcrypt candidate without returning password or stored hash',async()=>{
 const {inspectTestLogin}=require('../tools/rag-evidence-lab.cjs'),f=loginDiagnosticFixture();
 const out=await inspectTestLogin(f.connection,f.before,async()=>({first:f.candidate,repeat:f.candidate}));
 assert.equal(out.diagnosis,'CURRENT_CANDIDATE_MATCHES_ACTIVE_ADMIN');assert.equal(out.account.expectedRole,true);assert.equal(out.account.status,'ACTIVE');assert.equal(out.labArticle.exists,false);assert.equal(out.dataUnchangedSinceFailureBaseline,true);assert.equal(out.httpAuthentication,'NOT_RUN');
 assert.ok(!JSON.stringify(out).includes(f.candidate));assert.ok(!JSON.stringify(out).includes(f.user.password));assert.ok(f.sql.every(s=>s.startsWith('SELECT ')));
 const noMatch=await inspectTestLogin(f.connection,f.before,async()=>({first:'different-synthetic-input',repeat:'different-synthetic-input'}));assert.equal(noMatch.diagnosis,'CURRENT_CANDIDATE_DOES_NOT_MATCH');
});
test('Read-only login diagnostic distinguishes missing inactive role and invalid bcrypt states',async()=>{
 const {inspectTestLogin}=require('../tools/rag-evidence-lab.cjs');
 for(const [options,expected] of [[{missing:true},'ACCOUNT_NOT_FOUND'],[{status:'INACTIVE'},'ACCOUNT_NOT_ACTIVE'],[{badHash:true},'STORED_BCRYPT_FORMAT_INVALID']]){
  const f=loginDiagnosticFixture(options);const out=await inspectTestLogin(f.connection,f.before,()=>assert.fail('Must not request candidate'));assert.equal(out.diagnosis,expected);
 }
 const f=loginDiagnosticFixture({role:'IT'}),out=await inspectTestLogin(f.connection,f.before,async()=>({first:f.candidate,repeat:f.candidate}));assert.equal(out.diagnosis,'CANDIDATE_MATCHES_BUT_ROLE_NOT_ADMIN');
});
test('Read-only login diagnostic reports drift and hidden-entry mismatch without resetting anything',async()=>{
 const {inspectTestLogin}=require('../tools/rag-evidence-lab.cjs'),f=loginDiagnosticFixture({lab:true,changed:true});
 const out=await inspectTestLogin(f.connection,f.before,async()=>({first:f.candidate,repeat:'different'}),()=>assert.fail('Mismatch must not compare'));
 assert.equal(out.diagnosis,'HIDDEN_ENTRIES_DIFFER');assert.equal(out.labArticle.exists,true);assert.equal(out.dataUnchangedSinceFailureBaseline,false);assert.equal(out.dataComparison.tickets.matchesFailureBaseline,false);
 const skip=await inspectTestLogin(f.connection,f.before,async()=>null);assert.equal(skip.credentialCheck,'SKIPPED_BY_USER');assert.ok(f.sql.every(s=>s.startsWith('SELECT ')));
});
