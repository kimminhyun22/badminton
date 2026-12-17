'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {handle}=require('../functions/daily-boards');

const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const fixtureId='b'.repeat(40),otherId='c'.repeat(40),dailyId='DAAAAAA2',teamId='ABC234',clubId='C'+'f'.repeat(32);
const hour=3600000,now=Date.parse('2027-01-09T11:00:00+09:00');
const identity=uid=>({uid,token:{email:uid+'@example.test',email_verified:true,firebase:{sign_in_provider:'google.com'}}});
const owner=identity('test-owner'),other=identity('other'),editor=identity('editor');
const rejected=(p,code)=>assert.rejects(p,e=>code?e.code===code:['permission-denied','unauthenticated','invalid-argument','aborted','not-found'].includes(e.code));
const clean=(response,...strings)=>{
  const json=JSON.stringify(response);
  for(const key of ['@example.test','private-secret','dailyInternal','fakeGrant','secretPhone','미배정회원',...strings])
    assert(!json.includes(key),'private data in board response');
};
function fixture(){
  const reads=[],writes=[],secret=crypto.randomBytes(32).toString('hex');
  const players=Array.from({length:14},(_,i)=>({name:'게시연습'+(i+1),id:'p'+i,status:i<4?'playing':'wait',phone:'secretPhone'}));
  players.push({id:'late',name:'미배정회원',status:'planned'});
  function line(i,court=1,round=1){
    return {court,round,t1:[players[i].name,players[i+1].name],t2:[players[i+2].name,players[i+3].name],
      playerIds:players.slice(i,i+4).map(p=>p.id),secret:'private-secret'};
  }
  const session={serverSessionId:dailyId,createdAt:now-hour,expiresAt:now+hour,arrivalClub:'테스트모임',players,
    officialInvite:{tokenHash:'fakeGrant'},serverRuntime:{dailyInternal:true},arrivalCandidates:[players.at(-1)],
    event:{courts:1,operationStarted:true,operationStartedAt:now,pointSystem:21,completed:3,operatingCourtIds:[1],
      active:[line(0)],next:[{...line(4),targetCourt:3},line(8),{...line(8),restPass:{at:now}},{...line(0),manualComposed:true}]}};
  const team={kind:'teamLive',title:'청 vs 홍',currentRound:1,courts:2,pointSystem:21,gamesPerPlayer:3,
    members:{blue:players.slice(0,7).map(p=>({n:p.name,id:p.id})),red:players.slice(7,14)},matchStartedAt:now-hour,
    expiresAt:now+47*hour,officialClaims:{token:'fakeGrant'},dailyInternal:true,party:{phone:'secretPhone'},
    matches:[{...line(0),win:'t1'},line(4,2),line(8,1,2),line(0,2,2),line(4,2,3)]};
  const data={rosterAccounts:{[owner.uid]:{[fixtureId]:true,[otherId]:true},[editor.uid]:{[fixtureId]:true},[other.uid]:{[otherId]:true}},
    clubRosters:{[fixtureId]:{owner:owner.uid,club:{name:'테스트모임',members:players},editors:{[editor.uid]:true}},
      [otherId]:{owner:other.uid,club:{name:'다른모임',members:players}}},
    live:{['checkin_'+dailyId]:{session},[teamId]:team},
    dailyClubRooms:{[fixtureId]:{owner:owner.uid,officers:{id:'private-secret'},game:{id:clubId,expiresAt:now+4*hour,date:'2027-01-09',
      root:{session:{...session,serverSessionId:clubId},requests:{latest:'dailyInternal'}}}}}};
  process.env.DAILY_CLUB_GAME_ALLOWED=hash(fixtureId);
  const db={ref(path){
    const keys=path.split('/');
    const get=()=>structuredClone(keys.reduce((o,k)=>o?.[k],data)??null);
    return {once(type){assert.equal(type,'value');reads.push(path);const result=get();return {val:()=>result};},
      async transaction(fn){
        writes.push(path);assert(path.startsWith('dailyBoardPins/'));
        const next=fn(get());
        if(next===undefined)return {committed:false};
        const k=keys.pop();
        keys.reduce((node,key)=>node[key]??={},data)[k]=structuredClone(next);
        return {committed:true};
      }};
  }};
  const call=(action,input={},auth=owner,clock=now)=>handle(db,auth,{action,...input},secret,clock);
  const pin=(gameId,clubName='테스트모임',who=owner)=>call('boardPin',{gameId,clubName},who);
  const list=(who=owner)=>call('boardList',{},who);
  const get=(key,who=owner,at=now)=>call('boardGet',{key},who,at);
  const preview=(gameId,viewer,at=now)=>call('boardPreview',{gameId,viewer},null,at);
  return {data,call,pin,list,get,preview,players,session,team,reads,writes,room:data.dailyClubRooms[fixtureId]};
}

