// Run with the Auth + Database emulators on 19678 / 19679 (demo-minton-1216).
// Use the project's database rules and dependency versions in functions/package.json.
// NODE_PATH=./functions/node_modules GCLOUD_PROJECT=demo-minton-1216 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:19678 FIREBASE_DATABASE_EMULATOR_HOST=127.0.0.1:19679 node tools/verify-club-game-emulators.cjs
// Optional TEST_AGENT=GPT or TEST_AGENT=Pickle also requires jsdom 26 in NODE_PATH.
// Replay the three returned command fragments with fresh demo IDs, never real club links.
'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto'),http=require('node:http');
assert.equal(process.env.GCLOUD_PROJECT,'demo-minton-1216');
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:19678');
assert.equal(process.env.FIREBASE_DATABASE_EMULATOR_HOST,'127.0.0.1:19679');
process.env.FIREBASE_CONFIG=JSON.stringify({projectId:process.env.GCLOUD_PROJECT,databaseURL:'https://demo-minton-1216-default-rtdb.firebaseio.com'});
process.env.OFFICIAL_GRANT_SECRET=crypto.randomBytes(32).toString('hex');
const admin=require('firebase-admin'),api=require('../functions/index.js');
const app=admin.app(),db=app.database();
const seed=crypto.randomBytes(5).toString('hex');
const server=http.createServer((req,res)=>{
 if(req.method!=='POST'||req.url!=='/dailyClubGame'){res.writeHead(404);return res.end();}
 let body='';req.on('data',c=>body+=c);req.on('end',()=>{
  req.body=JSON.parse(body); req.header=req.get=name=>req.headers[name.toLowerCase()];
  res.status=n=>{res.statusCode=n;return res};
  res.json=v=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(v));};
  res.send=v=>typeof v==='string'?res.end(v):res.json(v);
  Promise.resolve(api.dailyClubGame(req,res)).catch(e=>{console.log('wrapper',e.message);res.status(500).json({error:'wrapper'});});
 });
});
async function user(label){
 const email=label+seed+'@example.test';
 const id_token=JSON.stringify({sub:label+seed,email,email_verified:true});
 const data={requestUri:'http://localhost',postBody:new URLSearchParams({providerId:'google.com',id_token}).toString(),returnSecureToken:true};
 const res=await fetch('http://127.0.0.1:19678/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=demo-key',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});
 const info=await res.json();if(!info.idToken)throw Error('auth '+info.error?.message);
 const auth=await admin.auth().verifyIdToken(info.idToken);
 assert(auth.email_verified&&auth.firebase.sign_in_provider==='google.com');
 return {email,uid:auth.uid,token:info.idToken,auth:{uid:auth.uid,token:auth}};
}
async function call(u,action,data={}){
 const headers={'content-type':'application/json'};
 if(u)headers.authorization='Bearer '+u.token;
 const res=await fetch('http://127.0.0.1:'+server.address().port+'/dailyClubGame',{method:'POST',headers,body:JSON.stringify({data:{action,...data}}),signal:AbortSignal.timeout(15000)});
 const body=await res.json();
 if(!res.ok)throw Object.assign(new Error(action+' '+body.error.message),{code:body.error.status});
 return body.result;
}
async function run(){
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const [owner,a,b,other]=await Promise.all(['owner','first','second','member'].map(user));
 console.log('auth emulator: 4 distinct Google identities',new Set([owner,a,b,other].map(x=>x.uid)).size);
 const members=Array.from({length:25},(_,i)=>({name:'연습'+String(i+1).padStart(2,'0'),memberId:'m'+i,grade:'B',gender:i%4?'남':'여',ageGroup:'40대',level:5,skillRating:4.63,isClubOfficial:i===0,membershipStatus:i===24?'withdrawn':'active'}));
 const club={name:'테스트 모임',id:'example',members};
 const roster=await require('../functions/roster-cloud').handle(db,owner.auth,{action:'create',club});
 const clubId=roster.id;
 const before=await db.ref('clubRosters/'+clubId).once('value');
 process.env.DAILY_CLUB_GAME_ALLOWED='';
 assert.deepEqual((await call(owner,'list')).clubs,[]);
 await assert.rejects(call(owner,'create',{clubId,courts:2}),e=>e.code==='PERMISSION_DENIED');
 process.env.DAILY_CLUB_GAME_ALLOWED=crypto.createHash('sha256').update(clubId).digest('hex');
 const own=await call(owner,'list');assert.equal(own.clubs.length,1);assert.equal(own.clubs[0].count,24);
 console.log('owner sees one shared roster, 24 active members');
 const grant=async(u,name)=>call(owner,'grant',{clubId,email:u.email,name});
 const denied=promise=>assert.rejects(promise,e=>e.code==='PERMISSION_DENIED');
 await denied(call(a,'create',{clubId,courts:2}));
 await denied(call(b,'grant',{clubId,email:a.email,name:'test'}));
 await grant(a,'운영가');await grant(b,'운영나');
 const admins=(await call(owner,'list')).clubs[0].officers;
 assert.equal(admins.length,2);
 for(const officer of [a,b]){
   await assert.rejects(require('../functions/roster-cloud').handle(db,officer.auth,{action:'read',id:clubId}),e=>e.code==='permission-denied');
 }
 console.log('neither officer gets direct access to the original roster');
 const [x,y]=await Promise.all([call(a,'list'),call(b,'list')]);
 assert.equal(x.clubs[0].owner,false);assert.equal(y.clubs[0].owner,false);assert(!x.clubs[0].officers);
 const first=admins.find(o=>o.email===a.email).officerId;
 const [ca,cb]=await Promise.all([call(a,'create',{clubId,courts:2}),call(b,'create',{clubId,courts:2})]);
 assert.equal(ca.gameId,cb.gameId);assert.notEqual(ca.created,cb.created);
 console.log('two officer simultaneous creates, one game with no owner connected');
 const gameId=ca.gameId;
 const view=u=>call(u,'view',{gameId});
 if(process.env.TEST_AGENT){

  const fs=require('node:fs'),vm=require('node:vm'),{JSDOM,VirtualConsole}=require('jsdom');
  const read=f=>fs.readFileSync(require('node:path').join(__dirname,'..',f),'utf8');
  const errors=[];
  const delay=ms=>new Promise(r=>setTimeout(r,ms));
  async function wait(f,label){
    for(let i=0;i<120;i++){if(f())return;await delay(25);}
    throw Error('wait '+label+' '+errors.join(',').slice(0,220));
  }
  const make=(html,url,u)=>{
    const log=new VirtualConsole();
    log.on('jsdomError',e=>{if(!e.message.includes('canvas'))errors.push(e.message);});
    const dom=new JSDOM(html,{runScripts:'dangerously',url,virtualConsole:log,pretendToBeVisual:true,beforeParse(w){
      w.confirm=()=>true;w.alert=s=>errors.push(s);w.HTMLElement.prototype.scrollIntoView=()=>{};
      w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
      w.HTMLDialogElement.prototype.close=function(){this.open=false;this.onclose?.()};
      w.matchMedia=()=>({matches:false,addEventListener(){},addListener(){}});w.ResizeObserver=class {observe(){} disconnect(){}};
      w.HTMLCanvasElement.prototype.getContext=()=>({measureText:s=>({width:11*s.length})});
      w.addEventListener('error',e=>errors.push(e.message));w.structuredClone=structuredClone;
      const auth={currentUser:u?{uid:u.uid,email:u.email}:null};
      w.testTransport={getApps:()=>[{name:'roster-cloud'}],getAuth:()=>auth,getFunctions:()=>({}),onAuthStateChanged:(_,f)=>f(auth.currentUser),
        httpsCallable:(_,name)=>async data=>{
          assert.equal(name,'dailyClubGame');
          try{let r=await call(u,data.action,data);
            if(data.action==='command')console.log('DOM',data.command.type,r.receipt.status,r.receipt.reason);
            return {data:r};
          }catch(e){e.code='functions/'+e.code.toLowerCase().replaceAll('_','-');throw e;}
        }};
    }});
    const w=dom.window,query=s=>w.document.querySelector(s);
    function boot(f){
      const src=read(f).replace(/await import\(root\+'firebase-(?:app|auth|functions)\.js'\)/g,'await window.testTransport');
      vm.runInContext(src,dom.getInternalVMContext());
    }
    return {w,query,boot};
  };
  const index=u=>{
    const r=make('<body></body>','https://example.test/badminton/index.html#club-games',u);
    r.boot('js/club-games.js');return r;
  };
  const adminUI=index(owner),officerUI=index(a);
  await wait(()=>adminUI.query('.cg-danger')&&officerUI.query('a'),'account');
  assert(!officerUI.query('.cg-danger'));
  assert.equal(new URL(officerUI.query('a').href).searchParams.get('id'),gameId);
  console.log('DOM admin and officer open same game, owner alone has revoke');
  const markup=read('checkin.html').replace(/<script src="((?:js|functions)\/[^"?]+)\?[^"]+"><\/script>/g,(_,file)=>'<script>'+read(file).replaceAll('</script>','<\\/script>')+'</script>');
  const mode=process.env.TEST_AGENT;assert(["GPT","Pickle"].includes(mode));const srcURL=new URL(officerUI.query("a").href);srcURL.searchParams.set("round",(await view(a)).gameDate);if(mode==="GPT")srcURL.searchParams.set("utm_source","chatgpt.com");const open=u=>{const r=make(markup,srcURL.href,u);r.boot('js/club-checkin.js');return r;};
  const {w,query:q}=open(a);
  const live=()=>q('.club-account p')?.textContent+' '+q('#toast')?.textContent+' '+q('#fieldError')?.textContent;
  const field=()=>q('#fieldDialog');
  const state=()=>w.officialTaskState();
  await wait(()=>q('.official-prep-roster'),'prep');
  q('.official-prep-roster').click();
  assert.equal(w.document.querySelectorAll('#replacePickerList .replace-picker-row').length,24);
  q('#replacePickerFoot .rp-clear').click();
  for(let n=20;n<24;n++)w.document.querySelectorAll('#replacePickerList .replace-picker-row')[n].click();
  assert(q('#replacePickerFoot .rp-state').textContent.includes('20명'));
  q('.roster-setup-actions .rp-go').click();
  await wait(()=>q('.official-prep-head').textContent.includes('20명'),live());
  for(let i=0;i<2;i++){
    const id=w.clubCheckin.actor.id;
    w.openOfficialCourtCompose(id,i+1);
    const players=(await view(a)).session.players;
    for(let j=i*4;j<i*4+4;j++)await w._officialComposeToggle(players.find(p=>p.name==='연습'+String(j+1).padStart(2,'0')).id);
    await wait(()=>q('.official-prep-head').textContent.includes((i+1)+'/2코트'),live());
  }
  q('.official-prep-start').click();
  await wait(()=>state()?.active?.length===2,live());
  let v=await view(a);assert.equal(v.session.players.length,20);
  console.log('DOM 24 candidates -> 20 selected -> 2 courts',v.session.event.active.map(m=>[m.t1,m.t2]));
  const fragments=[
   '%EC%97%B0%EC%8A%B501%20%EC%97%B0%EC%8A%B502%20%EC%98%88%EC%95%BD',
   '1%EC%BD%94%ED%8A%B8%20%EC%97%B0%EC%8A%B503%20%EB%8C%80%EC%8B%A0%20%EC%97%B0%EC%8A%B517%20%EA%B5%90%EC%B2%B4',
   '%EC%97%B0%EC%8A%B521%20%EB%8F%84%EC%B0%A9'];
  async function submit(line){
    const before=(await view(a)).session.serverRevision;
    w.location.hash='desk='+fragments.shift();
    await wait(()=>field().open,'draft '+live());
    assert.equal(q('#fieldInput').value,line);
    assert.equal((await view(a)).session.serverRevision,before);
    await q('#fieldForm').onsubmit({preventDefault(){}});
    v=await view(a);
    console.log('DOM result',line,live());
    assert.equal(v.session.serverRevision,before+1);
  }
  let m=v.session.event.active[0];
  await submit(m.t1.join(' ')+' 예약');
  assert(v.session.reservations.length);
  m=v.session.event.active[0];

  const sub=v.session.players.find(p=>p.name==='연습17');
  await submit(m.court+'코트 '+m.t2[0]+' 대신 '+sub.name+' 교체');
  assert(v.session.event.active[0].playerIds.includes(sub.id));
  await submit('연습21 도착');
  assert.equal(v.session.players.length,21);
  const pub=open(null);
  await wait(()=>pub.query('.cb-row'),'public');
  assert(!pub.w.clubCheckin.actor);
  assert(!pub.w.document.body.innerHTML.includes('연습24'));
  const rev=v.session.serverRevision;
  w.location.hash='desk='+encodeURIComponent('연습22 도착');
  await wait(()=>field().open,'last draft');
  const btn=Array.from(adminUI.w.document.querySelectorAll('.cg-line')).find(r=>r.textContent.includes(a.email)).querySelector('.cg-danger');
  btn.click();
  await wait(()=>adminUI.w.document.querySelectorAll('.cg-danger').length===1,'revoke');
  await q('#fieldForm').onsubmit({preventDefault(){}});
  await wait(()=>!w.clubCheckin.actor&&q('.cb-row'),'downgrade '+live());
  assert(!field().open&&!q('#fieldInput').value&&!q('#officialPanel').textContent);
  assert(!w.document.body.innerHTML.includes('연습24'));
  assert.equal((await view(b)).session.serverRevision,rev);
  assert((await view(b)).operator);
  assert.deepEqual(errors,[]);
  console.log('DOM revoke: in-flight draft denied, no confidential data left, officer B still approved');
  await delay(100);assert.deepEqual(errors,[]);console.log(mode,"3/3");

  return;
 }
 let va=await view(a),vb=await view(b);
 assert.equal(va.session.arrivalCandidates.length,24);
 assert(!JSON.stringify(va).includes('@example.test'));
 assert.notEqual(va.scope,vb.scope);
 assert.equal(va.session.players.length,0);
 for(const user of [null,other]){
  const r=await view(user);assert.equal(r.operator,false);assert(r.board);
  assert(!r.session&&!r.scope&&!r.requests&&!JSON.stringify(r).includes('연습'));
 }
 const send=async(u,v,type,args={},op=crypto.randomBytes(12).toString('hex'))=>call(u,'command',{scope:v.scope,gameId,command:{type:'official-'+type,actorPlayerId:v.actor.id,operationId:op,createdAt:Date.now(),...args}});
 const pass=async(...args)=>{const r=await send(...args);assert.equal(r.receipt.status,'applied',args[2]+': '+r.receipt.reason);return r;};
 const events=[];
 va=await pass(a,va,'roster-setup',{candidateKeys:va.session.arrivalCandidates.slice(0,20).map(p=>p.candidateKey),status:'wait'});
 va=await pass(a,va,'operation-start');
 assert.equal(va.session.event.active.length,2);assert.equal(va.session.players.length,20);
 assert.equal(va.session.players[0].skillRating,4.63);
 console.log('nonplaying officer publishes 20 people, two active courts; scores preserved');
 const desk=require('../js/field-desk.js');
 async function ai(u,v,line,kind){
  const base=new URL('https://example.test/badminton/checkin.html?id='+gameId);
  const game={gameId,gameDate:v.gameDate,actor:v.actor,scope:v.scope};
  const url=new URL(desk.deskLink(base,gameId,false,game)+'#desk='+encodeURIComponent(line));
  assert(desk.validDesk(url,gameId,game));
  const s=v.session,e=s.event;
  const parsed=desk.plan(new URLSearchParams(url.hash.slice(1)).get('desk'),{actor:v.actor,active:e.active,next:e.next},s.players,desk.scopedArrivals(s.arrivalCandidates,s.arrivalClub));
  assert.equal(parsed.kind,kind);
  let r;
  if(kind==='예약'){
    r=await pass(u,v,'partner-reservation',{playerIds:parsed.ids});
    assert(r.session.reservations.some(item=>item.team1.join()===parsed.ids.join()));
  }else if(kind==='코트'){
    const m=parsed.match;
    r=await pass(u,v,'active-replace',{matchId:m.id,court:m.court,expectedStartedAt:m.startedAt,expectedPlayerIds:m.playerIds,outPlayerId:parsed.ids[0],inPlayerId:parsed.ids[1],expectedInMatchId:''});
    assert(r.session.event.active.find(m2=>m2.id===m.id).playerIds.includes(parsed.ids[1]));
  }else{
    const c=s.arrivalCandidates.find(c=>c.candidateKey===parsed.key);
    r=await pass(u,v,'player-add',{playerId:'dpv2_'+c.memberId,candidateKey:parsed.key,memberId:c.memberId,expectedName:c.name});
    assert(r.session.players.some(p=>p.memberId===c.memberId&&p.status==='wait'));
  }
  events.push([kind,r.session.serverRevision]);return r;
 }
 async function operations(user,v,court){
  let m=v.session.event.active[court];
  v=await ai(user,v,m.t1.join(' ')+' 예약','예약');
  m=v.session.event.active[court];
  const queued=v.session.event.next.flatMap(q=>q.playerIds);
  const sub=v.session.players.find(p=>p.status==='wait'&&!queued.includes(p.id));
  v=await ai(user,v,m.court+'코트 '+m.t2[0]+' 대신 '+sub.name+' 교체','코트');
  return ai(user,v,v.session.arrivalCandidates[0].name+' 도착','도착');
 }
 va=await operations(a,va,0);
 vb=await view(b);
 assert.equal(vb.session.players.length,21);
 const publicView=await view(other);assert.equal(publicView.board.active.length,2);
 assert(!/arrivalCandidates|skillRating|email|level|memberId|official|scope|grade|연습24/i.test(JSON.stringify(publicView)));
 const old=va;
 const rev=vb.session.serverRevision;
 await call(owner,'revoke',{clubId,officerId:first});
 assert.equal((await view(a)).operator,false);
 assert.equal((await call(a,'list')).clubs.length,0);
 await denied(call(a,'create',{clubId,courts:2}));
 await denied(send(a,old,'settings-update',{courts:3,expectedCourts:2}));
 await denied(ai(a,old,'연습22 도착','도착'));
 await denied(send(a,vb,'settings-update',{courts:3,expectedCourts:2}));
 assert.equal((await view(b)).session.serverRevision,rev);
 console.log('revoke: old open session, existing AI, new create, other role scope all refused; revision unchanged',rev);
 vb=await operations(b,vb,1);
 assert.equal(vb.session.players.length,22);
 assert.equal((await view(owner)).session.serverRevision,vb.session.serverRevision);
 assert.equal((await view(null)).board.active.length,2);
 console.log('other officer continues: six AI link actions confirmed',JSON.stringify(events));
 await grant(a,'운영가');
 va=await view(a);assert(va.operator);assert.notEqual(va.scope,old.scope);
 await denied(send(a,old,'settings-update',{courts:3,expectedCourts:2}));
 await assert.rejects(call(owner,'revoke',{clubId,officerId:first}),e=>e.code==='ABORTED');
 assert((await view(a)).operator);
 await denied(send(other,va,'settings-update',{courts:3,expectedCourts:2}));
 const secondGame=await call(owner,'create',{clubId,courts:3});
 assert.equal(secondGame.gameId,gameId);assert.equal(secondGame.created,false);
 process.env.DAILY_CLUB_GAME_ALLOWED='';
 for(const u of [owner,b,null])await assert.rejects(view(u),e=>e.code==='NOT_FOUND');
 await assert.rejects(send(b,vb,'settings-update',{courts:3,expectedCourts:2}),e=>e.code==='NOT_FOUND');
 console.log('unlicensed roster owner blocked, removing the club blocks all links');
 const latest=await db.ref('clubRosters/'+clubId).once('value');
 assert.deepEqual(latest.val(),before.val());
 console.log('reapproval changes scope; old operation denied; original roster unchanged; anonymous reads display only');

}
run().catch(e=>{console.error(e.message,e.code,e.stack.split('\n').slice(1,5));process.exitCode=1;}).finally(async()=>{
 server.closeAllConnections();server.close();await app.delete();setTimeout(()=>process.exit(process.exitCode||0),250);
});
