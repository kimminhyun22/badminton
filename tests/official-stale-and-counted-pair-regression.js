'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const club = require('../functions/daily-club-session');
const {applyTeamOfficialRequest} = require('../functions/team-official-engine');

function driver(club,members,courts=4,initial=members.length){
const origin=1800000000000,actor={id:'op_'+'a'.repeat(16),name:'가상운영자'},secret='fixture'.repeat(10);
let now=origin,n=0,root=club.create({name:'합성 운동',members},'C'+'a'.repeat(32),origin,origin+300*60000,courts);
function call(type,args={},required=true){const command={type:'official-'+type,actorPlayerId:actor.id,operationId:'op_'+String(n++).padStart(24,'0'),createdAt:now,...args};let out=club.command(root,{actor,command,secret,now});root=out.root;
if(required&&!out.receipt.ok)throw Error(type+' '+out.receipt.reason+' @'+n);return {receipt:out.receipt,command}}
function finish(m,extra={},required=true){return call('court-complete',{token:'end_'+String(n).padStart(22,'0'),matchId:m.id,court:m.court,expectedStartedAt:m.startedAt,expectedPlayerIds:m.playerIds.slice(),...extra},required)}
function start(){call('roster-setup',{candidateKeys:root.session.arrivalCandidates.slice(0,initial).map(p=>p.candidateKey),status:'wait'});call('operation-start')}
return {origin,get now(){return now},time(t){now=origin+t*60000},get session(){return root.session},get data(){return root},start,call,finish}
}

function opening(courts=1){
  const members = Array.from({length:courts===1?12:16}, (_,i)=>({
    name:'가상'+String(i+1).padStart(2,'0'), memberId:'m_'+i, grade:'B',
    level:5, skillRating:4.625, gender:'M', ageGroup:'40대'
  }));
  const d=driver(club,members,courts);
  d.start();
  d.time(10);
  return d;
}
function reserve(n=3){
  const d=opening();
  const ids=d.session.players.filter(p=>p.status==='wait' &&
    !d.session.event.next.some(q=>q.playerIds.includes(p.id))).slice(0,2).map(p=>p.id);
  assert.equal(ids.length,2);
  const sent=d.call('partner-reservation',{playerIds:ids,pairGames:n},false);
  const id=sent.receipt.serverResult?.reservationId;
  const row=()=>(d.session.reservations||[]).find(r=>r.id===id);
  const paired=m=>[m.reservationId,m.partnerReservationId].includes(id) &&
    [m.t1Ids,m.t2Ids].some(side=>ids.every(k=>side.includes(k)));
  function enter(){
    for(let j=1;j<=10;j++){
      const m=d.session.event.active[0];
      d.time(12*j);
      if(paired(m))return m;
      d.finish(m);
    }
    throw Error('같은 편 경기 미배정');
  }
  return {d,sent,id,ids,row,paired,enter};
}

test('코트 교환 전 종료 요청은 거절하고 이동한 코트에서만 종료',()=>{
  const d=opening(2), old=d.session.event.active.find(m=>m.court===1);
  d.call('court-renumber',{court:2,matchId:old.id,expectedCourt:1,allowSwap:true});
  const moved=d.session.event.active.find(m=>m.id===old.id);
  assert.equal(moved.court,2);
  const before=JSON.parse(JSON.stringify(d.session));
  assert.equal(d.finish(old,{},false).receipt.status,'rejected');
  assert.deepEqual(JSON.parse(JSON.stringify(d.session)),before);
  d.finish(moved);
  assert.equal(d.session.event.completed,1);
});

for(const n of [3,2]){
  test('같은 편 '+n+'경기를 실제 함께 끝낸 횟수만큼 차감',()=>{
    const {d,sent,row,paired}=reserve(n);
    assert.equal(sent.receipt.serverResult?.pairGames,n);
    let remaining=n;
    for(let j=1;j<=18 && remaining;j++){
      const m=d.session.event.active[0];
      assert.equal(row()?.remainingGames,remaining);
      if(paired(m))remaining--;
      d.time(12*j);
      const result=d.finish(m);
      assert.equal(row()?.remainingGames,remaining||undefined);
      const snapshot=JSON.stringify(d.session);
      d.call('court-complete',result.command);
      assert.equal(JSON.stringify(d.session),snapshot);
    }
    assert.equal(remaining,0);
    assert.equal(row(),undefined);
  });
}
test('기존 1회 예약은 입장 시 소진',()=>{
  const {sent,enter,row}=reserve(1);
  assert.equal(sent.receipt.ok,true);
  enter();
  assert.equal(row(),undefined);
});
test('지원하지 않는 횟수는 1회로 바꾸지 않고 거절',()=>{
  assert.equal(reserve(4).sent.receipt.ok,false);
});
test('완료 취소는 잔여 횟수를 복원',()=>{
  const {d,enter,row}=reserve();
  const x=d.finish(enter());
  assert.equal(row()?.remainingGames,2);
  d.call('court-complete-undo',{token:x.command.token});
  assert.equal(row()?.remainingGames,3);
});
test('예약이 직접 취소되면 완료 시 다시 만들지 않음',()=>{
  const {d,id,ids,enter,row}=reserve();
  const m=enter();
  d.call('partner-cancel',{reservationId:id,expectedPlayerIds:ids});
  assert.equal(row(),undefined);
  d.finish(m);
  assert.equal(row(),undefined);
});

