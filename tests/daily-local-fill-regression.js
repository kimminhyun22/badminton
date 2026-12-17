'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const now=1_800_000_000_000,minute=60_000;
const storage={getItem:()=>null,setItem(){}};
const courtInput={value:1};
const context=vm.createContext({
  clock:now,localStorage:storage,sessionStorage:storage,window:{addEventListener(){}},navigator:{},
  document:{getElementById:id=>id==='dailyCourts'?courtInput:null,addEventListener(){}}
});
for(const file of ['functions/daily-wait-priority.js','js/match-quality.js','js/daily.js']){
  vm.runInContext(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),context,{filename:file});
}
const run=code=>vm.runInContext(code,context);
run(`
  _dailyNow=()=>clock; dailySave=()=>{}; dailyRender=()=>{};
  function reset(players,queue,reservations,start){
    _dailyOperationStarted=true; _dailyOperationStartedAt=start; _dailyAutoAssign=true;
    _dailyPlayers=players; _dailyQueue=queue; _dailyReservations=reservations;
    _dailyMatches=[]; _dailyWaveStarts=0; _dailyMarkFourCacheDirty();
  }
  function fill(){
    dailyEnsureQueue();
    return _dailyQueue;
  }
`);
function reset(levels,courts=1,{queue=[],reservations=[],start=now}={}){
  courtInput.value=courts;
  const players=Array.from(levels,(level,i)=>({
    id:'P'+(i+1),name:'선수'+(i+1),level:Number(level),gender:'M',ageGroup:'20대',
    status:'wait',games:0,waitFrom:now-minute,joinedAt:now-minute,partnerCount:{},opponentCount:{}
  }));
  context.reset(players,queue,reservations,start);
  return players;
}
const ids=q=>[...q.team1,...q.team2];
const held={id:'held',team1:['P1','P2'],team2:['P3','P4']};
const pairs=[{id:'a',mode:'pair',team1:['P1','P2']},{id:'b',mode:'pair',team1:['P3','P4']}];
for(const key of ['a','b']){
  reset('4444',1,{reservations:pairs});
  const [item]=context.fill();
  assert.deepEqual([item.reservationId,item.partnerReservationId],['a','b']);
  assert.equal(run('_dailyReservationStatus(_dailyReservations[1]).cls'),'queued');
  context._dailyRemoveReservationQueue(key);
  assert.equal(item.reservationId,key==='a'?'b':'a');
  assert.equal(item.partnerReservationId,undefined);
}
for(const timed of [true,false]){
  reset('4444',1,{reservations:pairs});
  const [game]=context.fill();
  assert.equal(context.dailyStartQueueItem(game.id,{silent:true,court:1,autoHandoffAt:timed?now:0}),true);
  assert.equal(run('_dailyReservations.length'),0);
  const match=run('_dailyMatches[0]');
  assert.equal(match.autoHandoffReservation.id,'a');
  assert.equal(match.autoHandoffPartnerReservation.id,'b');
  if(timed)assert.equal(match.autoHandoffQueue.partnerReservationId,'b');
}
{
  reset('444444',1,{reservations:pairs});
  assert.deepEqual([...context.fill()[0].team2],['P5','P6'],'prefer unreserved opponents');
  const players=reset('4444',1,{reservations:pairs});
  players[3].status='rest';
  assert.equal(context.fill().length,0);
  Object.assign(players[3],{gender:'F',status:'wait'});
  assert.equal(context.fill().length,0,'incompatible partner requests must stay separate');
}
{
  const start=now-50*minute;
  const players=reset('444434',1,{reservations:pairs.slice(0,1),start});
  players.forEach((p,i)=>Object.assign(p,{games:1,fairExpected:1,joinedAt:start,waitFrom:now-(i===4?30:12)*minute}));
  assert.ok(context.fill()[0].team2.includes('P5'),'use a feasible overdue opponent');
}
for(const restPass of [true,{officialHold:true,at:now-minute},{createdAt:now}]){
  reset('44444444',1,{queue:[{...held,restPass}]});
  const rows=context.fill();
  assert.equal(rows.length,2);
  assert.equal(rows[0].id,'held');
  assert.deepEqual(ids(rows[1]).sort(),['P5','P6','P7','P8']);
  assert.equal(context._dailyFirstStartableQueueForCourt(1).id,rows[1].id);
  context._dailyClearQueueRestPasses('opportunity');
  assert.equal(!!rows[0].restPass,!restPass.createdAt);
}
{
  const players=reset('44444444',1,{queue:[{...held,manualComposed:true}]});
  Object.assign(players[0],{status:'playing',currentMatchId:'busy'});
  assert.equal(context.fill().length,2);
  assert.equal(context._dailyQueueStartInfo(1).court,1);
  assert.notEqual(context._dailyFirstStartableQueueForCourt(1).id,'held');
}
for(const delta of [-1e-6,0,1e-6]){
  const players=reset('2234');
  players.forEach((p,i)=>p.ageGroup=['30대','30대','40대','20대'][i]);
  players[3].skillRating=4+delta;
  assert.equal(context.fill().length,delta>0?0:1,'partner gap symmetry '+delta);
}
{
  reset('4444');
  const first=context._dailyBuildQueueItem(new Set());
  const avoided={team1:first.team2.slice().reverse(),team2:first.team1};
  const next=context._dailyBuildQueueItem(new Set(),{avoidLineup:avoided});
  assert.notEqual(context._dailyMatchExactKey(first),context._dailyMatchExactKey(next));
  reset('2266');
  assert.equal(context.fill().length,0);
}
for(const marker of [{},{notifiedAt:now},{manualComposed:true},{reservationId:'fixed'}]){
  reset('44442266',2,{queue:[{...held,...marker}]});
  const rows=context.fill();
  assert.equal(rows.length,1);
  assert.equal(rows[0].id,'held','published games cannot be repartitioned');
}
for(const levels of ['44442266','222222222334','222222223345','222222233444']){
  const courts=levels.length/4;
  reset(levels,courts);
  context.dailyRebuildQueue();
  const rows=context.fill();
  assert.equal(rows.length,courts);
  assert.equal(context.dailyMaybeAutoAssign(true),courts);
  assert.equal(new Set(run('_dailyMatches').flatMap(ids)).size,levels.length);
}
console.log('PASS local queue, protected games, handoff, redraw, reservations, 25-minute priority, held games and precision.');

