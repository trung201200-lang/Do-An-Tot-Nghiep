// Extension of rag-evidence.cjs, not a database provisioner. Credentials travel only
// over local IPC to one worker at a time, never in argv, reports or temporary files.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {fork}=require('node:child_process');
const ROOT=path.resolve(__dirname,'../..'),DIR=path.join(ROOT,'backend/.cache/rag-evidence');
const DEFAULT_THRESHOLD=0.8504602347669256;
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
function makeJobs(kind,baseline,plan) {
 if(!['phase2','questions20','compare'].includes(kind))throw Error('INVALID_BATCH');
 const counts={DIRECT:8,PARAPHRASE:5,OUT_OF_KB:4,AMBIGUOUS:3};
 if(plan.questions?.length!==20 || new Set(plan.questions.map(q=>q.id)).size!==20 || Object.entries(counts).some(([g,n])=>plan.questions.filter(q=>q.group===g).length!==n) || plan.questions.some(q=>typeof q.question!=='string'||!q.question.trim()))throw Error('INVALID_20_QUESTION_PLAN');
 const selected=kind==='questions20'?plan.questions:[{id:'BASE_PRINTER',group:'DIRECT',question:baseline.question,expectedSources:['KB-000009']},plan.questions.find(q=>q.id==='D01'),plan.questions.find(q=>q.id==='O01')];
 if(selected.some(q=>!q))throw Error('MISSING_COMPARISON_QUESTION');
 const variants=kind==='questions20'?[{topK:3,threshold:DEFAULT_THRESHOLD,context:'retrieved'}]:[
  ...(kind==='phase2'?[1,3,5].flatMap(topK=>[0.70,0.85,0.95].map(threshold=>({topK,threshold,context:'retrieved'}))):[]),
  ...['retrieved','none','llm-only'].map(context=>({topK:3,threshold:DEFAULT_THRESHOLD,context}))];
 return selected.flatMap(q=>variants.map(v=>({...v,question:q.question,questionId:q.id,group:q.group,expectedSources:q.expectedSources||[],expectedAnswered:q.expectedAnswered??null,
  jobId:`${q.id}-k${v.topK}-t${v.threshold}-${v.context}`})));
}
function reusable(r,job,baseline) {
 const scope=job.context==='llm-only'?'STANDALONE_LLM_TEST':'DIRECT_SERVICE_TEST';
 return r.status==='CAPTURED' && r.scope===scope && r.mode===(job.context==='llm-only'?'LIVE_OLLAMA_ONLY':'LIVE_E5_OLLAMA') &&
  r.database===baseline.database && r.question===job.question && r.corpusBefore===baseline.corpusBefore && r.corpusSnapshotUnchanged===true &&
  r.comparisonEligible!==false && (job.context==='llm-only'||(r.indexFingerprint===baseline.corpusBefore&&r.corpusFingerprint===baseline.corpusBefore)) &&
  r.configuration?.topK===job.topK && r.configuration?.threshold===job.threshold &&
  r.configuration?.chunkSize===baseline.configuration.chunkSize && r.configuration?.overlap===baseline.configuration.overlap && r.configuration?.contextBudget===baseline.configuration.contextBudget &&
  r.ollama?.model===baseline.ollama.model && r.e5?.model===baseline.e5.model && r.e5?.revision===baseline.e5.revision && r.e5?.dtype===baseline.e5.dtype &&
  (r.experiment?.contextMode||'retrieved')===job.context;
}
function csvCell(v) {let s=v==null?'':typeof v==='object'?JSON.stringify(v):String(v);if(/^[\s]*[=+@-]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';}
function row(job,r,file,reused) {
 return {jobId:job.jobId,questionId:job.questionId,group:job.group,question:job.question,topK:job.topK,threshold:job.threshold,contextMode:job.context,
  execution:r?.status||'BLOCKED',reused,report:file||null,runId:r?.runId||null,expectedSources:job.expectedSources,
  retrieved:r?.articleDecisions||[],answer:r?.result?.response?.answer??null,sources:r?.result?.response?.sources??[],
  answered:r?.result?.response?.answered??null,providerCalled:r?.result?.trace?.providerCalled??null,
  fallbackReason:r?.result?.trace?.reason??null,validation:r?.validation??null,evidence:r?.validation?.evidence??[],
  timing:r?.timing??null,redactions:r?.redactions??null,corpusUnchanged:r?.corpusSnapshotUnchanged??null,
  evidenceSha256:file?digest(fs.readFileSync(path.join(ROOT,file))):null,
  safeCode:r?.safeCode??null,studentVerdict:'NOT_REVIEWED',claimSupport:null,studentNotes:null,reviewer:null};
}
async function sequential(jobs,{lookup,execute,record,canRun}) {
 const rows=[];
 for(const job of jobs){
  const found=lookup(job);
  if(found){const result=await record(job,found,true);rows.push(result);if(result.execution!=='CAPTURED')break;continue;}
  if(!canRun()){const result=await record(job,{status:'BLOCKED',safeCode:'LOW_RAM'},false);rows.push(result);break;}
  const outcome=await execute(job);const result=await record(job,outcome,false);rows.push(result);
  if(outcome.status!=='CAPTURED'||result.execution!=='CAPTURED')break; // stop on an unexpected runtime failure, never force green.
 }
 return rows;
}
function worker(request,{forkImpl=fork,timeoutMs=420000}={}) {
 return new Promise(resolve=>{
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^DB_|JWT_|SEED_|PASSWORD|SECRET|TOKEN|API_KEY/i.test(k)));
  let child;try{child=forkImpl(path.join(__dirname,'rag-evidence.cjs'),['--batch-worker'],{cwd:ROOT,env,windowsHide:true,stdio:['ignore','ignore','ignore','ipc']});}catch{resolve({status:'BLOCKED',safeCode:'WORKER_START_FAILED'});return;}
  let result=null,settled=false;
  const finish=value=>{if(settled)return;settled=true;clearTimeout(timer);resolve(value);};
  const timer=setTimeout(()=>{child.kill();},timeoutMs); // only this worker, never an external service.
  child.on('message',m=>{if(m&&typeof m.status==='string')result=m;});
  child.on('error',()=>{child.kill();finish({status:'BLOCKED',safeCode:'WORKER_START_FAILED'});});
  child.on('exit',code=>finish(code===0&&result?result:{status:'BLOCKED',safeCode:result?.code||'WORKER_FAILED',file:result?.file}));
  child.send(request,error=>{if(error){child.kill();}});
 });
}
async function runBatch(args) {
 const x=require('./rag-evidence.cjs');
 if(args.length!==5||args[1]!=='--batch'||args[3]!=='--baseline-report')throw Error('BATCH_USAGE');
 const [database,,kind,,baselineId]=args;x.guard(database);
 const baseline=x.readBaseline(baselineId);if(baseline.report.database!==database)throw Error('BASELINE_DATABASE_MISMATCH');
 const planBytes=fs.readFileSync(path.join(ROOT,'docs/rag-evidence-20-plan.json')),plan=JSON.parse(planBytes),jobs=makeJobs(kind,baseline.report,plan);
 const candidates=[];
 for(const name of fs.readdirSync(DIR).filter(n=>/^[a-f0-9-]{36}\.json$/.test(n)).sort()) {
  try {const bytes=fs.readFileSync(path.join(DIR,name)),r=JSON.parse(bytes);if(r.runId+'.json'===name)candidates.push({r,file:'backend/.cache/rag-evidence/'+name});}catch{}
 }
 // Most recent eligible artifact, without selecting on answer quality or PASS labels.
 candidates.sort((a,b)=>String(b.r.finishedAt||'').localeCompare(String(a.r.finishedAt||'')));
 const lookup=job=>{const hit=candidates.find(c=>reusable(c.r,job,baseline.report));return hit?{status:'CAPTURED',file:hit.file}:null;};
 const missing=jobs.filter(j=>!lookup(j));
 console.log(JSON.stringify({batch:kind,jobs:jobs.length,reusable:jobs.length-missing.length,toExecute:missing.length,corpus:baseline.report.corpusBefore,questionIds:[...new Set(jobs.map(j=>j.questionId))],modes:[...new Set(jobs.map(j=>j.context))]}));
 let user='',password='';
 if(missing.length){
  if(require('node:os').freemem()<1.5*2**30)throw Error('LOW_RAM');
  user=(await x.prompt('MySQL TEST user (one entry for this batch): ')).trim();x.guard(database,'127.0.0.1',user);
  password=await x.prompt('MySQL TEST password (hidden, memory only): ',true);
  if(await x.prompt('Type RUN READ ONLY TEST BATCH to approve the displayed plan: ')!=='RUN READ ONLY TEST BATCH')throw Error('CANCELLED');
 }
 const batch={runId:crypto.randomUUID(),scope:'TEST_BATCH_INDEX',kind,startedAt:new Date().toISOString(),status:'RUNNING',baselineId,baselineSha256:baseline.sha256,planSha256:digest(planBytes),corpus:baseline.report.corpusBefore,jobs,results:[],mainAccessed:false,manualReview:'NOT_REVIEWED'};
 // Initial immutable plan survives interruption. Each completed result has its own original report.
 const initial=x.save(batch,[password]),journal=path.join(ROOT,initial.replace(/\.json$/,'.progress.jsonl'));
 fs.writeFileSync(journal,'',{flag:'wx',mode:0o600});
 try {
  batch.results=await sequential(jobs,{lookup,canRun:()=>require('node:os').freemem()>=1.5*2**30,
   execute:job=>worker({database,user,password,question:job.question,questionId:job.questionId,group:job.group,jobId:job.jobId,fixtureConsent:true,args:[
    '--baseline-report',baselineId,'--top-k',String(job.topK),...(job.threshold===DEFAULT_THRESHOLD?[]:['--threshold',job.threshold.toFixed(2)]),'--context',job.context,
    ...(job.context==='llm-only'?[]:['--full-vector','KB-000009:0'])]}),
   record:async(job,outcome,reused)=>{
    let r=outcome,file=null;
    if(outcome.file && /^backend\/\.cache\/rag-evidence\/[a-f0-9-]{36}\.json$/.test(outcome.file)) {file=outcome.file;r=JSON.parse(fs.readFileSync(path.join(ROOT,file)));}
    if(r.status==='CAPTURED'&&!reusable(r,job,baseline.report)){r={status:'BLOCKED',safeCode:'RESULT_IDENTITY_OR_CORPUS_MISMATCH'};}
    const result=x.sanitize(row(job,r,file,reused),[password]);fs.appendFileSync(journal,JSON.stringify(result)+'\n');
    console.log(JSON.stringify({job:job.jobId,status:result.execution,reused,report:file}));return result;
   }});
  const done=new Set(batch.results.map(r=>r.jobId));
  for(const job of jobs.filter(j=>!done.has(j.jobId)))batch.results.push({...row(job,null,null,false),execution:'NOT_RUN'});
  batch.status=batch.results.every(r=>r.execution==='CAPTURED')?'COMPLETE_EXECUTION_NOT_GRADED':'PARTIAL';batch.finishedAt=new Date().toISOString();
  batch.runId=crypto.randomUUID();batch.initialPlan=initial;const final=x.save(batch,[password]);
  const columns=['jobId','question','topK','threshold','contextMode','execution','reused','report','evidenceSha256','answered','providerCalled','sources','fallbackReason','answer','evidence','validation','timing','studentVerdict','claimSupport','studentNotes','reviewer'];
  const csv='\ufeff'+columns.map(csvCell).join(',')+'\r\n'+batch.results.map(r=>columns.map(k=>csvCell(r[k])).join(',')).join('\r\n')+'\r\n';
  const csvPath=final.replace(/\.json$/,'.review.csv');fs.writeFileSync(path.join(ROOT,csvPath),csv,{flag:'wx',mode:0o600});
  console.log(JSON.stringify({status:batch.status,report:final,review:csvPath,mainAccessed:false}));if(batch.status==='PARTIAL')process.exitCode=1;
 }finally{password='';user='';}
}
module.exports={makeJobs,reusable,csvCell,row,sequential,worker,runBatch};
