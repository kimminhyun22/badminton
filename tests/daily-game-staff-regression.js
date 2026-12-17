'use strict';

// Exercise the actual club callable, including its transaction and match engine,
// with a private in-memory club. No real accounts, links or Firebase are needed.
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {createHash,randomBytes}=require('node:crypto');
const {handle}=require('../functions/daily-club-game');
const {deskLink}=require('../js/field-desk');

const hex=n=>randomBytes(n).toString('hex');
const hash=s=>createHash('sha256').update(s).digest('hex');
const google=uid=>({uid,token:{email:uid+'@example.test',email_verified:true,firebase:{sign_in_provider:'google.com'}}});
const owner=google('owner'),officer=google('officer'),outsider=google('outside');
const clubId='a'.repeat(40),otherId='b'.repeat(40);
const date='2027-01-09',midnight=Date.parse('2027-01-10T00:00:00+09:00');
const denied=promise=>assert.rejects(promise,e=>['permission-denied','unauthenticated','not-found','failed-precondition',
  'invalid-argument','aborted','already-exists'].includes(e.code));
function privateFields(data,...fields){
  const json=JSON.stringify(data);
  for(const field of fields)assert(field&&!json.includes(field),'private data exposed');
}

// Realtime Database does not retain empty collections. In particular, revoking
// all selected names must not re-enable any default officials from the roster.
function database(){
  const data={};
  function ref(path){
    const parts=path.split('/'),key=parts.pop();
    const parent=parts.reduce((o,k)=>o[k]??={},data);
    const snapshot=()=>{
      const value=structuredClone(parent[key]??null);
      return {val:()=>value,exists:()=>value!==null};
    };
    const set=value=>{
      const encoded=JSON.stringify(value,(_,v)=>v===null||v&&typeof v==='object'&&!Object.keys(v).length?undefined:v);
      if(encoded===undefined)delete parent[key];
      else parent[key]=JSON.parse(encoded);
    };
    return {on(){},off(){},once:snapshot,child:k=>ref(path+'/'+k),set,remove(){delete parent[key];},
      async transaction(fn){
        const next=fn(snapshot().val());
        if(next!==undefined)set(next);
        return {committed:next!==undefined,snapshot:snapshot()};
      }};
  }
  return {ref,data};
}

async function fixture({delegated=true,official=false,beforeCreate}={}){
  let now=midnight-60000;
  const db=database(),secret=hex(32);
  process.env.DAILY_CLUB_GAME_ALLOWED=[clubId,otherId].map(hash).join(',');
  const members=Array.from({length:17},(_,i)=>({
    name:'가명'+String(i+1).padStart(2,'0'),memberId:'member'+i,grade:'B',gender:i%3?'남':'여',level:5,
    email:'hidden@example.test',phone:'private-phone',isClubOfficial:official&&i===14
  }));
  members.push({...members[0],name:'가명탈퇴',memberId:'withdrawn',membershipStatus:'withdrawn',isClubOfficial:true});
  const doc={owner:owner.uid,revision:1,club:{id:'club-test',name:'가상클럽',members}};
  for(const id of [clubId,otherId])db.ref('clubRosters/'+id).set(doc);
  db.ref('rosterAccounts/owner').set({[clubId]:true,[otherId]:true});
  const call=(action,data={},user=null)=>handle(db,user,{action,...data},secret,now);
  const manage=(action,data={})=>call(action,{clubId,...data},owner);
  const roster=(await manage('dayList')).members;
  const key=n=>roster.find(m=>m.name===members[n-1].name).key;
  const keys=[key(15),key(16)];
  let dayPass;
  if(delegated){
    const pass=await manage('dayIssue',{memberKey:key(17),date,issueId:hex(16)});
    dayPass={passId:pass.passId,device:hex(32)};
    await call('dayAccept',{clubId,...dayPass,token:pass.token});
  }
  if(beforeCreate)await beforeCreate(db,doc,now);
  const hostAuth=delegated?null:owner,hostCred=delegated?{dayPass}:{};
  const {gameId}=await call('create',{clubId,courts:1,...hostCred},hostAuth);
  const game=(action,data={},user=null)=>call(action,{gameId,...data},user);
  const host=await game('view',hostCred,hostAuth);
  const primary=(action,data={})=>game(action,{...hostCred,scope:host.scope,...data},hostAuth);
  const save=(selected=keys,version='')=>primary('staffSave',{keys:selected,version});
  const names=token=>game('staffNames',{token});
  const join=async(token,memberKey)=>{
    const cred=await game('staffJoin',{token,key:memberKey});
    assert.equal(cred.staffPass.key,memberKey);
    assert.match(cred.staffPass.proof,/^[0-9a-f]{64}$/);
    const view=()=>game('view',cred);
    const initial=await view();
    const send=(command,scope=initial.scope)=>game('command',{...cred,scope,command});
    return {cred,view,initial,send};
  };
  const room=()=>db.data.dailyClubRooms[clubId];
  const root=()=>room().game.root;
  return {db,call,manage,game,host,primary,dayPass,names,save,join,gameId,keys,key,roster,room,root,doc,
    time:t=>{now=t;},members:db.data.clubRosters[clubId].club.members};
}