const NOW = 1_830_000_000_000;

function member(name, team, level, grade){
  return {memberId:'m_'+name, name, level, grade, team};
}
function makeSession(){
  const blue = [
    member('청하나','blue',5,'B'), member('청두리','blue',4,'C'),
    member('청세모','blue',4,'C'), member('청네모','blue',3,'D'),
    member('청다섯','blue',5,'B'), member('청여섯','blue',3,'D')
  ];
  const red = [
    member('홍하나','red',5,'B'), member('홍두리','red',4,'C'),
    member('홍세모','red',4,'C'), member('홍네모','red',3,'D'),
    member('홍다섯','red',5,'B'), member('홍여섯','red',3,'D')
  ];
  return {
    liveId:'TEAMSUB', isTeam:true, teamBlue:'청 팀', teamWhite:'홍 팀',
    members:{blue, red, all:[...blue, ...red]},
    officials:{
      clubOfficials:[{memberId:'m_청하나', name:'청하나'}],
      temporaryOperators:[]
    },
    matches:[
      {round:1, court:1, num:1, type:'남복', t1:['청하나','청두리'], t2:['홍하나','홍두리'],
       t1g:['B','C'], t2g:['B','C'], win:null, winAt:null},
      {round:1, court:2, num:2, type:'남복', t1:['청세모','청네모'], t2:['홍세모','홍네모'],
       t1g:['C','D'], t2g:['C','D'], win:null, winAt:null},
      {round:2, court:1, num:3, type:'남복', t1:['청다섯','청여섯'], t2:['홍다섯','홍여섯'],
       t1g:['B','D'], t2g:['B','D'], win:null, winAt:null}
    ],
    substitutions:[],
    updatedAt:NOW
  };
}
function send(session, request, opts){
  return applyTeamOfficialRequest(session, {
    actorPlayerName:'청하나', createdAt:NOW, expiresAt:NOW+30*60_000, ...request
  }, {now:NOW+1000, ...(opts||{})});
}

test('팀전 교체 전 명단으로 입력한 승패 거절 및 최신 입력 허용',()=>{
  const s=makeSession(),old=s.matches[0];
  const result={type:'team-official-result',matchNum:1,win:'t1',expectedWin:'',
    expectedT1:old.t1.slice(),expectedT2:old.t2.slice(),expectedRound:1,expectedCourt:1};
  const rep=send(s,{type:'team-official-substitute',matchNum:1,outName:old.t1[1],inName:s.members.blue[4].name});
  assert.equal(rep.status,'applied');
  const stale=send(rep.session,result);
  assert.equal(stale.status,'rejected');
  assert.equal(stale.session.matches[0].win,null);
  const current=rep.session.matches[0];
  const fresh=send(rep.session,{...result,expectedT1:current.t1.slice().reverse()});
  assert.equal(fresh.status,'applied');
  assert.equal(fresh.session.matches[0].win,'t1');
});
test('같은 편 한 명을 교체한 경기는 예약에서 차감하지 않음',()=>{
  const {d,ids,enter,row}=reserve();
  const m=enter();
  const p=d.session.players.find(p=>p.status==='wait'&&!d.session.event.next.some(q=>q.playerIds.includes(p.id)));
  d.call('active-replace',{court:m.court,matchId:m.id,expectedStartedAt:m.startedAt,
    outPlayerId:ids[0],inPlayerId:p.id,expectedInMatchId:'',expectedPlayerIds:m.playerIds.slice()});
  d.finish(d.session.event.active[0]);
  assert.equal(row()?.remainingGames,3);
});
test('예약 선수 휴식 후 복귀, 3경기 보존',()=>{
  const {d,ids,enter,row}=reserve();
  const change=status=>{
    const p=d.session.players.find(p=>p.id===ids[0]);
    d.call('player-status',{playerId:p.id,playerName:p.name,status,expectedStatus:p.status,
      expectedCurrentMatchId:p.currentMatchId||'',expectedLastStatusAt:p.lastStatusAt||0});
  };
  change('rest');
  assert.equal(row()?.remainingGames,3);
  change('wait');
  d.finish(enter());
  assert.equal(row()?.remainingGames,2);
});
