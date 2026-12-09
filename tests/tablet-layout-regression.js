const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const memberShell = read('css/member-shell.css');
const appCss = read('css/app.css');
const teamCss = read('css/team.css');
const checkin = read('checkin.html');

assert(memberShell.includes('@media(min-width:700px)'),
  '회원 화면은 iPad 세로 폭부터 적용되는 태블릿 규칙이 필요합니다.');
assert(memberShell.includes('body.km-checkin-page .wrap{') && memberShell.includes('max-width:min(94vw,1040px);'),
  '민턴LIVE 회원 화면을 430px 기둥에 가두면 안 됩니다.');
assert(memberShell.includes('body.km-checkin-page .event-list{') && memberShell.includes('grid-template-columns:repeat(2,minmax(0,1fr));'),
  '태블릿에서는 진행 중·다음 대진을 두 열로 스캔할 수 있어야 합니다.');
assert(memberShell.includes('body.km-checkin-page .official-overview-list{') && memberShell.includes('grid-template-columns:repeat(2,minmax(0,1fr));'),
  '태블릿 임원 현황 명단은 두 열을 사용해야 합니다.');
assert(memberShell.includes('body.km-checkin-page .complete-picker{') && memberShell.includes('width:min(680px,100%);'),
  '태블릿 운영 선택창은 휴대폰 폭에 갇히면 안 됩니다.');
assert(memberShell.includes('body.km-live-page{') && memberShell.includes('max-width:min(94vw,1120px)!important;'),
  '팀전 실중계는 태블릿 가로 공간을 사용해야 합니다.');
assert(memberShell.includes('body.km-rsvp-page .wrap{') && memberShell.includes('max-width:min(94vw,960px);'),
  '팀전 참가 화면도 태블릿 폭을 사용해야 합니다.');
assert(checkin.includes('class="event-row event-undo"'),
  '되돌리기 행은 태블릿 두 열에서 전체 폭을 차지할 식별자가 필요합니다.');

for(const [name, css] of [['민턴LIVE 관리자', appCss], ['팀전LIVE 관리자', teamCss]]){
  assert(css.includes('@media(min-width:700px) and (max-width:1100px)'),
    `${name}에 태블릿 운영 규칙이 필요합니다.`);
  assert(css.includes('max-width:min(720px,calc(100vw - 64px));'),
    `${name}의 명부·대진 조작창은 태블릿 폭을 사용해야 합니다.`);
}

