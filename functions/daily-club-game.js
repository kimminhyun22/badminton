'use strict';
const crypto=require('node:crypto');
const daily=require('./daily-club-session');
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
const random=()=>crypto.randomBytes(16).toString('hex');
const day=n=>new Date(n+9*3600000).toISOString().slice(0,10);
const email=v=>String(v||'').trim().toLowerCase();
const isMail=s=>s.length<=254&&/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(s);
const clubKey=s=>typeof s==='string'&&/^[0-9a-f]{40}$/.test(s);
// Provisioned only on this callable. Owning an unrelated roster is not a licence.
// Never default to allowing all clubs when the deployment setting is absent.
const enabled=id=>clubKey(id)&&String(process.env.DAILY_CLUB_GAME_ALLOWED||'')
  .split(',').some(digest=>digest.trim()===hash(id));
const gameKey=s=>typeof s==='string'&&/^C[0-9a-f]{32}$/.test(s);
const list=a=>Array.isArray(a)?a.filter(Boolean):[];
const read=async ref=>(await ref.once('value')).val();
function fail(message,code='failed-precondition'){throw Object.assign(new Error(message),{code});}
function deny(){fail('임원 권한이 없거나 회수됐습니다. 승인된 계정을 확인하세요.','permission-denied');}
function identity(auth){
  const a=auth?.token,mail=email(a?.email);
  if(!auth?.uid||a?.email_verified!==true||a?.firebase?.sign_in_provider!=='google.com'||!isMail(mail))return null;
  return {uid:auth.uid,email:mail,key:hash(mail)};
}
// All game operations and role changes serialize at a single private club path.
// Directory entries only locate a room. They never authorize access.
function role(room,who){
  if(!room||!who)return null;
  if(room.owner===who.uid)return {id:hash('owner|'+who.uid),name:'관리자'};
  const item=room.officers?.[who.key];
  if(!item||item.email!==who.email||item.uid&&item.uid!==who.uid)return null;
  return item;
}
function control(room,user,secret){
  const item=role(room,user);
  if(!item)return null;
  const id='op_'+hash(user.uid+'|'+item.id).slice(0,16);
  const scope=crypto.createHmac('sha256',secret).update(JSON.stringify([room.game.id,user.uid,item.id])).digest('hex').slice(0,32);
  return {actor:{id,name:item.name},scope};
}
function current(game,now){
  if(!game||game.expiresAt<=now)return false;
  if(day(now)===game.date)return true;
  const e=game.root.session.event;
  return !!(e.operationStarted&&list(e.active).length&&now-(game.root.updatedAt||game.createdAt)<4*3600000);
}
function board(session){
  const e=session.event;
  const available=new Set(list(session.players).filter(p=>p.status==='wait'&&!p.currentMatchId).map(p=>p.id));
  const pair=m=>({t1:list(m.t1).slice(0,2).map(String),t2:list(m.t2).slice(0,2).map(String)});
  const active=list(e.active).map(m=>({court:m.court,...pair(m)}));
  let count=0;
  const limit=Number(e.courts)||Number(e.nextTarget)||1;
  const next=list(e.next).filter(m=>m.manualComposed||m.restPass||count++<limit||
    m.redrawKeptAtTarget>0&&limit>=m.redrawKeptAtTarget).map(m=>{
    const ids=m.playerIds||[...list(m.t1Ids),...list(m.t2Ids)];
    return {...pair(m),restPass:!!m.restPass,ready:!m.restPass&&ids.length===4&&new Set(ids).size===4&&ids.every(id=>available.has(id))};
  });
  return {active,next,courts:e.courts,operatingCourtIds:list(e.operatingCourtIds),
    operationStarted:!!e.operationStarted,paused:!!e.paused,finishMode:!!e.finishMode,completed:Number(e.completed)||0};
}
function result(room,who,secret){
  const g=room.game,root=g.root;
  const info={gameDate:g.date,clubName:g.name};
  const access=control(room,who,secret);
  if(!access)return {...info,operator:false,board:board(root.session)};
  const session={...root.session};
  for(const key of ['players','arrivalCandidates','reservations','completedLog'])session[key]=list(session[key]);
  for(const key of ['serverRuntime','officialInvite','archive'])delete session[key];
  session.event={...session.event};
  for(const key of ['active','next','expected','serverStandby'])session.event[key]=list(session.event[key]);
  const requests=Object.entries(root.requests||{}).map(([key,r])=>({...r,key})).slice(-80);
  return {...info,...access,operator:true,session,requests};
}
// Keep a listener during the transaction. A cold first null must not be
// interpreted as removal of an existing room by another official.
async function change(ref,fn){
  const listener=()=>{};
  ref.on('value',listener);
  try{
    await read(ref);
    for(let i=0;i<3;i++){
      let error,output;
      const r=await ref.transaction(old=>{
        error=null;
        try{output=fn(old);return output.value;}
        catch(e){error=e;return;}
      },undefined,false);
      if(r.committed)return {data:r.snapshot.val(),reply:output.reply};
      if(error){
        if(!r.snapshot.exists()&&i<2&&await read(ref))continue;
        throw error;
      }
    }
    fail('다른 임원의 변경이 있습니다. 다시 확인하세요.','aborted');
  }finally{ref.off('value',listener);}
}
function bind(room,user){
  if(!role(room,user))deny();
  if(room.owner!==user.uid)room.officers[user.key].uid=user.uid;
}
async function handle(db,auth,input,secret,now=Date.now()){
  if(!input||!secret||Buffer.byteLength(JSON.stringify(input))>26000)fail('요청을 확인하세요.','invalid-argument');
  const who=identity(auth),{action,gameId}=input;
  if(action!=='view'&&!who)fail('본인 Google 계정으로 로그인하세요.','unauthenticated');
  const index=key=>db.ref('dailyClubInvites/'+key);
  const roomRef=id=>db.ref('dailyClubRooms/'+id);
  const roster=id=>db.ref('clubRosters/'+id);
  const route=id=>db.ref('dailyClubLinks/'+id);
  // Keep only match records for the preceding session. A failed directory
  // update can be retried without creating a second game or losing its results.
  async function publish(id,room){
    const g=room.game;
    const tasks=[route(g.id).set(id)];
    const previous=room.pendingHistory;
    if(previous){
      tasks.push(db.ref('dailyClubHistory/'+id+'/'+previous.gameId).set(previous));
      tasks.push(route(previous.gameId).remove());
    }
    await Promise.all(tasks);
    if(previous)await roomRef(id).child('pendingHistory').transaction(old=>old?.gameId===previous.gameId?null:undefined);
  }
  const unavailable=()=>fail('지난 게임이거나 종료된 링크입니다. 오늘 게임을 열어 주세요.','not-found');
  if(action==='list'){
    const [mine,given]=await Promise.all([read(db.ref('rosterAccounts/'+who.uid)),read(index(who.key))]);
    const ids=[...new Set([...Object.keys(mine||{}),...Object.keys(given||{})])].filter(enabled);
    const clubs=await Promise.all(ids.map(async clubId=>{
      const [doc,prior]=await Promise.all([read(roster(clubId)),read(roomRef(clubId))]);
      if(!doc?.club||prior&&prior.owner!==doc.owner)return null;
      const owner=who.uid===doc.owner;
      if(!owner&&!role(prior,who))return null;
      let room=prior;
      if(!owner&&!room.officers[who.key].uid){
        room=(await change(roomRef(clubId),old=>{bind(old,who);return {value:old};})).data;
      }
      const summary={clubId,name:doc.club.name,owner,revision:doc.revision,count:list(doc.club.members).filter(p=>p.membershipStatus!=='withdrawn').length};
      if(owner)summary.officers=Object.values(room?.officers||{}).map(o=>({officerId:o.id,name:o.name,email:o.email}));
      if(current(room?.game,now)){
        if(room.pendingHistory||await read(route(room.game.id))!==clubId)await publish(clubId,room);
        summary.gameId=room.game.id;summary.gameDate=room.game.date;
      }
      return summary;
    }));
    return {clubs:clubs.filter(Boolean)};
  }
  if(['view','command'].includes(action)){
    if(!gameKey(gameId))unavailable();
    const id=await read(route(gameId));
    if(!enabled(id))unavailable();
    const ref=roomRef(id);
    const check=room=>{if(room?.game?.id!==gameId||!current(room.game,now))unavailable();};
    if(action==='view'){
      let room=await read(ref);check(room);
      if(role(room,who)&&room.owner!==who.uid&&!room.officers[who.key].uid){
        room=(await change(ref,old=>{check(old);bind(old,who);return {value:old};})).data;
      }
      return result(room,who,secret);
    }
    const saved=await change(ref,room=>{
      check(room);
      const authz=control(room,who,secret);
      if(!authz||input.scope!==authz.scope)deny();
      bind(room,who);
      const {root,receipt}=daily.command(room.game.root,{actor:authz.actor,command:input.command,secret,now});
      room.game.root=root;
      return {value:room,reply:receipt};
    });
    return {...result(saved.data,who,secret),receipt:saved.reply};
  }
  const id=input.clubId;
  if(!enabled(id))deny();
  const doc=await read(roster(id));
  if(!doc?.owner||!doc.club)deny();
  const ref=roomRef(id);
  if(action==='grant'||action==='revoke'){
    if(doc.owner!==who.uid)deny();
    const address=email(input.email),name=String(input.name||'').trim();
    const key=hash(address),fresh=random();
    if(action==='grant'&&(!isMail(address)||address===who.email||!name||name.length>20||/[<>\x00-\x1f]/.test(name)))
      fail('임원 이름과 본인 외의 Google 이메일을 확인하세요.','invalid-argument');
    const {reply}=await change(ref,old=>{
      const room=old||{owner:doc.owner};
      if(room.owner!==who.uid)deny();
      room.officers=room.officers||{};
      if(action==='grant'){
        const existing=room.officers[key];
        if(!existing&&Object.keys(room.officers).length>=30)fail('승인 임원 한도는 30명입니다.');
        room.officers[key]={...(existing||{id:fresh}),email:address,name};
        return {value:room,reply:{key,id:room.officers[key].id}};
      }
      const target=Object.keys(room.officers).find(k=>room.officers[k].id===input.officerId);
      if(!target)fail('이미 회수됐거나 승인이 변경됐습니다. 목록을 다시 확인하세요.','aborted');
      delete room.officers[target];
      return {value:room,reply:{key:target,id:input.officerId}};
    });
    const pointer=index(reply.key).child(id);
    if(action==='grant')await pointer.set(reply.id);
    else await pointer.transaction(v=>v==null||v===reply.id?null:undefined);
    return {ok:true};
  }
  if(action!=='create')fail('요청을 확인하세요.','invalid-argument');
  const courts=input.courts;
  if(!Number.isInteger(courts)||courts<1||courts>12)fail('코트 수를 확인하세요.','invalid-argument');
  const prior=await read(ref);
  if(prior&&!role(prior,who))deny();
  if(prior?.pendingHistory)await publish(id,prior);
  const newId='C'+random();
  const {data,reply}=await change(ref,old=>{
    const room=old||{owner:doc.owner};
    if(room.owner!==doc.owner)deny();
    bind(room,who);
    const previous=room.game;
    if(current(previous,now))return {value:room,reply:{created:false}};
    if(room.pendingHistory)fail('지난 경기 기록을 저장하고 있습니다. 목록을 새로고침하세요.','aborted');
    if(previous){
      const session=previous.root.session;
      room.pendingHistory={gameId:previous.id,date:previous.date,revision:previous.revision,
        completedLog:list(session.completedLog),lastBoard:board(session)};
    }
    const expiresAt=now+24*3600000;
    const root=daily.create(doc.club,newId,now,expiresAt,courts);
    room.game={id:newId,name:doc.club.name,date:day(now),createdAt:now,expiresAt,revision:doc.revision,root};
    return {value:room,reply:{created:true}};
  });
  const game=data.game;
  await publish(id,data);
  return {gameId:game.id,created:reply.created,gameDate:game.date};
}
module.exports={handle,board};
