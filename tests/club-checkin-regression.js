'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const sessionEngine=require('../functions/daily-club-session');
const {board}=require('../functions/daily-club-game');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
const html=read('checkin.html');
const inline=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]).find(s=>s.includes('function renderEvent('));
const code=read('js/club-checkin.js').replace(/await import\(root\+'firebase-(?:app|auth|functions)\.js'\)/g,'await sdk');
const gameId='C'+'6b'.repeat(16);
const actor={id:'op_'+'34'.repeat(8),name:'테스트임원'};
const club={name:'연습모임',members:Array.from({length:9},(_,i)=>({
  name:'가상'+(i+1),memberId:'test'+(i+1),gender:'F',grade:'C',level:6
}))};
const now=Date.now();
let game=sessionEngine.create(club,gameId,now,now+3600000,1);
let scope='a'.repeat(32),allowed=false,intercept;
const snapshots=()=>{
  const info={gameDate:'2027-01-09',clubName:club.name};
  return allowed?{...info,actor,operator:true,scope,session:structuredClone(game.session),
    requests:Object.entries(game.requests).map(([key,row])=>({key,...row}))}
    :{...info,operator:false,board:board(game.session)};
};
const calls=[],errors=[],links=[],connections=[];
const auth={currentUser:null};
let changed;
function account(user){auth.currentUser=user;changed(user);}
const sdk={
  getApps:()=>[{name:'roster-cloud'}],getAuth:app=>{assert.equal(app.name,'roster-cloud');return auth;},
  getFunctions:(app,region)=>{assert.equal(region,'us-central1');return app;},
  onAuthStateChanged:(_,fn)=>{changed=fn;changed(auth.currentUser);},
  GoogleAuthProvider:class {setCustomParameters(p){assert.equal(p.prompt,'select_account');}},
  signInWithPopup:async()=>account({uid:'user-1'}),
  signOut:async()=>account(null),
  httpsCallable:(app,name)=>{
    assert.equal(name,'dailyClubGame');
    return async body=>{
      calls.push(body);
      assert.equal(body.gameId,gameId);
      if(intercept){const callback=intercept;intercept=null;return callback(body);}
      if(body.action==='view')return {data:snapshots()};
      assert.equal(body.action,'command');
      assert.equal(body.scope,scope);
      assert.equal(body.command.actorPlayerId,actor.id);
      assert.ok(allowed&&auth.currentUser);
      try{
        const result=sessionEngine.command(game,{actor,command:body.command,secret:'fixture',now:Date.now()});
        game=result.root;
        if(!result.receipt.ok)errors.push(result.receipt.reason);
        return {data:{...snapshots(),receipt:result.receipt}};
      }catch(e){errors.push(e.message);throw e;}
    };
  }
};
class Node {
  constructor(id){this.id=id;this.children=[];this.dataset={};this.value='';this.hidden=false;this.open=false;
    this.classList={add(){},remove(){},toggle(){}};}
  replaceChildren(...children){this.innerHTML='';this.textContent='';this.children=children;}
  append(...children){this.children.push(...children);}
  setAttribute(){} focus(){} reset(){} close(){this.open=false;}
  closest(){return null;}contains(){return false;}querySelectorAll(){return [];}querySelector(){return null;}
  insertBefore(){}addEventListener(){}showModal(){this.open=true;}
}
const nodes={};
const el=id=>nodes[id]??=new Node(id);
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const events={},timers={};
const listen=(name,fn)=>events[name]=fn;
const doc={
  body:el('body'),head:el('head'),getElementById:el,hidden:false,
  createElement:tag=>new Node(tag),querySelector:el,querySelectorAll:()=>[],addEventListener:listen
};
const ctx=vm.createContext({
  document:doc,sdk,URLSearchParams,location:{search:'?id='+gameId+'&sample=1'},navigator:{userAgent:'',onLine:true},
  localStorage:{getItem:()=>JSON.stringify({playerId:'saved-member'}),removeItem(){},setItem(){}},
  KokMemberLink:{waitForData(){},ready(){links.push('ready');},show(state){links.push(state);},validId:()=>false},
  alert:()=>{},confirm:()=>true,requestAnimationFrame:()=>{},setTimeout:()=>{},clearTimeout:()=>{},
  MutationObserver:class{observe(){}},fieldDeskConnection:v=>connections.push(v),
  addEventListener:listen,setInterval:(fn,ms)=>timers[ms]=fn
});
ctx.window=ctx;
const run=s=>vm.runInContext(s,ctx);
const test=async()=>{
  run(inline.slice(0,inline.lastIndexOf('\nboot();')));
  run('boot()');
  const version=read('index.html').match(/<meta name="app-version" content="([^"]+)"/)[1];
  assert.equal(doc.head.children[0].src,'js/club-checkin.js?v='+version);
  assert.equal(run('db'),null);
  assert.equal(run('isSampleMode()'),false);
  assert.equal(run('getLastSent()'),null);
  run(code);
  await tick();
  const page=ctx.clubCheckin;
  const login=el('.hero').children.at(-1);
  const status=el('main.wrap').children.at(-1);
  assert.equal(links.at(-1),'ready');
  assert.equal(page.actor,null);
  assert.equal(status.hidden,false);
  assert.equal(page.canOperate(),false);
  assert.equal(calls.length,1);
  assert.deepEqual(Object.keys(calls[0]).sort(),['action','gameId']);
  await login.onclick();await tick();
  assert.equal(page.actor,null,'unapproved account sees only the public board');
  allowed=true;
  await timers[10000]();
  assert.equal(links.at(-1),'ready');
  assert.equal(page.canOperate(),true);
  assert.equal(connections.at(-1),true);
  assert.equal(page.actor.id,actor.id);
  assert.equal(run('session.players.length'),0);
  assert.equal(run('voteSummary().current'),0);
  assert.match(el('officialPanel').innerHTML,/openOfficialRosterPick/);
  assert.doesNotMatch(el('officialPanel').innerHTML,/sendOfficialTemporaryGrant|sendOfficialSessionRollover/);
  assert.equal(status.hidden,true);
  run('openOfficialRosterPick(clubCheckin.actor.id);toggleOfficialRosterSetupAll();toggleOfficialRosterSetupCandidate("roster:test9")');
  await run('sendOfficialRosterSetup(clubCheckin.actor.id)');
  assert.deepEqual(errors,[]);
  assert.equal(run('voteSummary().current'),8);
  await run('sendOfficialOperationStart(clubCheckin.actor.id)');
  assert.deepEqual(errors,[]);
  assert.equal(run('session.event.operationStarted'),true);
  assert.equal(el('officialQuickMenu').hidden,false);
  assert.ok(run('officialTaskState().actor.id===clubCheckin.actor.id'));
  timers[1000]();
  let resolve;
  const stale={data:snapshots()};
  intercept=()=>new Promise(done=>resolve=done);
  const delayed=timers[10000]();
  await run('sendOfficialArrival(clubCheckin.actor.id,"roster:test9")');
  resolve(stale);await delayed;
  assert.deepEqual(errors,[]);
  assert.equal(run('session.players.length'),9,'an old read must never overwrite a later command');
  assert.equal(run('session.players.some(p=>p.id===clubCheckin.actor.id)'),false);
  const count=()=>calls.filter(c=>c.action==='command').length;
  assert.equal(count(),3);
  await run('sendOfficialTemporaryGrant(clubCheckin.actor.id,session.players[0].id)');
  assert.equal(count(),3,'the delegated operator cannot grant another role');
  el('fieldDialog').open=true;
  el('fieldInput').value='test';
  el('fieldNow').innerHTML='test';
  allowed=false;
  await timers[10000]();
  assert.equal(page.actor,null);
  assert.equal(page.scope,'');
  assert.equal(page.gameDate,'');
  assert.equal(run('session'),null);
  assert.equal(run('officialRequests.length'),0);
  assert.equal(el('officialQuickMenu').hidden,true);
  assert.equal(el('officialPanel').innerHTML,'');
  assert.equal(el('fieldInput').value,'');
  assert.equal(el('fieldDialog').open,false);
  assert.equal(el('fieldNow').innerHTML,'');
  assert.equal(connections.at(-1),false);
  assert.equal(status.hidden,false);
  assert.equal(await page.command({actorPlayerId:actor.id}),false);
  assert.equal(count(),3);
  allowed=true;scope='b'.repeat(32);
  await timers[10000]();
  assert.equal(page.scope,scope);
  intercept=async()=>{allowed=false;throw {code:'functions/permission-denied'};};
  assert.equal(await page.command({actorPlayerId:actor.id,type:'official-player-status'}),false);
  assert.equal(page.actor,null);
  assert.equal(count(),4);
  assert.equal(calls.at(-1).action,'view');
  allowed=true;
  await timers[10000]();
  assert.equal(page.canOperate(),true);
  intercept=()=>new Promise(done=>resolve=done);
  const beforeLogout=timers[10000]();
  allowed=false;
  await login.onclick();
  await tick();
  resolve(stale);await beforeLogout;
  assert.equal(page.canOperate(),false);
  assert.equal(page.actor,null);
  assert.equal(run('session'),null);
  assert.equal(status.hidden,false);
  assert.equal(login.textContent,'임원 Google 로그인');
  doc.hidden=true;
  const previous=calls.length;
  await timers[10000]();
  assert.equal(calls.length,previous);
  doc.hidden=false;
  await events.visibilitychange();await tick();
  assert.equal(calls.length,previous+1);
  intercept=async()=>{throw {code:'functions/not-found'};};
  await timers[10000]();
  assert.equal(links.at(-1),'expired');
  // Re-enter the actual module with a staff link on a signed-in owner's
  // device. No previous local role, Google fallback or secret in share links.
  const token='6'.repeat(64),staffPass={key:'5'.repeat(64),proof:'a'.repeat(64)};
  ctx.location.hash='#staff='+token;
  ctx.location.pathname='/badminton/checkin.html';
  ctx.history={replaceState(a,b,c){assert.equal(c,ctx.location.pathname+'?id='+gameId);ctx.location.hash='';}};
  const saved=new Map();
  ctx.sessionStorage={getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v),removeItem:k=>saved.delete(k)};
  let choose;
  ctx.clubStaffUI={clear(){},join(opts){choose=opts;assert.equal(opts.token,token);}};
  auth.currentUser={uid:'owner'};allowed=true;
  const n=calls.length;
  run(code);await tick();
  assert.equal(ctx.location.hash,'');
  assert.equal(calls.length,n);
  assert(choose.valid());
  await choose.finish(staffPass);await tick();
  assert(page.canOperate());
  assert.equal(el('.hero').children.at(-3).textContent,'임원 나가기');
  assert.equal(calls.at(-1).staffPass.proof,staffPass.proof);
  assert(!calls.at(-1).dayPass);
  intercept=async()=>{throw {code:'functions/permission-denied'};};
  await timers[10000]();await timers[10000]();
  assert.equal(page.canOperate(),false);
  assert.equal(page.actor,null);
  assert.equal(saved.size,0);
  assert.equal(calls.length,n+2,'no fallback to logged-in host on revocation');
  console.log('club-checkin regression passed');
};
test().catch(error=>{console.error(error);process.exitCode=1;});
