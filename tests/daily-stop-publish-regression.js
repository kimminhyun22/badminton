'use strict';
// If a successful partner-reservation refresh returns as the operator closes
// the link, it must not re-create metadata or another publication.
const {readFileSync}=require('node:fs'),assert=require('node:assert/strict'),vm=require('node:vm');
const source=readFileSync(require.resolve('../js/daily'),'utf8');
const code=source.slice(source.indexOf('async function _dailyPushCheckinSessionOnce('),source.indexOf('async function dailyPublishCheckinSession('));
async function check(s){
  const writes=[];
  let accept;
  const ctx={
    _dailyCheckinId:'DTEST333',_dailyCheckinIdentityPending:false,_dailyOfficialInviteToken:'token',_dailyOfficialInviteHash:'hash',
    _dailyCheckinPublishQueued:false,_dailyCheckinPublishPromise:null,
    _dailyNow:()=>1000,_dailyCheckinExpired:()=>false,_dailyCheckinPath:()=>'/test',_dailyIdentitySnapshot:()=>({id:'DTEST333'}),_dailyIdentityCurrent:()=>true,
    _dailyWriteCheckinPayload:()=>{writes.push('session');return new Promise(r=>{accept=r;});},
    _dailyPushOperatorHeartbeat:()=>writes.push('operator'),
    dailyStopCheckinLink(){},
    _fbDb:{ref:()=>({update:async()=>{writes.push('kind');}})}
  };
  vm.runInNewContext(s,ctx);
  const normal=ctx.dailyPushCheckinSession();
  accept({committed:true});assert.equal(await normal,true);
  assert.deepEqual(writes,['session','kind','operator']);
  const late=ctx.dailyPushCheckinSession();
  ctx.dailyStopCheckinLink.pending=true;
  accept({committed:true});
  await late;
  assert.deepEqual(writes,['session','kind','operator','session']);
  assert.equal(await ctx.dailyPushCheckinSession(),false);
  assert.equal(writes.length,4);
}
(async()=>{
 await check(code);
 const stale=code.replaceAll("if(typeof dailyStopCheckinLink==='function'&&dailyStopCheckinLink.pending)return false;",'');
 assert.notEqual(code,stale);
 await assert.rejects(check(stale),{name:'AssertionError'});
 console.log('PASS close during pending publication, no orphaned metadata');
})().catch(e=>{console.error(e);process.exitCode=1});
