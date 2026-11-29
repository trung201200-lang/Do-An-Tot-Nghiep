import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { allowedApi, observeSession, guardContext } from './stage4d-session.mjs';
const origin = 'http://127.0.0.1:5000';

test('allows audited login/me and RAG, blocks business writes and unknown GETs', () => {
  for (const [method, path] of [['POST','/api/auth/login'],['GET','/api/auth/me'],['GET','/api/tickets/149'],['GET','/api/notifications'],['POST','/api/rag/ask'],['OPTIONS','/api/auth/login']]) assert.ok(allowedApi(method, origin + path, origin));
  for (const [method, path] of [['POST','/api/tickets'],['PATCH','/api/tickets/149/status'],['POST','/api/tickets/149/confirm'],['PATCH','/api/notifications/1/read'],['PUT','/api/knowledge/8'],['POST','/api/users'],['GET','/api/unknown'],['GET','/api/tickets/149/accept']]) assert.equal(allowedApi(method, origin + path, origin), false);
  assert.equal(allowedApi('POST', 'http://127.0.0.1:5001/api/auth/login', origin), false);
});

test('observes real response events independently of app-shell; never reads login body', async () => {
  const context = new EventEmitter(), state = observeSession(context, origin);
  const login = { method: () => 'POST', url: () => origin + '/api/auth/login' };
  context.emit('request', login);
  context.emit('response', { request: () => login, status: () => 200, json: () => { throw new Error('MUST_NOT_READ_LOGIN_BODY'); } });
  assert.equal(state.phase, 'WAITING_AUTH_ME');
  const me = { method: () => 'GET', url: () => origin + '/api/auth/me?irrelevant=omitted' };
  context.emit('request', me);
  context.emit('response', { request: () => me, status: () => 200, json: async () => ({ user: { role: 'EMPLOYEE', email: 'not-recorded@example.invalid' }, extra: 'not-recorded' }) });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(state.phase, 'SESSION_VERIFIED'); assert.equal(state.role, 'EMPLOYEE');
  assert.deepEqual(state.requests, [{ method:'POST',path:'/api/auth/login',status:200,role:null },{ method:'GET',path:'/api/auth/me',status:200,role:'EMPLOYEE' }]);
});

test('distinguishes rejected login and transport failures without raw errors', () => {
  const context = new EventEmitter(), state = observeSession(context, origin);
  const request = { method: () => 'POST', url: () => origin + '/api/auth/login' };
  context.emit('request', request); context.emit('response', { request: () => request, status: () => 401 });
  assert.equal(state.phase, 'LOGIN_REJECTED');
  context.emit('requestfailed', request); assert.equal(state.phase, 'AUTH_TRANSPORT_FAILED');
});

test('context routing continues login and aborts writes before reaching network', async () => {
  let routeHandler, continued=0, aborted=0; const blocked=[];
  await guardContext({route:async (_,handler)=>{routeHandler=handler}}, {webOrigin:'http://127.0.0.1:5173',apiOrigin:origin,blocked:r=>blocked.push(r)});
  for(const [method,path] of [['POST','/api/auth/login'],['PATCH','/api/notifications/1/read']]) await routeHandler({request:()=>({method:()=>method,url:()=>origin+path}),continue:()=>continued++,abort:()=>aborted++});
  assert.equal(continued,1); assert.equal(aborted,1); assert.equal(blocked.length,1);
});