const setup=session=>({type:'official-roster-setup',operationId:'staff_setup_demo01',
  candidateKeys:session.arrivalCandidates.slice(0,12).map(m=>m.candidateKey),status:'wait'});
const start={type:'official-operation-start',operationId:'staff_start_demo01'};
const settings={type:'official-settings-update',operationId:'staff_settings01',expectedCourts:1,courts:2};

test('하루 위임 후 저장한 명부 점수로 비로그인 생성·편성·지각자 등록을 처리한다',async()=>{
  // Eight starters cover both automatic courtside and waiting assignments.
  // The ninth member arrives later. One unrated woman uses the 50s C baseline.
  const scores=[0,-.7,.138,.238,.338,.438,.538,undefined,-.3,.6,.7,.8,.9,1,1.1,1.2,undefined];
  const f=await fixture({async beforeCreate(db,doc,now){
    const club=structuredClone(doc.club);
    club.members.forEach(p=>Object.assign(p,{gender:'여',ageGroup:'50대',grade:'C',level:3}));
    const items=club.members.flatMap((m,i)=>Number.isFinite(scores[i])
      ?[{id:'p'+i,original:m,step:0,skillRating:scores[i]}]:[]);
    const saved=require('../js/club-skill-batch').prepare({clubs:[club]},club.id,items,'review1','batch1',now);
    await require('../functions/roster-cloud').handle(db,owner,{action:'save',id:clubId,
      club:saved.state.clubs[0],revision:1,operationId:'staff_rating_save'},now);
  }});
  const original=structuredClone(f.db.data.clubRosters[clubId]);
  assert.equal(f.room().game.revision,2,'생성 시점의 서버 명부 사용');
  const expected=new Map(scores.map((score,i)=>['member'+i,score]));
  const verify=p=>{
    assert(expected.has(p.memberId));
    assert.equal(p.skillRating,expected.get(p.memberId),p.name);
  };
  const candidates=f.host.session.arrivalCandidates;
  assert.equal(candidates.length,17);
  candidates.forEach(verify);
  const {token}=await f.save();
  const phone=await f.join(token,f.keys[0]);
  privateFields([f.host,phone.initial],'skillReview','batch1','private-phone');
  const send=async command=>{
    const {receipt,session}=await phone.send(command);
    assert.equal(receipt.status,'applied',receipt.reason);
    session.players.forEach(verify);
    return session;
  };
  const registered=await send({...setup(f.host.session),candidateKeys:candidates.slice(0,8).map(c=>c.candidateKey),
    level:99,skillRating:99});
  assert.equal(registered.players.length,8);
  const started=await send(start);
  assert.equal(started.event.active.length,1,'첫 코트 배정');
  assert.equal(started.event.next.length,1,'두 번째 대기 경기 배정');
  const games=[started.event.active[0].autoHandoffQueue,started.event.next[0]];
  assert.equal(new Set(games.flatMap(g=>g.playerIds)).size,8);
  const levels=new Map(started.players.map(p=>[p.id,expected.get(p.memberId)??1.3]));
  for(const game of games){
    for(const [ids,value] of [[game.t1Ids,game.team1Level],[game.t2Ids,game.team2Level]]){
      const total=ids.reduce((sum,id)=>sum+levels.get(id),0);
      assert.equal(value,Math.round(total*10)/10,'최종 점수를 합산한 뒤 한 번만 반올림');
    }
  }
  const late=candidates[8];
  const add={type:'official-player-add',operationId:'staff_rating_late',playerId:'late_player',
    candidateKey:late.candidateKey,memberId:late.memberId,expectedName:late.name,level:99,skillRating:99};
  const added=(await send(add)).players.find(p=>p.id===add.playerId);
  assert.equal(added.skillRating,-.3,'요청자가 보낸 임의 점수 무시');
  assert.equal(added.level,late.level);
  const cancelled=await send({type:'official-player-add-cancel',operationId:'staff_rating_cancel',
    playerId:added.id,expectedStatus:added.status,expectedGames:0,expectedLastStatusAt:added.lastStatusAt,
    expectedLiveAddedAt:added.liveAddedAt,expectedLiveAddedOperationId:added.liveAddedOperationId});
  const back=cancelled.players.find(p=>p.id===added.id);
  assert.equal(back.status,'planned');
  const returned=await send({type:'official-player-arrival',operationId:'staff_rating_return',
    playerId:back.id,candidateKey:'player:'+back.id,expectedStatus:'planned',expectedLastStatusAt:back.lastStatusAt});
  assert.equal(returned.players.find(p=>p.id===back.id).skillRating,-.3);
  const pad=await f.game('view');
  assert(!pad.operator&&pad.board&&!pad.session);
  privateFields([pad,await f.names(token)],'skillRating','team1Level','team2Level','skillReview','memberId','arrivalCandidates');
  await f.manage('dayRevoke',{passId:f.dayPass.passId});
  await denied(f.primary('view'));
  await denied(phone.view());
  await denied(phone.send(add));
  assert.deepEqual(await f.game('view'),pad);
  assert.deepEqual(f.db.data.clubRosters[clubId],original);
});

