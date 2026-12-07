'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const transfer = require('../js/roster-transfer');
const cloud = require('../functions/roster-cloud');

function between(file,start,end) {
  const source = fs.readFileSync('js/'+file+'.js','utf8');
  const from = source.indexOf(start);
  const to = source.indexOf(end,from+start.length);
  assert(from>=0 && to>from,'cannot exercise '+start);
  return source.slice(from,to);
}

const active = {memberId:'e2e-active',name:'E2E참가',grade:'D',gender:'여',ageGroup:'40대',level:2,skillStep:0,isClubOfficial:false};
const retired = {...active,memberId:'e2e-retired',name:'E2E탈퇴',bandName:'E2E별명',membershipStatus:'withdrawn',isClubOfficial:true};
const invited = {...retired,memberId:'e2e-invited',name:'E2E이미초대'};
const club = {id:'e2e-ID',name:'E2E클럽',members:[retired,active,invited]};
const rosters = {clubs:[club,{id:'e2e-empty',name:'E2E이전클럽',members:[retired]}]};
const original = JSON.stringify(rosters);
for (const file of ['daily','team']) {
  const context = {rosters,isTeamSampleMode:()=>false,_rsvpRefreshRostersFromStorage(){}};
  const list = vm.runInNewContext(between(file,'function _rsvpClubs(','function _rsvpSelectedSource(')+'_rsvpClubs()',context);
  assert.deepEqual(Array.from(list,c=>[c.id,Array.from(c.members,m=>m.name)]),[[club.id,[active.name]]],file+' 참가자 명부');
  assert.equal(JSON.stringify(rosters),original,file+' 참가자 선택에 원본 명부를 변형하지 않음');
}
const pending = {id:72,memberId:invited.memberId,name:invited.name,status:'planned',club:club.name};
const inCourt = {id:85,name:'E2E진행',status:'playing',club:club.name};
const daily = {
  rosters,_dailyPlayers:[pending,inCourt],_dailySessionClubName:club.name,
  _rsvpNameKey:n=>String(n).trim(),_rsvpMemberId:p=>p.memberId,
  _dailyGender:g=>g,_dailyGenderLabel:g=>g,gradeToLevel:()=>3
};
const source = between('daily','function _dailyOfficialArrivalRoster(','function _dailyArrivalCandidatesHash(');
const dailyBefore = JSON.stringify(daily._dailyPlayers);
const candidates = vm.runInNewContext(source+'_dailyOfficialArrivalCandidates()',daily);
assert.deepEqual(Array.from(candidates,p=>[p.name,p.kind]),[[invited.name,'existing'],[active.name,'roster']]);
assert.equal(vm.runInNewContext('_dailyOfficialArrivalRosterProfile("e2e-retired")',daily),null,'stale roster-only arrival cannot resolve a departed member');
assert.equal(JSON.stringify(daily._dailyPlayers),dailyBefore,'planned/playing players are not rewritten by roster filtering');

const activeGamePlayer = {id:12,name:invited.name,grade:'S',level:7};
const team = {
  rosters,_importSelections:new Map([[retired.name,club.id],[active.name,club.id]]),_directPlayers:[activeGamePlayer],
  _rsvpMemberId:p=>p.name,closeImportModal(){},switchNav(){},renderDirectPlayerList(){},rsvpSyncRosterChange(){}
};
const previousPlayer=structuredClone(activeGamePlayer);
vm.runInNewContext(between('team','function importSelected(','function editMember(')+'importSelected()',team);
assert.deepEqual(team._directPlayers.map(p=>p.name),[invited.name,active.name],'even a stale selection cannot add a withdrawn member');
assert.deepEqual(team._directPlayers[0],previousPlayer,'registered team player retains their prior profile');

const skillSource = between('club-skill-review','const reviewProfile=', 'function checkRoster(');
const inactiveNamesake = {...retired,name:active.name};
const skill = vm.runInNewContext(skillSource+'eligible(club)',{club:{...club,members:[inactiveNamesake,active,retired]},C:{player:p=>p}});
assert.deepEqual(Array.from(skill.members,m=>m.memberId),[active.memberId],'withdrawn namesakes do not block a real member from balance evaluation');
assert.equal(skill.issues.length,0);

let copiedId=0;
const copied = transfer.append({clubs:[]},transfer.clean(transfer.packet(club)),new Set(['0:0']),()=>'e2e-copy-'+(++copiedId)).clubs[0];
assert.equal(copied.members[0].membershipStatus,'withdrawn');
assert.equal(copied.members[0].bandName,retired.bandName);
assert.equal(copied.members[0].isClubOfficial,false,'file import does not grant an inactive member an official role');
const old = {...club,members:[active]};
const doc = {owner:'E2E-owner',club:old,revision:1,updatedAt:10,history:[],receipts:[]};
const saved = cloud.change(doc,doc.owner,{action:'save',operationId:'e2e-band-save-1',club,revision:1},20);
assert.deepEqual(saved.club.members,club.members,'cloud round trip keeps aliases, statuses, and legacy records');
assert.deepEqual(cloud.change(saved,doc.owner,{action:'restore',operationId:'e2e-band-undo-1',target:1,revision:2},30).club,old);
assert.throws(()=>cloud.change(doc,'E2E-other',{action:'save',operationId:'e2e-band-save-2',club,revision:1},30),{code:'permission-denied'});
console.log('PASS active-only daily/team roster entrances, existing game preservation, balance namesakes, transfer and cloud history');
