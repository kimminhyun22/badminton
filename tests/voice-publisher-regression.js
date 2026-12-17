'use strict';
const assert=require('node:assert/strict');
const {webcrypto,verify}=require('node:crypto');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const read=name=>readFileSync(require.resolve('../js/'+name+'.js'),'utf8');
const script=read('voice-publisher');
const club={id:'club_1',name:'가명클럽',members:[{name:'연습가',memberId:'one'},{name:'연습나',memberId:'two'}]};
const other={id:'club_2',name:'가명클럽',members:[{name:'연습가',memberId:'three'}]};
const clubs=[club,other],players=club.members.map(m=>({...m,clubId:club.id,club:club.name}));
const memberId=m=>'m_'+m.club+'_'+m.name;
const gameId='ABCD23',start=123456789,mode='team';
const stored=new Map();
// Model an IndexedDB serialized read / readwrite transaction. Clone the real
// CryptoKey handles to test that the private key stays non-exportable.
const indexedDB={open(){
  const open={result:{close(){},transaction(){
    const tx={objectStore:()=>({
      get(id){
        const req={};
        queueMicrotask(()=>{req.result=structuredClone(stored.get(id));req.onsuccess();tx.oncomplete();});
        return req;
      },
      add(pair,id){assert(!stored.has(id));stored.set(id,structuredClone(pair));}
    })};
    return tx;
  }}};
  queueMicrotask(()=>open.onsuccess());return open;
}};
function load(extra={}){
  const env={crypto:webcrypto,indexedDB,btoa,TextEncoder,URLSearchParams,location:{search:''},...extra};
  runInNewContext(script,env);
  return env.VoicePublisher.publish;
}
function session(initial){
  let data=initial;
  const snap=()=>({exists:()=>!!data,val:()=>structuredClone(data)});
  const ref={on(){},off(){},once:snap,key:gameId,
    async update(patch){data={...data,...patch};},
    async transaction(fn){
      const next=fn(snap().val());
      if(next!==undefined)data=structuredClone(next);
      return {committed:next!==undefined,snapshot:snap()};
    }};
  return {ref:()=>ref,value:()=>data};
}
function valid({key,signature},parts){
  return verify('sha256',Buffer.from(JSON.stringify(['voice-v1',...parts])),
    {key:Buffer.from(key,'base64'),type:'spki',format:'der',dsaEncoding:'ieee-p1363'},Buffer.from(signature,'base64'));
}
async function run(){
  const initial={matchStartedAt:start,matchMode:mode,score:7};
  const opt={players,clubs,memberId,start,gameId,mode,current:()=>true};
  const publish=load();
  const seal=async(overrides={},state=initial,issue=publish)=>{
    const room=session(state);
    const ok=await issue({...opt,ref:room.ref,...overrides});
    if(!ok)assert.deepEqual(room.value(),state);
    return ok?room.value().voiceSeal:null;
  };
  const one=await seal();
  assert.deepEqual(Object.keys(one).sort(),['key','signature']);
  assert.equal(Buffer.from(one.signature,'base64').length,64);
  assert(valid(one,[mode,gameId,start]));
  for(const args of [['daily',gameId,start],[mode,'EFGH23',start],[mode,gameId,start+1]])assert(!valid(one,args));
  await assert.rejects(webcrypto.subtle.exportKey('jwk',stored.get(club.id).privateKey));
  const second=await seal({gameId:'EFGH23'},initial,load());
  assert.equal(second.key,one.key);
  assert(valid(second,[mode,'EFGH23',start]));
  const rival={...other.members[0],clubId:other.id};
  assert.notEqual((await seal({players:[rival]})).key,one.key);
  assert.equal((await seal({players:[...players,{...rival,isGuest:true}]})).key,one.key);
  assert.equal((await seal({players:[{...players[0],clubId:''}]})).key,one.key);
  for(const change of [
    {players:[...players,rival]},{players:[{name:'연습가',club:club.name}]},{players:[{...players[0],memberId:'three'}]},
    {players:[{name:'연습가',memberId:memberId(players[0]),club:club.name}]},
    {players:[{...players[0],isGuest:true}]},{players:[]},{clubs:[club,club]},
    {current:()=>false},{gameId:'../foo'},{start:start+1}
  ])assert.equal(await seal(change),null);
  for(const state of [null,{...initial,voiceSeal:one},{...initial,finishedAt:123}])assert.equal(await seal({},state),null);
  for(const unavailable of [{indexedDB:null},{indexedDB:{open(){throw Error('storage disabled');}}},{crypto:null},{location:{search:'?sample=1'}}])
    assert.equal(await seal({},initial,load(unavailable)),null);

  // Execute the actual admin publish functions. Background signing is observed
  // separately so a slow or unavailable key store cannot block the game.
  let work;
  const shared={VoicePublisher:{publish:args=>(work=publish(args))},rosters:{clubs},_rsvpMemberId:memberId};
  const teamRoom=session(null);
  const team=read('team'),t={...shared,currentMatches:[{}],currentParticipants:players,currentSettings:{teamMode:true},
    _liveId:gameId,_rsvpId:null,_liveMatchStartedAt:null,_teamFinishedAt:null,_liveOn:false,temporaryOperators:[],
    _duplicateNames:()=>[],_fbInit:()=>true,_teamValidateLiveDataForCurrent:()=>true,
    _currentBracketRsvpId:()=>null,_teamNormalizeTemporaryOperators:()=>[],
    _buildLiveState:()=>({matchStartedAt:t._liveMatchStartedAt,matchMode:mode,matches:[{num:1}]}),
    _fbDb:{ref:teamRoom.ref},alert:m=>assert.fail(m)};
  for(const fn of ['_rsvpEnsureCurrentEventLink','_teamAdoptServerMatchesAndRender','_teamResolveTemporaryOperators',
    '_bindLiveAdminListener','_renderLiveOpsSummary','_teamSaveLiveId','_updateLiveUI','saveState','rsvpPushEventState'])t[fn]=()=>{};
  runInNewContext(team.slice(team.indexOf('async function startLiveBroadcast(){'),team.indexOf('function _teamStoredLiveMatchesCurrentBracket')),t);
  await t.startLiveBroadcast();assert(await work);
  assert(valid(teamRoom.value().voiceSeal,['team',gameId,t._liveMatchStartedAt]));

  const dailyRoom=session(null),id='DABC2345',path='live/checkin_'+id;
  const daily=read('daily'),d={...shared,_dailyClientStateRevision:1,_dailyIdentitySnapshot:()=>({id}),
    _dailyIdentityCurrent:()=>true,_dailyNow:()=>start,_dailyMarkCheckinPublishConnected(){},
    _dailyCheckinPayload:()=>({serverSessionId:id,players,arrivalClub:club.name,createdAt:start,officialInvite:{tokenHash:'fixture'}}),
    _fbDb:{ref:p=>{assert.equal(p,path+'/session');return dailyRoom.ref();}}};
  runInNewContext(daily.slice(daily.indexOf('function _dailyWriteCheckinPayload(path)'),daily.indexOf('async function _dailyPushCheckinSessionOnce')),d);
  work=null;
  assert((await d._dailyWriteCheckinPayload(path)).committed);assert(await work);
  const active=dailyRoom.value().voiceSeal;
  assert(valid(active,['daily',id,start]));
  work=null;await d._dailyWriteCheckinPayload(path);
  assert.equal(work,null);assert.deepEqual(dailyRoom.value().voiceSeal,active);
  dailyRoom.value().arrivalClub='새명부';
  d.VoicePublisher=null;
  await d._dailyWriteCheckinPayload(path);assert(!dailyRoom.value().voiceSeal);
  const updates=[];
  const partial={_dailyCheckinId:id,_dailyCheckinOwnershipVerified:true,_dailyServerSyncBusy:false,
    _dailyCheckinPath:()=>path,_dailyArrivalCandidatesSyncedHash:'',_dailyOfficialArrivalRoster:()=>({name:club.name}),
    _dailyOfficialArrivalCandidates:()=>[],_fbDb:{ref:p=>({update:value=>updates.push([p,structuredClone(value)]),set(){}})}};
  runInNewContext(daily.slice(daily.indexOf('function _dailyArrivalCandidatesHash('),daily.indexOf('function _dailyCheckinPayload()')),partial);
  assert(await partial._dailySyncArrivalCandidates(club.name));assert.equal(updates.length,0);
  partial._dailyOfficialArrivalRoster=()=>({name:'새명부'});
  assert(await partial._dailySyncArrivalCandidates());
  assert.deepEqual(updates,[[path+'/session',{arrivalClub:'새명부',voiceSeal:null}]]);
  console.log('PASS voice publisher: non-exportable local key, signed team/daily publication, roster isolation, republish and failure paths');
}
run().catch(err=>{console.error(err);process.exitCode=1;});
