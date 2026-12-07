'use strict';

const assert = require('node:assert/strict');
const {applyOfficialRequest, issueOfficialGrant} = require('../functions/daily-official-engine');
const {applyCommandTransaction} = require('../functions/daily-official-command');
const {hasProfileKeptLineup} = require('../functions/daily-server-matchmaker');

const now = 1_860_000_000_000;
const sid = 'GUESTPROFILE';
const secret = 'local-fixture-for-daily-guest-profiles';
const quartet = ['guest','p2','p3','p4'];
function row(id, extra={}){
  return {id, name:id, status:'wait', level:3, grade:'C', gender:'F', games:2, ...extra};
}
function pairing(id){
  return {id, court:1, type:'여복', t1Ids:quartet.slice(0,2), t2Ids:quartet.slice(2),
    playerIds:[...quartet], t1:quartet.slice(0,2), t2:quartet.slice(2), startedAt:now-10000, endAt:now+800000};
}
function session(){
  return {serverSessionId:sid, commandProtocol:2, expiresAt:now+3600000, capabilities:{officialOpsServerV2:true},
    players:[row('guest',{isGuest:true,gender:'여',ageGroup:'40대',restPausedMs:350,mixedGames:1,waitFrom:now-20000}),
      ...['p2','p3','p4','p5','p6','p7','p8','p9','p10','p11','p12'].map(id=>row(id)),
      row('club',{isClubOfficial:true}),row('temp',{isTemporaryOfficial:true}),row('member')],
    event:{courts:2, operatingCourtIds:[1,2], active:[], next:[pairing('next')], expected:[], serverStandby:[],
      operationStarted:true, queuePolicy:{auto:true,official:2}},
    reservations:[{id:'r',playerIds:['guest','p2']}],completedLog:[{id:'old',type:'여복',playerIds:[...quartet]}]};
}
const defaultProfile={type:'official-player-profile',playerId:'guest',expectedGender:'F',expectedGrade:'C',gender:'M',grade:'S'};
function command(actor,patch){
  return {actorPlayerId:actor,createdAt:now,expiresAt:now+60000, ...patch,
    officialGrantToken:issueOfficialGrant({v:1,sid,cid:'client',...(actor?{pid:actor}:{}),iat:now-1,exp:now+60000},secret)};
}
function send(s,patch=defaultProfile,actor='club'){
  return applyOfficialRequest(s,command(actor,patch),{now,checkinId:sid,grantSecret:secret,adminClaim:!actor,requestId:'fixture-op'});
}

// Free courts and a full waiting pool must not be filled by a profile change.
const original=session();
const edited=send(original);
assert.equal(edited.status,'applied',edited.reason);
assert.deepEqual(edited.result.playerProfile,{playerId:'guest',grade:'S',gender:'M',level:7});
const p=edited.session.players[0];
assert.deepEqual(p,{...original.players[0],gender:'M',grade:'S',level:7});
assert.deepEqual(edited.session.players.slice(1),original.players.slice(1));
assert.deepEqual(edited.session.completedLog,original.completedLog);
assert.deepEqual(edited.session.reservations,original.reservations);
assert.deepEqual(edited.session.event.active,[]);
assert.deepEqual(edited.session.event.operatingCourtIds,[1,2]);
assert.equal(edited.session.event.next.length,1);
const corrected=edited.session.event.next[0];
assert.deepEqual(corrected.t1Ids,quartet.slice(0,2));
assert.deepEqual(corrected.t2Ids,quartet.slice(2));
assert.equal(corrected.type,'예외');
assert.equal(corrected.team1Level,9);
assert.equal(corrected.team2Level,5);
assert.equal(hasProfileKeptLineup(corrected),true);
assert.equal(hasProfileKeptLineup({...corrected,t1Ids:['p5','p2']}),false);
assert.equal(edited.result.queueSync.next[0].profileKeptLineup,corrected.profileKeptLineup);
assert.equal(send(edited.session).status,'rejected','stale second editor');

