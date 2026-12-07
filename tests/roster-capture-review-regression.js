'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {merge} = require('../js/roster-image-import');
const {compare, apply, isActive} = require('../js/roster-capture-review');

function functionSource(file, from, to) {
  const source = fs.readFileSync(file, 'utf8');
  const start = source.indexOf('function '+from+'(');
  const end = source.indexOf('function '+to+'(', start+1);
  assert(start>=0 && end>start);
  return source.slice(start, end);
}
const level = vm.runInNewContext(
  functionSource('js/team.js','gradeToLevel','setInputMode')+
  functionSource('js/storage.js','rosterSkillStep','setMemberRatingDisplay')+'rosterSkillLevel'
);
const members = [
  {memberId:'e2e-promoted',name:'E2E진급',gender:'여',ageGroup:'40대',grade:'D',skillStep:2,
    skillRating:3.75,skillCalibration:{answers:19},isClubOfficial:true,custom:'keep'},
  {name:'E2E기존',gender:'남',ageGroup:'40대',grade:'C',skillStep:1},
  {memberId:'e2e-return',name:'E2E복귀',gender:'남',ageGroup:'40대',grade:'A',skillStep:0,isClubOfficial:true,membershipStatus:'withdrawn'},
  {memberId:'e2e-absent',name:'E2E누락',gender:'여',ageGroup:'40대',grade:'C',skillStep:0}
].map(m=>({...m,level:level(m)}));
const club = {id:'e2e-club',name:'E2E클럽',members};
const other = {id:'e2e-other',name:'E2E다른클럽',members:members.slice(0,1)};
const current = {_lvVersion:2,clubs:[club,other]};
const original = JSON.stringify(current);
let ids = 0;
const uuid = ()=>'e2e-'+(++ids);
function rows(entries) {
  return merge([], {members:entries.map(([name,grade,gender,birthYear])=>({
    name,grade,gender,birthYear,sourceText:[name,grade,gender,birthYear].filter(Boolean).join('/')
  }))},2026);
}
const capture = rows([
  ['E2E진급','B'], ['E2E기존','B'], ['E2E복귀','A'],
  ['E2E신규','C','여','90']
]);
const review = compare(club,capture,{declared:4});
function item(plan, name) {
  const match = plan.items.find(it=>it.name===name);
  assert(match,'missing proposal for '+name);
  return match;
}
assert.deepEqual(review.items.map(it=>it.kind), ['update','update','return','new']);
assert.deepEqual(item(review,'E2E진급').changes.map(c=>[c.field,c.before,c.after]),[['grade','D','B']]);
assert(!review.items.some(it=>it.kind==='departure'),'partial capture must never imply departures');
const before = apply(current,review,[],level,uuid);
assert.deepEqual(before.data,current,'without selection nothing is saved');
const changes = apply(current,review,review.items.map(it=>it.key),level,uuid);
const result = changes.data.clubs[0];
assert.deepEqual([changes.updated,changes.added,changes.returned,changes.departed],[2,1,1,0]);
assert.deepEqual(result.members[0],{...members[0],grade:'B'},'calibrated skill, profile, identity and roles survive promotion');
assert.equal(result.members[1].level,level({...members[1],grade:'B'}),'uncalibrated grade uses the real roster score');
assert.equal(result.members[1].skillStep,1);
assert(isActive(result.members[2]),'return reactivates the same record');
assert.equal(result.members[2].memberId,'e2e-return');
assert.equal(result.members[2].isClubOfficial,false,'reactivating an old official does not reissue past privileges');
assert.equal(result.members[3].memberId,'e2e-absent');
assert(result.members[4].memberId);
assert.equal(result.members[4].isClubOfficial,false);
assert.deepEqual(changes.data.clubs[1],other);
assert.equal(JSON.stringify(current),original,'previews and commits are pure');
const repeated = compare(result,capture,{declared:4});
assert(repeated.items.every(it=>it.kind==='same'),'same screenshot produces no second changes');

const full = compare(club,capture,{declared:4,complete:true});
const absent = item(full,'E2E누락');
assert.equal(absent.kind,'departure');
const withdrawn = apply(current,full,[absent.key],level,uuid);
assert.equal(withdrawn.departed,1);
assert.equal(withdrawn.data.clubs[0].members.length,4,'withdrawal retains the historical roster entry');
assert.equal(withdrawn.data.clubs[0].members[3].membershipStatus,'withdrawn');
assert.equal(withdrawn.data.clubs[0].members[3].memberId,'e2e-absent');
assert(!isActive(withdrawn.data.clubs[0].members[3]));
assert(isActive(members[1]),'an old record without a marker remains a current member');
for (const declared of [0,3,5]) {
  const uncertain = compare(club,capture,{declared,complete:true});
  assert(!uncertain.items.some(it=>it.kind==='departure'),'total must exactly match the unique captured list');
}