// Independently enumerate legal groups of four, then partition by remaining grades.
const legal=(a,b,c,d)=>{
  const left=Math.abs(a-b),right=Math.abs(c-d),raw=a+b-c-d;
  return left<3&&right<3&&Math.abs(left-right)<=1.5&&Math.abs(raw)<=2&&
    Math.abs(raw-0.35*(left-right))<=2+1e-9;
};
const possible=new Map();
function canFill(levels){
  if(!levels.length)return true;
  const key=levels.join('');
  if(possible.has(key))return possible.get(key);
  const [a,...others]=levels;
  for(let i=0;i<others.length-2;i++)for(let j=i+1;j<others.length-1;j++)for(let k=j+1;k<others.length;k++){
    const b=others[i],c=others[j],d=others[k];
    if(!legal(a,b,c,d)&&!legal(a,c,b,d)&&!legal(a,d,b,c))continue;
    if(!canFill(others.filter((_,n)=>n!==i&&n!==j&&n!==k)))continue;
    possible.set(key,true);
    return true;
  }
  possible.set(key,false);
  return false;
}
function enumerate(courts,expected){
  let total=0,filled=0;
  function visit(levels=[],from=2){
    if(levels.length<courts*4){
      for(let next=from;next<=6;next++)visit([...levels,next],next);
      return;
    }
    const feasible=canFill(levels);
    for(const order of [levels,levels.slice().reverse()]){
      const players=reset(order,courts);
      const rows=context.fill();
      assert.equal(rows.length===courts,feasible,'fill '+order.join(''));
      assert.equal(new Set(rows.flatMap(ids)).size,4*rows.length,'unique players');
      for(const row of rows)assert.ok(legal(...ids(row).map(id=>players.find(p=>p.id===id).level)));
      total++;
      if(rows.length===courts)filled++;
    }
  }
  visit();
  assert.deepEqual([total,filled],expected);
  console.log('PASS local',courts,'courts,',total,'orders, filled all',filled,'feasible rosters.');
}
enumerate(2,[990,554]);
if(process.env.MINTON_EXHAUSTIVE_COURTS==='1')enumerate(3,[3640,2374]);

// Match the server's two-court planning without changing published players.
{
  const players=reset('44444444',2);
  const ratings=[5,6.5,4.5,5.5,4.5,5.5,4,5.5];
  players.forEach((p,i)=>p.skillRating=ratings[i]);
  const rows=context.fill();
  assert.equal(rows.length,2);
  assert.equal(new Set(rows.flatMap(ids)).size,8);
  for(const q of rows){
    const byId=id=>players.find(p=>p.id===id);
    const b=context._dailyPairBalance(q.team1.map(byId),q.team2.map(byId));
    assert.ok(b.adjustedDiff<=0.03&&b.rawDiff<=0.5&&!q.flexible);
  }
  const fixed={id:'first',team1:['P3','P4'],team2:['P5','P6']};
  reset('44444444',2,{queue:[fixed]}).forEach((p,i)=>p.skillRating=ratings[i]);
  assert.equal(context.fill()[0].id,'first');
}
{
  const ratings=[4,4,4,4,3.25,3.25,4.75,4.75];
  const reservations=[0,1,2,3].map(i=>({id:'pair'+i,mode:'pair',team1:['P'+(2*i+1),'P'+(2*i+2)],createdAt:now-100+i}));
  const draw=courts=>{
    reset('44444444',courts,{reservations}).forEach((p,i)=>p.skillRating=ratings[i]);
    return context.fill();
  };
  const rows=draw(2);
  assert.equal(rows.length,2,'assign opponents for both courts');
  assert.equal(new Set(rows.flatMap(ids)).size,8);
  for(const q of rows){
    assert.deepEqual([...q.team1],reservations.find(r=>r.id===q.reservationId).team1);
    assert.deepEqual([...q.team2],reservations.find(r=>r.id===q.partnerReservationId).team1);
  }
  assert.equal(draw(1)[0].partnerReservationId,'pair1');
}