// The published quartet may enter even after the correction exceeds normal pairing thresholds.
const enter={type:'official-queue-enter-free',queueId:'next',court:1,expectedQueueIndex:1,
  expectedPlayerIds:quartet,expectedTeam1Ids:quartet.slice(0,2),expectedTeam2Ids:quartet.slice(2)};
const started=send(edited.session,enter);
assert.equal(started.status,'applied',started.reason);
assert.deepEqual(started.session.event.active[0].playerIds,quartet);
assert.equal(started.session.event.active[0].type,'예외');
const unavailable=structuredClone(edited.session);
unavailable.players[0].status='rest';
assert.equal(send(unavailable,enter).status,'rejected');
const wrongTeam=structuredClone(edited.session);
wrongTeam.event.next[0].teamMode=true;
assert.equal(send(wrongTeam,enter).status,'rejected','preserving a lineup cannot waive the team-side constraint');

// Current court/clock and actual women-only record from an earlier game stay intact.
const ongoing=session();
ongoing.event.active=[{...pairing('active'),autoHandoffQueue:pairing('original-queue')}];
ongoing.event.next=[];
Object.assign(ongoing.players[0],{currentMatchId:'active',status:'playing',locked:true,skillRating:4.16});
const changed=send(ongoing,defaultProfile,'temp');
assert.equal(changed.status,'applied',changed.reason);
assert.deepEqual(changed.session.players[0],{...ongoing.players[0],gender:'M',grade:'S',level:7});
const m=changed.session.event.active[0];
assert.equal(m.type,'예외');
assert.equal(m.team1Level,6.7);
for(const key of ['id','court','startedAt','endAt','playerIds','t1Ids','t2Ids'])assert.deepEqual(m[key],ongoing.event.active[0][key]);
assert.equal(m.autoHandoffQueue.type,'예외');
assert.ok(hasProfileKeptLineup(m.autoHandoffQueue));
assert.deepEqual(changed.session.completedLog,ongoing.completedLog);

for(const gender of ['F','M'])for(const [grade,base] of Object.entries({S:7,A:6,B:5,C:4,D:3,E:2})){
  const old=session();
  delete old.players[0].gender;
  delete old.players[0].grade;
  const r=send(old,{...defaultProfile,expectedGender:'',expectedGrade:'',gender,grade},'');
  assert.equal(r.status,'applied',r.reason);
  assert.equal(r.result.playerProfile.level,base-Number(gender==='F'));
}
for(const patch of [{playerId:''},{playerId:'member'},{expectedGender:null},{expectedGrade:undefined},{expectedGrade:'B'},{gender:'X'},{grade:'constructor'}]){
  assert.equal(send(original,{...defaultProfile,...patch}).status,'rejected');
}
assert.equal(send(original,defaultProfile,'member').status,'rejected');
const finished=session();
finished.event.next=[];finished.event.finishMode=true;
assert.equal(send(finished).status,'rejected');

// Transaction replay returns the original receipt without a second revision.
const request=command('temp',defaultProfile);
const txInput={storedCommand:{...defaultProfile,actorPlayerId:'temp'},engineCommand:request,operationId:'profile1',
  payloadHash:'fixture-hash',clientId:'client',grantPlayerId:'temp',grantClaimNonce:'',now,checkinId:sid,grantSecret:secret};
const first=applyCommandTransaction({session:session(),officialClaims:{client:{officialPlayerId:'temp',expiresAt:now+60000}}},txInput);
assert.equal(first.action,'commit');
assert.equal(first.terminal.status,'applied');
assert.equal(applyCommandTransaction(first.current,txInput).action,'duplicate');
assert.equal(first.current.session.serverRevision,1);

console.log('daily guest profile: 12 grade/sex mappings, field privileges, live court and queued quartet, stale edits and replay passed');