test('허용된 명부의 Google 소유자만 개인 대진판을 저장하거나 다시 연다',async()=>{
  const f=fixture();
  const {key}=await f.pin(dailyId);
  for(const auth of [null,editor,other,{...owner,token:{...owner.token,email_verified:false}},
    {...owner,token:{...owner.token,firebase:{sign_in_provider:'anonymous'}}},{...owner,uid:'other/../test-owner'}]){
    await rejected(f.list(auth));await rejected(f.pin(teamId,'다른모임',auth));await rejected(f.get(key,auth));
  }
  process.env.DAILY_CLUB_GAME_ALLOWED=[hash(fixtureId),hash(otherId)].join(',');
  assert.deepEqual((await f.list(other)).clubs.map(c=>c.name),['다른모임']);
  await rejected(f.get(key,other));
  assert.deepEqual((await f.list()).clubs.map(c=>c.name),['테스트모임','테스트모임']);
  for(const extra of [{dayPass:{}},{staffPass:{}},{scope:'other'},{token:'fakeGrant'}]){
    await rejected(f.call('boardGet',{key,...extra}));
    await rejected(f.call('boardPin',{gameId:dailyId,...extra}));
  }
  process.env.DAILY_CLUB_GAME_ALLOWED='';
  await rejected(f.get(key));await rejected(f.list());await rejected(f.pin(dailyId));
  assert.deepEqual(f.writes,['dailyBoardPins/'+owner.uid]);
  assert(!f.reads.some(p=>['live','clubRosters','dailyClubRooms'].includes(p)||p.endsWith('/members')));
});

test('허용된 당일 C 경기만 읽기 전용으로 열고 미개설 클럽은 목록에 남긴다',async()=>{
  const f=fixture();
  const original=structuredClone(f.data);
  const {clubs}=await f.list();
  assert.equal(clubs.length,1);
  assert.equal(clubs[0].name,'테스트모임');
  assert(!clubs[0].key.startsWith('local:'));
  const display=await f.get(clubs[0].key);
  assert(!display.operator&&!display.actor&&!display.session&&!display.scope);
  assert.equal(display.board.pointSystem,21);
  assert.equal(display.gameDate,'2027-01-09');
  clean([display,clubs],clubId,fixtureId);
  assert.deepEqual(f.data,original);
  await rejected(f.pin(clubId));
  f.room.game.date='2027-01-08';
  await rejected(f.get(clubs[0].key),'not-found');
  assert.equal((await f.list()).clubs.length,1);
  f.room.game.date='2027-01-09';f.room.owner=other.uid;
  await rejected(f.get(clubs[0].key),'not-found');
  delete f.room.game;
  assert.equal((await f.list()).clubs[0].key,clubs[0].key);
  assert.deepEqual(f.writes,[]);
});

test('개인별로 같은 클럽의 자유운동과 팀전을 분리하고 뒤늦은 이전 저장으로 되돌리지 않는다',async()=>{
  const f=fixture();
  const original=structuredClone(f.data);
  const daily=await f.pin(dailyId),team=await f.pin(teamId);
  assert(daily.ok&&team.ok&&daily.key!==team.key);
  assert.equal((await f.list()).clubs.length,3);
  clean(f.data.dailyBoardPins,'게시연습','players','matches','session','officialInvite');
  clean(await f.list(),dailyId,teamId);
  assert.deepEqual(await f.pin(dailyId),daily);
  const {dailyBoardPins,...rest}=f.data;
  assert.deepEqual(rest,original);
  const next='DBBBBBB2';
  f.data.live['checkin_'+next]={session:{...f.session,serverSessionId:next,createdAt:now,event:{...f.session.event,pointSystem:25}}};
  assert.deepEqual(await f.pin(next),daily);
  assert.equal((await f.get(daily.key)).board.pointSystem,25);
  await rejected(f.pin(dailyId),'aborted');
  assert.equal((await f.get(team.key)).board.pointSystem,21);
  f.data.live['checkin_'+next].session.arrivalClub='다른모임';
  await rejected(f.get(daily.key),'not-found');
  f.team.matchStartedAt=now;
  await rejected(f.get(team.key),'not-found');
  assert(f.writes.every(p=>p==='dailyBoardPins/'+owner.uid));
});