test('임원 표시가 없는 명부에서도 두 휴대폰이 각자 이름으로 운영하고 회원 패드는 대진만 본다',async()=>{
  const f=await fixture();
  const {game,primary,keys,host,db,gameId,doc}=f;
  const defaults=await primary('staffList');
  assert.deepEqual(defaults.members,f.roster);
  assert.equal(defaults.members.length,17);
  assert.deepEqual(defaults.selected,[]);
  assert.equal(defaults.token,'');
  privateFields(defaults,'private-phone','@example.test','가명탈퇴');
  const saved=await f.save();
  assert.match(saved.token,/^[0-9a-f]{64}$/);
  assert.deepEqual(saved.selected.slice().sort(),keys.slice().sort());
  assert.deepEqual(await primary('staffList'),saved);
  const preview=await f.names(saved.token);
  assert.equal(preview.gameDate,date);
  assert.equal(preview.clubName,doc.club.name);
  assert.deepEqual(preview.names.slice().sort((a,b)=>a.name.localeCompare(b.name)),
    keys.map((key,i)=>({key,name:doc.club.members[i+14].name})));
  privateFields(preview,'가명01','가명17','private-phone','@example.test',saved.token,host.scope);
  const [a,b]=await Promise.all(keys.map(k=>f.join(saved.token,k)));
  assert.equal(a.initial.actor.name,'가명15');
  assert.equal(b.initial.actor.name,'가명16');
  assert.equal(new Set([a.initial,b.initial,host].map(v=>v.actor.id)).size,3);
  assert.equal(new Set([a.initial,b.initial,host].map(v=>v.scope)).size,3);
  for(const phone of [a,b]){
    assert(phone.initial.operator);
    assert.equal(phone.initial.session.expiresAt,midnight);
    assert.match(phone.initial.actor.id,/^op_[0-9a-f]{16}$/);
    assert.match(phone.initial.scope,/^[0-9a-f]{32}$/);
  }
  const roster=await a.send(setup(a.initial.session));
  assert.equal(roster.receipt.status,'applied');
  assert.equal((await b.view()).session.players.length,12);
  const published=await b.send(start);
  assert.equal(published.receipt.status,'applied');
  assert.equal(published.session.event.active.length,1);
  const opened=await a.view();
  const match=opened.session.event.active[0];
  const sub=opened.session.players.find(p=>p.status==='wait');
  const swap={type:'official-active-replace',operationId:'staff_swap_demo01',matchId:match.id,court:match.court,
    expectedStartedAt:match.startedAt,expectedPlayerIds:match.playerIds,outPlayerId:match.playerIds[0],
    inPlayerId:sub.id,expectedInMatchId:''};
  const race=await Promise.all([a.send(swap),b.send(swap)]);
  assert.deepEqual(race.map(r=>r.receipt.status).sort(),['applied','rejected']);
  const swapped=await b.view();
  assert(swapped.session.event.active[0].playerIds.includes(sub.id));
  assert.equal(swapped.session.serverRevision,opened.session.serverRevision+1);
  const late=swapped.session.arrivalCandidates[0];
  const add={type:'official-player-add',operationId:'staff_late_demo01',candidateKey:late.candidateKey,
    memberId:late.memberId,expectedName:late.name,playerId:'dpv2_late',actorPlayerName:'사칭'};
  assert.equal((await b.send(add)).receipt.status,'applied');
  const afterAdd=await a.view();
  const pair=afterAdd.session.event.active[0].playerIds.slice(0,2);
  const reserve={type:'official-partner-reservation',operationId:'staff_pair_demo01',playerIds:pair};
  assert.equal((await a.send(reserve)).receipt.status,'applied');
  const latest=await b.view();
  assert(latest.session.reservations.some(row=>row.mode==='pair'&&row.team1.join()===pair.join()
    &&row.createdByPlayerId===a.initial.actor.id));
  assert.equal((await a.send(reserve)).session.serverRevision,latest.session.serverRevision,'연결 복구 재전송은 한 번만 적용');
  assert.equal(latest.session.players.length,13);
  assert.equal(latest.session.players.find(p=>p.memberId===late.memberId).liveAddedByName,b.initial.actor.name);
  assert.equal((await primary('view')).session.serverRevision,latest.session.serverRevision);
  const pad=await game('view');
  assert(!pad.operator&&!pad.actor&&!pad.session&&!pad.scope&&!pad.requests);
  assert.equal(pad.board.active.length,1);
  assert.equal(pad.board.next.length,1);
  assert.deepEqual(pad.board.active[0].t1,latest.session.event.active[0].t1);
  assert.deepEqual(pad.board.active[0].t2,latest.session.event.active[0].t2);
  privateFields(pad,'가명15','가명16','가명17',a.initial.scope,b.initial.scope,'arrivalCandidates','memberId');
  const ai=deskLink(new URL('https://example.test/checkin.html#staff='+saved.token),gameId,false,{...latest,gameId});
  privateFields([pad,ai,latest,await game('view',{},owner),f.room().game,await f.manage('list')],
    saved.token,a.cred.staffPass.proof,b.cred.staffPass.proof,f.dayPass.device,...keys);
  privateFields(ai,latest.scope,'#staff');
  assert.deepEqual(db.data.clubRosters[clubId],doc);
  assert(!f.room().pending&&!f.room().officers);
  const before=structuredClone(f.room().game);
  await f.manage('dayRevoke',{passId:f.dayPass.passId});
  await denied(a.view());
  await denied(b.send(add));
  assert.deepEqual((await game('view')).board,pad.board);
  assert.deepEqual(f.room().game,before);
});

