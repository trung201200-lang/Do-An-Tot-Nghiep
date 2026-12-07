const test = require('node:test');
const assert = require('node:assert/strict');
const { createLoginRateLimit } = require('../src/middleware/loginRateLimit');
function request(limiter, email = 'one@fixture.invalid', ip = '127.0.0.1', extra = {}) {
  const result = { allowed: false, headers: {} };
  limiter({ ip, body: { email }, ...extra }, {
    set(k,v) { result.headers[k]=v; return this; },
    status(v) { result.status=v; return this; }, json(v) { result.body=v; return this; },
  }, () => { result.allowed=true; });
  return result;
}
test('RL-01 ten attempts allowed; normalized pair eleventh denied with safe response', () => {
  const limit=createLoginRateLimit({now:()=>0});
  for(let i=0;i<10;i++) assert.equal(request(limit).allowed,true);
  const r=request(limit,' ONE@fixture.invalid ');
  assert.equal(r.status,429); assert.equal(r.headers['Retry-After'],'600');
  assert.equal(r.headers['Cache-Control'],'no-store');
  assert.equal(JSON.stringify(r).includes('one@fixture'),false);
});
test('RL-02 fixed window expires exactly; rejected calls do not extend lock', () => {
  let time=0;const limit=createLoginRateLimit({now:()=>time});
  for(let i=0;i<10;i++)request(limit);
  time=599999;assert.equal(request(limit).headers['Retry-After'],'1');
  time=600000;assert.equal(request(limit).allowed,true);
});
test('RL-03 separate users behind shared IP retain pair budget but share sixty total', () => {
  const limit=createLoginRateLimit({now:()=>0});
  for(let user=0;user<6;user++)for(let i=0;i<10;i++)assert.equal(request(limit,`${user}@fixture.invalid`).allowed,true);
  assert.equal(request(limit,'legitimate@fixture.invalid').status,429);
  assert.equal(request(limit,'legitimate@fixture.invalid','127.0.0.2').allowed,true);
});
test('RL-03 simultaneous arrivals reserve attempts before async login work', async () => {
  const limit=createLoginRateLimit();
  const r=await Promise.all(Array.from({length:25},()=>Promise.resolve().then(()=>request(limit))));
  assert.equal(r.filter(x=>x.allowed).length,10);assert.equal(r.filter(x=>x.status===429).length,15);
});
test('RL-03 spoofed forwarding header cannot change pair; invalid bodies count', () => {
  const limit=createLoginRateLimit();
  for(let i=0;i<10;i++)assert.equal(request(limit,undefined,undefined,{body:null,headers:{'x-forwarded-for':String(i)}}).allowed,true);
  assert.equal(request(limit,undefined,undefined,{body:null,headers:{'x-forwarded-for':'new'}}).status,429);
});
test('RL-03 capacity exhaustion fails closed and expires; no active counter eviction', () => {
  let time=0;const limit=createLoginRateLimit({now:()=>time,maxEntries:2});
  assert.equal(request(limit).allowed,true);
  assert.equal(request(limit,'other@fixture.invalid').status,429);
  time=600000;assert.equal(request(limit,'other@fixture.invalid').allowed,true);
});
test('RL-01 real route has limiter before login, leaves GET me unchanged', () => {
  const Module=require('node:module'),load=Module._load;
  Module._load=function(id,...args){
    if(id==='../controllers/authController')return {login:()=>{},me:()=>{},updateMe:()=>{}};
    if(id==='../middleware/authMiddleware')return ()=>{};
    return load.call(this,id,...args);
  };
  try {
    const router=require('../src/routes/authRoutes');
    const login=router.stack.find(l=>l.route?.path==='/login').route;
    assert.equal(login.stack.length,2);assert.equal(login.stack[0].handle.name,'loginRateLimit');
    assert.equal(router.stack.find(l=>l.route?.methods.get).route.stack.length,2);
  }finally{Module._load=load;}
});
test('RL-01 real HTTP login uses bcrypt/JWT, rejects bad login, then throttles before user lookup (SQL mocked)',async()=>{
  const express=require('express'),bcrypt=require('bcrypt'),jwt=require('jsonwebtoken'),crypto=require('node:crypto');
  const password=crypto.randomBytes(24).toString('hex'),secret=crypto.randomBytes(32).toString('hex');
  const fixture={id:1,email:'auth@fixture.invalid',name:'Fixture',role:'EMPLOYEE',status:'ACTIVE',password:await bcrypt.hash(password,12)};
  let reads=0;
  const fake=(p,exports)=>{const id=require.resolve(p);require.cache[id]={id,filename:id,loaded:true,exports};};
  fake('../src/models/userModel',{findByEmail:async()=>{reads++;return fixture;},findById:async()=>fixture});
  fake('../src/config/jwt',{getJwtSecret:()=>secret});
  delete require.cache[require.resolve('../src/routes/authRoutes')];
  const app=express();app.use(express.json());app.use('/api/auth',require('../src/routes/authRoutes'));
  const server=app.listen(0,'127.0.0.1');await new Promise((resolve,reject)=>{server.once('listening',resolve);server.once('error',reject);});
  const base='http://127.0.0.1:'+server.address().port;
  const login=async candidate=>fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:fixture.email,password:candidate})});
  try{
    const good=await login(password);assert.equal(good.status,200);const body=await good.json();
    assert.equal(body.user.role,'EMPLOYEE');assert.equal('password' in body.user,false);
    assert.equal(jwt.verify(body.token,secret,{algorithms:['HS256']}).sub,'1');
    assert.equal((await login('wrong-fixture-password')).status,401);
    fixture.status='INACTIVE';assert.equal((await login(password)).status,401);fixture.status='ACTIVE';
    for(let i=0;i<7;i++)assert.equal((await login('wrong-fixture-password')).status,401);
    const count=reads;const limited=await login(password);assert.equal(limited.status,429);assert.equal(reads,count);
    assert.ok(Number(limited.headers.get('retry-after'))>0);
  }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
