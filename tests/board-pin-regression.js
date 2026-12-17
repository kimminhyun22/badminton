'use strict';
const assert=require('node:assert/strict'),fs=require('fs'),vm=require('node:vm');
const {boardTracker}=require('../js/roster-cloud');
const script=fs.readFileSync(require.resolve('../js/roster-cloud'),'utf8');
const team={_liveAdminId:'ABC234',_liveId:'ABC234',_teamStoredLiveId:()=>team._liveId,_liveOn:true,
  currentParticipants:[{name:'가',club:'연습'},{name:'나'},{name:'다',club:'다른모임'}],_directPlayers:[{name:'나',club:'연습'}]};
const context={...team,module:{exports:{}}};
vm.runInNewContext(script,context);
const {liveBoard}=context.module.exports;
const item=liveBoard();
assert.equal(item.clubName,'연습');
context._liveOn=false;
assert.equal(liveBoard(),undefined);
Object.assign(context,{_dailyCheckinId:'D2345678',_dailyCheckinListening:true,_dailyCheckinOwnershipVerified:true,
  _dailyCheckinNeedsPublish:true,_dailyOfficialArrivalRoster:()=>({name:'두번째'})});
assert.equal(liveBoard(),undefined);
context._dailyCheckinNeedsPublish=false;
const other=liveBoard();
assert.equal(other.clubName,'두번째');
context._dailyCheckinOwnershipVerified=false;
assert.equal(liveBoard(),undefined);
(async()=>{
  const calls=[];
  const track=boardTracker(async data=>{calls.push(data);if(data.gameId===other.gameId)throw Error();},item.gameId);
  await track('a',item);
  assert.equal(calls.length,0);
  await Promise.all([track('a',other),track('a',other)]);
  assert.equal(calls.length,1);
  await track('b',other);await track('a',other);
  assert.equal(calls.length,1);
  await track('a',item);await track('a',item);
  assert.equal(calls.length,2);
  assert.deepEqual(calls[1],{action:'boardPin',gameId:'ABC234',clubName:'연습'});
  for(let i=0;i<6;i++)await track('a',other);
  assert.equal(calls.length,5);
  console.log('PASS confirmed 821 publication only, deduplication, bounded retries and account isolation');
})().catch(e=>{console.error(e);process.exitCode=1;});
