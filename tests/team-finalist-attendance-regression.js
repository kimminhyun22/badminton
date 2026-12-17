'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs');
const build=require('./helpers/team-competition-context');
const source=fs.readFileSync('js/team.js','utf8');
const settings={teamMode:true,gamesPerPlayer:1,courts:1};
// Seven players need an eighth appearance. An extra women's slot on red
// must not excuse a missing man and a duplicate man on blue.
function check(src){
  const c=build(71,true,src);
  function fixture(valid,shuffle=0){
    const participants=Array.from({length:7},(_,i)=>({
      name:'E2E'+i,team:i<4?'청팀':'홍팀',gender:i===4?'F':'M',
      grade:'C',level:4,ageGroup:'40대',skillRating:i===3?4.6:3
    }));
    function match(i,j,r,k){
      const [a,b]=shuffle&(1<<(r-1))?[j,i]:[i,j];
      return {round:r,matchNumber:r,court:1,type:'보정',team1A:participants[a],team1B:participants[b],team2C:participants[4],team2D:participants[k]};
    }
    return c._teamCopyFinalCandidate({participants,matches:[match(0,1,1,5),match(2,valid?3:0,2,6)]});
  }
  const missing=[0,1,2,3].map(i=>fixture(false,i)),complete=fixture(true);
  const before=c._teamCompetitionEvaluation(missing[0],settings),after=c._teamCompetitionEvaluation(complete,settings);
  assert.equal(before.legacy.underSlots,1);
  assert.equal(before.legacy.avoidableUnderSlots,0);
  assert.equal(before.legacy.parityAdjustment,1);
  assert(!before.score.eligible&&after.score.eligible);
  assert(before.score.total>after.score.total);
  function keep(rows,initial=true){
    const best=[];
    for(const x of rows)c._teamKeepFinalist(best,x,settings,initial);
    return best;
  }
  if(src===source){
    const input=fixture(false),original=JSON.stringify(input.matches);
    const list=keep([input]);
    c._teamConsiderParticipationRepair(list,input,settings);
    assert.equal(JSON.stringify(input.matches),original);
    assert.equal(c._teamCompetitionEvaluation(list[0],settings).score.eligible,true);
    const alternative=fixture(false,1);
    c._teamKeepFinalist(list,alternative,settings,true);
    assert.equal(list.length,1);
    c._teamConsiderParticipationRepair(list,alternative,settings);
    assert.equal(list.length,2,'keep exploring repaired alternatives even after one complete draw');
    const locked=fixture(false);locked.matches[0].fixed=true;
    const frozen=keep([locked]);
    c._teamConsiderParticipationRepair(frozen,locked,settings);
    assert.equal(frozen[0],locked);
  }
  assert.equal(keep(missing).length,4);
  assert.equal(keep([...missing,complete],false).length,4);
  return [keep([...missing,complete]),keep([complete,...missing])].every(xs=>xs.length===1&&xs[0]===complete);
}
assert(check(source));
const removed=source.replace('if(initial&&settings.teamMode&&globalThis.KokTeamCompetition','if(false&&settings.teamMode&&globalThis.KokTeamCompetition');
assert.notEqual(source,removed);assert(!check(removed));
assert(source.includes('_teamKeepFinalist(finalists,trial,settings,true);'));
assert(source.includes('if(_t<_TRIES)_teamConsiderParticipationRepair(finalists,trial,settings);'));
function sums(src){
  const c=build(71,true,src);
  const ps=[['홍팀',5],['홍팀',5],['청팀',4],['청팀',4]].map(([team,skillRating],i)=>({
    name:'P'+i,gender:'M',level:3,skillRating,team,partnerCount:{},opponentCount:{}
  }));
  for(const order of [ps,[...ps].reverse()]){
    const m=c.formTeams(order,true,'men',99);
    if(m.team1A.team!=='청팀'||m.team1Level!==8||m.team2C.team!=='홍팀'||m.team2Level!==10||m.levelDiff!==2)return false;
  }
  return true;
}
assert(sums(source));
assert(!sums(source.replace('[best.team1Level,best.team2Level]=[best.team2Level,best.team1Level];','')));
console.log('PASS initial team shortlist protects mandatory participation, encounter order and fallback when no feasible bracket exists');
