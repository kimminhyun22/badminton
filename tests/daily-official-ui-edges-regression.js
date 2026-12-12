'use strict';
// Run the real member-page senders without booting Firebase. The fixture never leaves this process.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {issueOfficialGrant}=require('../functions/daily-official-engine');
const {applyCommandTransaction}=require('../functions/daily-official-command');
const html=fs.readFileSync(path.join(__dirname,'../checkin.html'),'utf8');
const script=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]).find(s=>s.includes('function renderEvent('));
assert.ok(script.includes('\nboot();'));
const sid='LOCALCOURT',secret='local-only-daily-edges-test-fixture',now=Date.now();
function page(actor,session){
  const ctx=vm.createContext({
    document:{body:{},getElementById:()=>null},navigator:{userAgent:''},location:{search:''},
    MutationObserver:class {observe(){}},URLSearchParams,requestAnimationFrame(){},setTimeout(){},
    DailyCourtFinishGuard:{create:()=>({observe(){},label:()=>'',begin:()=>true,settle(){}})},
    actor,fixture:structuredClone(session),commands:[],notices:[],questions:[],confirm:s=>{ctx.questions.push(s);return true;}
  });
  const run=s=>vm.runInContext(s,ctx);
  run(script.slice(0,script.lastIndexOf('\nboot();')));
  run(`session=fixture;checkinId='${sid}';getLastSent=()=>({playerId:actor});
    render=()=>{};toast=msg=>notices.push(msg);refreshOfficialConnection=()=>{};
    setLastComplete=()=>{};clearLastComplete=()=>{};
    const actualPush=pushOfficialRequest;
    pushOfficialRequest=async command=>{commands.push(command);return true;};`);
  return {ctx,run};
}