test('D 링크는 이름 문턱과 만료를 확인하고 보류·직접 편성, 현장 코트 번호만 표시한다',async()=>{
  const f=fixture();
  const {key}=await f.pin(dailyId);
  for(const viewer of [undefined,'','미배정회원','다른이름'])await rejected(f.preview(dailyId,viewer),'permission-denied');
  const v=await f.preview(dailyId,f.players[1].name);
  assert.deepEqual(await f.get(key),v);
  assert.equal(v.board.next.length,3);
  assert.equal(v.board.next[0].court,3);
  assert.deepEqual(v.board.next.map(m=>m.ready),[true,false,false]);
  assert.equal(v.board.next[1].restPass,true);
  assert.equal(v.board.completed,3);
  assert.equal(v.board.gamesPerPlayer,null);
  clean(v,'playerIds',dailyId,'partner','requests','p1');
  f.session.event.finishMode=true;f.session.event.active=[];f.session.event.next=[];
  assert((await f.get(key)).board.ended);
  f.players[2].name=f.players[1].name;
  await rejected(f.preview(dailyId,f.players[1].name));
  f.session.serverSessionId='DCCCCCC2';
  await rejected(f.get(key));await rejected(f.pin(dailyId));
  f.session.serverSessionId=dailyId;
  await rejected(f.get(key,owner,now+hour));await rejected(f.preview(dailyId,f.players[0].name,now+hour));
  f.session.expiresAt=now-1;
  await rejected(f.pin(dailyId));
});

test('팀전은 21점과 인당 3게임, 확정·미실시, 다음 라운드와 조기 종료를 구분한다',async()=>{
  const f=fixture();
  const {key}=await f.pin(teamId);
  for(const viewer of [undefined,'','미배정회원','다른이름'])await rejected(f.preview(teamId,viewer),'permission-denied');
  const display=await f.preview(teamId,f.players[13].name);
  assert.equal(display.clubName,'팀전');
  assert.deepEqual(await f.get(key),{...display,clubName:'테스트모임'});
  const b=display.board;
  assert.equal(b.round,1);assert.equal(b.courts,2);assert.equal(b.pointSystem,21);assert.equal(b.gamesPerPlayer,3);
  assert.equal(b.completed,1);assert.equal(b.active.length,2);assert.equal(b.active[0].done,true);
  assert.equal(b.active[1].done,false);assert.equal(b.next.length,2);assert(b.next.every(m=>m.round===2&&m.ready));
  clean(display,teamId,'members','playerIds','officialClaims','게시연습14');
  f.team.late={[encodeURIComponent(f.players[10].name)]:true};
  assert(!(await f.get(key)).board.next[0].ready);
  f.team.matches[1].voided=true;
  const next=(await f.get(key)).board;
  assert.equal(next.round,2);assert.equal(next.completed,1);
  f.team.finishedAt=now;
  const end=(await f.get(key)).board;
  assert(end.ended&&!end.next.length&&!end.active.length);
  f.team.expiresAt=now;
  await rejected(f.get(key));await rejected(f.preview(teamId,f.players[11].name));
  delete f.team.expiresAt;
  await rejected(f.preview(teamId,f.players[11].name,now+47*hour));
});

test('바로가기는 정해진 두 종류의 기존 경기만 허용하고 경로와 운영 토큰을 받지 않는다',async()=>{
  const f=fixture();
  for(const id of ['../ABC234','rsvp_ABC234','checkin_DAAAAAA2','DAAAAAA2.fake','ABC234?viewer=연습',
    'D0000000','DAAAAAA2#token','local:DEMO',clubId,null,[],{}]){
    await rejected(f.pin(id));
    await rejected(f.preview(id,f.players[0].name));
    await rejected(f.get(id));
  }
  assert.deepEqual(f.reads,[]);
  await rejected(f.pin(dailyId,'a'.repeat(48)));
  await rejected(f.pin(teamId,'주소?token=12345678'));
  await rejected(f.pin('XYZ234'));
  await rejected(f.get(fixtureId));
  assert.deepEqual(f.writes,[]);
});

test('D 상시 링크가 연장되면 새 운동일을 표시하고 삭제·만료된 바로가기는 열지 않는다',async()=>{
  const f=fixture();
  const {key}=await f.pin(dailyId);
  const later=now+25*hour;
  const list=async()=>(await f.call('boardList',{},owner,later)).clubs.filter(c=>c.key===key);
  assert.equal((await list()).length,0);
  f.session.expiresAt=later+hour;
  f.session.event.operationStartedAt=later;
  const active=await list();
  assert.match(active[0].detail,/2027-01-10/);
  assert.equal((await f.get(key,owner,later)).gameDate,'2027-01-10');
  delete f.data.live['checkin_'+dailyId];
  assert.equal((await list()).length,0);
  await rejected(f.get(key,owner,later),'not-found');
  assert.equal(f.writes.length,1);
});
