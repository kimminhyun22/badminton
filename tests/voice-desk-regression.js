'use strict';
const a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const read=f=>fs.readFileSync(f,'utf8');
const src=read('js/voice-desk.js');
const names=['청마루','청가람','청바다','홍하늘'];
function exercise(source){
 const {listen}=vm.runInNewContext(source+';module.exports',{module:{exports:{}},setTimeout:()=>1,clearTimeout});
 let rec,scope=true,heard=[],notes=[],finished=0;
 class Recognition{
   constructor(){rec=this;}
   start(){this.onstart();}
   result(s,final){this.onresult({results:[{isFinal:final,0:{transcript:s}}]});}
   abort(){this.aborted=true;}
 }
 const begin=(env={webkitSpeechRecognition:Recognition})=>listen(env,{
  valid:()=>scope,notice:x=>notes.push(x),heard:x=>heard.push(x),finished:()=>finished++});
 const cancel=begin();a.equal(rec.lang,'ko-KR');a.equal(rec.continuous,false);
 rec.onresult({results:[{isFinal:true,0:{transcript:'청마루'}},{isFinal:false,0:{transcript:'지각'}}]});a.equal(heard.length,0);rec.onend();a.equal(heard.length,0);
 begin();rec.result('청마루 지각',true);rec.onerror({error:'not-allowed'});rec.onend();a.match(notes.at(-1),/마이크 권한/);a.equal(heard.length,0);
 const stop=begin();const old=rec;stop();a(rec.aborted);begin();
 old.result('이전 지시',true);old.onend();a.equal(heard.length,0);
 rec.result('이번 지시',true);a.equal(heard.length,0);rec.onend();rec.onend();a.deepEqual(heard,['이번 지시']);
 scope=true;begin();rec.result('과거 권한',true);scope=false;rec.onend();a.deepEqual(heard,['이번 지시']);
 scope=true;begin({});a.match(notes.at(-1),/키보드/);a.equal(finished,6);cancel();
}
exercise(src);
function trial(source){
 const {listen}=vm.runInNewContext(source+';module.exports',{module:{exports:{}},setTimeout:()=>1,clearTimeout});
 let mic;const events=[];
 class WebVoice{start(){mic=this;}abort(){}}
 const begin=()=>listen({SpeechRecognition:WebVoice},{valid:()=>true,notice(){},finished(){},heard:()=>events.push('heard'),timing:k=>events.push(k)});
 begin();mic.onspeechstart();mic.onspeechend();
 mic.onresult({results:[{isFinal:true,0:{transcript:'청마루 지각'}}]});mic.onend();mic.onend();mic.onspeechend();
 a.deepEqual(events,['speechStart','speechEnd','recognitionEnd','heard']);
 const cancel=begin();cancel();mic.onspeechend();mic.onend();a.equal(events.length,4);
}
trial(src);
a.throws(()=>trial(src.replace("timing('speechEnd')","timing('speechStart')")),a.AssertionError);
for(const mutation of [src.replace('if(!valid())return;',''),src.replace('if(partial.length)words=\'\';',''),src.replace("rec.lang='ko-KR'","rec.lang='en-US'")])a.throws(()=>exercise(mutation));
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
 a.match(html,/type="button" data-voice-mic/);
 a.match(html,/data-voice-status role="status"/);
 if(path==='view.html')a(html.includes('id="teamDeskApply" hidden'));
}
a(!/fetch\(|localStorage|MediaRecorder|\.submit\(|requestSubmit|sendOfficial|_sendTeam/.test(src));
console.log('Voice recognition, interruption, authority, local inference, offline fallback and 3 mutations passed');
// Keep an utterance bound to the original roster even when two players share a name.
class Target{
  constructor(){this.events={};this.open=true;this.value='';}
  addEventListener(k,fn){this.events[k]=fn;}
  querySelector(k){return k==='span'?label:k==='[data-voice-mic]'?mic:notice;}
  setAttribute(){}
  focus(){}
  blur(){}
}
const label=new Target(),mic=new Target(),notice=new Target(),input=new Target(),dialog=new Target(),doc=new Target(),win=new Target();
let recognition,token='operator:one',reviews=0;
ctx.document=doc;
ctx.addEventListener=win.addEventListener.bind(win);
ctx.SpeechRecognition=class{
 constructor(){recognition=this;}
 start(){this.onstart();}
 abort(){this.aborted=true;}
};
const desk=ctx.VoiceDesk.mount({dialog,input,mode:'team',scope:()=>token,names:()=>names,reset(){},review(){reviews++;}});
function finish(text){
 recognition.onresult({results:[{isFinal:true,0:{transcript:text}}]});
 recognition.onend();
}
desk.start();finish('청마루 지각');a.equal(reviews,1);desk.checkInput();
token='operator:two';a.throws(()=>desk.checkInput(),/바뀌/);
desk.start();finish('청마루 지각하지 마');win.events.pagehide();a.throws(()=>desk.checkInput(),/고치거나/);
input.events.input();a.throws(()=>desk.checkInput(),/고치거나/);
input.value='청마루 지각';input.events.input();desk.checkInput();
desk.start();token='operator:three';desk.check();finish('청마루 도착');a.equal(reviews,1);a(recognition.aborted);
const field=require('../js/field-desk');
a.throws(()=>field.plan('청마루 도착',{actor:{id:'op'}},[{id:'old',name:'청마루'}],[{name:'청마루',kind:'roster',candidateKey:'new'}]),/동명이인/);
console.log('Voice token, rejected text across pagehide and arrival identity checks passed');
