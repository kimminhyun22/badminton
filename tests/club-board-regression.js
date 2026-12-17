'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync(path.join(__dirname,'..','js','club-board.js'),'utf8');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
class Element{
  constructor(tag){this.tag=tag;this.attrs={};this.children=[];this.value='';}
  append(el){el.remove();el.parent=this;this.children.push(el);}
  prepend(el){el.remove();el.parent=this;this.children.unshift(el);}
  remove(){if(this.parent)this.parent.children=this.parent.children.filter(el=>el!==this);this.parent=null;}
  replaceChildren(){this.children.forEach(c=>c.parent=null);this.children=[];this.value='';}
  set textContent(value){this.replaceChildren();this.value=String(value);}
  get textContent(){return this.value+this.children.map(c=>c.textContent).join('');}
  setAttribute(k,v){this.attrs[k]=v;}
  showModal(){assert(!this.open);this.open=true;}
  close(){this.open=false;this.onclose();}
  all(tag){return [...(tag===this.tag?[this]:[]),...this.children.flatMap(c=>c.all(tag))];}
}
const pair=(n,attrs={})=>({t1:[n+'가',n+'나'],t2:[n+'다',n+'라'],...attrs});
const data={clubName:'연습',operator:false,gameDate:'2027-01-09',board:{
  courts:2,operationStarted:true,operatingCourtIds:[3,1],active:[pair('A',{court:1}),pair('B',{court:4})],
  next:[pair('C',{ready:true,restPass:true}),pair('D',{ready:false}),pair('E',{ready:true})]
}};
function page(script=source){
  let now=Date.parse('2027-01-09T02:00Z'),watch,stops=0;
  const events={},voices=[],locks=[],body=new Element('body'),board=new Element('section');
  body.append(board);
  const listen=(k,f)=>{events[k]=f;};
  const document={body,head:new Element('head'),createElement:tag=>new Element(tag),addEventListener:listen};
  const window={addEventListener:listen,SpeechSynthesisUtterance:class{constructor(t){this.text=t;}},
    speechSynthesis:{speak:v=>voices.push(v),cancel:()=>stops++}};
  const navigator={wakeLock:{async request(mode){
    assert.equal(mode,'screen');
    const h={addEventListener:(event,f)=>{h[event+'Event']=f;},release(){h.released=true;h.releaseEvent?.();}};
    locks.push(h);return h;
  }}};
  const ctx={window,document,navigator,Date:class extends Date{static now(){return now;}},
    setInterval:fn=>{watch=fn;return fn;},clearInterval:fn=>{if(watch===fn)watch=null;}};
  vm.runInNewContext(script,ctx);
  const view=ctx.clubBoardView,dialog=body.all('dialog')[0];
  const update=(patch={})=>{board.replaceChildren();view.render(board,{...data,board:{...data.board,...patch}});};
  const click=()=>board.all('button')[0].onclick();
  const [call,close]=dialog.all('button');
  const hide=value=>{document.hidden=value;events.visibilitychange();};
  return {document,window,navigator,events,board,view,dialog,update,click,call,close,voices,locks,hide,
    stopped:()=>stops,watching:()=>!!watch,age:()=>{now+=31000;watch();}};
}
function announce(script){
  const p=page(script);
  p.update();p.click();p.call.onclick();
  assert.equal(p.voices[0]?.text,'3번 대진, E가, E나, E다, E라, 준비해 주세요.','skip held and unavailable');
  assert.equal(p.voices[0].lang,'ko-KR');
}
(async()=>{
  assert.doesNotMatch(source,/innerHTML|localStorage|sessionStorage|fetch\(|httpsCallable|officialTaskState/);
  announce(source);
  const mutant=source.replace('&&!m.restPass','');
  assert.notEqual(mutant,source);
  assert.throws(()=>announce(mutant),/skip held and unavailable/);
  const p=page(),{dialog,board,call}=p;
  p.update();p.click();await tick();
  assert.equal(board.all('button')[0].textContent,'대진판');
  assert.deepEqual(dialog.all('button').map(n=>n.textContent),['다음 호명','닫기']);
  assert.match(dialog.textContent,/1코트A가.*3코트비어 있음4코트B가.*1번 보류.*2번 대기.*3번 준비/);
  assert.doesNotMatch(dialog.textContent,/2코트/);
  assert.equal(p.locks.length,1);
  call.onclick();
  p.update({active:[pair('교체',{court:3})],next:[pair('대기',{ready:true})]});
  assert.equal(p.stopped(),1);assert(dialog.open);assert.doesNotMatch(dialog.textContent,/A가|E가/);
  assert.match(dialog.textContent,/교체가/);assert.equal(board.all('button').length,1);
  call.onclick();assert.match(p.voices[1].text,/1번 대진, 대기가/);
  for(const patch of [{paused:true},{operationStarted:false},{next:[]},{next:[pair('보류',{restPass:true,ready:true})]}]){
    p.update(patch);assert(call.disabled);call.onclick();assert.equal(p.voices.length,2);
  }
  p.update();p.age();assert(call.disabled);assert.match(dialog.textContent,/연결 확인 중/);
  p.update();assert(!call.disabled);
  p.hide(true);assert(call.disabled);assert(p.locks[0].released);
  p.hide(false);await tick();assert.equal(p.locks.length,2);
  p.close.onclick();assert(!dialog.open&&!p.watching()&&p.locks[1].released);
  p.click();p.view.clear();await tick();
  assert(!dialog.open&&!p.watching()&&p.locks[2].released,'release a late wake lock');
  assert.equal(board.all('button').length,0);assert.doesNotMatch(dialog.textContent,/연습|A가|E가/);
  p.update();p.click();p.view.render(board,{...data,operator:true,session:{}});assert(!dialog.open);
  const q=page();
  delete q.navigator.wakeLock;delete q.window.speechSynthesis;
  q.update({operatingCourtIds:[],active:[]});q.click();q.call.onclick();
  assert.match(q.dialog.textContent,/음성 미지원.*1코트비어 있음2코트비어 있음/);
  q.events.pagehide();assert(!q.dialog.open);
  console.log('PASS public club board refresh, courts, Korean call, muted holds, stale view, cleanup and wake lock');
})().catch(err=>{console.error(err);process.exitCode=1;});
