'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {createHash,randomBytes}=require('node:crypto');
const {readFileSync}=require('node:fs');
const {createRequire}=require('node:module');
const {runInNewContext}=require('node:vm');
const {authorize}=require('../functions/voice-authority');
const {issueOfficialGrant}=require('../functions/daily-official-engine');
const {applyOfficialClaimTransaction}=require('../functions/daily-official-claim');
const {applyTeamOfficialClaim}=require('../functions/team-official-claim');
const {handle}=require('../functions/daily-club-game');

const now=Date.parse('2027-01-09T14:00:00+09:00');
const random=n=>randomBytes(n).toString('hex');
const secret=random(32);
const denied=p=>assert.rejects(p,e=>e.code==='permission-denied');
function database(){
  const paths=new Map();
  const ref=path=>{
    const snap=()=>({val:()=>structuredClone(paths.get(path)??null),exists:()=>paths.has(path)});
    return {on(){},off(){},once:snap,child:k=>ref(path+'/'+k),
      set:v=>paths.set(path,structuredClone(v)),
      async transaction(change){
        const result=change(snap().val());
        if(result!==undefined)this.set(result);
        return {committed:result!==undefined,snapshot:snap()};
      }};
  };
  return {ref,paths};
}
function claimed(team){
  const db=database(),gameId=team?'ABC234':'DABC2345',clientId=random(12),claimNonce=random(12);
  const path='live/'+(team?'':'checkin_')+gameId;
  const actorId='official_1',name='연습장',start=now-90000;
  const opts={now,maxGrantMs:60000,clientId,claimNonce};
  const room=team?{
    matchMode:'team',currentRound:1,matchStartedAt:start,expiresAt:now+3600000,
    members:{blue:[{n:name,id:actorId,isLeader:true},{n:'연습가',id:'p2'}],
      red:[{n:'연습나',id:'p3'},{n:'연습나',id:'p4'}]},
    matches:[{num:1,round:1,court:1,t1:[name,'연습가'],t2:['연습나','연습나']}]
  }:{session:{
    serverSessionId:gameId,createdAt:start,expiresAt:now+3600000,commandProtocol:2,
    capabilities:{officialOpsV1:true,officialOpsServerV2:true,officialArrivalV1:true},
    event:{operationStarted:true,active:[{id:'live1',court:1,remain:9}],next:[]},
    players:[{id:actorId,name,isTemporaryOfficial:true,status:'playing'},
      {id:'p2',name:'연습가',status:'planned'},{id:'p3',name:'연습나',status:'wait'}],
    arrivalClub:'가명클럽',
    arrivalCandidates:[
      {name:'기타가',candidateKey:'roster:3',kind:'roster',club:'다른클럽'},
      {name:'연습가',candidateKey:'player:p2',kind:'existing',playerId:'p2'},
      {name:'연습다',candidateKey:'roster:4',kind:'roster',club:'가명클럽'},
      {name:'연습나',candidateKey:'roster:5',kind:'roster',club:'가명클럽'}]
  }};
  const result=team?applyTeamOfficialClaim(room,{...opts,requestedName:name}):
    applyOfficialClaimTransaction(room,{...opts,requestedPlayerId:actorId});
  assert.equal(result.action,'commit');
  db.ref(path).set(result.current);
  const payload={v:1,sid:gameId,cid:clientId,iat:now,exp:result.grantExpiresAt,cn:claimNonce,
    ...(team?{nm:name}:{pid:actorId})};
  const grantToken=issueOfficialGrant(payload,secret);
  const data={mode:team?'team':'daily',gameId,actorId,grantToken,...(team?{start}:{})};
  const call=(overrides={},at=now,fn=authorize)=>fn(db,null,{...data,...overrides},secret,at);
  return {db,data,call,state:db.paths.get(path),clientId,payload,grantToken};
}

for(const team of [true,false])test((team?'team':'daily')+' requires the live signed claim and correct operator',async()=>{
  const {call,state,clientId,grantToken,payload}=claimed(team);
  const original=structuredClone(state);
  const granted=await call({names:['사칭'],action:'command'});
  assert.deepEqual(Object.keys(granted).sort(),['actor','board','key','names','revision']);
  assert.equal(granted.actor,'official_1');
  assert.deepEqual(granted.names,team?['연습장','연습가','연습나','연습나']:['연습장','연습가','연습나','연습다','연습나']);
  assert.deepEqual(original,state);
  assert.match(granted.revision,/^[0-9a-f]{64}$/);
  await denied(call({actorId:'other'}));
  await denied(call({mode:team?'daily':'team'}));
  await denied(call({gameId:team?'XYZ456':'DXYZ7654'}));
  await denied(call({gameId:'unknown/path'}));
  await denied(call({dayPass:null}));
  await denied(call({grantToken:''}));
  await denied(call({grantToken:grantToken+'a'}));
  await denied(call({grantToken:issueOfficialGrant({...payload,cn:'replaced'},secret)}));
  await denied(call({},now+60000));
  state.officialClaims[clientId].expiresAt=now;
  await denied(call());
  delete state.officialClaims;
  await denied(call());
});

