const assert=require('assert');
const fs=require('fs');
const path=require('path');
const vm=require('vm');

const root=path.join(__dirname,'..');
const teamSrc=fs.readFileSync(path.join(root,'js','team.js'),'utf8');
const dailySrc=fs.readFileSync(path.join(root,'js','daily.js'),'utf8');
const liveSrc=fs.readFileSync(path.join(root,'js','live-view.js'),'utf8');
const checkin=fs.readFileSync(path.join(root,'checkin.html'),'utf8');
const indexHtml=fs.readFileSync(path.join(root,'index.html'),'utf8');
const teamHtml=fs.readFileSync(path.join(root,'team.html'),'utf8');

function functionSource(src,name,nextName){
  const start=src.indexOf(`function ${name}`);
  const end=src.indexOf(`function ${nextName}`,start+1);
  const endAsync = end >= 6 && src.slice(end-6, end) === 'async ' ? end-6 : end;
  assert(start>=0&&end>start,`${name} 함수 범위를 찾을 수 있어야 합니다.`);
  return src.slice(start,endAsync);
}

assert(indexHtml.includes('id="memberOfficial"')&&teamHtml.includes('id="memberOfficial"'),'두 LIVE 명부에서 같은 클럽 임원 체크를 제공해야 합니다.');
assert(teamSrc.includes('isClubOfficial:!!p.isClubOfficial'),'팀 배정과 저장에서 임원 역할을 보존해야 합니다.');
assert(teamSrc.includes('isClubOfficial:!!m.isClubOfficial'),'명부에서 팀전 참가자로 임원 역할을 전달해야 합니다.');
assert(teamSrc.includes('clubOfficials:currentParticipants.filter'),'현재 참가한 임원만 팀전 운영 명단에 포함해야 합니다.');
assert(liveSrc.includes('viewer.isClubOfficial'),'팀전 회원 페이지에서 클럽 임원의 승패 입력을 허용해야 합니다.');
assert(dailySrc.includes('officialOpsV1:true'),'민턴LIVE 회원 페이지에 임원 운영 기능 계약을 게시해야 합니다.');
assert(dailySrc.includes('officialArrivalV1:true'),'민턴LIVE 세션이 임원의 지각 선수 참가 등록 기능을 명시해야 합니다.');
assert(dailySrc.includes('arrivalCandidates:_dailyOfficialArrivalCandidates()'),'임원 화면에는 관리자 원본이 승인한 해당 클럽 참가 후보만 게시해야 합니다.');
assert(dailySrc.includes('officialQueueYieldV1:true'),'민턴LIVE 세션이 임원의 다음 대진 순서 조정 기능을 명시해야 합니다.');
assert(dailySrc.includes('officialQueueYieldOneStepV1:true'),'민턴LIVE 세션이 임원의 한 경기 이동 기능을 명시해야 합니다.');
assert(!dailySrc.includes('officialQueueYieldV2:true'),'구버전 캐시 화면에 다중 순번 이동 기능을 다시 열면 안 됩니다.');
assert(dailySrc.includes('officialQueueCardOpsV1:true'),'민턴LIVE 세션이 임원의 카드 내 입장·이번만 뒤로 기능을 명시해야 합니다.');
assert(dailySrc.includes('officialAutoHandoffV1:!!_dailyOfficialInviteHash'),'민턴LIVE 세션은 서버 즉시 처리가 준비된 경우에만 다음 대진 자동 투입 기능을 명시해야 합니다.');
assert(dailySrc.includes('officialOperationUndoV1:true'),'민턴LIVE 세션이 임원의 입장·순서 작업 취소 기능을 명시해야 합니다.');
assert(dailySrc.includes('isClubOfficial:!!p.isClubOfficial'),'민턴LIVE 참가자 세션에 임원 역할을 전달해야 합니다.');
assert(dailySrc.includes('maxClaims:Math.min(20,Math.max(8,_dailyPlayers.filter(player=>player.isClubOfficial||player.isTemporaryOfficial).length*2+2))'),'카카오·Safari·PWA를 오가는 임원·운영진 기기를 충분히 연결할 수 있어야 합니다.');
assert(dailySrc.includes("source:'club-official-complete'"),'임원 경기 종료는 관리자 원본에서 별도 출처로 기록해야 합니다.');
assert(functionSource(dailySrc,'importDirectFromDaily','openEditDirectPlayer').includes('isClubOfficial:!!p.isClubOfficial'),'민턴LIVE 참가자를 팀전으로 가져올 때 임원 역할을 보존해야 합니다.');
assert(functionSource(dailySrc,'dailyReset','_dailyFinishPlanInfo').includes('_dailyStopOperatorHeartbeat'),'민턴LIVE 초기화 시 운영 연결과 화면 켜짐 요청을 정리해야 합니다.');
assert(checkin.includes('클럽 임원 운영'),'회원 페이지에서 임원 중심 운영 화면을 제공해야 합니다.');
assert(checkin.indexOf('id="officialPanel"')<checkin.indexOf('id="afterPartyPanel"'),'임원 운영 현황은 개인 카드 다음, 뒷풀이 정보보다 먼저 보여야 합니다.');
assert(checkin.includes('${officialOperationsSummaryHtml(p)}'),'임원이 이름을 선택한 뒤에도 운영 현황이 임원 패널 안에 표시되어야 합니다.');
// 브랜드 표기: 개명 때 앞에 한 번 더 붙는 사고가 있었습니다(회원 화면 제목·공유 시트).
[['index.html',indexHtml],['team.html',teamHtml],['checkin.html',checkin],['js/daily.js',dailySrc],['js/team.js',teamSrc],['js/live-view.js',liveSrc]]
  .forEach(([name,src])=>assert(!src.includes('민턴LIVE 민턴LIVE'),`${name} 에 브랜드가 두 번 붙어 있습니다.`));
// 2026-09-03 운영자: "LIVE 가 너무 많이 중복된다 — 상단에 민턴LIVE 탭이 눌렸으니
// 지금 메뉴는 「상황판」이라는 표시만으로 충분하다." 브랜드 표기(붉은 LIVE)는 헤더 h1 과
// 모드 필이 맡고, 운영 보드 제목은 메뉴 이름만 쓴다.
assert(indexHtml.includes('<h3 class="daily-dashboard-title">상황판</h3>'),
  '운영 보드 제목은 메뉴 이름(상황판)만 써야 합니다.');
assert(!indexHtml.includes('민턴<span class="brand-live">LIVE</span> 상황판'),
  '보드 제목에 브랜드를 다시 붙이면 헤더·모드 필과 세 겹이 됩니다.');
assert(indexHtml.includes('<span class="brand-mark">민턴<span class="brand-live">LIVE</span></span>'),
  '브랜드 표기(붉은 LIVE)는 헤더·모드 필에 남아 있어야 합니다.');
// 눈썹 「LIVE」는 두 운영 보드에서 함께 뺐다 — 한쪽만 되살리면 두 화면이 갈라진다.
assert(!indexHtml.includes('daily-dashboard-kicker') && !teamHtml.includes('auto-flow-kicker'),
  '운영 보드 눈썹 LIVE 는 두 화면 모두에서 빠져 있어야 합니다.');
