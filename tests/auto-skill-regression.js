'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const read=name=>fs.readFileSync('js/'+name+'.js','utf8');
const team=read('team'),cloud=read('roster-cloud'),skill=read('auto-skill');
const cut=(src,x,y)=>src.slice(src.indexOf(x),src.indexOf(y,src.indexOf(x)+x.length));
const group=Array.from({length:8},(_,i)=>({name:'E2E'+i,memberId:'e'+i,gender:'여',ageGroup:'50대',level:3,grade:'C'}));
const device={name:'E2E',id:'local',members:group};
const player=i=>({...group[i],club:'E2E',clubId:'local'});
const data=()=>({id:'doc',owner:'user',revision:3,club:{name:'E2E',id:'remote',skillRosterAliases:['local'],
  members:group.map((m,i)=>({...m,skillRating:[0,-.7,2.253,3,4,5,undefined,undefined][i]}))}});
function app(source=skill){
  const c={setTimeout,clearTimeout,console,document:{querySelector:()=>({}),getElementById:()=>({value:'3',classList:{add(){},remove(){}}})},
    currentMatches:[],teamAssignment:null,_directPlayers:group.map((m,i)=>player(i)),rosters:{clubs:[structuredClone(device)]},
    captains:{blue:{},white:{}},_partners:[],_teamModeOverride:true,_teamBlockFullReassignment:()=>false,
    _liveOn:false,_teamFinishedAt:null,_teamAssignmentBusy:false,showWarn(){},isTeamSampleMode:()=>false,
    renderTeamList(){},updateTeamModeBadge(){},updateSettingsMiniSummary(){},getPartnerInfo:()=>null,getPartnerOf:()=>null,
    balanceTeams:rows=>({blue:rows.slice(0,4),white:rows.slice(4)})};
  c.window=c;vm.createContext(c);
  for(const code of [read('storage'),read('match-quality'),read('club-skill-batch'),source,
    cut(team,'function gradeToLevel(','\nfunction '),cut(team,'function _rsvpHash(','function _rsvpNameKey'),
    cut(team,'function _teamSkillInputs(','let _teamReassignmentNotice='),cut(team,'function doTeamAssign(','// Same +5 display translation'),
    cut(team,'function _teamPrepareAutomaticLineup(){','function renderAutoFlowDashboard(){'),
    cut(team,'function _teamUsesFixedTeams()','function _teamSyncMatchModeSession()')])vm.runInContext(code,c);
  return c;
}
function verify(source){
  const c=app(source),d=data(),local=c.rosters.clubs[0],api=c.KokAutoSkill;
  const remote={uid:'user',docs:[d],bindings:{}};
  api.connect({snapshot:()=>remote,ready:()=>null});
  const match=(p=player(0))=>api.players([p],[local])[0];
  const before=JSON.stringify([c._directPlayers,local,d]);
  assert.equal(match().skillRating,0);
  assert.equal(match(player(1)).skillRating,-.7);
  assert.equal(c.KokMatchQuality.effectiveLevel(match({...player(2),gender:'남',ageGroup:'20대'})),2.253);
  assert.equal(c.KokMatchQuality.effectiveLevel(match(player(6))),1.3);
  for(const delta of [{clubId:'other'},{isGuest:true},{memberId:'conflict'}])assert.equal(match({...player(0),...delta}).skillRating,undefined);
  assert.equal(JSON.stringify([c._directPlayers,local,d]),before);
  d.club.members.push({...d.club.members[0]});assert.equal(match().skillRating,undefined);d.club.members.pop();
  d.club.members[0].membershipStatus='withdrawn';assert.equal(match().skillRating,undefined);delete d.club.members[0].membershipStatus;
  d.owner='other';assert.equal(match().skillRating,undefined);
  remote.bindings.local={id:'doc',remoteId:'remote',revision:3};assert.equal(match().skillRating,0);
  remote.bindings.local.revision=4;assert.equal(match().skillRating,undefined);
  d.owner='user';delete remote.bindings.local;
  local.members[0].skillRating=2;assert.equal(match().skillRating,2);
  d.club.skillReview={sources:{'id:e0':{appliedAt:30}}};assert.equal(match().skillRating,0);
  local.skillReview={sources:{'id:e0':{appliedAt:40,undone:true}}};delete local.members[0].skillRating;
  assert.equal(match({...player(0),skillRating:7}).skillRating,null);
  delete local.skillReview;
  const old=player(0);delete local.members[0].memberId;delete d.club.members[0].memberId;
  assert.equal(match({...old,memberId:c._rsvpMemberId(old)}).skillRating,0);
  assert.equal(match({...old,memberId:'unknown'}).skillRating,undefined);
  c.isTeamSampleMode=()=>true;assert.equal(match(player(1)).skillRating,undefined);
}
async function authAndTeam(){
  const c=app(),api=c.KokAutoSkill,auth={currentUser:{uid:'user'}};
  let release,reads=0;
  Object.assign(c,{auth,user:auth.currentUser,state:()=>({}),call:({action})=>{
    assert.equal(action,'list');reads++;return new Promise(r=>{release=r;});
  }});
  vm.runInContext(cut(cloud,'function ensure(uid)','function storeClub(')+';window.resetSource=resetRatings;',c);
  const initial=c._teamPrepareAutomaticLineup();
  c.resetSource();await new Promise(r=>setImmediate(r));
  assert.equal(c.teamAssignment,null);assert.equal(reads,1);
  release({clubs:[data()]});await initial;
  const both=()=>c.teamAssignment.blue.concat(c.teamAssignment.white);
  assert.deepEqual(Array.from(both(),p=>p.skillRating),[0,-.7,2.253,3,4,5,undefined,undefined]);
  assert.equal(c._directPlayers[0].skillRating,undefined);
  const frozen=both().map(p=>({...p}));c.teamEventSkillPlayer=p=>p.name==='E2E0'?{...p,skillRating:8}:p;
  assert.equal(c._teamSkillInputs()[0].skillRating,8);assert.equal(c._teamSkillInputs(frozen)[0].skillRating,0);
  const manual=c.teamAssignment;manual.blue.push(manual.white.pop());c._teamRefreshAutoRatings(c._teamSkillInputs());
  assert.equal(c.teamAssignment,manual);c._teamCommitRatings(c._teamSkillInputs());
  assert.equal(c.teamAssignment.blue.length,5);assert.equal(both()[0].skillRating,8);
  c.teamAssignment=null;c.doTeamAssign();c.teamEventSkillPlayer=p=>p;
  c._teamRefreshAutoRatings(c._teamSkillInputs());assert.equal(c.teamAssignment,null);
  assert.equal(api.status,'connected');auth.currentUser=null;
  assert.equal(c._teamSkillInputs()[0].skillRating,undefined);
  auth.currentUser=c.user={uid:'user'};c.resetSource();
  const waiting=api.whenReady(()=>c._teamSkillInputs());
  await new Promise(r=>setImmediate(r));auth.currentUser=c.user={uid:'other'};c.resetSource();release({clubs:[data()]});
  assert.equal((await waiting)[0].skillRating,undefined);
  c.call=async()=>{throw Error('offline');};await api.whenReady(()=>{});assert.equal(api.status,'offline');
  assert.equal(c._teamSkillInputs()[0].skillRating,undefined);
}
(async()=>{
  verify(skill);assert.throws(()=>verify(skill.replace('Number.isFinite(best.rating)','Boolean(best.rating)')),assert.AssertionError);
  await authAndTeam();
  assert(team.includes('let participants=inputs.map(')&&team.includes('_teamCommitRatings(participants)'));
  for(const name of ['index','team']){
    const html=fs.readFileSync(name+'.html','utf8');assert(html.includes('js/auto-skill.js?v=')&&html.indexOf('js/auto-skill.js')<html.indexOf('js/roster-cloud.js'));
  }
  console.log('PASS confirmed ratings, fallback, alias scope, identity collisions, source time/undo, auth changes, team freeze, manual moves and mutation');
})().catch(e=>{console.error(e);process.exitCode=1;});
