'use strict';

const crypto=require('node:crypto');
const validId=s=>typeof s==='string'&&/^[a-f0-9]{32}$/.test(s);
const validKey=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
function same(a,b){
  return validKey(a)&&validKey(b)&&crypto.timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
}
function fail(message,code='failed-precondition'){throw Object.assign(new Error(message),{code});}
function deny(){fail('위임 링크의 날짜와 처음 수락한 기기를 확인하세요.','permission-denied');}
function validDate(date){
  if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))return false;
  const time=Date.parse(date+'T00:00:00Z');
  return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===date;
}

// These records belong to the same private room as the game. Never put a
// bearer link or device credential in a session, request, or club directory.
function dayPasses(id,doc,secret,today){
  if(!doc?.owner||!doc.club)deny();
  const mac=(kind,...fields)=>crypto.createHmac('sha256',secret)
    .update(JSON.stringify(['day-pass-v1',kind,id,doc.owner,...fields])).digest('hex');
  const token=(passId,p)=>mac('link',passId,p.issueId,p.date,p.key);
  const deviceKey=(passId,device)=>mac('browser',passId,device);
  const checkOwner=room=>{if(room?.owner!==doc.owner)deny();};

  // Older rosters may have no memberId. Like the session engine, fall back
  // to the unique name. A rename, withdrawal or ID change invalidates access.
  const names=new Set(),ids=new Set(),duplicates=new Set();
  const rows=[];
  for(const member of Array.isArray(doc.club.members)?doc.club.members:[]){
    if(!member||member.membershipStatus&&member.membershipStatus!=='active')continue;
    const name=typeof member.name==='string'?member.name.trim().normalize():'';
    if(!name)continue;
    const stable=String(member.memberId||member.id||'');
    if(names.has(name))duplicates.add('name:'+name);
    if(stable&&ids.has(stable))duplicates.add('id:'+stable);
    names.add(name);ids.add(stable);
    rows.push({name,stable,official:member.isClubOfficial===true});
  }
  const members=rows.filter(m=>!duplicates.has('name:'+m.name)&&!duplicates.has('id:'+m.stable))
    .map(({name,stable,official})=>({key:mac('roster',stable,name),name,official}));
  const find=p=>members.find(m=>m.key===p.key&&m.name===p.name);

  function list(room){
    if(room)checkOwner(room);
    const passes=[];
    for(const [passId,p] of Object.entries(room?.dayPasses||{})){
      if(p.revoked||p.date<today)continue;
      const claimed=!!p.deviceHash;
      // Keep a stale assignment visible to the owner so it can be revoked.
      passes.push({passId,date:p.date,name:p.name,claimed,...(!claimed&&find(p)?{token:token(passId,p)}:{})});
    }
    return {today,passes:passes.sort((a,b)=>a.date.localeCompare(b.date)),
      members:members.sort((a,b)=>Number(b.official)-Number(a.official)||a.name.localeCompare(b.name,'ko'))};
  }

  function issue(room,{date,memberKey,issueId},fresh){
    checkOwner(room);
    if(!validDate(date)||date<today||!validId(issueId)||!validKey(memberKey))
      fail('맡길 이름과 운동 날짜를 확인하세요.','invalid-argument');
    const member=members.find(m=>m.key===memberKey);
    if(!member)fail('활동 회원 중 이름과 회원 번호가 중복되지 않는 분을 다시 선택하세요.');
    const passes=room.dayPasses=room.dayPasses||{};
    const describe=(passId,p)=>({passId,date,name:p.name,token:token(passId,p)});
    for(const [passId,p] of Object.entries(passes)){
      if(p.date<today){delete passes[passId];continue;}
      if(p.issueId===issueId){
        if(p.revoked||p.key!==memberKey||p.date!==date)fail('이미 처리된 위임입니다. 목록을 다시 확인하세요.','aborted');
        return describe(passId,p);
      }
      if(!p.revoked&&date===p.date)fail('이 날짜에 이미 위임한 임원이 있습니다. 먼저 위임을 회수하세요.','already-exists');
    }
    passes[fresh]={issueId,date,key:member.key,name:member.name};
    return describe(fresh,passes[fresh]);
  }

  function revoke(room,{passId}){
    checkOwner(room);
    const p=validId(passId)&&room.dayPasses?.[passId];
    if(!p)fail('이미 회수됐거나 만료된 위임입니다.','aborted');
    // Prevent a delayed retry from reissuing the link after a revocation.
    room.dayPasses[passId]={issueId:p.issueId,date:p.date,revoked:true};
    return {ok:true};
  }

  function lookup(room,passId,device){
    checkOwner(room);
    const p=validId(passId)&&room.dayPasses?.[passId];
    if(!p||p.revoked||p.date<today||!validKey(device)||!find(p))deny();
    if(p.deviceHash&&!same(p.deviceHash,deviceKey(passId,device)))deny();
    return p;
  }

  function recipient(room,input){
    const {passId,device}=input;
    const p=lookup(room,passId,device);
    if(!same(input.token,token(passId,p)))deny();
    // Previewing a link (including from a chat app) never binds the device.
    if(input.action==='dayAccept'){
      if(p.date!==today)deny();
      p.deviceHash=deviceKey(passId,device);
    }
    const state=p.deviceHash?'accepted':p.date===today?'ready':'early';
    const result={state,date:p.date,name:p.name,clubName:doc.club.name};
    if(state==='accepted'&&room.game?.date===today)result.gameId=room.game.id;
    return result;
  }

  function operator(credentials){
    const {passId,device}=credentials||{};
    if(!validId(passId)||!validKey(device))deny();
    return {
      uid:'day:'+passId,
      dayRole(room){
        const p=lookup(room,passId,device);
        if(!p.deviceHash||p.date!==today)deny();
        return {id:passId,name:p.name};
      },
      date:today,
      expiresAt:Date.parse(today+'T00:00:00+09:00')+86400000
    };
  }
  return {list,issue,revoke,recipient,operator};
}

module.exports={dayPasses};
