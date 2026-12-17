'use strict';
// A successful claim in another tab rotates the nonce of this browser.
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const page=fs.readFileSync('checkin.html','utf8');
function check(src){
  const active='p1',key='kokmatch_official_grant_DTEST222';
  let saved,selected=active;
  const c={checkinId:'DTEST222',officialGrantToken:'before',officialGrantPlayerId:active,officialGrantError:'',
    officialServerCapable:()=>true,selectedOfficialPlayer:()=>selected?{id:selected}:null,
    localStorage:{getItem:k=>k===key?saved:null,removeItem:k=>{if(k===key)saved=null;}}};
  vm.createContext(c);
  for(const name of ['officialGrantKey','officialServerReady','clearOfficialGrant']){
    const start=src.indexOf('function '+name+'(');
    vm.runInContext(src.slice(start,src.indexOf('\n}',start)+2),c);
  }
  const renew=(playerId=active,expiresAt=Date.now()+60000)=>saved=JSON.stringify({token:'after',playerId,expiresAt});
  renew('p2');c.officialServerReady();assert.equal(c.officialGrantToken,'before');
  renew(active,Date.now()-1000);c.officialServerReady();assert.equal(c.officialGrantToken,'before');
  renew();c.checkinId='DTEST333';c.officialServerReady();assert.equal(c.officialGrantToken,'before');
  c.checkinId='DTEST222';selected=null;assert(!c.officialServerReady());assert.equal(c.officialGrantToken,'before');
  selected=active;assert(c.officialServerReady());
  if(c.officialGrantToken!=='after')return false;
  c.clearOfficialGrant('old','before');assert.equal(c.officialGrantToken,'after');
  c.officialGrantToken='before';c.clearOfficialGrant('old','before');
  assert.equal(JSON.parse(saved).token,'after');
  assert(!c.officialServerReady(),'No silent re-login on denial');
  c.officialGrantToken='after';c.officialGrantPlayerId=active;
  c.clearOfficialGrant('denied','after');assert.equal(saved,null);
  renew();c.clearOfficialGrant('');assert.equal(saved,null);
  return true;
}
assert(check(page));
assert(!check(page.replace('officialGrantToken=saved.token;','void saved.token;')));
assert.match(page,/grantToken:sendingGrant,command:req/);
assert.match(page,/clearOfficialGrant\('[^']+',sendingGrant\)/);
console.log('PASS same-tab-grant refresh, no cross-player or cross-game reuse, stale denial and logout');
