'use strict';

// No Firebase or club data. Exercise the production transaction wrapper and matchmaker.
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {create,command} = require('../functions/daily-club-session');
const now = 1820000000000, end=now+8*3600000;
const gameId='C'+'a'.repeat(32), secret='synthetic-engine-fixture-only';
const first={id:'op_1111111111111111',name:'가명운영가'};
const second={id:'op_2222222222222222',name:'가명운영나'};

function roster(){
  const members=Array.from({length:24},(_,i)=>({
    name:'가명선수'+String(i+1).padStart(2,'0'),memberId:'m'+(i+1),
    grade:'B',level:5,gender:i%4===0?'여':'남',ageGroup:'40대',skillRating:4.625,
    isClubOfficial:i===0,phone:'private',skillReview:{details:'private'}
  }));
  members.push({...members[0],name:'가명탈퇴',memberId:'past',membershipStatus:'withdrawn'});
  return {id:'fixture',name:'가명클럽',members};
}
// Empty arrays, maps and nulls disappear on an RTDB round trip.
function persisted(data){
  assert.deepEqual(data,JSON.parse(JSON.stringify(data)),'응답과 저장값에는 undefined가 없어야 합니다.');
  return JSON.parse(JSON.stringify(data,(_,v)=>{
    if(v===null)return undefined;
    if(v && typeof v==='object' && !Object.keys(v).length)return undefined;
    return v;
  }));
}
function fixture(courts=2){
  let root=create(roster(),gameId,now,end,courts),count=0;
  function send(type,fields={},actor=first,expected='applied'){
    const time=now+5000*(++count);
    const input={type:'official-'+type,operationId:'operation_id_'+count,
      createdAt:time,expiresAt:time+1800000,actorPlayerId:actor.id,...fields};
    const before=JSON.stringify(root);
    const result=command(root,{actor,command:input,secret,now:time});
    assert.equal(JSON.stringify(root),before,'재시도 시 원본이 달라지면 안 됩니다.');
    assert.equal(result.receipt.status,expected,result.receipt.reason || type);
    assert.equal(result.receipt.ok,expected==='applied');
    assert.equal(result.receipt.requestId,input.operationId);
    assert.equal(result.receipt.resultRevision,result.root.session.serverRevision);
    assert.equal(result.root.session.expiresAt,end);
    assert(!JSON.stringify(result).includes(secret));
    assert(!JSON.stringify(result).includes('officialGrantToken'));
    assert(!result.root.officialClaims);
    assert(!result.root.session.players?.some(p=>p.isClubOfficial||p.isTemporaryOfficial||[first.id,second.id].includes(p.id)));
    root=persisted(result.root);
    return result.receipt;
  }
  const select=(n,status='wait')=>send('roster-setup',{
    candidateKeys:root.session.arrivalCandidates.slice(0,n).map(x=>x.candidateKey),status
  });
  return {send,select,state:()=>root.session,root:()=>root};
}

test('지정 클럽의 활동 회원과 실력만 포함하고 권한과 연락처는 전달하지 않는다',()=>{
  const club=roster();
  delete club.members[1].memberId;
  const s=create(club,gameId,now,end,2).session;
  assert.equal(s.arrivalCandidates.length,24);
  assert.equal(s.arrivalClub,club.name);
  assert.deepEqual(s.players,[]);
  assert(!s.arrivalCandidates.some(c=>c.memberId==='past'||c.isClubOfficial||c.phone||c.skillReview));
  assert.match(s.arrivalCandidates[1].memberId,/^m_[a-z0-9]+$/);
  assert.equal(s.arrivalCandidates[0].skillRating,4.625);
  assert.equal(s.arrivalCandidates[0].gender,'F');
  assert.equal(s.event.operationStarted,false);
  assert.deepEqual(s.event.operatingCourtIds,[1,2]);
  assert.throws(()=>create(club,gameId,now,end,13),{code:'invalid-argument'});
  assert.throws(()=>create(club,'DABCDEF2',now,end,1),{code:'invalid-argument'});
  club.members.push({...club.members[0],name:'가명중복'});
  assert.throws(()=>create(club,gameId,now,end,1),{code:'failed-precondition'});
});

