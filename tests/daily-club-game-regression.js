'use strict';
const assert=require('node:assert/strict');
const {handle}=require('../functions/daily-club-game');
const desk=require('../js/field-desk');

function mock(){
  const data={};
  function ref(path){
    const parts=path.split('/'),key=parts.pop();
    const parent=parts.reduce((d,k)=>d[k]??={},data);
    const snap=()=>({val:()=>structuredClone(parent[key]??null),exists:()=>parent[key]!=null});
    return {on(){},off(){},once:snap,child:k=>ref(path+'/'+k),
      set:v=>{parent[key]=structuredClone(v);},remove:()=>{delete parent[key];},
      async transaction(fn){
        const next=fn(snap().val());
        if(next!==undefined)this.set(next);
        return {committed:next!==undefined,snapshot:snap()};
      }};
  }
  return {ref,data};
}
const identity=uid=>({uid,token:{email:uid+'@example.test',email_verified:true,firebase:{sign_in_provider:'google.com'}}});
const owner=identity('owner'),first=identity('first'),other=identity('other');
const id='a'.repeat(40),id2='f'.repeat(40);
const db=mock();
const member={name:'연습가',grade:'B',level:4,memberId:'m1',gender:'여',email:'hidden@example.test'};
const doc={owner:owner.uid,revision:1,club:{name:'공유 명부',members:[member,{...member,memberId:'m2',name:'연습나',membershipStatus:'withdrawn'}]}};
db.ref('rosterAccounts/owner').set({[id]:true,[id2]:true});
for(const key of [id,id2])db.ref('clubRosters/'+key).set(doc);
let now=Date.parse('2027-01-09T11:00:00Z');
const call=(user,action,body={})=>handle(db,user,{action,clubId:id,...body},'fixture',now);
const reject=(promise,code='permission-denied')=>assert.rejects(promise,e=>e.code===code);
async function run(){
  await reject(call(null,'create',{courts:1}),'unauthenticated');
  for(const token of [{...first.token,email_verified:false},{...first.token,firebase:{sign_in_provider:'password'}}])
    await reject(call({...first,token},'list'),'unauthenticated');
  const grant=()=>call(owner,'grant',{email:first.token.email.toUpperCase(),name:'승인임원'});
  const digest=key=>require('node:crypto').createHash('sha256').update(key).digest('hex');
  process.env.DAILY_CLUB_GAME_ALLOWED='';
  assert.deepEqual((await call(owner,'list')).clubs,[]);
  await reject(call(owner,'create',{courts:1}));
  process.env.DAILY_CLUB_GAME_ALLOWED=digest(id);
  assert.equal((await call(owner,'list')).clubs.length,1);
  await reject(call(owner,'create',{clubId:id2,courts:1}));
  await reject(call(owner,'grant',{clubId:id2,email:first.token.email,name:'추가'}));
  process.env.DAILY_CLUB_GAME_ALLOWED=[digest(id),digest(id2)].join(',');
  await reject(call(first,'grant',{clubId:id2,email:other.token.email,name:'추가'}));
  await grant();await grant();
  const admin=(await call(owner,'list')).clubs.find(c=>c.clubId===id);
  assert.equal(admin.officers.length,1);assert.equal(admin.count,1);
  const old=admin.officers[0];
  const visible=(await call(first,'list')).clubs;
  assert.equal(visible.length,1);assert(!visible[0].owner&&!visible[0].officers);
  await reject(call({...first,uid:'different'},'create',{courts:1}));
  await reject(call(first,'grant',{email:other.token.email,name:'추가'}));
  await reject(call(first,'revoke',{officerId:old.officerId}));
  await reject(call(first,'create',{clubId:id2,courts:1}));
  await reject(call(first,'create',{courts:13}),'invalid-argument');
  const a=await call(first,'create',{courts:3});
  assert(a.created);assert.equal(a.gameDate,'2027-01-09');
  const b=await call(owner,'create',{courts:4});
  assert(!b.created);assert.equal(a.gameId,b.gameId);
  const {gameId}=a,view=u=>call(u,'view',{gameId});
  const v=await view(first);
  assert(v.operator);assert.equal(v.session.event.courts,3);
  assert.equal(v.session.arrivalCandidates.length,1);
  assert(!JSON.stringify(v).includes('@example.test'));
  for(const u of [other,null]){
    const publicView=await view(u);
    assert(!publicView.operator&&publicView.board&&!publicView.scope&&!publicView.session);
    assert(!JSON.stringify(publicView).includes('연습'));
  }
  await db.ref('dailyClubLinks/'+gameId).remove();
  await call(first,'list');
  assert((await view(first)).operator,'repair incomplete link publication');
  const context={gameId,...v};
  const url=new URL(desk.deskLink(new URL('https://example.test/checkin.html?invite=x'),gameId,false,context));
  assert(!url.href.includes(v.scope)&&!url.href.includes('invite'));
  assert(desk.validDesk(url,gameId,context));
  url.searchParams.set('round','2027-01-08');
  assert(!desk.validDesk(url,gameId,context));
  assert.deepEqual(desk.scopedArrivals([...v.session.arrivalCandidates,{kind:'roster',club:'다른 모임'}],'공유 명부'),v.session.arrivalCandidates);
  const send=(u,scope)=>call(u,'command',{gameId,scope,command:{type:'official-settings-update',courts:2,expectedCourts:3,createdAt:now,operationId:'fixture_first_01'}});
  await reject(send(first,(await view(owner)).scope));
  await call(owner,'revoke',{officerId:old.officerId});
  assert.equal((await view(first)).operator,false);
  assert.deepEqual((await call(first,'list')).clubs,[]);
  await reject(send(first,v.scope));
  await reject(call(first,'create',{courts:1}));
  await grant();await reject(send(first,v.scope));
  const fresh=await view(first);
  assert(fresh.operator&&fresh.scope!==v.scope);
  await reject(call(owner,'revoke',{officerId:old.officerId}),'aborted');
  process.env.DAILY_CLUB_GAME_ALLOWED=digest(id2);
  await reject(view(first),'not-found');
  await reject(view(owner),'not-found');
  await reject(view(null),'not-found');
  await reject(send(first,fresh.scope),'not-found');
  await reject(call(first,'create',{courts:1}));
  process.env.DAILY_CLUB_GAME_ALLOWED=digest(id);
  assert.equal((await send(first,fresh.scope)).receipt.status,'applied');
  assert.deepEqual(db.data.clubRosters[id],doc);
  now+=5*3600000;
  await reject(view(first),'not-found');
  db.data.clubRosters[id].club.members[1].membershipStatus='active';
  const next=await call(first,'create',{courts:1});
  assert(db.data.dailyClubHistory?.[id]?.[gameId]);
  assert.equal(db.data.dailyClubHistory[id][gameId].date,'2027-01-09');
  assert(!JSON.stringify(db.data.dailyClubHistory).includes('arrivalCandidates'));
  assert(next.created&&next.gameId!==gameId);assert.equal(next.gameDate,'2027-01-10');
  assert.equal((await call(first,'view',{gameId:next.gameId})).session.arrivalCandidates.length,2);
  await reject(view(first),'not-found');
  now+=31*86400000;
  const following=await call(first,'create',{courts:5});
  assert(following.created&&following.gameId!==next.gameId);
  assert.equal((await call(first,'view',{gameId:following.gameId})).session.event.courts,5);
  await reject(call(first,'view',{gameId:next.gameId}),'not-found');
  console.log('PASS daily club Google roles, game scope, revocation, read-only board and roster renewal');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
