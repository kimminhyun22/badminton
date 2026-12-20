'use strict';
// Run the officer picker, field command form and request builders without network or live data.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
const html=read('checkin.html');
const inline=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]).find(code=>code.includes('function renderEvent('));
const field=read('js/field-desk.js'),{plan}=require('../js/field-desk');
const noop=()=>{};
class Element{
  constructor(){this.classList={add:noop,remove:noop};this.events={};this.value='';this.dataset={};}
  addEventListener(k,fn){this.events[k]=fn;}
  querySelectorAll(){return [];}
  contains(){return false;}
  closest(){return this;}
  focus(){} blur(){} setAttribute(){} replaceChildren(){} scrollIntoView(){}
  showModal(){this.open=true;}
  close(){this.open=false;this.events.close?.();}
}
function fixture(){
  const nodes={},el=k=>nodes[k]??=new Element();
  const calls=[],notices=[],questions=[];
  const ctx=vm.createContext({
    document:{body:el('body'),getElementById:el,addEventListener:noop,querySelector:()=>null,querySelectorAll:()=>[]},
    navigator:{onLine:true,userAgent:''},location:{search:'',hash:''},URLSearchParams,
    MutationObserver:class{observe(){}},setTimeout:noop,requestAnimationFrame:noop,
    setInterval:noop,addEventListener:noop,queueMicrotask,notices,
    approved:true,confirm:msg=>{questions.push(msg);return ctx.approved;},
    VoiceDesk:{mount:()=>({checkInput:noop,setWriting:noop,forget:noop,cancel:noop,remember:noop,
      listening:noop,preservesInput:noop,draft:noop,check:noop,
      operation(){throw Error('경기 수를 잃는 단건 해석 경로로 보내면 안 됩니다.');}})},
    firebase:{functions:()=>({httpsCallable:()=>async({command})=>{
      calls.push(JSON.parse(JSON.stringify(command)));
      const count=command.pairGames;
      return {data:{status:'applied',serverResult:ctx.legacy?{}:{pairGames:count,remainingGames:count}}};
    }})}
  });
  ctx.window=ctx;
  const run=src=>vm.runInContext(src,ctx);
  run(inline.slice(0,inline.lastIndexOf('\nboot();')));
  run(`db={};checkinId='DLOCAL23';session=sampleSession();officialGrantToken='temporary';
    session.players[20].name='한가이';session.players[21].name='송다랑';
    session.serverSessionId=checkinId;session.capabilities.officialOpsServerV2=true;session.commandProtocol=2;
    getLastSent=()=>({playerId:'s1'});render=refreshOfficialConnection=()=>{};toast=msg=>notices.push(msg);`);
  run(field);ctx.fieldDeskConnection(true);
  const pick=async()=>{
    ctx.openOfficialQueueCompose('s1');
    for(const id of ['s21','s22'])await ctx._officialComposeToggle(id);
    return el('replacePickerFoot');
  };
  const type=async text=>{
    if(!el('fieldDialog').open)el('fieldCommand').onclick();
    const input=el('fieldInput');
    input.value=text;input.events.input();
    await el('fieldForm').onsubmit({preventDefault:noop});
    return el('fieldError').textContent;
  };
  return {ctx,run,pick,type,calls,questions,notices};
}
(async()=>{
  const {ctx,run,pick,type,calls,questions,notices}=fixture();
  const foot=await pick();
  assert.equal((foot.innerHTML.match(/aria-pressed=/g)||[]).length,3);
  assert.match(foot.innerHTML,/aria-pressed="true"[^>]*>1게임/);
  await ctx.submitOfficialComposePair();
  assert.equal(calls.length,1);assert.equal(calls[0].type,'official-partner-reservation');
  assert(!('pairGames' in calls[0]));assert.equal(run('_officialReplaceCtx'),null);
  await pick();ctx.setOfficialPairGames(3);
  assert.match(foot.innerHTML,/상대 자동 매칭/);assert.match(foot.innerHTML,/완료 시 1회씩 차감/);
  ctx.approved=false;await ctx.submitOfficialComposePair();
  assert.equal(calls.length,1);assert.equal(run('_officialReplaceCtx.pairGames'),3);
  assert.match(questions.at(-1),/한가이 · 송다랑 같은 편 3게임/);
  ctx.approved=true;await Promise.all([ctx.submitOfficialComposePair(),ctx.submitOfficialComposePair()]);
  assert.equal(calls.length,2);assert.equal(calls[1].pairGames,3);assert.deepEqual(calls[1].playerIds,['s21','s22']);
  await pick();ctx.setOfficialPairGames(3);await ctx._officialComposeToggle('s22');await ctx._officialComposeToggle('s22');
  assert.equal(run('_officialReplaceCtx.pairGames'),1);
  ctx.setOfficialPairGames(2);await ctx._officialComposeToggle('s16');await ctx._officialComposeToggle('s17');
  assert.equal(calls.at(-1).type,'official-queue-add');assert(!('pairGames' in calls.at(-1)));
  ctx.legacy=true;await pick();ctx.setOfficialPairGames(2);await ctx.submitOfficialComposePair();
  assert.equal(calls.length,4);assert.match(notices.at(-1),/서버 버전.*다시 누르지/);
  ctx.legacy=false;
  assert.equal(await type('가이 다랑 3게임 예약'),'');
  assert.equal(calls.at(-1).pairGames,3);assert.match(questions.at(-1),/한가이 · 송다랑.*3게임/);
  assert.equal(await type('한가이랑 송다랑 같은 편 두 경기 예약해 줘'),'');
  assert.equal(calls.at(-1).pairGames,2);
  assert.match(await type('한가이 송다랑 4게임 예약'),/1~3게임/);
  assert.match(await type('한가이 가이 2게임 예약'),/서로 다른/);
  assert.equal(calls.length,6);
  const state={actor:{id:'officer'}};
  const players=run('session.players');
  assert.throws(()=>plan('가이 다랑 2게임 예약',state,[...players,{id:'other',name:'오가이'}]),/동명이인/);
  assert.equal(plan('한가이 송다랑 3게임 예약',state,players).pairGames,3);
  run(`session.reservations=[
      {id:'single',mode:'pair',team1:['s13','s14']},
      {id:'multi',mode:'pair',team1:['s15','s16'],label:'가상선수들 같은 편 · 2게임 남음',pairGames:3,remainingGames:2}
    ];Object.assign(session.event.next[0],{reservationId:'single',partnerReservationId:'multi'});`);
  assert.equal(run("officialPendingPairs().map(r=>r.id).join(',')"),'multi');
  const pending=ctx.officialPendingPairsHtml('s1','');
  assert.match(pending,/3게임 중 2게임 남음/);assert.match(pending,/잔여 취소/);
  assert.equal((pending.match(/2게임 남음/g)||[]).length,1);
  run("delete session.event.next[0].partnerReservationId;session.event.active[0].partnerReservationId='multi'");
  assert.match(ctx.officialPendingPairsHtml('s1',''),/진행 중 포함/);
  await ctx.sendOfficialPartnerCancel('s1','multi');
  assert.match(questions.at(-1),/진행 중인 경기는 유지/);
  assert.equal(calls.at(-1).type,'official-partner-cancel');assert.deepEqual(calls.at(-1).expectedPlayerIds,['s15','s16']);
  run('session.reservations[1].remainingGames=0');
  assert.equal(ctx.officialPendingPairsHtml('s1',''),'');
  console.log('PASS 고정 파트너 1·2·3게임, 중복 탭, 4인 대진, 단축 이름/동명이인, 미지원 서버 경고, 대기·진행 중 잔여 취소');
})().catch(error=>{console.error(error);process.exitCode=1;});
