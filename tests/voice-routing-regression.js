'use strict';
const a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const src=f=>fs.readFileSync('js/'+f+'.js','utf8'),code=src('voice-desk');
const names=['청마루','청가람','홍하늘','홍나래'];
function setup(mode,source=code){
 const notice={},input={value:'',blur(){},addEventListener(k,f){this[k]=f;}},
 dialog={open:true,addEventListener(){},querySelector:k=>k==='[data-voice-status]'?notice:null};
 const ctx={document:{addEventListener(){}},addEventListener(){},setTimeout,clearTimeout};
 for(const text of [src('voice-intents'),src('voice-model'),source])vm.runInNewContext(text,ctx);
 const calls=[],drafts=[];
 let token='before';
 const desk=ctx.VoiceDesk.mount({mode,dialog,input,names:()=>names,scope:()=>token,reset(){},validate:()=>[],
  cloud:(text,valid,prior,task)=>new Promise(resolve=>calls.push({text,prior,valid,task,resolve})),
  review(){drafts.push(input.value);}});
 return {type(text){input.value=text;input.input();return desk.route();},calls,drafts,notice,input,desk,rotate(){token='after';}};
}
const tick=()=>new Promise(r=>setImmediate(r));
async function test(source){
 for(const mode of ['team','daily']){
  const page=setup(mode,source);
  const simple=mode==='team'?['1코트 청승','청마루 이겼어','청마루 지각','3번 청마루 대신 청가람 교체']:['청마루 청가람 예약','청마루 복귀','청마루 휴식','2코트 청마루 대신 청가람 교체'];
  for(const text of simple)a.equal(page.type(text),false,text);
  a.equal(page.calls.length,0);
  for(const text of ['1코트 청팀이 이겼어?','지금 누가 가장 적게 뛰었어?','청마루 몇 경기 남았어','다음 대진 알려줘','지금 점수']){
   const p=setup(mode,source);p.desk.remember('rest',[names[0]]);
   a(p.type(text));a(!p.desk.route());a.equal(p.calls.length,1);
   const call=p.calls[0];a.equal(call.task,'question',text);a.equal(call.prior.length,0);
   call.resolve({ok:true,answer:'완료 1경기',usage:{tier:'fast'}});await tick();
   a.match(p.notice.textContent,/GPT Fast.*\n완료 1경기/);a.equal(p.input.value,'');a.equal(p.drafts.length,0);
  }
  for(const scenario of ['line','edit','revision']){
   const p=setup(mode,source);a(p.type('1코트 청팀이 이겼어?'));
   if(scenario==='edit')p.type('청마루 휴식');
   if(scenario==='revision')p.rotate();
   p.calls[0].resolve({ok:true,...(scenario==='line'?{line:'청마루 휴식'}:{answer:'과거 대진'})});await tick();
   a.equal(p.drafts.length,0);a.doesNotMatch(p.notice.textContent,/과거 대진/);
  }
  const extra=mode==='team'?'전원 3게임 맞추기':'1순위 대기 대진 다시 짜기';
  for(const text of [extra,'청마루 청가람 대 홍하늘 홍나래 예약','청마루랑 청가람을 한 팀으로 해 주고 홍하늘이랑 홍나래는 상대편으로 짜 줘']){
    const p=setup(mode,source);a(p.type(text));a.equal(p.calls[0]?.task,'complex',text);
    p.calls[0].resolve({ok:true,line:extra});await tick();
    a.equal(p.drafts.length,1);a(!p.desk.route());a.equal(p.calls.length,1);
  }
  const x=setup(mode,source);a(x.type('청마루 전화번호 알려줘'));a.equal(x.calls.length,0);
 }
}
(async()=>{
 await test(code);
 for(const [key,value] of [["task==='question'||reply?.answer!==undefined","reply?.answer!==undefined"],["if(count>=4||","if(false||"],["task==='question'?[]:recent(token)","recent(token)"],["task!=='question'||!reply?.ok","true||!reply?.ok"]]){
   a(code.includes(key));
   const changed=code.replace(key,value);
   if(key.startsWith('if(count')){const q=setup('team',changed);a.equal(q.type('청마루 청가람 대 홍하늘 홍나래'),false);
    const actual=setup('team',code);a(actual.type('청마루 청가람 대 홍하늘 홍나래'));actual.calls[0].resolve({});continue;}
   await a.rejects(test(changed),a.AssertionError);
 }
 console.log('Local commands, GPT drafts, read-only questions, stale/edited responses, 4 mutations passed');
})().catch(err=>{console.error(err);process.exitCode=1;});
