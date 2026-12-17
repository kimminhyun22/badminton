'use strict';
// All rosters are synthetic. The two-court oracle enumerates all 35 partitions
// and three team splits independently of the server's candidate search.
// Also run the 3,640 three-court starts with MINTON_EXHAUSTIVE_COURTS=1.
const assert = require('node:assert/strict');
const {randomBytes} = require('node:crypto');
const {replenishPrepared, preparedPairing, pairBalance, partnerGapSymmetry, exactKeyFromTeams} = require('../functions/daily-server-matchmaker');
const {applyOfficialRequest, issueOfficialGrant} = require('../functions/daily-official-engine');
const minute = 60_000;
const now = 1_827_000_000_000;
const sid = randomBytes(4).toString('hex').toUpperCase();
const secret = randomBytes(32).toString('hex');
const token = issueOfficialGrant({v:1, sid, cid:'local', pid:'p1', iat:now-1000, exp:now+60*minute},secret);
function roster(levels,courts=1){
  const players = levels.map((level,i)=>({id:'p'+(i+1),name:'선수'+(i+1),gender:'M',level,ageGroup:'20대',
    status:'wait',games:0,fairExpected:0,waitFrom:now,joinedAt:now,isClubOfficial:i===0}));
  return {serverSessionId:sid,commandProtocol:2,expiresAt:now+60*minute,
    capabilities:{officialOpsServerV2:true,officialAutoHandoffV1:true,officialOperationStartV1:true,officialPartnerOpsV1:true},
    event:{operationStarted:true,operationStartedAt:now,courts,active:[],next:[]},players,reservations:[]};
}
function send(s,request,at=now){
  const r = applyOfficialRequest(s,{commandProtocol:2,officialGrantToken:token,actorPlayerId:'p1',actorPlayerName:'선수1',
    operationId:'fill-'+at,createdAt:at,expiresAt:at+minute,...request},{now:at,grantSecret:secret,checkinId:sid});
  assert.equal(r.status,'applied',r.reason);
  return r.session;
}
function start(s){
  s.event.operationStarted=false;
  return send(s,{type:'official-operation-start'});
}
function draw(s,options={}){
  return replenishPrepared(s,{now,preserveFirst:true,...options}).generated;
}
function verify(s,games){
  const players = games.flatMap(g=>g.playerIds);
  assert.equal(players.length,games.length*4);
  assert.equal(new Set(players).size,players.length,'no simultaneous double bookings');
  for(const g of games)assert.ok(preparedPairing(s,g.t1Ids,g.t2Ids,{now}),'every split passes the normal limits');
}
const fourCache = new Map();
function legal(levels){
  const key=levels.slice().sort().join(',');
  if(fourCache.has(key))return fourCache.get(key);
  const result=[[0,1,2,3],[0,2,1,3],[0,3,1,2]].some(layout=>{
    const [a,b,c,d]=layout.map(i=>levels[i]);
    const left=Math.abs(a-b), right=Math.abs(c-d);
    const diff=a+b-c-d;
    return left<3 && right<3 && Math.abs(left-right)<=1.5 &&
      Math.abs(diff)<=2 && Math.abs(diff-0.35*(left-right))<=2+1e-9;
  });
  fourCache.set(key,result);
  return result;
}
function twoCourts(levels){
  for(let i=1;i<6;i++)for(let j=i+1;j<7;j++)for(let k=j+1;k<8;k++){
    if(legal([levels[0],levels[i],levels[j],levels[k]]) &&
       legal(levels.filter((_,n)=>n!==0&&n!==i&&n!==j&&n!==k)))return true;
  }
  return false;
}
let total=0, feasible=0, filled=0;
function enumerate(levels=[],from=2){
  if(levels.length < 8){
    for(let level=from;level<=6;level++)enumerate([...levels,level],level);
    return;
  }
  total++;
  const possible=twoCourts(levels);
  if(possible)feasible++;
  for(const order of [levels,levels.slice().reverse()]){
    const s=roster(order,2);
    const games=draw(s);
    verify(s,games);
    assert.equal(games.length===2,possible,'two court eligibility for '+order.join(','));
    if(games.length===2)filled++;
  }
}
enumerate();
assert.deepEqual({total,feasible,filled},{total:495,feasible:277,filled:554});
console.log('Two-court oracle: 495 grade distributions x 2 orders, all 554 feasible starts filled, no invalid pairings.');

