'use strict';
const assert = require('node:assert/strict');
const read = name => require('node:fs').readFileSync(require('node:path').join(__dirname,'..',name),'utf8');
const screen = read('css/field-ui.css');
const sw = read('sw.js');
for(const key of ['team','index','view','checkin','board','rsvp']){
  const head = read(key+'.html').split('</head>')[0];
  const css = head.match(/<link rel="stylesheet" href="css\/field-ui\.css\?v=([\d.]+)">/g);
  assert.equal(css?.length,1,key);
  assert(head.indexOf(css[0])>head.indexOf('css/minton-ui.css'),key);
}
assert.equal(sw.split('/badminton/css/field-ui.css').length,3);
assert.match(screen,/@media screen\s*\{/);
assert(!/url\(|@import/.test(screen));
assert.match(screen,/--accent:#ff7b1d/);
assert.match(screen,/\.bnav-btn\.active \.bnav-icon\s*\{[^}]*var\(--accent-ring\)/);
assert.match(screen,/\.bracket-pick button,[^{]+\{[^}]*min-width:44px; min-height:44px/);
assert.match(screen,/\.win-row \.win-btn,[^{]+\.result-entry button\s*\{[^}]*min-height:48px!important/);
assert.match(screen,/min-width:700px[^]+\.tm-name,[^{]+\.live-player\s*\{[^}]*clamp\(26px,3.65vw,34px\)/);
assert.match(screen,/\.win-btn:has\(\.win-dot\.blue\)[^{]*\{ --side:var\(--ui-blue\)/);
assert.match(screen,/\.win-btn:has\(\.win-dot\.red\)[^{]*\{ --side:var\(--ui-red\)/);
// The AI desk needs the game number even when the court is different.
const live=read('js/live-view.js');
const render=live.slice(live.indexOf('function buildLiveMatchCard('),live.indexOf('function buildCurrentPanel('));
function card(official,num){
  const build=require('node:vm').runInNewContext(render+';buildLiveMatchCard',{
    _canFixResult:()=>official,esc:String,_settled:()=>false,_isImminentMatch:()=>false,
    buildResultInputControls:()=>'',_usesFixedTeams:()=>true,_playerLine:()=>''
  });
  return build({num,court:2,round:3,type:'남복'},{},{next:true});
}
assert.match(card(true,7),/2코트[^]+7번 경기/);
assert.doesNotMatch(card(false,7),/field-match-number|changeTeamCourt/);
assert.doesNotMatch(card(true,undefined),/field-match-number/);
console.log('Field controls, tablet labels and officer-only game numbers passed');
