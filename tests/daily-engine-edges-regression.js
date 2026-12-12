'use strict';

// Separate from the matchmaker score tests. Exercise the transactions that consume its rows.
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {applyOfficialRequest, issueOfficialGrant, teamsFingerprint} = require('../functions/daily-official-engine');

function fixture(count, courts=1){
  const now = 1820000000000;
  const sid = 'DEDGES23', secret = 'local-test-only';
  const grant = issueOfficialGrant({v:1,sid,cid:'admin',iat:now-1000,exp:now+3600000},secret);
  const players = Array.from({length:count},(_,i)=>({
    id:'p'+(i+1), name:'E2E'+(i+1), grade:'C', level:4, gender:'M', status:'wait',
    games:0, lastStatusAt:now, joinedAt:now, waitFrom:now
  }));
  let current = {
    players, serverSessionId:sid, serverRevision:0,
    capabilities:{officialOpsServerV2:true,officialAutoHandoffV1:true},
    event:{operationStarted:false,courts,active:[],next:[],queuePolicy:{auto:false,official:0}}
  };
  let seq=0;
  function send(type,params={},expected='applied'){
    const at = now + (++seq)*10000;
    const r = applyOfficialRequest(current,{
      type,...params,createdAt:at,operationId:'edge'+seq,officialGrantToken:grant
    },{now:at,checkinId:sid,grantSecret:secret,adminClaim:true});
    assert.equal(r.status,expected,r.reason||type);
    if(expected==='rejected')assert.deepEqual(r.session,current);
    current = r.session;
    return r.result;
  }
  return {send,session:()=>current,event:()=>current.event};
}
const target = m=>({matchId:m.id,expectedStartedAt:m.startedAt,expectedPlayerIds:m.playerIds});
const queued = q=>({queueId:q.queueId,expectedPlayerIds:q.playerIds});
const sides = q=>teamsFingerprint(q.t1Ids,q.t2Ids);
const queueIds = event=>event.next.flatMap(q=>q.playerIds);
const player = (s,id)=>s.players.find(p=>p.id===id);

test('지정 교체의 후보가 다른 코트로 바뀌면 두 경로 모두 거절하고 새 선택만 허용',()=>{
  const {send,event} = fixture(20,2);
  send('official-operation-start');
  const [a,b] = event().active;
  const q = event().next[0];
  const inPlayerId = b.playerIds[0];
  const swap = {...target(a),outPlayerId:a.playerIds[0],inPlayerId};
  const replace = {...queued(q),outPlayerId:q.playerIds[0],inPlayerId};
  send('official-active-replace',{...swap,expectedInMatchId:''},'rejected');
  send('official-queue-replace',{...replace,expectedInMatchId:''},'rejected');
  send('official-active-replace',{...swap,expectedInMatchId:b.id});
  send('official-queue-replace',{...replace,expectedInMatchId:b.id},'rejected');
  send('official-queue-replace',{...replace,expectedInMatchId:a.id});
  assert(event().next[0].playerIds.includes(inPlayerId));
  assert.equal(new Set(queueIds(event())).size,queueIds(event()).length);
});

test('교체 후 최종 명단으로 혼복을 집계하고 3대1은 예외로 저장',()=>{
  const {send,event,session} = fixture(6);
  for(const id of ['p5','p6'])player(session(),id).gender='F';
  const m={court:1,team1Ids:['p1','p2'],team2Ids:['p3','p4'],transition:true};
  send('official-manual-match',m);
  for(const [outPlayerId,inPlayerId,type] of [['p2','p5','예외'],['p4','p6','혼복']]){
    send('official-active-replace',{...target(event().active[0]),outPlayerId,inPlayerId,expectedInMatchId:''});
    assert.equal(event().active[0].type,type);
  }
  send('official-court-complete',target(event().active[0]));
  assert.equal(session().completedLog[0].type,'혼복');
  assert.deepEqual(session().players.map(p=>p.mixedGames||0),[1,0,1,0,1,1]);
});

test('이전 버전에서 등록·교체한 경기의 종목은 실제 최종 두 팀으로 집계',()=>{
  const {send,event,session}=fixture(4);
  send('official-operation-start');
  const match=event().active[0];
  assert.equal(match.type,'남복');
  for(const id of [match.t1Ids[1],match.t2Ids[1]])player(session(),id).gender='F';
  send('official-court-complete',target(match));
  assert.equal(session().completedLog[0].type,'혼복');
  assert(session().players.every(p=>p.mixedGames===1));
});