test('team publication, substituted roster, attendance, withdrawal and finish',async()=>{
  const {call,state}=claimed(true);
  const baseline=await call();
  state.updatedAt=now;
  assert.deepEqual(await call(),baseline);
  state.late={test:{name:'연습가'}};
  const late=await call();
  assert.notEqual(late.revision,baseline.revision);
  state.matches[0].win='t1';
  assert.notEqual((await call()).revision,late.revision);
  await denied(call({start:now-1}));
  const member=state.members.blue[0];
  member.isLeader=false;
  await denied(call());
  member.isTemporaryOperator=true;
  state.officials={temporaryOperators:[{name:member.n,memberId:member.id}]};
  await call();
  state.officials.temporaryOperators=[];
  await denied(call());
  member.isClubOfficial=true;
  state.members.red.push({id:'other',n:member.n});
  await denied(call());
  state.members.red.pop();
  member.id='reassigned';
  await denied(call({actorId:'reassigned'}));
  member.id='official_1';
  state.finishedAt=now;
  await denied(call());
  delete state.finishedAt;
  state.matchStartedAt=now+1;
  await denied(call({start:now+1},now+2));
});

test('legacy club, match revisions, actor status, same-ID rollover and expiry',async()=>{
  const {call,state}=claimed(false),s=state.session;
  const baseline=await call();
  s.event.active[0].remain=1;
  assert.deepEqual(await call(),baseline);
  s.event.active[0].court=2;
  const moved=await call();
  assert.notEqual(moved.revision,baseline.revision);
  s.players[1].status='wait';
  assert.notEqual((await call()).revision,moved.revision);
  s.rolloverAt=now;
  assert.notEqual((await call()).key,baseline.key);
  delete s.arrivalClub;
  assert.deepEqual((await call()).names,['연습장','연습가','연습나','기타가']);
  const actor=s.players[0];
  actor.isTemporaryOfficial=false;
  await denied(call());
  actor.isClubOfficial=true;
  for(const status of ['done','invited','planned']){actor.status=status;await denied(call());}
  actor.status='wait';
  actor.registrationCancelled=true;
  await denied(call());
  actor.registrationCancelled=false;
  s.event.paused=true;
  await denied(call());
  s.event.paused=false;
  s.createdAt=now+1;
  await denied(call({},now+2));
  s.createdAt=now-1;
  s.expiresAt=now;
  await denied(call());
});