function threeCourts(levels){
  for(let i=1;i<10;i++)for(let j=i+1;j<11;j++)for(let k=j+1;k<12;k++){
    if(legal([levels[0],levels[i],levels[j],levels[k]]) &&
       twoCourts(levels.filter((_,n)=>n!==0&&n!==i&&n!==j&&n!==k)))return true;
  }
  return false;
}
if(process.env.MINTON_EXHAUSTIVE_COURTS==='1'){
  let tested=0, valid=0;
  function enumerateThree(levels=[],from=2){
    if(levels.length<12){
      for(let i=from;i<=6;i++)enumerateThree([...levels,i],i);
      return;
    }
    const possible=threeCourts(levels);
    for(const order of [levels,levels.slice().reverse()]){
      const s=roster(order,3);
      const live=start(s);
      verify(s,live.event.active);
      assert.equal(live.event.active.length===3,possible,'three court eligibility for '+order.join(','));
      if(possible)valid++;
      tested++;
    }
  }
  enumerateThree();
  assert.deepEqual([tested,valid],[3640,2374]);
  console.log('Three-court oracle: 1,820 grade distributions x 2 orders, all 2,374 feasible starts filled.');
}
{
  // Re-dividing only the most recent game cannot resolve these draws.
  for(const levels of ['222222222334','222222223345','222222233444']){
    const s=roster([...levels].map(Number),3);
    const games=start(s).event.active;
    assert.equal(games.length,3,'consider the previous two tentative games for '+levels);
    verify(s,games);
  }
}

const bridge=[4,4,4,4,2,2,6,6];
{
  const s=roster(bridge,2);
  const live=start(s);
  verify(s,live.event.active);
  assert.equal(live.event.active.length,2);
  assert.deepEqual(live.event.active.map(g=>preparedPairing(s,g.t1Ids,g.t2Ids,{now}).adjustedLevelDiff),[0,0]);
  const plus=roster([...bridge,4],2);
  plus.event.operationStartedAt=now-40*minute;
  plus.players[0].waitFrom=plus.players[0].joinedAt=now-30*minute;
  const games=draw(plus);
  assert.equal(games.length,2);
  assert.ok(games[0].playerIds.includes('p1'),'oldest priority player stays in the first game');
  verify(plus,games);
  const larger=roster([4,4,4,4,...bridge],3);
  const three=draw(larger);
  assert.equal(three.length,3);
  verify(larger,three);
}
for(const marker of [{serverGenerated:true},{manualComposed:true},{notifiedAt:now},{reservationId:'fixed'}]){
  const s=roster(bridge,2);
  const existing={id:'announced',t1Ids:['p1','p2'],t2Ids:['p3','p4'],...marker};
  s.event.next.push({...existing});
  assert.equal(draw(s).length,0);
  assert.deepEqual(s.event.next,[existing],'do not re-split published lineups');
}
{
  const s=roster(bridge,2);
  s.reservations.push({id:'r',mode:'match',team1:['p1','p2'],team2:['p3','p4']});
  const games=draw(s);
  assert.equal(games.length,1,'the second court never overrides a fixed reservation');
  assert.equal(games[0].reservationId,'r');
}
for(const delta of [-1e-6,0,1e-6]){
  const s=roster([2,2,3,4]);
  s.players.forEach((p,i)=>p.ageGroup=['30대','30대','40대','20대'][i]);
  if(delta)s.players[3].skillRating=4+delta;
  const [a,b,c,d]=s.players;
  assert.ok(pairBalance([a,c],[b,d]).allowed);
  assert.ok(Math.abs(partnerGapSymmetry([a,c],[b,d])-(1.5+delta))<1e-9);
  assert.equal(start(s).event.active.length,delta>0?0:1,'partnership gap boundary '+delta);
}
{
  const s=roster([4,4,4,4,3,4]);
  s.event.operationStartedAt=now-50*minute;
  s.players.forEach((p,i)=>Object.assign(p,{joinedAt:s.event.operationStartedAt,waitFrom:now-(i===4?30:12)*minute,games:1,fairExpected:1}));
  s.reservations.push({id:'r',mode:'pair',team1:['p1','p2']});
  const [game]=draw(s);
  assert.deepEqual(game.t1Ids,['p1','p2']);
  assert.ok(game.t2Ids.includes('p5'),'the free seats also check the 25-minute wait');
}
{
  let s=start(roster([4,4,4,4]));
  s=send(s,{type:'official-partner-reservation',playerIds:['p1','p3']},now+minute);
  s=send(s,{type:'official-partner-reservation',playerIds:['p2','p4']},now+2*minute);
  const match=s.event.active[0];
  s=send(s,{type:'official-court-complete',matchId:match.id,court:1,expectedPlayerIds:match.playerIds,expectedStartedAt:match.startedAt},now+15*minute);
  assert.equal(s.event.active.length,1);
  assert.deepEqual(s.event.active[0].t1Ids,['p1','p3']);
  assert.deepEqual(s.event.active[0].t2Ids,['p2','p4']);
  assert.equal(s.reservations.length,0,'both reservations are consumed on entry');
}
{
  const s=roster([4,4,4,4,4,4]);
  s.reservations=[{id:'a',mode:'pair',team1:['p1','p3']},{id:'b',mode:'pair',team1:['p2','p4']}];
  assert.deepEqual(draw(s)[0].t2Ids,['p5','p6'],'use available opponents before combining two reservations');
  const waiting=roster([4,4,4,4]);
  waiting.reservations=s.reservations;
  waiting.players[1].status='rest';
  assert.equal(draw(waiting).length,0);
  waiting.players[1].status='wait';
  waiting.players[1].gender='F';
  assert.equal(draw(waiting).length,0,'incompatible pairs cannot be combined');
}
for(const restPass of [true,{officialHold:true}]){
  const s=roster(Array(8).fill(4));
  const held={id:'held',manualComposed:true,restPass,t1Ids:['p1','p2'],t2Ids:['p3','p4']};
  s.event.next.push(held);
  const [ready]=draw(s);
  assert.ok(ready,'a held match does not consume a ready place');
  assert.deepEqual(ready.playerIds.slice().sort(),['p5','p6','p7','p8']);
  assert.deepEqual(s.event.next,[held,ready]);
  assert.equal(draw(s).length,0);
}
{
  const s=roster([4,4,4,4]);
  const [first]=draw(s);
  s.event.next=[];
  const [next]=draw(s,{avoidLineup:{t1Ids:first.t2Ids.slice().reverse(),t2Ids:first.t1Ids}});
  const key=g=>exactKeyFromTeams(g.t1Ids,g.t2Ids);
  assert.notEqual(key(next),key(first),'avoid a redraw differing only in team order');
  s.event.next=[];
  assert.equal(key(draw(s)[0]),key(first),'redraw exclusion must not leak into the next request');
}
console.log('PASS court fill, protected lineups, partner boundaries, reservations, waiting priority, holds and redraw.');

