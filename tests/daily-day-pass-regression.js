'use strict';

const assert=require('node:assert/strict');
const {test}=require('node:test');
const {createHash,randomBytes}=require('node:crypto');
const {handle}=require('../functions/daily-club-game');
const {deskLink}=require('../js/field-desk');

const hex=n=>randomBytes(n).toString('hex');
const hash=x=>createHash('sha256').update(x).digest('hex');
const google=uid=>({uid,token:{email:uid+'@example.test',email_verified:true,firebase:{sign_in_provider:'google.com'}}});
const owner=google('owner'),officer=google('officer'),outsider=google('outsider');
const clubId='a'.repeat(40),otherId='b'.repeat(40);
const date='2027-01-09',midnight=Date.parse('2027-01-09T00:00:00+09:00'),tomorrow=midnight+86400000;
const denied=p=>assert.rejects(p,e=>['unauthenticated','permission-denied','not-found','invalid-argument',
  'already-exists','failed-precondition','aborted'].includes(e.code));
const noLeak=(value,...secrets)=>{
  const json=JSON.stringify(value);
  for(const key of secrets)assert(!json.includes(key),'private field or credential was exposed');
};

// Only the transaction is atomic. The reads before it can race each other.
function database(){
  const data={};
  function ref(path){
    const parts=path.split('/'),key=parts.pop();
    const parent=parts.reduce((node,k)=>node[k]??={},data);
    const snapshot=()=>{
      const v=structuredClone(parent[key]??null);
      return {val:()=>v,exists:()=>v!==null};
    };
    return {on(){},off(){},once:snapshot,child:k=>ref(path+'/'+k),
      set:v=>{parent[key]=structuredClone(v);},remove:()=>{delete parent[key];},
      async transaction(fn){
        const next=fn(snapshot().val());
        if(next!==undefined)this.set(next);
        return {committed:next!==undefined,snapshot:snapshot()};
      }};
  }
  return {ref,data};
}
function fixture(now=midnight){
  process.env.DAILY_CLUB_GAME_ALLOWED=[clubId,otherId].map(hash).join(',');
  const db=database(),secret=hex(32);
  const members=Array.from({length:8},(_,i)=>({
    name:'가명'+(i+1),memberId:'member'+i,grade:'C',gender:'여',level:4,
    isClubOfficial:i===1,phone:'private-phone',email:'private@example.test'
  }));
  members.push({...members[1],name:'가명탈퇴',memberId:'old',membershipStatus:'withdrawn'});
  const doc={owner:owner.uid,revision:1,club:{id:'demo',name:'가상모임',members}};
  for(const id of [clubId,otherId])db.ref('clubRosters/'+id).set(doc);
  db.ref('rosterAccounts/owner').set({[clubId]:true,[otherId]:true});
  const call=(action,body={},user=null)=>handle(db,user,{action,...body},secret,now);
  const manage=(action,body={},user=owner)=>call(action,{clubId,...body},user);
  const list=()=>manage('dayList');
  const issue=async (day=date)=>{
    const memberKey=(await list()).members.find(m=>m.name==='가명1').key;
    return manage('dayIssue',{memberKey,date:day,issueId:hex(16)});
  };
  const link=(pass,device=hex(32))=>{
    const {token,passId}=pass;
    const dayPass={passId,device};
    const preview=(extra={})=>manage('dayInfo',{...dayPass,token,...extra},null);
    const accept=(extra={})=>manage('dayAccept',{...dayPass,token,...extra},null);
    const create=(extra={},user=null)=>manage('create',{courts:1,dayPass,...extra},user);
    const view=(gameId,extra={},user=null)=>call('view',{gameId,dayPass,...extra},user);
    const send=(gameId,scope,command,extra={},user=null)=>call('command',{gameId,scope,dayPass,command,...extra},user);
    return {dayPass,preview,accept,create,view,send};
  };
  return {call,manage,list,issue,link,doc,db,time:t=>{now=t;},members:db.data.clubRosters[clubId].club.members};
}

