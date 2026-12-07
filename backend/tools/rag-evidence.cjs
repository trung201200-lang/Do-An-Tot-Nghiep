// TEST-only, read-only evidence collection. Does not start HTTP or seed data.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');
const ROOT = path.resolve(__dirname, '../..');
const TEST_NAME = /^it_support_rag_ticket_test_[0-9]+_[a-f0-9]{6}$/;
let checkpoint = 'test_target';
function guard(database, host = '127.0.0.1', user = 'test') {
  if (!TEST_NAME.test(database || '') || !['127.0.0.1', 'localhost'].includes(host)
      || !user || ['root', 'helpdesk_runtime'].includes(user.toLowerCase())) throw Error('TEST_ONLY');
}
const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
function collector(metadata) {
  const report = { ...metadata, format: 1, runId: crypto.randomUUID(), startedAt: new Date().toISOString(),
    scope: 'DIRECT_SERVICE_TEST', events: [], semanticReview: 'NOT_VERIFIED' };
  const observer = (event, data) => report.events.push({ runId: report.runId, event, data: structuredClone(data) });
  return { report, observer };
}
function summarize(report, exportVector) {
  const event = name => report.events.find(e => e.event === name)?.data;
  const retrieval = event('retrieval'), preparation = event('prepared'), selection = event('context');
  report.corpusFingerprint = preparation ? hash(preparation.corpus.articles) : null;
  report.indexFingerprint = preparation?.indexKey || null;
  report.chunkCount = preparation?.corpus.vectors.length ?? null;
  if (preparation) {
    if (exportVector) {
      const selected = preparation.corpus.vectors.find(v => v.code === exportVector.code && v.chunk_index === exportVector.chunkIndex);
      if (!selected) throw Error('EXPORT_CHUNK_NOT_FOUND');
      report.fullChunkVector = { code:selected.code, articleId:selected.article_id, chunkIndex:selected.chunk_index,
        vector:[...selected.embedding], dimension:selected.embedding.length, scope:'SAME_RUN_TEST_CHUNK' };
    }
    report.chunks = preparation.corpus.vectors.map(({ embedding, ...chunk }) => ({ ...chunk,
      codePoints: Array.from(chunk.chunk_text).length, dimension: embedding.length,
      first8: embedding.slice(0, 8), norm: Math.hypot(...embedding) }));
    // Default stays compact; an explicitly selected TEST chunk can be exported above.
    delete preparation.corpus.vectors;
  }
  if (retrieval) {
    report.queryEmbedding = { dimension:retrieval.queryVector.length, first8:retrieval.queryVector.slice(0,8),
      norm:Math.hypot(...retrieval.queryVector), fullVectorEvent:'retrieval' };
    report.aggregation = 'Maximum chunk similarity per article; deterministic ties by articleId/chunkIndex';
    report.articleDecisions = retrieval.articles.map(hit => ({ articleId: hit.articleId, code: hit.code,
      score: hit.similarity, bestChunkIndex: hit.chunkIndex, rank: hit.rank,
      reason: hit.rank > retrieval.k ? 'OUTSIDE_ARTICLE_TOP_K' : hit.similarity < retrieval.threshold ? 'BELOW_THRESHOLD'
        : selection?.context.some(a => a.articleId === hit.articleId) ? 'IN_CONTEXT'
          : selection ? 'CONTEXT_BUDGET_EXCEEDED' : 'CONTEXT_NOT_REACHED' }));
    report.chunkDecisions = retrieval.chunks.map(hit => ({ articleId:hit.articleId, chunkIndex:hit.chunkIndex,
      rank:hit.rank, score:hit.similarity, chunkTopK:hit.rank<=retrieval.k, aboveThreshold:hit.similarity>=retrieval.threshold,
      articleRepresentative:retrieval.articles.some(a=>a.articleId===hit.articleId&&a.chunkIndex===hit.chunkIndex),
      articleContextDecision:report.articleDecisions.find(a=>a.articleId===hit.articleId)?.reason,
      note:'Context uses the selected full article, not only this chunk' }));
  }
  const raw = event('model_output')?.text ?? event('transport_output')?.text;
  report.parse = raw === undefined ? { status: 'NOT_REACHED' } : (() => {
    try { return { status: 'JSON_PARSED', value: JSON.parse(raw) }; }
    catch { return { status: 'INVALID_JSON' }; }
  })();
  report.validation = event('validation') || { status: 'NOT_REACHED' };
  report.timing = { ...report.result?.trace?.timing, preparationMs: report.result?.trace?.preparationMs ?? null,
    contextSelectionMs: selection?.selectionMs ?? null, validationMs: event('validation')?.durationMs ?? null,
    wallMs: report.wallMs };
  return report;
}
function sanitize(report, secrets = []) {
  let redactions = 0;
  const values = [...new Set(secrets.filter(s => typeof s === 'string' && s.length))].sort((a,b)=>b.length-a.length);
  const hidden = () => { redactions++; return '[REDACTED]'; };
  function walk(value) {
    if (typeof value === 'string') {
      for (const secret of values) if (value.includes(secret)) { value=value.split(secret).join(hidden()); }
      for (const re of [/AIza[A-Za-z0-9_-]{30,}/g, /gh[pousr]_[A-Za-z0-9]{30,}/g,
        /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,
        /(?:Bearer|Basic)\s+[A-Za-z0-9+/_=.-]+/gi,
        /\b(?:set-cookie|cookie|authorization)\s*:\s*[^\r\n]+/gi,
        /["']?(?:password|api[_-]?key|jwt[_-]?secret)["']?\s*[:=]\s*["']?[^\s,"'}]+/gi,
        /:\/\/[^\s/'"]+:[^\s/'"]+@/g]) value=value.replace(re,hidden);
      return value;
    }
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key,v])=>
      [key,/password|secret|authorization|cookie|api[_-]?key|^token$/i.test(key)?hidden():walk(v)]));
    return value;
  }
  const clean = walk(report); clean.redactions = redactions;
  if (redactions) clean.evidenceCompleteness = 'PARTIAL_REDACTED';
  return clean;
}
function save(report, secrets = []) {
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(report.runId || '')) throw Error('INVALID_RUN_ID');
  const dir = path.join(ROOT, 'backend/.cache/rag-evidence');
  for (let p = dir; p !== ROOT; p = path.dirname(p)) {
    if (fs.existsSync(p) && fs.lstatSync(p).isSymbolicLink()) throw Error('UNSAFE_OUTPUT_PATH');
  }
  const relative = 'backend/.cache/rag-evidence/' + report.runId + '.json';
  execFileSync('git', ['check-ignore', '--quiet', '--', relative], { cwd: ROOT, stdio: 'pipe' });
  const clean = sanitize(report, secrets);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(ROOT, relative), JSON.stringify(clean, null, 2), { flag: 'wx', mode: 0o600 });
  return relative;
}
function readOnlyPool(connection, publishedSQL) {
  return { execute(sql, values) {
    if (sql !== publishedSQL && !/^SELECT id, code, title, content, status FROM knowledge_articles WHERE status = \? AND id IN \(\?(,\?)*\)$/.test(sql)) throw Error('READ_ONLY_QUERY_GUARD');
    return connection.execute(sql, values);
  } };
}
async function collect({ database, question, pool, provider, loadEmbedding, metadata = {}, exportVector }) {
  guard(database);
  if (exportVector && (!/^KB-[A-Z0-9-]+$/.test(exportVector.code) || !Number.isSafeInteger(exportVector.chunkIndex) || exportVector.chunkIndex < 0)) throw Error('INVALID_CHUNK_SELECTOR');
  const { createRagService } = require('../src/rag/generationService');
  const capture = collector({ ...metadata, database, question });
  // The optional factory captures the real wire payload/content even if adapter parsing rejects it.
  const selected = typeof provider === 'function' ? provider(capture.observer) : provider;
  const service = createRagService(pool, { provider: selected, loadEmbedding, observer: capture.observer });
  const start = performance.now();
  try { capture.report.result = await service.ask(question); capture.report.status = 'CAPTURED'; }
  catch (error) {
    const known = new Set(['STALE_SOURCE','SENSITIVE_DATA','INVALID_QUESTION','QUESTION_TOO_LONG','RAG_BUSY',
      'OLLAMA_TIMEOUT','OLLAMA_UNAVAILABLE','OLLAMA_INVALID_OUTPUT','OLLAMA_EMPTY','OLLAMA_INCOMPLETE',
      'OLLAMA_HTTP_ERROR','OLLAMA_MODEL_UNAVAILABLE','OLLAMA_INVALID_RESPONSE']);
    capture.report.status = 'REQUEST_FAILED';
    capture.report.safeCode = known.has(error.code) ? error.code : 'UNCLASSIFIED_FAILURE';
  } finally { capture.report.wallMs = performance.now() - start; capture.report.finishedAt = new Date().toISOString(); await service.dispose(); }
  return summarize(capture.report, exportVector);
}
function parseOptions(args) {
  const options = {}, seen = new Set();
  for (let i=0;i<args.length;i+=2) {
    const flag=args[i], value=args[i+1];
    if (!['--full-vector','--baseline-report','--top-k','--threshold','--context'].includes(flag) || value===undefined || seen.has(flag)) throw Error('INVALID_EXPERIMENT_ARGUMENTS');
    seen.add(flag);
    if(flag==='--full-vector') { const m=/^(KB-[A-Z0-9-]+):(\d+)$/.exec(value); if(!m || !Number.isSafeInteger(+m[2])) throw Error('INVALID_CHUNK_SELECTOR'); options.exportVector={code:m[1],chunkIndex:+m[2]}; }
    if(flag==='--baseline-report') { if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value)) throw Error('INVALID_BASELINE_ID'); options.baselineId=value; }
    if(flag==='--top-k') { if(!['1','3','5'].includes(value)) throw Error('INVALID_EXPERIMENT_K'); options.topK=+value; }
    if(flag==='--threshold') { if(!['0.70','0.85','0.95'].includes(value)) throw Error('INVALID_EXPERIMENT_THRESHOLD'); options.threshold=+value; }
    if(flag==='--context') { if(!['retrieved','none','llm-only'].includes(value)) throw Error('INVALID_CONTEXT_MODE'); options.context=value; }
  }
  if ((options.topK!==undefined || options.threshold!==undefined || options.context!==undefined) && !options.baselineId) throw Error('EXPERIMENT_BASELINE_REQUIRED');
  return options;
}
// CLI-only experiment controls in this dedicated Node process, never an HTTP option.
// Keep production files and environment settings unchanged; refuse late module replacement.
function configureExperiment(database, options) {
  guard(database);
  if(options.topK===undefined && options.threshold===undefined && options.context===undefined) return;
  if(!options.baselineId || (options.topK!==undefined && ![1,3,5].includes(options.topK)) || (options.threshold!==undefined && ![0.70,0.85,0.95].includes(options.threshold)) || (options.context!==undefined && !['retrieved','none','llm-only'].includes(options.context))) throw Error('INVALID_EXPERIMENT');
  for(const file of ['../src/rag/generationService','../src/rag/generationContext']) if(require.cache[require.resolve(file)]) throw Error('EXPERIMENT_REQUIRES_FRESH_PROCESS');
  const configId=require.resolve('../src/rag/generationConfig'), defaults=require(configId);
  require.cache[configId].exports=Object.freeze({...defaults,TOP_K:options.topK??defaults.TOP_K,THRESHOLD:options.threshold??defaults.THRESHOLD});
  if(options.context==='none') {
    const contextId=require.resolve('../src/rag/generationContext'), original=require(contextId);
    require.cache[contextId].exports={...original,selectContext:()=>[]};
  }
}
function readBaseline(id) {
  // IDs, rather than arbitrary paths, prevent reading .env or external private files.
  if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id || '')) throw Error('INVALID_BASELINE_ID');
  const file=path.join(ROOT,'backend/.cache/rag-evidence',id+'.json'), bytes=fs.readFileSync(file), report=JSON.parse(bytes);
  guard(report.database);
  if(report.runId!==id || report.mode!=='LIVE_E5_OLLAMA' || report.scope!=='DIRECT_SERVICE_TEST' || report.status!=='CAPTURED' || report.corpusSnapshotUnchanged!==true || !/^[a-f0-9]{64}$/.test(report.corpusBefore || '') || report.corpusBefore!==report.indexFingerprint || report.corpusBefore!==report.corpusFingerprint || typeof report.question!=='string') throw Error('INVALID_BASELINE');
  return {report,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};
}
async function prompt(label, hidden = false) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error('INTERACTIVE_TERMINAL_REQUIRED');
  const readline = require('node:readline');
  if (!hidden) { const r = readline.createInterface({ input: process.stdin, output: process.stdout });
    try { return await new Promise(resolve => r.question(label, resolve)); } finally { r.close(); } }
  process.stdout.write(label); readline.emitKeypressEvents(process.stdin); process.stdin.setRawMode(true); process.stdin.resume();
  return new Promise((resolve, reject) => {
    let value = '';
    const done = (error) => { process.stdin.off('keypress', keypress); process.stdin.setRawMode(false); process.stdin.pause(); process.stdout.write('\n');
      if (error) reject(Error('CANCELLED')); else resolve(value); value = ''; };
    const keypress = (s, k = {}) => { if (k.ctrl && k.name === 'c') done(true);
      else if (k.name === 'return') done(false); else if (k.name === 'backspace') value = Array.from(value).slice(0,-1).join('');
      else if (s && !k.ctrl && !/[\r\n\x00-\x1f]/.test(s)) value += s; };
    process.stdin.on('keypress', keypress);
  });
}
async function collectStandalone({database,question,settings,metadata={},fetchImpl=globalThis.fetch}) {
  guard(database);
  const {validateQuestion}=require('../src/rag/generationService');
  const {ensureNoSecrets}=require('../src/rag/generationSafety');
  question=validateQuestion(question);
  const {report,observer}=collector({...metadata,database,question});
  report.scope='STANDALONE_LLM_TEST';report.mode='LIVE_OLLAMA_ONLY';report.validation={status:'NOT_APPLICABLE',reason:'NO_SOURCE_GROUNDING'};
  const body={model:settings.model,stream:false,options:{temperature:0,seed:42,num_predict:1536},messages:[
    {role:'system',content:'Trả lời câu hỏi bằng tiếng Việt. Nếu không biết, hãy nói rõ. Không có tài liệu Knowledge Base được cung cấp trong thực nghiệm này.'},
    {role:'user',content:question}]};
  ensureNoSecrets(body);observer('standalone_prompt',{body,warning:'RESEARCH_ONLY_UNGROUNDED; not a product response'});
  const start=performance.now(),controller=new AbortController(),timer=setTimeout(()=>controller.abort(),settings.timeoutMs);
  try {
    const response=await fetchImpl(settings.endpoint,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:controller.signal});
    if(!response.ok)throw Object.assign(Error(),{safeCode:'OLLAMA_HTTP_ERROR'});
    const data=await response.json();observer('transport_output',{httpStatus:response.status,text:data.message?.content??null});
    if(data.done!==true || (data.done_reason&&data.done_reason!=='stop'))throw Object.assign(Error(),{safeCode:'OLLAMA_INCOMPLETE'});
    if(typeof data.message?.content!=='string'||!data.message.content.trim())throw Object.assign(Error(),{safeCode:'OLLAMA_EMPTY'});
    ensureNoSecrets(data.message.content);
    report.status='CAPTURED';report.result={response:{answered:null,answer:data.message.content,sources:[]},trace:{providerCalled:true,reason:'UNVERIFIED_STANDALONE'}};
  }catch(error){report.status='REQUEST_FAILED';report.safeCode=controller.signal.aborted?'OLLAMA_TIMEOUT':['OLLAMA_HTTP_ERROR','OLLAMA_INCOMPLETE','OLLAMA_EMPTY','SENSITIVE_DATA'].includes(error.safeCode||error.code)?(error.safeCode||error.code):'OLLAMA_UNAVAILABLE';}
  finally{clearTimeout(timer);report.wallMs=performance.now()-start;report.timing={generationMs:report.wallMs,wallMs:report.wallMs,retrievalMs:null,queryEmbeddingMs:null};report.finishedAt=new Date().toISOString();}
  return report;
}
async function main(request) {
  const database = request?.database || process.argv[2]; guard(database);
  const options = parseOptions(request?.args || process.argv.slice(3));
  const baseline = options.baselineId ? readBaseline(options.baselineId) : null;
  if(baseline && baseline.report.database!==database) throw Error('BASELINE_DATABASE_MISMATCH');
  checkpoint = 'local_ai_configuration';
  const env = require('dotenv').parse(fs.readFileSync(path.join(ROOT, 'backend/.env')));
  // Do not load MAIN configuration into process.env or any connection/pool.
  require.cache[require.resolve('../src/config/env')] = { exports: {} };
  const ai = ['RAG_PROVIDER','OLLAMA_BASE_URL','OLLAMA_MODEL','OLLAMA_TIMEOUT_MS'];
  for (const key of ai) { if (env[key] !== undefined) process.env[key] = env[key]; else delete process.env[key]; }
  if (process.env.RAG_PROVIDER !== 'ollama' || process.env.OLLAMA_MODEL !== 'qwen2.5:1.5b') throw Error('AI_CONFIG_MISMATCH');
  configureExperiment(database, options);
  const config = require('../src/rag/config'), generation = require('../src/rag/generationConfig');
  const { readOllamaConfig, createOllamaClient } = require('../src/rag/ollamaClient');
  const settings = readOllamaConfig();
  if(baseline && (baseline.report.e5?.model!==config.MODEL || baseline.report.e5?.revision!==config.REVISION || baseline.report.e5?.dtype!==config.DTYPE || baseline.report.ollama?.model!==settings.model || baseline.report.configuration?.chunkSize!==config.CHUNK_SIZE || baseline.report.configuration?.overlap!==config.CHUNK_OVERLAP || baseline.report.configuration?.contextBudget!==generation.MAX_CONTEXT_CHARACTERS)) throw Error('BASELINE_MODEL_OR_CHUNK_CONFIG_CHANGED');
  checkpoint = 'existing_e5_cache';
  for (const file of ['config.json','tokenizer.json','tokenizer_config.json','onnx/model_quantized.onnx']) {
    if (!fs.statSync(path.join(config.CACHE_DIR, config.MODEL, config.REVISION, file)).size) throw Error('E5_CACHE_MISSING');
  }
  checkpoint = 'available_memory';
  if (require('node:os').freemem() < 1.5 * 2**30) throw Error('LOW_RAM');
  checkpoint = 'test_credentials_and_fixture_consent';
  const user = (request ? request.user : await prompt('MySQL TEST user: ')).trim(); guard(database, '127.0.0.1', user);
  let password = request ? request.password : await prompt('MySQL TEST password (hidden): ', true);
  const question = request ? request.question : baseline ? baseline.report.question : await prompt('Question (approved TEST data only): ');
  if(baseline) console.log(JSON.stringify({experiment:'TEST_ONLY',baselineRunId:options.baselineId,question,topK:generation.TOP_K,threshold:generation.THRESHOLD,context:options.context||'retrieved'}));
  if (request ? request.fixtureConsent!==true : await prompt('Type TRACE APPROVED TEST FIXTURES to continue: ') !== 'TRACE APPROVED TEST FIXTURES') throw Error('CANCELLED');
  const secrets = [password, ...Object.entries(env).filter(([k])=>/PASSWORD|SECRET|TOKEN|KEY/.test(k)).map(([,v])=>v),
    ...Object.entries(process.env).filter(([k])=>/PASSWORD|SECRET|TOKEN|KEY/.test(k)).map(([,v])=>v)];
  checkpoint = 'test_connection';
  const c = await require('mysql2/promise').createConnection({ host:'127.0.0.1', port:3306, user, password,
    database, dateStrings:true, connectTimeout:5000, multipleStatements:false });
  password = '';
  try {
    checkpoint = 'test_identity';
    const [[identity]] = await c.query('SELECT DATABASE() AS db,CURRENT_USER() AS account,VERSION() AS version');
    if (identity.db !== database || ![user+'@localhost',user+'@127.0.0.1'].includes(identity.account)) throw Error('IDENTITY_MISMATCH');
    // Keep separate reads like the production pool: a concurrent KB edit must
    // remain visible to verifySources(). Do not freeze a repeatable-read snapshot.
    await c.query('SET SESSION TRANSACTION READ ONLY');
    const { PUBLISHED_SQL } = require('../src/rag/pipeline');
    const pool = readOnlyPool(c, PUBLISHED_SQL);
    const rows = await pool.execute(PUBLISHED_SQL, ['PUBLISHED']);
    if(baseline && hash(rows[0])!==baseline.report.corpusBefore) throw Error('BASELINE_CORPUS_CHANGED');
    const metadata = { gitSha:execFileSync('git',['rev-parse','HEAD'],{cwd:ROOT,encoding:'utf8'}).trim(),
      sourceFingerprint:hash(['tools/rag-evidence.cjs','tools/rag-evidence-batch.cjs','src/rag/generationService.js','src/rag/retrieval.js','src/rag/generationContext.js','src/rag/generationOutput.js','src/rag/ollamaClient.js','src/rag/ollamaPrompt.js','src/rag/config.js','src/rag/generationConfig.js'].map(file=>[file,crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT,'backend',file))).digest('hex')])),
      workingTree:execFileSync('git',['status','--porcelain'],{cwd:ROOT,encoding:'utf8'}).trim().split('\n').filter(Boolean),
      mysqlVersion:identity.version, corpusBefore:hash(rows[0]), e5:{model:config.MODEL,revision:config.REVISION,dtype:config.DTYPE,device:'cpu'},
      ollama:{model:settings.model,endpoint:settings.endpoint}, configuration:{topK:generation.TOP_K,threshold:generation.THRESHOLD,
        chunkSize:config.CHUNK_SIZE,overlap:config.CHUNK_OVERLAP,contextBudget:generation.MAX_CONTEXT_CHARACTERS},
      mode:'LIVE_E5_OLLAMA', fixtureConsent:true, snapshotScope:'READ_ONLY_AUTOCOMMIT; source verification can detect concurrent KB edits' };
    if(baseline) metadata.experiment={baselineRunId:options.baselineId,baselineSha256:baseline.sha256,contextMode:options.context||'retrieved',topK:generation.TOP_K,threshold:generation.THRESHOLD,scope:'ISOLATED_TEST_PROCESS',semanticReview:'STUDENT_PENDING'};
    if(request) metadata.batch={jobId:request.jobId,questionId:request.questionId,group:request.group};
    checkpoint = 'live_collection';
    const report = options.context==='llm-only' ? await collectStandalone({database,question,settings,metadata}) : await collect({ database, question, pool, metadata, exportVector:options.exportVector, provider: observer => ({
      name:'ollama', model:settings.model, generate:createOllamaClient({settings,fetchImpl:async(url,options)=>{
        observer('transport_request',{endpoint:url,body:JSON.parse(options.body)});
        const response = await fetch(url,options);
        return {ok:response.ok,status:response.status,json:async()=>{const data=await response.json();
          observer('transport_output',{httpStatus:response.status,text:data.message?.content ?? null});return data;}};
      }}).generate,
    }) });
    report.corpusSnapshotUnchanged = metadata.corpusBefore === hash((await pool.execute(PUBLISHED_SQL,['PUBLISHED']))[0]);
    report.comparisonEligible = report.corpusSnapshotUnchanged && (options.context==='llm-only' || (report.indexFingerprint===metadata.corpusBefore && report.corpusFingerprint===metadata.corpusBefore));
    if(!report.comparisonEligible) { report.status='REQUEST_FAILED'; report.safeCode='CORPUS_CHANGED_DURING_EXPERIMENT'; }
    checkpoint = 'ignored_evidence_export';
    const file = save(report, secrets);
    console.log(JSON.stringify({status:report.status,report:file,scope:report.scope,mainAccessed:false}));
    if (report.status !== 'CAPTURED') process.exitCode=1;
    return {file,status:report.status};
  } finally { await c.rollback(); await c.end(); secrets.fill(''); }
}
module.exports = { guard, collector, summarize, sanitize, save, collect, readOnlyPool, parseOptions, configureExperiment, readBaseline, collectStandalone, prompt };
if (require.main === module) {
 const fail=(error)=>{const allowed=new Set(['LOW_RAM','TEST_ONLY','BASELINE_DATABASE_MISMATCH','BASELINE_CORPUS_CHANGED','BASELINE_MODEL_OR_CHUNK_CONFIG_CHANGED','IDENTITY_MISMATCH','CANCELLED','E5_CACHE_MISSING','AI_CONFIG_MISMATCH','INVALID_BASELINE','BATCH_USAGE','INVALID_BATCH','INVALID_20_QUESTION_PLAN']);const result={status:'BLOCKED',checkpoint,code:allowed.has(error?.message)?error.message:'TEST_EVIDENCE_PREFLIGHT_OR_IO_FAILED'};if(process.send)process.send(result);else console.error(JSON.stringify(result));process.exitCode=1;};
 if(process.argv[2]==='--batch-worker') {
  if(!process.send)fail();else process.once('message',request=>main(request).then(result=>process.send(result)).catch(fail).finally(()=>process.disconnect()));
 } else if(process.argv[2]==='--security-acceptance'&&process.argv.length===3) require('./rag-evidence-lab.cjs').runSecurityAcceptance().catch(fail);
 else if(process.argv[2]==='--security-resume'&&process.argv.length===4) require('./rag-evidence-lab.cjs').runSecurityAcceptance(process.argv[3]).catch(fail);
 else if(process.argv[2]==='--repair-test-it-a'&&process.argv.length===3) require('./rag-evidence-lab.cjs').runRepairTestItA().catch(fail);
 else if(process.argv[2]==='--reset-test-accounts'&&process.argv.length===4) require('./rag-evidence-lab.cjs').runSelectedTestReset(process.argv[3]).catch(fail);
 else if(process.argv[2]==='--diagnose-ticket-logins'&&process.argv.length===4) require('./rag-evidence-lab.cjs').runTicketLoginDiagnosis(process.argv[3]).catch(fail);
 else if(process.argv[2]==='--ticket-evidence'&&process.argv.length===3) require('./rag-evidence-lab.cjs').runTicketEvidence().catch(fail);
 else if(process.argv[2]==='--reset-test-admin'&&process.argv.length===3) require('./rag-evidence-lab.cjs').runResetTestAdmin().catch(fail);
 else if(process.argv[2]==='--diagnose-login') require('./rag-evidence-lab.cjs').runLoginDiagnostic(process.argv[3]).catch(fail);
 else if(process.argv[2]==='--validator-cases') require('./rag-evidence-lab.cjs').runValidators(process.argv[3]).catch(fail);
 else if(process.argv[3]==='--lifecycle') require('./rag-evidence-lab.cjs').runLifecycle(process.argv[2]).catch(fail);
 else if(process.argv[3]==='--batch') require('./rag-evidence-batch.cjs').runBatch(process.argv.slice(2)).catch(fail);
 else main().catch(fail);
}
