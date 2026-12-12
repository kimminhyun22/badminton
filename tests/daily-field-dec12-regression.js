'use strict';
// 민턴LIVE 2026-12-12 현장 재현. 실제 운영 서버에 연결하지 않고 가명으로만 실행한다.
const path = require('node:path');
const load = name => require(path.join(__dirname, '..', 'functions', name + '.js'));
const matchmaker = load('daily-server-matchmaker');
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {issueOfficialGrant} = load('daily-official-engine');
const {applyCommandTransaction} = load('daily-official-command');
const t0=1820000000000, sid='DMOCK234', cid='offA', pid='p1', secret='synthetic-local-fixture-only-no-network';
const grant=issueOfficialGrant({v:1,sid,cid,pid,iat:t0-5000,exp:t0+86400000},secret);
function create(n,courts,women=[]){
  const state={
    officialClaims:{[cid]:{clientId:cid,claimMode:'roster',officialPlayerId:pid,expiresAt:t0+86400000}},
    session:{serverSessionId:sid,serverRevision:0,commandProtocol:2,expiresAt:t0+48*3600000,
      capabilities:{officialOpsServerV2:true,officialAutoHandoffV1:true,officialOperationStartV1:true,officialQueueHoldV1:true,officialQueueCardOpsV1:true,officialOperationUndoV1:true,officialPartnerOpsV1:true},
      event:{courts,operationStarted:false,active:[],next:[],expected:[],serverStandby:[],queuePolicy:{auto:false,official:0},completed:0},reservations:[],
      players:Array.from({length:n},(_,i)=>({id:'p'+(i+1),name:'가명'+(i+1),gender:women.includes(i+1)?'F':'M',level:4,grade:'C',ageGroup:'40대',status:'wait',currentMatchId:'',games:0, mixedGames:0,typeTrackedGames:0,joinedAt:t0,waitFrom:t0,lastStatusAt:t0,isClubOfficial:i===0}))}
  };
  let order=0;
  function send(req,dt=0,requireApplied=true){
    const now=t0+dt+1000*(++order),operationId='local_'+order;
    const storedCommand={operationId,commandProtocol:2,actorPlayerId:pid,createdAt:now,expiresAt:now+1800000,...req};
    const out=applyCommandTransaction(state,{storedCommand,engineCommand:{...storedCommand,officialGrantToken:grant},operationId,payloadHash:'local'+order,clientId:cid,grantPlayerId:pid,now,checkinId:sid,grantSecret:secret});
    if(requireApplied)assert.equal(out.terminal?.status,'applied',out.failureMessage||out.terminal?.reason);
    return out.terminal;
  }
  const event=()=>state.session.event;
  function spare(){
    const busy=new Set([...event().active,...event().next].flatMap(m=>m.playerIds));
    return state.session.players.map(p=>p.id).filter(id=>!busy.has(id));
  }
  return {state,send,event,spare};
}
const transition=(court,ids)=>({type:'official-manual-match',court,transition:true,team1Ids:ids.slice(0,2),team2Ids:ids.slice(2,4),matchId:'manual'+court,reservationLabel:'계속 경기'});
const complete=m=>({type:'official-court-complete',matchId:m.id,court:m.court,expectedPlayerIds:m.playerIds,expectedStartedAt:m.startedAt});
const queue=ids=>({type:'official-queue-add',queueId:'manualQ',team1Ids:ids.slice(0,2),team2Ids:ids.slice(2,4)});
const start={type:'official-operation-start'};
test('진행 중 코트 등록 시 다른 진행 코트에 이미 등록된 선수는 거절한다',()=>{
  const {send,event}=create(8,2);
  send(transition(1,['p1','p2','p3','p4']));
  const out=send(transition(2,['p1','p5','p6','p7']),5000,false);
  assert.equal(out.status,'rejected',JSON.stringify(event().active.map(m=>[m.court,m.playerIds])));
});
test('2순위에 1순위 선수를 지정 교체하면 요청한 대진과 세 선수를 지킨다',()=>{
  const {send,event,spare}=create(16,2);
  send(start);
  send(queue(spare()),10000);
  const [q1,q2]=event().next, inId=q1.playerIds[0], outId=q2.playerIds[0];
  send({type:'official-queue-replace',queueId:q2.id,inPlayerId:inId,outPlayerId:outId,expectedPlayerIds:q2.playerIds},20000);
  const updated=event().next.find(q=>q.id===q2.id);
  assert.deepEqual(updated?.playerIds,q2.playerIds.map(id=>id===outId?inId:id));
});
test('이번만 뒤로 복원할 때 같은 선수를 대기 1순위와 2순위에 중복 등록하지 않는다',()=>{
  const {send,event,spare}=create(12,1);
  send(start);
  const m=event().active[0];
  send(queue([m.playerIds[0],...spare().slice(0,3)]),10000);
  const out=send({type:'official-active-yield',matchId:m.id,expectedStartedAt:m.startedAt,expectedAutoHandoffAt:m.autoHandoffAt,expectedPlayerIds:m.playerIds,expectedTeam1Ids:m.t1Ids,expectedTeam2Ids:m.t2Ids},30000,false);
  const ids=event().next.flatMap(q=>q.playerIds);
  assert.equal(new Set(ids).size,ids.length,JSON.stringify({status:out.status,ids}));
});
test('이미 코트에 있는 혼복을 수동 등록하고 종료하면 올바른 종목과 횟수를 기록한다',()=>{
  const {state,send,event}=create(8,1,[2,4]);
  send(transition(1,['p1','p2','p3','p4']));
  send(start,10000);
  send(complete(event().active[0]),900000);
  assert.deepEqual([state.session.completedLog[0].type,state.session.players[0].mixedGames],['혼복',1]);
});
test('일시정지된 대진을 건너뛰고 남은 8명 중 다음 경기를 투입한다',()=>{
  const {send,event}=create(12,1);
  send(start);
  const q=event().next[0];
  send({type:'official-queue-hold',queueId:q.id,expectedPlayerIds:q.playerIds},30000);
  send(complete(event().active[0]),900000);
  assert.equal(event().active.length,1,JSON.stringify(event().queuePolicy));
  assert(!event().active[0].playerIds.some(id=>q.playerIds.includes(id)));
  assert(event().next.some(row=>row.id===q.id&&row.restPass));
});
test('정상 대조군. 중복 없는 두 코트 등록은 허용한다',()=>{
  const {send,event}=create(8,2);
  send(transition(1,['p1','p2','p3','p4']));
  send(transition(2,['p5','p6','p7','p8']),5000);
  assert.equal(event().active.length,2);
});
test('정상 대조군. 일시정지 없이 종료하면 다음 경기를 자동 투입한다',()=>{
  const {send,event}=create(12,1);
  send(start);
  const q=event().next[0];
  send(complete(event().active[0]),900000);
  assert.deepEqual(event().active[0].playerIds,q.playerIds);
});

