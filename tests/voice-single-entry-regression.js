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
