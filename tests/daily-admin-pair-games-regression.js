'use strict';
// Offline only. Exercise the real local queue, start, swap, completion, undo and admin publication.
const a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const storage={getItem:()=>null,setItem(){},removeItem(){}};
const ctx=vm.createContext({
  window:{addEventListener(){}},localStorage:storage,sessionStorage:storage,navigator:{},
  document:{getElementById:id=>id==='dailyCourts'?{value:'1'}:null,addEventListener(){},querySelectorAll:()=>[]},
  alert:msg=>{throw Error(msg);},confirm:()=>true,_fbDb:null,sent:[]
});
const run=code=>vm.runInContext(code,ctx);
for(const file of ['js/storage.js','functions/daily-wait-priority.js','js/match-quality.js','js/daily.js']){
  run(fs.readFileSync(path.join(__dirname,'..',file),'utf8'));
}
run(`
  dailySave=dailyRender=dailyMaybeAutoAssign=()=>{};
  _dailyNow=()=>1800000000000;
  _dailySendAdminCommand=async cmd=>{sent.push(cmd);return {ok:true}};
  function reset(count=4){
    _dailyCheckinId=null;_dailyOperationStarted=true;_dailyOperationStartedAt=_dailyNow()-60000;
    _dailyPlayers=Array.from({length:count},(_,i)=>({id:'p'+i,name:'선수'+i,gender:'M',grade:'C',status:'wait',
      level:4,games:0,waitFrom:_dailyOperationStartedAt,partnerCount:{},opponentCount:{}}));
    _dailyQueue=[];_dailyReservations=[];_dailyMatches=[];_dailyWaveStarts=0;_dailyMarkFourCacheDirty();
  }
  function book(n=3,offset=0){_dailyPairSelectId='p'+offset;return dailyConfirmPair('p'+(offset+1),n);}
  function start(){
    dailyEnsureQueue();
    if(!dailyStartQueueItem(_dailyQueue[0].id,{silent:true,court:1}))throw Error('start failed');
    return _dailyMatches.at(-1).id;
  }
  function end(id){return dailyCompleteMatch(id,null,{syncReplay:true,awaitOfficialEntry:true,undoToken:'test'});}
`);
const remaining=()=>run('_dailyReservations.map(r=>r.remainingGames).join()');
async function test(){
  ctx.reset();run("_dailyCheckinId='fixture'");
  for(const n of [1,2,3])a.equal(await ctx.book(n),true);
  a.deepEqual(ctx.sent.map(cmd=>cmd.pairGames),[undefined,2,3]);
  a(ctx.sent.every(cmd=>cmd.type==='official-partner-reservation'));
  ctx.reset();
  a.equal(run("_dailyRegisterReservationRequest({source:'club-official-reservation',mode:'pair',team1:['p0','p1'],pairGames:2,key:'op'},{official:true})"),true);
  const row=run('_dailyCheckinPayload().reservations[0]');
  a.equal(row.label,'선수0·선수1 같은 편 · 2게임 남음');
  a.equal(row.pairGames,2);a.equal(row.remainingGames,2);
  ctx.reset();await ctx.book(1);ctx.start();a.equal(run('_dailyReservations.length'),0);
  ctx.reset();await ctx.book();await ctx.book(2,2);
  let id=ctx.start();a.equal(remaining(),'3,2');
  a.equal(run('_dailyCheckinPayload().reservations.every(r=>!r.ready&&r.statusText==="경기 중")'),true);
  a.equal(run('_dailyApplyMatchCancel(_dailyMatches[0])'),true);a.equal(remaining(),'3,2');
  id=ctx.start();a(ctx.end(id));a(!ctx.end(id));a.equal(remaining(),'2,1');
  a(ctx.dailyUndoMemberComplete('test',true));a.equal(remaining(),'3,2');
  a(ctx.end(id));a(ctx.end(ctx.start()));a.equal(remaining(),'1');
  a(ctx.end(ctx.start()));a.equal(run('_dailyReservations.length'),0);
  ctx.reset(5);await ctx.book(2);
  id=ctx.start();
  a(run("_dailyApplyActiveReplaceLocal(_dailyMatches[0],'p0',_dailyPlayers.find(p=>!p.currentMatchId).id,_dailyNow())"));
  a(ctx.end(id));a.equal(remaining(),'2');
  await ctx.dailySetStatus('p0','rest');a.equal(remaining(),'2');
  await ctx.dailySetStatus('p0','wait');a.equal(remaining(),'2');
  id=ctx.start();await ctx.dailySetStatus('p0','rest');a(ctx.end(id));a.equal(remaining(),'1');
  await ctx.dailySetStatus('p0','done');a.equal(run('_dailyReservations.length'),0);
  ctx.reset();await ctx.book();ctx.start();
  await ctx.dailyDeleteReservation(run('_dailyReservations[0].id'));
  a(run('_dailyApplyMatchCancel(_dailyMatches[0])'));a.equal(run('_dailyReservations.length'),0);
  console.log('PASS admin partner bookings 1/2/3, publication, two pairs, cancel, undo, swap, break and departure');
}
test().catch(err=>{console.error(err);process.exitCode=1;});
