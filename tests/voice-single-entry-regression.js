'use strict';
// Run a real desk against fake recognition. Switching input methods is never approval.
const a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const read=f=>fs.readFileSync(f,'utf8');
const code=read('js/voice-desk.js');
const daily=read('js/field-desk.js'),team=read('js/team-desk.js');
for(const f of ['view.html','checkin.html','docs/minton-live/team-desk-practice.html']){
 const html=read(f);
 a.equal((html.match(/ data-voice-write /g)||[]).length,1);
 a.match(html,/data-voice-editor hidden>\s*<input/);
 a.doesNotMatch(html,/간편 지시|말로 지시|피클|연결 문구|외부 GPT|fieldPrompt|teamDeskPrompt|teamDeskCopy/);
}
a.doesNotMatch(team,/teamDeskMic|el\('Mic'\)/);
a.match(team,/if\(!draft\)\{\s*if\(voice\)voice\.start\(\)/);
a.doesNotMatch(read('checkin.html'),/id="fieldMic"/);
a.match(daily,/el\('fieldCommand'\).onclick=\(\)=>openDesk\(true\)/);
a.match(daily,/if\(!openDesk\(false\)\)return;/);
a.doesNotMatch(daily,/el\('fieldCommand'\).click/);
class Node{
 constructor(){this.open=true;this.hidden=false;this.value='';this.events={};}
 addEventListener(k,fn){this.events[k]=fn;}
 setAttribute(k,v){this[k]=v;}
 focus(){this.focused=true;}
 blur(){this.focused=false;}
}
function verify(source,mode){
 const [dialog,input,write,mic,label,editor,info,doc]=Array.from({length:8},()=>new Node());
 editor.hidden=true;input.closest=()=>editor;
 label.textContent='다시 말하기';mic.querySelector=()=>label;
 dialog.querySelector=k=>({'[data-voice-write]':write,'[data-voice-mic]':mic,'[data-voice-status]':info}[k]);
 let session,starts=0,count=0;
 const c=vm.createContext({document:doc,addEventListener(){},setTimeout:()=>1,clearTimeout,
   webkitSpeechRecognition:class{constructor(){session=this;}start(){starts++;this.onstart();}abort(){this.stopped=true;}
     say(text){this.onresult({results:[{isFinal:true,0:{transcript:text}}]});this.onend();}}});
 vm.runInContext(read('js/voice-intents.js'),c);vm.runInContext(source,c);
 const voice=c.VoiceDesk.mount({mode,dialog,input,names:()=>['가나래'],scope:()=>1,reset(){},review(){count++;}});
 voice.start();a.equal(starts,1);a(editor.hidden);a.equal(input.focused,false);
 const stale=session;write.events.click();a(!editor.hidden);a(input.focused);a(stale.stopped);
 a.equal(write['aria-expanded'],'true');stale.say('가나래 휴식');a.equal(count,0);
 input.value='수정할 문장';input.events.input();write.events.click();a(editor.hidden);
 a.equal(input.value,'수정할 문장');a.equal(starts,1);
 voice.start();a(editor.hidden);session.onerror({error:'not-allowed'});a(!editor.hidden);a.match(info.textContent,/권한/);
 voice.start();session.say(mode==='team'?'가나래 지각':'가나래 휴식');a.equal(count,1);a(editor.hidden);
 const line=input.value;write.events.click();a.equal(input.value,line);a.equal(count,1);
 voice.start();session.say('가나래 휴식하지 마');a.throws(()=>voice.checkInput());
 write.events.click();write.events.click();a.throws(()=>voice.checkInput());
 delete c.webkitSpeechRecognition;voice.start();a(!editor.hidden);a(input.focused);a.equal(count,1);
}
for(const mode of ['team','daily'])verify(code,mode);
for(const change of ['if(active)cancel();\n    const opening','if(!active)setWriting(true);','setWriting(true,true);return;']){
 a(code.includes(change));const mutant=code.replace(change,change.includes('opening')?'const opening':'return;');
 a.throws(()=>verify(mutant,'team'),a.AssertionError);
}
console.log('PASS single voice entry, typing, blocked mic, stale callbacks, refused drafts and 3 mutations');

for(const file of ['js/team-desk.js','js/field-desk.js','js/roster-image-import.js','functions/team-desk-guard.js']){
 const text=require('fs').readFileSync(file,'utf8');
 require('node:assert/strict').doesNotMatch(text,/피클|연결 문구|간편 지시|사용할 AI에 붙여넣|외부 GPT/);
 if(file.includes('desk.js'))require('node:assert/strict').doesNotMatch(text,/clipboard.writeText|el\('(?:fieldPrompt|Prompt|Copy)'\)/);
}

function repeatSpeech(source,mode){
 const [dialog,input,write,mic,label,editor,info,doc]=Array.from({length:8},()=>new Node());
 editor.hidden=true;input.closest=()=>editor;label.textContent='다시 말하기';mic.querySelector=()=>label;
 dialog.querySelector=k=>({'[data-voice-write]':write,'[data-voice-mic]':mic,'[data-voice-status]':info}[k]);
 const timers=new Map(),sessions=[],lines=[];let why='',scope=1;
 const c=vm.createContext({document:doc,addEventListener(){},
   setTimeout(fn,n){timers.set(n,fn);return n;},clearTimeout:n=>timers.delete(n),
   webkitSpeechRecognition:class{
     constructor(){sessions.push(this);}
     start(){
       if(why==='busy')throw Object.assign(Error(),{name:'InvalidStateError'});
       this.onstart();
     }
     abort(){this.aborted=true;}
     speak(text){this.onresult({results:[{isFinal:true,0:{transcript:text}}]});this.onend();}
   }});
 vm.runInContext(read('js/voice-intents.js'),c);vm.runInContext(source,c);
 const desk=c.VoiceDesk.mount({mode,dialog,input,names:()=>['가나래'],scope:()=>scope,reset(){},review(){lines.push(input.value);}});
 const first=mode==='team'?'가나래 지각':'가나래 휴식';
 desk.start();sessions[0].speak(first);a(!sessions[0].aborted);
 write.events.click();a(!editor.hidden);desk.nextCommand();a(editor.hidden);
 why='busy';desk.start();a.equal(sessions.length,2);a(timers.has(350));why='';
 const run=()=>{const fn=timers.get(350);timers.delete(350);fn();};run();
 const current=sessions[2];a(desk.listening());sessions[1].speak(first);a(desk.listening());
 current.onspeechstart();a(!timers.has(7000));input.events.input();a(desk.listening());
 current.speak('가나래 복귀');a.deepEqual(lines,[first,'가나래 복귀']);a(!current.aborted);
 desk.start();sessions.at(-1).onend();run();sessions.at(-1).onend();a(!timers.has(350));a(!desk.listening());
 for(const err of ['aborted','audio-capture','no-speech']){
   desk.start();const old=sessions.at(-1);old.onerror({error:err});a(timers.has(350));const n=sessions.length;
   old.onend();run();a.equal(sessions.length,n+1);old.speak(first);a(desk.listening());
   sessions.at(-1).onerror({error:err});a(!timers.has(350));a(!desk.listening());
 }
 desk.start();sessions.at(-1).onerror({error:'not-allowed'});a(!timers.has(350));
 desk.start();sessions.at(-1).onspeechstart();sessions.at(-1).onend();a(!timers.has(350));
 desk.start();input.value='실제 변경';input.events.input();a(!desk.listening());a(sessions.at(-1).aborted);
 for(const stop of [()=>desk.cancel(),()=>scope++,()=>{doc.hidden=true;doc.events.visibilitychange();doc.hidden=false;}]){
   why='busy';desk.start();const n=sessions.length,cb=timers.get(350);a(cb);stop();cb();a.equal(n,sessions.length);a(!desk.listening());
 }
 a.equal(lines.length,2);
}
for(const mode of ['team','daily'])repeatSpeech(code,mode);
for(const [clause,change] of [["active&&input.value===''",'false'],['spoken=true;clearTimeout(silence);','spoken=true;'],["e.name==='InvalidStateError'&&retry()","false"],['!repeat||retried||','!repeat||']]){
 a(code.includes(clause));a.throws(()=>repeatSpeech(code.replace(clause,change),'team'),a.AssertionError);
}
console.log('PASS repeat starts, empty input, delayed speech, permission, stale callbacks, bounded retry and 4 mutations');