// 관리자 화면에도 같은 흐름이 있어야 합니다: 대시보드 숫자로 바로 걸러 보고, 기본은 이름순.
assert(dailySrc.includes("onclick=\"setDailyPlayerFilter('${f}')\""),'관리자 대시보드 숫자를 눌러 해당 상태만 볼 수 있어야 합니다.');
assert(dailySrc.includes("let _dailyPlayerSort='name'"),'관리자 선수 목록 기본 정렬은 이름순이어야 합니다.');
// 파트너 지정(게임신청)은 임원·관리자 양쪽에서 가능해야 합니다.
assert(checkin.includes('data-official-partner-panel'),'임원 화면에 파트너 지정 패널이 있어야 합니다.');
// 임원·운영진도 일반 선수와 똑같이 대진에 들어갑니다. 대진 후보에서 빼면 안 됩니다.
const matchmaker=fs.readFileSync(path.join(root,'functions','daily-server-matchmaker.js'),'utf8');
assert(!/isClubOfficial|isTemporaryOfficial/.test(matchmaker),'대진 생성은 임원 여부를 보지 않아야 합니다.');
assert(!/isClubOfficial/.test(functionSource(dailySrc,'_dailyEligible','_dailyFairActual')),'관리자 대진 후보에서 임원을 빼면 안 됩니다.');
// v561(운영자 결정): 파트너 지정 도구는 임원 화면에 이어 관리자에서도 뺐습니다
// — 「다음 대진 짜기」가 대신합니다. 모드 코드는 남기되 진입 버튼은 없어야 합니다.
assert(!/\['pair',[^\]]*파트너 지정/.test(dailySrc)&&!/mode\('pair'/.test(dailySrc),
  '관리자 도구 줄에 파트너 지정 버튼이 남아 있으면 안 됩니다.');
// v562: 운영 도구는 임원 화면처럼 **상황판 안** 한 곳에만 둡니다.
assert(indexHtml.includes('id="dailyDashboardTools"'),'상황판에 운영 도구 자리가 있어야 합니다.');
assert(/toolsBox\.innerHTML=_dailyPlayerToolsHtml\(\)/.test(dailySrc),'도구 줄을 상황판에 그려야 합니다.');
assert(!/list\.innerHTML=_dailyPlayerToolsHtml\(\)/.test(dailySrc),
  '선수 목록에 도구 줄을 또 그리면 진입점이 둘이 됩니다.');
assert(!indexHtml.includes('id="dailyFinishBtn"'),
  '마무리는 상황판 도구 하나로 — 제어 줄의 중복 버튼은 없어야 합니다.');
assert(/act\('dailyToggleFinishMode\(\)'/.test(dailySrc),'마무리가 상황판 도구에 있어야 합니다.');
// 관리자 선수 목록은 임원 화면과 같은 구조여야 합니다: 행에서 바로 처리하고, 시트(모달)는 없습니다.
const dailyRowActions=functionSource(dailySrc,'_dailyPlayerRowActions','_dailyPlayerToolsHtml');
['복귀','휴식','종료'].forEach(label=>assert(dailyRowActions.includes(`label:'${label}'`),`관리자 선수 행에 ${label} 버튼이 있어야 합니다.`));
assert(dailyRowActions.includes("onclick=\"dailySetStatus('${p.id}'"),'관리자 선수 행의 버튼이 상태를 바로 바꿔야 합니다.');
assert(['pair','helper'].every(mode=>dailySrc.includes(`_dailyPlayerTool==='${mode}'`)),'파트너 지정·운영진 모드는 유지되어야 합니다.');
assert(!dailySrc.includes("_dailyPlayerTool==='rename'")&&!dailySrc.includes("mode('rename'")&&!dailySrc.includes("mode('remove'"),'이름 수정·선수 삭제를 위해 상단 도구 모드를 다시 두면 안 됩니다.');
assert(dailySrc.includes('${_dailyGuestRenameButton(p)}'),'관리자 선수 카드에 게스트 이름 수정 버튼을 그려야 합니다.');
assert(checkin.includes('${officialGuestRenameButton(player,item,selected.key)}')&&!checkin.includes("setOfficialOverviewMode('rename')"),'임원 화면도 게스트 이름 옆 수정 버튼 하나로 통일해야 합니다.');
assert(dailySrc.includes('${_dailyPlayerRemoveButton(p)}'),'관리자 선수 카드에 직접 삭제 버튼을 그려야 합니다.');
assert(checkin.includes('${officialPlayerRemoveButton(player,item,selected.key)}')&&!checkin.includes("setOfficialOverviewMode('remove')"),'임원 화면도 선수 이름 옆 삭제 버튼 하나로 통일해야 합니다.');
// 운영진 입구는 하나여야 합니다 — 전용 카드는 도구 모드로 옮기며 없앴습니다.
assert(!dailySrc.includes('dailyRenderTemporaryOfficials')&&!indexHtml.includes('id="dailyTemporaryOfficials"'),'운영진 전용 카드가 남아 있으면 지정 입구가 둘이 됩니다.');
assert(dailySrc.includes("dailySetTemporaryOfficial('${p.id}',true)")&&dailySrc.includes("dailySetTemporaryOfficial('${p.id}',false)"),'선수 행에서 운영진을 지정·해제할 수 있어야 합니다.');
assert(dailySrc.includes('const DAILY_TEMPORARY_OFFICIAL_LIMIT=4'),'화면에 표시하는 운영진 상한은 서버 TEMPORARY_OFFICIAL_LIMIT 과 같아야 합니다.');
assert(/TEMPORARY_OFFICIAL_LIMIT\s*=\s*4/.test(fs.readFileSync(path.join(root,'functions','daily-official-engine.js'),'utf8')),'서버 운영진 상한이 바뀌면 화면 표시도 함께 고쳐야 합니다.');
assert(functionSource(dailySrc,'setDailyPlayerFilter','_dailyUpdatePlayerSortButtons').includes("_dailyPlayerTool=''"),'상태 숫자를 누르면 켜 둔 도구 모드를 닫아 엉뚱한 선수를 지정하지 않아야 합니다.');
assert(!dailySrc.includes('dailyOpenPlayerSheet')&&!indexHtml.includes('id="dailyPlayerSheet"'),'관리자 선수 시트(모달)는 행 처리로 대체되어 남아 있으면 안 됩니다.');
assert(['전체','현장','경기중','대기','휴식','종료','도착 전','뒷풀이'].every(label=>checkin.includes(`label:'${label}'`)),'임원 운영 현황에는 전체·현장 상태와 뒷풀이 신청 인원이 있어야 합니다.');
assert(indexHtml.includes('임원이 두 선수를 접수합니다.')&&indexHtml.includes('휴식·종료 옆의 작은 뒷풀이 버튼으로 직접 신청하거나 취소합니다.'),'사용 안내도 임원 파트너 접수와 회원 뒷풀이 신청 정책을 따라야 합니다.');
assert(!checkin.includes('관리자 앱 연결 필요'),'임원 화면이 시스템 관리자 호출을 일상 운영의 전제로 보여주면 안 됩니다.');
assert(checkin.includes("serverReady?'서버 즉시 처리'"),'임원에게 현재 운영 연결 상태를 짧게 보여줘야 합니다.');
assert(!checkin.includes('id="officialSupportNote"'),'클럽 임원 도구에 일상 운영 설명을 길게 노출하면 안 됩니다.');
const officialShare=functionSource(dailySrc,'dailyShareOfficialLink','dailyResumeCheckin');
assert(officialShare.includes('링크를 열고 내 이름을 선택하세요.'),'임원 링크 공유 문구도 바로 행동할 한 문장만 제공해야 합니다.');
assert(!officialShare.includes('새 대진은 미리 준비된 범위까지 이어집니다.'),'카카오톡 공유 문구에 상세 운영 설명을 다시 넣으면 안 됩니다.');
const officialPush=functionSource(checkin,'pushOfficialRequest','sendOfficialPartnerReservation');
assert(!officialPush.includes("if(!operatorConnected())"),'운영 연결이 잠시 끊겨도 임원 요청 저장을 막으면 안 됩니다.');
assert(officialPush.includes("httpsCallable('submitDailyOfficialRequest')"),'임원 운영 링크에서는 관리자 앱을 기다리지 않고 서버 함수가 요청을 즉시 처리해야 합니다.');
assert(officialPush.includes("db.ref(checkinPath()+'/requests/'+req.operationId)"),'서버 권한이 없는 구 링크도 관리자 앱이 켜져 있으면 기존 자동 처리 방식으로 이어져야 합니다.');
assert(checkin.includes('OFFICIAL_OPERATION_TTL_MS=30*60*1000')&&dailySrc.includes('DAILY_OFFICIAL_OPERATION_TTL_MS=30*60*1000'),'관리자가 한 경기 동안 자리를 비워도 임원 요청이 만료되지 않아야 합니다.');
assert(checkin.includes("source:'club-official-support'"),'임원 요청을 일반 회원 요청과 구분해야 합니다.');
const officialOverviewSandbox={};
vm.createContext(officialOverviewSandbox);
vm.runInContext(`
${liveSrc.slice(liveSrc.indexOf('function _settled(m)'), liveSrc.indexOf('function _matchKey'))}
let officialOverviewFilter='';
let session={capabilities:{officialPartnerOpsV1:true,temporaryOfficialV1:true},reservations:[],event:{},players:[
  {id:'o',name:'운영임원',status:'wait',games:2,isClubOfficial:true},
  {id:'p',name:'경기회원',status:'playing',games:1},
  {id:'r',name:'휴식회원',status:'rest',games:3},
  {id:'d',name:'종료회원',status:'done',games:4},
  {id:'l1',name:'도착전1',status:'planned',games:0},
  {id:'l2',name:'도착전2',status:'invited',games:0},
  {id:'w',name:'대기회원',status:'wait',games:1},
  {id:'x',name:'오등록취소',status:'planned',games:0,registrationCancelled:true}
]};
let partyResponses={o:{attending:true},r:{attending:true}};
function visibleUnscheduledCount(){return session.players.filter(player=>player.status==='wait').length;}
function esc(value){return String(value||'');}
function obIcon(){return '';}
function compactLabel(status){return ({wait:'참가 중',playing:'경기중',rest:'휴식 중',done:'운동 종료',planned:'도착 전',invited:'도착 전'})[status]||status;}
function render(){}
function setTimeout(){}
const document={getElementById(){return null;}};
// 명단 행의 액션 버튼이 쓰는 최소 환경
function eventFlowPaused(){return !!session?.event?.paused;}
let sendingKey='';
let claimingOfficial=false;
function officialArrivalPlayers(){
  return (session?.players||[])
    .filter(p=>p&&p.name&&['invited','planned'].includes(p.status))
    .map(p=>({candidateKey:'player:'+p.id,kind:'existing',playerId:p.id,name:p.name}));
}
function officialPartnerReservedIds(){
  const ids=new Set();
  (session?.reservations||[]).forEach(r=>(r.team1||[]).forEach(id=>ids.add(String(id))));
  return ids;
}
${functionSource(checkin,'isLiveOperatorPlayer','selectedOfficialPlayer')}
${functionSource(checkin,'voteSummary','renderVoteSummary')}
${functionSource(checkin,'afterPartyPlayers','afterPartyRosterText')}
${functionSource(checkin,'officialOverviewPlayers','renderBalancePolicy')}
this.api={
  players:officialOverviewPlayers,
  html:officialOperationsSummaryHtml,
  filter(value){officialOverviewFilter=value;},
  mode(value){officialOverviewMode=value;},
  currentMode(){return officialOverviewMode;},
  currentPick(){return officialPartnerPickId;},
  filterAction(value){setOfficialOverviewFilter(value);}
};
`,officialOverviewSandbox);
assert.strictEqual(officialOverviewSandbox.api.players('total').length,7,'임원 등록 집계는 오등록 취소 선수를 제외해야 합니다.');
assert.strictEqual(officialOverviewSandbox.api.players('current').length,4,'현장 집계는 대기·경기중·휴식 회원을 모두 포함해야 합니다.');
assert.strictEqual(officialOverviewSandbox.api.players('preArrival').length,2,'도착 전 명단은 planned와 invited를 함께 보여야 합니다.');
const officialOverviewHtml=officialOverviewSandbox.api.html({id:'o',name:'운영임원',status:'wait',isClubOfficial:true});
// 운영 현황 명단에서 바로 상태를 바꿀 수 있어야 합니다(드롭다운에서 다시 찾지 않도록).
officialOverviewSandbox.api.filter('wait');
const officialWaitHtml=officialOverviewSandbox.api.html({id:'o',name:'운영임원',status:'wait',isClubOfficial:true});
assert(officialWaitHtml.includes('official-overview-actions'),'운영 현황 명단에 상태 변경 버튼이 있어야 합니다.');
assert(officialWaitHtml.includes("sendOfficialPlayerStatus('o','rest'"),'명단 버튼은 그 회원을 바로 지정해 처리해야 합니다.');
// 운영 도구를 전부 운영 현황 명단으로 모았습니다(2026-08-03 운영자 결정).
// 파트너·운영진은 가끔 쓰는 기능이라 평소 명단에는 안 나오고,
// 상단 도구 버튼으로 모드를 켰을 때만 보입니다(운영자 요청 2026-08-03).
assert(!officialWaitHtml.includes('setOfficialPartnerPick'),'평소 명단에는 상태 버튼만 보여야 합니다.');
assert(officialWaitHtml.includes('official-overview-tool'),'상단에 파트너·운영진 도구 버튼이 있어야 합니다.');
officialOverviewSandbox.api.mode('partner');
const officialPartnerModeHtml=officialOverviewSandbox.api.html({id:'o',name:'운영임원',status:'wait',isClubOfficial:true});
assert(officialPartnerModeHtml.includes('setOfficialPartnerPick'),'파트너 모드에서는 명단에서 두 선수를 고를 수 있어야 합니다.');
officialOverviewSandbox.api.mode('helper');
assert(officialOverviewSandbox.api.html({id:'o',name:'운영임원',status:'wait',isClubOfficial:true}).includes('sendOfficialTemporaryGrant'),
  '운영진 모드에서는 명단에서 지정할 수 있어야 합니다.');
officialOverviewSandbox.api.mode('');
// 도구 모드를 켜 둔 채 다른 숫자를 누르면 자동으로 닫혀야 합니다.
// 켜 둔 걸 잊고 엉뚱한 사람을 지정하는 사고를 막습니다.
officialOverviewSandbox.api.mode('partner');
officialOverviewSandbox.api.filterAction('rest');
assert.strictEqual(officialOverviewSandbox.api.currentMode(),'','다른 숫자를 누르면 도구 모드가 닫혀야 합니다.');
assert.strictEqual(officialOverviewSandbox.api.currentPick(),'','도구 모드가 닫히면 고르던 선수도 초기화해야 합니다.');
assert(checkin.includes("officialOverviewMode='';   // 접수까지 끝났으니 평소 화면으로 돌아갑니다"),'두 선수를 다 고르면 파트너 모드가 닫혀야 합니다.');
officialOverviewSandbox.api.filter('preArrival');
const officialPreHtml=officialOverviewSandbox.api.html({id:'o',name:'운영임원',status:'wait',isClubOfficial:true});
assert(officialPreHtml.includes('sendOfficialArrival'),'도착 전 회원은 명단에서 바로 참가 등록할 수 있어야 합니다.');
officialOverviewSandbox.api.filter('party');
assert(officialOverviewSandbox.api.html({id:'o',name:'운영임원',status:'wait',isClubOfficial:true}).includes('toggleAfterParty'),
  '뒷풀이 명단에서 바로 신청을 취소할 수 있어야 합니다.');
// 낡은 드롭다운 섹션은 남아 있으면 안 됩니다.
['officialArrivalToolsHtml','officialPlayerStatusToolsHtml','officialPartnerToolsHtml','officialTemporaryToolsHtml']
  .forEach(function(call){
    assert(checkin.indexOf('$' + '{' + call + '(p,disabled)}') < 0, '임원 패널에 낡은 섹션이 남아 있습니다: ' + call);
  });
assert(!checkin.includes('jumpToOfficialMemberStatus'),'상단 회원 상태 수정 바로가기는 제거되어야 합니다.');
officialOverviewSandbox.api.filter('');
assert(officialOverviewHtml.includes('운영 현황')&&officialOverviewHtml.includes('현장 4명'),'임원 패널에서 현재 현장 인원을 바로 확인할 수 있어야 합니다.');
assert.strictEqual((officialOverviewHtml.match(/official-overview-stat/g)||[]).length,8,'임원 현황에는 7개 상태와 뒷풀이 버튼이 정확히 한 번씩 있어야 합니다.');
officialOverviewSandbox.api.filter('party');
const officialPartyHtml=officialOverviewSandbox.api.html({id:'o',name:'운영임원',status:'wait',isClubOfficial:true});
assert(officialPartyHtml.includes('뒷풀이 2명')&&officialPartyHtml.includes('운영임원')&&officialPartyHtml.includes('휴식회원'),'뒷풀이 숫자를 누르면 신청자 명단을 바로 보여야 합니다.');
officialOverviewSandbox.api.filter('rest');
const officialRestHtml=officialOverviewSandbox.api.html({id:'o',name:'운영임원',status:'wait',isClubOfficial:true});
assert(officialRestHtml.includes('휴식회원')&&!officialRestHtml.includes('종료회원'),'상태 숫자를 누르면 해당 회원 명단만 펼쳐져야 합니다.');
assert.strictEqual(officialOverviewSandbox.api.html({id:'w',name:'대기회원',status:'wait',isClubOfficial:false}),'','일반 회원에게 관리자용 운영 현황을 노출하면 안 됩니다.');
const memberQueueNotice=functionSource(checkin,'nextQueueNoticeHtml','refreshMyQueueNotice');
assert(!memberQueueNotice.includes('sendQueueEnterFree'),'일반 회원의 다음 대진 카드에서 직접 입장 처리를 제공하면 안 됩니다.');
assert(!memberQueueNotice.includes('openCourtCompletePicker'),'일반 회원의 다음 대진 카드에서 코트 선택을 제공하면 안 됩니다.');
assert(memberQueueNotice.includes('sendQueueRestPass'),'일반 회원은 입장 직전에도 조금 쉬고 요청을 보낼 수 있어야 합니다.');
assert(!memberQueueNotice.includes('sendQueueDefer')&&!memberQueueNotice.includes('이번만 뒤로'),'일반 회원의 다음 대진 카드에는 이번만 뒤로 권한을 노출하면 안 됩니다.');
const memberEventBoard=functionSource(checkin,'renderEvent','render');
assert(memberEventBoard.includes('const next=nextList.map((m,index)=>'),'회원 LIVE 현황은 코트 수로 정리된 다음 대진 순서를 그대로 표시해야 합니다.');
assert(!memberEventBoard.includes('sendQueueEnterFree'),'일반 회원 상황판에서도 직접 입장 처리를 제공하면 안 됩니다.');
assert(!memberEventBoard.includes('openCourtCompletePicker'),'일반 회원 상황판에서도 코트 선택을 제공하면 안 됩니다.');
assert(memberEventBoard.includes('sendQueueRestPass'),'일반 회원 상황판의 조금 쉬고 요청은 유지해야 합니다.');
const memberEventRenderSandbox={};
vm.createContext(memberEventRenderSandbox);
vm.runInContext(`
${liveSrc.slice(liveSrc.indexOf('function _settled(m)'), liveSrc.indexOf('function _matchKey'))}
const eventPanel={className:'',innerHTML:''};
const nextRows=Array.from({length:5},(_,index)=>({
  idx:index+1,queueId:'q'+(index+1),cueState:index===4?'free':'ready',
  t1:['A'+index,'B'+index],t2:['C'+index,'D'+index],playerIds:['a'+index,'b'+index,'c'+index,'d'+index]
}));
let session={players:[{id:'viewer',isClubOfficial:false}],event:{
  updatedAt:Date.now(),completed:0,activeCount:0,courts:3,nextTarget:3,active:[],next:nextRows,
  expected:[
    {idx:6,t1:['E1','E2'],t2:['E3','E4']},
    {idx:7,t1:['F1','F2'],t2:['F3','F4']}
  ]
}};
const officialFinishGuard=undefined;
let officialRequests=[],sendingKey='',claimingOfficial=false;
const document={getElementById:id=>id==='eventPanel'?eventPanel:null};
function getLastSent(){return {playerId:'viewer'};}
function isLiveOperatorPlayer(player){return !!(player&&(player.isClubOfficial||player.isTemporaryOfficial));}
function eventNextList(){return session.event.next.slice(0,session.event.nextTarget).map((item,index)=>({...item,idx:index+1}));}
function getLastComplete(){return {operation:'queue-yield',token:'old-official-action',remainingSec:30};}
function afterPartyNames(){return [];}
function placeEventPanelForViewer(){}
function esc(value){return String(value??'');}
function nextTeamLine(row){return '<span>'+row.t1.join(' ')+' vs '+row.t2.join(' ')+'</span>';}
function memberQueueCueText(){return '';}
function officialQueueCueText(){return '';}
function officialQueueCardActionsHtml(){return '';}
function partnerMatchBadge(){return '';}
function fairnessCorrectionBadge(){return '';}
function manualComposedBadge(){return '';}
${functionSource(checkin,'officialOperatingCourtIds','officialDrainingCourt')}
${functionSource(checkin,'eventCourtRows','renderEvent')}
${functionSource(checkin,'courtBadge','activeMatchById')}
${memberEventBoard}
this.rendered=()=>{renderEvent();return eventPanel.innerHTML;};
`,memberEventRenderSandbox);
const renderedQueueRanks=[...memberEventRenderSandbox.rendered().matchAll(/event-rank-badge">(\d+)</g)].map(match=>Number(match[1]));
assert.deepStrictEqual(renderedQueueRanks,[1,2,3],'회원 LIVE 현황에는 코트 수만큼의 다음 대진만 표시해야 합니다.');
assert(!memberEventRenderSandbox.rendered().includes('이번만 뒤로'),'같은 기기의 이전 임원 작업 기록이 남아도 일반 회원에게 이번만 뒤로 또는 취소를 보여주면 안 됩니다.');
assert(!memberEventBoard.includes('ev.expected'),'회원 LIVE 현황은 변경 가능한 예상 대진을 렌더링하면 안 됩니다.');
const eventNextListSandbox={};
vm.createContext(eventNextListSandbox);
vm.runInContext(`
${liveSrc.slice(liveSrc.indexOf('function _settled(m)'), liveSrc.indexOf('function _matchKey'))}
let session={event:{courts:3,nextTarget:3,next:Array.from({length:5},(_,index)=>({queueId:'q'+(index+1),playerIds:['p'+index]}))}};
let queueYieldRequests=[];
function queueIdentity(q){return String(q?.queueId||q?.id||'');}
${functionSource(checkin,'eventNextList','queueById')}
this.list=eventNextList;
this.setTarget=value=>{session.event.nextTarget=value;};
`,eventNextListSandbox);
assert.deepStrictEqual(Array.from(eventNextListSandbox.list(),item=>item.queueId),['q1','q2','q3'],'기존 세션에 초과 대진이 남아 있어도 회원 화면은 코트 수만큼만 노출해야 합니다.');
eventNextListSandbox.setTarget(5);
assert.deepStrictEqual(Array.from(eventNextListSandbox.list(),item=>item.queueId),['q1','q2','q3'],'구버전 세션의 초과 목표가 남아 있어도 회원 화면은 관리자 화면과 같은 코트 수만 보여야 합니다.');
assert(!functionSource(checkin,'eventNextList','queueById').includes('queueYieldRequests'),'확정 전 요청으로 회원 화면만 먼저 재정렬하면 관리자 대진과 어긋날 수 있습니다.');
assert(memberEventBoard.includes('canOfficialOperate')&&memberEventBoard.includes('event-official-complete'),'클럽 임원의 경기 종료 버튼은 진행 중 코트 카드 안에 있어야 합니다.');
assert(memberEventBoard.includes('officialQueueCardActionsHtml'),'클럽 임원의 입장 처리와 이번만 뒤로 버튼은 해당 다음 대진 카드 안에 있어야 합니다.');
assert(memberEventBoard.includes("['queue-yield','active-yield'].includes(lastComplete?.operation)")&&memberEventBoard.includes("lastComplete?.operation==='queue-enter'"),'최근 임원 입장·순서 작업도 해당 이름으로 바로 취소할 수 있어야 합니다.');
assert(memberEventBoard.includes('const undo=canOfficialOperate&&lastComplete'),'임원 작업의 되돌리기 카드가 일반 회원에게 노출되면 안 됩니다.');
assert(checkin.includes('event-official-enter')&&checkin.includes('event-official-yield')&&checkin.includes('event-official-active-yield'),'대진 카드에서 입장 처리와 두 종류의 이번만 뒤로를 한눈에 구분해야 합니다.');
assert(memberEventBoard.includes('officialActiveYieldAvailable(m)')&&memberEventBoard.includes('officialActiveYieldSeconds(m)'),'자동 투입 뒤 2분 동안 남은 시간 위치에 이번만 뒤로를 표시해야 합니다.');
assert(checkin.includes('officialQueueReadyForHandoff(item)')&&checkin.includes("String(item.targetMatchId||'')===matchId"),'이번만 뒤로는 같은 코트에 실제 대체 가능한 다음 대진이 있을 때만 보여야 합니다.');
assert(checkin.includes("type:'official-active-yield'")&&checkin.includes('expectedAutoHandoffAt:m.autoHandoffAt'),'이번만 뒤로 요청은 방금 자동 투입된 경기인지 비교할 지문을 함께 보내야 합니다.');
assert(memberEventBoard.includes('placeEventPanelForViewer(canOfficialOperate)'),'임원은 개인 카드보다 진행 코트와 종료 버튼을 먼저 볼 수 있어야 합니다.');
const officialQueueCue=functionSource(checkin,'officialQueueCueText','nextQueueNoticeHtml');
assert(!officialQueueCue.includes('targetCourt')&&!officialQueueCue.includes('코트 ·'),'현장 변경 가능성이 있는 예상 코트는 임원 다음 대진에도 미리 표시하면 안 됩니다.');
const cueSandbox={};
vm.createContext(cueSandbox);
vm.runInContext(`
${liveSrc.slice(liveSrc.indexOf('function _settled(m)'), liveSrc.indexOf('function _matchKey'))}
${functionSource(checkin,'memberQueueCueText','officialQueueCueText')}
${officialQueueCue}
this.memberCue=memberQueueCueText;
this.officialCue=officialQueueCueText;
`,cueSandbox);
const predictedCue={cueState:'soon',targetCourt:2,cue:'2코트',cueDetail:'2코트 · 5분'};
assert.strictEqual(cueSandbox.memberCue(predictedCue),'','일반 회원의 다음 대진 카드에 중복 대기 문구를 표시하면 안 됩니다.');
assert.strictEqual(cueSandbox.officialCue(predictedCue),'','클럽 임원의 다음 대진 카드에도 중복 대기 문구를 표시하면 안 됩니다.');
assert.strictEqual(cueSandbox.memberCue({cueState:'normal',cueDetail:'경기 후'}),'','경기 후 같은 불확실한 설명은 회원 화면에 노출하면 안 됩니다.');
assert.strictEqual(cueSandbox.memberCue({cueState:'normal',cueDetail:'진행중 경기 없음'}),'','진행 중 경기 없음 같은 내부 설명은 회원 화면에 노출하면 안 됩니다.');
assert(!cueSandbox.officialCue({cueState:'free',targetCourt:2}).includes('2코트'),'입장 직전 카드도 코트 번호를 고정 노출하지 않고 처리 시점에 확인해야 합니다.');
assert(checkin.includes("return {main:'',detail:''}"),'내 카드의 다음 대진에도 중복 대기 문구를 표시하면 안 됩니다.');
assert(checkin.includes("onclick=\"sendOfficialCourtComplete"),'클럽 임원의 경기 종료 기능은 유지해야 합니다.');
assert(checkin.includes("onclick=\"sendOfficialQueueEnter"),'클럽 임원의 빈 코트 입장 처리 기능은 유지해야 합니다.');
assert(checkin.includes('지각 선수 참가 등록')&&checkin.includes("type:'official-player-arrival'"),'클럽 임원은 등록 전 선수를 현장에서 바로 참가 등록할 수 있어야 합니다.');
assert(!checkin.includes('현장 도착을 확인하면 대기열에 바로 반영됩니다.'),'지각 선수 등록 도구에 자명한 설명을 반복하면 안 됩니다.');
assert(checkin.includes("officialArrivalV1!==true"),'구 관리자 세션에서는 지원되지 않는 지각 참가 등록 도구를 숨겨야 합니다.');
assert(!checkin.includes('대진 순서 한 칸 조정')&&checkin.includes("type:'official-queue-yield'"),'중복 순서 조정 패널은 제거하되 카드의 이번만 뒤로 명령은 유지해야 합니다.');
assert(checkin.includes("officialQueueYieldOneStepV1===true"),'구 관리자 세션에서는 지원되지 않는 카드 내 이번만 뒤로 버튼을 숨겨야 합니다.');
assert(checkin.includes('expectedTeam1Ids:team1Ids')&&checkin.includes('expectedTeam2Ids:team2Ids')&&checkin.includes('targetQueueIndex'),'임원 순서 조정 요청은 화면에서 확인한 두 팀 구성과 바로 다음 순번을 전달해야 합니다.');
assert(!functionSource(checkin,'officialSupportHtml','refreshOfficialConnection').includes('sendOfficialCourtComplete'),'클럽 임원 운영 도구에 진행 코트 종료 목록을 중복 표시하면 안 됩니다.');
assert(functionSource(checkin,'refreshOfficialConnection','renderMyCard').includes("btn.dataset.officialPending==='true'"),'연결 상태가 갱신되어도 처리 중인 임원 순서 조정 버튼이 다시 활성화되면 안 됩니다.');
const memberQueueSend=functionSource(checkin,'sendQueueDefer','sendQueueEnterFree');
assert(memberQueueSend.includes('이번만 뒤로는 클럽 임원이 처리합니다.')&&!memberQueueSend.includes("type:'queue-yield'"),'이전 캐시 화면이 일반회원 함수를 직접 호출해도 뒤로 미루기 요청을 전송하면 안 됩니다.');
const uiQ1={idx:1,queueId:'q1',cueState:'soon',t1:['A','B'],t2:['C','D']};
const uiQ2={idx:2,queueId:'q2',cueState:'ready',t1:['E','F'],t2:['G','H']};
const uiQ3={idx:3,queueId:'q3',cueState:'ready',t1:['I','J'],t2:['K','L']};
const uiQ4={idx:4,queueId:'q4',cueState:'ready',t1:['M','N'],t2:['O','P']};

const officialQueueCardCode=`
let session={capabilities:{officialQueueCardOpsV1:true,officialQueueYieldOneStepV1:true},event:{active:[{id:'m1'},{id:'m2'},{id:'m3'}]}};
let officialRequests=[];
let sendingKey='';
let claimingOfficial=false;
function officialRequestPending(r){return !!(r&&!r.appliedAt&&!r.ignoredAt&&!r.serverAppliedAt&&!r.serverRejectedAt);}
function esc(v){return String(v||'');}
function obIcon(){return '';}
${functionSource(checkin,'officialQueueCardActionsHtml','canQueueCompleteCourt')}
this.api={
  render:(q,index,list)=>officialQueueCardActionsHtml({id:'official'},q,index,list),
  setRequests:v=>officialRequests=v,
  setSending:v=>sendingKey=v,
  setClaiming:v=>claimingOfficial=v,
  setCapabilities:v=>session.capabilities=v
};`;
const officialQueueCardSandbox={};
vm.createContext(officialQueueCardSandbox);
vm.runInContext(officialQueueCardCode,officialQueueCardSandbox);
const cardQueue=[{...uiQ1,cueState:'free',targetCourt:1},uiQ2,uiQ3,uiQ4];
const freeCardHtml=officialQueueCardSandbox.api.render(cardQueue[0],0,cardQueue);
assert(freeCardHtml.includes('입장 처리')&&freeCardHtml.includes('이번만 뒤로'),'빈 코트의 해당 다음 대진 카드에는 두 현장 선택을 함께 보여야 합니다.');
assert(freeCardHtml.includes("sendOfficialQueueYield('official','q1')"),'카드의 이번만 뒤로는 목적 순번 선택 없이 한 칸 이동만 요청해야 합니다.');
officialQueueCardSandbox.api.setRequests([{type:'official-queue-yield',queueId:'q1'}]);
assert(officialQueueCardSandbox.api.render(cardQueue[0],0,cardQueue).includes('뒤로 이동 확인 중'),'같은 카드의 순서 변경 요청 처리 중에는 중복 실행을 막아야 합니다.');
officialQueueCardSandbox.api.setRequests([{type:'official-queue-enter-free',queueId:'q1'}]);
assert(officialQueueCardSandbox.api.render(cardQueue[0],0,cardQueue).includes('입장 확인 중'),'같은 카드의 입장 요청 처리 중에는 중복 실행을 막아야 합니다.');
officialQueueCardSandbox.api.setRequests([]);
officialQueueCardSandbox.api.setClaiming(true);
assert(officialQueueCardSandbox.api.render(cardQueue[0],0,cardQueue).includes('disabled'),'임원 권한 자동 연결 중에는 카드 운영 버튼을 누를 수 없어야 합니다.');
officialQueueCardSandbox.api.setClaiming(false);
officialQueueCardSandbox.api.setCapabilities({officialQueueCardOpsV1:true});
assert(!officialQueueCardSandbox.api.render(cardQueue[0],0,cardQueue).includes('이번만 뒤로'),'빈 코트 순서 교체 계약이 없는 구 세션에서는 카드의 뒤로 미루기를 노출하면 안 됩니다.');

const officialEntryHoldCode=`
let now=100;
let _dailyMatches=[
  {id:'done1',court:1,completedAt:80,cancelledAt:null,officialEntryPending:true,officialEntryCourt:1},
  {id:'done2',court:2,completedAt:90,cancelledAt:null,officialEntryPending:true,officialEntryCourt:2},
  {id:'active3',court:3,completedAt:null,cancelledAt:null}
];
function _dailyNow(){return now;}
function _dailyCourtCount(){return 3;}
function _dailyActiveMatches(){return _dailyMatches.filter(m=>!m.completedAt&&!m.cancelledAt);}
function _dailyCourtOrderForUse(limit){return [1,2,3].slice(0,limit==null?3:limit);}
${functionSource(dailySrc,'_dailyCourtEntryHold','_dailyCourtAvailable')}
this.api={
  auto:()=>_dailyAvailableCourt(3,{auto:true}),
  manual:()=>_dailyAvailableCourt(3),
  release:(court,queueId)=>_dailyReleaseCourtEntryHold(court,queueId),
  matches:()=>_dailyMatches,
  addActive:court=>_dailyMatches.push({id:'active'+court,court,completedAt:null,cancelledAt:null})
};`;
const officialEntryHoldSandbox={};
vm.createContext(officialEntryHoldSandbox);
vm.runInContext(officialEntryHoldCode,officialEntryHoldSandbox);
assert.strictEqual(officialEntryHoldSandbox.api.auto(),null,'서버 자동 투입 결과를 재현하기 전까지 로컬 자동 배정이 같은 빈 코트를 선점하면 안 됩니다.');
assert.strictEqual(officialEntryHoldSandbox.api.manual(),1,'임원의 명시적 입장 처리는 대기 중인 빈 코트를 계속 사용할 수 있어야 합니다.');
assert.strictEqual(officialEntryHoldSandbox.api.release(1,'q2'),true,'입장 처리한 코트의 자동 투입 보류 상태를 정확히 해제해야 합니다.');
assert.strictEqual(officialEntryHoldSandbox.api.auto(),1,'1코트 입장 확인 뒤에는 해당 코트만 다시 사용할 수 있어야 합니다.');
officialEntryHoldSandbox.api.addActive(1);
assert.strictEqual(officialEntryHoldSandbox.api.auto(),null,'2코트의 별도 입장 확인 대기는 1코트 처리 때문에 함께 풀리면 안 됩니다.');
const releasedHold=officialEntryHoldSandbox.api.matches().find(m=>m.id==='done1');
assert.strictEqual(releasedHold.officialEntryQueueId,'q2','어떤 대진으로 입장 대기를 해제했는지 감사 기록을 남겨야 합니다.');

const completeFlowSource=functionSource(dailySrc,'dailyCompleteMatch','dailyCancelMatch');
assert(completeFlowSource.includes('options.awaitOfficialEntry')&&completeFlowSource.includes('officialEntryPending=true'),'임원 종료의 서버 자동 투입 결과를 재현할 때까지 같은 코트를 로컬 입장 보류 상태로 보호해야 합니다.');
assert(completeFlowSource.includes('!options.awaitOfficialEntry&&_dailyAutoFlowEnabled()'),'서버 자동 투입을 기다리는 동안 기존 로컬 자동 시작이 겹치면 안 됩니다.');
assert(functionSource(dailySrc,'dailyStartQueueItem','_dailyRenderQueueItem').includes('_dailyReleaseCourtEntryHold(court,q.id)'),'임원이 입장 처리한 정확한 대진만 해당 코트 보류를 해제해야 합니다.');
assert(functionSource(dailySrc,'dailyMaybeAutoAssign','_dailyCombos').includes('_dailyAvailableCourt(limit,{auto:true})'),'주기적 자동 배정도 임원 입장 확인 대기 코트를 건너뛰어야 합니다.');
assert(functionSource(dailySrc,'dailyProcessCheckinRequests','dailyApproveCheckinRequest').includes("awaitOfficialEntry:true")&&functionSource(dailySrc,'dailyProcessCheckinRequests','dailyApproveCheckinRequest').includes('_dailyStartServerAutoEnter(req,'),'임원 경기 종료는 코트를 잠근 뒤 서버가 확정한 다음 대진을 자동 투입해야 합니다.');
const officialProcessSource=functionSource(dailySrc,'dailyProcessCheckinRequests','dailyApproveCheckinRequest');
assert(officialProcessSource.includes("_dailyCaptureCompleteUndo(req.token,'club-official-queue-enter')")&&officialProcessSource.includes("_dailyCaptureCompleteUndo(req.token,'club-official-queue-yield')")&&dailySrc.includes("_dailyCaptureCompleteUndo(req.token,'club-official-active-yield')"),'입장 처리와 두 종류의 이번만 뒤로도 적용 직전 상태를 45초 취소용으로 보존해야 합니다.');
assert(functionSource(dailySrc,'_dailyServerOperationAlreadyApplied','_dailyOfficialRequestError').includes('req.serverResult?.autoEnter')&&functionSource(dailySrc,'_dailyServerOperationAlreadyApplied','_dailyOfficialRequestError').includes('auto.matchId'),'관리자 재접속 시 종료와 자동 투입이 모두 존재해야 복합 작업 완료로 판단해야 합니다.');
assert(functionSource(checkin,'sendOfficialQueueEnter','sendOfficialQueueYield').includes("const token='oqe_"),'입장 처리 요청은 재연결 뒤에도 같은 작업을 되돌릴 토큰을 보내야 합니다.');
assert(functionSource(checkin,'sendOfficialQueueEnter','sendOfficialQueueYield').includes('queueFairnessCorrection:!!q.fairnessCorrection'),'임원 입장 요청에도 공정 보정 플래그를 보내 관리자 콜드 복구 시 일반 대진으로 바뀌지 않아야 합니다.');
assert(functionSource(checkin,'sendOfficialQueueYield','sendOfficialCourtUndo').includes("const token='oqy_"),'이번만 뒤로 요청은 재연결 뒤에도 같은 작업을 되돌릴 토큰을 보내야 합니다.');

const dailySaveSource=functionSource(dailySrc,'dailySave','_dailySameLocalDay');
assert(dailySaveSource.includes('lastCompleteUndo:_dailyPersistedCompleteUndo()'),'종료 취소 스냅샷은 새로고침 뒤에도 남도록 운영 상태와 함께 저장해야 합니다.');
const dailyLoadSource=functionSource(dailySrc,'dailyLoad','dailyApplyReviewSample');
assert(dailyLoadSource.includes('s.lastCompleteUndo')&&dailyLoadSource.includes('savedUndo.expiresAt'),'유효한 45초 종료 취소 상태만 재실행 시 복원해야 합니다.');
const resumeSource=functionSource(dailySrc,'dailyResumeCheckin','dailyStartCheckinListener');
assert(resumeSource.indexOf('_dailyReadCheckinOwnership()')<resumeSource.indexOf('dailyPushCheckinSession()'),'재실행 직후 서버 링크 소유권을 확인하기 전에 로컬 화면을 게시하면 안 됩니다.');
assert(resumeSource.includes("ownership==='missing'"),'서버 세션이 실제로 없을 때만 재실행 화면을 복구 게시해야 합니다.');
const listenerSource=functionSource(dailySrc,'dailyStartCheckinListener','_dailyStopCheckinListener');
assert(listenerSource.indexOf('dailyProcessCheckinRequests()')<listenerSource.indexOf('dailyPushCheckinSession()'),'재접속 시 임원 명령을 처리한 뒤 최신 공개 화면을 게시해야 합니다.');
const heartbeatSource=functionSource(dailySrc,'_dailyStartOperatorHeartbeat','_dailyOfficialArrivalRoster');
assert(heartbeatSource.includes("setInterval(()=>{")&&heartbeatSource.match(/_dailyRequestOperatorWakeLock\(\)/g)?.length>=2,'운영 중 화면 켜짐 잠금이 해제되면 주기적으로 다시 확보해야 합니다.');

const completeUndoGuardCode=`
let now=100;
const DAILY_COMPLETE_UNDO_MS=45*1000;
let _dailyPlayers=[{id:'a',status:'playing',currentMatchId:'m1',games:0,lastStatusAt:10}];
let _dailyMatches=[{id:'m1',court:1,team1:['a','b'],team2:['c','d'],completedAt:null,cancelledAt:null}];
let _dailyQueue=[{id:'q1',team1:['e','f'],team2:['g','h']}];
let _dailyReservations=[];
let _dailySeq=2;
let _dailyWaveStarts=1;
let _dailyLastCompleteUndo=null;
function _dailyNow(){return now;}
function _dailyQueueIds(q){return [...(q.team1||[]),...(q.team2||[])];}
function _dailyMarkFourCacheDirty(){}
function dailyEnsureQueue(){}
function dailySave(){}
function dailyRender(){}
function confirm(){return true;}
${functionSource(dailySrc,'_dailyCloneStateForUndo','dailyCompleteMatch')}
this.api={
  capture:_dailyCaptureCompleteUndo,
  guard:_dailyCompleteUndoGuard,
  setGuard:()=>{_dailyLastCompleteUndo.guard=_dailyCompleteUndoGuard();},
  complete:()=>{_dailyMatches[0].completedAt=100;_dailyPlayers[0].status='wait';_dailyPlayers[0].currentMatchId='';},
  changeQueue:()=>_dailyQueue.push({id:'q2',team1:['i','j'],team2:['k','l']}),
  undo:token=>dailyUndoMemberComplete(token,true),
  queue:()=>_dailyQueue,
  match:()=>_dailyMatches[0],
  pending:()=>_dailyLastCompleteUndo
};`;
const completeUndoGuardSandbox={JSON};
vm.createContext(completeUndoGuardSandbox);
vm.runInContext(completeUndoGuardCode,completeUndoGuardSandbox);
completeUndoGuardSandbox.api.capture('undo1','club-official-complete');
completeUndoGuardSandbox.api.complete();
completeUndoGuardSandbox.api.setGuard();
completeUndoGuardSandbox.api.changeQueue();
assert.strictEqual(completeUndoGuardSandbox.api.undo('undo1'),false,'종료 후 다음 대진 순서가 바뀌면 오래된 종료 취소로 전체 상태를 되감으면 안 됩니다.');
assert.strictEqual(completeUndoGuardSandbox.api.queue().length,2,'거절된 종료 취소는 이후 대진 변경을 그대로 보존해야 합니다.');
assert.strictEqual(completeUndoGuardSandbox.api.pending(),null,'안전 조건이 깨진 종료 취소 토큰은 다시 실행되지 않도록 폐기해야 합니다.');

const officialArrivalUiCode=`
let session={capabilities:{officialArrivalV1:true},players:[
  {id:'late1',name:'늦은회원',status:'invited'},
  {id:'late2',name:'예정회원',status:'planned'},
  {id:'active',name:'참가회원',status:'wait'},
  {id:'done',name:'종료회원',status:'done'}
],arrivalCandidates:[
  {candidateKey:'player:late1',kind:'existing',playerId:'late1',name:'늦은회원',status:'invited'},
  {candidateKey:'player:late2',kind:'existing',playerId:'late2',name:'예정회원',status:'planned'},
  {candidateKey:'roster:roster_late',kind:'roster',memberId:'roster_late',name:'명부지각'}
]};
let officialRequests=[];
function officialRequestPending(r){return !!(r&&!r.appliedAt&&!r.ignoredAt&&!r.serverAppliedAt&&!r.serverRejectedAt);}
function esc(v){return String(v||'');}
function compactLabel(v){return v;}
// 오늘 클럽 필터(2026-08-11)는 별도 검증 — 이 샌드박스는 클럽 없는 후보만 씁니다.
function officialPrimaryClub(){return '';}
${functionSource(checkin,'officialArrivalPlayers','officialPlayerOptions')}
${functionSource(checkin,'officialPlayerOptions','officialPartnerOptions')}
this.api={
  render:()=>officialArrivalToolsHtml({id:'official'},''),
  generic:()=>officialPlayerOptions(),
  setRequests:v=>officialRequests=v,
  setCapabilities:v=>session.capabilities=v
};`;
const officialArrivalUiSandbox={};
vm.createContext(officialArrivalUiSandbox);
vm.runInContext(officialArrivalUiCode,officialArrivalUiSandbox);
const arrivalHtml=officialArrivalUiSandbox.api.render();
assert(arrivalHtml.includes('늦은회원')&&arrivalHtml.includes('예정회원')&&arrivalHtml.includes('명부지각 · 클럽 명부'),'지각 참가 등록에는 등록 전 선수와 해당 클럽 명부 후보를 함께 보여야 합니다.');
assert(!arrivalHtml.includes('참가회원')&&!arrivalHtml.includes('종료회원'),'이미 참가·종료 상태인 선수를 지각 참가 등록 후보로 보여주면 안 됩니다.');
assert(!officialArrivalUiSandbox.api.generic().includes('늦은회원'),'새 계약에서는 등록 전 선수를 일반 복귀 버튼으로 우회 처리하면 안 됩니다.');
officialArrivalUiSandbox.api.setRequests([{type:'official-player-arrival',playerId:'late1'}]);
assert(officialArrivalUiSandbox.api.render().includes('늦은회원 · 등록 확인 중'),'처리 중인 선수는 중복 참가 등록할 수 없도록 선택지에서 잠가야 합니다.');
officialArrivalUiSandbox.api.setRequests([{type:'official-player-arrival',playerId:'late1'},{type:'official-player-arrival',playerId:'late2'},{type:'official-player-add',memberId:'roster_late'}]);
assert(officialArrivalUiSandbox.api.render().includes('data-arrival-pending="true" disabled'),'모든 후보를 확인 중이면 참가 등록 버튼을 비활성화해야 합니다.');
officialArrivalUiSandbox.api.setCapabilities({});
assert(officialArrivalUiSandbox.api.generic().includes('늦은회원'),'구 세션에서는 기존 복귀 방식이 사라지지 않아야 합니다.');

const officialStatusUiCode=`
let session={players:[
  {id:'waiting',name:'대기회원',status:'wait',currentMatchId:'',locked:false,afterMatchStatus:''},
  {id:'resting',name:'휴식회원',status:'rest',currentMatchId:'',locked:false,afterMatchStatus:''},
  {id:'done',name:'종료회원',status:'done',currentMatchId:'',locked:false,afterMatchStatus:''},
  {id:'playing',name:'경기회원',status:'playing',currentMatchId:'match1',locked:true,afterMatchStatus:''}
]};
let paused=false;
let sendingKey='';
let claimingOfficial=false;
function compactLabel(value){return value;}
function eventFlowPaused(){return paused;}
const buttons=['wait','rest','done'].map(status=>({dataset:{status},textContent:'',disabled:false}));
const note={className:'',textContent:'',classList:{values:[],add(value){this.values.push(value);}}};
const select={value:'',disabled:false,closest(){return {querySelectorAll(){return buttons;}};}};
const document={getElementById(id){return id==='officialPlayerSelect_official'?select:id==='officialPlayerStatusNote_official'?note:null;}};
${functionSource(checkin,'refreshOfficialPlayerStatusActions','refreshOfficialConnection')}
this.api={
  select:value=>{select.value=value;refreshOfficialPlayerStatusActions('official');},
  buttons:()=>buttons.map(button=>({status:button.dataset.status,label:button.textContent,disabled:button.disabled})),
  note:()=>note.textContent,
  setAfter:value=>{session.players.find(player=>player.id==='playing').afterMatchStatus=value;},
  pause:value=>{paused=value;refreshOfficialPlayerStatusActions('official');},
  selectDisabled:()=>select.disabled
};`;
const officialStatusUiSandbox={};
vm.createContext(officialStatusUiSandbox);
vm.runInContext(officialStatusUiCode,officialStatusUiSandbox);
officialStatusUiSandbox.api.select('');
assert(officialStatusUiSandbox.api.buttons().every(button=>button.disabled),'회원을 고르기 전에는 대리 상태 버튼이 실행되면 안 됩니다.');
officialStatusUiSandbox.api.select('waiting');
assert.strictEqual(officialStatusUiSandbox.api.buttons().map(button=>button.disabled).join(','),'true,false,false','대기 회원은 중복 복귀만 막고 휴식·종료를 바로 처리할 수 있어야 합니다.');
officialStatusUiSandbox.api.select('resting');
assert.strictEqual(officialStatusUiSandbox.api.buttons().map(button=>button.disabled).join(','),'false,true,false','휴식 회원은 복귀와 종료를 처리하되 중복 휴식은 막아야 합니다.');
officialStatusUiSandbox.api.select('done');
assert.strictEqual(officialStatusUiSandbox.api.buttons().map(button=>button.disabled).join(','),'false,true,true','운동 종료 회원은 복귀만 가능해야 합니다.');
officialStatusUiSandbox.api.select('playing');
assert.strictEqual(officialStatusUiSandbox.api.buttons().map(button=>button.label).join(','),'복귀,휴식,종료','상태 버튼은 간결하게 표시하고 적용 시점은 확인창에서 알립니다.');
assert.strictEqual(officialStatusUiSandbox.api.buttons().map(button=>button.disabled).join(','),'true,false,false','경기중 회원은 현재 경기 후 휴식·종료만 선택할 수 있어야 합니다.');
officialStatusUiSandbox.api.setAfter('rest');
officialStatusUiSandbox.api.select('playing');
assert.strictEqual(officialStatusUiSandbox.api.buttons().find(button=>button.status==='rest').disabled,true,'이미 예약한 경기 후 상태를 중복 요청하면 안 됩니다.');
officialStatusUiSandbox.api.pause(true);
assert(officialStatusUiSandbox.api.selectDisabled()&&officialStatusUiSandbox.api.buttons().every(button=>button.disabled),'운영 일시 정지 중에는 회원 대리 상태 처리도 잠겨야 합니다.');

const arrivalCandidateCode=`
let rosters={clubs:[
  {name:'일만클럽',members:[{memberId:'m_active',name:'참가회원',grade:'A'},{memberId:'m_late',name:'명부지각',grade:'B'}]},
  {name:'다른클럽',members:[{memberId:'m_other',name:'타클럽회원',grade:'C'}]}
]};
let _dailyPlayers=[
  {id:'official',memberId:'m_active',name:'참가회원',club:'일만클럽',status:'wait',isClubOfficial:true},
  {id:'planned',name:'예정회원',club:'일만클럽',status:'planned',lastStatusAt:22}
];
function _rsvpMemberId(m){return 'generated:'+m.club+':'+m.name;}
function _rsvpNameKey(name){return String(name||'').replace(/\\s+/g,'').toLowerCase();}
function gradeToLevel(){return 4;}
let _dailySessionClubName='일만클럽';   // 최초 등록 클럽 기록(2026-08-11)
function _dailyGenderLabel(g){return g==='F'||g==='여'?'여':'남';}
function _dailyGender(g){return g==='F'||g==='여'?'F':'M';}
${functionSource(dailySrc,'_dailyOfficialArrivalRoster','_dailyCheckinPayload')}
this.api={candidates:_dailyOfficialArrivalCandidates,profile:_dailyOfficialArrivalRosterProfile};`;
const arrivalCandidateSandbox={};
vm.createContext(arrivalCandidateSandbox);
vm.runInContext(arrivalCandidateCode,arrivalCandidateSandbox);
const approvedCandidates=arrivalCandidateSandbox.api.candidates();
// 후보는 클럽 하나로 좁히지 않습니다(2026-08-11 실전: 클럽 추정이 뒤집혀
// 일만클럽 세션에 미르클럽 명부가 실림). 모든 클럽을 라벨과 함께 싣되
// 도착 전 → 참가 클럽 → 다른 클럽 순서입니다.
assert.deepStrictEqual(Array.from(approvedCandidates,c=>c.name),['예정회원','명부지각','타클럽회원'],
  '도착 전 → 참가 클럽 명부 → 다른 클럽 명부 순이어야 합니다.');
assert.strictEqual(approvedCandidates.find(c=>c.name==='타클럽회원').club,'다른클럽',
  '다른 클럽 회원은 클럽 라벨을 달고 나와야 합니다 — 라벨 없이 섞이면 오인합니다.');
assert.strictEqual(approvedCandidates.find(c=>c.name==='명부지각').club,'일만클럽',
  '참가 클럽 회원의 클럽 라벨이 맞아야 합니다.');
assert.strictEqual(arrivalCandidateSandbox.api.profile('m_late').grade,'B','추가 선수 프로필은 관리자 클럽 명부 원본에서 찾아야 합니다.');

assert(checkin.includes('파트너 지정')&&checkin.includes("type:'official-partner-reservation'"),'파트너 요청은 회원이 아닌 임원이 두 선수를 접수하고 취소할 수 있어야 합니다.');
assert(checkin.includes("officialPartnerOpsV1!==true"),'구 관리자 세션과 섞이면 지원 여부가 확인된 경우에만 임원 파트너 도구를 보여야 합니다.');
assert(!functionSource(checkin,'officialPartnerToolsHtml','refreshOfficialPartnerSelection').includes('<details'),'임원 파트너 지정은 접힌 상세 메뉴 안에 숨기면 안 됩니다.');
assert(checkin.includes('data-official-partner-submit')&&checkin.includes('refreshOfficialPartnerSelection'),'같은 선수·접수된 선수 중복은 파트너 접수 버튼 단계에서 차단해야 합니다.');
assert(checkin.includes('officialPartnerGap')&&checkin.includes('공정한 자동 대진으로 편성하기 어렵습니다.'),'편성 불가능한 큰 실력차 파트너는 회원 화면에서 접수 전에 알려야 합니다.');
assert(dailySrc.includes("req.type==='official-partner-reservation'")&&dailySrc.includes("req.type==='official-partner-cancel'"),'관리자 대진 엔진은 임원 파트너 접수와 취소를 검증해 반영해야 합니다.');
assert(dailySrc.includes('reservationAttachedExisting')&&dailySrc.includes('_dailyRemoveReservationQueue'),'기존 순서에 붙인 파트너 접수를 취소해도 원래 대진은 복원해야 합니다.');
const memberRequestBox=functionSource(checkin,'gameRequestBox','toggleAfterParty');
assert(!memberRequestBox.includes('파트너 신청 보내기'),'일반 회원 화면에서 새 파트너 신청 버튼을 제공하면 안 됩니다.');
assert(!memberRequestBox.includes('sendReservationConsent')&&!memberRequestBox.includes('sendReservationCancel'),'구버전 파트너 요청도 회원이 동의하거나 취소하는 운영 UI를 다시 노출하면 안 됩니다.');
assert(functionSource(dailySrc,'_dailyReservationRequestError','_dailyReleaseTemporaryQueueForReservationIds').includes('파트너 요청은 클럽 임원이 현장에서 접수합니다.'),'구버전 회원의 직접 파트너 요청도 관리자 원본에서 거절해야 합니다.');
assert(functionSource(dailySrc,'_dailyReservationPreservesOrder','_dailyReservationPlayerConflict').includes("r.source==='club-official-request'"),'임원이 접수한 파트너도 앞선 대진 순서를 밀면 안 됩니다.');

const partnerQueueCancelCode=`
let _dailyQueue=[
  {id:'existing',team1:['a','c'],team2:['b','d'],reservationId:'pair1',reservationLabel:'a·c 같은 편',reservationAttachedExisting:true,reservationOriginalTeam1Ids:['a','b'],reservationOriginalTeam2Ids:['c','d']},
  {id:'dedicated',team1:['e','f'],team2:['g','h'],reservationId:'pair2',reservationLabel:'e·f 같은 편'}
];
function _dailyRecalcQueueItem(q){q.recalculated=true;}
${functionSource(dailySrc,'_dailyClearReservationQueueMeta','_dailyCancelReservationsForPlayer')}
this.api={remove:_dailyRemoveReservationQueue,queue:()=>_dailyQueue};`;
const partnerQueueCancelSandbox={};
vm.createContext(partnerQueueCancelSandbox);
vm.runInContext(partnerQueueCancelCode,partnerQueueCancelSandbox);
partnerQueueCancelSandbox.api.remove('pair1');
assert.deepStrictEqual(Array.from(partnerQueueCancelSandbox.api.queue()[0].team1),['a','b'],'기존 대진에 붙인 파트너 접수를 취소하면 원래 1팀을 복원해야 합니다.');
assert.deepStrictEqual(Array.from(partnerQueueCancelSandbox.api.queue()[0].team2),['c','d'],'기존 대진에 붙인 파트너 접수를 취소하면 원래 2팀을 복원해야 합니다.');
assert.strictEqual(partnerQueueCancelSandbox.api.queue()[0].reservationId,null,'복원한 기존 대진에는 파트너 접수 표시를 남기면 안 됩니다.');
partnerQueueCancelSandbox.api.remove('pair2');
assert.strictEqual(partnerQueueCancelSandbox.api.queue().length,1,'파트너 요청으로 새로 만든 전용 대진은 접수 취소 시 함께 제거해야 합니다.');

assert(checkin.includes("'경기중 · 경기 후 반영'"),'임원 선수 선택에서 경기중 선수의 경기 후 상태도 처리할 수 있어야 합니다.');
assert(!checkin.includes('회원 요청 대신 처리')&&!checkin.includes('구두로 받은 휴식·복귀·귀가 요청'),'임원 도구는 설명 없이 짧게 보여야 합니다.');
// 예전에는 상단 바로가기로 '회원 상태 수정' 섹션까지 이동했습니다. 이제는 그 섹션이
// 없어지고 운영 현황 명단에서 바로 처리합니다(2026-08-03 운영자 결정).
assert(checkin.includes('officialOverviewStatusButtons(player,item,selected.key)'),'임원은 운영 현황 명단에서 바로 처리할 수 있어야 합니다.');
assert(!checkin.includes('event-official-member-jump'),'상단 회원 상태 수정 바로가기는 제거되어야 합니다.');
assert(!checkin.includes('<summary>선수 휴식·복귀·종료 처리</summary>'),'현장 핵심 상태 처리를 접힌 상세 메뉴 안에 숨기면 안 됩니다.');
assert(checkin.includes('현재 경기가 끝난 뒤 ${compactLabel(status)}로 변경할까요?'),'경기중 선수의 상태 변경은 적용 시점을 확인합니다.');
assert(checkin.includes("(playing&&status==='wait')||sameStatus"),'경기중 복귀와 같은 상태의 중복 처리는 버튼 단계에서 차단해야 합니다.');
assert(dailySrc.includes('afterMatchStatus:p.afterMatchStatus'), '임원 화면에 경기 후 휴식·종료 예약 상태를 전달해야 합니다.');
assert(checkin.includes('expectedCurrentMatchId:target.currentMatchId'), '임원 요청이 경기 종료와 엇갈려 도착해도 같은 경기를 식별할 수 있어야 합니다.');
const memberCourtBoundary=functionSource(dailySrc,'_dailyMemberCourtOperationError','_dailyOfficialFingerprint');
const memberCourtSandbox={};
vm.createContext(memberCourtSandbox);
vm.runInContext(`${memberCourtBoundary};this.error=_dailyMemberCourtOperationError;`,memberCourtSandbox);
assert(memberCourtSandbox.error({type:'court-complete'}).includes('클럽 임원'),'구버전 회원의 경기 종료 요청도 관리자 원본에서 거절해야 합니다.');
assert(memberCourtSandbox.error({type:'queue-enter-free'}).includes('클럽 임원'),'구버전 회원의 직접 입장 요청도 관리자 원본에서 거절해야 합니다.');
assert.strictEqual(memberCourtSandbox.error({type:'queue-rest-pass'}),'','회원의 조금 쉬고 요청까지 막으면 안 됩니다.');

const permissionCode=`
var viewer=null;
function _viewerInfo(){return viewer;}
function _isTeamLiveData(){return true;}
function _usesFixedTeams(){return false;}
${liveSrc.slice(liveSrc.indexOf('function _settled(m)'), liveSrc.indexOf('function _matchKey'))}
${functionSource(liveSrc,'_canSubmitResult','_resultRoleForSubmit')}
this.api={can:_canSubmitResult,set:v=>viewer=v};`;
const permissionSandbox={};
vm.createContext(permissionSandbox);
vm.runInContext(permissionCode,permissionSandbox);
const openMatch={t1:['선수1','선수2'],t2:['선수3','선수4'],win:null};
permissionSandbox.api.set({n:'임원',isClubOfficial:true});
assert.strictEqual(permissionSandbox.api.can(openMatch,{}),true,'참가 중인 클럽 임원은 다른 경기의 승패도 입력할 수 있어야 합니다.');
permissionSandbox.api.set({n:'일반회원'});
assert.strictEqual(permissionSandbox.api.can(openMatch,{}),false,'일반 회원에게 전체 경기 권한이 번지면 안 됩니다.');

const validationCode=`
const DAILY_OFFICIAL_REQUEST_TTL_MS=10*60*1000;
const DAILY_OFFICIAL_OPERATION_TTL_MS=30*60*1000;
let now=100000;
let _dailyFinishMode=false;
let _dailyPaused=false;
let rosterPresent=false;
const players={
  official:{id:'official',isClubOfficial:true,status:'wait',lastStatusAt:10},
  member:{id:'member',isClubOfficial:false,status:'wait',lastStatusAt:20},
  invited:{id:'invited',isClubOfficial:false,status:'invited',lastStatusAt:40},
  planned:{id:'planned',isClubOfficial:false,status:'planned',lastStatusAt:50},
  playing:{id:'playing',isClubOfficial:false,status:'playing',currentMatchId:'played1',lastStatusAt:30},
  done:{id:'done',isClubOfficial:false,status:'done',lastStatusAt:60},
  fake:{id:'fake',isClubOfficial:false,status:'wait',lastStatusAt:10}
};
let _dailyMatches=[
  {id:'match1',team1:['a','b'],team2:['c','d'],startedAt:123},
  {id:'played1',team1:['playing','x'],team2:['y','z'],startedAt:124}
];
let _dailyQueue=[
  {id:'queue1',team1:['e','f'],team2:['g','h']},
  {id:'queue2',team1:['i','j'],team2:['k','l']},
  {id:'queue3',team1:['m','n'],team2:['o','p']},
  {id:'queue4',team1:['q','r'],team2:['s','t']}
];
let queueState='soon';
let queueCourt=null;
let queueHoldId='';
let restPassActive=true;
let _dailyReservations=[{id:'pair1',mode:'pair',team1:['member','playing'],team2:[]}];
function _dailyPlayer(id){return players[id]||null;}
function _dailyNow(){return now;}
function _dailyNormalizeStatus(s){return s;}
function _dailyFlowOperationType(type){return ['official-player-arrival','official-player-add','official-player-status','official-court-complete','official-active-yield','official-queue-enter-free','official-queue-yield','official-partner-reservation','official-partner-cancel'].includes(type);}
function _dailyQueueIds(q){return [...q.team1,...q.team2];}
function dailyEnsureQueue(){}
function _dailyQueueItemValid(){return true;}
function _dailyQueueRestPassActive(q){return !!q.restPass&&restPassActive;}
function _dailyQueueStartInfo(){return {state:queueState,court:queueCourt,holdId:queueHoldId};}
function _dailyExactKey(team1,team2){
  const teamKey=team=>(team||[]).map(String).sort().join('|');
  return [teamKey(team1),teamKey(team2)].sort().join(' VS ');
}
function _dailyFreeCourtRequestError(){return '';}
function _dailyReservationRequestError(){return '';}
function _dailyOfficialArrivalRosterProfile(memberId){return memberId==='roster_late'?{memberId,name:'명부지각',club:'테스트클럽'}:null;}
function _dailyHasRosterPlayer(){return rosterPresent;}
${functionSource(dailySrc,'_dailyApplyQueueYield','_dailyApplyQueueDefer')}
${functionSource(dailySrc,'_dailyOfficialFingerprint','_dailyOfficialRequestError')}
${functionSource(dailySrc,'_dailyOfficialRequestError','_dailyApplyOfficialStatus')}
this.api={
  error:_dailyOfficialRequestError,
  apply:_dailyApplyQueueYield,
  setNow:v=>now=v,
  setMemberLast:v=>players.member.lastStatusAt=v,
  setArrivalStatus:(id,status,lastStatusAt)=>{players[id].status=status;players[id].lastStatusAt=lastStatusAt;},
  setRosterPresent:v=>{rosterPresent=v;},
  setFinishMode:v=>{_dailyFinishMode=v;},
  setPaused:v=>{_dailyPaused=v;},
  setQueueRestPass:v=>{_dailyQueue[0].restPass=v;},
  setRestPassActive:v=>{restPassActive=v;},
  setQueueState:(state,court)=>{queueState=state;queueCourt=court;},
  setQueueHold:v=>{queueHoldId=v;},
  queue:()=>_dailyQueue,
  completePlaying:()=>{players.playing.status='wait';players.playing.currentMatchId=null;players.playing.lastStatusAt=31;_dailyMatches[1].completedAt=100000;}
};`;
const validationSandbox={};
vm.createContext(validationSandbox);
vm.runInContext(validationCode,validationSandbox);
const validBase={actorPlayerId:'official',createdAt:99990,expiresAt:100050};
const validArrival={...validBase,type:'official-player-arrival',playerId:'invited',status:'wait',expectedStatus:'invited',expectedLastStatusAt:40};
assert.strictEqual(validationSandbox.api.error(validArrival),'','임원은 최신 등록 전 선수를 참가 상태로 바꿀 수 있어야 합니다.');
assert(validationSandbox.api.error({...validArrival,status:'rest'}).includes('올바르지 않습니다'),'참가 등록 요청으로 휴식·종료 상태를 주입하면 안 됩니다.');
assert(validationSandbox.api.error({...validArrival,expectedStatus:'planned'}).includes('이미 바뀌었습니다'),'화면에서 본 등록 전 상태와 관리자 원본이 다르면 거절해야 합니다.');
assert(validationSandbox.api.error({...validArrival,expectedLastStatusAt:39}).includes('이미 바뀌었습니다'),'오래된 참가 등록 요청은 적용하면 안 됩니다.');
assert(validationSandbox.api.error({...validArrival,playerId:'member',expectedStatus:'wait',expectedLastStatusAt:20}).includes('이미 참가 상태'),'이미 참가한 선수를 중복 등록하면 안 됩니다.');
assert(validationSandbox.api.error({...validBase,type:'official-player-status',playerId:'invited',status:'wait',expectedLastStatusAt:40}).includes('참가 등록'),'등록 전 선수를 일반 복귀 요청으로 우회하면 안 됩니다.');
const validRosterArrival={...validBase,type:'official-player-add',memberId:'roster_late',playerName:'명부지각',expectedName:'명부지각'};
assert.strictEqual(validationSandbox.api.error(validRosterArrival),'','임원은 오늘 명단에 빠진 해당 클럽 회원도 명부 원본으로 참가 등록할 수 있어야 합니다.');
assert(validationSandbox.api.error({...validRosterArrival,memberId:'other'}).includes('클럽 명부'),'다른 클럽 또는 임의 회원 ID를 참가 명단에 넣으면 안 됩니다.');
assert(validationSandbox.api.error({...validRosterArrival,expectedName:'다른이름'}).includes('정보가 이미 바뀌었습니다'),'임원 화면을 연 뒤 명부 이름이 바뀌면 오래된 후보 요청을 거절해야 합니다.');
validationSandbox.api.setRosterPresent(true);
assert(validationSandbox.api.error(validRosterArrival).includes('이미 오늘 명단'),'동시에 도착 등록된 같은 명부 회원을 중복 추가하면 안 됩니다.');
validationSandbox.api.setRosterPresent(false);
validationSandbox.api.setFinishMode(true);
assert(validationSandbox.api.error(validRosterArrival).includes('마무리'),'자율게임 전환 뒤 자동대진 참가자를 다시 추가하면 안 됩니다.');
assert(validationSandbox.api.error(validArrival).includes('마무리'),'마무리 전환 뒤 등록 전 선수도 자동대진에 합류시키면 안 됩니다.');
validationSandbox.api.setFinishMode(false);
assert.strictEqual(validationSandbox.api.error({...validBase,type:'official-player-status',playerId:'member',status:'rest',expectedLastStatusAt:20}),'');
assert(validationSandbox.api.error({...validBase,type:'official-player-status',playerId:'member',status:'bogus',expectedLastStatusAt:20}).includes('알 수 없는'),'잘못된 상태 문자열을 복귀로 정규화하면 안 됩니다.');
assert.strictEqual(validationSandbox.api.error({...validBase,type:'official-player-status',playerId:'playing',status:'done',expectedStatus:'playing',expectedCurrentMatchId:'played1',expectedLastStatusAt:30}),'','임원은 경기중 선수의 경기 후 종료를 미리 표시할 수 있어야 합니다.');
assert(validationSandbox.api.error({...validBase,type:'official-player-status',playerId:'playing',status:'done',expectedStatus:'playing',expectedLastStatusAt:30}).includes('진행 경기'),'경기중 선수 요청에는 현재 경기 식별값이 반드시 있어야 합니다.');
assert(validationSandbox.api.error({...validBase,type:'official-player-status',playerId:'playing',status:'wait',expectedLastStatusAt:30}).includes('경기 후'),'경기중 선수의 복귀 처리는 허용하면 안 됩니다.');
assert(validationSandbox.api.error({...validBase,type:'official-player-status',playerId:'member',status:'rest'}).includes('최신 상태'),'선수 상태 비교값이 없는 임원 요청을 적용하면 안 됩니다.');
assert(validationSandbox.api.error({...validBase,actorPlayerId:'fake',type:'official-player-status',playerId:'member',status:'rest'}).includes('운영 권한'),'요청 본문의 임원 표시는 믿지 않고 관리자 참가자 원본을 확인해야 합니다.');
assert(validationSandbox.api.error({...validBase,type:'official-player-status',playerId:'member',status:'rest',expectedLastStatusAt:19}).includes('이미 바뀌었습니다'),'선수 상태가 바뀐 오래된 요청을 적용하면 안 됩니다.');
validationSandbox.api.setMemberLast(0);
assert.strictEqual(validationSandbox.api.error({...validBase,type:'official-player-status',playerId:'member',status:'rest',expectedLastStatusAt:0}),'','비교값 0도 유효한 최신 상태로 처리해야 합니다.');
validationSandbox.api.setMemberLast(21);
assert(validationSandbox.api.error({...validBase,type:'official-player-status',playerId:'member',status:'rest',expectedLastStatusAt:0}).includes('이미 바뀌었습니다'),'비교값 0인 오래된 요청도 반드시 거절해야 합니다.');
assert.strictEqual(validationSandbox.api.error({...validBase,type:'official-court-complete',matchId:'match1',expectedStartedAt:123,expectedPlayerIds:['a','b','c','d']}),'');
validationSandbox.api.setPaused(true);
assert(validationSandbox.api.error({...validBase,type:'official-court-complete',matchId:'match1',expectedStartedAt:123,expectedPlayerIds:['a','b','c','d']}).includes('일시 정지'),'정지 중 임원의 코트 진행 요청은 자동 반영하면 안 됩니다.');
assert(validationSandbox.api.error({...validBase,type:'official-player-status',playerId:'member',status:'rest',expectedLastStatusAt:21}).includes('일시 정지'),'정지 중 선수 상태 변경도 대기 순서를 흔들 수 있으므로 재개 후 처리해야 합니다.');
validationSandbox.api.setPaused(false);
assert(validationSandbox.api.error({...validBase,type:'official-court-complete',matchId:'match1',expectedStartedAt:123}).includes('선수 구성'),'선수 지문이 없는 코트 종료 요청을 적용하면 안 됩니다.');
assert(validationSandbox.api.error({...validBase,type:'official-court-complete',matchId:'match1',expectedStartedAt:123,expectedPlayerIds:['a','b','c','x']}).includes('선수 구성'),'다른 경기로 바뀐 코트 종료 요청을 적용하면 안 됩니다.');
assert(validationSandbox.api.error({...validBase,type:'official-queue-enter-free',queueId:'queue1'}).includes('선수'),'선수 지문이 없는 입장 요청을 적용하면 안 됩니다.');
const validYield={...validBase,type:'official-queue-yield',queueId:'queue1',expectedQueueIndex:1,targetQueueIndex:2,expectedPlayerIds:['h','g','f','e'],expectedTeam1Ids:['e','f'],expectedTeam2Ids:['g','h']};
assert.strictEqual(validationSandbox.api.error(validYield),'','임원은 최신 순번과 같은 선수·팀 구성의 다음 대진을 뒤로 보낼 수 있어야 합니다.');
assert(validationSandbox.api.error({...validYield,expectedQueueIndex:2}).includes('순서가 이미 바뀌었습니다'),'오래된 순번을 기준으로 다른 대진을 이동하면 안 됩니다.');
assert(validationSandbox.api.error({...validYield,expectedPlayerIds:['e','f','g','x']}).includes('선수가 이미 바뀌었습니다'),'선수 구성이 바뀐 대진을 오래된 화면에서 이동하면 안 됩니다.');
assert(validationSandbox.api.error({...validYield,expectedTeam1Ids:['e','g'],expectedTeam2Ids:['f','h']}).includes('팀 구성이 이미 바뀌었습니다'),'같은 4명이라도 팀 조합이 바뀐 대진을 오래된 화면에서 이동하면 안 됩니다.');
assert(validationSandbox.api.error({...validYield,targetQueueIndex:1}).includes('한 순번만'),'현재보다 앞이나 같은 순번으로 뒤로 미루기를 위장하면 안 됩니다.');
assert(validationSandbox.api.error({...validYield,targetQueueIndex:4}).includes('한 순번만'),'한 번에 여러 순번 뒤로 보내는 요청을 허용하면 안 됩니다.');
assert(validationSandbox.api.error({...validYield,queueId:'queue4',expectedQueueIndex:4,targetQueueIndex:5,expectedPlayerIds:['q','r','s','t'],expectedTeam1Ids:['q','r'],expectedTeam2Ids:['s','t']}).includes('한 순번만'),'마지막 대진은 더 뒤로 보낼 수 없어야 합니다.');
validationSandbox.api.setQueueRestPass({playerId:'e'});
assert.strictEqual(validationSandbox.api.error(validYield),'','임원은 조금 쉬고 상태도 한 순번 뒤로 확정 이동할 수 있어야 합니다.');
validationSandbox.api.setQueueState('free',1);
assert.strictEqual(validationSandbox.api.error(validYield),'','빈 코트 입장 직전에도 임원은 부재 대진을 한 경기만 뒤로 보낼 수 있어야 합니다.');
validationSandbox.api.setQueueHold('match1:100000');
const heldYield={...validYield,expectedCueState:'free',expectedTargetCourt:1,expectedHoldId:'match1:100000'};
assert.strictEqual(validationSandbox.api.error(heldYield),'','현재 종료 건과 코트가 일치하는 임원 요청만 빈 코트 대진을 뒤로 보낼 수 있어야 합니다.');
assert(validationSandbox.api.error({...heldYield,expectedHoldId:'old-match:90000'}).includes('종료 연결이 이미 바뀌었습니다'),'이전 종료 건에서 늦게 도착한 뒤로 미루기 요청을 적용하면 안 됩니다.');
assert(validationSandbox.api.error(validYield).includes('최신 종료 연결'),'종료 연결 지문이 없는 구 화면 요청은 임원 확인 대기 코트에 적용하면 안 됩니다.');
const heldEnter={...validBase,type:'official-queue-enter-free',queueId:'queue1',court:1,expectedQueueIndex:1,expectedPlayerIds:['e','f','g','h'],expectedTeam1Ids:['e','f'],expectedTeam2Ids:['g','h'],expectedHoldId:'match1:100000'};
assert.strictEqual(validationSandbox.api.error(heldEnter),'','같은 종료 연결과 선수 지문의 입장 요청은 허용해야 합니다.');
assert(validationSandbox.api.error({...heldEnter,expectedHoldId:'old-match:90000'}).includes('종료 연결이 이미 바뀌었습니다'),'이전 종료 건의 입장 요청을 나중의 같은 코트에 적용하면 안 됩니다.');
const oneStepMove=validationSandbox.api.apply('e','queue1','club-official-queue-yield',{strict:true,yieldedBy:'official',targetQueueIndex:2,clearRestPass:true,expectedCueState:'free',expectedTargetCourt:1,expectedHoldId:'match1:100000'});
assert.strictEqual(oneStepMove.ok,true,'검증된 임원 요청은 정확한 queueId의 대진을 한 순번 뒤로 이동해야 합니다.');
assert.strictEqual(oneStepMove.moveBy,1,'1순위 대진은 한 번에 정확히 한 칸만 이동해야 합니다.');
assert.deepStrictEqual(Array.from(validationSandbox.api.queue(),q=>q.id),['queue2','queue1','queue3','queue4'],'다른 코트 수와 관계없이 바로 다음 대진하고만 순서를 바꿔야 합니다.');
const movedQueue=validationSandbox.api.queue()[1];
assert.deepStrictEqual(Array.from(movedQueue.team1),['e','f'],'순번을 옮겨도 첫 번째 복식팀 구성을 유지해야 합니다.');
assert.deepStrictEqual(Array.from(movedQueue.team2),['g','h'],'순번을 옮겨도 두 번째 복식팀 구성을 유지해야 합니다.');
assert.strictEqual(movedQueue.restPass,undefined,'임원이 한 칸 이동을 확정하면 기존 조금 쉬고 임시 표시는 정리해야 합니다.');
assert.strictEqual(movedQueue.yieldedPromotedQueueId,'queue2','부재 대진을 보낸 뒤 정확한 다음 대진이 같은 코트 입장 순서를 이어받아야 합니다.');
assert.strictEqual(movedQueue.yieldedHeldCourt,1,'뒤로 미루기 감사 기록에 실제 이어받은 빈 코트를 남겨야 합니다.');
assert(validationSandbox.api.error(validYield).includes('순서가 이미 바뀌었습니다'),'같은 임원 요청을 다시 처리해 대진을 추가 이동하면 안 됩니다.');
assert.strictEqual(validationSandbox.api.error({...validBase,type:'official-partner-reservation',playerIds:['member','playing']}),'','임원은 현재 참가자 두 명의 파트너 요청을 접수할 수 있어야 합니다.');
assert(validationSandbox.api.error({...validBase,type:'official-partner-reservation',playerIds:['member','member']}).includes('두 명'),'같은 선수를 중복 접수하면 안 됩니다.');
assert(validationSandbox.api.error({...validBase,type:'official-partner-reservation',playerIds:['member','done']}).includes('현재 운동 중'),'운동 종료 선수를 파트너로 접수하면 안 됩니다.');
assert.strictEqual(validationSandbox.api.error({...validBase,type:'official-partner-cancel',reservationId:'pair1',expectedPlayerIds:['playing','member']}),'','같은 선수 지문의 파트너 접수는 취소할 수 있어야 합니다.');
assert(validationSandbox.api.error({...validBase,type:'official-partner-cancel',reservationId:'pair1',expectedPlayerIds:['member','fake']}).includes('바뀌었습니다'),'다른 파트너 접수를 오래된 화면에서 취소하면 안 됩니다.');
assert(validationSandbox.api.error({...validBase,type:'official-court-complete-undo'}).includes('운영 기록'),'토큰이 없는 구 버전 종료 취소 요청을 적용하면 안 됩니다.');
assert(validationSandbox.api.error({...validBase,type:'official-operation-undo'}).includes('운영 기록'),'토큰이 없는 최신 임원 작업 취소 요청을 적용하면 안 됩니다.');
validationSandbox.api.completePlaying();
assert.strictEqual(validationSandbox.api.error({...validBase,type:'official-player-status',playerId:'playing',status:'done',expectedStatus:'playing',expectedCurrentMatchId:'played1',expectedLastStatusAt:30}),'','경기 종료와 엇갈려 도착한 임원 귀가 요청도 같은 경기라면 반영해야 합니다.');
validationSandbox.api.setNow(800001);
assert(validationSandbox.api.error({...validBase,type:'official-player-status',playerId:'member',status:'rest'}).includes('시간이 지나'),'만료된 운영 요청을 앱 재실행 뒤 늦게 적용하면 안 됩니다.');

const officialArrivalApplyCode=`
let now=200000;
let _dailyPlayers=[];
const players={
  official:{id:'official',name:'운영임원',isClubOfficial:true,status:'wait'},
  late:{id:'late',name:'지각회원',status:'invited',lastStatusAt:40}
};
_dailyPlayers=Object.values(players);
function _dailyPlayer(id){return players[id]||null;}
function _dailyNow(){return now;}
function _dailyMarkLiveAddition(){}
function _dailyApplyPlayerStatus(p,status){p.status=status;p.joinedAt=now;p.waitFrom=now;p.lastStatusAt=now;}
function _dailyOfficialArrivalRosterProfile(memberId){return memberId==='roster_late'?{memberId,name:'명부지각',club:'테스트클럽',grade:'B',gender:'M',isClubOfficial:false}:null;}
function _dailyHasRosterPlayer(profile){return _dailyPlayers.some(p=>p.memberId&&p.memberId===profile.memberId);}
function _dailyNormalize(raw){return {id:'generated_late',...raw};}
${functionSource(dailySrc,'_dailyRecordOfficialArrival','_dailyApplyOfficialStatus')}
this.api={apply:_dailyApplyOfficialArrival,add:_dailyApplyOfficialPlayerAdd,player:()=>players.late,all:()=>_dailyPlayers};`;
const officialArrivalApplySandbox={};
vm.createContext(officialArrivalApplySandbox);
vm.runInContext(officialArrivalApplyCode,officialArrivalApplySandbox);
assert.strictEqual(officialArrivalApplySandbox.api.apply({key:'arrival1',actorPlayerId:'official',playerId:'late'}),true,'검증된 임원 참가 등록을 관리자 원본에 반영해야 합니다.');
const appliedArrival=officialArrivalApplySandbox.api.player();
assert.strictEqual(appliedArrival.status,'wait','지각 선수는 즉시 참가 대기 상태가 되어야 합니다.');
assert.strictEqual(appliedArrival.joinedAt,200000,'지각 선수의 실제 도착시각을 참가 등록 시각으로 기록해야 합니다.');
assert.strictEqual(appliedArrival.arrivalConfirmedBy,'official','참가 등록을 확인한 임원을 선수 기록에 남겨야 합니다.');
assert.strictEqual(appliedArrival.arrivalConfirmedByName,'운영임원','감사 기록에는 임원 이름도 남겨야 합니다.');
assert.strictEqual(appliedArrival.arrivalConfirmedSource,'club-official-arrival','관리자 직접 등록과 임원 현장 확인을 구분해야 합니다.');
assert.strictEqual(appliedArrival.arrivalRequestKey,'arrival1','요청 감사 기록과 선수 변경을 연결할 수 있어야 합니다.');
assert.strictEqual(officialArrivalApplySandbox.api.apply({key:'arrival2',actorPlayerId:'official',playerId:'late'}),false,'같은 선수를 두 번 참가 등록하면 안 됩니다.');
assert.strictEqual(officialArrivalApplySandbox.api.add({key:'arrival3',actorPlayerId:'official',memberId:'roster_late'}),true,'해당 클럽 명부 후보는 새 오늘 참가자로 추가해야 합니다.');
const rosterArrival=officialArrivalApplySandbox.api.all().find(p=>p.memberId==='roster_late');
assert(rosterArrival&&rosterArrival.status==='wait','명부에서 추가한 지각자도 즉시 참가 대기 상태여야 합니다.');
assert.strictEqual(rosterArrival.grade,'B','임원 입력값이 아니라 관리자 클럽 명부의 급수를 사용해야 합니다.');
assert.strictEqual(rosterArrival.arrivalConfirmedBy,'official','새로 추가한 지각자에도 확인 임원 감사 기록을 남겨야 합니다.');
assert.strictEqual(officialArrivalApplySandbox.api.add({key:'arrival4',actorPlayerId:'official',memberId:'roster_late'}),false,'동일 명부 회원의 중복 추가 요청은 두 번째부터 거절해야 합니다.');

const legacyRequestCode=`
let _dailyCheckinApplying=false;
let _dailyOfficialInviteHash='';
let _dailyPaused=false;
let _dailyPausedAt=0;
let _dailyCheckinRequests=[{key:'legacy1',type:'reservation',source:'club-official-reservation',consentRequired:['a','b'],consents:{a:'accepted'}}];
let updates=[];
function _dailyNow(){return 200;}
function _dailyOfficialRequestError(){return '';}
function _dailyMemberCourtOperationError(){return '';}
function _dailyReservationRequestError(){return '';}
function _dailyCheckinRequestRef(){return {update(payload){updates.push(payload);return {catch(){}};}};}
${functionSource(dailySrc,'dailyProcessCheckinRequests','dailyApproveCheckinRequest')}
this.api={run:dailyProcessCheckinRequests,pending:()=>_dailyCheckinRequests,updates:()=>updates};`;
const legacyRequestSandbox={};
vm.createContext(legacyRequestSandbox);
vm.runInContext(legacyRequestCode,legacyRequestSandbox);
legacyRequestSandbox.api.run();
assert.strictEqual(legacyRequestSandbox.api.pending().length,0,'동의가 남은 구버전 회원 파트너 요청도 대기열에 계속 남기면 안 됩니다.');
assert(legacyRequestSandbox.api.updates()[0].reason.includes('클럽 임원'),'구버전 회원 요청은 임원 현장 접수 안내와 함께 즉시 종료해야 합니다.');

const officialRegistrationCode=`
let _dailyReservations=[];
let released=false;
let applied=false;
let seenOptions=null;
function _dailyReservationRequestError(req,options){seenOptions=options;return options&&options.official?'':'blocked';}
function _dailyReleaseTemporaryQueueForReservationIds(){released=true;}
function _dailyNow(){return 300;}
function _dailyTryApplyReservationToExistingQueue(){applied=true;return false;}
${functionSource(dailySrc,'_dailyRegisterReservationRequest','_dailyCompleteRequestError')}
this.api={run:req=>_dailyRegisterReservationRequest(req,{official:true}),reservations:()=>_dailyReservations,state:()=>({released,applied,seenOptions})};`;
const officialRegistrationSandbox={Math};
vm.createContext(officialRegistrationSandbox);
vm.runInContext(officialRegistrationCode,officialRegistrationSandbox);
assert.strictEqual(officialRegistrationSandbox.api.run({key:'official1',mode:'pair',team1:['a','b'],source:'club-official-reservation'}),true);
assert.strictEqual(officialRegistrationSandbox.api.reservations()[0].source,'club-official-request','임원 접수를 일반 관리자 예약과 구분해 저장해야 합니다.');
assert.strictEqual(officialRegistrationSandbox.api.reservations()[0].preserveOrder,true,'임원 파트너 접수는 기존 순번을 유지해야 합니다.');
assert.strictEqual(officialRegistrationSandbox.api.state().released,false,'임원 파트너 접수 때문에 이미 준비된 일반 대진을 먼저 해체하면 안 됩니다.');
assert.strictEqual(officialRegistrationSandbox.api.state().applied,true,'가능하면 기존 대진 순번 안에서 임원 파트너 접수를 반영해야 합니다.');

const officialQueueProcessCode=`
let _dailyCheckinApplying=false;
let _dailyOfficialInviteHash='';
let _dailyPaused=false;
let _dailyPausedAt=0;
let _dailyCheckinRequests=[{key:'yield1',type:'official-queue-yield',actorPlayerId:'official',queueId:'q1',token:'undo-yield',expectedQueueIndex:1,targetQueueIndex:2,expectedPlayerIds:['a','b','c','d'],expectedTeam1Ids:['a','b'],expectedTeam2Ids:['c','d']}];
let _dailyQueue=[
  {id:'q1',ids:['a','b','c','d'],team1:['a','b'],team2:['c','d'],restPass:{playerId:'a',createdAt:450}},
  {id:'q2',ids:['e','f','g','h']},
  {id:'q3',ids:['i','j','k','l']},
  {id:'q4',ids:['m','n','o','p']}
];
let updates=[];
let _dailyLastCompleteUndo=null;
function _dailyNow(){return 500;}
function _dailyCaptureCompleteUndo(token,source){_dailyLastCompleteUndo={token,source,guard:'',state:{}};}
function _dailyCompleteUndoGuard(){return 'queue-guard';}
function dailyEnsureQueue(){}
function _dailyQueueIds(q){return q.ids;}
function _dailyOfficialRequestError(){return '';}
function _dailyMemberCourtOperationError(){return '';}
function _dailyCheckinRequestRef(){return {update(payload){updates.push(payload);return {catch(){}};}};}
function _dailyPromoteReadyReservations(){}
function dailySave(){}
function dailyRender(){}
function dailyMaybeAutoAssign(){}
${functionSource(dailySrc,'_dailyApplyQueueYield','_dailyApplyQueueDefer')}
${functionSource(dailySrc,'dailyProcessCheckinRequests','dailyApproveCheckinRequest')}
this.api={run:dailyProcessCheckinRequests,queue:()=>_dailyQueue,updates:()=>updates,pending:()=>_dailyCheckinRequests,undo:()=>_dailyLastCompleteUndo};`;
const officialQueueProcessSandbox={};
vm.createContext(officialQueueProcessSandbox);
vm.runInContext(officialQueueProcessCode,officialQueueProcessSandbox);
officialQueueProcessSandbox.api.run();
assert.deepStrictEqual(Array.from(officialQueueProcessSandbox.api.queue(),q=>q.id),['q2','q1','q3','q4'],'검증된 임원 요청은 해당 다음 대진을 정확히 한 순번만 이동해야 합니다.');
assert.strictEqual(officialQueueProcessSandbox.api.queue()[1].yieldedSource,'club-official-queue-yield','임원 순서 변경 출처를 회원 요청과 구분해 기록해야 합니다.');
assert.strictEqual(officialQueueProcessSandbox.api.queue()[1].yieldedBy,'official','순서 변경 감사 기록에는 대상 선수가 아닌 실행 임원을 남겨야 합니다.');
assert.strictEqual(officialQueueProcessSandbox.api.queue()[1].yieldedSteps,1,'관리자 원본에도 한 칸 이동만 기록해야 합니다.');
assert.strictEqual(officialQueueProcessSandbox.api.queue()[1].restPass,undefined,'임원 확정 이동 시 기존 조금 쉬고 임시 상태를 정리해야 합니다.');
assert.deepStrictEqual(Array.from(officialQueueProcessSandbox.api.queue()[1].team1),['a','b'],'한 칸 이동 처리 후에도 대진 팀 구성을 유지해야 합니다.');
assert.strictEqual(officialQueueProcessSandbox.api.updates()[0].appliedBy,'club-official-support','임원 순서 변경 요청은 임원 운영 처리로 완료 기록해야 합니다.');
assert.strictEqual(officialQueueProcessSandbox.api.pending().length,0,'반영된 임원 순서 변경 요청은 대기 목록에서 제거해야 합니다.');
assert.strictEqual(officialQueueProcessSandbox.api.undo().guard,'queue-guard','이번만 뒤로 직후 상태 지문을 저장해 다른 변경이 없을 때만 취소해야 합니다.');

const checkinProcessSource=functionSource(dailySrc,'dailyProcessCheckinRequests','dailyStopCheckinLink');
assert(
  checkinProcessSource.includes("if(req.type==='queue-yield'||req.type==='queue-defer')")
  &&checkinProcessSource.includes("autoRejected.push({...req,_completeRejectReason:'이번만 뒤로는 클럽 임원이 처리합니다.'})"),
  '이전 캐시 화면이 보낸 일반회원 뒤로 미루기 요청도 관리자 원본에서 거절해야 합니다.'
);

const roleSyncCode=`
function _teamGenderCode(g){return g==='F'||g==='여'?'F':'M';}
function levelToGrade(){return 'C';}
function gradeToLevel(){return 4;}
${functionSource(teamSrc,'_teamApplyDirectProfileToPlayer','_teamRecalcMatchLevels')}
this.sync=_teamApplyDirectProfileToPlayer;`;
const roleSyncSandbox={};
vm.createContext(roleSyncSandbox);
vm.runInContext(roleSyncCode,roleSyncSandbox);
const staleOfficial={name:'임원',grade:'C',gender:'M',level:4,isClubOfficial:true};
roleSyncSandbox.sync(staleOfficial,new Map([['임원',{name:'임원',grade:'C',gender:'M',level:4,isClubOfficial:false}]]));
assert.strictEqual(staleOfficial.isClubOfficial,false,'명부에서 임원 해제 시 기존 팀·대진·LIVE 권한도 즉시 회수해야 합니다.');

console.log('club official regression ok');
