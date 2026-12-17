'use strict';

// Planning confers no write authority. Re-read the live session before and after
// the external call. Only the existing desks may submit an approved command.
const {createHash}=require('node:crypto');
const {canonicalJson,verifyOfficialGrant}=require('./daily-official-engine');
const {isOfficial,attendanceKey,isSettled}=require('./team-official-engine');
const club=require('./daily-club-game');

const rows=value=>Array.isArray(value)?value.filter(Boolean):[];
const normalized=value=>String(value||'').normalize('NFC').replace(/\s+/g,'').toLowerCase();
const hash=value=>createHash('sha256').update(canonicalJson(value)).digest('hex');
function deny(){
  throw Object.assign(Error('게임 또는 임원 권한이 바뀌었습니다. 오늘 경기에서 본인 이름을 다시 확인하세요.'),{code:'permission-denied'});
}
// Use roster positions internally. No UID, name, pass or free text is copied
// into the board. Only positions explicitly named in this request get P labels.
function board(mode,players,names,state){
  const positions=new Map(),status=[];
  const team=mode==='team';
  players.forEach((p,i)=>{
    const key=team?normalized(names[i]):p.id!=null?String(p.id):'';
    if(key)positions.set(key,positions.has(key)?-1:i);
    if(team){
      const k=attendanceKey(names[i]);
      const out=state.late&&typeof state.late==='object'?!!state.late[k]:
        (state.seeded||state.attendanceMode==='rsvp')&&!state.attendance?.[k];
      status.push(out?'away':'');
    }else status.push(['playing','wait','rest','planned','invited'].includes(p.status)?p.status:'');
  });
  const index=values=>values.map(v=>positions.get(team?normalized(v):String(v))).filter(i=>i>=0);
  const num=x=>Number.isSafeInteger(x)&&x>0&&x<=512?x:0;
  if(team){
    const matches=rows(state.matches);
    const open=matches.filter(m=>!isSettled(m)).map(m=>num(m.round)).filter(Boolean);
    const round=num(state.round)||(open.length?Math.min(...open):0);
    const slots=matches.map(m=>({
      match:num(m.num),round:num(m.round),court:num(m.court),
      state:m.voided?'void':m.win?'finished':m.startAt&&(!state.round||m.round===round)?'playing':'scheduled',
      players:index([...rows(m.t1),...rows(m.t2)])
    }));
    return {round,goal:num(state.goal),slots,status};
  }
  const ids=m=>index([...rows(m.t1Ids),...rows(m.t2Ids)]);
  const slots=state.active.map(m=>({court:num(m.court),state:'playing',players:ids(m)}));
  // Match eventNextList() in checkin.html. Hidden auto draws do not take
  // a visible queue position, but manual draws and rest passes do.
  const limit=Math.max(0,parseInt(state.courts,10)||parseInt(state.nextTarget,10)||state.next.length);
  let auto=0,rank=0;
  for(const m of state.next){
    if(!m.manualComposed&&!m.restPass&&auto++>=limit&&!(m.redrawKeptAtTarget>0&&limit>=m.redrawKeptAtTarget))continue;
    slots.push({queue:++rank,state:m.restPass?'held':m.reservationId?'reserved':'queued',players:ids(m)});
  }
  return {slots,status};
}
function result(data,key,actor,players,state){
  if(!actor||data.actorId!==undefined&&data.actorId!==actor)deny();
  const name=p=>typeof p==='string'?p:p.n||p.name;
  const roster=players.filter(p=>typeof name(p)==='string'&&name(p).trim());
  const names=roster.map(name);
  // Do not de-duplicate names. Ambiguous instructions must be refused.
  if(!names.length)deny();
  return {key,actor,revision:hash({key,state}),names,board:board(data.mode,roster,names,state)};
}
async function signedSession(db,data,secret,now,team){
  const {gameId,grantToken}=data;
  if(Object.hasOwn(data,'dayPass')||Object.hasOwn(data,'staffPass')||
     typeof grantToken!=='string'||grantToken.length>4096)deny();
  const verified=verifyOfficialGrant(grantToken,secret,gameId,now);
  if(!verified.ok)deny();
  const g=verified.payload;
  if(!/^[A-Za-z0-9_-]{16,80}$/.test(g.cid)||!g.cn||!Number.isSafeInteger(g.iat)||g.iat>now)deny();
  const ref=db.ref('live/'+(team?'':'checkin_')+gameId);
  const room=(await ref.once('value')).val();
  const c=room?.officialClaims?.[g.cid];
  if(!c||c.clientId!==g.cid||c.claimNonce!==g.cn||!(c.expiresAt>now))deny();
  return {room,c,g};
}
function teamContext(data,{room:d,c,g},now){
  const start=Number(d.matchStartedAt||d.createdAt);
  if(!Number.isSafeInteger(start)||start<=0||g.iat<start||
     data.start!==undefined&&data.start!==start||
     !(Number(d.expiresAt??start+48*3600000)>now)||d.finishedAt||d.endedAt||
     !rows(d.matches).length||!(d.matchMode==='team'||!d.matchMode&&d.isTeam===true))deny();
  const members=d.members||{};
  const people=rows(members.all).length?rows(members.all):rows(members.blue).concat(rows(members.red));
  if(!g.nm||c.officialName!==g.nm||!isOfficial(d,g.nm))deny();
  const found=people.filter(p=>normalized(p.n||p.name)===normalized(g.nm));
  if(found.length!==1)deny();
  const p=found[0],id=String(p.id||p.memberId||'');
  if(c.officialMemberId&&c.officialMemberId!==id)deny();
  // The viewer resolves temporary operators from the assignment list by ID.
  // A stale per-player flag must not revive a revoked temporary assignment.
  if(!p.isLeader&&!p.isSub&&!p.isClubOfficial&&
      !(id&&rows(d.officials?.temporaryOperators).some(r=>String(r.memberId||r.id||'')===id&&normalized(r.name)===normalized(g.nm))))deny();
  return result(data,'team:'+data.gameId+':'+start,id||hash(g.nm),people,{
    members,officials:d.officials,matches:d.matches,round:d.currentRound,late:d.late,attendance:d.attendance,
    seeded:!!d.attendanceSeeded,attendanceMode:d.attendanceMode,substitutions:d.substitutions,history:d.deskHistory,bracket:d.bracketKey,expansion:d.expansion,
    inputs:d.resultInputs,conflicts:d.resultConflicts,courts:d.courts,goal:d.gamesPerPlayer,point:d.pointSystem
  });
}
function dailyContext(data,s,actor,now){
  const event=s?.event;
  if(!event||s.serverSessionId!==data.gameId||!(s.expiresAt>now)||s.finishedAt||s.endedAt||
     s.capabilities?.officialOpsV1!==true||s.capabilities.officialOpsServerV2!==true||!(s.commandProtocol>=2))deny();
  const active=rows(event.active),next=rows(event.next);
  if(event.paused||!(event.operationStarted??(active.length||next.length||event.completed))||
     event.finishMode&&!active.length&&!next.length)deny();

  // Same arrival scope as officialPrimaryClub + officialArrivalPlayers.
  // Already-planned players are present in s.players, even with no roster snapshot.
  const players=rows(s.players), candidates=rows(s.arrivalCandidates);
  const primary=String(s.arrivalClub||'').trim()||candidates.find(c=>c.kind==='roster'&&c.club)?.club;
  const present=new Set(players.map(p=>String(p.id)));
  const planned=new Set(players.filter(p=>['planned','invited'].includes(p.status)).map(p=>String(p.name).trim()));
  const roster=!event.finishMode&&s.capabilities.officialArrivalV1===true
    ?candidates.filter(c=>c.kind==='roster'&&c.candidateKey&&c.name&&(!primary||c.club===primary)&&
        (!c.playerId||!present.has(String(c.playerId)))&&!planned.has(String(c.name).trim()))
    :[];
  // Publishing a countdown or an operator heartbeat does not change a lineup.
  const fixtures=list=>list.map(({remain,timerState,...m})=>m);
  const key=['daily',data.gameId,s.createdAt||0,s.rolloverAt||0].join(':');
  return result(data,key,actor,[...players,...roster],{
    revision:s.serverRevision,last:s.serverLastRequestId,started:s.matchStartedAt,players,roster,primary,
    nextTarget:event.nextTarget,reservations:s.reservations,active:fixtures(active),next:fixtures(next),completed:event.completed,
    operation:event.operationStartedAt,pause:event.pauseRevision,finish:event.finishMode,courts:event.courts,
    operating:event.operatingCourtIds,point:event.pointSystem,capabilities:s.capabilities
  });
}
async function authorize(db,auth,data,secret,now=Date.now()){
  if(!secret||!Number.isSafeInteger(now)||typeof data?.gameId!=='string')deny();
  const {mode,gameId}=data;
  if(mode==='team'&&/^[A-Z0-9]{6}$/.test(gameId)){
    return teamContext(data,await signedSession(db,data,secret,now,true),now);
  }
  if(mode!=='daily')deny();
  if(/^D[A-Z2-9]{7}$/.test(gameId)){
    const {room,c,g}=await signedSession(db,data,secret,now,false);
    const s=room.session;
    if(!g.pid||g.pid!==c.officialPlayerId||c.claimMode!=='roster'||!s||s.createdAt>g.iat||
       c.inviteHash&&c.inviteHash!==s.officialInvite?.tokenHash)deny();
    const found=rows(s.players).filter(p=>String(p.id)===g.pid);
    const p=found[0];
    if(found.length!==1||!p.name||p.registrationCancelled||(!p.isClubOfficial&&!p.isTemporaryOfficial)||
       !['wait','playing','rest'].includes(p.status)||c.officialPlayerName&&c.officialPlayerName!==p.name)deny();
    return dailyContext(data,s,g.pid,now);
  }
  if(!/^C[0-9a-f]{32}$/.test(gameId)||data.grantToken||typeof data.scope!=='string'||!/^[0-9a-f]{32}$/.test(data.scope))deny();
  // Whitelist fields. A caller-supplied action or command must never reach the club engine.
  const request={action:'view',gameId};
  for(const field of ['dayPass','staffPass'])if(Object.hasOwn(data,field))request[field]=data[field];
  let view;
  try{view=await club.handle(db,auth,request,secret,now);}
  catch{deny();}
  if(!view.operator||view.scope!==data.scope||!view.actor?.id)deny();
  return dailyContext(data,view.session,view.actor.id,now);
}
module.exports={authorize};
