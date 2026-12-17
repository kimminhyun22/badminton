'use strict';
const crypto=require('node:crypto');
const daily=require('./daily-club-session');
const {dayPasses}=require('./daily-day-pass');
const {gameStaff}=require('./daily-game-staff');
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
const validId=s=>typeof s==='string'&&/^[0-9a-f]{32}$/.test(s);
const week=7*86400000;
const validName=s=>typeof s==='string'&&s.trim().length>0&&s.trim().length<=20&&!/[<>\x00-\x1f\x7f]/.test(s);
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
  if(who?.dayRole)return who.dayRole(room);
  if(!room||!who)return null;
  if(room.owner===who.uid)return {id:hash('owner|'+who.uid),name:'관리자'};
  const item=room.officers?.[who.key];
  if(!item||item.email!==who.email||item.uid&&item.uid!==who.uid)return null;
  return item;
}
function control(room,user,secret){
  if(user?.dayRole&&room.game.date!==user.date)deny();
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
  return {active,next,pointSystem:Number(e.pointSystem)||null,gamesPerPlayer:Number(e.gamesPerPlayer)||null,
    ended:!!(e.finishMode&&!active.length&&!next.length),courts:e.courts,operatingCourtIds:list(e.operatingCourtIds),
    operationStarted:!!e.operationStarted,paused:!!e.paused,finishMode:!!e.finishMode,completed:Number(e.completed)||0};
}
function result(room,who,secret){
  const g=room.game,root=g.root;
  const info={gameDate:g.date,clubName:g.name};
  const access=control(room,who,secret);
  if(!access)return {...info,operator:false,board:board(root.session)};
  const session={...root.session};
  if(who.dayRole)session.expiresAt=Math.min(session.expiresAt,who.expiresAt);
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
  if(!user.dayRole&&room.owner!==user.uid)room.officers[user.key].uid=user.uid;
}
function prunePending(room,now){
  for(const [key,item] of Object.entries(room.pending||{})){
    if(!(item?.expiresAt>now)||room.officers?.[key])delete room.pending[key];
  }
}
// Ending a link stops new applications. Existing applicants can still check
// their own status until their separate seven-day review period ends.
function joinState(room,who,inviteId,now){
  const invite=room?.invite;
  const matches=invite?.inviteId===inviteId;
  if(role(room,who))return {state:'approved',expiresAt:matches?invite.expiresAt:0};
  const open=matches&&invite.expiresAt>now;
  const own=room?.pending?.[who.key];
  if(own?.uid===who.uid&&own.email===who.email&&own.expiresAt>now&&(open||own.inviteId===inviteId)){
    return {state:'pending',expiresAt:own.expiresAt};
  }
  if(!open)fail('초대 링크가 종료되었거나 만료됐습니다. 관리자에게 새 링크를 요청하세요.','not-found');
  return {state:'ready',expiresAt:invite.expiresAt};
}
async function handle(db,auth,input,secret,now=Date.now()){
  if(!input||!secret||Buffer.byteLength(JSON.stringify(input))>26000)fail('요청을 확인하세요.','invalid-argument');
  const {action,gameId}=input;
  if(['boardList','boardGet','boardPreview','boardPin'].includes(action)){
    if(Object.hasOwn(input,'dayPass')||Object.hasOwn(input,'staffPass'))deny();
    return require('./daily-boards').handle(db,auth,input,secret,now);
  }
  const delegated=Object.hasOwn(input,'dayPass');
  // Never fall back to a signed-in account on a shared device if the
  // caller supplied a pass, even if that credential is malformed or stale.
  const named=Object.hasOwn(input,'staffPass');
  const staffEntry=action==='staffNames'||action==='staffJoin';
  const staffAdmin=action==='staffList'||action==='staffSave';
  const operation=action==='view'||action==='command';
  if(named&&(delegated||!operation))deny();
  if(delegated&&action!=='create'&&!operation&&!staffAdmin)deny();
  let who=delegated||named?null:identity(auth);
  if(!delegated&&!named&&!staffEntry&&!who&&!['view','dayInfo','dayAccept'].includes(action))
    fail('본인 Google 계정으로 로그인하세요.','unauthenticated');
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
      if(owner){
        summary.officers=Object.values(room?.officers||{}).map(o=>({officerId:o.id,name:o.name,email:o.email}));
        if(room?.invite?.expiresAt>now){
          const {inviteId,expiresAt}=room.invite;
          summary.invite={inviteId,expiresAt};
        }
        summary.pending=Object.values(room?.pending||{}).filter(p=>p.expiresAt>now)
          .map(({requestId,name,email})=>({requestId,name,email}));
      }
      if(current(room?.game,now)){
        if(room.pendingHistory||await read(route(room.game.id))!==clubId)await publish(clubId,room);
        summary.gameId=room.game.id;summary.gameDate=room.game.date;
      }
      return summary;
    }));
    return {clubs:clubs.filter(Boolean)};
  }
  if(operation||staffEntry||staffAdmin){
    if(!gameKey(gameId))unavailable();
    const id=await read(route(gameId));
    if(!enabled(id))unavailable();
    const ref=roomRef(id);
    const check=room=>{if(room?.game?.id!==gameId||!current(room.game,now))unavailable();};
    if(delegated||named||staffEntry||staffAdmin){
      const doc=await read(roster(id)),today=day(now);
      const passes=dayPasses(id,doc,secret,today);
      if(delegated)who=passes.operator(input.dayPass);
      if(named||staffEntry||staffAdmin){
        const staff=gameStaff({clubId:id,gameId,owner:doc.owner,today,members:passes.list().members,secret});
        if(staffEntry){
          const room=await read(ref);check(room);
          return staff.enter(room,input);
        }
        if(staffAdmin){
          const authorize=room=>{
            check(room);
            const host=control(room,who,secret);
            if(!host||host.scope!==input.scope)deny();
          };
          if(action==='staffList'){
            const room=await read(ref);authorize(room);
            return staff.list(room);
          }
          const nonce=random();
          const {reply}=await change(ref,room=>{
            authorize(room);
            bind(room,who);
            return {value:room,reply:staff.save(room,who,input,nonce)};
          });
          return reply;
        }
        who=staff.operator(input.staffPass);
      }
    }
    if(action==='view'){
      let room=await read(ref);check(room);
      if(!delegated&&!named&&role(room,who)&&room.owner!==who.uid&&!room.officers[who.key].uid){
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
  if(['dayList','dayIssue','dayRevoke','dayInfo','dayAccept'].includes(action)){
    const recipient=action==='dayInfo'||action==='dayAccept';
    if(!recipient&&doc.owner!==who.uid)deny();
    const passes=dayPasses(id,doc,secret,day(now));
    if(action==='dayList')return passes.list(await read(ref));
    // An interrupted create may have committed the game without publishing
    // its address. Repair it on reopening the invitation from the same device.
    async function resume(room,reply){
      if(reply.gameId&&(room.pendingHistory||await read(route(reply.gameId))!==id))await publish(id,room);
      return reply;
    }
    if(action==='dayInfo'){
      const room=await read(ref);
      return resume(room,passes.recipient(room,input));
    }
    const fresh=random();
    const {data,reply}=await change(ref,old=>{
      const room=old||{owner:doc.owner};
      if(action==='dayIssue')return {value:room,reply:passes.issue(room,input,fresh)};
      if(action==='dayRevoke')return {value:room,reply:passes.revoke(room,input)};
      return {value:room,reply:passes.recipient(room,input)};
    });
    return resume(data,reply);
  }
  if(action==='joinInfo'||action==='join'){
    const {inviteId,name}=input;
    if(!validId(inviteId))fail('초대 링크를 다시 확인하세요.','invalid-argument');
    if(action==='joinInfo'){
      const room=await read(ref);
      if(room?.owner!==doc.owner)deny();
      return {name:doc.club.name,...joinState(room,who,inviteId,now)};
    }
    if(!validName(name))fail('임원으로 신청할 이름을 확인하세요.','invalid-argument');
    const requestId=random();
    const {reply}=await change(ref,room=>{
      if(room?.owner!==doc.owner)deny();
      prunePending(room,now);
      const {state}=joinState(room,who,inviteId,now);
      if(state!=='ready')return {value:room,reply:{ok:true,state}};
      room.pending=room.pending||{};
      // An existing email bound to a different UID must never be reassigned.
      if(room.officers?.[who.key]||room.pending[who.key]||
        [...Object.values(room.officers||{}),...Object.values(room.pending)].some(p=>p.uid===who.uid))deny();
      if(Object.keys(room.pending).length>=30)fail('승인 대기 신청이 많습니다. 관리자에게 문의하세요.');
      room.pending[who.key]={requestId,inviteId,uid:who.uid,email:who.email,name:name.trim(),expiresAt:now+week};
      return {value:room,reply:{ok:true,state:'pending'}};
    });
    return reply;
  }
  if(action==='invite'||action==='closeInvite'){
    if(doc.owner!==who.uid)deny();
    if(action==='closeInvite'&&!validId(input.inviteId))fail('초대 링크를 확인하세요.','invalid-argument');
    const fresh={inviteId:random(),expiresAt:now+week};
    const {reply}=await change(ref,old=>{
      const room=old||{owner:doc.owner};
      if(room.owner!==who.uid)deny();
      prunePending(room,now);
      if(action==='closeInvite'){
        if(room.invite?.inviteId!==input.inviteId)fail('초대 링크가 이미 변경됐습니다.','aborted');
        delete room.invite;
        return {value:room,reply:{ok:true}};
      }
      if(!(room.invite?.expiresAt>now))room.invite=fresh;
      return {value:room,reply:room.invite};
    });
    return reply;
  }
  if(['grant','revoke','approve','reject'].includes(action)){
    if(doc.owner!==who.uid)deny();
    const address=email(input.email),name=typeof input.name==='string'?input.name.trim():'';
    const key=hash(address),fresh=random();
    if(action==='grant'&&(typeof input.email!=='string'||!isMail(address)||address===who.email||!validName(input.name)))
      fail('임원 이름과 본인 외의 Google 이메일을 확인하세요.','invalid-argument');
    if((action==='approve'||action==='reject')&&!validId(input.requestId))fail('신청 번호를 확인하세요.','invalid-argument');
    const {reply}=await change(ref,old=>{
      const room=old||{owner:doc.owner};
      if(room.owner!==who.uid)deny();
      room.officers=room.officers||{};
      prunePending(room,now);
      if(action==='approve'||action==='reject'){
        const target=Object.keys(room.pending||{}).find(k=>room.pending[k].requestId===input.requestId);
        if(!target){
          // Retry a successful approval if its directory write failed. Revoked
          // roles are gone, and a new role never reuses a prior request ID.
          const prior=Object.keys(room.officers).find(k=>room.officers[k].requestId===input.requestId);
          if(action==='approve'&&prior)return {value:room,reply:{key:prior,id:room.officers[prior].id}};
          fail('이미 처리됐거나 만료된 신청입니다. 목록을 새로고침하세요.','aborted');
        }
        const item=room.pending[target];
        delete room.pending[target];
        if(action==='reject')return {value:room,reply:null};
        if(Object.keys(room.officers).length>=30)fail('승인 임원 한도는 30명입니다.');
        const {name,email,uid,requestId}=item;
        room.officers[target]={name,email,uid,requestId,id:fresh};
        return {value:room,reply:{key:target,id:fresh}};
      }
      if(action==='grant'){
        const existing=room.officers[key];
        if(!existing&&Object.keys(room.officers).length>=30)fail('승인 임원 한도는 30명입니다.');
        const pending=room.pending?.[key];
        if(pending)delete room.pending[key];
        room.officers[key]={...(existing||{id:fresh}),...(pending?{uid:pending.uid}:{}),email:address,name};
        return {value:room,reply:{key,id:room.officers[key].id}};
      }
      const target=Object.keys(room.officers).find(k=>room.officers[k].id===input.officerId);
      if(!target)fail('이미 회수됐거나 승인이 변경됐습니다. 목록을 다시 확인하세요.','aborted');
      delete room.officers[target];
      return {value:room,reply:{key:target,id:input.officerId}};
    });
    if(action==='reject')return {ok:true};
    const pointer=index(reply.key).child(id);
    if(action==='grant'||action==='approve')await pointer.set(reply.id);
    else await pointer.transaction(v=>v==null||v===reply.id?null:undefined);
    return {ok:true};
  }
  if(action!=='create')fail('요청을 확인하세요.','invalid-argument');
  const courts=input.courts;
  if(!Number.isInteger(courts)||courts<1||courts>12)fail('코트 수를 확인하세요.','invalid-argument');
  if(delegated)who=dayPasses(id,doc,secret,day(now)).operator(input.dayPass);
  const prior=await read(ref);
  if(prior&&!role(prior,who))deny();
  if(prior?.pendingHistory)await publish(id,prior);
  const newId='C'+random();
  const {data,reply}=await change(ref,old=>{
    const room=old||{owner:doc.owner};
    if(room.owner!==doc.owner)deny();
    bind(room,who);
    const previous=room.game;
    if(current(previous,now)){
      if(delegated&&previous.date!==who.date)fail('전날 운동이 아직 진행 중입니다. 종료 후 다시 열어 주세요.');
      return {value:room,reply:{created:false}};
    }
    if(room.pendingHistory)fail('지난 경기 기록을 저장하고 있습니다. 목록을 새로고침하세요.','aborted');
    if(previous){
      const session=previous.root.session;
      room.pendingHistory={gameId:previous.id,date:previous.date,revision:previous.revision,
        completedLog:list(session.completedLog),lastBoard:board(session)};
    }
    const expiresAt=now+24*3600000;
    const root=daily.create(doc.club,newId,now,expiresAt,courts);
    delete room.gameStaff;
    room.game={id:newId,name:doc.club.name,date:day(now),createdAt:now,expiresAt,revision:doc.revision,root};
    return {value:room,reply:{created:true}};
  });
  const game=data.game;
  await publish(id,data);
  return {gameId:game.id,created:reply.created,gameDate:game.date};
}
module.exports={handle,board};
