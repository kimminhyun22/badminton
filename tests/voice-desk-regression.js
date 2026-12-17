'use strict';
const a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const read=f=>fs.readFileSync(f,'utf8');
const src=read('js/voice-desk.js');
const names=['청마루','청가람','청바다','홍하늘'];
const ctx=vm.createContext({setTimeout,clearTimeout});
for(const f of ['voice-model','voice-intents','voice-desk'])vm.runInContext(read('js/'+f+'.js'),ctx);
for(const [s,mode,expected] of [
 ['청마루 지금 체육관에 들어왔어','team','청마루 도착'],
 ['청마루 오늘 좀 늦을 거래','team','청마루 지각'],
 ['청마루 잠시 휴식하고 싶대','daily','청마루 휴식'],
 ['청마루 다시 뛰고 싶대','daily','청마루 복귀']
]){
 const res=ctx.VoiceDesk.decode(s,mode,names);a.equal(res.line,expected);a(res.suggested);
}
for(const text of ['청마루 지금 체육관에 들어왔어?','청마루 지금 체육관에 들어오면','청마루 방금 왔는데 취소해줘','청마루 오늘 좀 늦을 거래 그리고 홍하늘 복귀','청마루 오늘 좀 늦을 거래 하지마','청마루 한 판만 쉬고 싶대','청마루가 도착 안 했대','아무개가 지금 체육관에 들어왔어']){
 for(const mode of ['daily','team'])a.throws(()=>ctx.VoiceDesk.decode(text,mode,names),text);
}
a.throws(()=>ctx.VoiceDesk.decode('청마루 지금 체육관에 들어왔어','daily',[...names,'청마루']));
a.throws(()=>ctx.VoiceDesk.decode('청마루가 오늘 좀 늦을 거래','daily',names));
for(const path of ['checkin.html','view.html','docs/minton-live/team-desk-practice.html']){
 const html=read(path);
 for(const id of ['voice-model','voice-intents','voice-desk']){
  a(html.includes('js/'+id+'.js?'));a(read('sw.js').includes('/badminton/js/'+id+'.js'));
 }
 a.match(html,/data-voice-editor/);
 a.doesNotMatch(html,/data-voice-(?:mic|write)\b/);
 a.match(html,/data-voice-status role="status"/);
 if(path==='view.html')a(html.includes('id="teamDeskApply" hidden'));
}
a(!/fetch\(|localStorage|MediaRecorder|\.submit\(|requestSubmit|sendOfficial|_sendTeam/.test(src));
// The composer no longer opens a microphone. Bind edits and every review to
// the same live officer/roster, even if two players happen to share a name.
function exercise(source){
 class Target{
   constructor(){this.events={};this.open=true;this.value='';}
   addEventListener(k,fn){this.events[k]=fn;}
   querySelector(k){return k==='[data-voice-status]'?notice:null;}
   setAttribute(){}focus(){}blur(){}
 }
 const notice=new Target(),input=new Target(),dialog=new Target(),doc=new Target(),win=new Target();
 let token='operator:one',reviews=0;
 const page=vm.createContext({document:doc,addEventListener:win.addEventListener.bind(win),setTimeout,clearTimeout});
 for(const js of [read('js/voice-intents.js'),read('js/voice-model.js'),source])vm.runInContext(js,page);
 const desk=page.VoiceDesk.mount({dialog,input,mode:'team',scope:()=>token,names:()=>names,reset(){},review(){reviews++;}});
 function edit(text){
   input.value=text;input.events.input();
 }
 edit('마루 지각');a.equal(desk.offerText(),true);a.equal(input.value,'청마루 지각');a.equal(reviews,1);desk.checkInput();
 token='operator:two';a.throws(()=>desk.checkInput(),/바뀌/);
 edit('그 사람 대신 청가람 넣어줘');a.equal(desk.offerText(),true);
 win.events.pagehide();a.throws(()=>desk.checkInput(),/고치|수정/);
 input.events.input();a.throws(()=>desk.checkInput(),/고치|수정/);
 edit('청마루 지각');desk.checkInput();
 desk.remember('attendance',['청마루']);
 token='operator:three';desk.check();a.equal(desk.nextCommand(),undefined);
 edit('그 사람 대신 청가람 넣어줘');a.equal(desk.offerText(),true);
 a.throws(()=>desk.checkInput(),/고치|수정/);a.equal(reviews,1);
}
exercise(src);
const changes=[
 ['available()!==spoken.token','false'],
 ['if(refused&&refused===input.value)','if(false)'],
 ['if(preservesInput())return;',''],
 ['h.token===token','true']
];
for(const [before,after] of changes){
 a(src.includes(before),before);
 a.throws(()=>exercise(src.replace(before,after)),a.AssertionError,before);
}
const field=require('../js/field-desk');
a.throws(()=>field.plan('청마루 도착',{actor:{id:'op'}},[{id:'old',name:'청마루'}],[{name:'청마루',kind:'roster',candidateKey:'new'}]),/동명이인/);
console.log('PASS typed review, operator change, pagehide, local inference, arrival identity and 4 mutations');