test('소유자만 활동 회원과 날짜를 고른다. 탈퇴자, 임의 이름, 중복 발급과 회수된 요청은 차단한다',async()=>{
  const {manage,list,db,doc}=fixture();
  const initial=await list();
  assert.equal(initial.today,date);
  assert.equal(initial.members.length,8);
  assert.equal(initial.members[0].official,true);
  assert.equal(initial.members[0].name,'가명2');
  noLeak(initial,'가명탈퇴','private-phone','@example.test');
  const pick=initial.members.find(m=>m.name==='가명1');
  assert.equal(pick.official,false);
  const input={date,memberKey:pick.key,issueId:hex(16)};
  await manage('grant',{name:'상시임원',email:officer.token.email});
  for(const user of [null,outsider,officer]){
    await denied(manage('dayList',{},user));
    await denied(manage('dayIssue',input,user));
  }
  for(const d of ['2027-01-08','2027-01-32','2027-02-29','2027-1-9',date+'Z',null]){
    await denied(manage('dayIssue',{...input,date:d}));
  }
  await denied(manage('dayIssue',{...input,memberKey:hex(32),name:'가명1'}));
  await denied(manage('dayIssue',{...input,issueId:'bad'}));
  const requested=()=>manage('dayIssue',{...input,name:'사칭'});
  const [a,b]=await Promise.all([requested(),requested()]);
  assert.deepEqual(a,b);
  assert.match(a.passId,/^[a-f0-9]{32}$/);
  assert.match(a.token,/^[a-f0-9]{64}$/);
  assert.equal(a.name,pick.name);
  assert.equal(a.date,date);
  const current=await list();
  assert.deepEqual(current.passes.map(p=>[p.name,p.date,p.claimed,p.passId]),[[pick.name,date,false,a.passId]]);
  assert.equal(current.passes[0].token,a.token,'owner may recover only an unclaimed link');
  noLeak([db.data,await manage('list')],a.token);
  await denied(manage('dayIssue',{...input,memberKey:initial.members[0].key}));
  await denied(manage('dayIssue',{...input,issueId:hex(16)}));
  for(const user of [null,outsider,officer])await denied(manage('dayRevoke',{passId:a.passId},user));
  await manage('dayRevoke',{passId:a.passId});
  await denied(requested());
  assert.deepEqual((await list()).passes,[]);
  const race=await Promise.allSettled([1,2].map(()=>manage('dayIssue',{...input,issueId:hex(16)})));
  assert.equal(race.filter(r=>r.status==='fulfilled').length,1);
  assert.equal((await list()).passes.length,1);
  assert.deepEqual(db.data.clubRosters[clubId],doc);
});

test('동명이인과 중복 회원 번호는 제외한다. 다른 정상 회원의 위임은 유지한다',async()=>{
  for(const key of ['memberId','name']){
    const {list,members,manage,db}=fixture();
    const first=(await list()).members.find(m=>m.name==='가명1');
    members[1][key]=members[0][key];
    const selection=(await list()).members;
    assert(!selection.some(m=>m.name==='가명1'));
    await denied(manage('dayIssue',{memberKey:first.key,date,issueId:hex(16)}));
    const sibling=selection.find(m=>m.name==='가명3');
    const pass=await manage('dayIssue',{memberKey:sibling.key,date,issueId:hex(16)});
    assert.equal(pass.name,'가명3');
    assert(!db.data.dailyClubRooms[clubId].game);
  }
});

