'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs');
const build=require('./helpers/team-competition-context');
const settings={teamMode:true,gamesPerPlayer:1,courts:2};
const fields=['team1A','team1B','team2C','team2D'];
const players=[4.4,3.5,3.8,4.4,4.7,2.8,4.1,2.8].map((skillRating,i)=>({
  name:'E2E'+i,grade:'C',level:4,gender:'M',ageGroup:'40대',team:i%4<2?'청팀':'홍팀',skillRating
}));
function fixture(c){
  const matches=[0,1].map(i=>({round:1,type:'남복',court:i+1,matchNumber:i+1,
    ...Object.fromEntries(fields.map((f,j)=>[f,players[i*4+j]]))}));
  return c._teamCopyFinalCandidate({participants:players,matches});
}
const src=fs.readFileSync('js/team.js','utf8');
const c=build(71,true,src),base=fixture(c),snap=JSON.stringify(base);
assert.strictEqual(c._teamRefineFinalIndividuals(base,settings),base);
const after=c._teamPolishTwinSwaps(base,settings);
const beforeScore=c._teamCompetitionEvaluation(base,settings),afterScore=c._teamCompetitionEvaluation(after,settings);
assert.equal(beforeScore.score.diagnostics.closeSensitivity[1].close,0);
assert.equal(afterScore.score.diagnostics.closeSensitivity[1].close,2);
assert.equal(afterScore.score.version,10);
assert.equal(beforeScore.score.total,92.6);
assert.equal(afterScore.score.total,99.5);
assert.equal(JSON.stringify(base),snap);
assert(c._teamFinalCandidateSafe(base,after,settings,beforeScore,afterScore));
const slots=b=>b.matches.flatMap(m=>fields.map(f=>[m[f].name,m[f].team,m[f].skillRating,m.round])).sort();
assert.deepEqual(slots(base),slots(after));
const history=c._buildHistoryFromMatches(after.matches);
for(const p of after.participants){
  assert.equal(p.gamesPlayed,1);
  assert.deepEqual(p.partnerCount,history[p.name].partnerCount);
  assert.deepEqual(p.opponentCount,history[p.name].opponentCount);
}
for(const m of after.matches)for(const k of fields){
  assert.strictEqual(m[k],after.participants.find(p=>p.name===m[k].name));
  assert.equal(c.effLevel(m[k]),m[k].skillRating);
}
for(const flag of ['locked','fixed','pinned','isLocked','event','isEvent','win','voided','winAt','startAt']){
  const x=fixture(c);x.matches[0][flag]=true;
  assert.strictEqual(c._teamPolishTwinSwaps(x,settings),x);
}
for(const flag of ['partnerName','special']){
  const x=fixture(c);x.matches[0].team1A[flag]='E2E1';
  assert.strictEqual(c._teamPolishTwinSwaps(x,settings),x);
}
assert.strictEqual(c._teamPolishTwinSwaps(base,settings,{budget:0}),base);
assert.strictEqual(c._teamPolishTwinSwaps(base,{...settings,_qualityScoreVersion:9}),base);
const split=fixture(c);split.matches[0].round=2;
assert.strictEqual(c._teamPolishTwinSwaps(split,settings),split);
// Isolate the final call site. Earlier refinements must not hide a disconnected pass.
function final(code){
  const x=build(71,true,code),base=fixture(x),review=[];
  x._teamOptimizeFinalists=xs=>xs[0];x._teamWomenPriorityChoice=b=>b;
  x._teamRefineCloseOpponents=()=>{};x._teamPreserveFinalBest=b=>b;x._teamRecoverMissingWomen=b=>b;
  const chosen=x._teamSelectFinalBracket([base],base.participants,settings,2,{review});
  assert(review.some(p=>x.KokTeamCompetition.scheduleKey(p.matches)===x.KokTeamCompetition.scheduleKey(base.matches)));
  return x._teamCompetitionEvaluation(chosen,settings).score.total;
}
assert.equal(final(src),99.5);
const removed=src.replace('const final=_teamPolishTwinSwaps(recovered,settings);','const final=recovered;');
assert.notEqual(src,removed);assert.equal(final(removed),92.6);
console.log('PASS two coordinated same-round swaps, v10 score, eligibility, individual rounds, locks, history and disconnected-call mutation');