test('비출전 임원 2명으로 2코트 게시, 파트너 및 4인 예약, 교체, 지각 등록과 코트 종료',()=>{
  const {state,send,select}=fixture();
  select(20);
  assert.equal(state().players.length,20);
  assert.equal(state().players[0].skillRating,4.625);
  assert.equal(state().event.active?.length||0,0);
  select(1,'planned');
  const receipt=send('operation-start',{},second);
  assert.equal(receipt.serverResult.operationStart.expiresAt,end);
  assert.equal(state().event.queuePolicy.auto,true);
  assert.equal(state().event.queuePolicy.official,2);
  assert.equal(state().event.active.length,2);
  assert.equal(state().event.next.length,2);
  const match=state().event.active[0];
  const ids=state().event.active[1].playerIds.slice(0,2);
  send('partner-reservation',{playerIds:ids});
  assert(state().reservations.some(r=>r.mode==='pair' && r.team1.join()===ids.join()));
  const four=state().players.filter(p=>p.status==='wait').slice(0,4).map(p=>p.id);
  send('queue-add',{queueId:'manual_one',team1Ids:four.slice(0,2),team2Ids:four.slice(2)},second);
  assert(state().event.next.some(row=>row.manualComposed&&row.playerIds.join()===four.join()));
  const sub=state().players.find(p=>p.status==='wait'&&!four.includes(p.id));
  const swap={matchId:match.id,court:match.court,expectedStartedAt:match.startedAt,
    expectedPlayerIds:match.playerIds,outPlayerId:match.playerIds[0],inPlayerId:sub.id,expectedInMatchId:''};
  send('active-replace',swap);
  assert(state().event.active.find(m=>m.id===match.id).playerIds.includes(sub.id));
  const before=state().serverRevision;
  send('active-replace',swap,second,'rejected');
  assert.equal(state().serverRevision,before);
  const planned=state().players.find(p=>p.status==='planned');
  send('player-arrival',{candidateKey:'player:'+planned.id,playerId:planned.id,
    expectedStatus:'planned',expectedLastStatusAt:planned.lastStatusAt,status:'wait'});
  assert.equal(state().players.find(p=>p.id===planned.id).status,'wait');
  const late=state().arrivalCandidates[0];
  send('player-add',{candidateKey:late.candidateKey,memberId:late.memberId,expectedName:late.name,
    playerId:'dpv2_late',actorPlayerName:'임의입력',level:1,skillRating:1},second);
  const added=state().players.find(p=>p.memberId===late.memberId);
  assert.equal(added.liveAddedBy,second.id);
  assert.equal(added.liveAddedByName,second.name);
  assert.equal(added.skillRating,late.skillRating);
  assert.equal(added.level,late.level);
  const active=state().event.active[0];
  const token='court_end_1';
  send('court-complete',{matchId:active.id,court:active.court,token,
    expectedStartedAt:active.startedAt,expectedPlayerIds:active.playerIds});
  assert.equal(state().event.completed,1);
  assert.equal(state().event.active.length,2);
  send('court-complete-undo',{token},second,'rejected');
  send('court-complete-undo',{token});
  assert.equal(state().event.completed,0);
});

test('권한 위임·다른 게임·운영자 사칭·유효기간·인원 부족을 차단한다',()=>{
  const {send,select,root,state}=fixture();
  select(3);
  assert.throws(()=>send('operation-start'),{code:'failed-precondition'});
  for(const type of ['temporary-grant','temporary-revoke','session-rollover','player-official']){
    assert.throws(()=>send(type),{code:'permission-denied'});
  }
  for(const fields of [{isClubOfficial:true},{isTemporaryOfficial:true},{adminClaim:true},{actorPlayerId:second.id}]){
    assert.throws(()=>send('player-create',{name:'가명손님',playerId:'guest',...fields}),{code:'permission-denied'});
  }
  assert.throws(()=>send('player-create',{name:'가명손님',playerId:first.id}),{code:'invalid-argument'});
  assert.throws(()=>send('queue-add',{team1Ids:'m1'}),{code:'invalid-argument'});
  assert.throws(()=>send('settings-update',{courts:1,gameId:'C'+'b'.repeat(32)}),{code:'failed-precondition'});
  assert.throws(()=>command(root(),{actor:first,secret,now:end,command:{}}),{code:'failed-precondition'});
  send('roster-setup',{candidateKeys:['roster:m4','roster:past'],status:'wait'},first,'rejected');
  assert.equal(state().players.length,3);
  send('player-create',{name:'가명손님',playerId:'guest',isGuest:true,memberId:'pending',
    claimNonce:'private',secret:'private',scope:'private',serverRejectedAt:now});
  assert.equal(state().players.at(-1).memberId,'');
  const row=root().requests[state().serverLastRequestId];
  assert(!JSON.stringify(row).includes('private') && !row.serverRejectedAt);
});

test('선수 상태와 설정의 동시 변경을 거르고 게시 전에 등록한 코트는 유지한다',()=>{
  const {send,select,state}=fixture(3);
  select(14);
  send('settings-update',{expectedCourts:3,courts:2,expectedPointSystem:25,pointSystem:21});
  send('settings-update',{expectedCourts:3,courts:4},second,'rejected');
  const player=state().players[0];
  const status={playerId:player.id,status:'rest',expectedLastStatusAt:player.lastStatusAt,
    expectedStatus:player.status,expectedCurrentMatchId:''};
  send('player-status',status);
  send('player-status',{...status,status:'done'},second,'rejected');
  assert.equal(state().players[0].status,'rest');
  const ids=state().players.slice(1,5).map(p=>p.id);
  send('manual-match',{matchId:'ongoing',transition:true,court:2,team1Ids:ids.slice(0,2),team2Ids:ids.slice(2)});
  assert.equal(state().event.operationStarted,false);
  send('operation-start',{},second);
  assert.equal(state().event.pointSystem,21);
  assert.equal(state().event.active.length,2);
  assert.deepEqual(state().event.active.find(m=>m.id==='ongoing').playerIds,ids);
  assert(!state().event.active.some(m=>m.playerIds.includes(player.id)));
});

test('같은 운영자 재전송은 한 번만 반영하고 두 운영자의 같은 요청 번호는 분리한다',()=>{
  const root=create(roster(),gameId,now,end,1);
  const cmd={operationId:'repeated_operation',type:'official-roster-setup',candidateKeys:['roster:m1'],status:'wait'};
  const send=(base,actor,fields={})=>command(base,{command:{...cmd,...fields},actor,now:now+1000,secret});
  const a=send(root,first);
  assert.equal(a.receipt.status,'applied');
  const retries=command(a.root,{command:cmd,actor:first,now:now+2000,secret});
  assert.deepEqual(retries,a);
  assert.throws(()=>send(a.root,first,{candidateKeys:['roster:m2']}),{code:'already-exists'});
  const b=send(a.root,second,{candidateKeys:['roster:m2']});
  assert.equal(b.receipt.status,'applied');
  assert.equal(b.root.session.serverRevision,2);
  assert.equal(new Set(b.root.session.players.map(p=>p.id)).size,2);
  assert.equal(Object.keys(b.root.serverCommands).length,2);
});
