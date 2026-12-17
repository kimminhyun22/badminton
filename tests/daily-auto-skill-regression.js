'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
const daily=read('js/daily.js');
const club={id:'test',name:'E2E클럽',members:Array.from({length:5},(_,i)=>({
  name:'E2E회원'+i,gender:'여',grade:'C',level:3,ageGroup:'40대',isClubOfficial:i===0
}))};
const player=i=>({...club.members[i],clubId:club.id,club:club.name});
const scores=[0,.1,2.1,undefined,4];
const remote={...club,members:club.members.map((m,i)=>({...m,skillRating:scores[i],isClubOfficial:!m.isClubOfficial}))};
const snapshot=()=>({uid:'e2e',docs:[{id:'doc',owner:'e2e',revision:1,club:remote}]});
function setup(code=daily){
  const storage={getItem:()=>null,setItem(){},removeItem(){}};
  const context=vm.createContext({
    localStorage:storage,sessionStorage:storage,window:{addEventListener(){}},navigator:{},
    alert(){},document:{getElementById:id=>id==='dailyCourts'?{value:'1'}:null,
      addEventListener(){},querySelectorAll:()=>[{checked:true,value:'1'}]},
    club:structuredClone(club),player
  });
  const run=text=>vm.runInContext(text,context);
  for(const file of ['js/storage.js','functions/daily-wait-priority.js','js/match-quality.js','js/auto-skill.js'])run(read(file));
  run(code);
  run(`
    rosters={clubs:[club]}; _dailyImportClubIdx=0;
    dailyRender=closeDailyImportModal=dailyMaybeAutoAssign=()=>{};
    dailySave=()=>{_dailyClientStateRevision++;};
    _dailyNow=()=>1800000000000;
  `);
  return {context,run,api:context.window.KokAutoSkill};
}
async function verifyRegistration(code){
  const {context,run,api}=setup(code);
  const hash=x=>context._dailyArrivalCandidatesHash([{...player(0),skillRating:x}]);
  assert.equal(new Set([null,0,-.7,.12].map(hash)).size,4);
  api.connect({ready(){},snapshot});
  await context.dailyApplyImageImportResult({clubId:club.id,members:[club.members[0],club.members[3]],
    guests:[{...player(4),isGuest:true}]});
  await context.importDailySelected();
  const rows=run('_dailyPlayers');
  assert.equal(rows[0].clubId,club.id);
  assert.equal(rows[0].skillRating,0,'capture must not treat zero as missing');
  assert.equal(rows[0].isClubOfficial,true);
  assert.equal(rows[1].skillRating,undefined);
  assert.equal(rows[2].skillRating,undefined,'guest must not inherit member rating');
  assert.equal(rows[3].skillRating,.1,'roster registration must include remote score');
  assert.equal(rows[3].isClubOfficial,false);
  assert.deepEqual(Array.from(rows,context.effLevel),[0,2,2,.1]);
  context._dailyApplyParticipantProfiles([player(2)]);
  assert.equal(run('_dailyPlayers[0].skillRating'),2.1);
  assert.deepEqual(context.club,club,'registration must leave original roster untouched');
}
async function verifyFirstDraw(code,expected=[0,.1,2.1,2]){
  const {context,run,api}=setup(code);
  context._dailyApplyParticipantProfiles([0,1,2,3].map(player));
  context.dailyEnsureQueue();
  assert.equal(run('_dailyQueue.length'),0,'no automatic lineup should preempt initial rating lookup');
  let release,calls=0;
  const scored={...remote,members:remote.members.map((m,i)=>i<3?{...m,skillRating:expected[i]}:m)};
  api.connect({snapshot:()=>({uid:'e2e',docs:[{id:'doc',owner:'e2e',revision:1,club:scored}]}),
    ready(){calls++;return new Promise(resolve=>{release=resolve;});}});
  const start=context.dailyFinishLiveTransition(true);
  assert.equal(run('_dailyOperationStarted'),false,'wait for pending ratings before first draw');
  await context.dailyFinishLiveTransition(true);
  assert.equal(calls,1);
  release();
  await start;
  const rows=run('_dailyPlayers');
  assert.deepEqual(Array.from(rows,context.effLevel),expected);
  const queue=run('_dailyQueue');
  assert.equal(queue.length,1);
  for(const side of ['team1','team2']){
    const sum=queue[0][side].reduce((n,id)=>n+expected[rows.findIndex(p=>p.id===id)],0);
    assert.equal(queue[0][side+'Level'],sum);
  }
  const payload=context._dailyCheckinPayload();
  assert.deepEqual(Array.from(payload.players,context.effLevel),expected);
  assert.equal(payload.players[0].skillRating,0);
  assert.equal(payload.players[0].isClubOfficial,true);
  assert.equal(payload.players[1].isClubOfficial,false);
  assert.equal(payload.players[3].skillRating,undefined);
  const before=run('JSON.stringify([_dailyPlayers,_dailyQueue])');
  context.saveRosters();
  assert.equal(context._dailyPrepareInitialRatings(),undefined);
  assert.equal(calls,1);
  assert.equal(run('JSON.stringify([_dailyPlayers,_dailyQueue])'),before);
}
(async()=>{
  await verifyRegistration(daily);
  await verifyFirstDraw(daily);
  // A partner gap of 3 excludes the equal-sum split for this roster.
  await verifyFirstDraw(daily,[0,1,3,2]);
  const manual=setup();
  manual.context._dailyApplyParticipantProfiles([0,1,2,3].map(player));
  manual.api.connect({snapshot,ready(){}});
  manual.run(`
    _dailyManualActiveDraft={mode:'transition',court:1,ids:_dailyPlayers.map(p=>p.id),registeredCount:0};
    dailyRenderManualActiveModal=()=>{};
  `);
  await manual.context.dailyConfirmManualActiveMatch();
  assert.deepEqual(Array.from(manual.run('_dailyPlayers'),manual.context.effLevel),[0,.1,2.1,2]);
  const game=manual.run('JSON.stringify(_dailyMatches[0])');
  assert.equal(JSON.parse(game).transitionStarted,true);
  manual.api.connect({snapshot,ready(){throw Error('must not refresh a registered court');}});
  await manual.context.dailyFinishLiveTransition(true);
  assert.equal(manual.run('JSON.stringify(_dailyMatches[0])'),game);
  const bracket=setup();
  bracket.api.connect({snapshot,ready(){}});
  bracket.run(`
    _directPlayers=[0,1,2,3].map(player);
    hideErr=hideWarn=_forcePersonalOnlyMode=setOperationPreset=_captureUndoSnapshot=()=>{};
    showErr=msg=>{throw Error(msg);};
    setTimeout=fn=>fn();
    generateMatches=rows=>{globalThis.inputs=rows;throw Error('bracket-input');};
    _autoSearchTries=()=>1;
    document.getElementById=id=>({value:id==='mixedDbl'?'0':'1',classList:{add(){},remove(){}}});
  `);
  assert.throws(()=>bracket.context.generate(),/bracket-input/);
  assert.deepEqual(Array.from(bracket.context.inputs,bracket.context.effLevel),[0,.1,2.1,2]);
  const publish=setup();
  publish.context._dailyApplyParticipantProfiles([0,1,2,3].map(player));
  publish.api.connect({snapshot,ready(){}});
  // Stop at the first link ID, before any server ownership or write logic.
  publish.run(`
    _fbInit=()=>true;
    dailyEnsureCheckinId=()=>{throw Error('mock-link-boundary');};
  `);
  await assert.rejects(publish.context.dailyPublishCheckinSession(true),/mock-link-boundary/);
  assert.deepEqual(Array.from(publish.run('_dailyPlayers'),publish.context.effLevel),[0,.1,2.1,2]);
  const {context,run,api}=setup();
  context._dailyApplyParticipantProfiles([0,1,2,3].map(player));
  let release;
  api.connect({snapshot,ready(){return new Promise(resolve=>{release=resolve;});}});
  run(`_fbInit=()=>true;dailyEnsureCheckinId=()=>{throw Error('stale link click after another tab created a link');};`);
  const otherTab=context.dailyPublishCheckinSession(true);
  run(`localStorage.getItem=key=>key===DAILY_CHECKIN_KEY?'DTEST':null;`);
  release();
  assert.equal(await otherTab,null);
  assert.equal(run('_dailyPlayers[0].skillRating'),undefined);
  run('localStorage.getItem=()=>null;');
  const stale=context.dailyFinishLiveTransition(true);
  run('_dailyPlayers=[];');
  release();
  await stale;
  assert.equal(run('_dailyOperationStarted'),false,'a stale click cannot start a different roster');
  context._dailyApplyParticipantProfiles([player(0)]);
  api.connect({snapshot,ready(){throw Error('must not refresh an existing session');}});
  for(const state of ["_dailyCheckinId='DTEST'","_dailyMatches=[{}]","_dailyQueue=[{manualComposed:true}]"]){
    run('_dailyCheckinId=null;_dailyMatches=[];_dailyQueue=[];'+state);
    assert.equal(context._dailyPrepareInitialRatings(),undefined);
  }
  const fallback=vm.runInNewContext(daily.split('let _currentRound=1;')[0]+';effLevel');
  assert.equal(fallback({...player(0),skillRating:0}),0);
  assert.equal(fallback(player(3)),2);
  await assert.rejects(verifyRegistration(daily.replace('players?.(scoped,clubs)','players?.(rows,clubs)')),assert.AssertionError);
  await assert.rejects(verifyFirstDraw(daily.replace('const next=api.players(before,rosters.clubs);','const next=before;')),assert.AssertionError);
  console.log('PASS daily skill: capture, selection, handoff, actual first draw, delayed/stale/duplicate clicks, frozen games, base and zero, mutations');
})().catch(error=>{console.error(error);process.exitCode=1;});
