'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const review = require('../js/roster-capture-review');
const {merge,build} = require('../js/roster-image-import');
const ui = fs.readFileSync('js/roster-image-import.js','utf8');
const start = ui.indexOf('function choices(');
const end = ui.indexOf('function renderFiles(',start);
assert(start>=0 && end>start);
const handlers = ui.slice(start,end);
function refreshHandler(file){
  const source = fs.readFileSync('js/'+file+'.js','utf8');
  const from = source.indexOf('function refreshRosterAfterCapture(');
  assert(from>=0);
  return source.slice(from,source.indexOf('function renderClubList(',from));
}
const KEY = 'badminton_rosters_v1';
const backup = KEY+'_before_capture';
const member = {memberId:'e2e-current',name:'E2E기존',grade:'C',level:4,gender:'여',ageGroup:'40대',isClubOfficial:true};
const absent={...member,memberId:'e2e-absent',name:'E2E다른이름'};
const original = {clubs:[{id:'e2e-club',name:'E2E클럽',members:[member,absent]}]};
const raw = {members:[{name:member.name,grade:'B'},{name:'E2E신규',birthYear:'1982',grade:'D',gender:'여',sourceText:'E2E신규 / 여 / D'}]};
const rows = merge([],raw,2026);
const id = original.clubs[0].id;
const button=()=>({focus(){},scrollIntoView(){}});
const seeds={
  'kokmatch_daily_v1':'live game with score',
  'badminton_team_bracket_v7':'published team bracket + results','kokmatch_team_rsvp_id':'published team link',
  'minton_roster_cloud_v1_uid':'cloud identity'
};
function fixture(file='daily') {
  const values = new Map(Object.entries({...seeds,[KEY]:JSON.stringify(original)}));
  const writes = [];
  const context = {
    KEY,expected:values.get(KEY),current:structuredClone(original),root:{KokRosterCaptureReview:review},build,
    captureClubs:new Set(),clubConfirmed:false,nameKey:s=>s.trim(),rosters:structuredClone(original),files:[],rows:structuredClone(rows),selected:new Map(),links:{},openDetails:new Set(),busy:false,complete:false,stale:false,
    notice:button(),analyzeBtn:button(),save:button(),close:button(),upload:button(),list:{},clubName:{value:'E2E신설'},
    rosterSkillLevel:m=>({B:5,C:4,D:3})[m.grade],crypto:{randomUUID:()=>'e2e-new'},
    target:{value:id}, d:{closed:false,close(){this.closed=true;}},
    localStorage:{getItem:k=>values.get(k)??null,setItem:(k,v)=>{writes.push(k);values.set(k,v);}},
    clearIssue(){},renderClubList(){},confirm:()=>true
  };
  context.targets = preferred=>{context.target.value=context.current.clubs.some(c=>c.id===preferred)?preferred:'';};
  context.render = ()=>{
    const club=context.current.clubs.find(c=>c.id===context.target.value);
    context.plan=club?review.compare(club,context.rows,{complete:context.complete,declared:2}):null;
    context.controls();
  };
  vm.createContext(context);
  vm.runInContext(handlers+refreshHandler(file),context);
  context.render();
  return {context,values,writes};
}

const {context,values,writes} = fixture();
assert.equal(context.save.disabled,false);
assert.equal(context.chosen(context.plan.items[0]),true,'simple grade change offered by default');
assert.equal(context.chosen(context.plan.items[1]),false,'unmatched screenshot name requires explicit selection as a new person');
assert.equal(context.chosen({kind:'update',key:'e2e-sex',identityCheck:true,changes:[{field:'gender'}]}),false,'demographic changes need identity confirmation');
assert.equal(context.chosen({kind:'departure',key:'e2e-out'}),false);
assert.equal(context.chosen({kind:'return',key:'e2e-return'}),false);
context.selected.set('row:1',{kind:'new',checked:false});
context.controls();
assert.equal(context.save.textContent,'선택한 1명 반영');
context.confirm=()=>false;context.saveRoster();
assert.deepEqual(writes,[],'backing out makes no edits, even to backup');
const revised = structuredClone(original);
revised.clubs[0].members[0].customNote='E2E-other device';
context.confirm=()=>{values.set(KEY,JSON.stringify(revised));return true;};
context.saveRoster();
assert.deepEqual(writes,[],'if another tab saves while confirmation is open, the current commit is abandoned');
assert.equal(context.d.closed,false);
assert.equal(context.current.clubs[0].members[0].customNote,'E2E-other device','preview refreshed to latest');
context.selected.set('row:1',{kind:'new',checked:false});
context.confirm=()=>true;context.saveRoster();
assert.equal(context.d.closed,true);
assert.deepEqual(writes,[backup,KEY]);
assert.equal(values.get(backup),JSON.stringify(revised),'backup is exactly the latest stored version');
assert.deepEqual(JSON.parse(values.get(KEY)).clubs[0].members,[{...revised.clubs[0].members[0],grade:'B',level:5},absent]);
for(const [key,value] of Object.entries(seeds))assert.equal(values.get(key),value,'game, team, and cloud data kept');

const deleted = fixture();
deleted.values.set(KEY,'{"clubs":[]}');deleted.context.saveRoster();
assert.deepEqual(deleted.writes,[]);
assert.equal(deleted.context.stale,true,'removed target prompts a fresh choice; no implicit new club');
deleted.context.saveRoster();
assert.deepEqual(deleted.writes,[]);

const mismatched = fixture();
mismatched.context.captureClubs.add('E2E다른클럽');mismatched.context.controls();
assert.equal(mismatched.context.save.disabled,true);
mismatched.context.saveRoster();assert.deepEqual(mismatched.writes,[]);

const created = fixture('team');
created.context.target.value='';created.context.rows=[rows[1]];created.context.render();created.context.saveRoster();
const [oldClub,newClub] = JSON.parse(created.values.get(KEY)).clubs;
assert.deepEqual(oldClub,original.clubs[0]);
assert.equal(created.context.rosters.clubs[1].name,'E2E신설','updated team view receives committed roster');
assert.equal(newClub.name,'E2E신설');assert.equal(newClub.members[0].name,'E2E신규');
console.log('PASS capture UI save, cancel, delayed confirmation conflict, checked-only updates, backup, removed targets, creation and session isolation');
