'use strict';

const crypto=require('node:crypto');
const hour=3600000;
const day=n=>new Date(n+9*hour).toISOString().slice(0,10);
const list=a=>Array.isArray(a)?a.filter(Boolean):[];
const read=async ref=>(await ref.once('value')).val();
const number=(n,max=9999)=>Number.isSafeInteger(n)&&n>0&&n<=max?n:null;
const stamp=n=>number(n,8640000000000000-9*hour);
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const keyOk=s=>typeof s==='string'&&/^[a-f0-9]{40}$/.test(s);
const label=s=>typeof s==='string'&&s.length<=80&&!/[\x00-\x1f<>@#?=&/]|[0-9a-f]{32}/i.test(s)?s.trim().normalize():'';
const kind=id=>typeof id!=='string'?'':/^D[A-Z2-9]{7}$/.test(id)?'daily':/^[A-Z0-9]{6}$/.test(id)?'team':'';
function fail(message,code){throw Object.assign(new Error(message),{code});}
function missing(){fail('아직 게임이 없거나 종료된 링크입니다. 오늘 경기 링크를 확인하세요.','not-found');}
function invalid(){fail('회원용 경기 링크를 다시 확인하세요.','invalid-argument');}
function deny(){fail('허용된 클럽의 명부 소유자 계정으로 로그인하세요.','permission-denied');}
function viewerDenied(){fail('참가자 명단의 본인 이름을 확인하세요.','permission-denied');}

// Only read known, allowed clubs owned by this Google account. Never enumerate
// the collection of games, or accept an owner/club supplied by a browser.
async function owned(db,auth){
  const uid=auth?.uid,t=auth?.token;
  if(typeof uid!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(uid)||t?.email_verified!==true||
     t?.firebase?.sign_in_provider!=='google.com'||typeof t.email!=='string'||!/^\S+@\S+\.\S+$/.test(t.email))
    fail('명부를 저장한 Google 계정으로 로그인하세요.','unauthenticated');
  const allowed=new Set((process.env.DAILY_CLUB_GAME_ALLOWED||'').split(',').map(s=>s.trim()));
  const index=await read(db.ref('rosterAccounts/'+uid));
  const ids=Object.keys(index||{}).filter(id=>keyOk(id)&&index[id]===true&&allowed.has(hash(id)));
  const rows=await Promise.all(ids.map(async id=>{
    const path='clubRosters/'+id;
    if(await read(db.ref(path+'/owner'))!==uid)return null;
    const name=label(await read(db.ref(path+'/club/name')));
    return name?{id,name}:null;
  }));
  const clubs=rows.filter(Boolean);
  if(!clubs.length)deny();
  return {uid,clubs};
}
function checkName(source,type,viewer){
  const name=label(viewer);
  if(!name)viewerDenied();
  const names=type==='daily'?list(source.players)
    .filter(p=>p.id&&(!['invited','planned'].includes(p.status)||p.preArrivalVisible===true))
    .map(p=>p.name):['blue','red','all'].flatMap(k=>list(source.members?.[k]))
    .map(p=>typeof p==='string'?p:p.n||p.name);
  if(names.filter(n=>label(n)===name).length!==1)viewerDenied();
}

// A D link can be rolled to a new exercise day. Creation time identifies the
// original permanent link, not the date of today's play. A re-used short team
// code with a different start time must never open via the old shortcut.
async function legacy(db,gameId,now){
  const type=kind(gameId);
  if(!type)invalid();
  const source=await read(db.ref('live/'+(type==='daily'?'checkin_'+gameId+'/session':gameId)));
  if(!source)missing();
  let born,started,expires=stamp(source.expiresAt);
  if(type==='daily'){
    if(source.serverSessionId!==gameId||!source.event||!expires)missing();
    born=stamp(source.createdAt);
    started=stamp(source.event.operationStartedAt)||stamp(source.matchStartedAt)||stamp(source.rolloverAt)||born;
  }else{
    if((source.kind||source.appMode||'teamLive')!=='teamLive'||!list(source.matches).length)missing();
    born=started=stamp(source.matchStartedAt)||stamp(source.createdAt);
    if(!born||(source.expiresAt!=null&&!expires))missing();
    expires=Math.min(expires||Infinity,born+48*hour);
  }
  if(!born||!started||Math.max(born,started)>now+5*60000||expires<=now)missing();
  return {source,type,born,started,expires};
}
function pair(m){
  const team=a=>list(a).slice(0,2).map(label);
  const t1=team(m.t1),t2=team(m.t2);
  if(t1.length!==2||t2.length!==2||![...t1,...t2].every(Boolean))missing();
  return {t1,t2};
}
function dailyBoard(s){
  const e=s.event;
  const active=list(e.active).map(m=>({court:number(m.court,99),round:null,...pair(m)}));
  const courts=number(e.courts,99)||number(e.nextTarget,99)||1;
  const available=new Set(list(s.players).filter(p=>p.id&&p.status==='wait'&&!p.currentMatchId).map(p=>p.id));
  let count=0;
  const next=list(e.next).filter(m=>m.manualComposed||m.restPass||count++<courts||
    m.redrawKeptAtTarget>0&&courts>=m.redrawKeptAtTarget).map(m=>{
    const ids=Array.isArray(m.playerIds)?m.playerIds:[...list(m.t1Ids),...list(m.t2Ids)];
    const ready=!m.restPass&&ids.length===4&&new Set(ids).size===4&&ids.every(id=>available.has(id));
    return {court:number(m.targetCourt,99)||number(m.court,99),round:null,...pair(m),ready,restPass:!!m.restPass};
  });
  return {round:null,active,next,courts,operatingCourtIds:list(e.operatingCourtIds).filter(n=>number(n,99)),
    pointSystem:number(e.pointSystem),gamesPerPlayer:number(e.gamesPerPlayer),completed:number(e.completed,1e6)||0,
    paused:!!e.paused,operationStarted:!!e.operationStarted,finishMode:!!e.finishMode,ended:!!(e.finishMode&&!active.length&&!next.length)};
}
function teamBoard(s){
  const matches=list(s.matches).map(m=>{
    const round=number(m.round),court=number(m.court,99);
    if(!round||!court)missing();
    return {round,court,...pair(m),done:!!(m.win||m.voided)};
  }).sort((a,b)=>a.round-b.round||a.court-b.court);
  const open=matches.filter(m=>!m.done);
  const ended=!!s.finishedAt||!open.length;
  const round=ended?null:(open.find(m=>m.round===s.currentRound)||open[0]).round;
  const active=matches.filter(m=>m.round===round);
  const playing=new Set(active.filter(m=>!m.done).flatMap(m=>[...m.t1,...m.t2]));
  const nextRound=open.find(m=>m.round!==round)?.round;
  const ready=n=>{
    if(playing.has(n))return false;
    const k=encodeURIComponent(n).replace(/[.#$\[\]\x2f']/g,'_');
    if(s.late)return !s.late[k];
    return !(s.attendanceSeeded||s.attendanceMode==='rsvp')||!!s.attendance?.[k];
  };
  const next=ended?[]:matches.filter(m=>m.round===nextRound).map(m=>({
    ...m,ready:!m.done&&[...m.t1,...m.t2].every(ready),restPass:false
  }));
  const courts=matches.reduce((n,m)=>Math.max(n,m.court),number(s.courts,99)||1);
  return {round,active,next,courts,operatingCourtIds:Array.from({length:courts},(_,i)=>i+1),
    pointSystem:number(s.pointSystem),gamesPerPlayer:number(s.gamesPerPlayer),completed:list(s.matches).filter(m=>m.win&&!m.voided).length,
    paused:!!s.paused,operationStarted:true,finishMode:false,ended};
}
function present(name,{source,type,started}){
  return {clubName:name,gameDate:day(started),operator:false,board:type==='daily'?dailyBoard(source):teamBoard(source)};
}
function nameFor({source,type},fallback){
  if(type==='daily')return label(source.arrivalClub)||label(fallback)||'자유운동';
  return label(fallback)||label(source.eventLabel)||'팀전';
}
async function clubGame(db,uid,id,now){
  const path='dailyClubRooms/'+id;
  if(await read(db.ref(path+'/owner'))!==uid)return null;
  const s=await read(db.ref(path+'/game/root/session'));
  if(!s?.event||!/^C[0-9a-f]{32}$/.test(s.serverSessionId)||!(s.expiresAt>now))return null;
  const [gameId,date,expiresAt]=await Promise.all(['id','date','expiresAt'].map(field=>read(db.ref(path+'/game/'+field))));
  if(s.serverSessionId!==gameId||date!==day(now)||!(expiresAt>now))return null;
  return {date,session:s};
}
async function handle(db,auth,input,secret,now=Date.now()){
  if(!input||!secret||Buffer.byteLength(JSON.stringify(input))>2048||
    ['staffPass','dayPass','scope','token','invite','grantToken'].some(k=>Object.hasOwn(input,k)))invalid();
  const {action,gameId,key}=input;
  if(action==='boardPreview'){
    if(!kind(gameId))invalid();
    if(!label(input.viewer))viewerDenied();
    const game=await legacy(db,gameId,now);
    checkName(game.source,game.type,input.viewer);
    return present(nameFor(game),game);
  }
  if(!['boardList','boardGet','boardPin'].includes(action))invalid();
  if(action==='boardGet'&&!keyOk(key))invalid();
  if(action==='boardPin'&&(!kind(gameId)||(input.clubName&&!label(input.clubName))))invalid();
  const {uid,clubs}=await owned(db,auth);
  const slot=(type,id)=>crypto.createHmac('sha256',secret).update(JSON.stringify(['board-v1',uid,type,id])).digest('hex').slice(0,40);
  const path='dailyBoardPins/'+uid;
  if(action==='boardPin'){
    const game=await legacy(db,gameId,now);
    const {type,born,expires}=game;
    const name=nameFor(game,input.clubName);
    const bucket=slot(type,name);
    // Only private bookmark metadata is written. Never persist a session,
    // participants, viewer identity, an official link or command credentials.
    const saved=await db.ref(path).transaction(previous=>{
      const pins={...previous};
      for(const id of Object.keys(pins))if(kind(pins[id]?.gameId)!=='daily'&&!(pins[id]?.expires>now))delete pins[id];
      if(pins[bucket]?.born>born||(!pins[bucket]&&Object.keys(pins).length>=40))return;
      pins[bucket]={gameId,name,born,expires};
      return pins;
    });
    if(!saved.committed)fail('더 최근의 경기가 있거나 저장 한도에 도달했습니다.','aborted');
    return {ok:true,key:bucket};
  }
  const valid=(k,pin)=>keyOk(k)&&kind(pin?.gameId)&&label(pin.name)&&stamp(pin.born)&&
    slot(kind(pin.gameId),pin.name)===k;
  if(action==='boardList'){
    const pins=await read(db.ref(path));
    // Check only this owner's saved IDs. In particular, a D link can have
    // been extended by a later exercise day without this account signing in.
    const entries=Object.entries(pins||{}).filter(([k,pin])=>valid(k,pin)).sort((a,b)=>b[1].born-a[1].born);
    const items=await Promise.all(entries.map(async ([k,pin])=>{
      let game;
      try{game=await legacy(db,pin.gameId,now);}
      catch(e){if(e.code==='not-found')return null;throw e;}
      if(pin.born!==game.born||nameFor(game,pin.name)!==pin.name)return null;
      return {key:k,name:pin.name,detail:(game.type==='daily'?'자유운동':'팀전')+' · '+day(game.started)};
    }));
    const ownedClubs=await Promise.all(clubs.map(async c=>{
      const game=await clubGame(db,uid,c.id,now);
      return {key:slot('club',c.id),name:c.name,detail:game?'오늘 자유운동 · '+game.date:'오늘 개설된 게임이 없습니다'};
    }));
    return {clubs:[...items.filter(Boolean),...ownedClubs]};
  }
  const club=clubs.find(c=>slot('club',c.id)===key);
  if(club){
    const game=await clubGame(db,uid,club.id,now);
    if(!game)missing();
    return {clubName:club.name,gameDate:game.date,operator:false,board:dailyBoard(game.session)};
  }
  const pin=await read(db.ref(path+'/'+key));
  if(!valid(key,pin))missing();
  const game=await legacy(db,pin.gameId,now);
  if(pin.born!==game.born||nameFor(game,pin.name)!==pin.name)missing();
  return present(pin.name,game);
}
module.exports={handle};
