'use strict';
// The keyboard replaces recognition. Use the real board/open/submit handlers
// so a second tap, a Korean IME event or a live repaint cannot approve a draft.
const a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const read=f=>fs.readFileSync(f,'utf8');
const desk=read('js/voice-desk.js');
const daily=read('js/field-desk.js'),team=read('js/team-desk.js');
for(const f of ['view.html','checkin.html','docs/minton-live/team-desk-practice.html']){
 const html=read(f);
 a.equal((html.match(/ data-voice-editor\b/g)||[]).length,1);
 a.match(html,/data-voice-editor>\s*<input/);
 if(!f.includes('practice')){
   a.match(html,/<input [^>]*id="(?:fieldInput|teamDeskInput)"[^>]*enterkeyhint="send"/);
   a.match(html,/class="desk-live"[^>]*aria-label="경기 현황"/);
 }
 a.doesNotMatch(html,/data-voice-(?:mic|write)\b|간편 지시|말로 지시|피클|연결 문구|외부 GPT|fieldPrompt|teamDeskPrompt|teamDeskCopy/);
 a.match(html,/css\/voice-composer\.css/);
}
for(const text of [team,daily,read('js/roster-image-import.js'),read('functions/team-desk-guard.js')]){
 a.doesNotMatch(text,/피클|연결 문구|간편 지시|사용할 AI에 붙여넣|외부 GPT/);
}
a.doesNotMatch(desk+daily+team,/clipboard.writeText|el\('(?:fieldPrompt|Prompt|Copy)'\)|SpeechRecognition|getUserMedia|MediaRecorder|voice\.start\(/);
a.match(daily,/if\(!openDesk\(false\)\)return;/);
a.doesNotMatch(daily,/el\('fieldCommand'\).click/);
const css=read('css/voice-composer.css');
for(const part of ['position:fixed','--desk-height','--desk-bottom','backdrop-filter:none','max-height:var(--desk-cap)'])a(css.includes(part),part);

function page(mode,source,common,link){
 const nodes={},isTeam=mode==='team';
 class Node{
   constructor(id){
     this.id=id;this.value='';this.open=this.hidden=false;this.events={};this.children=[];this.dataset={};
     this.classList={add(){},toggle(){},remove(){}};
     this.style={setProperty(k,v){this[k]=v;},removeProperty(k){delete this[k];}};
   }
   addEventListener(k,f){(this.events[k]??=[]).push(f);}
   removeEventListener(k,f){this.events[k]=(this.events[k]||[]).filter(fn=>fn!==f);}
   emit(k,e={}){for(const f of this.events[k]||[])f(e);return this['on'+k]?.(e);}
   querySelector(k){return ({
     '[data-voice-status]':el('notice'),'[data-voice-choices]':el('choices'),
     '.desk-scroll':el('scroll'),'.desk-help':el('help'),'.desk-info':el('info'),'.desk-live':el('live'),
     '.team-official-overview-head':el('head'),'[data-voice-editor]':el('editor')
   })[k]||null;}
   querySelectorAll(){return [];}
   closest(k){return k==='[data-voice-editor]'?el('editor'):null;}
   append(...items){for(const item of items){if(item.id)nodes[item.id]=item;this.children.push(item);}}
   after(...items){this.append(...items);}
   replaceChildren(...items){this.children=[];this.append(...items);}
   remove(){delete nodes[this.id];}
   setAttribute(k,v){this[k]=v;}
   focus(opts){doc.activeElement=this;this.focusOptions=opts;}
   getBoundingClientRect(){return {top:280};}
   blur(){doc.activeElement=null;}
   scrollIntoView(){}
   showModal(){this.open=true;}
   close(){this.open=false;doc.activeElement=null;this.emit('close');}
   click(){if(!this.disabled)return this.emit('click');}
 }
 const el=id=>nodes[id]??=new Node(id);
 const doc=el('document'),win=el('window'),viewport=el('viewport');
 doc.getElementById=id=>/^teamDesk(?:Open|Entry|Board|Trial)$/.test(id)?nodes[id]:el(id);
 doc.createElement=()=>new Node();doc.documentElement=el('html');doc.documentElement.clientHeight=800;
 viewport.height=800;viewport.offsetTop=0;
 const people=['청마루','청가람','홍나래','홍하늘','임원갑'].map((n,i)=>({n,name:n,id:'p'+i,status:'wait'}));
 const match={id:'one',num:1,round:1,court:1,t1:['청마루','청가람'],t2:['홍나래','홍하늘']};
 const data={matchStartedAt:Date.now()-1000,isTeam:true,matchMode:'team',currentRound:1,matches:[match],
   members:{blue:people.slice(0,2),red:people.slice(2,4)},officials:{temporaryOperators:[{name:'임원갑'}]}};
 let actor=people[4],options,drawn,connection;
 const prompts=[],sends=[];
 const board=el(isTeam?'clubPublicBoard':'fieldBoard'),dialog=el(isTeam?'teamDesk':'fieldDialog');
 const input=el(isTeam?'teamDeskInput':'fieldInput');
 const c=vm.createContext({
   document:doc,navigator:{onLine:true},URL,URLSearchParams,location:new URL('https://example.org/?id=ABC234'),
   history:{replaceState(){}},setInterval:()=>1,clearInterval,setTimeout,clearTimeout,queueMicrotask,
   visualViewport:viewport,innerHeight:800,requestAnimationFrame:f=>f(),cancelAnimationFrame(){},
   addEventListener:win.addEventListener.bind(win),MutationObserver:class{observe(){}},
   TeamDeskGuard:require('../functions/team-desk-guard'),_lastLiveData:data,liveId:'ABC234',
   _isTeamLiveData:()=>true,_usesFixedTeams:()=>true,_liveFinished:()=>false,_canFixResult:()=>true,
   _viewerInfo:()=>actor,_fieldMembers:()=>people,_lateOn:()=>false,_swappableRounds:()=>[1],_attKey:n=>n,
   _teamOfficialOverviewData:()=>({currentRound:1}),_isMatchUnderway:()=>false,
   clubBoardView:{show(item,opts){board.open=true;drawn=item.board;options=opts;},clear(){board.open=false;}},
   liveDb:{ref:()=>({on:(_,cb)=>{connection=v=>cb({val:()=>v});connection(true);}})},
   _sendTeamOfficialCommand:async(_,cmd)=>{sends.push(cmd);return false;},
   checkinId:'ABC234',session:{players:people,event:{active:[match],next:[]}},
   isSampleMode:()=>false,eventNextList:()=>[],officialTaskState:()=>actor&&({actor,active:[match],next:[]}),
   sessionExpired:()=>false,eventCourtRows:()=>[{court:1,match}],officialArrivalPlayers:()=>[],
   officialPrimaryClub:()=>'',officialActor:()=>actor,confirm:s=>{prompts.push(s);return false;}
 });
 c.window=c;
 for(const js of [read('js/voice-intents.js'),read('js/voice-model.js'),common,source])vm.runInContext(js,c);
 if(!isTeam){connection=c.fieldDeskConnection;connection(true);}
 const refresh=()=>isTeam?win.emit('pageshow'):c.fieldDeskRefresh();
 if(link){
   c.location.hash=(isTeam?'team='+data.matchStartedAt+'&rev=0&':'')+'desk='+encodeURIComponent(link);
   win.emit('hashchange');
   a(dialog.open);a.equal(input.value,link);a(doc.activeElement!==input);
   a.equal(prompts.length+sends.length,0);
   dialog.close();
   return;
 }
 // Opening directly on the officer page must work even without the public board.
 el(isTeam?'teamDeskOpen':'fieldCommand').click();
 a(dialog.open&&!board.open);a(doc.activeElement===input);
 dialog.close();
 el(isTeam?'teamDeskBoard':'fieldOpen').click();a(board.open);
 const enter=()=>isTeam?options.onVoice():el('fieldBoardMic').click();
 connection(false);enter();a(!dialog.open);
 connection(true);enter();a(dialog.open&&board.open);a(doc.activeElement===input,'focus within user gesture');
 a(input.focusOptions?.preventScroll);
 a(!el('live').hidden&&!el('editor').hidden);
 a.match(el('live').children[0].children[1].textContent,/청마루.*청가람 대 홍나래.*홍하늘/);
 a.equal(dialog.style['--desk-height'],'800px');
 viewport.height=420;viewport.emit('resize');
 a.equal(dialog.style['--desk-height'],'420px');a.equal(dialog.style['--desk-bottom'],'380px');
 viewport.offsetTop=65;viewport.emit('scroll');
 a.equal(dialog.style['--desk-bottom'],'315px');a.equal(dialog.style['--desk-top'],'65px');
 a.equal(dialog.style['--live-room'],'195px');
 return {dialog,input,board,el,sends,prompts,enter,doc,
   revoke(){actor=null;refresh();},
   repaint(){
     match.t1[0]='변경선수';refresh();
     a.match(isTeam?drawn.active[0].t1[0]:el('fieldNow').children[0].children[1].textContent,/변경선수/);
     a.match(el('live').children[0].children[1].textContent,/변경선수/);
     match.t1[0]='청마루';refresh();
   }};
}
async function verify(mode,source,common=desk){
 const {dialog,input,board,el,sends,prompts,enter,doc,repaint,revoke}=page(mode,source,common);
 const isTeam=mode==='team',line=isTeam?'청마루 지각':'청마루 휴식';
 const edit=s=>{input.value=s;input.emit('input');};
 edit(line);enter();repaint();
 a(el('info').hidden);el('help').click();a(!el('info').hidden);el('help').click();a(el('info').hidden);
 a(dialog.open&&board.open);a.equal(input.value,line);a.equal(sends.length,0);
 function key(flags){
   let blocked=false;
   input.emit('keydown',{key:'Enter',preventDefault(){blocked=true;},...flags});
   return blocked;
 }
 for(const flags of [{isComposing:true},{keyCode:229},{repeat:true}]){
   const prevented=key(flags);
   if(isTeam)a(el('teamDeskApply').hidden,'IME or held Enter opened a preview');
   else a(prevented,'IME or held Enter submitted a form');
 }
 if(isTeam){
   const apply=el('teamDeskApply');
   key({});a(!apply.hidden,el('teamDeskStatus').textContent);a.equal(sends.length,0);
   edit('홍나래 지각');a(apply.hidden,'editing must withdraw the preview');
   edit(line);key({});a(!apply.hidden);
   const sending=apply.onclick();apply.onclick();await sending;
   a.equal(sends.length,1);a.equal(sends[0].playerName,'청마루');
 }else{
   a.equal(prompts.length,0);
   await el('fieldForm').onsubmit({preventDefault(){}});
   a.equal(prompts.length,1,el('fieldError').textContent);a.match(prompts[0],/청마루.*휴식/);
 }
 dialog.close();a(board.open);enter();a(dialog.open&&board.open);a(doc.activeElement===input);a.equal(input.value,'');
 edit('다음 요청');revoke();a(!dialog.open&&!board.open);
}
(async()=>{
 page('team',team,desk,'청마루 지각');page('daily',daily,desk,'청마루 휴식');
 await verify('team',team);await verify('daily',daily);
 const changes=[
   ['team',team,'setWriting(true,true)','setWriting(true,false)'],
   ['daily',daily,'setWriting(true,focus)','setWriting(true,false)'],
   ['team',team,'e.isComposing||e.keyCode===229','e.keyCode===229'],
   ['team',team,'e.isComposing||e.keyCode===229','e.isComposing'],
   ['team',team,'if(!e.repeat)review(true)','review(true)'],
   ['daily',daily,'e.isComposing||e.keyCode===229','e.keyCode===229'],
   ['daily',daily,'e.isComposing||e.keyCode===229','e.isComposing'],
   ['daily',daily,'e.keyCode===229||e.repeat','e.keyCode===229'],
   ['team',team,'if(busy||Date.now()<followReadyAt)','if(Date.now()<followReadyAt)']
 ];
 for(const [mode,source,before,after] of changes){
   a(source.includes(before),before);
   await a.rejects(verify(mode,source.replace(before,after)),a.AssertionError,before);
 }
 const shared=[
   ['root.innerHeight-h-top','root.innerHeight-h'],
   ["vp?.addEventListener('scroll',resize);",''],
   ['if(last!==signature)','if(!last)'],
   ['preventScroll:true','preventScroll:false']
 ];
 for(const [before,after] of shared){
   a(desk.includes(before),before);
   await a.rejects(verify('team',team,desk.replace(before,after)),a.AssertionError,before);
 }
 console.log('PASS team and daily typing, Korean IME, repeat entry, board refresh, authority, one confirmation and '+(changes.length+shared.length)+' mutations');
})().catch(error=>{console.error(error);process.exitCode=1;});