test('club view verifies Google, day pass and staff grants. Never accepts a client action',async()=>{
  const db=database(),clubId=random(20),previous=process.env.DAILY_CLUB_GAME_ALLOWED;
  process.env.DAILY_CLUB_GAME_ALLOWED=createHash('sha256').update(clubId).digest('hex');
  try{
    const admin={uid:'host',token:{email:'host@example.test',email_verified:true,firebase:{sign_in_provider:'google.com'}}};
    const members=Array.from({length:10},(_,i)=>({memberId:'m'+i,name:'연습'+i,level:4,gender:'남',grade:'C'}));
    db.ref('clubRosters/'+clubId).set({owner:admin.uid,revision:1,club:{name:'가상클럽',members}});
    const host=(action,props={})=>handle(db,admin,{action,clubId,...props},secret,now);
    const {members:roster}=await host('dayList');
    const issued=await host('dayIssue',{memberKey:roster[0].key,date:'2027-01-09',issueId:random(16)});
    const dayPass={passId:issued.passId,device:random(32)};
    await handle(db,null,{action:'dayAccept',clubId,...dayPass,token:issued.token},secret,now);
    const {gameId}=await host('create',{courts:1});
    const {scope,session}=await host('view',{gameId});
    const check=(overrides,user=admin,fn=authorize)=>fn(db,user,{mode:'daily',gameId,scope,...overrides},secret,now);
    await denied(check({}));
    const send=async command=>{
      const {receipt}=await host('command',{gameId,scope,command:{...command,operationId:random(16)}});
      assert.equal(receipt.status,'applied',receipt.reason);
    };
    await send({type:'official-roster-setup',candidateKeys:session.arrivalCandidates.slice(0,8).map(c=>c.candidateKey),status:'wait'});
    await send({type:'official-operation-start'});
    const before=structuredClone(db.paths);
    const access=await check({action:'command',command:{type:'official-settings-update',expectedCourts:1,courts:8,operationId:random(16)}});
    assert.deepEqual(db.paths,before);
    assert.equal(access.names.length,10);
    assert(!JSON.stringify(access).includes('host@example.test'));
    await denied(check({scope:random(16)}));
    await denied(check({staffPass:null}));
    await denied(check({},null));
    await denied(check({actorId:'impostor'}));
    const {scope:dayScope}=await handle(db,null,{action:'view',gameId,dayPass},secret,now);
    await check({scope:dayScope,dayPass},null);
    await denied(check({dayPass}));
    const {token}=await host('staffSave',{gameId,scope,version:'',keys:[roster[1].key]});
    const {staffPass}=await handle(db,null,{action:'staffJoin',gameId,token,key:roster[1].key},secret,now);
    const staff=await handle(db,null,{action:'view',gameId,staffPass},secret,now);
    const request={staffPass,scope:staff.scope,actorId:staff.actor.id};
    assert.equal((await check(request,null)).actor,staff.actor.id);
    await denied(check({...request,dayPass},null));
    await host('staffSave',{gameId,scope,version:token,keys:[]});
    await denied(check(request));
    await host('dayRevoke',{passId:issued.passId});
    await denied(check({scope:dayScope,dayPass}));
    const broken=mutation('view.scope!==data.scope','false');
    await assert.rejects(denied(check({scope:random(16)},admin,broken)),assert.AssertionError);
  }finally{
    if(previous===undefined)delete process.env.DAILY_CLUB_GAME_ALLOWED;
    else process.env.DAILY_CLUB_GAME_ALLOWED=previous;
  }
});

function mutation(target,replacement){
  const file=require.resolve('../functions/voice-authority');
  const source=readFileSync(file,'utf8');
  assert(source.includes(target));
  const module={exports:{}};
  runInNewContext(source.replace(target,replacement),{module,require:createRequire(file)});
  return module.exports.authorize;
}
test('claim nonce, role and club scope mutations are detected',async()=>{
  const t=claimed(true),d=claimed(false);
  t.state.officialClaims[t.clientId].claimNonce=random(12);
  d.state.session.players[0].isTemporaryOfficial=false;
  for(const [fixture,fragment] of [[t,'c.claimNonce!==g.cn'],[d,'(!p.isClubOfficial&&!p.isTemporaryOfficial)']]){
    await denied(fixture.call());
    const broken=mutation(fragment,'false');
    await assert.rejects(denied(fixture.call({},now,broken)),assert.AssertionError);
  }
});

test('verified board tracks current round, late status, visible queue ranks and no identities',async()=>{
  const t=claimed(true),f=claimed(false);
  const get=async(fixture,fn=authorize)=>JSON.parse(JSON.stringify((await fixture.call({board:{slots:['fake']}},now,fn)).board));
  t.state.gamesPerPlayer=3;
  t.state.late={[encodeURIComponent('연습가')]:{name:'연습가'}};
  t.state.matches[0].startAt=now;
  t.state.matches.push({...t.state.matches[0],num:2,round:2,id:'do-not-leak'});
  const team=await get(t);
  assert.deepEqual(team.slots,[{match:1,round:1,court:1,state:'playing',players:[0,1]},
    {match:2,round:2,court:1,state:'scheduled',players:[0,1]}]);
  assert.equal(team.goal,3);assert.equal(team.status[1],'away');
  assert.doesNotMatch(JSON.stringify(team),/연습|do-not-leak|official_/);
  const e=f.state.session.event;
  e.courts=1;
  e.active[0].t1Ids=['official_1','p3'];
  e.next=[{t2Ids:['p2']},{t1Ids:['p3']},{t1Ids:['p2'],manualComposed:true,reservationId:'secret'},
    {restPass:true,t1Ids:['p3']}];
  const daily=await get(f);
  assert.deepEqual(daily.slots,[{court:1,state:'playing',players:[0,2]},{queue:1,state:'queued',players:[1]},
    {queue:2,state:'reserved',players:[1]},{queue:3,state:'held',players:[2]}]);
  assert.doesNotMatch(JSON.stringify(daily),/연습|secret|p3|official_/);
  const badRound=mutation('!state.round||m.round===round','true');
  assert.notDeepEqual((await get(t,badRound)).slots,team.slots);
  const badRank=mutation('auto++>=limit','false');
  assert.notDeepEqual((await get(f,badRank)).slots,daily.slots);
});
