'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {randomUUID}=require('node:crypto');
const {change}=require('../functions/roster-cloud');
const {reconcile,incoming}=require('../js/roster-cloud');
const script=fs.readFileSync('js/roster-cloud.js','utf8');
const KEY='badminton_rosters_v1',BIND='minton_roster_cloud_v1_test',BACK='minton_roster_before_cloud_v1';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const member=(name,grade='C')=>({name,gender:'F',grade,level:4,ageGroup:'40대',memberId:'id-'+name,isClubOfficial:false});
const roster=(id,members)=>({id,name:'E2E',members});
const unrelated={...roster('other',[member('T90')]),name:'E2E2'};
class Element{
  constructor(tag){this.tag=tag;this.dataset={};this.children=[];}
  append(e){this.children.push(e);e.parent=this;}
  replaceChildren(){this.children.forEach(e=>e.parent=null);this.children=[];}
  get isConnected(){return this.tag==='body'||!!this.parent?.isConnected;}
  showModal(){this.open=true;}
  close(){this.open=false;this.onclose?.();}
  setAttribute(){}
  all(){return [this,...this.children.flatMap(c=>c.all())];}
}
async function device(server,clubs,setup=false){
  const events={},body=new Element('body'),calls=[],errors=[];
  const values=new Map([[KEY,JSON.stringify({_lvVersion:2,clubs})],['match','untouched']]);
  const get=k=>JSON.parse(values.get(k)||'{}'),put=(k,v)=>values.set(k,JSON.stringify(v));
  const on=(k,f)=>events[k]=f;
  const doc={body,head:new Element('head'),createElement:t=>new Element(t),addEventListener:on,
    querySelector:()=>doc.editing,querySelectorAll:()=>[]};
  const auth={currentUser:{uid:'test'}};
  const sdk={getApps:()=>[],initializeApp:()=>({}),getAuth:()=>auth,getFunctions:()=>({}),
    onAuthStateChanged:(_,f)=>f(auth.currentUser),httpsCallable:()=>async data=>{
      calls.push(data.action);
      if(data.action==='save'){
        server.doc=change(server.doc,'test',JSON.parse(JSON.stringify(data)),Date.now());
        if(server.drop){server.drop=false;throw Error('offline');}
      }
      if(data.action==='read'&&server.onRead)server.onRead();
      const {club,id,owner,revision,updatedAt}=server.doc,d={club,id,owner,revision,updatedAt};
      return {data:structuredClone(data.action==='list'?{clubs:[d]}:d)};
    }};
  const ctx={sdk,crypto:{randomUUID},document:doc,auth,navigator:{onLine:true},
    localStorage:{getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v)},
    window:{KokMatchFirebaseConfig:{},addEventListener:on,dispatchEvent(){},refreshRosterAfterCapture(d){ctx.shown=d;}},
    location:{hash:setup?'#roster-sync':''},CustomEvent:class{},confirm:()=>true,alert:m=>errors.push(m),
    setInterval:f=>events.poll=f,Date:class extends Date{static now(){return ctx.now;}},now:100000};
  vm.runInNewContext(script.replaceAll(/await import\(root\+'firebase-(?:app|auth|functions)\.js'\)/g,'await sdk'),ctx);
  await tick();
  const find=name=>body.all().find(e=>e.tag==='button'&&e.textContent===name);
  return {get,put,doc,ctx,errors,calls,find,values,open:ctx.window.openRosterCloud,
    run:async(k='poll',ms=60001)=>{ctx.now+=ms;await events[k]();await tick();},
    click:async k=>{assert.ok(find(k),k);await find(k).onclick();await tick();assert.deepEqual(errors,[]);}};
}
async function test(){
  const original=roster('orig',[{...member('T01'),skillRating:2},member('T02'),member('T04')]);
  const server={doc:{club:original,id:'remote',owner:'test',revision:2,updatedAt:1}};
  const local=roster('mac',[{...member('T01','B'),memberId:'mac-1'},member('T02'),member('T03')]);
  const mac=await device(server,[local,unrelated]);
  mac.ctx.rosterSkillLevel=m=>m.skillRating+1;
  await mac.open();
  assert(!mac.find('이 기기 명부 모두 서버에 저장'));
  await mac.click('이 기기를 기준으로 연결');
  assert.equal(server.doc.revision,3);
  assert.equal(server.doc.club.id,'orig');
  assert.equal(server.doc.club.members[0].memberId,'id-T01');
  assert.equal(server.doc.club.members[0].grade,'B');
  assert.equal(server.doc.club.members[0].skillRating,2);
  assert.equal(server.doc.club.members[3].membershipStatus,'withdrawn');
  assert.equal(mac.get(KEY).clubs[0].members[0].memberId,'mac-1');
  assert.deepEqual(mac.get(KEY).clubs[1],unrelated);
  assert.deepEqual(mac.get(BACK).clubs[0],local);
  assert.equal(mac.get(BIND).mac.mode,'source');
  const old=roster('pad',[{...member('T01'),memberId:'pad-1'},member('T02')]);
  const pad=await device(server,[unrelated,old],true);
  assert(!pad.find('이 기기를 기준으로 연결'));
  await pad.click('자동 수신 시작');
  assert.equal(pad.get(BIND).pad.mode,'receive');
  assert.equal(pad.get(KEY).clubs.length,2);
  assert.equal(pad.get(KEY).clubs[1].members[0].memberId,'pad-1');
  assert.equal(pad.get(KEY).clubs[1].members[0].grade,'B');
  assert.equal(pad.get(KEY).clubs[1].members[3].membershipStatus,'withdrawn');
  const changeLocal=fn=>{const data=mac.get(KEY);fn(data.clubs[0].members);mac.put(KEY,data);};
  changeLocal(a=>{a[0].grade='A';a[1].membershipStatus='withdrawn';a.push(member('T05'));});
  server.drop=true;
  await mac.run();assert(mac.get(BIND).mac.pending);
  await mac.run();assert(!mac.get(BIND).mac.pending);assert.equal(server.doc.revision,4);
  pad.doc.editing=true;await pad.run();assert.equal(pad.get(BIND).pad.revision,3);
  pad.doc.editing=false;pad.ctx.navigator.onLine=false;await pad.run();
  assert.equal(pad.get(BIND).pad.revision,3);
  pad.ctx.navigator.onLine=true;await pad.run('online',5);
  assert.equal(pad.get(BIND).pad.revision,4);
  assert.equal(pad.ctx.shown.clubs[1].members[0].grade,'A');
  assert.equal(pad.get(KEY).clubs[1].members[1].membershipStatus,'withdrawn');
  assert.equal(pad.get(KEY).clubs[1].members[4].name,'T05');
  const reads=pad.calls.length;
  await pad.run('poll',5000);assert.equal(pad.calls.length,reads);
  changeLocal(a=>{delete a[1].membershipStatus;});await mac.run();
  pad.doc.hidden=true;await pad.run();assert.equal(pad.get(BIND).pad.revision,4);
  pad.doc.hidden=false;await pad.run('visibilitychange',1);
  assert.equal(pad.get(KEY).clubs[1].members[1].membershipStatus,undefined);
  assert.equal(pad.get(BIND).pad.revision,5);
  const edited=pad.get(KEY);edited.clubs[1].members[0].grade='E';pad.put(KEY,edited);
  changeLocal(a=>a[1].grade='B');await mac.run();await pad.run();
  assert.deepEqual(pad.get(KEY),edited);assert.equal(pad.get(BIND).pad.revision,5);
  await pad.open();await pad.click('백업 후 다시 받기');
  assert.deepEqual(pad.get(BACK),edited);assert.equal(pad.get(BIND).pad.revision,6);
  assert(!pad.calls.includes('save')&&!pad.calls.includes('create'));
  assert.deepEqual(pad.get(KEY).clubs[0],unrelated);assert.equal(pad.values.get('match'),'untouched');
  const fresh=await device(server,[],true);await fresh.click('자동 수신 시작');
  assert.equal(fresh.get(KEY).clubs[0].id,'orig');
  changeLocal(a=>a[1].grade='A');await mac.run();
  server.onRead=()=>{fresh.ctx.auth.currentUser={uid:'another'};};
  await fresh.run();assert.equal(fresh.get(BIND).orig.revision,6);
  server.onRead=()=>{pad.doc.editing=true;};
  await pad.run();assert.equal(pad.get(BIND).pad.revision,6);
  const b=pad.get(BIND).pad;
  assert.throws(()=>incoming({...server.doc,revision:1},b.base,b),/연결/);
  assert.throws(()=>reconcile(roster('dup',[member('X'),member('X')]),null,true),/동명이인/);
  assert.throws(()=>reconcile(roster('diff',[member('T99')]),old,true),/같은 클럽/);
  const check=fn=>assert.throws(()=>fn(server.doc,edited.clubs[1],b),/기기에서 바뀐/);
  check(incoming);
  const mutated=script.replace("if(plan(local,b)!=='clean')throw","if(false)throw");
  assert.notEqual(script,mutated);
  const mod={exports:{}};
  vm.runInNewContext(mutated,{module:mod});
  assert.throws(()=>check(mod.exports.incoming),/Missing expected exception/);
  console.log('device sync: source, receiver, offline retry, archive, rejoin, account, conflicts and mutation PASS');
}
test().catch(e=>{console.error(e);process.exitCode=1;});