// Two legal games can still leave a pronounced imbalance on the last court.
// Check the actual operation-start path, not just the intermediate draw.
{
  const ratings=[5,6.5,4.5,5.5,4.5,5.5,4,5.5];
  const s=roster(Array(8).fill(4),2);
  s.players.forEach((p,i)=>p.skillRating=ratings[i]);
  const games=start(s).event.active;
  assert.equal(games.length,2);
  verify(s,games);
  for(const g of games){
    const m=preparedPairing(s,g.t1Ids,g.t2Ids,{now});
    assert.ok(m.adjustedLevelDiff<=0.03 && m.levelDiff<=0.5 && !m.flexible,
      'same eight players can have two close games');
  }
  const locked=roster(Array(8).fill(4),3);
  locked.players.forEach((p,i)=>p.skillRating=ratings[i]);
  const announced={id:'first',serverGenerated:true,t1Ids:['p3','p4'],t2Ids:['p5','p6']};
  locked.event.next.push({...announced});
  assert.equal(draw(locked).length,1);
  assert.deepEqual(locked.event.next[0],announced,'keep an existing first court even if rearranging it would improve balance');
}
{
  const ratings=[4,4,4,4,3.25,3.25,4.75,4.75];
  const make=courts=>{
    const s=roster(Array(8).fill(4),courts);
    s.players.forEach((p,i)=>p.skillRating=ratings[i]);
    s.reservations=[0,1,2,3].map(i=>({id:'pair'+i,mode:'pair',team1:['p'+(2*i+1),'p'+(2*i+2)],createdAt:now-100+i}));
    return s;
  };
  const s=make(2),live=start(s);
  assert.equal(live.event.active.length,2,'choose compatible opponents for both requests before filling two empty courts');
  verify(s,live.event.active);
  assert.equal(live.reservations.length,0);
  assert.deepEqual(live.event.active.flatMap(g=>[g.reservationId,g.partnerReservationId]).sort(),s.reservations.map(r=>r.id));
  for(const g of live.event.active){
    assert.deepEqual(g.t1Ids,g.autoHandoffReservation.team1);
    assert.deepEqual(g.t2Ids,g.autoHandoffPartnerReservation.team1);
  }
  assert.equal(draw(make(1))[0].partnerReservationId,'pair1','one available court keeps the first compatible partner request');
  const stopped=make(2);
  stopped.players[7].status='rest';
  assert.equal(draw(stopped)[0].partnerReservationId,'pair1','a resting player is unavailable for the second game');
}