function prepare(){
  const players=Array.from({length:12},(_,i)=>({
    id:'p'+(i+1),name:'가명'+(i+1),gender:'M',level:4,grade:'C',ageGroup:'40대',
    status:'wait',currentMatchId:'',joinedAt:now,waitFrom:now,games:0,isClubOfficial:i>=10
  }));
  return {
    officialClaims:Object.fromEntries(['p11','p12'].map(id=>[id,{officialPlayerId:id,expiresAt:now+60000}])),
    session:{serverSessionId:sid,serverRevision:0,commandProtocol:2,expiresAt:now+60000,
      capabilities:{officialOpsServerV2:true,officialAutoHandoffV1:true,officialOperationStartV1:true},
      event:{courts:2,operationStarted:false,active:[],next:[],expected:[],queuePolicy:{auto:false,official:0}},
      players,reservations:[]}
  };
}
let sequence=0;
function submit(root,cmd){
  const pid=cmd.actorPlayerId,operationId='uiedge_'+(++sequence);
  const grant=issueOfficialGrant({v:1,sid,pid,cid:pid,iat:now-5000,exp:now+60000},secret);
  const storedCommand={...cmd,commandProtocol:2,operationId};
  const result=applyCommandTransaction(root,{storedCommand,engineCommand:{...storedCommand,officialGrantToken:grant},
    operationId,clientId:pid,payloadHash:operationId,grantPlayerId:pid,now:now+100*sequence,checkinId:sid,grantSecret:secret});
  assert.equal(result.action,'commit',result.failureMessage);
  return result.terminal;
}
async function picks(page,ids){
  for(const id of ids)await page.ctx.pickOfficialReplaceCandidate(id);
}
async function exercise(){
  const root=prepare(),one=page('p11',root.session),two=page('p12',root.session);
  one.ctx.openOfficialCourtCompose('p11',1);
  two.ctx.openOfficialCourtCompose('p12',2);
  await picks(one,['p1','p2','p3','p4']);
  assert.equal(submit(root,one.ctx.commands[0]).status,'applied');
  // A remote update reaches an already opened sheet. The now-occupied candidate must not be submitted.
  two.ctx.fixture=structuredClone(root.session);
  two.run('session=fixture');
  await picks(two,['p1','p5','p6','p7']);
  assert.equal(two.ctx.commands.length,0);
  assert.match(two.ctx.notices.at(-1),/바뀌었습니다/);
  two.ctx.openOfficialCourtCompose('p12',2);
  assert.equal(two.run("_officialReplaceCtx.players.some(p=>p.id==='p1')"),false);
  assert.equal(two.run("officialQueueCandidatePool([]).some(p=>p.id==='p1'&&p.playing)"),true);
  await picks(two,['p5','p6','p7','p8']);
  assert.equal(submit(root,two.ctx.commands[0]).status,'applied');
  const a=page('p11',root.session),b=page('p12',root.session);
  const [first,second]=root.session.event.active;
  a.ctx.openOfficialActiveReplace('p11',first.id,'p1');
  b.ctx.openOfficialActiveReplace('p12',second.id,'p5');
  await picks(a,['p9']);
  await picks(b,['p9']);
  assert.equal(a.ctx.commands[0].expectedInMatchId,'');
  assert.equal(submit(root,a.ctx.commands[0]).status,'applied');
  assert.equal(submit(root,b.ctx.commands[0]).status,'rejected','두 번째 단순 교체가 맞교환으로 바뀌면 안 됩니다.');
  assert.ok(root.session.event.active[1].playerIds.includes('p5'));
  const fresh=page('p12',root.session);
  fresh.ctx.openOfficialActiveReplace('p12',second.id,'p5');
  await picks(fresh,['p9']);
  assert.equal(fresh.ctx.commands[0].expectedInMatchId,first.id);
  assert.match(fresh.ctx.questions.at(-1),/맞교환/);
  assert.equal(submit(root,fresh.ctx.commands[0]).serverResult.activeReplace.mode,'swap');

  const {ctx,run}=page('s1',null);
  run('session=sampleSession()');
  ctx.openOfficialQueueReplace('s1','dq1','s13');
  await ctx.pickOfficialReplaceCandidate('s5');
  assert.equal(ctx.commands.at(-1).expectedInMatchId,'dm2');
  ctx.openOfficialQueueReplace('s1','dq1','s13');
  await ctx.pickOfficialReplaceCandidate('s21');
  assert.equal(ctx.commands.at(-1).expectedInMatchId,'');
  ctx.openOfficialQueueCompose('s1');
  ctx.confirm=s=>{ctx.questions.push(s);return false;};
  await picks({ctx},['s17','s18','s19','s20']);
  assert.match(ctx.questions.at(-1),/같은 네 명이 이미 2순위/);
  ctx.confirm=()=>true;
  run(`session.reservations=['r1','r2','r3'].map(id=>({id,mode:'pair',team1:['a','b']}));
    Object.assign(session.event.next[0],{reservationId:'r1',partnerReservationId:'r2'});`);
  assert.equal(run("officialPendingPairs().map(r=>r.id).join(',')"),'r3');
  run(`Object.assign(session.event.next[0],{manualComposed:true,partnerReservationLabel:'짝 2',cueState:'free',targetCourt:4});
    session.capabilities.officialQueueYieldOneStepV1=true;`);
  for(const send of [ctx.sendOfficialQueueEnter,ctx.sendOfficialQueueYield]){
    const before=ctx.commands.length;
    await send('s1','dq1');
    assert.equal(ctx.commands.length,before+1);
    const request=ctx.commands.at(-1);
    assert.equal(request.queuePartnerReservationId,'r2');
    assert.equal(request.queuePartnerReservationLabel,'짝 2');
    assert.equal(request.queueManualComposed,true);
  }
  run('session.event.next[0].manualComposed=false;');
  run(`session.event.courts=1;session.event.next[0].restPass={officialHold:true};`);
  assert.equal(run("eventNextList().map(q=>q.idx).join(',')"),'1,2','보류한 대진과 다른 정상 대진이 함께 보여야 합니다.');
  run('session.event.next[0].restPass=false;session.event.next[1].redrawKeptAtTarget=1;');
  assert.equal(ctx.eventNextList().length,2);
  run("session.event.courts=2;session.event.next.unshift({queueId:'first'});");
  assert.equal(ctx.eventNextList().length,3,'코트 증설로 보존된 대진이 사라지면 안 됩니다.');
  run(`session=sampleSession();pushOfficialRequest=actualPush;location.search='?sample=1';`);
  assert.match(ctx.officialCompletedLogHtml(),/완료 4경기/);
  await ctx.sendOfficialQueueHold('s1','dq2');
  await ctx.sendOfficialQueueMove('s1','dq2',-1);
  assert.equal(run("eventNextList().map(q=>q.queueId).join(',')"),'dq2,dq1');
  assert.equal(ctx.queueById('dq2').restPass.officialHold,true);
  assert.equal(ctx.queueById('dq1').targetCourt,4);
  await ctx.sendOfficialQueueResume('s1','dq2');
  assert.equal(ctx.queueById('dq2').targetCourt,4);
  assert.equal(ctx.queueById('dq1').targetMatchId,'dm1');
  await ctx.sendOfficialCourtComplete('s1','dm1');
  assert.equal(run('session.completedLog.length'),5);
  assert.equal(run('session.event.completed'),5);
  assert.match(ctx.officialCompletedLogHtml(),/완료 5경기/);
  assert.equal(run("session.event.active.find(m=>m.court===1).playerIds.join(',')"),'s13,s14,s15,s16');
  await ctx.sendOfficialCourtUndo('s1',run('sampleUndo.token'),'court-complete');
  assert.equal(run('session.completedLog.length'),4);
  run("session.event.completed=90");
  assert.match(ctx.officialCompletedLogHtml(),/완료 90경기 · 기록 4건/);
  run(`session=sampleSession();location.search='';db={};officialServerReady=()=>true;operatorConnected=()=>true;
    firebase={functions:()=>({httpsCallable:()=>async()=>({data:{status:'applied',serverResult:{queueRegenerate:{unchanged:true}}}})})};`);
  await ctx.sendOfficialQueueRegenerate('s1','dq1');
  assert.match(ctx.notices.at(-1),/기존 대진과 순서를 유지/);
  console.log('PASS daily official court registration, substitution race, held queue, duplicate rank, partner reservations, demo handoff, completion log and regenerate feedback');
}
exercise().catch(error=>{console.error(error);process.exitCode=1;});
