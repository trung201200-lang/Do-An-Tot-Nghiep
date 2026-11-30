import test from 'node:test';
import assert from 'node:assert/strict';
import {matchesQuick,quickFilters,needsRework} from '../src/components/tickets/ticketOrder.js';
const it={id:2,role:'IT'},admin={id:3,role:'ADMIN'},employee={id:1,role:'EMPLOYEE'};
const t=(status,assigned_to,extra={})=>({status,assigned_to,...extra});
test('IT available excludes tickets assigned to another IT',()=>{
 assert.equal(matchesQuick(t('NEW',9),'available',it),false);
 assert.equal(matchesQuick(t('NEW',null),'available',it),true);
 assert.equal(matchesQuick(t('NEW',2),'available',it),true);
 assert.equal(matchesQuick(t('RECEIVED',2),'available',it),false);
});
test('Rework count is derived and IT scoped',()=>{
 const row=t('IN_PROGRESS',9,{needs_rework:true});
 assert.equal(matchesQuick(row,'rework',it),false);assert.equal(matchesQuick(row,'rework',admin),true);
 assert.equal(needsRework(t('RESOLVED',2,{needs_rework:true})),false);
});
test('Unassigned excludes CLOSED and does not change status',()=>{
 const row=t('NEW',null);const before=JSON.stringify(row);
 assert.equal(matchesQuick(row,'unassigned',admin),true);assert.equal(JSON.stringify(row),before);
 assert.equal(matchesQuick(t('CLOSED',null),'unassigned',admin),false);
});
test('Progress and mine include only own IT work',()=>{
 assert.equal(matchesQuick(t('IN_PROGRESS',9),'progress',it),false);
 assert.equal(matchesQuick(t('IN_PROGRESS',2),'progress',it),true);
 assert.equal(matchesQuick(t('CLOSED',2),'mine',it),true);
});
test('Employee quick filters do not expose assignment management',()=>{
 assert.deepEqual(quickFilters(employee).map(x=>x[0]),['all','progress','resolved','closed']);
 assert.ok(!quickFilters(admin).some(x=>x[0]==='mine'));
});
test('Resolved and closed remain distinct',()=>{
 assert.equal(matchesQuick(t('CLOSED',1),'resolved',employee),false);
 assert.equal(matchesQuick(t('RESOLVED',1),'closed',employee),false);
});
