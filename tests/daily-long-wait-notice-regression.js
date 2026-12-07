'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {notice} = require('../functions/daily-wait-priority');

const minute = 60000, start = 100 * minute, now = start + 25 * minute;
const person = (id, extra={})=>({id, name:'가명'+id, status:'wait', games:1, waitFrom:start, ...extra});
const players = [
  person('A',{deferUntil:now+minute}), // The live scheduler includes waiting players with a retired deferUntil value.
  person('B',{waitFrom:start+1}), person('C'), person('D'), person('E'),
  person('F',{status:'playing'}), person('G',{status:'rest'}), person('H',{status:'planned'}),
  person('I',{status:'done'}), person('J',{currentMatchId:'live'}), person('K',{registrationCancelled:true}),
  person('L'), person('M'), person('N')
];
const data = {
  players, active:[{team1:['C'],team2:['D']}], next:[{playerIds:['E']},{t1Ids:['L']}],
  reservations:[{team1:['M'],team2:['N']}], startedAt:start, now
};
assert.equal(notice({...data,now:now-1}),null);
const view=notice(data);
assert.equal(view.detail,'가명A · 완료 1게임 · 대기 25분');
assert.match(view.hint,/후보 2명/);
assert.match(notice({...data,now:now+1}).detail,/가명B · 완료 1게임 · 대기 25분/);
assert.equal(notice({...data,teamMode:true}),null);
assert.equal(notice({...data,startedAt:start+minute}),null);
assert.equal(notice({...data,next:[...data.next,{team2:['A']}]}),null);
assert.match(notice({...data,players:[...players,person('O'),person('P')]}).hint,/다음 자동 편성/);

const root=path.resolve(__dirname,'..');
const admin=fs.readFileSync(path.join(root,'js/daily.js'),'utf8');
const field=fs.readFileSync(path.join(root,'checkin.html'),'utf8');
const elements={strong:{},p:{},small:{}};
const box={hidden:true,querySelector:key=>elements[key]};
const state={
  document:{getElementById:id=>id==='dailyLongWaitNotice'?box:null}, DailyWaitPriority:{notice},
  _dailyPlayers:players, _dailyMatches:[], _dailyQueue:data.next, _dailyReservations:data.reservations,
  _dailyActiveMatches:()=>data.active, _dailyNow:()=>now, _dailyTeamMode:false,
  _dailyOperationStartedAt:start, _dailyOperationStarted:true, _dailyPaused:false, _dailyFinishMode:false,
};
vm.runInNewContext(admin.slice(admin.indexOf('function dailyRenderLongWaitNotice('),admin.indexOf('function dailyRenderQueue(')),state);
state.dailyRenderLongWaitNotice();
assert.equal(box.hidden,false);
assert.equal(elements.p.textContent,view.detail);
for(const [flag,inactive] of [['_dailyPaused',true],['_dailyFinishMode',true],['_dailyOperationStarted',false]]){
  state[flag]=inactive;state.dailyRenderLongWaitNotice();assert.equal(box.hidden,true);state[flag]=!inactive;
}
assert.match(admin,/function dailyRefreshTimers\(\)\{\s*dailyRenderLongWaitNotice\(\)/);
assert.match(admin,/function dailyRenderQueue\(\)\{\s*dailyRenderLongWaitNotice\(\)/);
assert.match(field,/const longWait=canOfficialOperate&&[\s\S]*?!ev.finishMode&&!flowPaused&&globalThis\.DailyWaitPriority\?\.notice\(/);
assert.match(field,/function refreshLiveTimers\(\)\{\s*renderEvent\(\)/);
assert.match(field,/id="officialLongWaitNotice"[^\x60]*?esc\(longWait.detail\)/);
console.log('PASS live long-wait notice uses actual queued / active / reserved IDs, clock, operating role, completed count and match-start boundary');
