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
// Both dimensions matter: an 800 × 390 phone in landscape stays on its phone rules.
const tabletQuery=/@media\s*\(min-width:\s*700px\)\s*and\s*\(min-height:\s*600px\)\s*and\s*\(max-width:\s*1366px\)\s*and\s*\(any-pointer:\s*coarse\)\s*\{/;
const dailyBoard=tabletBlock(read('css/minton-ui.css'),tabletQuery);
const liveBoard=tabletBlock(read('css/live.css'),tabletQuery);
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
console.log('tablet layout regression ok');
