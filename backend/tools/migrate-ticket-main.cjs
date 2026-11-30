// Explicit main entry point. No implicit DB selection, noninteractive execution,
// force option, fallback, DROP, restore or changes to existing test guards.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const readline = require('node:readline/promises');
const db = require('./ticket-stage1-database.cjs');
const deployment = require('./ticket-deployment.cjs');
function parse(args) {
  const result = { execute:false };
  for (let i=0;i<args.length;i++) {
    const arg=args[i];
    if (arg === '--execute') { db.ensure(!result.execute,'DUPLICATE_OPTION'); result.execute=true; }
    else if(arg==='--require-ready'){db.ensure(!result.requireReady,'DUPLICATE_OPTION');result.requireReady=true;}
    else if (['--database','--backup-dir','--release-dir'].includes(arg)) {
      db.ensure(!Object.hasOwn(result,arg) && args[i+1] && !args[i+1].startsWith('--'),'INVALID_OPTION'); result[arg]=args[++i];
    } else db.ensure(false,'UNKNOWN_OPTION');
  }
  db.ensure(result['--database'] === db.SOURCE,'EXPLICIT_MAIN_DATABASE_REQUIRED');
  db.ensure(!(result.execute&&result.requireReady),'INVALID_OPTION');return result;
}
async function main(args) {
  const options=parse(args);
  if (options.execute) {
    db.ensure(options['--backup-dir'] && options['--release-dir'],'DEPLOY_ARTIFACTS_REQUIRED');
    db.ensure(process.stdin.isTTY && process.stdout.isTTY,'INTERACTIVE_CONFIRMATION_REQUIRED');
  }
  const root=path.resolve(__dirname,'../.cache/ticket-deployment');fs.mkdirSync(root,{recursive:true});
  const report={database:db.SOURCE,execute:options.execute,startedAt:new Date().toISOString(),events:[]};
  let c;
  try {
    c=await db.connect(db.SOURCE);
    let confirmation;
    if (options.execute) {
      const plan=await deployment.run(c,{database:db.SOURCE,mode:'main'});
      const backup=db.verifiedBackup(options['--backup-dir']);
      db.ensure(backup.manifest.sourceDatabase===db.SOURCE,'FRESH_MAIN_BACKUP_REQUIRED');
      await db.verifySource(backup);
      const release=require('./ticket-release.cjs').verifyRelease(options['--release-dir'],true);
      db.ensure(plan.storage.pass,'INSUFFICIENT_STORAGE');
      console.log(JSON.stringify({database:db.SOURCE,steps:plan.steps,releaseId:release.id,backupVerified:true,storagePass:true}));
      const prompt=readline.createInterface({input:process.stdin,output:process.stdout});
      try { confirmation=await prompt.question('Only after approval, stop ALL database writers. Type DEPLOY it_support_rag 005-007 WRITES_STOPPED: '); }
      finally { prompt.close(); }
      db.ensure(confirmation==='DEPLOY it_support_rag 005-007 WRITES_STOPPED','DEPLOY_CONFIRMATION_REQUIRED');
    }
    report.result=await deployment.run(c,{database:db.SOURCE,mode:'main',execute:options.execute,confirmation,
      backupDirectory:options['--backup-dir'],releaseDirectory:options['--release-dir'],onStep:e=>report.events.push(e)});
    if(options.requireReady)db.ensure(report.result.complete,'SCHEMA_NOT_READY');
    report.ok=true;
  } catch(e) { report.ok=false;report.error=deployment.safeError(e);process.exitCode=1; }
  finally {
    if(c)await c.end();report.finishedAt=new Date().toISOString();
    fs.writeFileSync(path.join(root,Date.now()+'_'+crypto.randomBytes(4).toString('hex')+'.json'),JSON.stringify(report,null,2),{flag:'wx'});
    console.log(JSON.stringify(report));
  }
}
module.exports={parse,main};
if(require.main===module)main(process.argv.slice(2)).catch(e=>{console.error(JSON.stringify(deployment.safeError(e)));process.exitCode=1;});
