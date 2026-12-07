'use strict';

const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const html=fs.readFileSync(path.join(__dirname,'../checkin.html'),'utf8');
function source(start,end){
  const i=html.indexOf(start),j=html.indexOf(end,i+start.length);
  assert(i>=0&&j>i);
  return html.slice(i,j);
}

function fixture(){
  const actor={id:'temp',name:'운영진',status:'wait',isTemporaryOfficial:true};
  const guest={id:'guest',name:'게스트',gender:'여',grade:'C',isGuest:true,status:'playing',games:2,locked:true,currentMatchId:'active'};
  const member={id:'member',isGuest:false,isClubOfficial:false};
  let accepted=true,paused=false;
  const sent=[],messages=[];
  const inputs=[{value:''},{value:''},{disabled:false},{disabled:false},{disabled:false}];
  inputs.gender=inputs[0];inputs.grade=inputs[1];
  const form={dataset:{},elements:inputs,querySelector(){return inputs[4];}};
  const dialog={open:false,showModal(){this.open=true;},close(){this.open=false;this.onclose?.();}};
  const els={guestProfileForm:form,guestProfileDialog:dialog,guestProfileRename:inputs[2],guestProfileTitle:{},guestProfileNotice:{},toast:{textContent:'연결을 다시 확인해 주세요.'}};
  const sandbox={
    session:{players:[actor,guest,member],commandProtocol:2,capabilities:{officialOpsServerV2:true}},
    isLiveOperatorPlayer:p=>!!(p?.isClubOfficial||p?.isTemporaryOfficial),
    officialActor:id=>id===actor.id&&(actor.isTemporaryOfficial||actor.isClubOfficial)?actor:null,
    eventFlowPaused:()=>paused,sendingKey:'',claimingOfficial:false,
    OFFICIAL_GRADE_LEVEL:{S:7,A:6,B:5,C:4,D:3,E:2},OFFICIAL_OPERATION_TTL_MS:10000,
    isSampleMode:()=>false,createOfficialOperationId:()=>'op',render(){},toast:m=>messages.push(m),
    pushOfficialRequest:async r=>{sent.push(r);return accepted;},
    esc:s=>String(s),obIcon:()=>'',document:{getElementById:id=>els[id]||null}
  };
  vm.createContext(sandbox);
  vm.runInContext(source('function officialServerCapable()', 'function memberStatusServerReady()')
    +source('function officialGuestRenameButton(', 'function officialPlayerRemoveButton(')
    +source('function officialGuestProfileValues(', 'async function sendOfficialPlayerRemove'),sandbox);
  return {sandbox,actor,guest,member,inputs,form,dialog,els,sent,messages,
    button:p=>sandbox.officialGuestRenameButton(actor,p,'playing'),
    open:()=>sandbox.openOfficialGuestProfile(actor.id,guest.id),
    save:()=>sandbox.saveOfficialGuestProfile({preventDefault(){},currentTarget:form}),
    accept:val=>{accepted=val;},pause:()=>{paused=true;}};
}

(async()=>{
  const f=fixture();
  assert(f.button(f.guest).includes('openOfficialGuestProfile('));
  assert.equal(f.button(f.member),'');
  assert.equal(f.sandbox.officialGuestRenameButton(f.member,f.guest,'current'),'');
  assert.equal(f.sandbox.officialGuestRenameButton(f.actor,f.guest,'party'),'');
  f.pause();f.open();
  assert(f.dialog.open);
  assert.equal(f.inputs.gender.value,'F');
  assert.equal(f.inputs.grade.value,'C');
  assert.equal(f.els.guestProfileRename.hidden,true);
  assert(f.inputs[4].disabled);
  f.inputs.gender.value='M';f.form.oninput();
  assert(!f.inputs[4].disabled);
  f.accept(false);
  await f.save();
  assert(f.dialog.open);assert(!f.inputs[4].disabled);assert(f.els.guestProfileNotice.textContent);
  assert.equal(f.guest.gender,'여');
  f.guest.grade='B';
  await f.save();
  assert.equal(f.sent.length,1);
  assert.equal(f.inputs.grade.value,'B');
  assert.equal(f.inputs.gender.value,'F');
  assert.match(f.els.guestProfileNotice.textContent,/다른 운영진/);
  f.inputs.gender.value='M';f.form.oninput();f.accept(true);
  const first=f.save();await f.save();await first;
  assert.equal(f.sent.length,2);
  const req=f.sent[1];
  assert.deepEqual([req.type,req.playerId,req.expectedGender,req.expectedGrade,req.gender,req.grade],
    ['official-player-profile','guest','F','B','M','B']);
  assert.equal(req.level,undefined);
  assert(!f.dialog.open);
  assert.equal(f.guest.currentMatchId,'active');assert.equal(f.guest.games,2);

  const old=fixture();
  old.sandbox.session.capabilities={};
  assert.equal(old.button(old.guest),'');
  old.actor.isClubOfficial=true;
  assert(old.button(old.guest).includes('sendOfficialPlayerRename('));
  old.sandbox.session.capabilities.officialPlayerProfileV1=true;
  delete old.guest.gender;delete old.guest.grade;
  old.open();
  assert.equal(old.inputs.gender.value,'');assert.equal(old.inputs.grade.value,'');
  assert.equal(old.els.guestProfileRename.hidden,false);
  await old.save();assert.equal(old.sent.length,0);
  old.guest.isGuest=false;old.inputs.gender.value='F';old.inputs.grade.value='A';
  await old.save();assert.equal(old.sent.length,0);
  const ended=fixture();ended.sandbox.session.event={finishMode:true,active:[],next:[]};
  assert.equal(ended.button(ended.guest),'');
  console.log('checkin guest profile regression ok · legacy · roles · playing · conflict · retry · duplicate submit');
})().catch(error=>{console.error(error);process.exitCode=1;});