test('다시 짜기는 같은 위치에서 다른 팀으로 바꾸고, 대안이 없으면 그대로 둔다',()=>{
  const {send,event,session}=fixture(20,2);
  send('official-operation-start');
  const keep = event().next[1].id;
  for(let i=0;i<3;i++){
    const q=event().next[0];
    assert.equal(send('official-queue-regenerate',queued(q)).queueRegenerate.unchanged,false);
    assert.notEqual(sides(event().next[0]),sides(q));
    assert.equal(event().next[1].id,keep);
  }
  // Only the original teams satisfy the team-mode constraints.
  event().teamMode=true;
  const q=event().next[0];
  for(const row of event().next){
    row.teamMode=true;
    for(const id of row.t1Ids)player(session(),id).team='청팀';
    for(const id of row.t2Ids)player(session(),id).team='홍팀';
  }
  const before = event().next.map(item=>item.id);
  assert.equal(send('official-queue-regenerate',queued(q)).queueRegenerate.unchanged,true);
  assert.deepEqual(event().next.map(item=>item.id),before);
});

function paired(){
  const fixturePair=fixture(8);
  const {send,session,event}=fixturePair;
  // The only four available players have two separate partner requests.
  for(const p of session().players.slice(4))p.status='rest';
  send('official-partner-reservation',{playerIds:['p1','p2']});
  send('official-partner-reservation',{playerIds:['p3','p4']});
  const ids=session().reservations.map(r=>r.id);
  send('official-operation-start');
  const m=event().active[0];
  assert.deepEqual([m.autoHandoffReservation.id,m.autoHandoffPartnerReservation.id],ids);
  assert.deepEqual(session().reservations,[]);
  return {...fixturePair,m,ids};
}
test('두 파트너 신청을 모두 소비하고 경기 취소 시 두 신청을 복구',()=>{
  const {send,session,event,m,ids}=paired();
  const {courtCancel}=send('official-court-cancel',target(m));
  assert.deepEqual(courtCancel.restoredReservations.map(r=>r.id),ids);
  assert.deepEqual(session().reservations.map(r=>r.id),ids);
  const q=event().next[0];
  assert.deepEqual([q.reservationId,q.partnerReservationId],ids);
  send('official-queue-delete',queued(q));
  assert.deepEqual(session().reservations,[]);
});
test('이번만 뒤로에서 두 예약을 복원하고 한 쌍이 신청을 취소해도 다른 쌍은 유지',()=>{
  const {send,session,event,m,ids}=paired();
  for(const p of session().players.slice(4)){
    send('official-player-status',{playerId:p.id,status:'wait',expectedLastStatusAt:p.lastStatusAt});
  }
  const result=send('official-active-yield',{...target(m),expectedAutoHandoffAt:m.autoHandoffAt,
    expectedTeam1Ids:m.t1Ids,expectedTeam2Ids:m.t2Ids});
  assert.deepEqual([result.deferredReservation.id,result.deferredPartnerReservation.id],ids);
  assert.deepEqual(session().reservations.map(r=>r.id),ids);
  assert.equal(sides(event().next[0]),sides(m));
  send('official-partner-cancel',{reservationId:ids[0],expectedPlayerIds:['p1','p2']});
  assert.equal(event().next[0].reservationId,ids[1]);
  assert(!event().next[0].partnerReservationId);
  send('official-court-complete',target(event().active[0]));
  assert.equal(event().active[0].reservationId,ids[1]);
  assert.deepEqual(session().reservations,[]);
});
test('코트 축소 시 닫힐 코트에는 다음 대진을 예고하지 않는다',()=>{
  const {send,event}=fixture(16,2);
  send('official-manual-match',{court:1,team1Ids:['p1','p2'],team2Ids:['p3','p4'],transition:true});
  send('official-operation-start');
  send('official-settings-update',{courts:1,expectedCourts:2});
  assert.deepEqual(event().drainingCourtIds,[2]);
  assert.equal(event().next[0].targetCourt,1);
});
