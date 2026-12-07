const test=require('node:test'),assert=require('node:assert/strict');
const {normalizeOutput}=require('../src/rag/generationOutput');
const text='Nếu máy in đã bật, kiểm tra giấy trong khay.\n2. Không tháo vỏ máy in.\n3. Chờ 30 giây trước khi thử lại.';
const quote='Nếu máy in đã bật, kiểm tra giấy trong khay.';
const context=[{articleId:9,code:'KB-000009',title:'Fixture',score:1,text}];
const run=(answer,evidence=[quote],sources=context)=>normalizeOutput(JSON.stringify({answered:true,answer,evidence}),sources);
test('RG-03 full source sentences and list formatting pass, answer remains unchanged',()=>{
  const answer='1. Nếu máy in đã bật, kiểm tra giấy trong khay.\n- Không tháo vỏ máy in.';
  assert.equal(run(answer).response.answer,answer);assert.equal(run(answer).response.sources[0].code,'KB-000009');
});
// Hạn chế đã biết: answerUnits nối mọi dòng rồi mới tách câu, nên tiêu đề mục không có dấu chấm
// dính vào câu đầu tiên của mục (thường là bước 1). Câu bước 1 chép nguyên văn vẫn bị từ chối.
// Đánh dấu todo (không làm fail suite) cho đến khi có quyết định sửa answerUnits.
test('KNOWN-LIMITATION tiêu đề dính bước 1: câu bước 1 sau tiêu đề mục chép nguyên văn phải được chấp nhận',
  {todo:'Hạn chế đã biết: answerUnits ghép tiêu đề không có dấu chấm vào bước 1; chưa sửa theo quyết định của sinh viên.'},()=>{
  const source='Các bước kiểm tra/xử lý cơ bản\n1. Kiểm tra Wi-Fi đã bật và chế độ máy bay đã tắt. Di chuyển đến vị trí có tín hiệu tốt hơn.';
  const step1='Kiểm tra Wi-Fi đã bật và chế độ máy bay đã tắt.';
  assert.equal(run(step1,[source.split('\n')[1]],[{...context[0],text:source}]).response.answer,step1);
});
for(const [name,answer] of [
  ['RG-01 unsupported diagnosis','Hãy thay bo mạch vì chắc chắn bo mạch đã hỏng.'],
  ['RG-02 missing condition','kiểm tra giấy trong khay.'],
  ['RG-02 removed negation','Tháo vỏ máy in.'],
  ['RG-02 changed number','Chờ 3 giây trước khi thử lại.'],
  ['RG-02 extra unsupported sentence',quote+' Khởi động lại router ngay.'],
  ['RG-02 paraphrase conservatively refused','Hãy kiểm tra khay giấy nếu máy đang bật.'],
])test(name,()=>assert.throws(()=>run(answer),e=>e.validationReason==='ANSWER_NOT_EXTRACTIVE'));
test('RG-02 cannot borrow a sentence from an article without matching evidence',()=>{
  const other='Hãy liên hệ bộ phận hỗ trợ để kiểm tra kết nối mạng.';
  assert.throws(()=>run(other,[quote],[...context,{articleId:8,code:'KB-000008',text:other}]),e=>e.validationReason==='ANSWER_NOT_EXTRACTIVE');
});
test('RG-02 condition with colon or semicolon cannot be silently discarded',()=>{
  for(const source of ['Nếu máy đã tắt: kiểm tra dây nguồn.', 'Nếu máy đã tắt; kiểm tra dây nguồn.']) {
    assert.throws(()=>run('kiểm tra dây nguồn.',[source],[{...context[0],text:source}]),e=>e.validationReason==='ANSWER_NOT_EXTRACTIVE');
  }
});
test('RG-03 invalid evidence and missing evidence still rejected',()=>{
  assert.throws(()=>run(quote,['Một câu trích dẫn không nằm trong nguồn.']),e=>e.validationReason==='EVIDENCE_NOT_IN_CONTEXT');
  assert.throws(()=>run(quote,[]),e=>e.validationReason==='MISSING_EVIDENCE');
});
test('RR-02 model refusal preserves public fallback contract',()=>{
  const r=normalizeOutput(JSON.stringify({answered:false,answer:'Thiếu thông tin.',evidence:[]}),[]);
  assert.equal(r.response.answered,false);assert.deepEqual(r.response.sources,[]);assert.equal(r.reason,'INSUFFICIENT_CONTEXT');
});
test('Security lab locks exact database and approved TEST account without connections',()=>{
  const {securityTarget}=require('../tools/rag-evidence-lab.cjs');
  const db='it_support_rag_ticket_test_1796197860337_cda6b9',user='helpdesk_lp_1b783013455f';
  assert.doesNotThrow(()=>securityTarget(db,user));
  for(const name of ['it_support_rag','it_support_rag_ticket_test_1234567890000_abcdef'])assert.throws(()=>securityTarget(name,user));
  for(const name of ['root','helpdesk_runtime','unexpected_user'])assert.throws(()=>securityTarget(db,name));
});
test('Security lab preserves all old rows including two solution versions; only allowed additions',()=>{
  const {securityPreserved}=require('../tools/rag-evidence-lab.cjs');
  const tables=['users','tickets','ticket_history','knowledge_articles','ticket_solutions','ticket_feedback','ticket_assignments','ticket_notifications'];
  const before=Object.fromEntries(tables.map(t=>[t,[{id:5,value:'original'}]]));
  before.ticket_solutions.push({id:6,value:'version2'});
  const after=structuredClone(before),ids={ticket:10,article:11};
  after.tickets.push({id:10});after.knowledge_articles.push({id:11});after.ticket_history.push({id:10,ticket_id:10});
  assert.equal(securityPreserved(before,after,ids),true);
  const changed=structuredClone(after);changed.ticket_solutions[1].value='lost';assert.throws(()=>securityPreserved(before,changed,ids));
  const extra=structuredClone(after);extra.tickets.push({id:12});assert.throws(()=>securityPreserved(before,extra,ids));
  const missing=structuredClone(after);missing.ticket_feedback=[];assert.throws(()=>securityPreserved(before,missing,ids));
});
test('Browser security config never imports legacy MAIN setup and rejects MAIN origin',async()=>{
  const {pathToFileURL}=require('node:url'),path=require('node:path');
  const file=pathToFileURL(path.resolve(__dirname,'../../frontend/e2e/security-final.spec.mjs'));
  const {validateRequest}=await import(file.href);
  const data={origin:'http://127.0.0.1:49199',ids:{ticket:10,article:11},accounts:['EMPLOYEE','IT','ADMIN'].map(role=>({role,email:'test@evidence.invalid'}))};
  assert.doesNotThrow(()=>validateRequest(data));
  for(const origin of ['http://127.0.0.1:5000','http://127.0.0.1:5173','https://example.com'])assert.throws(()=>validateRequest({...data,origin}));
  const fs=require('node:fs');
  for(const name of ['security-final.spec.mjs','../playwright.security.config.mjs']) {
    const text=fs.readFileSync(path.resolve(__dirname,'../../frontend/e2e',name),'utf8');
    assert.equal(/from ['"].*(?:support|global-setup|global-teardown)\.mjs/.test(text),false);
  }
});

test('Git ignore launcher: checks exactly two paths with one pathname per quiet invocation',()=>{
  const {securityIgnoreGuard}=require('../tools/rag-evidence-lab.cjs'),calls=[];
  securityIgnoreGuard((command,args,options)=>{
    calls.push(args);assert.equal(command,'git');
    assert.deepEqual(args.slice(0,3),['check-ignore','--quiet','--']);
    assert.equal(args.length,4);assert.equal(options.stdio,'pipe');
    assert.equal(options.cwd,require('node:path').resolve(__dirname,'../..'));
  });
  assert.deepEqual(calls.map(args=>args[3]),['backend/.cache/security-final.reservation.json','frontend/.cache/security-build/index.html']);
});
for(const position of [1,2])test(`Git ignore launcher: unignored path ${position} fails closed`,()=>{
  const {securityIgnoreGuard}=require('../tools/rag-evidence-lab.cjs');let calls=0;
  assert.throws(()=>securityIgnoreGuard(()=>{if(++calls===position)throw {status:1,stderr:'PRIVATE_SENTINEL'};}),error=>{
    assert.equal(error.safeCode,'CACHE_NOT_IGNORED');assert.equal(error.message,'CACHE_NOT_IGNORED');
    assert.equal(JSON.stringify(error).includes('PRIVATE_SENTINEL'),false);return true;
  });assert.equal(calls,position);
});
for(const [name,failure] of [['git exit 128',{status:128}],['missing executable',{code:'ENOENT'}],['terminated subprocess',{status:null,signal:'SIGTERM'}]])
test('Git ignore launcher: '+name+' has safe command-failure code',()=>{
  const {securityIgnoreGuard}=require('../tools/rag-evidence-lab.cjs');
  assert.throws(()=>securityIgnoreGuard(()=>{throw {...failure,stderr:'PRIVATE_SENTINEL'};}),error=>{
    assert.equal(error.safeCode,'GIT_IGNORE_CHECK_FAILED');assert.equal(error.message,'GIT_IGNORE_CHECK_FAILED');
    assert.equal(JSON.stringify(error).includes('PRIVATE_SENTINEL'),false);return true;
  });
});
test('Git ignore launcher: real read-only Git validates both current ignored paths',()=>{
  assert.doesNotThrow(()=>require('../tools/rag-evidence-lab.cjs').securityIgnoreGuard());
});
test('Git ignore launcher: mocked preflight reports checkpoint without reading env or starting services',async()=>{
  const cp=require('node:child_process'),fs=require('node:fs');
  const lab=require('../tools/rag-evidence-lab.cjs'),id=require.resolve('../tools/rag-evidence.cjs');
  const previous=require.cache[id],exec=cp.execFileSync,read=fs.readFileSync,log=console.log,exit=process.exitCode;
  const reports=[],lines=[];
  require.cache[id]={id,filename:id,loaded:true,exports:{save:report=>{reports.push(structuredClone(report));return 'MOCK_REPORT_NOT_WRITTEN';}}};
  cp.execFileSync=()=>{throw {status:128,stderr:'PRIVATE_SENTINEL'};};
  fs.readFileSync=()=>{throw Error('FILE_READ_FORBIDDEN');};console.log=value=>lines.push(value);
  try {
    await lab.runSecurityAcceptance();
    assert.equal(reports.length,1);const report=reports[0];
    assert.equal(report.status,'BLOCKED');assert.equal(report.failedPhase,'git_ignore_guard');
    assert.equal(report.safeCode,'GIT_IGNORE_CHECK_FAILED');assert.equal(report.envUnchanged,null);
    assert.deepEqual(report.ids,{ticket:null,article:null});assert.deepEqual(report.http,[]);
    assert.equal(report.mainAccessed,false);assert.equal(process.exitCode,1);
    assert.equal(JSON.stringify([reports,lines]).includes('PRIVATE_SENTINEL'),false);
  }finally{
    cp.execFileSync=exec;fs.readFileSync=read;console.log=log;process.exitCode=exit;
    if(previous)require.cache[id]=previous;else delete require.cache[id];
  }
});

function securityResumeFixture(options={}) {
 const crypto=require('node:crypto'),digest=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
 const names=['users','tickets','ticket_history','knowledge_articles','ticket_solutions','ticket_feedback','ticket_assignments','ticket_notifications'];
 const ticket={id:6,code:'TKT-000006',title:'SECURITY-FINAL-fixture',description:'Synthetic harmless content',created_by:1,status:'NEW',priority:'LOW',assigned_to:null,solution:null};
 let rows=Object.fromEntries(names.map(name=>[name,name==='tickets'?[{id:5,code:'TKT-000005'},ticket]:[{id:1,value:'preserved'}]]));
 const original=structuredClone(rows),parent={after:Object.fromEntries(names.map(n=>[n,{count:rows[n].length,checksum:digest(rows[n])}])),http:[{method:'POST',path:'/api/tickets',status:201,response:{ticket}}]};
 let backup;const calls=[],state={inserts:0,commits:0,rollbacks:0};
 const connection={
  async query(sql){calls.push(sql);if(sql.startsWith('SELECT DATABASE'))return [[{db:options.wrongDatabase?'it_support_rag':'it_support_rag_ticket_test_1796197860337_cda6b9',account:'helpdesk_lp_1b783013455f@127.0.0.1'}]];
   const match=/^SELECT \* FROM `(\w+)` ORDER BY id$/.exec(sql);assert.ok(match);return [structuredClone(rows[match[1]])];},
  async execute(sql,args){calls.push(sql);
   if(sql==='SELECT id FROM tickets WHERE id = ? FOR UPDATE'){assert.deepEqual(args,[6]);return [[{id:6}]];}
   if(sql.startsWith('SELECT id FROM knowledge_articles')){assert.deepEqual(args,['KB-SEC-f6e094e9',ticket.title]);return [options.duplicate?[{id:99}]:[]];}
   assert.equal(sql,'INSERT INTO knowledge_articles (code,title,content,status,created_by) VALUES (?,?,?,?,?)');
   assert.deepEqual(args,['KB-SEC-f6e094e9',ticket.title,ticket.description,'DRAFT',5]);assert.ok(backup);state.inserts++;
   if(options.insertError)throw Error('SYNTHETIC_INSERT_FAILURE');
   rows.knowledge_articles.push({id:12,code:args[0],title:args[1],content:args[2],status:args[3],created_by:args[4]});
   if(options.drift)rows.ticket_solutions[0].value='unexpected';
   return [{affectedRows:options.affected??1,insertId:12}];
  },
  async beginTransaction(){backup=structuredClone(rows);},
  async commit(){state.commits++;if(options.ambiguous)throw Error('SYNTHETIC_COMMIT_FAILURE');},
  async rollback(){state.rollbacks++;rows=structuredClone(backup);},
 };
 return {connection,parent,original,state,calls,get rows(){return rows;}};
}
async function createResumeFixture(mock,options={}) {
 const state={transaction:'NOT_STARTED'};let result,error;
 try{result=await require('../tools/rag-evidence-lab.cjs').createSecurityResumeKB({connection:mock.connection,parent:mock.parent,user:'helpdesk_lp_1b783013455f',state,confirm:async()=>true,...options});}catch(e){error=e;}
 return {state,result,error};
}
// Local artifact checks are not live acceptance or portable CI fixtures. Never
// fabricate the ignored historical reports on a clean checkout.
const resumeArtifactsAvailable=require('node:fs').existsSync(require('node:path').join(__dirname,'../.cache/rag-evidence/f6e094e9-9a7e-4569-ae70-0132e5902223.json'));
const resumeArtifactOptions={skip:resumeArtifactsAvailable?false:'Local historical evidence is absent; not a live PASS'};
test('Security resume: real evidence and reservation checks are read-only and match pinned checksums',resumeArtifactOptions,()=>{
 const {readSecurityResume}=require('../tools/rag-evidence-lab.cjs');
 const r=readSecurityResume('f6e094e9-9a7e-4569-ae70-0132e5902223');
 assert.equal(r.parent.ids.ticket,6);assert.equal(r.reused.length,4);
 assert.ok(r.reused.every(t=>t.status==='PASS_PREVIOUS_RUN_NOT_REEXECUTED'));
});
test('Security resume: wrong report, changed report, reservation, trace or product source fail closed',resumeArtifactOptions,()=>{
 const {readSecurityResume}=require('../tools/rag-evidence-lab.cjs'),fs=require('node:fs');
 const id='f6e094e9-9a7e-4569-ae70-0132e5902223';
 assert.throws(()=>readSecurityResume('00000000-0000-4000-8000-000000000000'));
 for(const suffix of [id+'.json','security-final.reservation.json','f99f44f8-f7b3-4915-97b3-139fadb67919.json','generationOutput.js']) {
  assert.throws(()=>readSecurityResume(id,file=>String(file).endsWith(suffix)?Buffer.from('SYNTHETIC_TAMPER'):fs.readFileSync(file)));
 }
});
test('Security resume: unchanged snapshot and exact Ticket 6 required',()=>{
 const {verifySecurityResumeRows}=require('../tools/rag-evidence-lab.cjs');const m=securityResumeFixture();
 assert.equal(verifySecurityResumeRows(m.rows,m.parent).id,6);
 const changed=structuredClone(m.rows);changed.ticket_solutions[0].value='lost';assert.throws(()=>verifySecurityResumeRows(changed,m.parent));
 const extra=structuredClone(m.rows);extra.tickets.push({id:7});assert.throws(()=>verifySecurityResumeRows(extra,m.parent));
});
test('Security resume: commits exactly one SQL KB, no Ticket insertion or old-row change',async()=>{
 const m=securityResumeFixture(),r=await createResumeFixture(m);assert.equal(r.error,undefined);assert.equal(r.result,12);assert.equal(r.state.transaction,'COMMITTED');
 assert.equal(m.state.inserts,1);assert.equal(m.state.commits,1);assert.deepEqual(m.rows.tickets,m.original.tickets);
 assert.equal(m.calls.filter(sql=>/^INSERT/.test(sql)).length,1);assert.ok(m.calls.filter(sql=>/^INSERT/.test(sql)).every(sql=>sql.startsWith('INSERT INTO knowledge_articles ')));
 for(const t of Object.keys(m.original))assert.deepEqual(m.rows[t].filter(r=>t!=='knowledge_articles'||r.id!==12),m.original[t]);
});
test('Security resume: cancellation, wrong database and existing KB create nothing',async()=>{
 const cancel=securityResumeFixture();assert.equal((await createResumeFixture(cancel,{confirm:async()=>false})).error.safeCode,'CANCELLED_BEFORE_FIXTURE');assert.equal(cancel.state.inserts,0);
 for(const opts of [{wrongDatabase:true},{duplicate:true}]){const m=securityResumeFixture(opts),r=await createResumeFixture(m);assert.ok(r.error);assert.equal(m.state.inserts,0);assert.equal(m.state.commits,0);}
});
test('Security resume: snapshot changed during confirmation blocks before INSERT',async()=>{
 const m=securityResumeFixture(),r=await createResumeFixture(m,{confirm:async()=>{m.rows.ticket_history[0].value='changed';return true;}});
 assert.equal(r.error.safeCode,'RESUME_SNAPSHOT_MISMATCH');assert.equal(m.state.inserts,0);assert.equal(r.state.transaction,'ROLLED_BACK');
});
test('Security resume: INSERT error, affected count mismatch or unrelated drift rolls back',async()=>{
 for(const opts of [{insertError:true},{affected:0},{drift:true}]){const m=securityResumeFixture(opts),r=await createResumeFixture(m);assert.ok(r.error);assert.equal(r.state.transaction,'ROLLED_BACK');assert.equal(m.state.commits,0);assert.deepEqual(m.rows,m.original);}
});
test('Security resume: ambiguous commit is recorded without retry or deletion',async()=>{
 const m=securityResumeFixture({ambiguous:true}),r=await createResumeFixture(m);assert.ok(r.error);assert.equal(r.state.transaction,'COMMIT_UNCONFIRMED');assert.equal(m.state.inserts,1);assert.equal(m.state.rollbacks,0);
 assert.equal(m.calls.some(sql=>/^(DELETE|DROP|ALTER|TRUNCATE)/.test(sql)),false);
});
test('Security resume: second creation attempt is blocked by changed snapshot',async()=>{
 const m=securityResumeFixture();assert.equal((await createResumeFixture(m)).error,undefined);
 assert.equal((await createResumeFixture(m)).error.safeCode,'RESUME_SNAPSHOT_MISMATCH');assert.equal(m.state.inserts,1);
});
