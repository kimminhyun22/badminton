'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const api = require('../functions/daily-lineup-history');
const time = 1830000000000;
const players = ['a','b','c','d','e'].map(id=>({id, name:id === 'b' ? 'B<script>' : id.toUpperCase()}));
const lookup = id=>players.find(p=>p.id===id);
const match = {id:'m',seq:3,court:2,team1:['b','c'],team2:['d','e']};
const row = api.append([],time,'active',match,0,lookup('a'),lookup('b'),false,lookup)[0];
const payload = {event:{lineupChanges:[row]}};
const root = {session:payload};
api.commitSession(root,payload);
assert.deepStrictEqual(root.lineupHistory,{version:1,rows:[row]});
assert.equal(root.session.event.lineupChanges,undefined);
root.session = {event:{courts:2}}; // v812 admin replaces the entire /session subtree.
const recovered = api.transactionSession(root);
assert.deepStrictEqual(recovered.event.lineupChanges,[row]);
assert(!root.session.event.lineupChanges);
api.commitSession(root,{event:{}}); // Undo / rollover clears even an obsolete incoming payload.
root.session.event.lineupChanges = [row];
assert.deepStrictEqual(api.transactionSession(root).event.lineupChanges,[]);

const browser = {};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../functions/daily-lineup-history.js'),'utf8'),browser);
const local = browser.DailyLineupHistory.local;
for(let i=0;i<85;i++)local.record(time+i,'active',match,0,lookup('a'),lookup('b'),false,lookup);
assert.equal(local.get().length,80);
assert.equal(local.get()[0].at,time+5);
const saved = JSON.parse(JSON.stringify(local.get()));
local.restore([]);
assert.equal(local.get().length,0);
assert(local.sync(saved));
assert(!local.sync(saved));
assert.deepStrictEqual(JSON.parse(JSON.stringify(local.get())),saved);
const escape = s=>String(s).replace(/</g,'&lt;').replace(/>/g,'&gt;');
const rendered = api.html([row],escape,true);
assert(rendered.includes('data-lineup-history open') && rendered.includes('선수 교체 기록 1건'));
assert(rendered.includes('2코트') && rendered.includes('변경 전 A·C') && rendered.includes('변경 후 B&lt;script&gt;·C'));
assert(!rendered.includes('<script>'));
assert.equal(api.html([],escape,false),'');
// Changing IDs, rearranging the same sides, retiring an old row at court entry and adding new rows are ordinary rotation.
const fixture=(id,first,second)=>({id,team1:first,team2:second});
const hold=fixture('hold',['a','b'],['c','e']);
const old=fixture('old',['a','c'],['b','d']);
const other=fixture('other',['c','d'],['a','e']);
const swapped=fixture('new-id',['d','b'],['c','a']);
const redraw=fixture('redrawn',['a','d'],['b','c']);
assert.equal(api.recordRebuild(undefined,time,[hold,old,other],[hold],[hold,swapped,redraw],'arrival',lookup,[other]),undefined);
const redraws=api.recordRebuild([],time,[hold,old],[hold],[hold,redraw],'arrival',lookup);
assert.equal(redraws.length,1);
assert.deepStrictEqual([redraws[0].kind,redraws[0].queueIndex,redraws[0].before,redraws[0].after,redraws[0].outId],
  ['redraw',2,['A','C','B<script>','D'],['A','D','B<script>','C'],undefined]);
assert.match(api.html(redraws,escape),/참가자 추가로 대진 재편성/);
assert(!api.html(redraws,escape).includes('<script>'));
const release=api.recordRebuild([],time,[old,hold],[hold],[hold],'arrival',lookup);
assert.equal(release[0].after,undefined);
assert.match(api.html(release,escape),/참가자 추가로 기존 대진 해제/);
// The administrator saves and renders through dailyEnsureQueue immediately after an offline redraw.
const dailySrc=fs.readFileSync(path.join(__dirname,'../js/daily.js'),'utf8');
const stage=(id,extra={})=>({id,team1:[id+'a',id+'b'],team2:[id+'c',id+'d'],...extra});
const edited=stage('edited',{manualComposed:true}), corrected=stage('corrected'), notified=stage('notified',{notifiedAt:time-1});
corrected.profileKeptLineup=JSON.stringify([corrected.team1,corrected.team2]);
let quota=1;
const admin=vm.createContext({DailyLineupHistory:browser.DailyLineupHistory,_dailyCheckinId:null,
  _dailyQueue:[stage('first'),stage('removed'),edited,corrected,notified],
  _dailyQueueCapacity:()=>({target:quota}),_dailyQueueItemValid:()=>true,_dailyRecalcQueueItem:()=>{},
  _dailyQueueRestPassActive:()=>false,_dailyFinishMode:false,_dailyApplyReservationsToExistingQueue:()=>false,
  _dailyQueueIds:item=>[...item.team1,...item.team2],_dailyRefreshNextFromQueue:()=>{},_dailyEmergencyEditQueueId:null,
  _dailyPlayer:id=>({id,name:id})});
for(const name of ['_dailyOperatorKeptQueue','dailyRebuildQueue','dailyEnsureQueue']){
  const start=dailySrc.indexOf('function '+name+'(');
  vm.runInContext(dailySrc.slice(start,dailySrc.indexOf('\n}',start)+2),admin);
}
local.restore([]);
admin.dailyRebuildQueue({redrawReason:'arrival',preserveCount:1,preserveNotified:true,at:time});
admin.dailyEnsureQueue();
assert.deepStrictEqual(Array.from(admin._dailyQueue,q=>q.id),['first','edited','corrected','notified']);
assert.deepStrictEqual(Array.from(local.get(),r=>[r.kind,r.queueIndex,r.queueId]),[['redraw',2,'removed']]);
quota=0;
admin.dailyEnsureQueue();
assert.deepStrictEqual(Array.from(admin._dailyQueue,q=>q.id),['edited']);
console.log('PASS bounded substitution ledger, old admin republish, clean rollback, offline restore and escaped operator view');