test('한국시간 당일에만 최초 수락한 브라우저 한 곳에서 신청과 로그인 없이 개설한다',async()=>{
  const {call,manage,list,issue,link,db,doc,time}=fixture(midnight-1);
  const pass=await issue(),one=link(pass),two=link(pass);
  const early=await one.preview();
  assert.equal(early.state,'early');
  assert.equal(early.date,date);
  assert.equal(early.name,'가명1');
  noLeak(early,'가명2',pass.token,one.dayPass.device);
  await denied(one.accept({date:'2027-01-08',now:midnight}));
  await denied(one.create());
  time(midnight);
  for(const bad of [{token:hex(32)},{passId:hex(16)},{device:'short'},{clubId:otherId}]){
    await denied(one.preview(bad));
    await denied(one.accept(bad));
  }
  for(const client of [one,two])assert.equal((await client.preview()).state,'ready');
  assert.equal((await list()).passes[0].claimed,false);
  await denied(one.create());
  const results=await Promise.allSettled([one.accept(),two.accept()]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  const [winner,loser]=results[0].status==='fulfilled'?[one,two]:[two,one];
  assert.equal((await winner.accept()).state,'accepted');
  assert.equal((await list()).passes[0].claimed,true);
  await denied(loser.preview());
  await denied(loser.accept());
  await denied(loser.create());
  await denied(winner.create({clubId:otherId}));
  await denied(manage('dayList',{dayPass:winner.dayPass},null));
  await denied(manage('grant',{dayPass:winner.dayPass,name:'사칭',email:officer.token.email},null));
  time(midnight+5000);
  const games=await Promise.all([winner.create(),winner.create(),manage('create',{courts:1})]);
  assert.equal(games.filter(g=>g.created).length,1);
  const {gameId}=games[0];
  assert(games.every(g=>g.gameId===gameId&&g.gameDate===date));
  // A commit interrupted before its link is published must not strand the host.
  for(const resume of [winner.preview,winner.accept]){
    await db.ref('dailyClubLinks/'+gameId).remove();
    await denied(loser.preview());
    await denied(winner.view(gameId));
    assert.equal((await resume()).gameId,gameId);
    assert.equal((await winner.view(gameId)).actor.name,'가명1');
  }
  const actual=await winner.view(gameId),admin=await call('view',{gameId},owner);
  assert.equal(actual.operator,true);
  assert.equal(actual.actor.name,'가명1');
  assert.equal(actual.session.arrivalCandidates.length,8);
  assert.match(actual.actor.id,/^op_[0-9a-f]{16}$/);
  assert.notEqual(actual.scope,admin.scope);
  assert.equal(actual.session.expiresAt,tomorrow);
  assert(admin.session.expiresAt>tomorrow,'temporary expiry must not overwrite owner game');
  const publicView=await call('view',{gameId});
  assert(!publicView.operator&&publicView.board&&!publicView.session&&!publicView.scope);
  noLeak([actual,admin,publicView],'private-phone','@example.test','가명탈퇴');
  noLeak(publicView,'가명1','가명2',actual.scope);
  const chat=deskLink(new URL('https://example.test/checkin.html#private'),gameId,false,{...actual,gameId});
  noLeak([actual,admin,publicView,chat,db.data,await list()],pass.token,winner.dayPass.device);
  noLeak(chat,pass.passId,actual.scope,'private');
  assert.deepEqual(db.data.clubRosters[clubId],doc);
  assert.deepEqual((await manage('list')).clubs.find(c=>c.clubId===clubId).officers,[]);
});

test('위임받은 사람의 명령은 기기와 게임별로 검증한다. 권한 회수와 재발급이 기존 게임을 바꾸지 않는다',async()=>{
  const {call,manage,issue,link,db}=fixture();
  const pass=await issue(),person=link(pass);
  await person.accept();
  const {gameId}=await person.create();
  const {scope}=await person.view(gameId);
  const admin=await call('view',{gameId},owner);
  const command={type:'official-settings-update',courts:2,expectedCourts:1,operationId:'day_settings_001'};
  const other=await manage('create',{clubId:otherId,courts:1});
  await denied(person.view(other.gameId));
  await denied(person.send(other.gameId,scope,command));
  await denied(person.send(gameId,admin.scope,command));
  await denied(person.send(gameId,scope,{...command,actorPlayerId:admin.actor.id}));
  for(const dayPass of [null,{},link(pass).dayPass,{...person.dayPass,passId:hex(16)}]){
    await denied(person.create({dayPass},owner));
    await denied(person.view(gameId,{dayPass},owner));
    await denied(person.send(gameId,admin.scope,command,{dayPass},owner));
  }
  process.env.DAILY_CLUB_GAME_ALLOWED=hash(otherId);
  await denied(person.preview());
  await denied(person.create());
  await denied(person.view(gameId));
  await denied(person.send(gameId,scope,command));
  process.env.DAILY_CLUB_GAME_ALLOWED=[clubId,otherId].map(hash).join(',');
  const updated=await person.send(gameId,scope,command);
  assert.equal(updated.receipt.status,'applied');
  assert.equal(updated.session.event.courts,2);
  assert.equal(updated.session.expiresAt,tomorrow);
  const saved=structuredClone(db.data.dailyClubRooms[clubId].game);
  await manage('dayRevoke',{passId:pass.passId});
  await denied(person.accept());
  await denied(person.view(gameId));
  await denied(person.create());
  await denied(person.send(gameId,scope,command));
  const newPass=await issue(),replacement=link(newPass,person.dayPass.device);
  assert.notEqual(newPass.passId,pass.passId);
  assert.notEqual(newPass.token,pass.token);
  await denied(person.accept({passId:newPass.passId}));
  assert.equal((await replacement.accept()).gameId,gameId);
  const current=await replacement.view(gameId);
  assert.notEqual(current.scope,scope);
  await denied(replacement.send(gameId,scope,command));
  assert.equal((await replacement.create()).created,false);
  assert.equal((await call('view',{gameId},owner)).session.event.courts,2);
  assert.deepEqual(db.data.dailyClubRooms[clubId].game,saved);
  noLeak(db.data,pass.token,newPass.token,person.dayPass.device);
});

test('탈퇴, 회원 교체, 이름 변경 후에는 명부와 기존 경기 운영 권한이 열리지 않는다',async()=>{
  for(const change of [m=>m[0].membershipStatus='withdrawn',m=>m.shift(),m=>m[0].name='새이름',m=>m[0].memberId='new',
    m=>m[1].name=m[0].name,m=>m[1].memberId=m[0].memberId]){
    const {members,issue,link,db}=fixture();
    const person=link(await issue());
    await person.accept();
    const {gameId}=await person.create();
    const {scope}=await person.view(gameId);
    change(members);
    await denied(person.preview());
    await denied(person.accept());
    await denied(person.create());
    await denied(person.view(gameId));
    await denied(person.send(gameId,scope,{type:'official-settings-update',courts:2,expectedCourts:1,operationId:'withdrawn_001'}));
    assert.equal(db.data.dailyClubRooms[clubId].game.root.session.serverRevision,0);
  }
});

test('자정을 넘긴 진행 중 경기와 다음 날 위임을 격리하고, 전날 경기가 끝나면 다음 운동을 연다',async()=>{
  const {call,link,time,issue}=fixture(tomorrow-60000);
  const today=link(await issue()),next=link(await issue('2027-01-10'));
  await today.accept();
  const {gameId}=await today.create();
  const {scope,session}=await today.view(gameId);
  const start={type:'official-operation-start',operationId:'midnight_start'};
  await today.send(gameId,scope,{type:'official-roster-setup',operationId:'midnight_roster',
    candidateKeys:session.arrivalCandidates.map(p=>p.candidateKey),status:'wait'});
  const live=await today.send(gameId,scope,start);
  assert.equal(live.receipt.status,'applied');
  assert.equal(live.session.event.active.length,1);
  time(tomorrow-1);
  assert.equal((await today.view(gameId)).operator,true);
  time(tomorrow);
  assert.equal((await call('view',{gameId},owner)).operator,true,'owner retains the active game');
  await denied(today.view(gameId));
  await denied(today.send(gameId,scope,start));
  await denied(today.create());
  await denied(today.accept());
  const accepted=await next.accept();
  assert(!accepted.gameId,'yesterday’s live board must not be returned to the next host');
  await denied(next.view(gameId));
  await denied(next.create());
  time(tomorrow+4*3600000);
  const fresh=await next.create();
  assert(fresh.created&&fresh.gameId!==gameId);
  assert.equal(fresh.gameDate,'2027-01-10');
  await denied(today.view(fresh.gameId));
  assert.equal((await next.view(fresh.gameId)).session.players.length,0);
});
