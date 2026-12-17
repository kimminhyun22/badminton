/* A club's publishing browser keeps its non-exportable signing key in IndexedDB.
   The public live session gets a verification key and a per-publication proof only. */
(function(root){
'use strict';
const store='keys', pending=new Set();
function clubFor(players,clubs,memberId,arrivalClub){
  // Never use the selected tab, a club name or a majority of players as identity.
  // An older RSVP can lack clubId. Require an exact, unique membership ID then.
  const members=new Map(),ids=new Set();
  for(const club of clubs){
    if(!club?.id||typeof club.id!=='string'||!club.name)continue;
    if(ids.has(club.id))return;
    ids.add(club.id);
    for(const m of club.members||[]){
      if(!m?.name||m.membershipStatus==='withdrawn')continue;
      for(const id of new Set([m.memberId,memberId({name:m.name,club:club.name})])){
        if(!id)continue;
        const k=JSON.stringify([m.name,id]);
        if(!members.has(k))members.set(k,[]);
        members.get(k).push(club);
      }
    }
  }
  let found;
  for(const p of players){
    if(!p||p.isGuest||p.registrationCancelled||p.addedByOfficial)continue;
    if(!p.clubId&&!p.club&&!p.memberId)continue;
    const possible=members.get(JSON.stringify([p.name,p.memberId]))||[];
    if(!possible.length&&!p.clubId&&!p.club)continue; // Direct entry without a roster.
    const linked=p.clubId?possible.filter(c=>c.id===p.clubId):possible;
    if(linked.length!==1||found&&linked[0]!==found)return;
    found=linked[0];
    if(p.club&&p.club!==found.name||arrivalClub!==undefined&&arrivalClub!==found.name)return;
  }
  return found?.id;
}
function open(){
  return new Promise((resolve,reject)=>{
    const req=root.indexedDB.open('minton-voice-publisher-v1',1);
    req.onupgradeneeded=()=>req.result.createObjectStore(store);
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
}
function readOrInsert(db,id,fresh){
  // Recheck in a single read/write transaction in case two tabs created keys.
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(store,fresh?'readwrite':'readonly'),keys=tx.objectStore(store);
    const read=keys.get(id);
    let selected;
    read.onsuccess=()=>{
      selected=read.result;
      if(!selected&&fresh){keys.add(fresh,id);selected=fresh;}
    };
    tx.onabort=()=>reject(tx.error);
    tx.oncomplete=()=>resolve(selected);
  });
}
async function keysFor(id,subtle){
  const db=await open();
  try{
    const existing=await readOrInsert(db,id);
    if(existing)return existing;
    const fresh=await subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']);
    return await readOrInsert(db,id,fresh);
  }finally{db.close();}
}
const b64=value=>root.btoa(String.fromCharCode(...new Uint8Array(value)));
async function publish({mode,gameId,start,players,clubs,memberId,arrivalClub,ref,current}){
  let job;
  try{
    if(!Number.isSafeInteger(start)||start<=0||typeof gameId!=='string'||
       !(mode==='team'?/^[A-Z0-9]{6}$/.test(gameId):mode==='daily'&&/^D[A-Z2-9]{7}$/.test(gameId))||
       !root.indexedDB||!root.crypto?.subtle||new URLSearchParams(root.location.search).has('sample'))return false;
    const text=JSON.stringify(['voice-v1',mode,gameId,start]);
    if(pending.has(text))return false;
    job=text;pending.add(job);
    const id=clubFor(players,clubs,memberId,arrivalClub);
    if(!id)return false;
    const subtle=root.crypto.subtle,{privateKey,publicKey}=await keysFor(id,subtle);
    if(privateKey.extractable!==false)return false;
    const key=b64(await subtle.exportKey('spki',publicKey));
    const signature=b64(await subtle.sign({name:'ECDSA',hash:'SHA-256'},privateKey,new TextEncoder().encode(text)));
    const session=ref(),keep=()=>{};
    // Avoid a cold-cache null transaction and never recreate an expired room.
    session.on('value',keep);
    try{
      const snapshot=await session.once('value');
      if(!snapshot.exists()||snapshot.val()?.voiceSeal)return false;
      const result=await session.transaction(s=>{
        if(!s||s.voiceSeal||s.endedAt||s.finishedAt||!current(s))return;
        if(mode==='team'?s.matchStartedAt!==start||s.matchMode!=='team':
            s.createdAt!==start||s.serverSessionId!==gameId||s.arrivalClub!==arrivalClub)return;
        return {...s,voiceSeal:{key,signature}};
      },undefined,false);
      return !!result?.committed;
    }finally{session.off('value',keep);}
  }catch{return false;} // Storage, cryptography and learning are optional. The game is already live.
  finally{if(job)pending.delete(job);}
}
root.VoicePublisher=Object.freeze({publish});
})(globalThis);
