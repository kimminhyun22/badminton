'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const source=require('node:fs').readFileSync(require.resolve('../js/court-call'),'utf8');

// Drive real main and board button handlers. No network, device output or OS controls.
function open({team=false,board=false,kakao=true,mode='ambient',rejected=false,script=source}={}){
  const nodes=[],players=[],timers=new Map(),noop=()=>{};
  const setTimeout=(fn,ms)=>{timers.set(fn,ms);return fn;},clearTimeout=fn=>timers.delete(fn);
  class Element{
    style={};dataset={};parts={};children=[];classList={toggle:noop};
    setAttribute=noop;addEventListener=noop;after=noop;focus=noop;
    constructor(){nodes.push(this);}
    get firstElementChild(){return this.querySelector('open');}
    get lastElementChild(){return this.querySelector('now');}
    get parentElement(){return host;}
    closest(){return host;}
    append(...els){this.children.push(...els);}
    prepend(...els){this.children.unshift(...els);}
    querySelector(k){return this.parts[k]??=new Element();}
    replaceChildren(){this.children=[];}
    showModal(){this.open=true;}
    close(){this.open=false;this.onclose?.();}
    find(k){if(this.dataset.pa===k)return this;for(const n of this.children){const a=n.find(k);if(a)return a;}}
  }
  const host=new Element();host.open=board;
  const document={hidden:false,body:new Element(),createElement:()=>new Element(),
    addEventListener:noop,querySelector:()=>host.open?host:null};
  const session={type:mode};
  class Audio{
    paused=true;volume=1;muted=false;currentTime=0;calls=0;
    constructor(src){this.src=src;players.push(this);}
    play(){
      this.calls++;this.mode=session.type;this.paused=false;
      return rejected?Promise.reject(Error('blocked')):Promise.resolve();
    }
    pause(){this.paused=true;this.onpause?.();}
  }
  const window={AudioContext:class{},Audio,addEventListener:noop,setTimeout};
  const navigator={userAgent:kakao?'Mobile KAKAOTALK 1.0':'Safari',audioSession:session};
  const ctx={window,navigator,document,HTMLDialogElement:Element,crypto,setTimeout,clearTimeout,
    setInterval:()=>1,clearInterval:noop};
  vm.runInNewContext(script,ctx);
  const controls=ctx.CourtCall.create(new Element(),new Element());
  const state={key:'test',ready:true,team,board:{active:[],next:[],operationStarted:true},
    local:controls.device,courts:[],lines:()=>{throw Error('unexpected lookup');}};
  const sync=ctx.CourtCall.mainSender(()=>state);sync();
  const [dock,sheet]=document.body.children;
  const now=dock.lastElementChild,grid=sheet.querySelector('.pa-choices');
  const byTitle=text=>nodes.find(n=>n.textContent===text);
  const tap=kind=>{
    if(board){
      byTitle('안내방송 ▾').onclick();
      return byTitle('전체 공지 · 중앙으로').onclick();
    }
    dock.firstElementChild.onclick();
    const btn=grid.find(kind);assert.equal(btn.disabled,false);return btn.onclick();
  };
  const timeout=()=>{
    const fn=[...timers.keys()].find(f=>timers.get(f)===6000);
    assert(fn,'missing startup or stalled-media watchdog');fn();
  };
  return {players,session,timers,state,sync,tap,timeout,controls,sheet,grid,
    status:()=>now.querySelector('small').textContent,
    error:()=>sheet.querySelector('p').textContent,
    stop:()=>now.querySelector('button').onclick()};
}
async function verify(opts,kind){
  const r=open(opts);
  if(kind==='closing'){r.state.ended=true;r.sync();}
  await r.tap(kind);
  const p=r.players[0];assert.equal(p.src,'./audio/'+kind+'.mp3');
  assert.equal(p.mode,'playback');assert.match(r.status(),/준비 중/);
  p.onplaying();assert.match(r.status(),/준비 중/,'playing without progress');
  p.currentTime=.25;p.ontimeupdate();assert.match(r.status(),/재생 중/);
  p.ended=true;p.onpause();p.onended();
  assert.equal(r.session.type,'ambient');assert.equal(r.controls.playing(),false);
  assert.equal(r.players.length,1);assert.equal(p.calls,1);assert.equal(r.timers.size,0);
}
test('officer main and board acknowledge only moving playback once, team and daily',async()=>{
  for(const team of [false,true]){
    for(const k of ['notice','warmup','finish','closing'])await verify({team},k);
    await verify({team,board:true},'notice');
  }
});
test('Kakao shows a manual browser hint only on the local Kakao menu; play rejection is visible',async()=>{
  for(const kakao of [true,false]){
    const r=open({kakao,rejected:true});await r.tap('notice');
    assert.equal(r.sheet.open,true);assert.match(r.error(),/음량/);
    assert.equal(r.grid.children.some(n=>/카톡.+기본 브라우저/.test(n.textContent)),kakao);
    assert.equal(r.session.type,'ambient');assert.equal(r.players[0].calls,1);
  }
});
test('a blocked, paused, muted, stalled or prematurely ended player does not count as success or retry',async()=>{
  for(const event of ['no-playing','stalled','paused','muted','volume','ended','error']){
    const r=open();await r.tap('notice');const p=r.players[0];
    if(event==='no-playing'){p.currentTime=.5;p.ontimeupdate();assert.match(r.status(),/준비 중/);r.timeout();}
    else if(event==='stalled'){p.onplaying();p.currentTime=.1;p.ontimeupdate();p.ontimeupdate();r.timeout();}
    else if(event==='paused')p.pause();
    else if(event==='ended')p.onended();
    else if(event==='error')p.onerror();
    else{p[event]=event==='muted'?true:0;p.onplaying();assert.equal(p[event],event==='muted'?true:0);}
    assert.equal(p.calls,1);assert.equal(p.paused,true);
    assert.equal(r.timers.size,0);assert.equal(r.sheet.open,true);assert.match(r.error(),/음량/);
    assert.equal(r.controls.playing(),false);assert.equal(r.session.type,'ambient');
  }
});
test('manual stop drops callbacks and preserves an externally changed audio session',async()=>{
  for(const mode of ['auto','play-and-record']){
    const r=open({mode});await r.tap('notice');const p=r.players[0];
    assert.equal(p.mode,mode==='auto'?'playback':mode);
    const late=[p.onplaying,p.ontimeupdate,p.onerror,p.onended];
    r.session.type='play-and-record';r.stop();p.currentTime=.25;late.forEach(fn=>fn());
    assert.equal(r.session.type,'play-and-record');assert.equal(r.timers.size,0);
    assert.equal(r.controls.playing(),false);assert.equal(r.sheet.open,false);
    assert.equal(r.players.length,1);assert.equal(p.calls,1);
  }
});
test('guards against transient audio routing and false positive playback',async()=>{
  for(const [from,to] of [["session.type='playback'","session.type='transient'"],['starting:!job','starting:false']]){
    const script=source.replace(from,to);assert.notEqual(script,source);
    await assert.rejects(verify({script},'notice'),{name:'AssertionError'});
  }
});