test('순서를 위로 옮겨도 재시작 전에는 자동으로 입장하지 않는다',()=>{
  const {send,event}=create(20,2);
  send(start);
  const q=event().next[1];
  send({type:'official-queue-hold',queueId:q.id,expectedPlayerIds:q.playerIds},10000);
  const row=event().next[1];
  assert.ok(row.restPass);
  send({type:'official-queue-yield',queueId:q.id,expectedQueueIndex:2,targetQueueIndex:1,
    allowFreeMove:true,expectedCueState:row.cueState,expectedTargetCourt:row.targetCourt,
    expectedHoldId:row.targetHoldId||'',expectedPlayerIds:row.playerIds,
    expectedTeam1Ids:row.t1Ids,expectedTeam2Ids:row.t2Ids,source:'club-official-queue-move'},20000);
  send(complete(event().active[0]),900000);
  assert.ok(event().next.some(item=>item.id===q.id && item.restPass),'재시작 전 대진이 자동 입장했거나 보류가 풀림');
});
test('두 팀의 파트너 격차가 정확히 1.5만큼 다른 네 명을 승인한다',()=>{
  const {state,send,event}=create(4,1);
  const rows=[[2,'E','30대'],[2,'E','30대'],[3,'D','40대'],[4,'C','20대']];
  rows.forEach(([level,grade,ageGroup],i)=>Object.assign(state.session.players[i],{level,grade,ageGroup}));
  const [a,b,c,d]=state.session.players;
  assert.ok(matchmaker.pairBalance([a,c],[b,d]).allowed);
  const gap=matchmaker.partnerGapSymmetry([a,c],[b,d]);
  assert.ok(Math.abs(gap-1.5)<1e-9);
  send(start);
  assert.equal(event().active.length,1,'대칭 기준 경계에서 계산된 차이 '+gap);
});
test('권장 편성. 규칙을 지키며 두 코트를 모두 열 수 있을 때 첫 경기 때문에 한 코트를 비우지 않는다',()=>{
  const {state,send,event}=create(8,2);
  const grades={2:'E',4:'C',6:'A'};
  [4,4,4,4,2,2,6,6].forEach((level,i)=>Object.assign(state.session.players[i],{level,grade:grades[level],ageGroup:'20대'}));
  for (const [a,b] of [[['p1','p5'],['p2','p6']],[['p3','p7'],['p4','p8']]]){
    const option=matchmaker.preparedPairing(state.session,a,b,{now:t0});
    assert.equal(option?.adjustedLevelDiff,0);
  }
  send(start);
  assert.equal(event().active.length,2,'가능한 2경기 중 실제 입장한 경기 수');
});
test('권장 편성. 남은 두 쌍이 서로 상대가 될 수 있으면 경기가 멈추지 않는다',()=>{
  const {send,event}=create(4,1);
  send(start);
  send({type:'official-partner-reservation',playerIds:['p1','p3']},60000);
  send({type:'official-partner-reservation',playerIds:['p2','p4']},120000);
  send(complete(event().active[0]),900000);
  assert.equal(event().active.length,1,'4명이 대기하고 양쪽 다 예약한 상태에서 코트가 비어 있음');
  const m=event().active[0];
  assert.deepEqual([m.t1Ids,m.t2Ids].map(t=>[...t].sort().join(',')).sort(),['p1,p3','p2,p4']);
});
