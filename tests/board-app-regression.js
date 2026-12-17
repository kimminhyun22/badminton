'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const read=name=>fs.readFileSync(path.resolve(__dirname,'..',name),'utf8');
const ui=read('js/board-app.js'),display=read('js/club-board.js'),html=read('board.html');
const manifest=JSON.parse(read('board.webmanifest'));
const tick=()=>new Promise(r=>setImmediate(r));
const club=(key,name)=>({key,name,detail:'팀전'});
const clubs=[club('club:1','E2E가'),club('club:2','E2E나'),club('club:3','E2E다')];
const local=club('local:abc','기기운동');
const match={court:2,round:3,t1:['연습1','연습2'],t2:['연습3','연습4'],ready:true};
const game=key=>({operator:false,clubName:key,gameDate:'2026-12-19',
  board:{operationStarted:true,courts:2,round:2,pointSystem:21,gamesPerPlayer:3,
    active:[{...match,round:2,done:true}],next:[match],completed:5}});
class Node{
  constructor(tag){this.tag=tag;this.children=[];this.text='';this.value='';this.attrs={};}
  append(n){n.remove();n.parent=this;this.children.push(n);}
  remove(){if(this.parent)this.parent.children=this.parent.children.filter(n=>n!==this);this.parent=null;}
  replaceChildren(){this.children.forEach(n=>n.parent=null);this.children=[];this.text='';}
  get textContent(){return this.text+this.children.map(n=>n.textContent).join('');}
  set textContent(t){this.replaceChildren();this.text=String(t);}
  setAttribute(k,v){this.attrs[k]=v;}
  showModal(){assert(!this.open);this.open=true;}
  close(){this.open=false;this.onclose?.();}
  querySelectorAll(tag){return this.children.flatMap(n=>[...(n.tag===tag?[n]:[]),...n.querySelectorAll(tag)]);}
}
function start({search='',api={},store=new Map(),script=ui}={}){
  const calls=[],events={},nodes={},timers=new Set(),history=[],voices=[];
  const el=id=>{
    assert(html.includes('id="'+id+'"'),id);
    return nodes[id]??=new Node('div');
  };
  const body=new Node('body');
  const listen=(k,f)=>{(events[k]??=[]).push(f);};
  const fire=(k,arg)=>events[k].forEach(fn=>fn(arg));
  const methods={
    list:async()=>({signedIn:true,clubs}),view:async key=>game(key),add:async()=>local,
    remove:async()=>{},signIn:async()=>{},signOut:async()=>{},...api
  };
  const boardSource=Object.fromEntries(Object.entries(methods).map(([name,fn])=>[name,(arg,...more)=>{
    calls.push([name,arg]);return fn(arg,...more);
  }]));
  const document={body,head:new Node('head'),createElement:tag=>new Node(tag),getElementById:el,addEventListener:listen};
  const window={addEventListener:listen,SpeechSynthesisUtterance:class{constructor(t){this.text=t;}},
    speechSynthesis:{speak:v=>voices.push(v),cancel(){}}};
  const ctx=vm.createContext({window,navigator:{onLine:true},document,boardSource,
    confirm:()=>true,location:{search,pathname:'/app/board.html'},history:{replaceState:(_,__,s)=>history.push(s)},
    localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},
    setInterval:()=>{},clearInterval(){},setTimeout(f,ms){f.delay=ms;timers.add(f);return f;},clearTimeout:f=>timers.delete(f),URLSearchParams});
  vm.runInContext(display,ctx);
  vm.runInContext(script,ctx);
  const dialog=body.querySelectorAll('dialog')[0];
  const pick=()=>el('clubs').querySelectorAll('button');
  const btn=label=>dialog.querySelectorAll('button').find(b=>b.textContent===label);
  function poll(){assert.equal(timers.size,1);const [fn]=timers;timers.clear();fn();}
  return {document,dialog,calls,timers,store,history,el,fire,pick,btn,poll,voices};
}
function install(){
  assert.equal(manifest.name,'민턴 대진판');
  assert.equal(manifest.id,manifest.start_url);
  assert.equal(manifest.start_url,'./board.html');
  assert.equal(manifest.orientation,'any');
  assert.equal(manifest.display,'standalone');
  for(const i of manifest.icons)assert(fs.existsSync(path.resolve(__dirname,'..',i.src.split('?')[0])));
  assert(html.includes('href="./board.webmanifest"'));
  assert(html.includes('apple-mobile-web-app-title'));
  const scripts=Array.from(html.matchAll(/<script src="\.\/js\/([a-z-]+)\.js\?v=([0-9.]+)"/g));
  assert.deepEqual(scripts.map(m=>m[1]),['storage','board-source','club-board','board-app']);
  assert(scripts.every(m=>m[2]===html.match(/name="app-version" content="([^"]+)"/)[1]));
  assert.doesNotMatch(ui,/innerHTML|fetch\(|httpsCallable|\.command\(/);
}
function rehearsal(script){
  const p=start({search:'?practice=1',script});
  assert.equal(p.calls.length,0);
  assert.deepEqual(p.history,['/app/board.html']);
  const count=new Map();
  for(let round=1;round<=6;round++){
    const t=p.dialog.textContent;
    assert.match(t,/월례대회 연습/);assert.match(t,/21점 · 인당 3게임/);
    assert(t.includes(round+'라운드'));
    const names=t.split('다음 대진')[0].match(/연습\d{2}/g);
    assert.equal(new Set(names).size,16);
    for(const n of names)count.set(n,(count.get(n)||0)+1);
    if(round<6){
      assert.match(t,/1코트 준비/);
      assert(!p.btn('다음 호명').disabled);
      p.btn('다음 호명').onclick();
      assert.equal((p.voices.at(-1).text.match(/코트/g)||[]).length,4);
      p.btn('다음 라운드').onclick();
    }else p.btn('연습 마치기').onclick();
  }
  assert.equal(count.size,32,'all players must rotate');
  for(const n of count.values())assert.equal(n,3);
  assert.match(p.dialog.textContent,/경기 완료.*24경기 완료/);
  assert(p.btn('다음 호명').disabled);
  assert.equal(p.calls.length+p.store.size,0);
  p.btn('처음부터 연습').onclick();
  assert.match(p.dialog.textContent,/1라운드/);
}
(async()=>{
  install();rehearsal(ui);
  const mutated=ui.replace('((n-1)%2)*16','0');
  assert.notEqual(mutated,ui);assert.throws(()=>rehearsal(mutated),/all players must rotate/);
  let step=0;
  const p=start({api:{view:async key=>{
    const data=game(key);
    if(++step===2)throw Error('조회 실패');
    if(step>=3)data.board={...data.board,round:4,active:[],completed:8,ended:true};
    return data;
  }}});
  await tick();assert.equal(p.pick().length,3);
  p.pick()[1].onclick();await tick();
  assert.match(p.dialog.textContent,/club:2.*21점 · 인당 3게임 · 5경기 완료.*2라운드.*2코트 완료.*3라운드.*2코트 준비/);
  assert.equal(p.btn('다음 라운드'),undefined);
  assert.deepEqual([...p.store.values()],['club:2']);
  p.poll();await tick();assert.match(p.dialog.textContent,/조회 실패/);assert(p.btn('다음 호명').disabled);
  assert.doesNotMatch(p.dialog.textContent,/연습1/);
  p.btn('다시 확인').onclick();await tick();assert.match(p.dialog.textContent,/경기 완료.*8경기 완료/);
  assert.equal(p.btn('다시 확인'),undefined);
  const q=start({store:p.store});await tick();
  assert.match(q.dialog.textContent,/club:2/);
  q.btn('닫기').onclick();await tick();assert(!q.dialog.open);assert.equal(q.store.size+q.timers.size,0);
  let who=false,items=[];
  const r=start({api:{list:async()=>({signedIn:who,clubs:items}),signIn:async()=>{who=true;items=clubs;},
    signOut:async()=>{who=false;items=[];},add:async()=>{items=[local];return local;},remove:async()=>{items=[];}}});
  await tick();
  assert.equal(r.el('account').textContent,'내 클럽 불러오기');
  r.el('account').onclick();assert.equal(r.calls.at(-1)[0],'signIn');
  await tick();assert.equal(r.pick().length,3);r.el('account').onclick();await tick();assert(!who);
  r.el('gameLink').value='  테스트 링크  ';r.el('addLink').onsubmit({preventDefault(){}});
  await tick();assert.deepEqual(r.calls.slice(-2),[['add','테스트 링크'],['view',local.key]]);
  assert.equal(r.el('gameLink').value,'');assert.deepEqual([...r.store.values()],[local.key]);
  r.btn('닫기').onclick();await tick();r.pick()[1].onclick();await tick();assert.equal(r.pick().length,0);
  let finish;
  const s=start({api:{view:key=>key==='club:1'?new Promise(r=>{finish=r;}):Promise.resolve(game(key))}});
  await tick();s.pick()[0].onclick();s.pick()[1].onclick();await tick();
  finish(game('club:1'));await tick();
  assert.match(s.dialog.textContent,/club:2/);assert.equal(s.timers.size,1);
  s.fire('pagehide');assert.equal(s.timers.size,0);assert(!s.dialog.open);
  async function live(script){
    const watchers=[];let calls=0,complete;
    const page=start({script,api:{
      watch(key,signal){const w={key,signal,closed:false};watchers.push(w);return ()=>{w.closed=true;};},
      view:async key=>{calls++;if(calls===2)await new Promise(r=>complete=r);return game(key);}
    }});
    await tick();page.pick()[0].onclick();await tick();
    const first=watchers[0],delay=()=>[...page.timers][0]?.delay;
    assert.equal(delay(),10000);first.signal();first.signal();assert.equal(delay(),80);assert.equal(page.timers.size,1);
    page.poll();await tick();first.signal();first.signal();assert.equal(calls,2);
    complete();await tick();assert.equal(delay(),80);page.poll();await tick();assert.equal(delay(),10000);
    page.document.hidden=true;page.fire('visibilitychange');assert(first.closed);
    page.document.hidden=false;page.fire('visibilitychange');await tick();
    assert.equal(watchers.length,2);first.signal();assert.equal(delay(),10000);
    watchers[1].signal();assert.equal(delay(),80);
    page.btn('닫기').onclick();await tick();assert(watchers[1].closed);
    watchers[1].signal();assert.equal(page.timers.size,0);
    const fallback=start({script,api:{watch(){throw Error('blocked');}}});
    await tick();fallback.pick()[0].onclick();await tick();
    assert(fallback.dialog.open);assert.equal(fallback.timers.size,1);
  }
  await live(ui);
  await assert.rejects(live(ui.replace('dirty?80:every','every')),assert.AssertionError);
  const denied=start({api:{view:async()=>({...game('hidden'),operator:true,session:{}})}});
  await tick();denied.pick()[0].onclick();await tick();
  assert(!denied.dialog.open);assert.match(denied.el('message').textContent,/회원용/);
  console.log('PASS board PWA, three clubs, read-only refresh, retry, late response, sign-in, local links and 21-point 3-game rehearsal');
})().catch(e=>{console.error(e);process.exitCode=1;});