test('회원 주소, 이름만 꾸민 요청, 섞인 자격이나 다른 클럽으로는 임원 권한을 얻거나 위임할 수 없다',async()=>{
  const f=await fixture();
  const {game,keys,host,dayPass}=f;
  const admin=await game('view',{},owner);
  for(const user of [null,outsider]){
    await denied(game('staffList',{scope:host.scope},user));
    await denied(game('staffSave',{scope:host.scope,keys,version:''},user));
  }
  await denied(f.primary('staffList',{scope:admin.scope}));
  await denied(f.primary('staffSave',{keys,version:'',scope:admin.scope}));
  for(const selection of [[keys[0],hex(32)],[keys[0],keys[0]],['가명15'],null,'bad']){
    await denied(f.save(selection));
  }
  const {token}=await f.save();
  const tokenOnly=await game('view',{token,key:keys[0],name:'가명15'});
  assert(!tokenOnly.operator&&!tokenOnly.session&&tokenOnly.board);
  for(const bad of [null,'',hex(32),token.slice(1)]){
    await denied(f.names(bad));
    await denied(game('staffJoin',{token:bad,key:keys[0]}));
  }
  await denied(game('staffJoin',{token,key:f.key(1),name:'가명15'}));
  const phone=await f.join(token,keys[0]);
  const {scope,actor}=phone.initial;
  const {staffPass}=phone.cred;
  assert.deepEqual((await game('view',{staffPass},owner)).actor,actor,'공용 기기의 관리자 로그인으로 전환하지 않음');
  await denied(phone.send(settings,host.scope));
  await denied(phone.send({...settings,actorPlayerId:host.actor.id}));
  await denied(game('command',{scope,command:{...settings,actorPlayerId:actor.id},token,key:keys[0]}));
  for(const bad of [null,{}, {...staffPass,key:keys[1]},{...staffPass,proof:token},{...staffPass,proof:hex(32)}]){
    await denied(game('view',{staffPass:bad},owner));
    await denied(game('command',{staffPass:bad,scope:admin.scope,command:settings},owner));
  }
  await denied(game('view',{staffPass,dayPass},owner));
  await denied(game('staffSave',{staffPass,dayPass,scope:host.scope,keys:[],version:token},owner));
  await denied(f.call('create',{clubId,dayPass,staffPass,courts:1},owner));
  await denied(game('command',{staffPass,dayPass,scope:host.scope,command:settings},owner));
  for(const user of [null,owner]){
    await denied(game('staffList',{staffPass,scope},user));
    await denied(game('staffSave',{staffPass,scope,keys:[],version:token},user));
    await denied(f.call('create',{clubId,courts:1,staffPass},user));
    await denied(f.call('grant',{clubId,staffPass,email:outsider.token.email,name:'사칭'},user));
    await denied(f.call('dayList',{clubId,staffPass},user));
  }
  const other=await f.manage('create',{clubId:otherId,courts:1});
  await denied(f.call('staffNames',{gameId:other.gameId,token}));
  await denied(f.call('staffJoin',{gameId:other.gameId,token,key:keys[0]}));
  await denied(f.call('view',{gameId:other.gameId,staffPass}));
  await denied(f.call('command',{gameId:other.gameId,scope,staffPass,command:settings}));
  process.env.DAILY_CLUB_GAME_ALLOWED=hash(otherId);
  await denied(f.names(token));
  await denied(phone.view());
  await denied(phone.send(settings));
  assert.equal(f.root().session.serverRevision,0);
});

