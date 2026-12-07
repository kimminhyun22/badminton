'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=process.env.DAILY_GUEST_PROFILE_TEST_ROOT||path.resolve(__dirname,'..');
const src=fs.readFileSync(path.join(root,'js/daily.js'),'utf8');
function read(name){
  const start=src.indexOf('function '+name+'(');
  assert(start>=0,name);
  const end=src.indexOf('\n}',start)+2;
  assert(end>start,name);
  return src.slice(start,end);
}
const roster=['guest','p2','p3','p4','p5','p6','p7','p8'].map((id,i)=>({
  id,name:id,gender:'F',grade:'C',level:3,skillRating:i===0?7.25:3,status:'wait',games:1,isGuest:i===0
}));
const byId=id=>roster.find(row=>row.id===id);
const pair={team1:['guest','p2'],team2:['p3','p4']};
const history={...pair,id:'h',court:2,type:'여복',startedAt:30,completedAt:50};
const handoff={t1Ids:pair.team1,t2Ids:pair.team2,type:'여복'};
const active={...pair,id:'active',court:1,startedAt:1000,type:'여복',autoHandoffQueue:handoff};
const q={id:'held',...pair,type:'여복',teamMode:false};
const other={id:'other',team1:['p5','p6'],team2:['p7','p8'],type:'여복',createdAt:31};
const prevOther=JSON.stringify(other);
const ctx={
  _dailyPlayers:roster,_dailyPlayer:byId,_dailyMatches:[history,active],_dailyQueue:[q,other],
  _dailyReservations:[{id:'pair',team1:['guest','p2']}],_dailyLastCompleteUndo:{token:'previous'},
  DAILY_STATUS:{wait:{eligible:true},rest:{eligible:false}},
  _dailyTeamMode:false,_dailyScoreMatch:()=>0,_dailyRefreshNextFromQueue:()=>{},
  _dailyMatchPartnerGapOfficialOk:()=>false,_dailyMatchTeamBalanceOk:()=>false,
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(root,'js/match-quality.js'),'utf8'),ctx);
ctx.MATCH_QUALITY=ctx.KokMatchQuality;
for(const name of ['_dailyQueueIds','_dailyTeamLevel','_dailyTeamLevelDiff','_dailyPairBalance','_dailyQueueType',
  '_dailyRecalcQueueItem','_dailyQueueTeamSidesValid','_dailyQueueItemValid','_dailyRebuildLiveTypeCounts','_dailyApplyGuestProfile']){
  vm.runInContext(read(name),ctx);
}
// A legacy guest can start with neither server field. Preserve the empty expected
// values through a local save/load, then clear the markers only on successful edit.
Object.assign(ctx,{_dailyNow:()=>1000,_dailyGender:g=>['F','여'].includes(g)?'F':'M',_dailyGenderLabel:g=>g==='F'?'여':'남'});
for(const name of ['levelToGrade','gradeToLevel','_dailyNormalizeStatus','_dailyNormalize'])vm.runInContext(read(name),ctx);
const missing=ctx._dailyNormalize({id:'guest',name:'guest',isGuest:true});
const restored=ctx._dailyNormalize(JSON.parse(JSON.stringify(missing)));
assert.equal(restored.guestMissingGrade,true);
assert.equal(restored.guestMissingGender,true);
Object.assign(roster[0],{guestMissingGrade:true,guestMissingGender:true});
const correction={playerId:'guest',gender:'M',grade:'A',level:6};
assert.equal(ctx._dailyApplyGuestProfile(correction),true);
assert.equal(roster[0].level,6);
assert.equal(roster[0].guestMissingGrade,undefined);
assert.equal(roster[0].guestMissingGender,undefined);
assert.equal(roster[0].skillRating,7.25);
assert.equal(roster[0].games,1);
assert.equal(active.type,'예외');
assert.equal(active.id,'active');
assert.equal(active.court,1);
assert.equal(active.startedAt,1000);
assert.equal(q.type,'예외');
assert.equal(q.profileKeptLineup,JSON.stringify([pair.team1,pair.team2]));
assert.equal(handoff.profileKeptLineup,q.profileKeptLineup);
assert.equal(handoff.type,'예외');
assert.equal(q.adjustedLevelDiff,ctx.MATCH_QUALITY.pairBalance(q.team1.map(byId),q.team2.map(byId)).adjustedDiff);
assert.equal(JSON.stringify(other),prevOther);
assert.equal(ctx._dailyLastCompleteUndo,null);
assert.equal(ctx._dailyQueueItemValid(q,null),true);
assert.equal(ctx._dailyQueueItemValid({...q,team1:['p5','p2']},null),false);
roster[0].status='rest';
assert.equal(ctx._dailyQueueItemValid(q,null),false);
roster[0].status='wait';
// Rendering a queue at its automatic quota must preserve extra manual games.
Object.assign(ctx,{_dailyQueueCapacity:()=>({target:1}),_dailyFinishMode:true,_dailyEmergencyEditQueueId:null});
other.manualComposed=true;
vm.runInContext(read('dailyEnsureQueue'),ctx);
assert.equal(ctx.dailyEnsureQueue(),false);
assert.deepEqual(Array.from(ctx._dailyQueue,row=>row.id),['held','other']);
ctx._dailyQueueCapacity=()=>({target:0});
assert.equal(ctx.dailyEnsureQueue(),true);
assert.deepEqual(Array.from(ctx._dailyQueue,row=>row.id),['other']);
// A finished mixed game stays mixed in the saved historical counts after a correction and reload.
history.type='혼복';
ctx._dailyRebuildLiveTypeCounts();
assert.equal(roster[0].mixedGames,1);
assert.equal(roster[0].typeTrackedGames,1);
assert.equal(ctx._dailyApplyGuestProfile({...correction,playerId:'p2'}),false);
assert.equal(ctx._dailyApplyGuestProfile({...correction,grade:'X'}),false);
assert.equal(active.startedAt,1000);
assert.equal(ctx._dailyReservations[0].id,'pair');
const op=read('_dailyApplyAdminOperation');
assert(op.includes("if(req.type==='official-player-profile')return _dailyApplyGuestProfile(result.playerProfile)"));
assert(read('_dailyPublicEvent').includes('profileKeptLineup:q.profileKeptLineup'));
assert(read('_dailyQueueFromServerSyncItem').includes('profileKeptLineup:item.profileKeptLineup'));
console.log('daily guest profile admin: preserves courts/announced sides/age-based calibrated rating and completed history; replay + publish wired');
