'use strict';

const crypto=require('node:crypto');
const valid=s=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s);
const same=(a,b)=>valid(a)&&valid(b)&&crypto.timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
function fail(message,code){throw Object.assign(new Error(message),{code});}
function deny(){fail('임원 링크가 만료됐거나 지정이 변경됐습니다. 새 임원 링크로 다시 열어 주세요.','permission-denied');}

// A staff link grants operations on one existing game only. Keep the random
// generation and issuer outside its session, so neither links nor proofs
// can escape via match history, public screens, chat or game commands.
function gameStaff({clubId,gameId,owner,today,members,secret}){
  const active=new Map(members.map(m=>[m.key,m]));
  const mac=(kind,nonce,key='')=>crypto.createHmac('sha256',secret)
    .update(JSON.stringify(['game-staff-v1',kind,clubId,owner,gameId,today,nonce,key])).digest('hex');
  function check(room){
    if(room?.owner!==owner||room.game?.id!==gameId||room.game.date!==today)deny();
  }
  // Recheck the issuer, including a revoked or withdrawn day host, on every
  // request. A new link issued by another host has an independent lifetime.
  function issued(room){
    check(room);
    const entry=room.gameStaff;
    if(!entry||entry.gameId!==gameId||!entry.nonce||!Array.isArray(entry.keys))return null;
    if(entry.passId){
      const p=room.dayPasses?.[entry.passId];
      if(!p||p.revoked||p.date!==today||!valid(p.deviceHash)||active.get(p.key)?.name!==p.name)return null;
    }else if(entry.officerKey){
      if(room.officers?.[entry.officerKey]?.id!==entry.officerId)return null;
    }else if(entry.owner!==true)return null;
    return entry;
  }
  function list(room){
    const entry=issued(room);
    const selected=entry?entry.keys.filter(k=>active.has(k)):
      room.gameStaff?.gameId===gameId?[]:members.filter(m=>m.official).map(m=>m.key);
    return {members,selected,token:entry&&selected.length?mac('link',entry.nonce):''};
  }
  function save(room,who,input,nonce){
    const {keys,version}=input;
    const previous=list(room).token;
    if(previous?!same(previous,version):version!=='')
      fail('임원 지정이 변경됐습니다. 최신 목록에서 다시 선택하세요.','aborted');
    if(!Array.isArray(keys)||keys.length>members.length||new Set(keys).size!==keys.length||
       keys.some(key=>!active.has(key)))fail('명부에서 운영할 임원을 다시 선택하세요.','invalid-argument');
    const issuer=who.dayRole?{passId:who.dayRole(room).id}:room.owner===who.uid?{owner:true}:
      {officerKey:who.key,officerId:room.officers[who.key].id};
    // Keep an explicit empty setting even though Firebase removes empty arrays.
    room.gameStaff=keys.length?{gameId,nonce,keys,...issuer}:{gameId};
    return list(room);
  }
  function enter(room,{action,token,key}){
    const entry=issued(room);
    if(!entry||!same(token,mac('link',entry.nonce)))deny();
    if(action==='staffNames'){
      const names=entry.keys.filter(k=>active.has(k)).map(k=>({key:k,name:active.get(k).name}));
      if(!names.length)deny();
      return {names,clubName:room.game.name,gameDate:room.game.date};
    }
    if(!active.has(key)||!entry.keys.includes(key))deny();
    return {staffPass:{key,proof:mac('operate',entry.nonce,key)}};
  }
  function operator(credentials){
    const {key,proof}=credentials||{};
    const member=active.get(key);
    if(!member||!valid(proof))deny();
    return {
      uid:'staff:'+key,date:today,
      expiresAt:Date.parse(today+'T00:00:00+09:00')+86400000,
      dayRole(room){
        const entry=issued(room);
        if(!entry||!entry.keys.includes(key)||!same(proof,mac('operate',entry.nonce,key)))deny();
        // The existing control layer derives both the actor ID and scope
        // from uid and id. Rotate both on reissue, even for the same name.
        return {id:entry.nonce,name:member.name};
      }
    };
  }
  return {list,save,enter,operator};
}
module.exports={gameStaff};