test('명부 임원을 기본 선택하고 저장 경쟁과 링크 재발급, 전원 회수 후의 기존 요청을 막는다',async()=>{
  const f=await fixture({delegated:false,official:true});
  const {primary,keys}=f;
  const defaults=await primary('staffList');
  assert.deepEqual(defaults.selected,[keys[0]]);
  assert.equal(defaults.token,'');
  const original=structuredClone(f.room().game);
  const updates=await Promise.allSettled([f.save(),f.save([keys[1]])]);
  assert.equal(updates.filter(x=>x.status==='fulfilled').length,1);
  const current=await primary('staffList');
  const first=await f.join(current.token,keys[1]);
  const second=await f.save(keys,current.token);
  assert.notEqual(second.token,current.token);
  await denied(f.names(current.token));
  await denied(first.view());
  await denied(first.send(settings));
  await denied(f.save([],current.token));
  const again=await f.join(second.token,keys[1]);
  assert.notEqual(again.initial.actor.id,first.initial.actor.id);
  assert.notEqual(again.initial.scope,first.initial.scope);
  await denied(again.send(settings,first.initial.scope));
  const cleared=await f.save([],second.token);
  assert.equal(cleared.token,'');
  assert.deepEqual(cleared.selected,[]);
  assert.deepEqual(await primary('staffList'),cleared);
  await denied(f.names(second.token));
  await denied(again.view());
  await denied(again.send(settings));
  assert.deepEqual(f.room().game,original);
});

test('명부에서 탈퇴·이름 변경·번호 변경·중복이 발생하면 해당 이름의 이미 열린 운영도 중단한다',async()=>{
  for(const mutate of [m=>m[14].membershipStatus='withdrawn',m=>m[14].name='이름변경',m=>m[14].memberId='교체',
    m=>m[0].name=m[14].name,m=>m[0].memberId=m[14].memberId]){
    const f=await fixture();
    const {token}=await f.save();
    const phone=await f.join(token,f.keys[0]);
    mutate(f.members);
    await denied(f.game('staffJoin',{token,key:f.keys[0]}));
    await denied(phone.view());
    await denied(phone.send(settings));
    assert.equal(f.root().session.serverRevision,0);
  }
});

