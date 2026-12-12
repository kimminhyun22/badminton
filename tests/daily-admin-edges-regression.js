'use strict';
// Exercise the full admin script in memory, including the real request dispatcher and public event serializer.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=process.env.MINTON_ADMIN_EDGES_ROOT||path.join(__dirname,'..');
const admin=new vm.Script(fs.readFileSync(path.join(root,'js/daily.js'),'utf8'),{filename:'js/daily.js'});
function screen(){
  const browser=vm.createContext({
    window:{addEventListener(){}},navigator:{},document:{getElementById:()=>null,querySelectorAll:()=>[]},
    _fbDb:null,sent:[],messages:[],confirm:()=>true,console
  });
  admin.runInContext(browser);
  const run=code=>vm.runInContext(code,browser);
  run(`
    dailySave=dailyRender=dailyMaybeAutoAssign=()=>{};
    alert=message=>messages.push(message);
    _dailyNow=()=>100000;
    _dailyCourtCount=()=>1;
    _dailyOperationStarted=true;
    _dailyOperationStartedAt=1;
    _dailyQueueTarget=()=>1;
    _dailyPlayers=Array.from({length:20},(_,i)=>({
      id:'p'+i,name:'선수'+i,gender:'M',grade:'C',level:3,status:'wait',games:0,waitFrom:10,
      partnerCount:{},opponentCount:{},lastStatusAt:1
    }));
    function row(n,extra={}){
      const ids=_dailyPlayers.slice(4*n,4*n+4).map(p=>p.id);
      return {queueId:'q'+n,t1Ids:ids.slice(0,2),t2Ids:ids.slice(2),type:'남복',...extra};
    }
    function replay(command){
      _dailyCheckinRequests=[{serverAppliedAt:1000,operationId:'op'+(_dailyServerRevision+1),
        serverRevision:_dailyServerRevision+1,...command}];
      dailyProcessCheckinRequests();
      if(_dailyServerReconcileError)throw new Error(_dailyServerReconcileError);
    }
    _dailySendAdminCommand=async command=>{
      sent.push(command);
      return {ok:true,receipt:{serverResult:{queueRegenerate:{unchanged:true}}}};
    };
  `);
  return run;
}
function queueSync(){
  const run=screen();
  run(`
    const hold={officialHold:true,at:7};
    const next=[row(0,{restPass:hold}),row(1),row(2,{manualComposed:true}),row(3,{redrawKeptAtTarget:1}),row(4)];
    replay({type:'official-queue-hold',queueId:'q0',serverResult:{queueSync:{nextTarget:1,next}}});
  `);
  assert.equal(run('_dailyServerRevision'),1);
  assert.equal(run('_dailyPublicEvent().next.map(q=>q.queueId).join()'),'q0,q1,q2,q3');
  assert.equal(run('_dailyPublicEvent().next[0].restPass.officialHold'),true);
  run(`_dailyClearQueueRestPasses('match-complete');dailyEnsureQueue();`);
  assert.equal(run('_dailyPublicEvent().next.map(q=>q.queueId).join()'),'q0,q1,q2,q3');
  assert.equal(run('_dailyQueue[0].restPass.officialHold'),true);
  run(`
    _dailyReservations=[{id:'r',team1:['p4','p5']}];
    replay({type:'official-queue-replace',queueId:'q0',inPlayerId:'p4',outPlayerId:'p0',serverResult:{
      replacedInId:'p4',queueSync:{nextTarget:1,next:[
        row(0,{restPass:hold,manualComposed:true,t1Ids:['p4','p1']}),row(1,{t1Ids:['p0','p5']})
      ]}
    }});
  `);
  assert.equal(run('_dailyQueue.map(q=>q.team1[0]).join()'),'p4,p0');
  assert.equal(run('new Set(_dailyQueue.flatMap(_dailyQueueIds)).size'),8);
  assert.equal(run('_dailyReservations.length'),0);
  console.log('PASS admin holds, ready replacement, retained rows and designated replacement sync');
}
async function reorderAndRegenerate(){
  const run=screen();
  run(`_dailyQueue=[row(0),row(1),row(2,{restPass:{officialHold:true}})].map(_dailyQueueFromServerSyncItem);
    _dailyQueueTarget=()=>2;`);
  await run('_dailySendQueueYield(2,_dailyQueue[2],1)');
  assert.equal(run("sent[0].allowFreeMove"),true);
  run("replay(sent[0])");
  assert.equal(run('_dailyQueue.map(q=>q.id).join()'),'q2,q0,q1');
  assert.equal(run('_dailyQueue[0].yieldedSteps'),2);
  assert.equal(run('_dailyApplyQueueYield("p8","q2","member",{strict:true,targetQueueIndex:3}).ok'),false);
  assert.equal(run('_dailyApplyQueueYield("p8","q2","member",{strict:true,targetQueueIndex:2,clearRestPass:true}).ok'),true);
  assert.equal(run('_dailyQueue[1].restPass.officialHold'),true);
  run(`_dailyCheckinId='s';
    const prior=_dailyQueue[1];
    replay({type:'official-queue-regenerate',queueId:'q2',serverResult:{queueRegenerate:{unchanged:true}}});`);
  assert.equal(run('_dailyQueue[1]===prior'),true);
  await run('dailyRegenerateQueueItem("q2")');
  assert.match(run('messages.at(-1)'),/기존 대진을 유지/);
  run(`_dailyCheckinId=null;_dailyBuildQueueItem=(_,opts)=>opts.avoidLineup===prior?null:_dailyQueue[0];`);
  await run('dailyRegenerateQueueItem("q2")');
  assert.equal(run('_dailyQueue[1]===prior'),true);
  run('_dailyBuildQueueItem=()=>_dailyQueueFromServerSyncItem(row(4))');
  await run('dailyRegenerateQueueItem("q2")');
  assert.equal(run('_dailyQueue[1].id'),'q4');
  assert.equal(run('_dailyQueue[1].restPass.officialHold'),true);
  console.log('PASS admin drag, one-step yield, unchanged regenerate feedback and hold retention');
}
async function matchChanges(){
  const run=screen();
  run(`
    _dailyPlayer('p1').gender=_dailyPlayer('p3').gender=_dailyPlayer('p4').gender='F';
    function manual(id,court,playerIds){
      return _dailyApplyAdminOperation({type:'official-manual-match',serverAppliedAt:100,serverResult:{
        manualMatch:{matchId:id,court,playerIds,transition:true}
      }});
    }
  `);
  assert(run("manual('m1',1,['p0','p1','p2','p3'])"));
  assert.equal(run('_dailyMatches[0].type'),'혼복');
  assert.equal(run("manual('collision',2,['p0','p5','p6','p7'])"),false);
  assert(run("manual('m2',2,['p4','p5','p6','p7'])"));
  run(`_dailyMatches[0].autoHandoffAt=99;
    _dailyCheckinId='s';
    _dailyChooseReplacement=async (_,list)=>list.find(c=>c.player.id==='p4');`);
  await run("dailyPickActiveReplacement('m1','team1',0)");
  assert.equal(run("sent.at(-1).expectedInMatchId"),'m2');
  run("_dailyChooseReplacement=async (_,list)=>list.find(c=>c.player.id==='p8')");
  await run("dailyPickActiveReplacement('m1','team1',0)");
  assert.equal(run("sent.at(-1).expectedInMatchId"),'');
  run("_dailyQueue=[_dailyQueueFromServerSyncItem(row(3))]");
  await run("dailyEditQueuePlayer('q3','team1',0,'p8')");
  assert.equal(run("sent.at(-1).type"),'official-queue-replace');
  assert.equal(run("sent.at(-1).expectedInMatchId"),'');
  run(`replay({...sent[0],serverResult:{activeReplace:{matchId:'m1',otherMatchId:'m2',mode:'swap',outId:'p0',inId:'p4'}}});`);
  assert.equal(run('_dailyMatches.map(m=>m.type).join()'),'예외,남복');
  assert.equal(run('_dailyMatches[0].autoHandoffAt'),undefined);
  assert(run("_dailyApplyActiveReplaceLocal(_dailyMatches[0],'p4','p8',222)"));
  run("_dailyMatches[0].type='자율'");
  assert(run("dailyCompleteMatch('m1',null,{syncReplay:true,awaitOfficialEntry:true,operationAt:3000})"));
  assert.equal(run('_dailyMatches[0].type'),'혼복');
  assert(run('_dailyMatchPlayers(_dailyMatches[0]).every(p=>p.games===1&&p.mixedGames===1&&p.typeTrackedGames===1)'));
  assert.equal(run("_dailyPlayer('p4').games"),0);
  assert.equal(run("_dailyPlayer('p0').games"),0);
  console.log('PASS manual match and collision guard, incoming match IDs, swap types and final mixed game counters');
}
function reservations(){
  const run=screen();
  run(`
    const a={id:'a',team1:['p0','p1'],mode:'pair',label:'같은 편 1'};
    const b={id:'b',team1:['p2','p3'],mode:'pair',label:'같은 편 2'};
    _dailyReservations=[a,b];
    const queue=row(0,{reservationId:a.id,reservationLabel:a.label,reservationMode:'pair',
      partnerReservationId:b.id,partnerReservationLabel:b.label});
    const auto={court:1,matchId:'m',queueId:'q0',startedAt:100,queue,reservation:a,partnerReservation:b};
    const command={type:'official-court-complete',serverAppliedAt:100,serverResult:{autoEnter:auto}};
  `);
  assert(run('_dailyPrepareServerQueueRequest(command)'));
  assert.equal(run('_dailyPublicEvent().next[0].partnerReservationId'),'b');
  assert(run('_dailyStartServerAutoEnter(command)'));
  assert.equal(run('_dailyReservations.length'),0);
  assert.equal(run('_dailyPublicEvent().active[0].autoHandoffPartnerReservation.id'),'b');
  assert(run(`_dailyApplyAdminOperation({type:'official-court-cancel',serverAppliedAt:200,serverResult:{
    courtCancel:{matchId:'m',restoredReservations:[a,b]}}})`));
  assert.equal(run('_dailyReservations.map(r=>r.id).sort().join()'),'a,b');
  assert(run(`_dailyApplyAdminOperation({type:'official-queue-delete',serverAppliedAt:300,serverResult:{queueDelete:queue}})`));
  assert.equal(run('_dailyReservations.length'),0);
  assert.equal(run("dailyCompleteMatch('m',null,{syncReplay:true,awaitOfficialEntry:true,operationAt:400})"),false);
  console.log('PASS two partner reservations across server replay, publication, start, cancellation and deletion');
}
(async()=>{
  queueSync();
  await reorderAndRegenerate();
  await matchChanges();
  reservations();
})().catch(error=>{console.error(error);process.exitCode=1;});