// Verify that tablet type actually binds to the buttons/labels emitted by each board.
function tabletBlock(css, query) {
  const match=query.exec(css);
  assert(match,'tablet board media query is missing');
  const body=css.slice(match.index+match[0].length);
  let depth=1;
  for(let i=0;i<body.length;i++){
    if(body[i]==='{')depth++;
    if(body[i]==='}'&&--depth===0)return body.slice(0,i);
  }
  assert.fail('unclosed tablet board media query');
}
// The daily board and its tools also apply beyond 1366px. Both minimum dimensions matter: an 800 × 390 phone in landscape stays on its phone rules.
const teamBoardQuery=/@media\s*\(min-width:\s*700px\)\s*and\s*\(min-height:\s*600px\)\s*and\s*\(max-width:\s*1366px\)\s*and\s*\(any-pointer:\s*coarse\)\s*\{/;
const tabletQuery=/@media\s*\(min-width:\s*700px\)\s*and\s*\(min-height:\s*600px\)\s*and\s*\(any-pointer:\s*coarse\)\s*\{/;
const mintonCss=read('css/minton-ui.css');
const dailyBoard=tabletBlock(mintonCss,tabletQuery);
const liveBoard=tabletBlock(read('css/live.css'),teamBoardQuery);
const dailyJs=read('js/daily.js'),liveJs=read('js/live-view.js');
for(const [board,selector,markup,hook] of [
  [dailyBoard,'#dailyMatchList .daily-court-title',dailyJs,'class="daily-court-title"'],
  [dailyBoard,'#dailyMatchList .daily-active-player',dailyJs,'class="daily-active-player"'],
  [dailyBoard,'#dailyUrgentBox .daily-next-player',dailyJs,'class="daily-next-player"'],
  [dailyBoard,'#eventPanel .event-court-badge b',checkin,'class="event-court-badge"><b>'],
  [dailyBoard,'#eventPanel .event-active-player',checkin,'class="event-active-player'],
  [dailyBoard,'#eventPanel .event-next-player',checkin,'class="event-next-player'],
  [liveBoard,'body.km-live-page .live-board :is(.current-panel,.next-panel) .live-court',liveJs,'class="live-court"'],
  [liveBoard,'body.km-live-page .live-board :is(.current-panel,.next-panel) .live-player',liveJs,"const cls='live-player'"]
]){
  const rules=Array.from(board.matchAll(/([^{}]+)\{([^{}]+)\}/g));
  assert(markup.includes(hook) && rules.some(([,selectors,style])=>{
    if(!selectors.includes(selector))return false;
    const token=style.match(/font-size:\s*var\((--[\w-]+)\)/)?.[1];
    if(token){
      const scope=selector.split(' ')[0];
      const values=rules.filter(([_,roots])=>roots.includes(scope)).flatMap(([,,declarations])=>{
        const match=declarations.match(new RegExp(token+':\\s*([.\\d]+)rem'));
        return match?[Number(match[1])]:[];
      });
      return values.length>1 && values[0]*16>=26 && values.every((n,i)=>i===0||n>values[i-1]);
    }
    const size=style.match(/font-size:\s*(?:clamp\(\s*)?([.\d]+)(rem|px)\b/);
    return size && Number(size[1])*(size[2]==='rem'?16:1)>=26;
  }),selector+' must give the rendered court/name a readable tablet size');
}
for(const file of ['index.html','checkin.html'])assert(read(file).includes('href="css/minton-ui.css'));
assert(read('view.html').includes('href="css/live.css'));

// Use the same touch/width/height boundary as the board, including when tools live
// in a separate media block. Ordinary desktop and short landscape phones keep their sizes.
const tabletStyles=[...mintonCss.matchAll(new RegExp(tabletQuery,'g'))]
  .map(match=>tabletBlock(mintonCss.slice(match.index),tabletQuery));
const toolStyles=tabletStyles.find(block=>block.includes('#officialStatusFilter'));
assert(toolStyles,'운영 도구의 상세 화면에도 태블릿 전용 규칙이 필요합니다.');
const otherStyles=tabletStyles.reduce((css,block)=>css.replace(block,''),mintonCss);
assert(!/--tool-(?:touch|name|action|detail)\s*:/.test(otherStyles),
  '운영 도구의 태블릿 크기가 스마트폰이나 마우스 전용 PC에 적용되면 안 됩니다.');
const toolRules=new Map();
for(const [,selectors,body] of toolStyles.replace(/\/\*[\s\S]*?\*\//g,'').matchAll(/([^{}]+)\{([^{}]+)\}/g)){
  // Top-level commas separate selectors. Commas inside :is() share the same parent.
  for(const selector of selectors.trim().split(/,(?![^()]*\))/)){
    const group=selector.match(/:is\(([^()]+)\)/);
    const expanded=group?group[1].split(',').map(item=>selector.replace(group[0],item.trim())):[selector];
    for(const item of expanded){
      const key=item.trim();
      toolRules.set(key,(toolRules.get(key)||'')+';'+body);
    }
  }
}
function styleValue(selector,property){
  return [...(toolRules.get(selector)||'').matchAll(new RegExp('(?:^|;)\\s*'+property+':\\s*([^;]+)','g'))].at(-1)?.[1].trim();
}
function pixels(selector,property){
  let value=styleValue(selector,property)||'';
  const token=value.match(/^var\((--[\w-]+)\)/)?.[1];
  if(token)value=styleValue('.km-checkin-page',token)||'';
  const size=value.match(/^([\d.]+)(px|rem)(?:\s*!important)?$/);
  assert(size,selector+' '+property+' 태블릿 크기를 찾을 수 없습니다.');
  return Number(size[1])*(size[2]==='rem'?16:1);
}
// Each check pairs an actual action/label emitted by checkin.html with its selector.
const picker='#replacePicker.complete-picker-backdrop ';
for(const [markup,selector,property,min] of [
  ['<b>선수 교체</b>','#officialQuickMenu b','font-size',20],
  ['class="official-task-head"><h2','#officialTaskDialog .official-task-head h2','font-size',24],
  ['data-out-id="','#officialTaskList [data-kind="match"] .official-task-actions button','font-size',21],
  ['data-order-delta="','#officialTaskList [data-kind="order"] .official-task-actions button','min-height',52],
  ['class="official-task-teams"><span>','#officialTaskList .official-task-teams','font-size',21],
  ['id="officialStatusFilter"','#officialStatusFilter','height',52],
  ['class="official-status-identity"><b>','#officialTaskList .official-status-identity b','font-size',21],
  ['data-status-action="','#officialTaskList .official-status-actions button','min-height',52],
  ['class="replace-picker-row${c.swap?',picker+'.replace-picker-row','min-height',56],
  ['<b>${esc(c.name)}</b><span>${esc(c.meta)}</span>',picker+'.replace-picker-row b','font-size',21],
  ['data-compose-player="${esc(c.id)}"',picker+'.replace-picker-row span','font-size',16],
  ['class="rp-go"',picker+'.rp-go','min-height',52],
  ['class="rp-clear"',picker+'.rp-clear','font-size',18],
  ['class="event-official-complete"','#eventPanel .event-official-complete','min-height',52],
  ['class="event-undo-btn"','#eventPanel .event-undo-btn','min-height',52],
  ['class="official-overview-actions"','#officialPanel .official-overview-actions button','font-size',18],
  ['class="official-roster-browse"','#officialPanel .official-roster-browse','min-height',52],
  ['id="guestProfileForm"','#guestProfileDialog select','min-height',52]
]){
  assert(checkin.includes(markup),'운영자 상세 화면에서 찾을 수 없는 요소 '+markup);
  assert(pixels(selector,property)>=min,selector+' '+property+' ≥ '+min+'px');
}
console.log('tablet layout regression ok');