const incomplete = rows([['E2E진급','A'],['E2E판독']]);
const missingProfile = compare(club,incomplete,{declared:2,complete:true});
assert(!missingProfile.items.some(it=>it.kind==='departure'),'unresolved new members block assumptions about absent members');
const coverageWarning = compare(club,capture,{declared:4,complete:true,coverageWarning:'캡처 총원 불일치'});
assert(!coverageWarning.items.some(it=>it.kind==='departure'));
const duplicateLink = compare(club,rows([['E2E별명하나','C'],['E2E별명둘','D']]),{links:{0:0,1:0},declared:2,complete:true});
assert(duplicateLink.items.every(it=>it.kind==='review'),'two rows cannot change one identity');

const multiple = rows([['E2E진급','B','남','90']]);
const multiplePlan = compare(club,multiple);
assert.equal(multiplePlan.items[0].identityCheck,true,'changing sex or age requires an identity check');
const gradeOnly = apply(current,multiplePlan,['row:0'],level,uuid,{'row:0':['grade']});
assert.deepEqual(gradeOnly.data.clubs[0].members[0],{...members[0],grade:'B'},'reject individual gender/age changes');
const changedAll = apply(current,multiplePlan,['row:0'],level,uuid).data.clubs[0].members[0];
assert.equal(changedAll.skillRating,members[0].skillRating);
assert.equal(changedAll.level,level(changedAll),'age/sex edits preserve the effective learned skill');

const nickname = rows([['E2E밴드별명','B','여','84']]);
const linked = compare(club,nickname,{links:{0:0}});
const linkedClub = apply(current,linked,[linked.items[0].key],level,uuid).data.clubs[0];
assert.equal(linkedClub.members.length,4);
assert.equal(linkedClub.members[0].name,'E2E진급');
assert.equal(linkedClub.members[0].memberId,'e2e-promoted');
assert.equal(linkedClub.members[0].bandName,'E2E밴드별명');
assert.equal(compare(linkedClub,nickname).items[0].kind,'same','next image recognizes the recorded alias');
const duplicate = {...club,members:[members[0],{...members[0],memberId:'e2e-namesake'},members[3]]};
const ambiguous = compare(duplicate,rows([['E2E진급','A']]),{declared:1,complete:true});
assert.equal(ambiguous.items[0].kind,'review');
assert(!ambiguous.items.some(it=>it.kind==='departure'));
const collidingAlias = rows([[members[0].name,'A']]);
const redirect = compare(club,collidingAlias,{links:{0:1}});
const redirected = apply(current,redirect,[redirect.items[0].key],level,uuid).data.clubs[0];
assert.deepEqual(redirected.members[0],members[0],'using another listed name for this capture cannot overwrite its owner');
assert.equal(redirected.members[1].grade,'A');
assert.equal(redirected.members[1].name,members[1].name);
assert.equal(redirected.members[1].bandName,members[0].name);
const laterCollision = compare(redirected,collidingAlias);
assert.equal(laterCollision.items[0].kind,'review','a recorded alias that matches somebody else’s real name must be resolved again');

const profileA={name:'E2E가람',gender:'남',sourceText:'E2E가람/남/서울'};
const profileB={name:'E2E가람',grade:'S',sourceText:'E2E가람/S/부산'};
const namesakeClub={id:'e2e-namesakes',members:[{...members[0],name:profileA.name},{...members[1],name:profileB.name}]};
for(const observed of [merge([],{members:[profileA,profileB]}),merge(merge([],{members:[profileA]}),{members:[profileB]})]){
  assert.equal(observed.length,2,'in one screenshot or across screenshots, distinct source rows remain distinct');
  assert.deepEqual(observed.map(r=>[r.gender,r.grade]),[['남',''],['','S']],'no invented profile from complementary rows');
  const blocked=compare(namesakeClub,observed,{declared:2,complete:true});
  assert(blocked.items.every(it=>it.kind==='review'));
  assert.equal(blocked.canReviewDepartures,false);
  const resolved=compare(namesakeClub,observed,{links:{0:0,1:1}});
  assert.deepEqual(resolved.items.map(it=>it.memberIndex),[0,1]);
  assert(resolved.items.every(it=>it.kind==='update'));
}
const exact = merge([],{members:[profileA,profileA]});
assert.equal(exact.length,1,'identical evidence can overlap across pages in a single read');
assert.equal(merge(exact,{members:[profileA]}).length,1,'re-reading exactly the same evidence does not duplicate it');

const concurrent = structuredClone(current);
concurrent.clubs[0].members[0].skillRating=4.25;
assert.throws(()=>apply(concurrent,review,[review.items[0].key],level,uuid),'stale review cannot overwrite a newer score');
assert.equal(concurrent.clubs[0].members[0].skillRating,4.25);
const unrelated = structuredClone(current);
unrelated.clubs[1].name='E2E수정됨';
assert.equal(apply(unrelated,review,[review.items[0].key],level,uuid).data.clubs[1].name,'E2E수정됨','concurrent edits to other clubs survive');
console.log('PASS screenshot identity, field selection, calibrated scores, partial/full departures, repeat, conflicts and concurrent edits');