test('위임자 회수는 그 위임자가 발급한 임원 접근을 차단하고 경기와 관리자 재발급은 보존한다',async()=>{
  for(const reissue of [false,true]){
    const f=await fixture();
    const {token}=await f.save();
    const phone=await f.join(token,f.keys[0]);
    const admin=await f.game('view',{},owner);
    let restored;
    if(reissue){
      const next=await f.game('staffSave',{scope:admin.scope,keys:f.keys,version:token},owner);
      restored=await f.join(next.token,f.keys[1]);
    }
    const before=structuredClone(f.room().game);
    await f.manage('dayRevoke',{passId:f.dayPass.passId});
    await denied(f.names(token));
    await denied(phone.view());
    await denied(phone.send(settings));
    await denied(f.primary('staffList'));
    await denied(f.primary('staffSave',{keys:f.keys,version:token}));
    assert.deepEqual(f.room().game,before);
    if(restored)assert.equal((await restored.view()).operator,true);
    assert((await f.game('view',{},owner)).operator);
    assert(!(await f.game('view')).operator);
  }
});

test('하루를 맡은 사람이 명부에서 탈퇴하면 그 사람이 공유한 운영 링크도 종료된다',async()=>{
  const f=await fixture();
  const {token}=await f.save();
  const phone=await f.join(token,f.keys[0]);
  f.members[16].membershipStatus='withdrawn';
  await denied(f.names(token));
  await denied(f.game('staffJoin',{token,key:f.keys[1]}));
  await denied(phone.view());
  await denied(phone.send(settings));
  assert.equal(f.root().session.serverRevision,0);
});

test('상시 승인 임원도 당일 임원을 지정할 수 있고 승인 회수 후 기존 운영 링크가 닫힌다',async()=>{
  const f=await fixture({delegated:false});
  await f.manage('grant',{name:'상시임원',email:officer.token.email});
  const {scope}=await f.game('view',{},officer);
  const pre=await f.game('staffList',{scope},officer);
  const {token}=await f.game('staffSave',{scope,keys:f.keys,version:pre.token},officer);
  const phone=await f.join(token,f.keys[0]);
  const info=(await f.manage('list')).clubs.find(c=>c.clubId===clubId);
  await f.manage('revoke',{officerId:info.officers[0].officerId});
  await denied(f.names(token));
  await denied(phone.view());
  await denied(phone.send(settings));
  const admin=await f.primary('staffList');
  const next=await f.save(f.keys,admin.token);
  assert.notEqual(next.token,token);
  assert((await f.join(next.token,f.keys[1])).initial.operator);
});

test('한국 자정이 되면 전날 대진은 보존하고 이름 운영 권한만 종료한다. 다음 게임에 승계하지 않는다',async()=>{
  const f=await fixture({delegated:false});
  const {token}=await f.save();
  const phone=await f.join(token,f.keys[0]);
  await phone.send(setup(phone.initial.session));
  assert.equal((await phone.send(start)).receipt.status,'applied');
  f.time(midnight-1);
  assert.equal((await phone.view()).operator,true);
  f.time(midnight);
  assert.equal((await f.primary('view')).operator,true);
  assert.equal((await f.game('view')).board.active.length,1);
  await denied(f.names(token));
  await denied(f.game('staffJoin',{token,key:f.keys[0]}));
  await denied(phone.view());
  await denied(phone.send(settings));
  await denied(f.primary('staffList'));
  await denied(f.save(f.keys,token));
  f.time(midnight+4*3600000);
  const {gameId}=await f.manage('create',{courts:1});
  assert.notEqual(gameId,f.gameId);
  const fresh=await f.call('view',{gameId},owner);
  const list=await f.call('staffList',{gameId,scope:fresh.scope},owner);
  assert.deepEqual(list.selected,[]);
  assert.equal(list.token,'');
  await denied(f.call('view',{gameId,...phone.cred}));
  await denied(f.call('staffNames',{gameId,token}));
  await denied(f.call('staffJoin',{gameId,token,key:f.keys[0]}));
  privateFields(f.db.data.dailyClubHistory,token,phone.cred.staffPass.proof,...f.keys);
});
