// Content-addressed local release bundle, independent of Git tracking status.
// Does not install packages, start servers, read .env, or copy database/cache files.
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const db=require('./ticket-stage1-database.cjs');
const ROOT=path.resolve(__dirname,'../..');
const RELEASES=path.join(ROOT,'backend/.cache/ticket-releases');
const FILES=['backend/server.js','backend/package.json','backend/package-lock.json',
  'frontend/package.json','frontend/package-lock.json','frontend/index.html',
  'backend/tools/ticket-stage1-database.cjs','backend/tools/ticket-deployment.cjs',
  'backend/tools/migrate-ticket-main.cjs','backend/tools/ticket-release.cjs','backend/tools/ticket-schema-contract.json'];
const DIRS=['backend/src','frontend/src','frontend/public','frontend/dist','database/migrations'];
function allowed(name) {
  return !/(^|\/)(\.env[^/]*|node_modules|\.cache|\.git)(\/|$)/i.test(name)
    && !/\.(log|sql\.gz|zip|bak)$/i.test(name)
    && (FILES.includes(name)||DIRS.some(d=>name.startsWith(d+'/')))
    && (!name.endsWith('.sql')||/^database\/migrations\/00[567]_[a-z_]+\.sql$/.test(name));
}
function collect() {
  const out=[...FILES];
  function walk(dir) {
    if(!fs.existsSync(path.join(ROOT,dir)))return;
    for(const ent of fs.readdirSync(path.join(ROOT,dir),{withFileTypes:true})) {
      db.ensure(!ent.isSymbolicLink(),'RELEASE_SYMLINK_FORBIDDEN');
      const name=dir+'/'+ent.name;if(ent.isDirectory())walk(name);else if(allowed(name))out.push(name);
    }
  }
  DIRS.forEach(walk);
  db.ensure(out.includes('frontend/dist/index.html'),'FRONTEND_BUILD_REQUIRED');
  return [...new Set(out)].sort();
}
function verifyRelease(directory,againstWorkspace=false) {
  const dir=fs.realpathSync(directory),relative=path.relative(fs.realpathSync(RELEASES),dir);
  db.ensure(relative && !relative.startsWith('..')&&!path.isAbsolute(relative),'RELEASE_PATH_GUARD');
  const m=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json'),'utf8'));
  const {id,...body}=m;db.ensure(id===db.digest(JSON.stringify(body)) && m.format===1,'RELEASE_MANIFEST_INVALID');
  db.ensure(m.files.length>0 && new Set(m.files.map(f=>f.path)).size===m.files.length,'RELEASE_MANIFEST_INVALID');
  for(const f of m.files) {
    db.ensure(!f.path.includes('..')&&!path.isAbsolute(f.path)&&allowed(f.path),'RELEASE_FILE_FORBIDDEN');
    const file=path.join(dir,'source',f.path);
    const resolved=fs.realpathSync(file),inside=path.relative(path.join(dir,'source'),resolved);
    db.ensure(inside&&!inside.startsWith('..')&&!path.isAbsolute(inside),'RELEASE_PATH_GUARD');
    db.ensure(!fs.lstatSync(file).isSymbolicLink()&&db.digest(fs.readFileSync(file))===f.sha256,'RELEASE_CHECKSUM_FAILED');
    if(againstWorkspace)db.ensure(db.digest(fs.readFileSync(path.join(ROOT,f.path)))===f.sha256,'WORKSPACE_RELEASE_MISMATCH');
  }
  if(againstWorkspace)db.ensure(JSON.stringify(m.files.map(f=>f.path))===JSON.stringify(collect()),'RELEASE_FILESET_MISMATCH');
  return {id:m.id,files:m.files.length,backend:m.backend,frontend:m.frontend,node:m.node,schema:m.schema};
}
function createRelease() {
  const names=collect(), files=names.map(name=>({path:name,bytes:fs.statSync(path.join(ROOT,name)).size,sha256:db.digest(fs.readFileSync(path.join(ROOT,name)))}));
  const git=args=>cp.execFileSync('git',args,{cwd:ROOT,encoding:'utf8'}).trim();
  const body={format:1,createdAt:new Date().toISOString(),gitHead:git(['rev-parse','HEAD']),gitBranch:git(['branch','--show-current']),
    dirty:git(['status','--porcelain']).length>0,node:process.version,
    backend:JSON.parse(fs.readFileSync(path.join(ROOT,'backend/package.json'))).version,
    frontend:JSON.parse(fs.readFileSync(path.join(ROOT,'frontend/package.json'))).version,
    schema:'005+006+007',files};
  const id=db.digest(JSON.stringify(body)),directory=path.join(RELEASES,id);
  fs.mkdirSync(directory,{recursive:true});
  for(const f of files){const to=path.join(directory,'source',f.path);fs.mkdirSync(path.dirname(to),{recursive:true});fs.copyFileSync(path.join(ROOT,f.path),to,fs.constants.COPYFILE_EXCL);}
  fs.writeFileSync(path.join(directory,'manifest.json'),JSON.stringify({id,...body},null,2)+'\n',{flag:'wx'});
  return {directory,...verifyRelease(directory,true)};
}
module.exports={createRelease,verifyRelease,collect};
if(require.main===module) {
  try{db.ensure(process.argv.length===3&&process.argv[2]==='--prepare','USAGE_PREPARE_RELEASE');console.log(JSON.stringify(createRelease()));}
  catch(e){console.error(JSON.stringify({code:/^[A-Z][A-Z0-9_]+$/.test(e.code||'')?e.code:'RELEASE_FAILED'}));process.exitCode=1;}
}
