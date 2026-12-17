'use strict';
const a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {applyTeamOfficialRequest:apply,bracketKey}=require('../functions/team-official-engine');
const desk=require('../js/team-desk'),planner=require('../functions/team-expand');
const now=1800000000000;
function initial(){
  const team=t=>Array.from({length:8},(_,i)=>({id:t+i,n:t+i,l:4,gr:'C',g:'M',a:'40대',skillRating:3+i/10}));
  const members={blue:team('B'),red:team('R')},matches=[];
  for(let round=1;round<=6;round++)for(let court=1;court<=2;court++){
    const k=(round%2)*4+2*(court-1),side=t=>[t+k,t+(k+1)];
    matches.push({num:matches.length+1,round,court,t1:side('B'),t2:side('R'),t1g:['C','C'],t2g:['C','C'],type:'남복'});
  }
  Object.assign(matches[0],{win:'t1',winAt:now-1000});
  return {members,matches,currentRound:1,matchMode:'team',expansionSupport:1,matchStartedAt:now-60000,expiresAt:now+3600000,
    quality:{score:91},gamesPerPlayer:3,pointSystem:21,courts:2,blueWins:1,whiteWins:0};
}
const run=(d,cmd)=>apply(d,{...cmd,actorPlayerName:'시험'},{now,adminClaim:true});
function add(d,n,team){
  const result=run(d,{type:'team-official-roster',action:'add',team,playerName:n,gender:'M',level:4,grade:'C',ageGroup:'30대'});
  a.equal(result.status,'applied');return result.session;
}
const browser={};
for(const file of ['team-field-substitution','team-expand'])vm.runInNewContext(fs.readFileSync('functions/'+file+'.js','utf8'),browser);
function expand(d,locked=[]){
  const original=JSON.stringify(d),p=planner.plan(d,{locked});
  a.equal(browser.TeamExpand.plan(d,{locked}).key,p.key);
  const ctx={people:[...d.members.blue,...d.members.red],d,matches:d.matches,locked};
  const draft=desk.plan('전원 3게임 맞추기',ctx);
  a.match(draft.note,/라운드/);
  a.throws(()=>desk.plan('전원 4게임 맞추기',ctx));
  const cmd=draft.command;
  a.equal(cmd.expected,p.key);
  a.equal(apply(d,cmd,{now}).status,'rejected');
  for(const patch of [{finishedAt:now},{expiresAt:now},{matchStartedAt:now-1},{matchMode:'free'},{expansionSupport:0}]){
    a.equal(run({...d,...patch},cmd).status,'rejected');
  }
  a.equal(run(d,{...cmd,expected:'old'}).status,'rejected');
  const res=run(d,{...cmd,matches:[]}),s=res.session;
  a.equal(res.status,'applied',res.reason);
  a.equal(JSON.stringify(d),original,'pure preview and server apply');
  a.equal(run(s,cmd).status,'rejected');
  a.deepEqual(s.matches,p.matches);
  a.equal(s.bracketKey,bracketKey(s));
  a.equal(s.expansion.revision,(d.expansion?.revision||0)+1);
  a.equal(s.quality,null);
  const keys=new Set(),busy=new Set();
  for(const m of s.matches){
    const seat=m.round+'_'+m.court;
    a(!keys.has(seat)&&m.court<=s.courts);keys.add(seat);
    if(m.voided)continue;
    for(const n of [...m.t1,...m.t2]){
      const k=m.round+'_'+n;
      a(!busy.has(k));busy.add(k);
    }
  }
  for(const m of d.matches)if(m.win||m.voided||m.startAt||m.round<=d.currentRound||locked.includes(m.num))
    a.deepEqual(s.matches[m.num-1],m);
  a.equal(planner.summary(s).short.length,0);
  return s;
}
const base=initial(),one=add(base,'신규','blue'),two=add(one,'추가','red');
a.equal(planner.rating({skillRating:0,a:'60대+',l:3,g:'F'}),0);
a.equal(planner.rating({a:'30대',g:'F',l:4}),3.3);
a.equal(one.members.blue.at(-1).a,'30대');
a.equal(desk.plan('새로 여 40대 B 추가',{d:one,people:one.members.blue,label:x=>x}).command.team,'red');
a.throws(()=>planner.plan(base));
a.throws(()=>planner.plan(one,{locked:[99]}));
const first=expand(one),second=expand(add(first,'추가','red')),both=expand(two);
a.equal(first.matches.length,14);a.equal(second.matches.length,14);a.equal(both.matches.length,14);
a.equal(Math.max(...both.matches.map(m=>m.round)),7,'pack the two spare courts in one new round');
a.equal(both.blueWins,1);a.equal(both.whiteWins,0);
a.equal(expand(add(one,'추가','blue')).matches.length,15);
const late=structuredClone(one);
late.currentRound=6;
for(const m of late.matches)if(m.round<6)m.win='t1';
const after=expand(late);
a.equal(after.matches.length,15);
a.deepEqual(planner.summary(after).players.get('신규').games,[7,8,9]);
const mixed=structuredClone(two);
mixed.matches[2].startAt=now;
mixed.matches[3].voided=true;
mixed.late={B0:true};
mixed.substitutions=[{matchNum:5}];
mixed.matches[5].isEvent=true;
mixed.resultInputs={'4_1':{vote:true}};
mixed.members.red[3].gr='S';
const safe=expand(mixed,[9]);
for(const m of mixed.matches)if([5,6,7,9].includes(m.num)||m.t1.includes('B0')||m.t2.includes('R3'))a.deepEqual(safe.matches[m.num-1],m);
a.equal(safe.matches.filter(m=>m.t1.includes('B0')).length,3);
a.deepEqual(safe.expansion.locked,[9]);
a.equal(expand(one,one.matches.map(m=>m.num)).matches.length,15);
a.throws(()=>planner.plan({...one,late:Object.fromEntries(one.members.red.map(p=>[p.n,true]))}));
a.match(fs.readFileSync('js/team.js','utf8'),/expansionSupport:1/);
console.log('Same-day expansion, late starts, guards, locked slots, concurrent drafts and two-stage joins passed');
