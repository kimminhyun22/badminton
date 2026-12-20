/* ═══ APP VERSION ═══ */
/* 코드 수정 시 이 값을 올리세요 (예: 1.0.1 → 1.1.0).
   푸터 버전 표시가 자동 갱신되고, 본문이 바뀌어 iOS PWA 캐시도 갱신됩니다. */
const APP_VERSION = '1.10.854';

/* ═══ GLOBALS ═══ */
const LV_LABEL={7:'S',6:'S',5:'A',4:'B',3:'C',2:'D',1:'E',0:'E'};
const MATCH_QUALITY=(typeof globalThis!=='undefined'&&globalThis.KokMatchQuality)||null;
// 실효 레벨: 같은 급수라도 여성은 남성보다 0.5 낮게 평가 (남녀 실력차 1.5 반영)
// 예: C급 남(4) vs C급 여(3) → 실효 4 vs 2.5 → 격차 1.5
// 팀 나누기(balanceTeams)와 나누기 감사가 「조」를 보기 때문에 파일 앞쪽에 둔다 —
// 파일 뒤편에 있을 때는 team.js 를 잘라 쓰는 테스트에서 정의가 빠져 터졌다(2026-09-03).
function levelToGrade(level,gender){
  const isF=gender==='F'||gender==='여';
  const el=isF?level+1:level;
  const M={7:'S',6:'A',5:'A',4:'B',3:'C',2:'D',1:'E'};
  return M[Math.max(1,Math.min(7,Math.round(el)))]||'D';
}

// Legacy fields remain internal for engine compatibility; no user quota is restored.
function _teamAutoFormatSettings(settings={},players=[]){
  const gpp=Number(settings.gamesPerPlayer)||4;
  const female=players.filter(p=>p.gender==='F'||p.gender==='여').length;
  const male=players.filter(p=>p.gender==='M'||p.gender==='남').length;
  return {...settings,mixedDoublesPerPerson:0,targetMixedDoubles:0,
    targetWomenDoubles:female>=4?Math.floor(female*gpp/4):0,
    targetMenDoubles:male>=4?Math.floor(male*gpp/4):0};
}

function effLevel(p){
  if(MATCH_QUALITY)return MATCH_QUALITY.effectiveLevel(p);
  if(Number.isFinite(p?.skillRating))return p.skillRating;
  const isF = p.gender==='F' || p.gender==='여';
  const _AGE_BONUS={'20대':0,'30대':-0.2,'40대':-0.5,'50대':-1.2,'60대+':-2.0};
  const ageMod = _AGE_BONUS[p.ageGroup] || 0;
  return Math.round((p.level - (isF ? 0.5 : 0) + ageMod) * 10) / 10;
}
// Count forced partner repeats within each fixed team, not across both teams.
function _teamUnavoidablePartnerRepeats(matches,participants,settings){
  const pools=settings.teamMode?['청팀','홍팀'].map(t=>participants.filter(p=>p.team===t)):[participants];
  const mixed=matches.some(m=>m.type==='혼복'||m.type==='보정');
  const same=matches.some(m=>m.type!=='혼복');
  const choose2=n=>n*(n-1)/2;
  return pools.reduce((sum,pool)=>{
    const names=new Set(pool.map(p=>p.name));
    const f=pool.filter(p=>p.gender==='F'||p.gender==='여').length,m=pool.length-f;
    const capacity=(same?choose2(m)+choose2(f):0)+(mixed?m*f:0);
    let encounters=0;
    matches.forEach(match=>[[match.team1A,match.team1B],[match.team2C,match.team2D]].forEach(([a,b])=>{
      if(names.has(a.name)&&names.has(b.name)&&a.partnerName!==b.name&&b.partnerName!==a.name)encounters++;
    }));
    return sum+Math.max(0,encounters-capacity);
  },0);
}
// Individual rest burden, excluding streaks forced by one's appearances/available rounds.
function _restRunStats(roundSets){
  const names=new Set(roundSets.flatMap(r=>[...r]));
  let maxRun=0,worstExcess=0,totalExcess=0;const longRuns=[];
  for(const name of names){
    let run=0,maximum=0,games=0;
    for(const r of roundSets){if(r.has(name)){games++;run++;maximum=Math.max(maximum,run);}else run=0;}
    const unavoidable=Math.ceil(games/(roundSets.length-games+1));
    const excess=Math.max(0,maximum-Math.max(2,unavoidable));
    maxRun=Math.max(maxRun,maximum);worstExcess=Math.max(worstExcess,excess);totalExcess+=excess;
    if(excess)longRuns.push({name,maxRun:maximum,excess});
  }
  return {maxRun,worstExcess,totalExcess,longRuns,penalty:worstExcess*worstExcess+totalExcess*0.25};
}
function _matchRestStats(matches){
  const maxRound=Math.max(0,...matches.map(m=>m.round));
  const rounds=Array.from({length:maxRound},()=>new Set());
  matches.forEach(m=>[m.team1A,m.team1B,m.team2C,m.team2D].forEach(p=>rounds[m.round-1].add(p.name)));
  return _restRunStats(rounds);
}
function _teamRosterAverageBalance(blue,white){
  const average=t=>t.length?t.reduce((sum,p)=>sum+effLevel(p),0)/t.length:0;
  const rawDelta=average(blue)-average(white);
  const targetDelta=(blue.length-white.length)*0.1;
  return {rawDelta,targetDelta,residual:Math.abs(rawDelta-targetDelta)};
}

const BALANCE_PARTNER_GAP_OK=MATCH_QUALITY?.constants.partnerGapOk??1.25;
const BALANCE_PARTNER_GAP_CAUTION=MATCH_QUALITY?.constants.partnerGapCaution??2.25;
const BALANCE_PARTNER_GAP_HARD=MATCH_QUALITY?.constants.partnerGapHard??3;
const BALANCE_TEAM_DIFF_TARGET=MATCH_QUALITY?.constants.teamDiffTarget??1.5;
const BALANCE_TEAM_DIFF_LIMIT=MATCH_QUALITY?.constants.teamDiffLimit??2;
const BALANCE_TEAM_DIFF_SEVERE=MATCH_QUALITY?.constants.teamDiffSevere??3;
function balanceTeamDiffPenalty(diff){
  if(MATCH_QUALITY)return MATCH_QUALITY.teamDiffPenalty(diff);
  const d=Math.max(0,Number.isFinite(+diff)?+diff:0);
  let penalty=d*360;
  if(d>BALANCE_TEAM_DIFF_TARGET)penalty+=(d-BALANCE_TEAM_DIFF_TARGET)*1600;
  if(d>BALANCE_TEAM_DIFF_LIMIT)penalty+=50000+(d-BALANCE_TEAM_DIFF_LIMIT)*12000;
  return penalty;
}
function _balanceQualityStats(matches,settings={}){
  const list=(matches||[]).map(_teamBalanceDiff);
  const count=list.length||1;
  const avgLD=list.reduce((s,v)=>s+v,0)/count;
  const maxLD=list.reduce((m,v)=>Math.max(m,v),0);
  const cautionCount=list.filter(v=>v>BALANCE_TEAM_DIFF_TARGET).length;
  const hardCount=(matches||[]).filter((m,i)=>list[i]>BALANCE_TEAM_DIFF_LIMIT||!_teamPairBalance([m.team1A,m.team1B],[m.team2C,m.team2D]).allowed).length;
  const severeCount=list.filter(v=>v>=BALANCE_TEAM_DIFF_SEVERE).length;
  const weightedPenalty=list.reduce((s,v)=>s+balanceTeamDiffPenalty(v),0);
  const roundBias=!!settings.teamMode?_teamRoundLevelBias(matches):{maxBias:0,totalBias:0};
  return {avgLD,maxLD,cautionCount,hardCount,severeCount,weightedPenalty,
    roundBiasMax:roundBias.maxBias,roundBiasTotal:roundBias.totalBias};
}
/* 이 경기에서 1번 자리가 청팀인가.
   대진 생성이 "team1 은 항상 청팀"을 보장하므로 평소에는 team1A 의 소속을 그대로
   읽으면 된다. 다만 임원이 **상대 팀 선수를 땜방으로** 넣으면(v1.10.565~) 그
   자리의 사람만 홍팀이 된다 — 그때 경기의 청/홍까지 뒤집히면 팀 점수가 반대로
   붙는다. 그래서 교체를 받아 적을 때 원래 소속을 `team1Side` 에 적어 두고,
   여기서는 그 기록을 먼저 본다(회원 화면도 t1=청팀으로 집계한다). */
function _teamMatchIsBlueFirst(m){
  const side=m&&m.team1Side;
  if(side)return side==='청팀';
  return !!(m&&m.team1A&&m.team1A.team==='청팀');
}
function _teamRoundLevelBias(matches){
  const byRound={};
  (matches||[]).forEach(m=>{
    if(!m||!m.round||!m.team1A||!m.team2C)return;
    const t1=Number.isFinite(+m.team1Level)?+m.team1Level:effLevel(m.team1A)+effLevel(m.team1B);
    const t2=Number.isFinite(+m.team2Level)?+m.team2Level:effLevel(m.team2C)+effLevel(m.team2D);
    const adjusted=t1-t2-(MATCH_QUALITY?.constants.partnerGapWeight??0.35)
      *(balancePartnerLevelGap([m.team1A,m.team1B])-balancePartnerLevelGap([m.team2C,m.team2D]));
    const blueDelta=_teamMatchIsBlueFirst(m)?adjusted:-adjusted;
    byRound[m.round]=(byRound[m.round]||0)+blueDelta;
  });
  const vals=Object.values(byRound).map(v=>Math.abs(v));
  return {
    maxBias: vals.reduce((m,v)=>Math.max(m,v),0),
    totalBias: vals.reduce((s,v)=>s+v,0)
  };
}
function balancePartnerLevelGap(team){
  if(MATCH_QUALITY)return MATCH_QUALITY.partnerGap(team);
  if(!team||team.length<2)return 0;
  return Math.abs(effLevel(team[0])-effLevel(team[1]));
}
function _teamPairBalance(t1,t2){
  if(MATCH_QUALITY?.pairBalance)return MATCH_QUALITY.pairBalance(t1,t2);
  const sum=t=>t.reduce((n,p)=>n+effLevel(p),0);
  const raw=sum(t1)-sum(t2),asymmetry=balancePartnerLevelGap(t1)-balancePartnerLevelGap(t2);
  const adjusted=raw-0.35*asymmetry;
  const compoundDisadvantage=Math.abs(asymmetry)>1.5+1e-9&&raw*asymmetry< -1e-9;
  return {rawDiff:Math.round(Math.abs(raw)*100)/100,adjustedDiff:Math.round(Math.abs(adjusted)*100)/100,
    compoundDisadvantage,allowed:Math.abs(raw)<=2+1e-9&&Math.abs(adjusted)<=(compoundDisadvantage?1.5:2)+1e-9};
}
function _teamBalanceDiff(m){
  const balance=_teamPairBalance([m.team1A,m.team1B],[m.team2C,m.team2D]);
  return Math.max(Math.abs(Number(m.levelDiff)||0),balance.rawDiff,balance.adjustedDiff);
}
function _teamPairBalancePenalty(t1,t2){
  const balance=_teamPairBalance(t1,t2);
  return balanceTeamDiffPenalty(Math.max(balance.rawDiff,balance.adjustedDiff))+(balance.allowed?0:50000);
}
const BALANCE_PARTNER_GAP_SYMMETRY=MATCH_QUALITY?.constants.partnerGapSymmetryLimit??1.5;
/* 약한 고리 집중공략 (운영자 2026-08-14): 복식은 약한 파트너를 노려 점수를 딴다.
   좌우 합이 같아도 페어 내부 격차가 「비대칭」이면 격차 큰 쪽이 진다.
   나란한 격차(초심전 0.5+4 vs 0.5+4)는 서로 상쇄되므로 벌점이 없다.
   품질점검의 partnerGapSymmetryLimit 잣대를 생성 단계에 미리 적용하는 것. */
function pairGapAsymmetryPenalty(t1,t2){
  const g1=balancePartnerLevelGap(t1), g2=balancePartnerLevelGap(t2);
  const sym=Math.abs(g1-g2);
  // 서열: 경미한 비대칭 < 파트너 반복(900) < 극단 비대칭.
  // 처음 넣었던 기울기(60/500)는 sym 3 짜리를 피하려고 반복을 사들여
  // 다양성이 무너졌다(2026-08-14 실측) — 반복보다 싼 수준으로 완화.
  let penalty=sym*40;
  if(sym>BALANCE_PARTNER_GAP_SYMMETRY)penalty+=(sym-BALANCE_PARTNER_GAP_SYMMETRY)*300;
  // 양쪽 다 극단이면 대칭이어도 가볍게 회피 — 즐거움과 부상 위험
  penalty+=(Math.max(0,g1-BALANCE_PARTNER_GAP_CAUTION)+Math.max(0,g2-BALANCE_PARTNER_GAP_CAUTION))*120;
  return penalty;
}
function balancePartnerLevelGapPenalty(team){
  if(MATCH_QUALITY)return MATCH_QUALITY.partnerGapPenalty(team);
  const gap=balancePartnerLevelGap(team);
  if(gap<=BALANCE_PARTNER_GAP_OK)return 0;
  let penalty=(gap-BALANCE_PARTNER_GAP_OK)*900;
  if(gap>BALANCE_PARTNER_GAP_CAUTION)penalty+=1200+(gap-BALANCE_PARTNER_GAP_CAUTION)*2200;
  if(gap>=BALANCE_PARTNER_GAP_HARD)penalty+=4200+(gap-BALANCE_PARTNER_GAP_HARD)*3200;
  return penalty;
}
let _currentRound=1;
let _partnerGapThreshold=2; // 파트너 최소 간격 (generateMatches에서 자동 설정)
/* 경기 점수제 & 점수제별 경기당 예상 시간(분, 코트전환·휴식 포함) */
let _pointSystem=25;
const _POINT_MINUTES={25:15, 21:12, 15:9};
function setPointSystem(pt){
  _pointSystem=pt;
  document.querySelectorAll('.pseg-btn').forEach(b=>b.classList.toggle('active', +b.dataset.pt===pt));
  updateSettingsMiniSummary();
  // 이미 대진표가 있으면 예상 시간만 즉시 갱신
  if(currentMatches.length) renderResults(currentMatches,currentParticipants,currentSettings);
}
let _skipNewFirstRound=true; // 신규선수 1라운드 제외 여부 (라운드 직접선택 시 false)
let teamAssignment=null;
let currentMatches=[];
let currentParticipants=[];
let currentSettings={};
const _teamManualClosedSections=new Set();
/* 카드를 접는 방법이 둘이었다 — 요약 줄과 「접기」 버튼. 버튼으로 접어야만 기억되고
   요약 줄로 접으면 다음 렌더에 도로 열렸다. 버튼을 없애고 요약 줄 하나로 모으면서,
   기억 장치를 toggle 이벤트로 옮긴다. 단계 게이팅이 접은 것은 「수동」이 아니므로
   _teamProgrammaticOpen 으로 걸러낸다(2026-09-03). */
let _teamProgrammaticOpen=false;
function _teamSetOpenSilently(el,v){
  _teamProgrammaticOpen=true;
  try{ el.open=v; } finally{ _teamProgrammaticOpen=false; }
}
document.addEventListener('toggle',(e)=>{      // toggle 은 버블하지 않는다 → capture 필수
  const el=e.target;
  if(!el||el.tagName!=='DETAILS'||!el.id||!el.classList.contains('card'))return;
  if(_teamProgrammaticOpen)return;
  if(el.open)_teamManualClosedSections.delete(el.id);
  else _teamManualClosedSections.add(el.id);
  if(!el.open&&['sec-players','sec-rsvp'].includes(el.id)){
    delete el.dataset.editing;
    if(el.id==='sec-rsvp'||_directPlayers.length)el.classList.add('hidden');
  }
},true);

/* ═══ 되돌리기(Undo) 스택 ═══ */
const _UNDO_MAX=20;
let _undoStack=[];   // 스냅샷 배열 (최신이 마지막)
let _undoInProgress=false; // 되돌리기 실행 중 플래그 (중복 push 방지)

function _captureUndoSnapshot(label){
  if(_undoInProgress) return;
  if(!currentMatches.length && !_directPlayers.length) return;
  // 현재 점수 읽기
  const scores=currentMatches.map((m,i)=>{
    const s1=document.getElementById('s1_'+i);
    const s2=document.getElementById('s2_'+i);
    return{s1:s1?parseInt(s1.value)||0:0,s2:s2?parseInt(s2.value)||0:0};
  });
  const snap={
    predictionBaseline:globalThis.KokTeamPredictionRecap?.snapshot(),
    predictionOfficialFinish:globalThis.KokTeamPredictionRecap?.officialFinish(),
    label: label||'변경',
    ts: Date.now(),
    directPlayers: JSON.parse(JSON.stringify(_directPlayers)),
    teamAssignment: teamAssignment?JSON.parse(JSON.stringify(teamAssignment)):null,
    teamModeOverride: _teamModeOverride,
    teamWanted: _teamWanted,
    partners: JSON.parse(JSON.stringify(_partners||[])),
    captains: JSON.parse(JSON.stringify(captains)),
    matches: JSON.parse(JSON.stringify(currentMatches)),
    participants: JSON.parse(JSON.stringify(currentParticipants)),
    settings: JSON.parse(JSON.stringify(currentSettings)),
    winOverride: JSON.parse(JSON.stringify(winOverride)),
    lockedBeforeRound: _lockedBeforeRound,
    pointSystem: _pointSystem,
    scores,
    courtsVal: document.getElementById('courts')?.value,
    gppVal: document.getElementById('gamesPerPlayer')?.value,
  };
  _undoStack.push(snap);
  if(_undoStack.length>_UNDO_MAX) _undoStack.shift();
  _updateUndoBtn();
}

function _updateUndoBtn(){
  const label=_undoStack.length>0?_undoStack[_undoStack.length-1].label:null;
  ['undoBtn','undoBtnMain'].forEach(id=>{
    const btn=document.getElementById(id);
    if(!btn) return;
    btn.disabled=!label;
    btn.title=label?'되돌리기: '+label:'되돌릴 내역 없음';
    btn.style.opacity=label?'1':'0.4';
    // undoBtnMain은 텍스트를 짧게 (↩ 아이콘만)
    // undoBtn은 전체 텍스트 유지
  });
}

function undoAction(){
  if(!_undoStack.length){ alert('되돌릴 내역이 없습니다.'); return; }
  _undoInProgress=true;
  try{
    const snap=_undoStack.pop();
    // ① 데이터 복원 (UI 이전에 먼저 완료)
    _directPlayers.length=0;
    (snap.directPlayers||[]).forEach(p=>_directPlayers.push(p));
    teamAssignment=snap.teamAssignment||null;
    _teamModeOverride=snap.teamModeOverride===false?false:null;
    _teamWanted=snap.teamWanted!=null?!!snap.teamWanted:_teamModeOverride!==false;
    if(Array.isArray(snap.partners))_partners=JSON.parse(JSON.stringify(snap.partners));
    if(snap.captains)captains=JSON.parse(JSON.stringify(snap.captains));
    globalThis.KokTeamPredictionRecap?.restore(snap.predictionBaseline,Object.values(snap.winOverride||{}).some(Boolean),snap.predictionOfficialFinish);
    currentMatches=JSON.parse(JSON.stringify(snap.matches||[]));
    currentParticipants=JSON.parse(JSON.stringify(snap.participants||[]));
    currentSettings=_teamAutoFormatSettings(JSON.parse(JSON.stringify(snap.settings||{})),currentParticipants);
    if(typeof _teamReshuffleStatus==='function')_teamReshuffleStatus('');
    _lockedBeforeRound=snap.lockedBeforeRound!=null?snap.lockedBeforeRound:null;
    _pointSystem=snap.pointSystem||25;
    Object.keys(winOverride).forEach(k=>delete winOverride[k]);
    Object.assign(winOverride, snap.winOverride||{});
    // ② 설정 입력값 복원
    const _setVal=(id,v)=>{const el=document.getElementById(id);if(el&&v!=null)el.value=v;};
    _setVal('courts',snap.courtsVal);
    _setVal('gamesPerPlayer',snap.gppVal);
    // ③ UI 렌더링 (각각 try-catch로 보호)
    try{renderDirectPlayerList();}catch(e){console.warn('undo:renderDirectPlayerList',e);}
    try{if(teamAssignment) renderTeamList();}catch(e){console.warn('undo:renderTeamList',e);}
    try{updateTeamModeBadge();}catch(e){console.warn('undo:updateTeamModeBadge',e);}
    if(currentMatches.length){
      try{
        renderResults(currentMatches,currentParticipants,currentSettings);
        show('resultArea');
      }catch(e){console.warn('undo:renderResults',e);}
      setTimeout(()=>{
        try{
          (snap.scores||[]).forEach((sc,i)=>{
            const s1=document.getElementById('s1_'+i);
            const s2=document.getElementById('s2_'+i);
            if(s1) s1.value=sc.s1||'';
            if(s2) s2.value=sc.s2||'';
          });
          updateScores();
          scheduleSave();
        }catch(e){console.warn('undo:scores',e);}
      },100);
    }
    _showUndoToast(snap.label||'변경');
    setSaveStatus('saving');
  } catch(e){
    console.error('undoAction 오류:', e);
    alert('되돌리기 오류: '+e.message);
  } finally {
    _undoInProgress=false;
    _updateUndoBtn();
  }
}

function _showUndoToast(label){
  let t=document.getElementById('undoToast');
  if(!t){
    t=document.createElement('div');t.id='undoToast';
    t.style.cssText='position:fixed;bottom:80px;left:50%;transform:translateX(-50%);background:rgba(30,30,30,.9);color:#fff;padding:8px 18px;border-radius:20px;font-size:.78rem;z-index:9999;pointer-events:none;transition:opacity .3s;';
    document.body.appendChild(t);
  }
  t.textContent='↩ 되돌렸습니다: '+label;
  t.style.opacity='1';
  clearTimeout(t._timer);
  t._timer=setTimeout(()=>{t.style.opacity='0';},2200);
}
let teamNames={blue:'청 팀',white:'홍 팀'};

/* ═══ NAV ═══ */
function switchNav(p){
  document.querySelectorAll('.nav-tab').forEach((t,i)=>t.classList.toggle('active',['main','roster','manual'][i]===p));
  ['pageMain','pageRoster','pageManual'].forEach((id,i)=>document.getElementById(id).classList.toggle('active',['main','roster','manual'][i]===p));
}


/* ═══ TEAM NAME CHANGE ═══ */
function syncFixedTeamNames(){
  teamNames.blue='청 팀';
  teamNames.white='홍 팀';
  const bi=document.getElementById('blueNameInput'); if(bi) bi.value=teamNames.blue;
  const wi=document.getElementById('whiteNameInput'); if(wi) wi.value=teamNames.white;
  const sb=document.getElementById('sbBlueName'); if(sb) sb.value=teamNames.blue;
  const sw=document.getElementById('sbWhiteName'); if(sw) sw.value=teamNames.white;
}
function onTeamNameChange(){
  syncFixedTeamNames();
  if(currentMatches.length) refreshScoreLabels();
}
function onSbNameChange(side){
  syncFixedTeamNames();
  if(currentMatches.length) refreshScoreLabels();
}
function refreshScoreLabels(){
  currentMatches.forEach((m,i)=>{
    const t1b=_teamMatchIsBlueFirst(m);
    const sl1=currentSettings.teamMode?(t1b?teamNames.blue:teamNames.white):'A';
    const sl2=currentSettings.teamMode?(t1b?teamNames.white:teamNames.blue):'B';
    const el1=document.getElementById('sl1_'+i);
    const el2=document.getElementById('sl2_'+i);
    if(el1)el1.textContent=sl1;
    if(el2)el2.textContent=sl2;
  });
  updateScores();
}

/* ═══ PASTE / PARSE (parseParticipants 유지 — roster 로드에 사용) ═══ */
function onPasteInput(){ /* 미사용 — 직접입력 전용 모드 */ }
function _onPasteInput_UNUSED(){
  const text='';
  const lines=text.split('\n').filter(l=>l.trim());
  const parsed=parseParticipants(text);
  const valid=parsed.filter(p=>p._valid);
  const st=document.getElementById('parseStatus');
  if(valid.length>0){
    const withTeam=valid.filter(p=>p.team==='청팀'||p.team==='홍팀').length;
    st.style.color='var(--green)';
    st.textContent=`✓ ${valid.length}명 인식${withTeam?` (팀 지정 ${withTeam}명)`:''} (오류 ${parsed.filter(p=>!p._valid).length}행)`;
    const hasTeamData=valid.some(p=>p.team==='청팀'||p.team==='홍팀');
    if(hasTeamData) applyColumnTeamAssignment(valid);
    else if(teamAssignment){
      teamAssignment=null;
      document.getElementById('teamListWrap').classList.remove('show');
      document.getElementById('teamAssignBtn').classList.remove('done');
      document.getElementById('teamAssignBtn').innerHTML='⚖️ 청/홍팀 자동 배정 <span style="font-size:.7rem;opacity:.6">(선택)</span>';
      updateTeamModeBadge();
    }
  } else { st.textContent=''; }
}

function applyColumnTeamAssignment(valid){
  const blue=valid.filter(p=>p.team==='청팀');
  const white=valid.filter(p=>p.team==='홍팀');
  // those without team go to smaller team
  valid.filter(p=>p.team!=='청팀'&&p.team!=='홍팀').forEach(p=>{
    if(blue.length<=white.length){p.team='청팀';blue.push(p);}
    else{p.team='홍팀';white.push(p);}
  });
  teamAssignment={blue,white};
  updateTeamModeBadge();
  renderTeamList();
  const btn=document.getElementById('teamAssignBtn');
  btn.classList.add('done');
  btn.innerHTML='✅ 시트 팀 배정 적용됨 (재배정하려면 클릭)';
}

function parseParticipants(raw){
  const lines=raw.split('\n').map(l=>l.trimEnd()).filter(l=>l.trim());
  const result=[];
  lines.forEach(line=>{
    const cols=line.split(/\t/).map(c=>c.trim());
    let name,levelRaw,genderRaw,teamRaw='';
    // handle row-number prefix (e.g. "1  연습01  3  남")
    if(cols.length>=4&&!isNaN(Number(cols[0]))&&cols[0]!==''){
      name=cols[1];levelRaw=cols[2];genderRaw=cols[3];teamRaw=cols[4]||'';
    } else if(cols.length>=3){
      name=cols[0];levelRaw=cols[1];genderRaw=cols[2];teamRaw=cols[3]||'';
    } else return;
    name=(name||'').trim();
    if(!name||name==='이름'||name==='name'||name==='a') return;
    const gender=genderRaw==='남'?'M':genderRaw==='여'?'F':null;
    // 급수(A~E) 또는 숫자 레벨 처리 — 여자는 남자 대비 -1 레벨
    const _GMAP={'S':7,'A':6,'B':5,'C':4,'D':3,'E':2};
    const _gs=(levelRaw||'').trim().toUpperCase();
    let level=null,_parsedGrade=null;
    if(_gs in _GMAP){
      _parsedGrade=_gs;
      level=_GMAP[_gs]+(gender==='F'?-1:0);
    } else {
      const n=parseFloat(levelRaw);
      if(!isNaN(n)&&n>=0&&n<=5)level=Math.round(n);
    }
    // team column: 청/c/blue → 청팀, 백/w/white → 홍팀
    let team='';
    const tr=teamRaw.trim();
    if(tr==='청'||tr==='청팀') team='청팀';
    else if(tr==='백'||tr==='홍팀') team='홍팀';
    result.push({
      name,level:level!=null?level:1,gender:gender||'M',team,
      _valid:level!==null&&!!gender,_grade:_parsedGrade,_levelRaw:levelRaw,_genderRaw:genderRaw,
      gamesPlayed:0,lastRoundPlayed:0,
      womenDoublesPlayed:0,menDoublesPlayed:0,mixedDoublesPlayed:0,adjustmentPlayed:0,
      partnerCount:{},opponentCount:{}
    });
  });
  return result;
}

/* ═══ TEAM ASSIGNMENT ═══ */
function _teamConfirmOverwriteGeneratedBracket(actionText, actionLabel){
  if(_teamBlockFullReassignment())return false;
  if(!currentMatches.length)return true;
  if(!_teamConfirmDetachLiveBeforeChange(actionLabel||actionText))return false;
  const enteredScores=Object.keys(winOverride).filter(k=>winOverride[k]).length;
  const msg=enteredScores>0
    ? `이미 대진표가 있고 ${enteredScores}경기의 승패가 입력되어 있습니다.\n\n${actionText}하면 현재 대진표와 입력된 결과가 모두 사라집니다.\n계속할까요?`
    : `이미 생성된 대진표가 있습니다.\n\n${actionText}하면 현재 대진표가 사라집니다.\n계속할까요?`;
  return confirm(msg);
}

// Keep event-only ratings out of the roster. Use one immutable set of inputs
// for team selection, match generation and candidate comparisons.
function _teamSkillInputs(frozen){
  if(frozen){
    return _directPlayers.map(p=>{
      const saved=frozen.find(m=>m.name===p.name&&(!m.memberId||!p.memberId||m.memberId===p.memberId)
        &&(!m.clubId||!p.clubId||m.clubId===p.clubId));
      return saved?{...p,skillRating:saved.skillRating,level:saved.level}:p;
    });
  }
  const rows=window.KokAutoSkill.players(_directPlayers,rosters.clubs);
  return rows.map(p=>window.teamEventSkillPlayer?window.teamEventSkillPlayer(p):p);
}
const _teamAutoRatingInputs=new WeakMap();
function _teamLineupKey(assignment){
  return JSON.stringify([assignment.blue,assignment.white].map(side=>side.map(p=>p.name).sort()));
}
function _teamRatingKey(rows){
  return JSON.stringify(rows.map(p=>[p.name,p.skillRating,p.level]).sort(([a],[b])=>a.localeCompare(b)));
}
function _teamRefreshAutoRatings(rows){
  if(!teamAssignment||currentMatches.length)return;
  const before=_teamAutoRatingInputs.get(teamAssignment);
  if(before&&before.lineup===_teamLineupKey(teamAssignment)&&before.ratings!==_teamRatingKey(rows)){
    // Only an untouched automatic split may be recomputed. Keep manual moves.
    teamAssignment=null;
  }
}
function _teamCommitRatings(players){
  if(!teamAssignment)return;
  const byName=new Map(players.map(p=>[p.name,p]));
  const update=p=>{
    const src=byName.get(p.name);
    if(!src||p.memberId&&src.memberId&&p.memberId!==src.memberId||p.clubId&&src.clubId&&p.clubId!==src.clubId)return p;
    return {...p,skillRating:src.skillRating,level:src.level};
  };
  teamAssignment={...teamAssignment,blue:teamAssignment.blue.map(update),white:teamAssignment.white.map(update)};
  renderTeamList();
}
let _teamWaitingForRatings=false;
function _teamGenerateWhenReady(opts){
  if(_teamWaitingForRatings)return false;
  const signature=()=>JSON.stringify([_directPlayers,_partners,captains,_teamModeOverride,currentMatches,teamAssignment,
    document.getElementById('courts')?.value,document.getElementById('gamesPerPlayer')?.value]);
  const original=signature();
  _teamWaitingForRatings=true;
  return window.KokAutoSkill.whenReady(()=>{
    _teamWaitingForRatings=false;
    if(signature()!==original){
      showWarn('점수를 확인하는 동안 명단이나 설정이 바뀌었습니다. 확인 후 다시 생성해 주세요.');
      return false;
    }
    return generate({...opts,ratingsReady:true});
  });
}

let _teamReassignmentNotice='';
const _teamAssignmentPreviews=new WeakMap();
let _teamAssignmentBusy=false;
let _teamReshuffleMessage='';
let _teamReshuffleState='done';
function _teamReshuffleStatus(message,state='done'){
  _teamReshuffleMessage=message;
  _teamReshuffleState=state;
  const status=document.getElementById('teamReshuffleStatus');
  if(status){status.textContent=message;status.dataset.state=state;status.hidden=!message;}
}
function _teamAssignmentStatus(message,state='done'){
  const status=document.getElementById('teamAssignStatus');
  if(status){status.textContent=message;status.dataset.state=state;status.hidden=!message;}
}
function _teamAssignmentPaint(message){
  const label=document.getElementById('loadingText');
  if(label)label.textContent=message;
  // Leave a rendering opportunity before each bounded unit of computation.
  return new Promise(resolve=>setTimeout(resolve,32));
}
async function _teamRunAssignmentComparison(blue,white,settings,locked,checkCurrent=()=>{},context={}){
  const steps=_teamJointAllocationSteps(blue,white,settings,locked,context);
  for(let step=steps.next();;step=steps.next()){
    if(step.done)return step.value;
    await _teamAssignmentPaint(step.value);
    checkCurrent();
  }
}
// Only user-facing buttons take the asynchronous path. Automatic setup and
// restore callers retain doTeamAssign's synchronous return value.
async function doTeamAssignFromUI({bracketOnly=false}={}){
  if(_teamAssignmentBusy)return false;
  if(globalThis.KokAutoSkill&&_teamWaitingForRatings)return false;
  const status=bracketOnly?_teamReshuffleStatus:_teamAssignmentStatus;
  if(_teamBlockFullReassignment()){
    status('운동 시작 후에는 전체 팀을 다시 배정할 수 없습니다. 현장 교체는 회원 링크에서 운영진이 경기의 선수 이름을 눌러 진행하세요.','error');
    return false;
  }
  const regenerate=!!currentMatches.length;
  if(regenerate&&!bracketOnly&&!_teamConfirmOverwriteGeneratedBracket('청/홍팀을 다시 배정하고 새 대진표를 생성','청/홍팀 재배정과 새 대진표 생성')){
    status('재배정을 취소했습니다. 기존 편성을 유지합니다.');return false;
  }
  if(regenerate&&bracketOnly&&!_teamConfirmDetachLiveBeforeChange('대진 재배정')){
    status('재배정을 취소했습니다. 기존 편성을 유지합니다.');return false;
  }
  const before={assignment:teamAssignment,matches:currentMatches,participants:currentParticipants,settings:currentSettings,
    wanted:_teamWanted,override:_teamModeOverride,notice:_teamReassignmentNotice,undo:_undoStack.slice(),
    predictionBaseline:globalThis.KokTeamPredictionRecap?.snapshot(),predictionOfficialFinish:globalThis.KokTeamPredictionRecap?.officialFinish(),
    wins:{...winOverride},locked:_lockedBeforeRound,operators:temporaryOperators.slice(),
    live:{late:_liveLate,party:_liveParty,inputs:_liveResultInputs,conflicts:_liveResultConflicts,
      substitutions:_liveSubstitutions,winAt:{...liveWinAt},startedAt:_liveMatchStartedAt},
    scores:currentMatches.map((m,i)=>['s1_','s2_'].map(prefix=>document.getElementById(prefix+i)?.value||''))};
  const inputSignature=()=>JSON.stringify([_directPlayers.map(({memberId,...p})=>p),_partners,captains,
    document.getElementById('courts')?.value,document.getElementById('gamesPerPlayer')?.value]);
  const originalInput=inputSignature();
  let stale=false,expectedAssignment=before.assignment,capturedUndo=null,capturedHistory=null;
  const stateSignature=()=>JSON.stringify([currentMatches,currentParticipants,currentSettings]);
  const originalState=stateSignature();
  let expectedAssignmentSignature=JSON.stringify(teamAssignment),expectedMode=JSON.stringify([_teamWanted,_teamModeOverride]);
  const checkCurrent=()=>{
    if(_teamFullReassignmentLocked()||currentMatches!==before.matches||currentParticipants!==before.participants
      ||currentSettings!==before.settings||teamAssignment!==expectedAssignment||inputSignature()!==originalInput
      ||stateSignature()!==originalState||JSON.stringify(teamAssignment)!==expectedAssignmentSignature
      ||JSON.stringify([_teamWanted,_teamModeOverride])!==expectedMode){
      stale=true;throw new Error('계산 중 참가자·설정 또는 경기 상태가 변경되었습니다. 현재 화면을 확인하고 다시 시도해 주세요.');
    }
  };
  const buttons=['teamAssignBtn','teamReassignBtn','teamReshuffleBtn'].map(id=>document.getElementById(id)).filter(Boolean);
  const disabled=buttons.map(button=>button.disabled);
  const overlay=document.getElementById('loadingOverlay'),label=document.getElementById('loadingText');
  const previousLabel=label?.textContent||'최적 대진 탐색 중...';
  _teamAssignmentBusy=true;
  if(!bracketOnly)_teamReshuffleStatus('');
  buttons.forEach(button=>{button.disabled=true;button.setAttribute('aria-busy','true');});
  overlay.classList.add('on');
  const progress=bracketOnly?'현재 대진보다 나은 편성을 찾고 있습니다…':'청·홍 팀 배정을 검토하고 있습니다…';
  status(progress,'busy');
  let completed=false;
  try{
    hideErr();hideWarn();
    await _teamAssignmentPaint(progress);
    const auto=globalThis.KokAutoSkill;
    const skillInputs=auto?(bracketOnly?_teamSkillInputs(before.participants):await auto.whenReady(()=>_teamSkillInputs())):null;
    // The live state may have changed while yielding to the browser.
    checkCurrent();
    if(regenerate){
      _captureUndoSnapshot(bracketOnly?'대진 재배정 전':'팀 재배정 전');
      capturedUndo=_undoStack[_undoStack.length-1];capturedHistory=_undoStack.slice();
      if(before.undo.includes(capturedUndo))capturedUndo=null;
    }
    let selectedCandidate=null,result=null;
    const originalCandidate={matches:before.matches,participants:before.participants,settings:before.settings,womenRecoveryOrigin:before.settings.womenRecoveryOrigin};
    // doTeamAssign intentionally stages team mode before its first yield.
    if(!bracketOnly)expectedMode=JSON.stringify([true,null]);
    const assigned=bracketOnly||await doTeamAssign({forGenerate:true,compareTeams:!!before.assignment,cooperative:true,checkCurrent,skillInputs,
      currentCandidate:originalCandidate,onCandidate:candidate=>{selectedCandidate=candidate;}});
    expectedAssignment=teamAssignment;
    expectedAssignmentSignature=JSON.stringify(teamAssignment);
    if(!assigned)throw new Error(document.getElementById('errBar')?.textContent||'팀 배정 조건을 확인해 주세요.');
    if(regenerate){
      const generated=await generate({skipExistingConfirm:true,skipUndoSnapshot:true,cooperative:true,checkCurrent,skillInputs,
        preferredCandidate:selectedCandidate,allocationOrigin:originalCandidate,recoveryOrigin:before.settings.womenRecoveryOrigin,preserveCandidate:bracketOnly?originalCandidate:null,onResult:value=>{result=value;}});
      if(!generated)throw new Error(document.getElementById('errBar')?.textContent||'새 대진표를 생성하지 못했습니다.');
    }
    completed=true;
    if(result?.changed===false)_undoStack=before.undo;
    if(bracketOnly){
      status(result?.changed?'대진을 개선했습니다. 품질 '+result.beforeScore+' → '+result.score+'점.':'더 나은 대진을 찾지 못해 현재 '+(result?.score??'')+'점 편성을 유지했습니다. 다시 누르면 추가로 탐색합니다.');
    }else status([_teamReassignmentNotice||'청·홍 팀 배정이 완료되었습니다.',_teamAssignmentPreviews.get(teamAssignment)?.notice,regenerate?'대진표에 반영했습니다.':''].filter(Boolean).join(' '));
    scheduleSave();
    return true;
  }catch(error){
    console.error(error);
    status((stale?'재배정을 중단했습니다. ':'재배정을 완료하지 못했습니다. 기존 편성을 유지합니다. ')+error.message,'error');
    return false;
  }finally{
    if(!completed){
      if(!stale){
        teamAssignment=before.assignment;
        globalThis.KokTeamPredictionRecap?.restore(before.predictionBaseline,Object.values(before.wins).some(Boolean),before.predictionOfficialFinish);
        currentMatches=before.matches;currentParticipants=before.participants;currentSettings=before.settings;
        Object.keys(winOverride).forEach(k=>delete winOverride[k]);Object.assign(winOverride,before.wins);
        _lockedBeforeRound=before.locked;temporaryOperators=before.operators;
        _liveLate=before.live.late;_liveParty=before.live.party;_liveResultInputs=before.live.inputs;
        _liveResultConflicts=before.live.conflicts;_liveSubstitutions=before.live.substitutions;_liveMatchStartedAt=before.live.startedAt;
        Object.keys(liveWinAt).forEach(k=>delete liveWinAt[k]);Object.assign(liveWinAt,before.live.winAt);
        _teamWanted=before.wanted;_teamModeOverride=before.override;_teamReassignmentNotice=before.notice;
      }else if(teamAssignment===expectedAssignment&&currentMatches===before.matches
        &&JSON.stringify(teamAssignment)===expectedAssignmentSignature){
        // Undo only the staged assignment that this operation still owns.
        // An external replacement of the teams/bracket must remain untouched.
        teamAssignment=before.assignment;
      }
      const ownHistory=capturedHistory&&_undoStack.length===capturedHistory.length&&_undoStack.every((item,i)=>item===capturedHistory[i]);
      if(!stale||ownHistory)_undoStack=before.undo;
      else if(capturedUndo)_undoStack=_undoStack.filter(item=>item!==capturedUndo);
      try{
        _updateUndoBtn();updateTeamModeBadge();renderTeamList();
        if(!stale&&before.matches.length){
          renderResults(before.matches,before.participants,before.settings);
          before.scores.forEach((scores,i)=>scores.forEach((value,k)=>{
            const field=document.getElementById((k?'s2_':'s1_')+i);if(field)field.value=value;
          }));
          updateScores();
        }
      }catch(error){console.error(error);}
    }
    overlay.classList.remove('on');
    if(label)label.textContent=previousLabel;
    buttons.forEach((button,i)=>{button.disabled=disabled[i];button.removeAttribute('aria-busy');});
    _teamAssignmentBusy=false;
    const currentButton=document.getElementById('teamReshuffleBtn');
    if(currentButton){currentButton.disabled=_teamFullReassignmentLocked();currentButton.removeAttribute('aria-busy');}
    if(bracketOnly)_updateUndoBtn();
  }
}
function doTeamAssign(opts={}){
  if(_teamBlockFullReassignment())return false;
  if(currentMatches.length&&!opts.forGenerate){
    if(!_teamConfirmOverwriteGeneratedBracket('청/홍팀을 다시 배정하고 새 대진표를 생성','청/홍팀 재배정과 새 대진표 생성'))return false;
    _captureUndoSnapshot('팀 재배정 전');
    const assigned=doTeamAssign({forGenerate:true,compareTeams:true,currentCandidate:{matches:currentMatches,participants:currentParticipants,settings:currentSettings}});
    if(!assigned)return false;
    generate({skipExistingConfirm:true,skipUndoSnapshot:true});
    return true;
  }
  if(!_directPlayers.length){showErr('참가자를 먼저 추가해주세요.');return false;}
  if(_directPlayers.length<4){showErr('팀 배정은 최소 4명이 필요합니다.');return false;}
  _teamWanted=true; // 팀전 의도 확정
  _teamModeOverride=null;
  const previousTeams=teamAssignment;
  const previousAssignment=teamAssignment?teamAssignment.blue.map(p=>p.name).sort().join('|'):null;
  const inputs=opts.skillInputs||(globalThis.KokAutoSkill?_teamSkillInputs():
    _directPlayers.map(p=>typeof window!=='undefined'&&window.teamEventSkillPlayer?window.teamEventSkillPlayer(p):p));
  const all=inputs.map(p=>({
    memberId:p.memberId||_teamEnsureMemberId(p),name:p.name, ...(Number.isFinite(p.skillRating)?{skillRating:p.skillRating}:{}), level:p.level,
    gender:p.gender==='남'?'M':'F',
    grade:p.grade, team:'', ...(p.clubId?{clubId:p.clubId}:{}),club:p.club||'',isGuest:!!p.isGuest,isClubOfficial:!!p.isClubOfficial, ageGroup:p.ageGroup||'40대',
    partnerId: (getPartnerInfo(p.name)||{}).id||null,
    partnerName: getPartnerOf(p.name)||null
  }));

  // 단장/부단장 고정. 고정 선수가 파트너를 갖고 있으면 파트너도 같은 팀으로 묶는다.
  const blueFixedNames=new Set([captains.blue.leader, captains.blue.sub].filter(Boolean));
  const whiteFixedNames=new Set([captains.white.leader, captains.white.sub].filter(Boolean));
  const pins=globalThis.TeamConstraints?.collect(opts.currentCandidate?.matches||(typeof currentMatches==='undefined'?[]:currentMatches))||[];
  for(const m of pins){
    for(const p of [m.team1A,m.team1B])blueFixedNames.add(p.name);
    for(const p of [m.team2C,m.team2D])whiteFixedNames.add(p.name);
  }
  if(pins.length&&[...blueFixedNames,...whiteFixedNames].some(n=>!all.some(p=>p.name===n)||(blueFixedNames.has(n)&&whiteFixedNames.has(n)))){
    showErr('고정 경기와 팀 구성이 맞지 않습니다. 해당 경기의 고정을 먼저 해제해 주세요.');return false;
  }
  for(const pair of _partners){
    const [a,b]=pair.members;
    const aBlue=blueFixedNames.has(a), bBlue=blueFixedNames.has(b);
    const aWhite=whiteFixedNames.has(a), bWhite=whiteFixedNames.has(b);
    if((aBlue&&bWhite)||(aWhite&&bBlue)){
      showErr(`고정 파트너 "${a}"·"${b}"가 청/홍팀 고정 선수로 갈라져 있습니다. 단장/부단장 지정 또는 파트너 지정을 먼저 조정해주세요.`);
      return false;
    }
    if(aBlue||bBlue){blueFixedNames.add(a);blueFixedNames.add(b);}
    if(aWhite||bWhite){whiteFixedNames.add(a);whiteFixedNames.add(b);}
  }
  const fixedNames=new Set([...blueFixedNames,...whiteFixedNames]);

  // 파트너 쌍 추출 (두 명 모두 미고정인 경우만 쌍으로 처리)
  const processedNames = new Set([...fixedNames]);
  const partnerPairs = [];
  for(const pair of _partners){
    const [a,b] = pair.members;
    if(!processedNames.has(a) && !processedNames.has(b)){
      const pa = all.find(p=>p.name===a);
      const pb = all.find(p=>p.name===b);
      if(pa&&pb){ partnerPairs.push([pa,pb]); processedNames.add(a); processedNames.add(b); }
    }
  }

  // 고정 선수(단장·부단장)를 시드로 — 이들의 레벨·인원·여성수를 출발점으로 삼는다
  const blueFixed = all.filter(p=>blueFixedNames.has(p.name));
  const whiteFixed = all.filter(p=>whiteFixedNames.has(p.name));

  // 파트너 쌍 배정: 시드 레벨합을 고려해 낮은 팀부터 배정 (시드에 합산해 둠)
  const seedBlue=[...blueFixed], seedWhite=[...whiteFixed];
  const sum=t=>t.reduce((s,p)=>s+effLevel(p),0);
  // Singles can fill remaining places later, but cannot undo a surplus of
  // already-seeded players. Reserve room on each side for each gender.
  const women=all.filter(p=>p.gender==='F').length;
  const ceilings=[Math.ceil(all.length/2),Math.ceil(women/2),Math.ceil((all.length-women)/2)];
  const excess=(team,pair)=>{
    const total=team.length+2,female=[...team,...pair].filter(p=>p.gender==='F').length;
    return [Math.max(0,total-ceilings[0]),Math.max(0,female-ceilings[1])+Math.max(0,total-female-ceilings[2])];
  };
  // 실력합이 높은 쌍부터 두 쪽의 남은 자리와 실력합을 비교한다.
  const sortedPairs=[...partnerPairs].sort((x,y)=>(effLevel(y[0])+effLevel(y[1]))-(effLevel(x[0])+effLevel(x[1])));
  for(const pair of sortedPairs){
    const blueKey=[...excess(seedBlue,pair),sum(seedBlue)];
    const whiteKey=[...excess(seedWhite,pair),sum(seedWhite)];
    (_isBetterQualityKey(whiteKey,blueKey)?seedWhite:seedBlue).push(...pair);
  }

  // 자유 선수를 시드 위에서 균형 배분
  const freePool = all.filter(p=>!processedNames.has(p.name));
  const {blue:newBlue, white:newWhite} = balanceTeams(freePool, seedBlue, seedWhite);

  let comparedTeams=false,selectedCandidate=null,pairedNotice='';_teamReassignmentNotice='';
  let blue = [...seedBlue, ...newBlue];
  let white = [...seedWhite, ...newWhite];
  const finish=()=>{
    if(opts.checkCurrent)opts.checkCurrent();
    teamAssignment={blue,white};
    if(globalThis.KokAutoSkill&&!currentMatches.length)_teamAutoRatingInputs.set(teamAssignment,
      {lineup:_teamLineupKey(teamAssignment),ratings:_teamRatingKey(inputs)});
    if(previousAssignment&&previousAssignment===blue.map(p=>p.name).sort().join('|')){
      _teamReassignmentNotice=comparedTeams?'이번 재검토에서 같은 팀안을 유지했습니다. 선수 이동은 적용하지 않았습니다.':'같은 명부·고정 조건에서 같은 팀안이 선택되었습니다. 이 설정은 팀별 전체 대진 비교 범위에 포함되지 않습니다.';
      showWarn(_teamReassignmentNotice);
    }
    if(pairedNotice){
      if(selectedCandidate)_teamAssignmentPreviews.set(teamAssignment,{candidate:selectedCandidate,notice:pairedNotice,captains:JSON.stringify(captains)});
    }
    blue.forEach(p=>p.team='청팀');
    white.forEach(p=>p.team='홍팀');
    updateTeamModeBadge();
    renderTeamList();
    const btn=document.getElementById('teamAssignBtn');
    btn.classList.add('done','hidden');
    const rbtn=document.getElementById('teamReassignBtn');
    if(rbtn) rbtn.classList.remove('hidden');
    btn.innerHTML='🔀 청/홍팀 균형 재검토';
    updateSettingsMiniSummary();
    if(opts.onCandidate)opts.onCandidate(selectedCandidate);
    return true;
  };
  const firstPairReview=!previousTeams&&partnerPairs.length>0;
  if((firstPairReview||opts.compareTeams||(!opts.forGenerate&&previousAssignment))&&all.length<=40){
    const gpp=parseInt(document.getElementById('gamesPerPlayer').value)||4;
    if([3,4].includes(gpp)){
      comparedTeams=true;
      const baseline=_teamPreviousAssignmentForComparison(all,previousTeams,{blue,white},blueFixedNames,whiteFixedNames,!!opts.currentCandidate?.matches?.length);
      blue=baseline.blue;white=baseline.white;
      const compareSettings={teamMode:true,gamesPerPlayer:gpp,courts:parseInt(document.getElementById('courts').value)||3};
      const context={currentCandidate:opts.currentCandidate,pairedOnly:firstPairReview};
      const applyComparison=compared=>{
        blue=compared.blue;white=compared.white;selectedCandidate=compared.bracket||null;pairedNotice=compared.pairedNotice||'';
        return finish();
      };
      if(opts.cooperative){
        return _teamRunAssignmentComparison(blue,white,compareSettings,[...fixedNames],opts.checkCurrent,context).then(applyComparison);
      }
      return applyComparison(_teamJointAllocation(blue,white,compareSettings,[...fixedNames],context));
    }
  }

  return finish();
}

// Same +5 display translation as the club balance review. Never feed these
// translated sums into matchmaking: unequal teams gain different offsets.
function _teamDisplaySummary(blue,white){
  const sum=players=>players.reduce((s,p)=>s+effLevel(p)+5,0);
  const blueSum=sum(blue),whiteSum=sum(white),unequal=blue.length!==white.length;
  const blueCompare=unequal?(blue.length?blueSum/blue.length:0):blueSum;
  const whiteCompare=unequal?(white.length?whiteSum/white.length:0):whiteSum;
  return {blueSum,whiteSum,blueCompare,whiteCompare,unequal,
    difference:blueCompare-whiteCompare,label:unequal?'1인 평균 차':'점수합 차'};
}

function renderTeamList(){
  if(!teamAssignment)return;
  const {blue,white}=teamAssignment;
  const summary=_teamDisplaySummary(blue,white);
  const bF=blue.filter(p=>p.gender==='F').length;
  const wF=white.filter(p=>p.gender==='F').length;
  const bM=blue.filter(p=>p.gender==='M').length;
  const wM=white.filter(p=>p.gender==='M').length;
  document.getElementById('blueInfo').textContent=`${blue.length}명 · 남${bM} 여${bF} · 점수합 ${summary.blueSum.toFixed(1)}`;
  document.getElementById('whiteInfo').textContent=`${white.length}명 · 남${wM} 여${wF} · 점수합 ${summary.whiteSum.toFixed(1)}`;
  const precision=summary.unequal?2:1;
  const diff=Number(summary.difference.toFixed(precision));
  const diffStr=diff>0?`+${diff.toFixed(precision)}`:diff<0?diff.toFixed(precision):'균형';
  const diffColor=diff===0?'color:var(--green)':'color:var(--acc)';
  document.getElementById('blueDiff').innerHTML=`${summary.label}: <b style="${diffColor}">${diffStr}</b> (청 ${summary.blueCompare.toFixed(precision)} : 홍 ${summary.whiteCompare.toFixed(precision)})`;
  document.getElementById('whiteDiff').textContent='';
  const bn=teamNames.blue, wn=teamNames.white;

  // 정렬 함수: 단장→부단장→일반(실력순)
  const sortWithCaptain=(list, side)=>{
    const ldr=captains[side].leader, sub=captains[side].sub;
    return [...list].sort((a,b)=>{
      const ra=a.name===ldr?0:a.name===sub?1:2;
      const rb=b.name===ldr?0:b.name===sub?1:2;
      if(ra!==rb) return ra-rb;
      return b.level-a.level||a.name.localeCompare(b.name,'ko');
    });
  };

  const renderRow=(p, side, toTeam)=>{
    const isLeader=captains[side].leader===p.name;
    const isSub=captains[side].sub===p.name;
    const nameColor=side==='blue'?'var(--btc)':'var(--wtc)';
    // 직책 아이콘 클릭 → 단장/부단장/해제 순환
    const roleIcon=isLeader?'👑':isSub?'🥈':'·';
    const bothFull=captains[side].leader&&captains[side].sub;
    const roleTitle=isLeader?'클릭: 단장 해제'
      :isSub?'클릭: 부단장 해제'
      :!captains[side].leader?'클릭: 단장 지정'
      :!captains[side].sub?'클릭: 부단장 지정'
      :'직책 해제 후 지정 가능';
    const roleCls=`tlb-role${isLeader?' on leader':isSub?' on sub':''}${bothFull&&!isLeader&&!isSub?' locked':''}`;
    const roleClick=`cycleRole('${side}','${esc(p.name)}')`;
    const genderLabel=p.gender==='F'?'여':'남';
    const gradeLabel=p.grade||LV_LABEL[p.level]||'?';
    return `<div class="tlb-player${isLeader?' tlb-captain':isSub?' tlb-sub':''}">
      <span class="${roleCls}" onclick="${roleClick}" title="${roleTitle}">${roleIcon}</span>
      <div class="tlb-info">
        <span class="tlb-name" style="color:${nameColor}">${esc(p.name)}</span>
        ${p.isGuest?'<span class="guest-badge" style="flex-shrink:0;">G</span>':''}
        <span class="tlb-meta">${gradeLabel} · ${genderLabel}</span>
      </div>
      <button class="move-btn" onclick="movePlayer('${esc(p.name)}','${toTeam}')" title="${toTeam==='white'?wn:bn}으로 이동">⇄</button>
    </div>`;
  };

  document.getElementById('blueList').innerHTML=
    sortWithCaptain(blue,'blue').map(p=>renderRow(p,'blue','white')).join('');
  document.getElementById('whiteList').innerHTML=
    sortWithCaptain(white,'white').map(p=>renderRow(p,'white','blue')).join('');
  // 자유 대진에서는 이전 청·홍 배정이 남아 있어도 명단을 숨긴다.
  document.getElementById('teamListWrap').classList.toggle('show', !!teamAssignment&&_teamUsesFixedTeams());
}

function cycleRole(team, name){
  if(captains[team].leader===name){
    // 단장 → 해제
    captains[team].leader='';
  } else if(captains[team].sub===name){
    // 부단장 → 해제
    captains[team].sub='';
  } else {
    // 직책 없음: 단장 자리가 비어있으면 단장, 아니면 부단장 자리로
    if(!captains[team].leader){
      captains[team].leader=name;
    } else if(!captains[team].sub){
      captains[team].sub=name;
    }
    // 두 자리 모두 차있으면 무시 (해제 후 재지정 필요)
    // 다른 팀에 있던 직책 제거
    const other=team==='blue'?'white':'blue';
    if(captains[other].leader===name) captains[other].leader='';
    if(captains[other].sub===name) captains[other].sub='';
  }
  renderTeamList();
}

function setCaptain(team, role, name){
  // 이미 지정된 경우 해제
  if(captains[team][role]===name){
    captains[team][role]='';
  } else {
    // 다른 팀에 같은 이름이 있으면 제거
    ['blue','white'].forEach(t=>['leader','sub'].forEach(r=>{
      if(captains[t][r]===name) captains[t][r]='';
    }));
    // 같은 팀 다른 역할에 있으면 역할 스왑
    const otherRole=role==='leader'?'sub':'leader';
    if(captains[team][otherRole]===name) captains[team][otherRole]='';
    captains[team][role]=name;
  }
  renderTeamList();
}

function movePlayer(name,toTeam){
  if(_teamBlockFullReassignment())return false;
  if(globalThis.TeamConstraints&&_teamPinBlocksChange(name))return false;
  if(!teamAssignment)return;
  const rebuild=!!currentMatches.length;
  if(rebuild&&!confirm('선수를 이동하고 대진표를 다시 생성할까요?'))return false;
  const fi=teamAssignment.blue.findIndex(p=>p.name===name);
  const wi=teamAssignment.white.findIndex(p=>p.name===name);
  const source=toTeam==='white'&&fi>=0?teamAssignment.blue:toTeam==='blue'&&wi>=0?teamAssignment.white:null;
  if(!source)return false;
  if(rebuild&&source.length<=2){alert('각 팀에 최소 2명이 필요합니다.');return false;}
  const partner=getPartnerOf(name);
  if(partner&&source.some(p=>p.name===partner)){alert('지정 파트너를 해제한 뒤 팀을 이동해 주세요.');return false;}
  _captureUndoSnapshot('팀 이동 전');
  let player;
  if(toTeam==='white'&&fi>=0){
    player=teamAssignment.blue.splice(fi,1)[0];player.team='홍팀';teamAssignment.white.push(player);
    // 청팀 단장/부단장이었으면 해제
    if(captains.blue.leader===name) captains.blue.leader='';
    if(captains.blue.sub===name) captains.blue.sub='';
  } else if(toTeam==='blue'&&wi>=0){
    player=teamAssignment.white.splice(wi,1)[0];player.team='청팀';teamAssignment.blue.push(player);
    // 홍팀 단장/부단장이었으면 해제
    if(captains.white.leader===name) captains.white.leader='';
    if(captains.white.sub===name) captains.white.sub='';
  }
  renderTeamList();
  if(rebuild)generate({skipExistingConfirm:true,skipUndoSnapshot:true});
  else scheduleSave();
}

let _teamModeOverride=null; // null=청·홍 팀전, false=자유 대진
let _teamWanted=true; // 기본값은 청·홍 팀전
// 단장/부단장 지정 { blue:{leader:'',sub:''}, white:{leader:'',sub:''} }
let captains={blue:{leader:'',sub:''},white:{leader:'',sub:''}};
const TEAM_TEMPORARY_OPERATOR_MAX=4;
// 자유대진 운영진은 현재 팀전에서만 전체 경기 승패를 입력할 수 있다.
let temporaryOperators=[];
let _teamTemporaryOperatorBusy=false;

function stepVal(id, delta){
  const el=document.getElementById(id);
  if(!el) return;
  const min=parseInt(el.min)||0;
  const max=parseInt(el.max)||99;
  const cur=parseInt(el.value)||0;
  el.value=Math.max(min, Math.min(max, cur+delta));
  updateSettingsMiniSummary();
}

function _teamUsesFixedTeams(){
  return _teamModeOverride!==false;
}

function _teamSyncMatchModeSession(){
  if(typeof rsvpPushSession==='function')rsvpPushSession();
}

function setTeamMatchMode(mode){
  const nextFree=mode==='free';
  if(nextFree&&globalThis.TeamConstraints?.collect(currentMatches).length){alert('고정한 경기를 해제한 뒤 대진 방식을 바꿔 주세요.');return false;}
  const currentFree=!_teamUsesFixedTeams();
  if(nextFree===currentFree){
    updateTeamModeBadge();
    _teamSyncMatchModeSession();
    return true;
  }
  const nextLabel=nextFree?'자유 대진':'청·홍 팀전';
  if(currentMatches.length){
    if(!_teamConfirmOverwriteGeneratedBracket(`${nextLabel}으로 전환하고 새 대진표를 생성`,`${nextLabel} 전환`))return false;
    _captureUndoSnapshot('대진 방식 변경 전');
  }
  _teamModeOverride=nextFree?false:null;
  _teamWanted=!nextFree;
  if(!nextFree)temporaryOperators=[];
  if(currentMatches.length){
    if(!nextFree)teamAssignment=null;
    updateTeamModeBadge();
    generate({skipExistingConfirm:true,skipUndoSnapshot:true});
    return true;
  }
  updateTeamModeBadge();
  _teamSyncMatchModeSession();
  return true;
}

function toggleTeamMode(){
  return setTeamMatchMode(_teamUsesFixedTeams()?'free':'team');
}

function updateSettingsMiniSummary(){
  const el=document.getElementById('settingsMiniSummary');
  if(!el)return;
  const courts=document.getElementById('courts')?.value||'4';
  const games=document.getElementById('gamesPerPlayer')?.value||'4';
  const teamMode=_teamUsesFixedTeams();
  const chips=[
    `코트 ${courts}`,
    `인당 ${games}`,
    `${_pointSystem}점`,
    teamMode?(teamAssignment?'청·홍 배정':'청·홍 준비'):'자유 대진'
  ];
  el.innerHTML=chips.map(t=>`<span class="settings-mini-chip">${esc(t)}</span>`).join('');
}

function updateTeamModeBadge(){
  const b=document.getElementById('teamModeBadge');
  const wrap=document.getElementById('teamListWrap');
  const reBtn=document.getElementById('teamReassignBtn');
  const assignBtn=document.getElementById('teamAssignBtn');
  const teamBtn=document.getElementById('teamModeTeamBtn');
  const freeBtn=document.getElementById('teamModeFreeBtn');
  const wantTeam=_teamUsesFixedTeams();
  const isOn=wantTeam&&!!teamAssignment;
  if(teamBtn){
    teamBtn.classList.toggle('active',wantTeam);
    teamBtn.setAttribute('aria-pressed',wantTeam?'true':'false');
  }
  if(freeBtn){
    freeBtn.classList.toggle('active',!wantTeam);
    freeBtn.setAttribute('aria-pressed',wantTeam?'false':'true');
  }
  if(b){
    b.textContent=!wantTeam
      ?'청·홍 구분 없이 매 경기 실력 균형과 출전 횟수를 맞춥니다.'
      :isOn
        ?'청·홍 명단을 확인한 뒤 대진표를 생성하세요.'
        :'청·홍팀을 먼저 자동 배정한 뒤 대진표를 생성합니다.';
  }
  if(wantTeam){
    if(isOn){
      if(assignBtn) assignBtn.classList.add('hidden');
      if(wrap) wrap.classList.add('show');
      if(reBtn) reBtn.classList.remove('hidden');
    }else{
      if(assignBtn) assignBtn.classList.remove('hidden');
      if(wrap) wrap.classList.remove('show');
      if(reBtn) reBtn.classList.add('hidden');
    }
  } else {
    if(assignBtn) assignBtn.classList.add('hidden');
    if(wrap) wrap.classList.remove('show');
    if(reBtn) reBtn.classList.add('hidden');
  }
  // 자유 대진에는 청·홍 명단이 없다 — 공유/인쇄 메뉴의 청팀·홍팀 항목도 감춘다(2026-09-03 감사)
  document.querySelectorAll('[data-team-only]').forEach(el=>el.classList.toggle('hidden',!wantTeam));
  renderTeamTemporaryOperatorPanel();
  if(typeof renderAutoFlowDashboard==='function')renderAutoFlowDashboard();
  updateSettingsMiniSummary();
}

/* ═══ BALANCE TEAMS ═══ */
function balanceTeams(all, seedBlue=[], seedWhite=[]){
  // seedBlue/seedWhite: 이미 팀이 고정된 선수들(단장·부단장·파트너쌍 등). 이들의 레벨·인원·여성수를 출발점으로 삼아
  // 나머지(all)를 배분하고, 전체(시드 포함)가 균형을 이루도록 최적화한다.
  const sum=t=>t.reduce((s,p)=>s+effLevel(p),0);
  const femCount=t=>t.filter(p=>p.gender==='F'||p.gender==='여').length;
  const isF=p=>p.gender==='F'||p.gender==='여';

  // 균형 비용: 인원차·여성수차·레벨차·초심 쏠림을 가중 합산 (작을수록 좋음)
  // 인원/여성 1명 차이는 강하게, 레벨 차이는 0.1점 단위까지 반영
  const W_CNT=100, W_FEM=100, W_LV=1, W_WEAK=2, W_SPREAD=30;
  // 인원이 1명 많은 팀은 한 사람당 출전이 그만큼 줄어 불리하다(운영자 2026-09-03).
  // 그래서 인원이 많은 쪽은 1인당 평균을 이만큼 더 세게 잡아 준다.
  // 약체 부담: 합이 같아도 약한 선수가 몰린 팀이 진다. 상대가 그 선수만 집중
  // 공략하고, 강한 파트너를 붙여 줘도 파트너 실력차가 커질수록 실점이 커지기
  // 때문이다 (운영자 2026-09-03; 2026-08-13 9ZJ2VH: 초심 2명이 모두 홍팀 →
  // 초심이 낀 경기 0승 3패).
  //
  // 예전에는 「풀 최하위 +0.5 이내」를 초심으로 세어 그 명수만 맞췄는데, 이 방식은
  // 두 군데서 샜다 (2026-09-03 실측, 300회 시뮬):
  //   ① 유난히 낮은 한 명이 기준선을 끌어내리면 정작 E조가 초심에서 빠진다 → 몰림 35%
  //   ② 세는 게 「명수」라 「약한 2명 vs 덜 약한 2명」도 차이 0으로 통과한다 → 몰림 23%
  // 그래서 기준선을 없애고, 평균보다 부족한 만큼을 제곱해 더한 값을 팀끼리 맞춘다.
  // 제곱이라 약한 선수가 한 팀에 몰리면 갈라 놓을 때보다 언제나 더 비싸다.
  const everyone=[...seedBlue,...seedWhite,...all];
  const avgAll=everyone.length?everyone.reduce((s,p)=>s+effLevel(p),0)/everyone.length:0;
  const weakLoad=t=>t.reduce((s,p)=>{const d=Math.max(0,avgAll-effLevel(p));return s+d*d;},0);
  // 총량만 맞추면 아직도 샌다: 아주 약한 2명이 한 팀에 몰려도 상대 팀에 어중간하게
  // 약한 여러 명을 몰아 주면 총량은 맞는다 (2026-09-03 실측: 그래도 19% 몰림).
  //
  // 그리고 운영자는 실효급수가 아니라 「조」로 본다 — 실제로 상대가 집중 공략하는
  // 대상도 조가 낮은 선수다. 나이 보정이 커서(60대+ −2.0) 60대+ D조가 30대 E조보다
  // 실효급수는 더 낮게 잡히는 일이 있고, 그래서 실효급수 하위만 갈라 놓으면 정작
  // E조 2명은 그대로 몰린다 (2026-09-03 실측 24%). 하위 조는 조 단위로 직접 가른다.
  const gradeOf=p=>String(p.grade||levelToGrade(p.level,p.gender)||'').toUpperCase().charAt(0);
  // 조를 「E」,「E+D」 누적으로 본다. 조가 비어 있으면 levelToGrade 로 되돌리는데
  // 이 역함수는 손실이 있어(E·여 → level 1 → 다시 D) 같은 E조가 E 와 D 로 갈릴 수
  // 있다. 누적으로 보면 그 틈에서도 둘은 같은 집합에 남아 갈라진다.
  const lowGradeSets=[['E'],['E','D']].map(gs=>{
    const set=new Set(everyone.filter(x=>gs.includes(gradeOf(x))));
    return {set,slack:set.size%2};   // 홀수면 1명 차이는 봐 준다
  }).filter(x=>x.set.size>=2);
  const spreadD=(fullB,fullW)=>lowGradeSets.reduce((s,{set,slack})=>{
    let b=0,w=0;
    for(const x of fullB)if(set.has(x))b++;
    for(const x of fullW)if(set.has(x))w++;
    return s+Math.max(0,Math.abs(b-w)-slack);
  },0);
  const cost=(B,Wt)=>{
    const fullB=[...seedBlue,...B], fullW=[...seedWhite,...Wt];
    const cntD=Math.abs(fullB.length-fullW.length);
    const femD=Math.abs(femCount(fullB)-femCount(fullW));
    // 경기는 언제나 2:2 — 인원이 다르면 「합」이 아니라 「1인당 평균」이 공정성의
    // 단위다. 합을 맞추면 인원 많은 팀이 경기마다 약해진다 (9ZJ2VH: 16:17명에
    // 합 58.5:56 → 슬롯당 3.61:3.35 → 14:7 패배). 인원이 같으면 합 차와 같다.
    const nB=fullB.length, nW=fullW.length;
    const lvD=(nB&&nW)?_teamRosterAverageBalance(fullB,fullW).residual*(nB+nW)/2
                      :Math.abs(sum(fullB)-sum(fullW));
    // 약체 부담도 1인당으로 — 인원이 다르면 합끼리 비교가 인원 많은 쪽으로 기운다
    const weakD=(nB&&nW)?Math.abs(weakLoad(fullB)/nB-weakLoad(fullW)/nW)*(nB+nW)/2
                        :Math.abs(weakLoad(fullB)-weakLoad(fullW));
    // Opposite male/female advantages must not cancel in the whole-team total.
    const genderD=[true,false].reduce((total,female)=>{
      const b=fullB.filter(p=>isF(p)===female),w=fullW.filter(p=>isF(p)===female);
      if(!b.length||!w.length)return total;
      return total+Math.abs(sum(b)/b.length-sum(w)/w.length)*Math.min(b.length,w.length);
    },0);
    return cntD*W_CNT + femD*W_FEM + lvD*W_LV + weakD*W_WEAK + spreadD(fullB,fullW)*W_SPREAD + genderD*0.5;
  };

  // 한 번의 그리디 배분 (시드 상태를 반영해 부족한 쪽에 채움)
  const buildOnce=(pool)=>{
    const females=pool.filter(isF).sort((a,b)=>effLevel(b)-effLevel(a));
    const males=pool.filter(p=>!isF(p)).sort((a,b)=>effLevel(b)-effLevel(a));
    let B=[],Wt=[];
    const put=(p)=>{
      // 이 선수를 청/홍 중 어디에 넣어야 비용이 작은가
      const cB=cost([...B,p],Wt), cW=cost(B,[...Wt,p]);
      if(cB<cW) B.push(p);
      else if(cW<cB) Wt.push(p);
      else (Math.random()<0.5?B:Wt).push(p); // 동점이면 랜덤
    };
    // 여성 먼저(여성수 균형이 더 깨지기 쉬움), 그다음 남성. 둘 다 레벨 높은 순.
    females.forEach(put);
    males.forEach(put);
    return {B,Wt};
  };

  // 국소 최적화: 동성 1:1 스왑 + 1명 이동(인원 불균형 해소)으로 비용 최소화
  const optimize=(B,Wt)=>{
    let improved=true, guard=0;
    while(improved && guard++<200){
      improved=false;
      // (1) 동성 스왑
      for(let bi=0;bi<B.length;bi++){
        for(let wi=0;wi<Wt.length;wi++){
          if(isF(B[bi])!==isF(Wt[wi]))continue;
          const nB=B.slice(), nW=Wt.slice();
          [nB[bi],nW[wi]]=[nW[wi],nB[bi]];
          if(cost(nB,nW)<cost(B,Wt)-1e-9){ B=nB; Wt=nW; improved=true; }
        }
      }
      // (2) 한 명 이동: 인원 많은 쪽에서 적은 쪽으로 옮기면 더 균형 잡힐 때
      const fullB=seedBlue.length+B.length, fullW=seedWhite.length+Wt.length;
      if(fullB>fullW){
        for(let bi=0;bi<B.length;bi++){
          const nB=B.slice(); const moved=nB.splice(bi,1)[0];
          const nW=[...Wt,moved];
          if(cost(nB,nW)<cost(B,Wt)-1e-9){ B=nB; Wt=nW; improved=true; break; }
        }
      } else if(fullW>fullB){
        for(let wi=0;wi<Wt.length;wi++){
          const nW=Wt.slice(); const moved=nW.splice(wi,1)[0];
          const nB=[...B,moved];
          if(cost(nB,nW)<cost(B,Wt)-1e-9){ B=nB; Wt=nW; improved=true; break; }
        }
      }
    }
    return {B,Wt};
  };

  // 여러 번 시뮬레이션해서 가장 균형 잡힌 결과 채택
  let best=null, bestCost=Infinity;
  const TRIES=24;
  for(let t=0;t<TRIES;t++){
    const pool=fisherYates([...all]);
    let {B,Wt}=buildOnce(pool);
    ({B,Wt}=optimize(B,Wt));
    const c=cost(B,Wt);
    if(c<bestCost){ bestCost=c; best={blue:B,white:Wt}; }
    if(bestCost===0) break; // 완벽 균형이면 조기 종료
  }
  // Refine the complete roster: opposite male/female advantages cannot cancel.
  // Seeds (captains and fixed partners) are never moved. Keep headcount, sex
  // balance, beginner distribution and the existing overall-average tolerance.
  if(best){
    const full=(b,w)=>[[...seedBlue,...b],[...seedWhite,...w]];
    const metrics=(b,w)=>{
      const [B,W]=full(b,w),target=(B.length-W.length)*0.1;
      const average=t=>t.length?sum(t)/t.length:0;
      const overall=Math.abs(average(B)-average(W)-target);
      const gender=Math.max(...[true,false].map(f=>{
        const bs=B.filter(p=>isF(p)===f),ws=W.filter(p=>isF(p)===f);
        return bs.length&&ws.length?Math.abs(average(bs)-average(ws)-target):0;
      }));
      return {overall,raw:Math.abs(average(B)-average(W)),gender,spread:spreadD(B,W)};
    };
    let B=best.blue,W=best.white,base=metrics(B,W);
    const maxOverall=Math.max(0.15,base.overall),maxSpread=base.spread,maxRaw=Math.max(0.15,base.raw);
    const better=(next,previous)=>next.gender<previous.gender-1e-8
      ||(Math.abs(next.gender-previous.gender)<1e-8&&next.overall<previous.overall-1e-8);
    for(let pass=0;pass<4&&base.gender>0.1;pass++){
      let chosen=null,chosenMetrics=base,examined=0;
      const consider=(pairs)=>{
        if(++examined>12000)return;
        const b=B.slice(),w=W.slice();
        for(const [bi,wi] of pairs)[b[bi],w[wi]]=[w[wi],b[bi]];
        const m=metrics(b,w);
        if(m.overall>maxOverall+1e-8||m.raw>maxRaw+1e-8||m.spread>maxSpread)return;
        if(better(m,chosenMetrics)){chosen={blue:b,white:w};chosenMetrics=m;}
      };
      const femalePairs=[],malePairs=[];
      for(let bi=0;bi<B.length;bi++)for(let wi=0;wi<W.length;wi++){
        if(isF(B[bi])!==isF(W[wi]))continue;
        const pair=[bi,wi];(isF(B[bi])?femalePairs:malePairs).push(pair);consider([pair]);
      }
      // A female swap may require a male swap to preserve the overall balance.
      for(const f of femalePairs){
        for(const m of malePairs){if(examined>=12000)break;consider([f,m]);}
        if(examined>=12000)break;
      }
      if(!chosen)break;
      B=chosen.blue;W=chosen.white;base=chosenMetrics;
    }
    best={blue:B,white:W};
  }
  return best || {blue:[],white:[]};
}

/* ═══ GENERATE ═══ */
function generate(opts={}){
  if(_teamBlockFullReassignment())return false;
  if(generate.busy||globalThis.MintonVault?.creating?.())return false;
  if(_teamAssignmentBusy&&!opts.cooperative)return false;
  if(globalThis.KokAutoSkill&&!opts.cooperative&&!opts.ratingsReady&&!opts.preserveCandidate&&_directPlayers.length>=4&&!isTeamSampleMode())
    return _teamGenerateWhenReady(opts);
  hideErr();hideWarn();
  if(!_directPlayers.length){showErr('참가자를 먼저 추가해주세요.');return false;}
  const useFixedTeams=_teamUsesFixedTeams();
  // 이미 대진표가 있으면 덮어쓰기 경고 (특히 점수 입력된 경우)
  if(currentMatches.length&&!opts.skipExistingConfirm){
    if(!_teamConfirmOverwriteGeneratedBracket('새 대진표를 생성','새 대진표 생성')) return false;
  }
  if(!opts.cooperative)_teamReshuffleStatus('');
  const inputs=opts.skillInputs||(globalThis.KokAutoSkill?_teamSkillInputs(opts.preserveCandidate?.participants):
    _directPlayers.map(p=>typeof window!=='undefined'&&window.teamEventSkillPlayer?window.teamEventSkillPlayer(p):p));
  if(useFixedTeams&&globalThis.KokAutoSkill&&!opts.cooperative)_teamRefreshAutoRatings(inputs);
  if(useFixedTeams&&!teamAssignment){
    doTeamAssign({forGenerate:true});
    if(!teamAssignment)return false;
  }
  if(useFixedTeams&&teamAssignment&&_teamAssignmentHasSplitPartners()){
    doTeamAssign({forGenerate:true});
    if(_teamAssignmentHasSplitPartners())return false;
  }
  let participants=inputs.map(p=>({
    name:p.name,...(Number.isFinite(p.skillRating)?{skillRating:p.skillRating}:{}), level:p.level,gender:p.gender==='남'?'M':'F',
    team:p.team||'',isGuest:!!p.isGuest,isClubOfficial:!!p.isClubOfficial,_valid:true,
    memberId:p.memberId||'',...(p.clubId?{clubId:p.clubId}:{}),club:p.club||'',
    grade:p.grade,  // 입력한 실제 급수 (남: B→level5, 여: B→level4 이므로 grade로 표시해야 정확)
    _grade:p.grade, // 하위 호환 유지
    ageGroup:p.ageGroup||'40대',
    _levelRaw:String(p.level),_genderRaw:p.gender,
    partnerName: getPartnerOf(p.name)||null
  }));
  if(!participants.length){showErr('유효한 참가자가 없습니다.');return false;}

  if(useFixedTeams&&teamAssignment){
    const bn=new Set(teamAssignment.blue.map(p=>p.name));
    const wn=new Set(teamAssignment.white.map(p=>p.name));
    participants.forEach(p=>{
      if(bn.has(p.name))p.team='청팀';
      else if(wn.has(p.name))p.team='홍팀';
      else p.team='';
    });
  } else {
    participants.forEach(p=>p.team='');
  }
  participants.forEach(p=>{
    p.gamesPlayed=0;p.lastRoundPlayed=0;
    p.womenDoublesPlayed=0;p.menDoublesPlayed=0;p.mixedDoublesPlayed=0;p.adjustmentPlayed=0;
    p.partnerCount={};p.opponentCount={};
  });

  const courts=parseInt(document.getElementById('courts').value)||4;
  const gpp=parseInt(document.getElementById('gamesPerPlayer').value)||4;

  if(participants.length<4){showErr('최소 4명 필요합니다.');return false;}
  if(courts<1){showErr('코트 수는 1 이상이어야 합니다.');return false;}
  if(gpp<1){showErr('인당 게임 수는 1 이상이어야 합니다.');return false;}
  const total=participants.length*gpp;
  // 4의 배수 강제 없음 — 나머지는 fillMissingGames에서 최선 처리
  const _nonDiv4=(total%4!==0);

  const settings={
    courts,gamesPerPlayer:gpp,
    skillScoresFrozen:true,
    pinVersion:1,
    ...(globalThis.KokAutoSkill?.status==='offline'?{skillLookupOffline:true}:{}),
    ...(globalThis.KokAutoSkill?.status==='local'&&!isTeamSampleMode()&&inputs.some(p=>p.club&&!p.isGuest&&!Number.isFinite(p.skillRating))?{skillLookupLocal:true}:{}),
    mixedDoublesPerPerson:0,
    teamMode: useFixedTeams&&!!teamAssignment,
    rsvpId:_teamParticipantSourceRsvpId||null,
    rsvpTitle:_teamParticipantSourceRsvpId?_rsvpTitle():'',
    rsvpClubId:_teamParticipantSourceRsvpId?_rsvpSelectedSource():''
  };
  if(settings.teamMode){
    const b=participants.filter(x=>x.team==='청팀'),w=participants.filter(x=>x.team==='홍팀');
    if(b.length<2){showErr('청팀 최소 2명이 필요합니다.');return false;}
    if(w.length<2){showErr('홍팀 최소 2명이 필요합니다.');return false;}
  }

  if(!opts.skipUndoSnapshot)_captureUndoSnapshot('대진표 생성 전');
  generate.busy=true;
  document.getElementById('loadingOverlay').classList.add('on');
  return new Promise(resolve=>setTimeout(async()=>{
    let generated=false;
    try{
      // Fixed teams need two slots from each side per match, including unequal rosters.
      const constraints=globalThis.TeamConstraints;
      const prior=opts.preserveCandidate||opts.allocationOrigin;
      const pins=settings.teamMode&&constraints?constraints.collect(prior?.matches||(typeof currentMatches==='undefined'?[]:currentMatches)):[];
      const totalMatches=_participationSlotStats(participants,settings,{}).minimumMatches;
      const numF=participants.filter(p=>p.gender==='F').length;
      const numM=participants.filter(p=>p.gender==='M').length;
      // 종목은 자동 편성한다. 구버전의 혼복 횟수 설정은 사용하지 않는다.
      Object.assign(settings,_teamAutoFormatSettings(settings,participants));
      // ── 여러 번 생성해 가장 품질 좋은 대진 자동 선택 (best-of-N) ──
      // generateMatches가 participants를 직접 변경하므로 매 시도마다 깨끗한 복사본 사용
      const _basePlayers=participants.map(p=>({...p, partnerCount:{}, opponentCount:{}}));
      const _TRIES=_autoSearchTries(participants.length,false);
      let matches=null, bestKey=null, bestPlayers=null;
      const finalists=[];let simpleBaseline=null,examinedCandidates=0;
      let _extraStarted=0,_lastImprovement=0;
      for(let _t=0;!opts.preferredCandidate&&_teamContinueInitialSearch(_t,_TRIES,_extraStarted?Date.now()-_extraStarted:0,_t-_lastImprovement);_t++){
        if(opts.cooperative&&_t%5===0){
          const pauseStarted=Date.now();
          await _teamAssignmentPaint(`새 대진을 검토하고 있습니다… (${_t}개 검토)`);
          if(opts.checkCurrent)opts.checkCurrent();
          if(_extraStarted)_extraStarted+=Date.now()-pauseStarted;
        }
        if(_t===_TRIES)_extraStarted=Date.now();
        const _try=_basePlayers.map(p=>({...p, gamesPlayed:0, lastRoundPlayed:0,
          _goal:gpp,
          womenDoublesPlayed:0, menDoublesPlayed:0, mixedDoublesPlayed:0, adjustmentPlayed:0,
          partnerCount:{}, opponentCount:{}}));
        const _m=generateMatches(_try,settings,totalMatches);
        fillMissingGames(_try,settings,_m,totalMatches);
        // Extra candidates also repair under/over participation, as reassignment does.
        // The original candidates remain available if repair worsens the quality key.
        if(_t>=_TRIES)_repairParticipation(_m,_try,settings);
        compactSchedule(_m,settings);
        let _sc=_bracketQualityScore(_m,_try,settings);
        // 혼복 0은 금지가 아니라 동성복식 우선이다.
        // 기본 품질이 비슷한 후보끼리는 혼복이 적은 대진을 선택한다.
        if(!settings.teamMode) _sc+=_m.filter(mx=>mx.type==='혼복').length*6;
        // 팀전: 파트너 중복 추가 패널티
        if(settings.teamMode){
          const _pc={};
          _m.forEach(mx=>[[mx.team1A,mx.team1B],[mx.team2C,mx.team2D]].forEach(pr=>{
            const k=[pr[0].name,pr[1].name].sort().join('|');_pc[k]=(_pc[k]||0)+1;
          }));
          _sc+=Object.values(_pc).filter(c=>c>=2).reduce((s,c)=>s+(c-1)*25,0);
        }
        const _key=_candidateQualityKey(_m,_try,settings,_sc);
        examinedCandidates++;if(!simpleBaseline)simpleBaseline={matches:_m,participants:_try};
        const trial={matches:_m,participants:_try};
        _teamKeepFinalist(finalists,trial,settings,true);
        if(_t<_TRIES)_teamConsiderParticipationRepair(finalists,trial,settings);
        if(_isBetterQualityKey(_key,bestKey)){bestKey=_key;matches=_m;bestPlayers=_try;_lastImprovement=_t;}
      }
      // 최고 후보 채택
      if(opts.cooperative)await _teamAssignmentPaint('선택한 대진을 최종 확인하고 있습니다…');
      const comparisonCandidates=[];
      let womenChoice=opts.preferredCandidate
        ?_teamValidatePreferredCandidate(opts.preferredCandidate,_basePlayers,settings)
        :_teamSelectFinalBracket(finalists,_basePlayers,settings,totalMatches,{review:comparisonCandidates});
      const pairedPreview=settings.teamMode&&_teamAssignmentPreviews.get(teamAssignment);
      let comparedNotice='';
      if(pairedPreview&&pairedPreview.captains===JSON.stringify(captains)){
        // Membership, ratings, captain/partner edits or court changes invalidate
        // a comparison; normal generation still works after editing or restore.
        let validated;
        try{validated=_teamValidatePreferredCandidate(pairedPreview.candidate,_basePlayers,settings);}
        catch(error){_teamAssignmentPreviews.delete(teamAssignment);}
        if(validated){
          comparedNotice=pairedPreview.notice;
          if(!currentMatches.length&&!opts.preferredCandidate&&!opts.preserveCandidate){
            womenChoice=_teamChooseReshuffleCandidate(validated,[womenChoice],settings);
            comparisonCandidates.push(validated);
          }
        }
      }
      if(opts.preferredCandidate){
        womenChoice=_teamPolishComparedBracket(womenChoice,settings,opts.allocationOrigin);
      }
      if(opts.preferredCandidate&&opts.recoveryOrigin
        &&KokTeamCompetition.reviewContext(opts.recoveryOrigin.participants,settings)===KokTeamCompetition.reviewContext(womenChoice.participants,settings)
        &&(!opts.recoveryOrigin.settings||['courts','gamesPerPlayer','teamMode'].every(k=>opts.recoveryOrigin.settings[k]===settings[k])))
        womenChoice={...womenChoice,womenRecoveryOrigin:_teamCopyFinalCandidate(opts.recoveryOrigin)};
      // Only legal schedules may compete. Apply reservations after every
      // unconstrained repair, including the joint team allocation preview.
      if(settings.teamMode&&constraints&&globalThis.TeamRotation){
        if(opts.checkCurrent)opts.checkCurrent();
        const extra=_teamConstrainedCandidates(_basePlayers,settings,pins,
          [womenChoice,...finalists,...comparisonCandidates,...(simpleBaseline?[simpleBaseline]:[])]);
        examinedCandidates+=extra.examined;
        if(pins.length){
          finalists.length=0;comparisonCandidates.length=0;simpleBaseline=null;
          if(!extra.choices.length&&!opts.preserveCandidate)throw Error('고정한 경기와 코트를 지킬 수 없어 기존 대진을 유지합니다.');
          womenChoice=extra.choices[0]||opts.preserveCandidate;
          comparisonCandidates.push(...extra.choices.slice(1));
          const origin=opts.allocationOrigin;
          if(origin?.matches?.length&&!opts.preserveCandidate&&origin.settings?.teamMode&&
            ['gamesPerPlayer','courts'].every(k=>origin.settings[k]===settings[k])&&
            KokTeamCompetition.reviewContext(origin.participants.map(p=>({...p,team:''})),settings)===
            KokTeamCompetition.reviewContext(_basePlayers.map(p=>({...p,team:''})),settings)){
            const before=_teamCompetitionEvaluation(origin,settings);
            const safe=extra.choices.find(c=>_teamAllocationCandidateSafe(origin,c,settings,before,_teamCompetitionEvaluation(c,settings)));
            if(!safe)throw Error('고정 경기와 휴식·품질을 함께 지키는 새 팀안을 찾지 못했습니다.');
            womenChoice=safe;
          }
        }else if(extra.choices.length){
          const wave=extra.choices[0],a=_teamCompetitionEvaluation(womenChoice,settings),b=_teamCompetitionEvaluation(wave,settings);
          comparisonCandidates.push(wave,womenChoice);
          if(b.score.eligible&&(!a.score.eligible||(b.score.total>=a.score.total&&
            _isBetterQualityKey(KokTeamCompetition.rankKey(b.score),KokTeamCompetition.rankKey(a.score))&&
            (_teamFinalCandidateSafe(womenChoice,wave,settings,a,b)||
              (!prior&&!opts.preferredCandidate&&_teamFirstRotationSafe(womenChoice,wave,settings,a,b))))))womenChoice=wave;
        }
      }
      if(opts.preserveCandidate){
        const before=_teamValidatePreferredCandidate(opts.preserveCandidate,_basePlayers,settings,{allowIncomplete:true});
        const initial=_teamCompetitionEvaluation(before,settings);
        const selected=_teamChooseReshuffleCandidate(before,[womenChoice,...comparisonCandidates,...finalists],settings);
        const next=_teamCompetitionEvaluation(selected,settings);
        const changed=KokTeamCompetition.scheduleKey(selected.matches)!==KokTeamCompetition.scheduleKey(before.matches);
        if(opts.onResult)opts.onResult({changed,beforeScore:initial.score.total,score:next.score.total});
        if(!changed){if(opts.checkCurrent)opts.checkCurrent();generated=true;return;}
        womenChoice=selected;
      }
      if(pins.length&&!constraints.mark(womenChoice.matches,pins))throw Error('고정 경기가 달라져 기존 대진을 유지합니다.');
      matches=womenChoice.matches;bestPlayers=womenChoice.participants;
      if(womenChoice.womenRecoveryOrigin)settings.womenRecoveryOrigin=_teamCopyFinalCandidate(womenChoice.womenRecoveryOrigin);
      settings.teamComparisonNotice=[_teamReassignmentNotice,comparedNotice].filter(Boolean).join(' ');
      settings.conditionalReview=_teamBuildConditionalReview(womenChoice,[...comparisonCandidates,...finalists,...(simpleBaseline?[simpleBaseline]:[])],settings,examinedCandidates);
      settings.womenDoublesPriority=settings.teamMode;
      delete settings._womenPlan;delete settings._womenPriority;
      participants=bestPlayers;
      matches.sort((a,b)=>a.round-b.round||a.court-b.court);
      matches.forEach((m,i)=>m.matchNumber=i+1);
      if(opts.checkCurrent)opts.checkCurrent();
      const preserveLive=!!(_liveOn||_liveId||_teamParticipantSourceRsvpId);
      currentMatches=matches;currentParticipants=participants;currentSettings=settings;
      if(!preserveLive&&settings.teamMode)globalThis.MintonVault?.prepare?.();
      if(settings.teamMode&&globalThis.KokAutoSkill)_teamCommitRatings(participants);
      _teamResetLocalLiveState(_liveId||_teamStoredLiveId());
      _lockedBeforeRound=null; // 새 대진 생성 시 잠금 해제
      // 이전 점수·승패 완전 초기화
      Object.keys(winOverride).forEach(k=>delete winOverride[k]);
      _resetScoreboard();
      if(settings.teamMode)globalThis.KokTeamPredictionRecap?.recordDraw(matches,participants);
      renderResults(matches,participants,settings);
      openQualityPanelAfterRender();
      updateSettingsMiniSummary();
      show('resultArea');
      // 생성 후 결과 영역으로 부드럽게 이동 (특히 모바일)
      setTimeout(()=>{
        const ra=document.getElementById('qualDash')||document.getElementById('resultArea');
        if(ra) ra.scrollIntoView({behavior:'smooth',block:'start'});
      },150);
      // ── 경고 합산 ──
      const _cw=checkEmptyCourts(matches,settings,participants);
      let _warnParts=[];
      if(_nonDiv4){
        const rem=total%4;
        const extra=(4-rem)%4;
        _warnParts.push(`ℹ 참가자(${participants.length}) × 게임(${gpp}) = ${total}명분 → 4명 단위 경기라 ${extra}명은 목표보다 1게임 더 뛸 수 있습니다.\n   이 초과는 품질점검에서 불가피한 초과로 구분합니다.`);
      }
      if(participants.length<=20){
        _warnParts.push('ℹ 20명 이하 소규모 대진은 선택지가 좁아 같은 파트너·상대 반복이 조금 늘 수 있습니다. 품질점검의 "실전 특이사항"을 먼저 확인하세요.');
      }
      if(!settings.teamMode&&(((numF*gpp)%4)!==0||((numM*gpp)%4)!==0)){
        _warnParts.push('ℹ 성별별 출전 슬롯이 4명 단위로 맞지 않으면 일부 혼복, 반복, 1게임 초과가 생길 수 있습니다.');
      }
      const _adjCnt=matches.filter(m=>m.type==='보정').length;
      if(_adjCnt){
        _warnParts.push(`ℹ 팀 성비 때문에 보정경기 ${_adjCnt}개를 배정했습니다.\n   혼성·동성 페어를 함께 비교해 전원 출전과 팽팽한 실력 균형을 우선한 조합입니다.`);
      }
      if(_cw.length){
        const _mc=Math.floor(participants.length/4);
        let _msg='⚠ 일부 라운드에 빈 코트가 있습니다 (최대 압축 후 기준)\n';
        _cw.forEach(w=>{
          _msg+='• 라운드 '+w.round+': 코트 '+w.emptyCourts.join(', ')+' 비어 있음\n';
        });
        _msg+='💡 코트 수를 '+_mc+'개 이하로 줄이거나 참가자를 추가해보세요';
        _warnParts.push(_msg);
      }
      if(_warnParts.length){showWarn(_warnParts.join('\n\n'));}
      else{hideWarn();}
      scheduleSave();
      generated=true;
      if(!preserveLive&&settings.teamMode)globalThis.MintonVault?.created?.();
      // A later publication error must not roll back an already committed local
      // bracket after one of the existing publication calls has begun.
      try{rsvpPushSession();rsvpPushEventState();}
      catch(error){showWarn('대진표는 생성됐지만 공유 내용 갱신에 실패했습니다. 공유 상태를 확인해 주세요.');console.error(error);}
      // 모바일/데스크탑 모두 결과 영역으로 스크롤
      setTimeout(()=>{
        const el=document.getElementById('qualDash')||document.getElementById('resultArea');
        if(el){
          const top=el.getBoundingClientRect().top+window.scrollY-8;
          window.scrollTo({top,behavior:'smooth'});
        }
      },100);
    }catch(e){showErr('생성 오류: '+e.message);console.error(e);}
    finally{generate.busy=false;document.getElementById('loadingOverlay').classList.remove('on');resolve(generated);}
  },50));
}

/* ═══ ALGORITHM ═══ */
function generateMatches(participants,settings,totalMatches){
  const matches=[];let womenCount=0,menCount=0,mixedCount=0;
  shuffleArray(participants);
  const womenPlan=settings._womenPriority&&settings.teamMode&&globalThis.KokWomenDoubles
    ?(settings._womenReservationPlan||globalThis.KokWomenDoubles.plan(participants,settings,_teamPairBalance,effLevel)):{matches:[]};
  settings._womenPlan=womenPlan;
  const reserved=womenPlan.matches.map((names,i)=>({names,round:1+Math.floor(i*(Math.max(womenPlan.matches.length,Math.ceil(totalMatches/settings.courts))-1)/Math.max(1,womenPlan.matches.length-1))}));
  participants.forEach(p=>p._womenReserved=reserved.filter(m=>m.names.includes(p.name)).length);
  let currentRound=1,consecutiveEmpty=0;

  // 목표 간격 자동 계산: 전체 예상 라운드 ÷ 인당 게임수
  // 예: 21명, 코트3, 인당4게임 → 예상라운드 = 4*21/4/3 = 7라운드, 목표간격 = 7/4 ≈ 1.75 → 1
  const estRounds = Math.max(1, Math.ceil(totalMatches / settings.courts));
  const targetGap = Math.max(1, Math.floor(estRounds / settings.gamesPerPlayer));
  // 파트너 차단 라운드 수 = 목표간격 - 1 (간격만큼 띄우되 너무 빡빡하지 않게)
  const partnerBlockRounds = Math.max(1, targetGap);
  _partnerGapThreshold = partnerBlockRounds;

  while(matches.length<totalMatches){
    _currentRound=currentRound;
    const used=new Set();let added=0;
    // 직전 1라운드 참가자 (일반 선수 휴식)
    const justPlayed=new Set(
      matches.filter(m=>m.round===currentRound-1)
        .flatMap(m=>[m.team1A.name,m.team1B.name,m.team2C.name,m.team2D.name])
    );
    // 파트너 쌍 차단: 목표 간격만큼의 최근 라운드 (자동 계산)
    const partnerRecentRounds=new Set(
      matches.filter(m=>m.round>=currentRound-partnerBlockRounds&&m.round<currentRound)
        .flatMap(m=>[m.team1A.name,m.team1B.name,m.team2C.name,m.team2D.name])
    );
    for(let pass=1;pass<=2;pass++){
      for(let court=1;court<=settings.courts;court++){
        if(matches.length>=totalMatches)break;
        if(matches.some(m=>m.round===currentRound&&m.court===court))continue;
        const passExtra=pass===1?0:1;
        const scheduled=reserved.find(m=>!m.done&&m.round===currentRound&&court===1);
        if(scheduled){
          const four=scheduled.names.map(n=>participants.find(p=>p.name===n));
          const special=formTeams(four,settings.teamMode,'women',2);
          if(!special)throw Error('Unsafe women reservation');
          special.matchNumber=matches.length+1;special.round=currentRound;special.court=court;
          four.forEach(p=>{p._womenReserved--;used.add(p.name);});updatePlayerRecords(special);matches.push(special);scheduled.done=true;added++;continue;
        }

        // avail: 게임 가능 선수 (선수별 목표 _goal 우선, 신규선수는 초과 금지)
        let avail=participants.filter(p=>{
          const base=(p._goal!=null?p._goal:settings.gamesPerPlayer);
          // 혼복 0(동성복식 우선)에서는 2차 패스도 목표 초과를 막는다.
          // 특정 성별 선수를 먼저 초과 배정하면 반대 성별 미달 보완 경기가 늘어난다.
          // 재배정 선수(_goal 보유)는 완료 경기까지 합친 개인 목표를 넘기지 않는다.
          // 먼저 초과 배정하면 다른 선수의 미달을 채우는 보완게임이 연쇄적으로 생긴다.
          const goal=(p.isNewJoiner||p._goal!=null||settings.mixedDoublesPerPerson===0)?base:base+passExtra;
          return p.gamesPlayed<goal-(p._womenReserved||0) && !used.has(p.name);
        });
        // 신규 투입 선수 1라운드 제외 (_skipNewFirstRound가 true일 때만 — 라운드 직접선택 시엔 끔)
        if(_skipNewFirstRound && currentRound===1 && participants.some(p=>p.isNewJoiner)){
          const availNoNew=avail.filter(p=>!p.isNewJoiner);
          if(availNoNew.length>=4) avail=availNoNew;
        }

        // 차단 집합: 일반 선수는 justPlayed(1라운드), 파트너 쌍은 2라운드 차단
        const blockedThisRound=new Set([...justPlayed]);
        // 파트너 쌍: 최근 2라운드 내 뛰었으면 쌍 전체 차단 (pass 무관)
        const partnerBlocked=new Set();
        for(const name of partnerRecentRounds){
          const p=participants.find(x=>x.name===name);
          if(p?.partnerName){
            partnerBlocked.add(name);
            partnerBlocked.add(p.partnerName);
            blockedThisRound.add(name);
            blockedThisRound.add(p.partnerName);
          }
        }

        if(pass===1){
          const availNoRest=avail.filter(p=>!blockedThisRound.has(p.name));
          if(availNoRest.length>=4) avail=availNoRest;
        } else {
          // pass2: 일반 선수 휴식은 풀되, 파트너 쌍 2라운드 차단은 유지
          const availNoPartnerBlock=avail.filter(p=>!partnerBlocked.has(p.name));
          if(availNoPartnerBlock.length>=4) avail=availNoPartnerBlock;
        }

        // 파트너가 avail에 없으면 강제 추가
        // partnerBlocked에 있으면 절대 추가 안 함 (pass 무관)
        const extraPartners=[];
        for(const p of [...avail]){
          if(!p.partnerName) continue;
          const partner=participants.find(x=>x.name===p.partnerName);
          if(!partner||used.has(partner.name)) continue;
          if(avail.includes(partner)) continue;
          if(partnerBlocked.has(partner.name)||partnerBlocked.has(p.name)){
            avail=avail.filter(x=>x.name!==p.name);
            continue;
          }
          extraPartners.push(partner);
        }
        avail=[...avail,...extraPartners];
        if(avail.length<4)continue;

        // 게임 수 적은 선수 우선 배정: gamesPlayed 오름차순 정렬 (동률은 랜덤 유지)
        // 중간 투입 신규선수 및 출전 적은 선수가 먼저 배정되도록 보장
        avail.sort((a,b)=>a.gamesPlayed-b.gamesPlayed);

        // 신규선수 우선 코트: avail에 신규선수(미출전 or 게임수 적음)가 있으면
        // 이 코트를 'any' 먼저 시도 → 신규선수 포함 조합 우선 생성
        // 혼복 비율은 나머지 코트에서 보전
        const hasNewInAvail=avail.some(p=>p.isNewJoiner&&p.gamesPlayed<(p._goal!=null?p._goal:settings.gamesPerPlayer));

        const remX=settings.targetMixedDoubles-mixedCount;
        const remW=settings.targetWomenDoubles-womenCount;
        const remM=settings.targetMenDoubles-menCount;

        // 파트너 혼복 쌍 존재 여부 확인
        const hasPartnerMixed=avail.some(p=>{
          if(!p.partnerName) return false;
          const partner=avail.find(x=>x.name===p.partnerName);
          if(!partner) return false;
          return (p.gender==='M'&&partner.gender==='F')||(p.gender==='F'&&partner.gender==='M');
        });

        const to=[];
        // 신규선수가 avail에 있으면 'any'를 먼저 배치 → 신규선수 포함 조합 우선 생성
        if(hasNewInAvail){ to.push('any'); }
        const needsGenderAdjustment=_shouldTryGenderAdjustment(participants,settings);
        if(needsGenderAdjustment) to.push('adjust');
        if(hasPartnerMixed) to.push('mixed');
        if(remX>0&&!hasPartnerMixed){
          to.push('mixed');
          if(remW>0)to.push('women');
          if(remM>0)to.push('men');
        } else {
          const wR=(remW>0&&settings.targetWomenDoubles>0)?womenCount/settings.targetWomenDoubles:Infinity;
          const mR=(remM>0&&settings.targetMenDoubles>0)?menCount/settings.targetMenDoubles:Infinity;
          if(wR!==Infinity||mR!==Infinity){
            if(wR<mR){to.push('women');if(remM>0)to.push('men');}
            else if(mR<wR){to.push('men');if(remW>0)to.push('women');}
            else{if(settings.targetMenDoubles>=settings.targetWomenDoubles){if(remM>0)to.push('men');if(remW>0)to.push('women');}else{if(remW>0)to.push('women');if(remM>0)to.push('men');}}
          }
        }
        if(needsGenderAdjustment&&!to.includes('adjust')) to.push('adjust');
        to.push('any');

        let match=null;
        const hasRepeat4=(m)=>{if(!m)return false;const t1=[m.team1A,m.team1B],t2=[m.team2C,m.team2D];for(const a of t1)for(const b of t2){if((a.opponentCount[b.name]||0)>=3)return true;}return false;};
        // 1단계: 파트너 쌍 우선 배정 — 실력차 작은 조합부터
        for(const pL of[1,2]){match=tryCreateMatchWithPartners(avail,settings,'any',pL);if(match)break;}
        if(hasRepeat4(match)) match=null; // 4회째 만남이면 파트너매치도 거부
        // 2단계: 일반 배정 (실력차 엄격, 4회째 만남 회피)
        if(!match){
          let fb=null;
          for(const maxLD of[1,2,4]){
            // Team events compare inclusive formats before relaxing skill limits.
            const formats=settings.teamMode?['any','adjust']:to;
            for(const t of formats){
              const cand=tryCreateMatch(avail,settings,t,maxLD);
              if(!cand) continue;
              if(!hasRepeat4(cand)){
                if(!match||_isBetterQualityKey(_inclusiveMatchKey(cand),_inclusiveMatchKey(match)))match=cand;
                if(!settings.teamMode)break;
              }
              if(!fb) fb=cand;
            }
            if(match)break;
          }
          // 4회 회피 실패 시: 혼복 등 다른 종목 + 실력차 무제한으로 4회아닌 매치 탐색
          if(!match){
            for(const t of['mixed','women','men','any']){
              const cand=tryCreateMatch(avail,settings,t,99);
              if(cand && !hasRepeat4(cand)){ match=cand; break; }
            }
          }
          if(!match && fb && !hasRepeat4(fb)) match=fb;
        }
        // 3단계: 종목 완화. 단, 사용자가 지정한 P 파트너는 끝까지 같은 팀으로 유지한다.
        if(!match){
          let fb=null;
          for(const mL of[1,2,4]){
            const four=selectFourFreeMode(avail,'any',mL);
            if(four){
              let cand=formTeams(four,settings.teamMode,'any',mL);
              if(!cand&&settings.teamMode)cand=formTeams(four,settings.teamMode,'adjust',mL);
              if(!cand){const _mf3=four.filter(p=>p.gender==='F').length;const _ft3=_mf3===4?'women':_mf3===0?'men':'any';cand=formTeams(four,settings.teamMode,_ft3,mL);}
              if(cand && !hasRepeat4(cand)){ match=cand; break; }
              if(cand && !fb) fb=cand;
            }
          }
          if(!match && fb && !hasRepeat4(fb)) match=fb;
        }
        if(!match)continue;
        if(_matchStructureErrorCount(match,settings)>0)continue;
        if(match.type==='여복')womenCount++;else if(match.type==='남복')menCount++;else if(match.type==='혼복')mixedCount++;
        match.matchNumber=matches.length+1;match.round=currentRound;match.court=court;
        [match.team1A,match.team1B,match.team2C,match.team2D].forEach(p=>used.add(p.name));
        updatePlayerRecords(match);matches.push(match);added++;
      }
      const filledCourts=new Set(matches.filter(m=>m.round===currentRound).map(m=>m.court));
      let allFull=true;
      for(let c=1;c<=settings.courts;c++){if(!filledCourts.has(c)){allFull=false;break;}}
      if(allFull||matches.length>=totalMatches)break;
    }
    currentRound++;
    if(added===0){consecutiveEmpty++;if(consecutiveEmpty>=3)break;}else consecutiveEmpty=0;
  }
  return matches;
}

function fillMissingGames(participants,settings,matches,maxMatches=Infinity){
  const fillerRepeat4=(m)=>{if(!m)return false;const t1=[m.team1A,m.team1B],t2=[m.team2C,m.team2D];for(const a of t1)for(const b of t2){if((a.opponentCount[b.name]||0)>=3)return true;}return false;};
  const target=settings.gamesPerPlayer;
  const goal=(p)=>(p._goal!=null?p._goal:target); // 선수별 목표 게임수
  // 보완 단계 상한: 신규선수는 목표 초과 금지(+0), 기존은 +extra 허용
  const cap=(p,extra)=>goal(p)+((p.isNewJoiner||(p.gender==='F'&&settings._womenPriority&&settings._womenPlan?.reason==='target-covered'))?0:extra);
  const courts=settings.courts;

  // ── PHASE 1: 기존 라운드의 빈 코트 채우기 ──
  const existingRounds=[...new Set(matches.map(m=>m.round))].sort((a,b)=>a-b);
  for(const r of existingRounds){
    _currentRound=r;
    for(let fpass=1;fpass<=2;fpass++){
      const usedCourts=new Set(matches.filter(m=>m.round===r).map(m=>m.court));
      // 이 라운드에 이미 배정된 선수 (보완 포함)
      const usedPlayers=new Set(
        matches.filter(m=>m.round===r)
          .flatMap(m=>[m.team1A.name,m.team1B.name,m.team2C.name,m.team2D.name])
      );
      for(let court=1;court<=courts;court++){
        if(matches.length>=maxMatches)break;
        if(usedCourts.has(court))continue;
        const maxG=fpass===1?target:target+1;
        const unmet=participants.filter(p=>p.gamesPlayed<goal(p)&&!usedPlayers.has(p.name));
        // 목표 미달자가 없으면 빈 코트를 굳이 채우지 않음 (불필요한 보완게임 방지)
        if(!unmet.length)continue;
        const pool=participants.filter(p=>p.gamesPlayed<cap(p,fpass===1?0:1)&&!usedPlayers.has(p.name));
        if(pool.length<4)continue;
        const four=selectFillerFour(pool,unmet,target,settings);
        if(!four)continue;
        let match=formTeams(four,settings.teamMode,'any',99)||formTeams(four,settings.teamMode,'adjust',99);
        // formTeams null(혼복 조건 불충족) → 실제 성비로 재시도
        if(!match){
          const _mf=four.filter(p=>p.gender==='F').length;
          const _fallType=_mf===4?'women':_mf===0?'men':'any';
          match=formTeams(four,settings.teamMode,_fallType,99)||formTeams(four,settings.teamMode,'adjust',99);
        }
        if(!match)continue;
        if(_matchStructureErrorCount(match,settings)>0)continue;
        if(fillerRepeat4(match)){
          const t1=[match.team1A,match.team1B],t2=[match.team2C,match.team2D];
          let blk=null;
          for(const a of t1){for(const b of t2){if((a.opponentCount[b.name]||0)>=3){blk=a.name;break;}}if(blk)break;}
          const pool2=pool.filter(p=>p.name!==blk);
          if(pool2.length>=4){
            const f2=selectFillerFour(pool2,unmet,target,settings);
            if(f2){const m2=formTeams(f2,settings.teamMode,'any',99)||formTeams(f2,settings.teamMode,'adjust',99);if(m2&&!fillerRepeat4(m2))match=m2;}
          }
        }
        match.matchNumber=matches.length+1;match.round=r;match.court=court;
        match.isFiller=!Number.isFinite(maxMatches);
        [match.team1A,match.team1B,match.team2C,match.team2D].forEach(p=>usedPlayers.add(p.name));
        usedCourts.add(court);
        updatePlayerRecords(match);matches.push(match);
      }
    }
  }

  // ── PHASE 2: 여전히 미달인 선수를 위한 새 라운드 추가 ──
  // 핵심 개선: 한 라운드에 여러 코트를 최대한 채워
  // 동일 선수가 연속 라운드에 배정되는 것을 최소화
  const lastRound=matches.length>0?Math.max(...matches.map(m=>m.round)):0;
  let currentRound=lastRound+1;
  let safety=50;

  while(safety-->0){
    if(matches.length>=maxMatches)break;
    const unmet=participants.filter(p=>p.gamesPlayed<goal(p));
    if(!unmet.length)break;

    _currentRound=currentRound;
    const used=new Set();
    let added=0;

    // 이 라운드에 배정 가능한 선수: 직전 라운드(currentRound-1)에 뛴 선수는
    // 가급적 제외하되, 어쩔 수 없으면 포함
    const justPlayed=new Set(
      matches.filter(m=>m.round===currentRound-1)
        .flatMap(m=>[m.team1A.name,m.team1B.name,m.team2C.name,m.team2D.name])
    );

    for(let court=1;court<=courts;court++){
      if(matches.length>=maxMatches)break;
      const cu=participants.filter(p=>p.gamesPlayed<goal(p)&&!used.has(p.name));
      if(!cu.length)break;

      // 1차: 직전 라운드에 쉰 미달 선수만으로 시도
      const cuRested=cu.filter(p=>!justPlayed.has(p.name));
      const poolRested=participants.filter(p=>
        p.gamesPlayed<cap(p,1)&&!used.has(p.name)&&!justPlayed.has(p.name)
      );

      let four=null;
      if(cuRested.length>=1&&poolRested.length>=4){
        four=selectFillerFour(poolRested,cuRested,target,settings);
        if(four){let m=formTeams(four,settings.teamMode,'any',99)||formTeams(four,settings.teamMode,'adjust',99);if(!m)four=null;}
      }

      // 2차: 직전 라운드 참가자도 포함해 재시도 (불가피한 경우)
      if(!four){
        const pool=participants.filter(p=>p.gamesPlayed<cap(p,1)&&!used.has(p.name));
        if(pool.length<4)break;
        four=selectFillerFour(pool,cu,target,settings);
        if(four){let m=formTeams(four,settings.teamMode,'any',99)||formTeams(four,settings.teamMode,'adjust',99);if(!m)four=null;}
      }

      if(!four)continue;

      let match=formTeams(four,settings.teamMode,'any',99)||formTeams(four,settings.teamMode,'adjust',99);
      if(!match){
        const _mf2=four.filter(p=>p.gender==='F').length;
        const _ft2=_mf2===4?'women':_mf2===0?'men':'any';
        match=formTeams(four,settings.teamMode,_ft2,99);
      }
      if(!match)continue;
      if(fillerRepeat4(match)){
        const t1=[match.team1A,match.team1B],t2=[match.team2C,match.team2D];
        let blk=null;
        for(const a of t1){for(const b of t2){if((a.opponentCount[b.name]||0)>=3){blk=a.name;break;}}if(blk)break;}
        const pool3=participants.filter(p=>p.gamesPlayed<cap(p,1)&&!used.has(p.name)&&p.name!==blk);
        if(pool3.length>=4){
          const f3=selectFillerFour(pool3,pool3,target,settings);
          if(f3){const m3=formTeams(f3,settings.teamMode,'any',99)||formTeams(f3,settings.teamMode,'adjust',99);if(m3&&!fillerRepeat4(m3)){Object.assign(match,m3);}}
        }
      }
      if(_matchStructureErrorCount(match,settings)>0)continue;

      match.matchNumber=matches.length+1;
      match.round=currentRound;
      match.court=court;
      match.isFiller=!Number.isFinite(maxMatches);
      [match.team1A,match.team1B,match.team2C,match.team2D].forEach(p=>{
        used.add(p.name);
        justPlayed.add(p.name); // 이 라운드 배정자도 직전으로 추가
      });
      updatePlayerRecords(match);
      matches.push(match);
      added++;
    }

    currentRound++;
    if(!added)break;
  }

  // ── PHASE 3: 강제 출전균형 보완 ──
  // 미달 선수를 반드시 포함하는 4인조를 직접 구성해 보완게임 생성
  // cap/성별 제약 완화, 팀 구분도 최후 수단으로 무시
  const _forceRound = (matches.length>0?Math.max(...matches.map(m=>m.round)):0)+1;
  let _forceSafety = 40;
  while(_forceSafety-- > 0) {
    if(matches.length>=maxMatches)break;
    const _unmet = participants.filter(p => p.gamesPlayed < (p._goal!=null?p._goal:target));
    if(!_unmet.length) break;

    const _used = new Set();
    let _added = 0;
    _currentRound = _forceRound + (40-_forceSafety-1);

    for(let court=1; court<=courts; court++) {
      if(matches.length>=maxMatches)break;
      const _cu = _unmet.filter(p => !_used.has(p.name));
      if(!_cu.length) break;

      // 미달 선수를 anchor로 해서 4인조 직접 구성
      const _anchor = _cu[0];
      // cap+3까지 완화한 pool (반드시 채우기 위해)
      const _pool = participants.filter(p =>
        p.gamesPlayed < (p._goal!=null?p._goal:target)+((p.isNewJoiner||(p.gender==='F'&&settings._womenPriority&&settings._womenPlan?.reason==='target-covered'))?0:3) && !_used.has(p.name)
      );
      if(_pool.length < 4) break;

      // 팀전: anchor 성별 기준 4인조 직접 구성
      // 혼복: anchor팀 남1+여1 vs 상대팀 남1+여1
      // 남복: anchor팀 남2 vs 상대팀 남2 (anchor가 남성이고 여성 파트너 없을 때)
      // 여복: anchor팀 여2 vs 상대팀 여2
      let _four = null;
      if(settings.teamMode) {
        const _anchorTeam = _anchor.team;
        const _otherTeam = _anchorTeam==='청팀'?'홍팀':'청팀';
        const _sameTeam = _pool.filter(p=>p.team===_anchorTeam&&p.name!==_anchor.name);
        const _otherTeamP = _pool.filter(p=>p.team===_otherTeam);

        // 시도 1: 혼복 (anchor 포함, 같은팀 반대성별 + 상대팀 남1여1)
        const _sameOpp = _sameTeam.filter(p=>p.gender!==_anchor.gender);
        const _otherM = _otherTeamP.filter(p=>p.gender==='M');
        const _otherF = _otherTeamP.filter(p=>p.gender==='F');
        if(_sameOpp.length&&_otherM.length&&_otherF.length){
          const _p2=_sameOpp[0];
          const _p3=_anchor.gender==='M'?_otherF[0]:_otherM[0];
          const _p4=_anchor.gender==='M'?_otherM[0]:_otherF[0];
          if(_p3&&_p4&&_p3.name!==_p4.name) _four=[_anchor,_p2,_p3,_p4];
        }
        // 시도 2: 남복 (anchor가 남성인 경우 같은팀 남1 + 상대팀 남2)
        if(!_four&&_anchor.gender==='M'){
          const _sameM=_sameTeam.filter(p=>p.gender==='M');
          if(_sameM.length&&_otherM.length>=2)
            _four=[_anchor,_sameM[0],_otherM[0],_otherM[1]];
        }
        // 시도 3: 여복 (anchor가 여성인 경우 같은팀 여1 + 상대팀 여2)
        if(!_four&&_anchor.gender==='F'){
          const _sameF=_sameTeam.filter(p=>p.gender==='F');
          if(_sameF.length&&_otherF.length>=2)
            _four=[_anchor,_sameF[0],_otherF[0],_otherF[1]];
        }
        // 시도 4: 어떤 조합도 안 되면 같은팀 1명 + 상대팀 2명 (자유조합)
        if(!_four&&_sameTeam.length&&_otherTeamP.length>=2)
          _four=[_anchor,_sameTeam[0],_otherTeamP[0],_otherTeamP[1]];
      }
      // 자유모드 또는 팀전 실패 → pool에서 anchor 포함 4명
      if(!_four){
        const _rest=_pool.filter(p=>p.name!==_anchor.name);
        if(_rest.length>=3) _four=[_anchor,..._rest.slice(0,3)];
      }
      if(!_four||_four.length<4) continue;
      if(new Set(_four.map(p=>p.name)).size<4) continue;

      // 모든 타입으로 formTeams 시도
      let _match = null;
      const _modeTypes=settings.teamMode
        ?[[true,'any'],[true,'adjust'],[true,'men'],[true,'women']]
        :[[false,'any'],[false,'men'],[false,'women']];
      for(const [_tm,_type] of _modeTypes) {
        _match = formTeams(_four, _tm, _type, 99);
        if(_match) break;
      }
      if(!_match) continue;
      if(_matchStructureErrorCount(_match,settings)>0) continue;

      _match.matchNumber = matches.length+1;
      _match.round = _currentRound;
      _match.court = court;
      _match.isFiller = !Number.isFinite(maxMatches);
      [_match.team1A,_match.team1B,_match.team2C,_match.team2D].forEach(p=>{
        _used.add(p.name);
      });
      updatePlayerRecords(_match);
      matches.push(_match);
      _added++;
    }
    if(!_added) break;
  }
}

// 파트너 정보를 participants에서 조회
function getPartnerInParticipants(participants, name){
  // participants에 partnerName 필드 기반
  const p = participants.find(x=>x.name===name);
  return p?.partnerName || null;
}

// 파트너 쌍 강제 배정 시도
// 파트너가 있는 선수가 avail에 있으면 그 쌍을 같은 팀으로 우선 배정
function tryCreateMatchWithPartners(avail, settings, type, maxLD){
  // 파트너 쌍 찾기 (최근 2라운드 내 뛴 쌍은 우선배정 제외 — 간격 3라운드)
  const partnerPairs = [];
  const seen = new Set();
  for(const p of avail){
    if(seen.has(p.name)||!p.partnerName) continue;
    const partner = avail.find(x=>x.name===p.partnerName);
    if(!partner) continue;
    seen.add(p.name); seen.add(partner.name);
    // 간격 체크: 목표 간격 내 뛰었으면 우선 배정 건너뜀
    const gapP=_currentRound-(p.lastRoundPlayed||0);
    const gapPartner=_currentRound-(partner.lastRoundPlayed||0);
    if(gapP<=1||gapPartner<=1) continue;
    const pType = (p.gender==='M'&&partner.gender==='M')?'men'
                :(p.gender==='F'&&partner.gender==='F')?'women':'mixed';
    partnerPairs.push({pair:[p,partner], pType});
  }

  // 우선 배정 가능한 파트너 쌍이 없으면 null (호출부에서 일반 로직 처리)
  if(!partnerPairs.length) return null;

  // 파트너 쌍이 있으면: 종목이 맞는 쌍 우선 사용
  for(const {pair, pType} of partnerPairs){
    // 요청 종목이 any이거나 파트너 종목과 일치할 때만
    if(type!=='any' && type!==pType) continue;
    // 상대 후보: 파트너 쌍 본인 제외
    const rest = avail.filter(p=>p.name!==pair[0].name&&p.name!==pair[1].name);

    // 상대 후보 1순위: 같은 종목의 파트너 쌍
    let oppPair = null;
    const seen2 = new Set();
    for(const r of rest){
      if(seen2.has(r.name)||!r.partnerName) continue;
      const rp = rest.find(x=>x.name===r.partnerName);
      seen2.add(r.name);
      if(!rp) continue;
      seen2.add(rp.name);
      const opType=(r.gender==='M'&&rp.gender==='M')?'men':(r.gender==='F'&&rp.gender==='F')?'women':'mixed';
      // 반드시 같은 종목이어야 함 (여복 파트너 ↔ 여복 파트너만)
      if(opType===pType){ oppPair=[r,rp]; break; }
    }

    // 2순위: 파트너 없는 일반 선수로 상대 구성 (레벨 균형 맞춰 탐색)
    if(!oppPair){
      const freeRest=rest.filter(p=>!p.partnerName);
      const pairLevel=effLevel(pair[0])+effLevel(pair[1]);
      const wouldBe4=(c)=>pair.some(pp=>(pp.opponentCount[c.name]||0)>=3);
      const findBalanced=(pool)=>{
        let bb=null,bd=Infinity;
        for(let i=0;i<pool.length;i++)for(let j=i+1;j<pool.length;j++){
          if(wouldBe4(pool[i])||wouldBe4(pool[j])) continue;
          const d=Math.abs((effLevel(pool[i])+effLevel(pool[j]))-pairLevel);
          const gpen=(pool[i].gamesPlayed+pool[j].gamesPlayed)*0.01;
          if(d+gpen<bd){bd=d+gpen;bb=[pool[i],pool[j]];}
        }
        return bb;
      };
      if(pType==='women'){
        oppPair=findBalanced(freeRest.filter(p=>p.gender==='F'));
      } else if(pType==='men'){
        oppPair=findBalanced(freeRest.filter(p=>p.gender==='M'));
      } else { // mixed
        const mm=freeRest.filter(p=>p.gender==='M');
        const ff=freeRest.filter(p=>p.gender==='F');
        let bb=null,bd=Infinity;
        for(const a of mm)for(const b of ff){
          if(wouldBe4(a)||wouldBe4(b)) continue;
          const d=Math.abs((effLevel(a)+effLevel(b))-pairLevel);
          const gpen=(a.gamesPlayed+b.gamesPlayed)*0.01;
          if(d+gpen<bd){bd=d+gpen;bb=[a,b];}
        }
        oppPair=bb;
      }
    }

    if(!oppPair) continue;
    const four=[...pair,...oppPair];
    // 최종 종목 검증: 4명 구성이 pType과 일치하는지 확인
    const males=four.filter(p=>p.gender==='M').length;
    const females=four.filter(p=>p.gender==='F').length;
    const actualType=(males===4)?'men':(females===4)?'women':'mixed';
    if(actualType!==pType) continue; // 종목 불일치 시 이 쌍 건너뜀
    const m=formTeams(four,settings.teamMode,pType,maxLD);
    if(m) return m;
  }

  // 파트너 쌍 배정 실패 시 null (호출부에서 일반 단계 처리)
  return null;
}

function tryCreateMatch(avail,settings,type,maxLD){
  let pool;
  if(type==='women'){pool=avail.filter(p=>p.gender==='F');if(pool.length<4)return null;}
  else if(type==='men'){pool=avail.filter(p=>p.gender==='M');if(pool.length<4)return null;}
  else if(type==='mixed'){
    // 남녀 모두 있어야 혼복 가능
    if(!avail.some(p=>p.gender==='F')||!avail.some(p=>p.gender==='M'))return null;
    pool=avail;if(pool.length<4)return null;
  }
  else if(type==='adjust'){
    if(!settings.teamMode)return null;
    pool=avail;if(pool.length<4)return null;
    const four=selectFourTeamAdjustment(pool,settings,maxLD);
    return four?formTeams(four,true,'adjust',maxLD):null;
  }
  else{pool=avail;if(pool.length<4)return null;}
  const four=selectBestFour(pool,settings,type,maxLD);
  if(!four)return null;
  return formTeams(four,settings.teamMode,type,maxLD);
}

function _inclusiveMatchKey(match){
  const a=[match.team1A,match.team1B],b=[match.team2C,match.team2D],four=[...a,...b];
  const balance=_teamPairBalance(a,b);
  return [balance.allowed?0:1,four.reduce((sum,p)=>sum+(p.gamesPlayed||0),0),
    Math.round(_teamBalanceDiff(match)*1000),pairGapAsymmetryPenalty(a,b),
    diversityScore(four,_teamBalanceDiff(match))];
}

function selectBestFour(pool,settings,type,maxLD){
  pool.sort((a,b)=>a.gamesPlayed-b.gamesPlayed);
  if(settings.teamMode){const gf=type==='women'?'F':type==='men'?'M':null;return selectFourTeamMode(pool,gf,maxLD,type);}
  return selectFourFreeMode(pool,type,maxLD);
}

function selectFourTeamMode(pool,gf,maxLD,type='any'){
  let bp=pool.filter(p=>p.team==='청팀'),wp=pool.filter(p=>p.team==='홍팀');
  if(gf){bp=bp.filter(p=>p.gender===gf);wp=wp.filter(p=>p.gender===gf);}
  if(bp.length<2||wp.length<2)return null;
  // 후보: 게임 적게 한 순 + 오래 쉰 순으로 우선 선발, 최대 12명까지 확장
  const rank=arr=>[...arr].sort((a,b)=>{
    const gd=a.gamesPlayed-b.gamesPlayed;
    if(gd!==0)return gd;
    return (a.lastRoundPlayed||0)-(b.lastRoundPlayed||0); // 오래 쉰 선수 우선
  });
  const bc=rank(bp).slice(0,12),wc=rank(wp).slice(0,12);
  let best=null,bestScore=Infinity;
  for(let i=0;i<bc.length-1;i++)for(let j=i+1;j<bc.length;j++)
    for(let k=0;k<wc.length-1;k++)for(let l=k+1;l<wc.length;l++){
      const four=[bc[i],bc[j],wc[k],wc[l]];
      const f1=four.slice(0,2).filter(p=>p.gender==='F').length,f2=four.slice(2).filter(p=>p.gender==='F').length;
      // Exclude invalid formats before choosing a quartet, not after selection.
      if(f1!==f2||(type==='mixed'&&f1!==1))continue;
      if(!four.every(p=>!p.partnerName||four.some(x=>x.name===p.partnerName)))continue;
      const ld=Math.abs((effLevel(four[0])+effLevel(four[1]))-(effLevel(four[2])+effLevel(four[3])));
      if(ld>maxLD)continue;
      const balance=_teamPairBalance(four.slice(0,2),four.slice(2));
      if(maxLD<=BALANCE_TEAM_DIFF_LIMIT&&!balance.allowed)continue;
      // 팀전은 짝이 팀 소속으로 고정 — 페어 격차 비대칭을 여기서 걸러야 한다
      // (formTeams 단계에서는 조합 선택지가 하나뿐이라 벌점이 무력하다).
      const score=diversityScore(four,ld)
        +_teamPairBalancePenalty(four.slice(0,2),four.slice(2))
        +pairGapAsymmetryPenalty([four[0],four[1]],[four[2],four[3]]);
      if(score<bestScore){bestScore=score;best=four;}
    }
  return best;
}

function _goalForPlayer(p,settings){
  return p._goal!=null?p._goal:(settings.gamesPerPlayer||4);
}

function _teamGenderRemaining(participants,settings){
  const rem={
    '청팀':{M:0,F:0},
    '홍팀':{M:0,F:0}
  };
  participants.forEach(p=>{
    if(!rem[p.team]||!(p.gender in rem[p.team]))return;
    rem[p.team][p.gender]+=Math.max(0,_goalForPlayer(p,settings)-(p.gamesPlayed||0));
  });
  return rem;
}

function _shouldTryGenderAdjustment(participants,settings){
  if(!settings?.teamMode)return false;
  const rem=_teamGenderRemaining(participants,settings);
  return (rem['청팀'].M>rem['청팀'].F&&rem['홍팀'].F>rem['홍팀'].M)
      || (rem['청팀'].F>rem['청팀'].M&&rem['홍팀'].M>rem['홍팀'].F);
}

function _isAdjustmentFour(four){
  const f=four.filter(p=>p.gender==='F').length;
  return f>0&&f<4;
}

function selectFourTeamAdjustment(pool,settings,maxLD){
  const bp=pool.filter(p=>p.team==='청팀');
  const wp=pool.filter(p=>p.team==='홍팀');
  if(bp.length<2||wp.length<2)return null;
  const rank=arr=>[...arr].sort((a,b)=>{
    const needB=Math.max(0,_goalForPlayer(b,settings)-(b.gamesPlayed||0));
    const needA=Math.max(0,_goalForPlayer(a,settings)-(a.gamesPlayed||0));
    if(needB!==needA)return needB-needA;
    const gd=a.gamesPlayed-b.gamesPlayed;
    if(gd!==0)return gd;
    return (a.lastRoundPlayed||0)-(b.lastRoundPlayed||0);
  }).slice(0,14);
  const bc=rank(bp), wc=rank(wp);
  let best=null,bestScore=Infinity;
  for(let i=0;i<bc.length-1;i++)for(let j=i+1;j<bc.length;j++)
    for(let k=0;k<wc.length-1;k++)for(let l=k+1;l<wc.length;l++){
      const four=[bc[i],bc[j],wc[k],wc[l]];
      if(!_isAdjustmentFour(four))continue;
      if(!four.every(p=>!p.partnerName||four.some(x=>x.name===p.partnerName)))continue;
      const m=formTeams(four,true,'adjust',maxLD);
      if(!m)continue;
      const help=four.reduce((s,p)=>s+Math.max(0,_goalForPlayer(p,settings)-(p.gamesPlayed||0)),0);
      const newOver=four.reduce((s,p)=>s+Math.max(0,(p.gamesPlayed||0)+1-_goalForPlayer(p,settings)),0);
      const wait=four.reduce((s,p)=>s+Math.min(_currentRound-(p.lastRoundPlayed||0),10),0);
      const score=_teamPairBalancePenalty([m.team1A,m.team1B],[m.team2C,m.team2D])+diversityScore(four,_teamBalanceDiff(m))*0.7
        +pairGapAsymmetryPenalty([m.team1A,m.team1B],[m.team2C,m.team2D])
        -help*220+newOver*160-wait*8;
      if(score<bestScore){bestScore=score;best=four;}
    }
  return best;
}

function selectFourFreeMode(pool,type,maxLD){
  const minG=pool[0].gamesPlayed;
  // 윈도우를 minG+2로 좁혀 게임 수 적은 선수 우선 보장
  // 단, 신규선수(isNewJoiner)는 반드시 cands 앞에 고정 포함
  let cands=pool.filter(p=>p.gamesPlayed<=minG+2);
  if(cands.length<4)cands=pool.filter(p=>p.gamesPlayed<=minG+4);
  if(cands.length<4)cands=pool.slice(0,20);
  // 신규선수 강제 포함: cands에 없는 신규선수를 앞에 삽입
  const newJoiners=pool.filter(p=>p.isNewJoiner&&!cands.includes(p));
  if(newJoiners.length>0) cands=[...newJoiners,...cands];
  cands=cands.sort((a,b)=>{
    const gd=a.gamesPlayed-b.gamesPlayed;
    if(gd!==0)return gd;
    return (a.lastRoundPlayed||0)-(b.lastRoundPlayed||0);
  }).slice(0,20);

  // 파트너가 있는 선수는 파트너도 cands에 포함 (단, 목표 간격 내 뛴 쌍은 제외)
  const toAdd=[];
  for(const p of cands){
    if(!p.partnerName) continue;
    const gapP=_currentRound-(p.lastRoundPlayed||0);
    if(gapP<=_partnerGapThreshold) continue;
    const partner=pool.find(x=>x.name===p.partnerName);
    if(!partner) continue;
    const gapPartner=_currentRound-(partner.lastRoundPlayed||0);
    if(gapPartner<=_partnerGapThreshold) continue;
    if(!cands.includes(partner)) toAdd.push(partner);
  }
  cands=[...cands,...toAdd];

  let best=null,bestScore=Infinity;const n=cands.length;
  for(let i=0;i<n-3;i++)for(let j=i+1;j<n-2;j++)for(let k=j+1;k<n-1;k++)for(let l=k+1;l<n;l++){
    const four=[cands[i],cands[j],cands[k],cands[l]];
    if(type==='women'&&four.some(p=>p.gender!=='F'))continue;
    if(type==='men'&&four.some(p=>p.gender!=='M'))continue;
    if(type==='mixed'&&(four.every(p=>p.gender==='F')||four.every(p=>p.gender==='M')))continue;
    // 파트너가 있는 선수는 파트너도 반드시 4명 안에 있어야 함
    const partnerOk=four.every(p=>{
      if(!p.partnerName) return true;
      return four.some(x=>x.name===p.partnerName);
    });
    if(!partnerOk) continue;
    const minLD=Math.min(
      Math.abs((effLevel(four[0])+effLevel(four[1]))-(effLevel(four[2])+effLevel(four[3]))),
      Math.abs((effLevel(four[0])+effLevel(four[2]))-(effLevel(four[1])+effLevel(four[3]))),
      Math.abs((effLevel(four[0])+effLevel(four[3]))-(effLevel(four[1])+effLevel(four[2])))
    );
    if(minLD>maxLD)continue;
    const pairing=formTeams(four,false,type,maxLD);
    if(!pairing)continue;
    const score=diversityScore(four,_teamBalanceDiff(pairing))+_teamPairBalancePenalty([pairing.team1A,pairing.team1B],[pairing.team2C,pairing.team2D]);
    if(score<bestScore){bestScore=score;best=four;}
  }
  return best;
}

function selectFillerFour(pool,unmet,target,settings){
  const goal=(p)=>(p._goal!=null?p._goal:target);
  // 미달 선수: 게임 적게+오래 쉰 순으로 정렬 후 전부 후보로
  const su=[...unmet].sort((a,b)=>{
    const gd=a.gamesPlayed-b.gamesPlayed;
    if(gd!==0)return gd;
    return (a.lastRoundPlayed||0)-(b.lastRoundPlayed||0); // 오래 쉰 선수 우선
  });
  const ex=pool.filter(p=>p.gamesPlayed>=goal(p)).sort((a,b)=>a.gamesPlayed-b.gamesPlayed);
  // 후보 풀 확장: 미달 전원 + 초과 선수 상위 8명
  const cands=[...su,...ex.slice(0,8)].slice(0,20);
  if(cands.length<4)return null;
  let best=null,bestScore=Infinity;const n=cands.length;
  for(let i=0;i<n-3;i++)for(let j=i+1;j<n-2;j++)for(let k=j+1;k<n-1;k++)for(let l=k+1;l<n;l++){
    const four=[cands[i],cands[j],cands[k],cands[l]];
    if(!four.some(p=>p.gamesPlayed<goal(p)))continue;
    if(settings.teamMode){const b=four.filter(p=>p.team==='청팀'),w=four.filter(p=>p.team==='홍팀');if(b.length<2||w.length<2)continue;}
    if(!four.every(p=>!p.partnerName||four.some(x=>x.name===p.partnerName)))continue;
    const uc=four.filter(p=>p.gamesPlayed<goal(p)).length;
    // 미달 인원 많을수록, 오래 쉰 선수 포함할수록 우선
    const waitBonus=four.reduce((s,p)=>s+Math.min(_currentRound-(p.lastRoundPlayed||0),10)*5,0);
    const pairing=formTeams(four,settings.teamMode,'any',99)||formTeams(four,settings.teamMode,'adjust',99);
    if(!pairing)continue;
    const score=_teamPairBalancePenalty([pairing.team1A,pairing.team1B],[pairing.team2C,pairing.team2D])
      +diversityScore(four,_teamBalanceDiff(pairing))-uc*200-waitBonus;
    if(score<bestScore){bestScore=score;best=four;}
  }
  return best;
}

function diversityScore(four,ld){
  // LD 가중치 최우선 — 실력차 최소화
  let score=(ld||0)*80;

  const games=four.map(p=>p.gamesPlayed);
  // 게임 수 분산 패널티 강화: 8→30 (실력차 80과 균형 맞춤)
  score+=(Math.max(...games)-Math.min(...games))*30;

  // 라운드 간격 패널티 — 목표 간격(_partnerGapThreshold) 기준
  const tg=_partnerGapThreshold||2;
  four.forEach(p=>{
    const gap=_currentRound-(p.lastRoundPlayed||0);
    if(gap<=tg) score+=400*(tg-gap+1); // 목표 간격 내일수록 강한 패널티
    else if(gap>=tg*2) score-=30;       // 너무 오래 쉰 선수 우선 배정
  });
  // 파트너 쌍이 목표 간격 내 함께 뛰었으면 극강 패널티
  for(let i=0;i<4;i++){
    if(!four[i].partnerName) continue;
    const j=four.findIndex(p=>p.name===four[i].partnerName);
    if(j<0) continue;
    const gapI=_currentRound-(four[i].lastRoundPlayed||0);
    const gapJ=_currentRound-(four[j].lastRoundPlayed||0);
    if(gapI<=tg||gapJ<=tg) score+=1500;
  }

  // 상대 중복 패널티: 1회는 허용(패널티 낮음), 2회째부터 강하게
  for(let i=0;i<4;i++)for(let j=i+1;j<4;j++){
    // 파트너 카운트(같은팀)는 파트너 쌍이면 무시
    const isPartnerPair=four[i].partnerName===four[j].name;
    if(!isPartnerPair){
      const pc=four[i].partnerCount[four[j].name]||0;
      score+=MATCH_QUALITY?MATCH_QUALITY.partnerRepeatPenalty(pc,'pool'):(pc===0?0:pc===1?120:pc===2?900:1e9);
    }
    const oc=four[i].opponentCount[four[j].name]||0;
    score+=MATCH_QUALITY?MATCH_QUALITY.opponentRepeatPenalty(oc,'pool'):(oc===0?0:oc===1?4:oc===2?30:oc===3?120:1e9);
  }

  // 팀 내 실력 차이 패널티
  const minIntra=Math.min(
    Math.abs(effLevel(four[0])-effLevel(four[1]))+Math.abs(effLevel(four[2])-effLevel(four[3])),
    Math.abs(effLevel(four[0])-effLevel(four[2]))+Math.abs(effLevel(four[1])-effLevel(four[3])),
    Math.abs(effLevel(four[0])-effLevel(four[3]))+Math.abs(effLevel(four[1])-effLevel(four[2]))
  );
  score+=minIntra*25;
  return score;
}

function _matchGenderErrorCount(m){
  if(!m)return 1;
  const players=[m.team1A,m.team1B,m.team2C,m.team2D];
  if(players.some(p=>!p||!p.gender))return 1;
  if(m.type==='남복')return players.every(p=>p.gender==='M')?0:1;
  if(m.type==='여복')return players.every(p=>p.gender==='F')?0:1;
  if(m.type==='혼복'){
    const t1F=[m.team1A,m.team1B].filter(p=>p.gender==='F').length;
    const t2F=[m.team2C,m.team2D].filter(p=>p.gender==='F').length;
    return (t1F===1&&t2F===1)?0:1;
  }
  if(m.type==='보정'){
    const t1F=[m.team1A,m.team1B].filter(p=>p.gender==='F').length;
    const t2F=[m.team2C,m.team2D].filter(p=>p.gender==='F').length;
    const totalF=t1F+t2F;
    return (totalF>0&&totalF<4&&t1F!==t2F)?0:1;
  }
  return 1;
}

function _matchStructureErrorCount(m,settings){
  if(!m)return 1;
  const players=[m.team1A,m.team1B,m.team2C,m.team2D];
  if(players.some(p=>!p||!p.name))return 1;
  if(new Set(players.map(p=>p.name)).size!==4)return 1;
  if(settings?.teamMode){
    if(m.team1A.team!=='청팀'||m.team1B.team!=='청팀')return 1;
    if(m.team2C.team!=='홍팀'||m.team2D.team!=='홍팀')return 1;
  }
  return 0;
}

function _participationSlotStats(participants,settings,counts){
  const gpp=settings.gamesPerPlayer||4;
  const goal=p=>p._goal!=null?p._goal:gpp;
  const totalGoalSlots=participants.reduce((s,p)=>s+goal(p),0);
  const teamGoals=settings.teamMode?['청팀','홍팀'].map(team=>participants.filter(p=>p.team===team).reduce((s,p)=>s+goal(p),0)):[];
  const minimumMatches=teamGoals.length&&teamGoals.every(n=>n>0)
    ?Math.max(...teamGoals.map(n=>Math.ceil(n/2)))
    :Math.ceil(totalGoalSlots/4);
  const minimumOver=Math.max(0,minimumMatches*4-totalGoalSlots);
  const underSlots=participants.reduce((s,p)=>s+Math.max(0,goal(p)-(counts[p.name]||0)),0);
  const overSlots=participants.reduce((s,p)=>s+Math.max(0,(counts[p.name]||0)-goal(p)),0);
  const femaleTargetSlots=participants
    .filter(p=>p.gender==='F')
    .reduce((s,p)=>s+goal(p),0);
  const femaleActualSlots=participants
    .filter(p=>p.gender==='F')
    .reduce((s,p)=>s+(counts[p.name]||0),0);
  // 유효 종목(남복/여복/혼복)은 경기마다 여성 출전 수가 0/2/4명이라 전체 여성 슬롯은 항상 짝수다.
  // 여성 목표 슬롯이 홀수면 1명은 미달/초과 조정이 불가피할 수 있다.
  const parityAdjustment=(femaleTargetSlots%2===1&&Math.abs(femaleActualSlots-femaleTargetSlots)===1)
    ?Math.min(1,underSlots,overSlots):0;
  const avoidableUnderSlots=Math.max(0,underSlots-parityAdjustment);
  const avoidableOverSlots=Math.max(0,overSlots-minimumOver-parityAdjustment);
  return {goal,totalGoalSlots,minimumMatches,minimumOver,underSlots,overSlots,
    femaleTargetSlots,femaleActualSlots,parityAdjustment,avoidableUnderSlots,avoidableOverSlots};
}

function formTeams(four,teamMode,type,maxLD,allowPartnerSplit){
  const combos=[[0,1,2,3],[0,2,1,3],[0,3,1,2]];
  let best=null,bestScore=Infinity;

  // 파트너 종목 검증: allowPartnerSplit이 아니면 종목 강제
  if(!allowPartnerSplit&&type!=='adjust'){
    const males=four.filter(p=>p.gender==='M').length;
    const females=four.filter(p=>p.gender==='F').length;
    const fourType=(males===4)?'men':(females===4)?'women':'mixed';
    for(const p of four){
      if(!p.partnerName) continue;
      const partner=four.find(x=>x.name===p.partnerName);
      if(!partner) continue;
      const reqType=(p.gender==='M'&&partner.gender==='M')?'men'
                   :(p.gender==='F'&&partner.gender==='F')?'women':'mixed';
      if(reqType!==fourType) return null;
    }
  }

  // 파트너 쌍 확인: 파트너가 있으면 반드시 같은 팀 (allowPartnerSplit이면 무시)
  const isValidCombo=(t1,t2)=>{
    if(allowPartnerSplit) return true; // 분리 허용 시 검증 생략
    const allPlayers=[...t1,...t2];
    for(const p of allPlayers){
      if(!p.partnerName) continue;
      const partner=allPlayers.find(x=>x.name===p.partnerName);
      if(!partner) continue; // 파트너가 4명 안에 없으면 무시
      // 파트너가 다른 팀에 있으면 invalid
      const pInT1=t1.includes(p), partnerInT1=t1.includes(partner);
      if(pInT1!==partnerInT1) return false;
    }
    return true;
  };

  for(const combo of combos){
    const t1=[four[combo[0]],four[combo[1]]],t2=[four[combo[2]],four[combo[3]]];
    // 파트너 같은팀 강제
    if(!isValidCombo(t1,t2)) continue;
    if(teamMode){if(t1[0].team!==t1[1].team||t2[0].team!==t2[1].team||t1[0].team===t2[0].team)continue;}
    const ld=Math.abs((effLevel(t1[0])+effLevel(t1[1]))-(effLevel(t2[0])+effLevel(t2[1])));
    if(ld>maxLD)continue;
    const balance=_teamPairBalance(t1,t2);
    if(maxLD<=BALANCE_TEAM_DIFF_LIMIT&&!balance.allowed)continue;
    let score=_teamPairBalancePenalty(t1,t2);
    score+=Math.abs(effLevel(t1[0])-effLevel(t1[1]))*25;
    score+=Math.abs(effLevel(t2[0])-effLevel(t2[1]))*25;
    score+=balancePartnerLevelGapPenalty(t1)+balancePartnerLevelGapPenalty(t2);
    // 자유 대진에서도 약한 고리 집중공략은 같다 — 짝 조합을 고를 때 비대칭을 피한다.
    score+=pairGapAsymmetryPenalty(t1,t2);
    const p1pair=t1[0].partnerName===t1[1].name;
    const p2pair=t2[0].partnerName===t2[1].name;
    const partnerRepeatPenalty=(count)=>MATCH_QUALITY?MATCH_QUALITY.partnerRepeatPenalty(count):(count===0?0:count===1?140:count===2?1200:1e9);
    if(!p1pair) score+=partnerRepeatPenalty(t1[0].partnerCount[t1[1].name]||0);
    if(!p2pair) score+=partnerRepeatPenalty(t2[0].partnerCount[t2[1].name]||0);
    // 상대 중복: 1회 허용, 2회+만 패널티
    t1.forEach(a=>t2.forEach(b=>{const oc=a.opponentCount[b.name]||0;score+=MATCH_QUALITY?MATCH_QUALITY.opponentRepeatPenalty(oc):(oc===0?0:oc===1?2:oc===2?15:oc===3?80:1e9);}));
    if(!teamMode&&type==='any'){const f1=t1.filter(p=>p.gender==='F').length,f2=t2.filter(p=>p.gender==='F').length;if(f1===1&&f2===1)score-=50;}
    if(score<bestScore){bestScore=score;best={team1A:t1[0],team1B:t1[1],team2C:t2[0],team2D:t2[1],levelDiff:Math.round(ld*10)/10,team1Level:effLevel(t1[0])+effLevel(t1[1]),team2Level:effLevel(t2[0])+effLevel(t2[1])};}
  }
  if(!best)return null;
  // 팀 모드: team1이 항상 청팀이 되도록 보장
  if(teamMode&&best.team1A.team==='홍팀'){
    [best.team1A,best.team2C]=[best.team2C,best.team1A];
    [best.team1B,best.team2D]=[best.team2D,best.team1B];
    [best.team1Level,best.team2Level]=[best.team2Level,best.team1Level];
  }
  const all=[best.team1A,best.team1B,best.team2C,best.team2D];
  const t1f=[best.team1A,best.team1B].filter(p=>p.gender==='F').length;
  const t2f=[best.team2C,best.team2D].filter(p=>p.gender==='F').length;
  const allF=all.every(p=>p.gender==='F');
  const allM=all.every(p=>p.gender==='M');
  if(type==='women'){
    if(!allF)return null;
    best.type='여복';
  }
  else if(type==='men'){
    if(!allM)return null;
    best.type='남복';
  }
  else if(type==='adjust'){
    if(!teamMode)return null;
    const totalF=t1f+t2f;
    // Inclusive team format: mixed vs same-sex or women vs men.
    // The same skill limits and fixed-partner rules still apply.
    if(!(totalF>0&&totalF<4&&t1f!==t2f))return null;
    best.type='보정';
    best.isAdjustment=true;
  }
  else if(allF) best.type='여복';
  else if(allM) best.type='남복';
  else if(t1f===1&&t2f===1) best.type='혼복';
  else {
    // 혼복 조건 불충족(한 팀에 여성 0명 또는 2명) → 남복/여복으로 재분류 or null
    if(allF) best.type='여복';
    else if(allM) best.type='남복';
    else {
      // 4명 중 남녀 혼합이지만 혼복 조건 불충족 → 종목 무효, null 반환
      return null;
    }
  }
  return _matchGenderErrorCount(best)===0?best:null;
}

function updatePlayerRecords(match){
  const all=[match.team1A,match.team1B,match.team2C,match.team2D];
  all.forEach(p=>{p.gamesPlayed++;p.lastRoundPlayed=match.round;});
  if(match.type==='여복')all.forEach(p=>p.womenDoublesPlayed++);
  else if(match.type==='남복')all.forEach(p=>p.menDoublesPlayed++);
  else if(match.type==='보정')all.forEach(p=>p.adjustmentPlayed=(p.adjustmentPlayed||0)+1);
  else all.forEach(p=>p.mixedDoublesPlayed++);
  const inc=(map,key)=>{map[key]=(map[key]||0)+1;};
  inc(match.team1A.partnerCount,match.team1B.name);inc(match.team1B.partnerCount,match.team1A.name);
  inc(match.team2C.partnerCount,match.team2D.name);inc(match.team2D.partnerCount,match.team2C.name);
  [match.team1A,match.team1B].forEach(a=>[match.team2C,match.team2D].forEach(b=>{inc(a.opponentCount,b.name);inc(b.opponentCount,a.name);}));
}

function _rollbackPlayerRecords(match){
  const all=[match.team1A,match.team1B,match.team2C,match.team2D];
  const dec=(map,key)=>{if(!map||!map[key])return;if(--map[key]<=0)delete map[key];};
  all.forEach(p=>{
    p.gamesPlayed=Math.max(0,(p.gamesPlayed||0)-1);
    if(match.type==='여복')p.womenDoublesPlayed=Math.max(0,(p.womenDoublesPlayed||0)-1);
    else if(match.type==='남복')p.menDoublesPlayed=Math.max(0,(p.menDoublesPlayed||0)-1);
    else if(match.type==='보정')p.adjustmentPlayed=Math.max(0,(p.adjustmentPlayed||0)-1);
    else p.mixedDoublesPlayed=Math.max(0,(p.mixedDoublesPlayed||0)-1);
  });
  dec(match.team1A.partnerCount,match.team1B.name);dec(match.team1B.partnerCount,match.team1A.name);
  dec(match.team2C.partnerCount,match.team2D.name);dec(match.team2D.partnerCount,match.team2C.name);
  [match.team1A,match.team1B].forEach(a=>[match.team2C,match.team2D].forEach(b=>{
    dec(a.opponentCount,b.name);dec(b.opponentCount,a.name);
  }));
}

function _repairParticipation(matches,participants,settings,historyMatches=[]){
  const goal=p=>p._goal!=null?p._goal:settings.gamesPerPlayer;
  const slots=['team1A','team1B','team2C','team2D'];
  const exactKey=m=>{
    const t1=[m.team1A.name,m.team1B.name].sort().join('|');
    const t2=[m.team2C.name,m.team2D.name].sort().join('|');
    return [t1,t2].sort().join(' VS ');
  };
  let safety=participants.length*2;
  while(safety-->0){
    const under=participants.filter(p=>p.gamesPlayed<goal(p))
      .sort((a,b)=>(goal(b)-b.gamesPlayed)-(goal(a)-a.gamesPlayed));
    if(!under.length)break;
    const over=participants.filter(p=>p.gamesPlayed>goal(p)&&!p.isNewJoiner);
    if(!over.length)break;
    const p=under[0];
    let best=null;
    matches.forEach((m,mi)=>{
      const names=new Set(slots.map(k=>m[k].name));
      const roundNames=new Set(matches
        .filter((x,xi)=>xi!==mi&&x.round===m.round)
        .flatMap(x=>slots.map(k=>x[k].name)));
      if(names.has(p.name))return;
      if(roundNames.has(p.name))return;
      slots.forEach(slot=>{
        const q=m[slot];
        if(!over.includes(q)||q.gender!==p.gender)return;
        if(settings.teamMode&&q.team!==p.team)return;
        if(q.partnerName&&names.has(q.partnerName))return;
        if(p.partnerName&&!names.has(p.partnerName))return;
        const test={...m,[slot]:p};
        if(_matchGenderErrorCount(test)>0)return;
        if(_matchStructureErrorCount(test,settings)>0)return;
        if(settings._womenPriority&&(!_teamPairBalance([test.team1A,test.team1B],[test.team2C,test.team2D]).allowed||(m.type==='여복'&&(q.womenDoublesPlayed||0)-1<Math.ceil((q.gamesPlayed-1)*.5))))return;
        const team1=effLevel(test.team1A)+effLevel(test.team1B);
        const team2=effLevel(test.team2C)+effLevel(test.team2D);
        const ld=Math.abs(team1-team2);
        const others=[...historyMatches,...matches.filter((_,i)=>i!==mi)];
        const repeat=others.some(x=>exactKey(x)===exactKey(test));
        const score=(repeat?100000:0)+ld*100+(p.partnerCount[
          slot==='team1A'?test.team1B.name:slot==='team1B'?test.team1A.name:
          slot==='team2C'?test.team2D.name:test.team2C.name]||0)*20;
        if(!best||score<best.score)best={m,slot,p,q,team1,team2,ld,score};
      });
      slots.forEach(slot=>{
        const q=m[slot];
        if(!over.includes(q))return;
        if(settings.teamMode&&q.team!==p.team)return;
        if(roundNames.has(p.name))return;
        const four=slots.map(k=>m[k]===q?p:m[k]);
        if(new Set(four.map(x=>x.name)).size<4)return;
        const rebuilt=formTeams(four,settings.teamMode,'any',99)||formTeams(four,settings.teamMode,'adjust',99);
        if(!rebuilt)return;
        if(_matchStructureErrorCount(rebuilt,settings)>0)return;
        if(settings._womenPriority&&(!_teamPairBalance([rebuilt.team1A,rebuilt.team1B],[rebuilt.team2C,rebuilt.team2D]).allowed||(m.type==='여복'&&(rebuilt.type!=='여복'||(q.womenDoublesPlayed||0)-1<Math.ceil((q.gamesPlayed-1)*.5)))))return;
        rebuilt.matchNumber=m.matchNumber;
        rebuilt.round=m.round;
        rebuilt.court=m.court;
        rebuilt.isFiller=m.isFiller;
        const others=[...historyMatches,...matches.filter((_,i)=>i!==mi)];
        const repeat=others.some(x=>exactKey(x)===exactKey(rebuilt));
        const score=(repeat?100000:0)+(rebuilt.levelDiff||0)*100+5;
        if(!best||score<best.score)best={m,rebuilt,p,q,score};
      });
    });
    if(!best)break;
    _rollbackPlayerRecords(best.m);
    if(best.rebuilt)Object.assign(best.m,best.rebuilt);
    else{
      best.m[best.slot]=best.p;
      best.m.team1Level=best.team1;
      best.m.team2Level=best.team2;
      best.m.levelDiff=Math.round(best.ld*10)/10;
    }
    updatePlayerRecords(best.m);
  }
  participants.forEach(p=>p.lastRoundPlayed=0);
  matches.forEach(m=>[m.team1A,m.team1B,m.team2C,m.team2D].forEach(p=>{
    p.lastRoundPlayed=Math.max(p.lastRoundPlayed||0,m.round);
  }));
}

/* 대진 품질 점수 (낮을수록 좋음) — 여러 후보 중 최고를 고르는 데 사용 */
function _bracketQualityScore(matches, participants, settings){
  const N=participants.length;
  let penalty=0;
  // ① 실력 균형
  const balance=_balanceQualityStats(matches,settings);
  penalty += balance.weightedPenalty;
  penalty += balance.cautionCount*250 + balance.hardCount*3000 + balance.severeCount*12000;
  penalty += balance.maxLD*120 + balance.avgLD*80;
  // 페어 격차 비대칭 — 감사(_qualityAssessment)와 같은 잣대를 후보 선택에도 걸어야
  // best-of-N 이 비대칭 적은 대진을 찾는다. 감사만 벌점하면 점수는 낮게 나오는데
  // 생성은 그대로인 어긋남이 생긴다 (2026-08-14 실측).
  matches.forEach(m=>{
    const g1=Math.abs(effLevel(m.team1A)-effLevel(m.team1B));
    const g2=Math.abs(effLevel(m.team2C)-effLevel(m.team2D));
    const sym=Math.abs(g1-g2);
    if(sym>BALANCE_PARTNER_GAP_SYMMETRY)penalty += 220 + (sym>=3?380:0);
  });
  penalty += balance.roundBiasMax*80 + balance.roundBiasTotal*20;
  penalty += matches.reduce((s,m)=>s+_matchGenderErrorCount(m),0)*10000;
  penalty += matches.reduce((s,m)=>s+_matchStructureErrorCount(m,settings),0)*10000;
  // ② 게임 수 보장 (미달 페널티 큼)
  const goal=(p)=>(p._goal!=null?p._goal:settings.gamesPerPlayer);
  // generateMatches/fillMissingGames가 완료 경기까지 포함한 누적 출전 수를 갱신한다.
  const gc={}; participants.forEach(p=>gc[p.name]=p.gamesPlayed||0);
  let under=0; participants.forEach(p=>{ if(gc[p.name]<goal(p)) under+=(goal(p)-gc[p.name]); });
  penalty += under*50;
  // ③ 대진 간격 (회피 가능한 연속만)
  let excess=0;
  const maxR=Math.max(...matches.map(m=>m.round));
  for(let r=2;r<=maxR;r++){
    const prev=new Set(matches.filter(m=>m.round===r-1).flatMap(m=>[m.team1A.name,m.team1B.name,m.team2C.name,m.team2D.name]));
    const cur=matches.filter(m=>m.round===r).flatMap(m=>[m.team1A.name,m.team1B.name,m.team2C.name,m.team2D.name]);
    let rc=0; cur.forEach(nm=>{if(prev.has(nm))rc++;});
    const rPlay=cur.length, rRest=N-prev.size, rMin=Math.max(0,rPlay-rRest);
    excess += Math.max(0, rc-rMin);
  }
  penalty += excess*8;
  // ④ 상대 다양성 (3회+, 4회+)
  const oc={},sameFourCounts={},exactMatchCounts={},partnerCounts={};
  matches.forEach(m=>{
    [[m.team1A,m.team1B],[m.team2C,m.team2D]].forEach(pair=>{
      if(pair[0].partnerName===pair[1].name||pair[1].partnerName===pair[0].name)return;
      const k=[pair[0].name,pair[1].name].sort().join('|');
      partnerCounts[k]=(partnerCounts[k]||0)+1;
    });
    const t1=[m.team1A.name,m.team1B.name],t2=[m.team2C.name,m.team2D.name];
    t1.forEach(a=>t2.forEach(b=>{const k=[a,b].sort().join('|');oc[k]=(oc[k]||0)+1;}));
    const s1=[...t1].sort();
    const s2=[...t2].sort();
    const four=[...s1,...s2].sort().join('|');
    const exact=[s1.join('|'),s2.join('|')].sort().join(' VS ');
    sameFourCounts[four]=(sameFourCounts[four]||0)+1;
    exactMatchCounts[exact]=(exactMatchCounts[exact]||0)+1;
  });
  const ov=Object.values(oc);
  penalty += ov.filter(c=>c===3).length*10 + ov.filter(c=>c>=4).length*100;
  const sameFourRepeats=Object.values(sameFourCounts).reduce((s,c)=>s+Math.max(0,c-1),0);
  const exactMatchRepeats=Object.values(exactMatchCounts).reduce((s,c)=>s+Math.max(0,c-1),0);
  const pcVals=Object.values(partnerCounts);
  const partnerExcess=pcVals.reduce((s,c)=>s+Math.max(0,c-1),0);
  const partner3Plus=pcVals.filter(c=>c>=3).length;
  penalty += exactMatchRepeats*1200 + sameFourRepeats*600 + Math.max(0,partnerExcess-sameFourRepeats*2)*260 + partner3Plus*700;
  // ⑤ 보완 게임 수
  penalty += matches.filter(m=>m.isFiller).length*15;
  // Balanced adjustment matches are normal participation, not a quality penalty.
  return penalty;
}

// 후보 선택 우선순위: 구조/출전 누락을 지킨 뒤 실력 균형을 먼저 보호한다.
function _candidateQualityKey(matches,participants,settings,baseScore){
  const goal=p=>p._goal!=null?p._goal:settings.gamesPerPlayer;
  // 재배정에서는 gamesPlayed에 이미 완료된 라운드 출전 수도 들어 있다.
  const games={};participants.forEach(p=>games[p.name]=p.gamesPlayed||0);
  const _slotStats=_participationSlotStats(participants,settings,games);
  const {underSlots,overSlots,avoidableUnderSlots,avoidableOverSlots}= _slotStats;
  const partnerCounts={},sameFourCounts={},exactMatchCounts={};
  const genderErr=matches.reduce((s,m)=>s+_matchGenderErrorCount(m),0);
  const structureErr=matches.reduce((s,m)=>s+_matchStructureErrorCount(m,settings),0);
  const balance=_balanceQualityStats(matches,settings);
  let excessConsec=0;
  const maxRound=matches.length?Math.max(...matches.map(m=>m.round)):0;
  for(let r=2;r<=maxRound;r++){
    const prev=new Set(matches.filter(m=>m.round===r-1).flatMap(m=>[m.team1A.name,m.team1B.name,m.team2C.name,m.team2D.name]));
    const cur=matches.filter(m=>m.round===r).flatMap(m=>[m.team1A.name,m.team1B.name,m.team2C.name,m.team2D.name]);
    const repeated=cur.filter(n=>prev.has(n));
    const unavoidable=Math.max(0,cur.length-(participants.length-prev.size));
    excessConsec+=Math.max(0,repeated.length-unavoidable);
  }
  matches.forEach(m=>{
    [[m.team1A,m.team1B],[m.team2C,m.team2D]].forEach(pair=>{
      // 사용자가 지정한 고정 파트너는 반복 감점에서 제외한다.
      if(pair[0].partnerName===pair[1].name||pair[1].partnerName===pair[0].name)return;
      const k=[pair[0].name,pair[1].name].sort().join('|');
      partnerCounts[k]=(partnerCounts[k]||0)+1;
    });
    const t1=[m.team1A.name,m.team1B.name].sort();
    const t2=[m.team2C.name,m.team2D.name].sort();
    const four=[...t1,...t2].sort().join('|');
    const exact=[t1.join('|'),t2.join('|')].sort().join(' VS ');
    sameFourCounts[four]=(sameFourCounts[four]||0)+1;
    exactMatchCounts[exact]=(exactMatchCounts[exact]||0)+1;
  });
  const pv=Object.values(partnerCounts);
  const partner3=pv.filter(c=>c===3).length;
  const partner4=pv.filter(c=>c>=4).length;
  const partnerExcess=pv.reduce((s,c)=>s+Math.max(0,c-1),0);
  const unavoidablePartnerExcess=_teamUnavoidablePartnerRepeats(matches,participants,settings);
  const avoidablePartnerExcess=Math.max(0,partnerExcess-unavoidablePartnerExcess);
  const sameFourRepeats=Object.values(sameFourCounts).reduce((s,c)=>s+Math.max(0,c-1),0);
  const exactMatchRepeats=Object.values(exactMatchCounts).reduce((s,c)=>s+Math.max(0,c-1),0);
  return [
    structureErr,
    genderErr,
    avoidableUnderSlots,
    balance.hardCount,
    exactMatchRepeats,
    balance.cautionCount,
    Math.round(balance.maxLD*10),
    Math.round(balance.avgLD*100),
    Math.round(balance.roundBiasMax*10),
    sameFourRepeats,
    partner4,
    partner3,
    avoidablePartnerExcess,
    excessConsec,
    avoidableOverSlots,
    underSlots,
    overSlots,
    0, // Format itself is not a quality defect.
    matches.filter(m=>m.isFiller).length,
    baseScore
  ];
}
function _isBetterQualityKey(next,best){
  if(!best)return true;
  for(let i=0;i<next.length;i++){
    if(next[i]!==best[i])return next[i]<best[i];
  }
  return false;
}

function _autoSearchTries(playerCount,hasNewJoiner=false){
  // 버튼을 여러 번 누르는 대신 한 번에 충분한 후보를 비교한다.
  // 인원이 많거나 중간 투입이 있으면 조합 편차가 커져 더 많이 탐색한다.
  if(hasNewJoiner)return playerCount>=28?120:90;
  if(playerCount>=30)return 120;
  if(playerCount>=24)return 90;
  return 50;
}

function _teamContinueInitialSearch(attempt,minimum,extraElapsed,staleAttempts){
  // Keep the previous search budget, then explore at least one extra batch.
  // Stop at a plateau, three batches, or three extra seconds (between candidates).
  if(attempt<minimum)return true;
  if(attempt>=minimum*3||extraElapsed>=3000)return false;
  return attempt<minimum*2||staleAttempts<minimum;
}

function _teamFinalQualityKey(matches,participants,settings,q=_qualityAssessment(matches,participants,settings)){
  // Never trade invalid games, missing appearances or severe imbalance for points.
  return [q.structureErr,q.genderErr,q.avoidableUnderSlots,q.balanceHardCount,
    q.balanceSevereCount,q.balanceCautionCount,q.avoidableOverSlots,q.asymSevereCount||0,
    Math.round(Math.max(0,(q.maxLD||0)-1)*10)/10,
    Math.max(0,(q.restWorstExcess||0)-1),
    -(q.total+2*q.sBalance),-q.sBalance,-q.total,
    q.avoidablePartnerExcess,q.excessConsec];
}

function _teamKeepFinalist(finalists,candidate,settings,initial=false){
  const q=_qualityAssessment(candidate.matches,candidate.participants,settings);
  if(initial&&settings.teamMode&&globalThis.KokTeamCompetition&&!settings._legacyCompetition&&![7,8].includes(settings._qualityScoreVersion)){
    // The legacy gender-parity allowance must never hide a missing appearance.
    // Preserve the ordinary fallback until the first complete bracket exists.
    const eligible=!q.safetyIssues.length&&!q.underSlots&&!q.avoidableOverSlots;
    candidate.eligible=eligible;
    if(finalists.length&&eligible!==finalists[0].eligible){
      if(!eligible)return;
      finalists.length=0;
    }
  }
  candidate.key=_teamFinalQualityKey(candidate.matches,candidate.participants,settings,q);
  const signature=candidate.matches.map(m=>[m.round,m.court,m.team1A.name,m.team1B.name,m.team2C.name,m.team2D.name].join('|')).join(';');
  if(finalists.some(c=>c.signature===signature))return;
  candidate.signature=signature;
  finalists.push(candidate);
  finalists.sort((a,b)=>_isBetterQualityKey(a.key,b.key)?-1:_isBetterQualityKey(b.key,a.key)?1:0);
  finalists.length=Math.min(finalists.length,4);
}

// Extra search time varies by device. Try a repaired copy during the
// guaranteed first pass as well, keeping the original as a fallback.
function _teamConsiderParticipationRepair(finalists,candidate,settings){
  if(candidate.eligible!==false||!candidate.participants.some(p=>p.gamesPlayed<(p._goal??settings.gamesPerPlayer)))return;
  if(candidate.participants.some(p=>p.partnerName||p.special)||
    candidate.matches.some(m=>m.fixed||m.locked||m.isLocked||m.event||m.isEvent||m.pinned||m.win||m.startAt||m.winAt||m.voided))return;
  const copy=_teamCopyFinalCandidate(candidate);
  _repairParticipation(copy.matches,copy.participants,settings);
  if(copy.participants.some(p=>p.gamesPlayed<(p._goal??settings.gamesPerPlayer)))return;
  _teamKeepFinalist(finalists,copy,settings,true);
}
function _teamOptimizeFinalists(finalists,settings,checkpoint=null){
  let best=null;
  for(const candidate of finalists){
    if(checkpoint)checkpoint(candidate);
    _teamRefineRoundPairs(candidate,settings);
    if(checkpoint)checkpoint(candidate);
    candidate.key=_teamFinalQualityKey(candidate.matches,candidate.participants,settings);
    const slots=candidate.matches.map(m=>({round:m.round,court:m.court}));
    _optimizeFutureRounds(candidate.matches,settings);
    if(checkpoint)checkpoint(candidate);
    const key=_teamFinalQualityKey(candidate.matches,candidate.participants,settings);
    if(_isBetterQualityKey(key,candidate.key))candidate.key=key;
    else candidate.matches.forEach((m,i)=>Object.assign(m,slots[i]));
    if(!best||_isBetterQualityKey(candidate.key,best.key))best=candidate;
  }
  if(best){
    _teamImproveIndividualBalance(best,settings);
    if(checkpoint)checkpoint(best);
    _teamImproveRepeatBalance(best,settings);
    if(checkpoint)checkpoint(best);
    best.participants.forEach(p=>p.lastRoundPlayed=0);
    best.matches.forEach(m=>[m.team1A,m.team1B,m.team2C,m.team2D].forEach(p=>{
      p.lastRoundPlayed=Math.max(p.lastRoundPlayed||0,m.round);
    }));
  }
  return _teamChooseCompetitionCandidate(best,finalists,settings);
}

// New brackets only: existing posted/completed games are never replanned here.
function _teamWomenPriorityChoice(base,players,settings,totalMatches,checkpoint=null){
  const policy=globalThis.KokWomenDoubles;
  if(!settings.teamMode||!policy)return base;
  const female=players.filter(p=>p.gender==='F');
  if(['청팀','홍팀'].some(t=>female.filter(p=>p.team===t).length<2))return base;
  const adapter={_qualityAssessment,_teamCompetitionEvaluation,_teamPairBalance,effLevel,KokTeamCompetition:globalThis.KokTeamCompetition};
  const prioritySettings={...settings,_womenPriority:true,_womenReservationPlan:policy.plan(players.map(p=>({...p,_goal:settings.gamesPerPlayer})),settings,_teamPairBalance,effLevel)};
  if(!prioritySettings._womenReservationPlan.matches.length)return base;
  let best=base,bestCoverage=policy.status(base.matches,base.participants,settings).covered;
  for(let attempt=0;attempt<(settings._closePriority?2:4);attempt++){
    const participants=players.map(p=>({...p,_goal:settings.gamesPerPlayer,gamesPlayed:0,lastRoundPlayed:0,womenDoublesPlayed:0,menDoublesPlayed:0,mixedDoublesPlayed:0,adjustmentPlayed:0,partnerCount:{},opponentCount:{}}));
    const matches=generateMatches(participants,prioritySettings,totalMatches);
    fillMissingGames(participants,prioritySettings,matches,totalMatches);
    _repairParticipation(matches,participants,prioritySettings);compactSchedule(matches,prioritySettings);
    const candidate={matches,participants};
    const snapshot=matches.map(m=>({...m}));
    _teamOptimizeFinalists([candidate],prioritySettings,checkpoint);
    if(!policy.preserves(snapshot,matches,participants,settings)){matches.splice(0,matches.length,...snapshot);}
    if(!policy.safe(adapter,base,candidate,settings))continue;
    if(checkpoint)checkpoint(candidate);
    const reserved=matches.map(m=>({...m}));
    const before=_teamCompetitionEvaluation(candidate,settings),beforeRest=_qualityAssessment(matches,participants,settings).excessConsec;
    policy.optimize(adapter,candidate,settings,{joint:true,...(settings._closePriority?{passes:2,budget:24}:{})});
    if(checkpoint)checkpoint(candidate);
    const after=_teamCompetitionEvaluation(candidate,settings);
    if(!policy.safe(adapter,base,candidate,settings)||!policy.preserves(reserved,matches,participants,settings)||after.score.total<before.score.total||after.score.diagnostics.meanAdjustedGap>before.score.diagnostics.meanAdjustedGap+1e-9||_qualityAssessment(matches,participants,settings).excessConsec>beforeRest)matches.splice(0,matches.length,...reserved);
    const coverage=policy.status(matches,participants,settings).covered;
    if(coverage>bestCoverage||(coverage===bestCoverage&&_teamCompetitionEvaluation(candidate,settings).score.total>_teamCompetitionEvaluation(best,settings).score.total)){best=candidate;bestCoverage=coverage;}
  }
  // Rebuild counters after swaps; future edits must use the selected bracket.
  const history=_buildHistoryFromMatches(best.matches);
  best.participants.forEach(p=>{p.gamesPlayed=0;p.lastRoundPlayed=0;p.womenDoublesPlayed=0;p.menDoublesPlayed=0;p.mixedDoublesPlayed=0;p.adjustmentPlayed=0;p._womenReserved=0;p.partnerCount=history[p.name]?.partnerCount||{};p.opponentCount=history[p.name]?.opponentCount||{};});
  best.matches.forEach(m=>[m.team1A,m.team1B,m.team2C,m.team2D].forEach(p=>{p.gamesPlayed++;p.lastRoundPlayed=Math.max(p.lastRoundPlayed,m.round);const k=m.type==='여복'?'womenDoublesPlayed':m.type==='남복'?'menDoublesPlayed':m.type==='혼복'?'mixedDoublesPlayed':'adjustmentPlayed';p[k]++;}));
  return best;
}

// Checkpoints own their players, counters and match metadata. Later legacy
// refinements must not mutate a retained alternative through shared references.
function _teamCopyFinalCandidate(candidate){
  const participants=candidate.participants.map(p=>({...p,partnerCount:{},opponentCount:{}}));
  const by=new Map(participants.map(p=>[p.name,p])),fields=['team1A','team1B','team2C','team2D'];
  const matches=candidate.matches.map(m=>{
    const copy={...m};fields.forEach(k=>copy[k]=by.get(m[k].name));
    copy.team1Level=effLevel(copy.team1A)+effLevel(copy.team1B);
    copy.team2Level=effLevel(copy.team2C)+effLevel(copy.team2D);
    copy.levelDiff=Math.round(Math.abs(copy.team1Level-copy.team2Level)*10)/10;
    return copy;
  });
  const history=_buildHistoryFromMatches(matches);
  participants.forEach(p=>{
    const games=matches.filter(m=>fields.some(k=>m[k].name===p.name));
    p.gamesPlayed=games.length;p.lastRoundPlayed=Math.max(0,...games.map(m=>m.round));
    p.womenDoublesPlayed=games.filter(m=>m.type==='여복').length;
    p.menDoublesPlayed=games.filter(m=>m.type==='남복').length;
    p.mixedDoublesPlayed=games.filter(m=>m.type==='혼복').length;
    p.adjustmentPlayed=games.filter(m=>m.type==='보정').length;p._womenReserved=0;
    p.partnerCount=history[p.name]?.partnerCount||{};p.opponentCount=history[p.name]?.opponentCount||{};
  });
  const copy={...candidate,participants,matches};
  if(candidate.womenRecoveryOrigin)copy.womenRecoveryOrigin=_teamCopyFinalCandidate({participants:candidate.womenRecoveryOrigin.participants,matches:candidate.womenRecoveryOrigin.matches,settings:candidate.womenRecoveryOrigin.settings?{...candidate.womenRecoveryOrigin.settings}:undefined});
  return copy;
}
function _teamFinalAppearanceBurden(candidate){
  const rounds=new Map(candidate.participants.map(p=>[p.name,[]]));
  candidate.matches.forEach(m=>[m.team1A,m.team1B,m.team2C,m.team2D].forEach(p=>rounds.get(p.name).push(m.round)));
  return new Map([...rounds].map(([name,rs])=>{
    rs.sort((a,b)=>a-b);let run=0,longest=0,idle=0;
    rs.forEach((r,i)=>{run=i&&r===rs[i-1]+1?run+1:1;longest=Math.max(longest,run);if(i)idle=Math.max(idle,r-rs[i-1]-1);});
    return [name,{games:rs.length,longest,idle}];
  }));
}
function _teamFinalCandidateSafe(base,next,settings,before,after){
  const policy=globalThis.KokTeamCompetition,women=globalThis.KokWomenDoubles;
  if(!after.score.eligible||policy.reviewContext(base.participants,settings)!==policy.reviewContext(next.participants,settings)
    ||!women.safe({_qualityAssessment},base,next,settings)||!_teamWomenTargetsPreserved(base,next,settings)
    ||!policy.protects(before.legacy,after.legacy,before.score,after.score,base.matches,next.matches))return false;
  const a=_teamFinalAppearanceBurden(base),b=_teamFinalAppearanceBurden(next);
  return [...a].every(([name,p])=>{const q=b.get(name);return q&&q.games===p.games&&q.longest<=p.longest&&q.idle<=p.idle;});
}
// Bounded individual moves for a new complete schedule. The original finished
// fallback stays the safety origin, so several moves cannot accumulate losses.
function _teamRefineFinalIndividuals(candidate,settings,origin=candidate,{passes=4,budget=128}={}){
  const policy=globalThis.KokTeamCompetition,initial=_teamCompetitionEvaluation(origin,settings);
  if(!initial?.score.eligible||candidate.matches.length>64||candidate.participants.length>64
    ||candidate.matches.some(m=>m.win||m.voided))return candidate;
  const fields=['team1A','team1B','team2C','team2D'];
  let best=candidate,current=_teamCompetitionEvaluation(best,settings);
  for(let pass=0;pass<Math.max(0,Math.min(4,passes));pass++){
    const proposals=[];
    for(let i=0;i<best.matches.length;i++)for(let j=i+1;j<best.matches.length;j++){
      const a=best.matches[i],b=best.matches[j];
      if(a.locked||b.locked)continue;
      if(a.round!==b.round||fields.some(k=>a[k].partnerName||b[k].partnerName))continue;
      for(const fa of fields)for(const fb of fields){
        const p=a[fa],q=b[fb];if(p.name===q.name||p.team!==q.team||p.gender!==q.gender)continue;
        const na={...a,[fa]:q},nb={...b,[fb]:p};
        if(![na,nb].every(m=>_teamPairBalance([m.team1A,m.team1B],[m.team2C,m.team2D]).allowed))continue;
        [na,nb].forEach(m=>{m.team1Level=effLevel(m.team1A)+effLevel(m.team1B);m.team2Level=effLevel(m.team2C)+effLevel(m.team2D);m.levelDiff=Math.round(Math.abs(m.team1Level-m.team2Level)*10)/10;});
        const matches=best.matches.map((m,k)=>k===i?na:k===j?nb:m);
        // Cheap closeness order only; every retained proposal is evaluated with
        // its actual attendance/rest/repetition metrics before it can win.
        const score=policy.assess(current.legacy,matches,best.participants,settings,effLevel,_teamBalanceDiff);
        if(_isBetterQualityKey(policy.rankKey(current.score),policy.rankKey(score)))continue;
        proposals.push({candidate:{participants:best.participants,matches},score});
      }
    }
    proposals.sort((a,b)=>_isBetterQualityKey(policy.rankKey(a.score),policy.rankKey(b.score))?-1:_isBetterQualityKey(policy.rankKey(b.score),policy.rankKey(a.score))?1:0);
    let chosen=null,chosenScore=current;
    for(const proposal of proposals.slice(0,Math.max(0,Math.min(128,budget)))){
      const next=_teamCompetitionEvaluation(proposal.candidate,settings);
      if(!_isBetterQualityKey(policy.rankKey(next.score),policy.rankKey(chosenScore.score))
        ||!_teamFinalCandidateSafe(origin,proposal.candidate,settings,initial,next))continue;
      chosen=proposal.candidate;chosenScore=next;
    }
    if(!chosen)break;
    best=chosen;current=chosenScore;
  }
  return best===candidate?candidate:_teamCopyFinalCandidate(best);
}
function _teamPreserveFinalBest(fallback,checkpoints,settings){
  const policy=globalThis.KokTeamCompetition,initial=_teamCompetitionEvaluation(fallback,settings);
  if(!initial?.score.eligible||fallback.matches.some(m=>m.win||m.voided))return fallback;
  let best=fallback,score=initial;
  const seen=new Set([policy.scheduleKey(fallback.matches)]);
  for(const candidate of checkpoints){
    const signature=policy.scheduleKey(candidate.matches);if(seen.has(signature))continue;seen.add(signature);
    const next=_teamCompetitionEvaluation(candidate,settings);
    if(_isBetterQualityKey(policy.rankKey(next.score),policy.rankKey(score.score))
      &&_teamFinalCandidateSafe(fallback,candidate,settings,initial,next)){best=candidate;score=next;}
  }
  return _teamRefineFinalIndividuals(best,settings,fallback);
}

// A team comparison hands its exact winning bracket to generation. Never throw
// that evidence away and replace it with an unrelated random schedule.
function _teamValidatePreferredCandidate(candidate,players,settings,{allowIncomplete=false}={}){
  const policy=globalThis.KokTeamCompetition;
  const current=new Map(players.map(p=>[p.name,p]));
  if(!candidate?.matches?.length||candidate.matches.some(m=>m.win||m.voided)
    ||policy.reviewContext(candidate.participants,settings)!==policy.reviewContext(players,settings)
    ||candidate.participants.some(p=>['memberId','clubId'].some(k=>p[k]&&current.get(p.name)?.[k]&&p[k]!==current.get(p.name)[k]))
    ||(candidate.settings&&['courts','gamesPerPlayer','teamMode'].some(k=>candidate.settings[k]!==settings[k]))){
    throw new Error('검토한 대진과 현재 참가자·팀·설정이 다릅니다. 다시 시도해 주세요.');
  }
  // Match quality does not depend on membership/official flags. Reconnect the
  // exact selected slots to the latest authoritative UI profiles, never revive
  // stale identities, guest flags or delegated roles from the compared bracket.
  const copy=_teamCopyFinalCandidate({...candidate,participants:players.map(p=>({...p,_goal:p._goal??settings.gamesPerPlayer}))});
  if(!allowIncomplete&&!_teamCompetitionEvaluation(copy,settings).score.eligible)throw new Error('검토한 대진의 필수 조건을 확인해 주세요.');
  return copy;
}
function _teamPolishComparedBracket(candidate,settings,origin){
  const polished=_teamRefineFinalIndividuals(candidate,settings);
  if(polished===candidate)return candidate;
  const after=_teamCompetitionEvaluation(polished,settings);
  if(after.score.total<_teamCompetitionEvaluation(candidate,settings).score.total)return candidate;
  if(origin?.matches?.length&&origin.settings?.teamMode!==false
    &&(!origin.settings||['courts','gamesPerPlayer'].every(k=>origin.settings[k]===settings[k]))){
    const rosterKey=ps=>KokTeamCompetition.reviewContext(ps.map(p=>({...p,team:''})),settings);
    if(rosterKey(origin.participants)!==rosterKey(candidate.participants))return polished;
    const before=_teamCompetitionEvaluation(origin,settings);
    if(!_teamAllocationCandidateSafe(origin,polished,settings,before,after))return candidate;
  }
  return polished;
}
// A fresh draw can recover missing doubles within the existing 0.05 mean
// margin, never at the cost of a bigger worst mismatch or a warning.
// Reassignment always uses the stricter, player-by-player saved-draw guard.
function _teamFirstRotationSafe(base,next,settings,before,after){
  const a=before.score.diagnostics,b=after.score.diagnostics;
  const c=a.closeSensitivity[1],d=b.closeSensitivity[1];
  if(!(b.womenPreference?.zero<a.womenPreference?.zero)||!after.score.eligible||
    after.score.components.games<before.score.components.games||
    b.maxAdjustedGap>Math.min(1.5,a.maxAdjustedGap)+1e-9||b.meanAdjustedGap>a.meanAdjustedGap+.05+1e-9||
    Math.abs(b.netPerGame)>Math.abs(a.netPerGame)+1e-9||
    d.close<c.close-2||Math.abs(d.blue-d.white)>Math.abs(c.blue-c.white)+2)return false;
  if(['balanceCautionCount','avoidablePartnerExcess','restWorstExcess','excessConsec','avoidableSameFour','avoidableExact']
    .some(k=>(after.legacy[k]||0)>(before.legacy[k]||0)))return false;
  return globalThis.KokWomenDoubles.safe({_qualityAssessment},base,next,settings)&&_teamWomenTargetsPreserved(base,next,settings);
}
function _teamConstrainedCandidates(players,settings,pins,candidates){
  const constraints=globalThis.TeamConstraints,policy=globalThis.KokTeamCompetition;
  const seen=new Set(),ranked=[];let examined=0;
  function consider(candidate){
    if(!candidate||!constraints.mark(candidate.matches,pins))return;
    const copy=_teamCopyFinalCandidate(candidate);
    const score=_teamCompetitionEvaluation(copy,settings).score;
    if(score.eligible)ranked.push({copy,score});
  }
  const wave=globalThis.TeamRotation.optimize(players,settings,pins,{skill:effLevel,evaluate:c=>{
    examined++;
    const q=_teamCompetitionEvaluation(_teamCopyFinalCandidate(c),settings).score;
    return q.eligible?q.total:-Infinity;
  }});
  if(wave)consider(wave);
  if(pins.length)for(const candidate of candidates){
    const key=policy.scheduleKey(candidate.matches);
    if(seen.has(key))continue;
    seen.add(key);examined++;
    const repaired=constraints.repair(candidate,pins,settings);
    if(repaired)consider(repaired);
  }
  ranked.sort((a,b)=>{
    const ka=policy.rankKey(a.score),kb=policy.rankKey(b.score);
    return _isBetterQualityKey(ka,kb)?-1:_isBetterQualityKey(kb,ka)?1:0;
  });
  return {choices:ranked.map(row=>row.copy),examined};
}
function _teamChooseReshuffleCandidate(base,candidates,settings){
  const locks=globalThis.TeamConstraints,pins=locks?.collect(base.matches)||[];
  const policy=globalThis.KokTeamCompetition,initial=_teamCompetitionEvaluation(base,settings);
  let best=base,bestScore=initial.score;
  const refined=_teamRefineFinalIndividuals(base,settings);
  for(const candidate of [refined,...candidates]){
    if(pins.length&&!locks.holds(candidate.matches,pins))continue;
    const next=_teamCompetitionEvaluation(candidate,settings);
    if(!next.score.eligible||!_isBetterQualityKey(policy.rankKey(next.score),policy.rankKey(bestScore)))continue;
    if(initial.score.eligible&&next.score.total<initial.score.total)continue;
    if(initial.score.eligible){
      if(!_teamFinalCandidateSafe(base,candidate,settings,initial,next))continue;
    }else if(policy.reviewContext(base.participants,settings)!==policy.reviewContext(candidate.participants,settings)
      ||!_teamAllocationCandidateSafe(base,candidate,settings,initial,next))continue;
    best=candidate;bestScore=next.score;
  }
  // Carry the first recovery baseline across repeated clicks and reloads.
  // The ordinary refinement guard stays strict; only this bounded preference
  // recovery may exchange a small closeness cost for women's first game.
  const origin=base.womenRecoveryOrigin||(initial.score.eligible?base:best);
  let recovered=best;
  // Refinement can close off a women's quartet. Retain recovery from the
  // unrefined input as well, using the same original bounds for both routes.
  for(const input of best===base?[base]:[base,best]){
    const next=_teamRecoverMissingWomen(input,settings,{origin});
    if(pins.length&&!locks.holds(next.matches,pins))continue;
    if(_teamCompetitionEvaluation(next,settings).score.total<_teamCompetitionEvaluation(recovered,settings).score.total)continue;
    if(_isBetterQualityKey(policy.rankKey(_teamCompetitionEvaluation(next,settings).score),policy.rankKey(_teamCompetitionEvaluation(recovered,settings).score)))recovered=next;
  }
  // Never inherit a newly generated candidate's more permissive anchor.
  return {...recovered,womenRecoveryOrigin:_teamCopyFinalCandidate({participants:origin.participants,matches:origin.matches,settings:{courts:settings.courts,gamesPerPlayer:settings.gamesPerPlayer,teamMode:settings.teamMode}})};
}

function _teamRecoverMissingWomen(candidate,settings,options={}){
  if(!settings.teamMode||!globalThis.KokWomenDoubles?.recover
    ||_teamCompetitionEvaluation(candidate,settings).score.version<10)return candidate;
  const result=KokWomenDoubles.recover({_teamCopyFinalCandidate,_teamCompetitionEvaluation,_teamPairBalance,
    effLevel,KokTeamCompetition:globalThis.KokTeamCompetition,KokWomenDoubles:globalThis.KokWomenDoubles},candidate,settings,options);
  return result.candidate;
}

function _teamCompetitionEvaluation(candidate,settings){
  const policy=globalThis.KokTeamCompetition;
  if(!policy||!settings.teamMode)return null;
  const legacy=_qualityAssessment(candidate.matches,candidate.participants,settings);
  if(!legacy)return null;
  return {legacy,score:policy.assess(legacy,candidate.matches,candidate.participants,settings,effLevel,_teamBalanceDiff)};
}
function _teamBuildConditionalReview(selected,candidates,settings,examined){
  const policy=globalThis.KokTeamCompetition;if(!policy||!settings.teamMode)return null;
  const context=policy.reviewContext(selected.participants,settings),seen=new Set(),references=[];
  const locks=globalThis.TeamConstraints,pins=locks?.collect(selected.matches)||[];
  // Compare the already deployed conditional-quota policy too, rather than
  // silently treating the current half-share as an immutable hard constraint.
  const flex=pins.length?{accepted:false}:globalThis.KokWomenDoubles.relax({_qualityAssessment,_teamCompetitionEvaluation,_teamPairBalance,
    effLevel,_isBetterQualityKey,KokTeamCompetition:policy,KokWomenDoubles:globalThis.KokWomenDoubles},selected,settings);
  const repair=pins.length?{accepted:false}:_teamRepairBalanceFirst(selected,settings);
  const flexibleKey=flex.accepted?policy.scheduleKey(flex.candidate.matches):null;
  for(const candidate of [selected,...candidates,...(flex.accepted?[flex.candidate]:[]),...(repair.accepted?[repair.candidate]:[])]){
    if(pins.length&&!locks.holds(candidate.matches,pins))continue;
    if(policy.reviewContext(candidate.participants,settings)!==context)continue;
    const signature=policy.scheduleKey(candidate.matches),independentKey=policy.comparisonKey(candidate.matches);if(seen.has(independentKey))continue;
    const q=_teamCompetitionEvaluation(candidate,settings),base=_teamCompetitionEvaluation(selected,settings);
    if(!q.score.eligible||q.legacy.overSlots>base.legacy.overSlots||q.legacy.structureErr||q.legacy.genderErr
      ||Math.max(...candidate.matches.map(m=>m.round))>Math.max(...selected.matches.map(m=>m.round))
      ||(! _teamWomenTargetsPreserved(selected,candidate,settings)&&signature!==flexibleKey))continue;
    seen.add(independentKey);references.push({signature,score:q.score});
  }
  return {version:5,context,selectedSignature:policy.scheduleKey(selected.matches),references,examined:examined+(flex.accepted?1:0)+(repair.accepted?1:0),repairAvailable:repair.accepted?{maxBefore:_teamCompetitionEvaluation(selected,settings).score.diagnostics.maxAdjustedGap,maxAfter:_teamCompetitionEvaluation(repair.candidate,settings).score.diagnostics.maxAdjustedGap}:null,conditionalRelaxationCompared:!!flex.accepted,baseline:'1회 자동편성 및 다회 탐색 전체 후보',actualManualCompared:false};
}
function _teamDecisionPhase(){
  if(_teamFinishedAt)return 'finished';
  if(_liveMatchStartedAt||currentMatches.some((_,i)=>_isMatchDone(i)))return 'live';
  return _liveOn?'published':'draft';
}
function teamReviewCurrentBracket(){
  if(!currentMatches.length||!currentSettings.teamMode)return;
  if(_teamDecisionPhase()!=='draft'){showWarn('후보 비교는 팀전 시작 전에 진행할 수 있습니다.');return;}
  if(![3,4].includes(currentSettings.gamesPerPlayer)||currentParticipants.length>40){showWarn('현재 편성 비교는 인당 3~4게임·40명 이하 팀전을 지원합니다.');return;}
  document.getElementById('loadingOverlay').classList.add('on');
  setTimeout(()=>{
    const previous=Math.random;
    try{
      const blue=currentParticipants.filter(p=>p.team==='청팀'),white=currentParticipants.filter(p=>p.team==='홍팀'),refs=[];
      for(const seed of [71,227,991,2027,4093,8191]){
        let state=seed;Math.random=()=>((state=(Math.imul(state,1664525)+1013904223)>>>0)/4294967296);
        const candidate=_teamAllocationBracket(blue,white,currentSettings);
        if(candidate){
          const count=_participationSlotStats(currentParticipants,currentSettings,{}).minimumMatches;
          const local=[];
          const final=_teamSelectFinalBracket([candidate],currentParticipants,{...currentSettings},count,{review:local});
          const pins=globalThis.TeamConstraints?.collect(currentMatches)||[];
          if(pins.length){
            const repaired=globalThis.TeamConstraints.repair(final,pins,currentSettings);
            if(repaired)refs.push(_teamCopyFinalCandidate(repaired));
          }else refs.push(final,...local);
        }
      }
      currentSettings.conditionalReview=_teamBuildConditionalReview({matches:currentMatches,participants:currentParticipants},refs,currentSettings,refs.length);
      renderQualityDashboard(currentMatches,currentParticipants,currentSettings);saveState();
    }catch(err){showErr('편성 비교에 실패했습니다. 기존 대진은 유지됩니다.');console.error(err);}
    finally{Math.random=previous;document.getElementById('loadingOverlay').classList.remove('on');}
  },20);
}
function _teamWomenConstraintExplanation(players){
  const pools=['청팀','홍팀'].map(t=>players.filter(p=>p.team===t&&p.gender==='F'));
  if(!pools.flat().length)return '';
  if(pools.some(p=>p.length<2))return '현재 확정팀 중 여성 2명 미만인 팀이 있어 여복을 만들 수 없습니다. 팀 재편성은 별도 선택입니다.';
  const pairs=ps=>ps.flatMap((p,i)=>ps.slice(i+1).filter(q=>(!p.partnerName||p.partnerName===q.name)&&(!q.partnerName||q.partnerName===p.name)).map(q=>[p,q]));
  const a=pairs(pools[0]),b=pairs(pools[1]);if(a.length*b.length>4096)return '여복 조합의 전체 가능 범위는 아직 검증하지 않았습니다.';
  let safe=0,close=0;
  for(const x of a)for(const y of b){const q=_teamPairBalance(x,y);if(q.allowed){safe++;if(KokTeamCompetition.marginSide(q.adjustedDiff)==='close')close++;}}
  return safe?(close?`현재 확정팀의 허용 여복 ${safe}조합 중 접전 ${close}조합입니다. 반복·라운드까지 동시에 만족하는 횟수는 별도 제약입니다.`:`현재 확정팀의 허용 여복 ${safe}조합을 모두 확인했지만 접전 조합은 없습니다. 여복 격차는 팀 구성의 한계이며, 팀 재편성은 별도 선택입니다.`):'현재 확정팀·고정 파트너 조건에서 허용되는 여복 조합이 없습니다. 구성원 전체에서 불가능하다는 뜻은 아닙니다.';
}
function _teamConditionalAssessment(matches,participants,settings){
  const evidence=settings.conditionalReview,policy=globalThis.KokTeamCompetition;
  if(matches.some(m=>m.voided))return {verified:false,reason:'미실시 경기로 유효 대진이 달라졌습니다.'};
  if(!evidence||!policy||evidence.version!==5||evidence.context!==policy.reviewContext(participants,settings))return {verified:false,reason:'현재 구성원·설정·점수 기준으로 비교한 기록이 없습니다.'};
  if(evidence.selectedSignature!==policy.scheduleKey(matches))return {verified:false,reason:'선수 또는 대진이 바뀌어 이전 비교 기록을 사용할 수 없습니다.'};
  const current=_teamCompetitionEvaluation({matches,participants},settings).score;
  const references=Array.isArray(evidence.references)?evidence.references:[];
  const bySignature=new Map(references.filter(r=>r?.signature&&r.score).map(r=>[r.signature,r.score]));
  const includesCurrent=bySignature.has(evidence.selectedSignature);
  if(includesCurrent)bySignature.set(evidence.selectedSignature,current);
  const result=policy.compareCandidates(current,includesCurrent?[...bySignature.values()]:[]);
  const repair=evidence.repairAvailable;
  const repairAvailable=Number.isFinite(repair?.maxBefore)&&Number.isFinite(repair?.maxAfter)&&repair.maxAfter<repair.maxBefore?repair:null;
  return {...result,examined:Number.isInteger(evidence.examined)?evidence.examined:bySignature.size,actualManualCompared:false,repairAvailable,conditionalRelaxationCompared:!!evidence.conditionalRelaxationCompared,constraintExplanation:_teamWomenConstraintExplanation(participants)};
}
function _teamWomenTargetsPreserved(base,next,settings){
  const women=globalThis.KokWomenDoubles;
  if(!women.preserves(base.matches,next.matches,base.participants,settings))return false;
  const before=women.status(base.matches,base.participants,settings).rows;
  const after=new Map(women.status(next.matches,next.participants,settings).rows.map(p=>[p.name,p]));
  // An extra fifth game raises the woman's half-share goal from two to three.
  return before.every(p=>p.women<p.target||((after.get(p.name)?.women??0)>=(after.get(p.name)?.target??Infinity)));
}
function _teamSelectFinalBracket(finalists,players,settings,totalMatches,{joint=false,review=null}={}){
  if(!settings.teamMode||!globalThis.KokTeamCompetition){
    const base=_teamOptimizeFinalists(finalists,settings);
    return _teamWomenPriorityChoice(base,players,settings,totalMatches);
  }
  // Preserve the complete previous result, including women's reservations.
  // Copies must keep match/player identity without sharing mutable counters.
  const copy=()=>finalists.map(candidate=>{
    const participants=candidate.participants.map(p=>({...p,partnerCount:{...p.partnerCount},opponentCount:{...p.opponentCount}}));
    const by=new Map(participants.map(p=>[p.name,p]));
    return {...candidate,participants,matches:candidate.matches.map(m=>({...m,
      team1A:by.get(m.team1A.name),team1B:by.get(m.team1B.name),team2C:by.get(m.team2C.name),team2D:by.get(m.team2D.name)}))};
  });
  const checkpoints=[],checkpoint=candidate=>{if(candidate?.matches.length)checkpoints.push(_teamCopyFinalCandidate(candidate));};
  const legacySettings={...settings,_legacyCompetition:true};
  const baseline=_teamWomenPriorityChoice(_teamOptimizeFinalists(copy(),legacySettings,checkpoint),players,legacySettings,totalMatches,checkpoint);
  const cloneBaseline=()=>{
    const participants=baseline.participants.map(p=>({...p,partnerCount:{...p.partnerCount},opponentCount:{...p.opponentCount}})),by=new Map(participants.map(p=>[p.name,p]));
    return {participants,matches:baseline.matches.map(m=>({...m,team1A:by.get(m.team1A.name),team1B:by.get(m.team1B.name),team2C:by.get(m.team2C.name),team2D:by.get(m.team2D.name)}))};
  };
  const local=cloneBaseline();_teamRefineCloseOpponents(local,settings);
  const planned=joint?_teamWomenPriorityChoice(cloneBaseline(),players,{...settings,_closePriority:true},totalMatches,checkpoint):null;
  if(planned)_teamRefineCloseOpponents(planned,settings);
  const policy=globalThis.KokTeamCompetition,women=globalThis.KokWomenDoubles;
  const b=_teamCompetitionEvaluation(baseline,settings);let best=baseline,bestScore=b.score;
  for(const candidate of [local,...(planned?[planned]:[])]){
    const n=_teamCompetitionEvaluation(candidate,settings);
    if(!women.safe({_qualityAssessment},baseline,candidate,settings)||!_teamWomenTargetsPreserved(baseline,candidate,settings)||!policy.protects(b.legacy,n.legacy,b.score,n.score,baseline.matches,candidate.matches))continue;
    if(_isBetterQualityKey(policy.rankKey(n.score),policy.rankKey(bestScore))){best=candidate;bestScore=n.score;}
  }
  if(review)review.push(baseline,local,...(planned?[planned]:[]));
  // First retain the half-share result. Relax only after a complete schedule
  // comparison passes its stricter closeness, individual rest and repeat guard.
  const relaxed=women.relax({_qualityAssessment,_teamCompetitionEvaluation,_teamPairBalance,
    effLevel,_isBetterQualityKey,KokTeamCompetition:policy,KokWomenDoubles:women},best,settings);
  if(relaxed.accepted&&(bestScore.version<10||_isBetterQualityKey(policy.rankKey(_teamCompetitionEvaluation(relaxed.candidate,settings).score),policy.rankKey(_teamCompetitionEvaluation(best,settings).score)))){
    best=relaxed.candidate;
    const history=_buildHistoryFromMatches(best.matches);
    best.participants.forEach(p=>{p.gamesPlayed=0;p.lastRoundPlayed=0;p.womenDoublesPlayed=0;p.menDoublesPlayed=0;p.mixedDoublesPlayed=0;p.adjustmentPlayed=0;p._womenReserved=0;p.partnerCount=history[p.name]?.partnerCount||{};p.opponentCount=history[p.name]?.opponentCount||{};});
    best.matches.forEach(m=>[m.team1A,m.team1B,m.team2C,m.team2D].forEach(p=>{p.gamesPlayed++;p.lastRoundPlayed=Math.max(p.lastRoundPlayed,m.round);p[m.type==='여복'?'womenDoublesPlayed':m.type==='남복'?'menDoublesPlayed':m.type==='혼복'?'mixedDoublesPlayed':'adjustmentPlayed']++;}));
  }
  const repaired=_teamRepairBalanceFirst(best,settings);
  if(repaired.accepted){if(review)review.push(best);best=repaired.candidate;}
  // Keep the exact deployed final result as fallback. Recording helper-boundary
  // checkpoints does not change the legacy calls, seeds or candidate budget.
  if(review)review.push(best,...checkpoints);
  const preserved=_teamPreserveFinalBest(best,checkpoints,settings);
  // Start a new three-game recovery from the complete result that would
  // actually be shown. A discarded checkpoint must not consume its close-game
  // allowance. Persisted recovery anchors still take precedence on reuse.
  const recoveryOrigin=settings.gamesPerPlayer===3
    ?(preserved.womenRecoveryOrigin||best.womenRecoveryOrigin||preserved):best;
  let recovered=preserved;
  for(const input of preserved===best?[best]:[best,preserved]){
    const next=_teamRecoverMissingWomen(input,settings,{origin:recoveryOrigin});
    if(_teamCompetitionEvaluation(next,settings).score.total>=_teamCompetitionEvaluation(recovered,settings).score.total
      &&_isBetterQualityKey(policy.rankKey(_teamCompetitionEvaluation(next,settings).score),policy.rankKey(_teamCompetitionEvaluation(recovered,settings).score)))recovered=next;
  }
  // A legacy postprocess can lose a mandatory appearance. Revisit the
  // retained complete schedules only on a failed final check.
  if(finalists[0]?.eligible&&!_teamCompetitionEvaluation(recovered,settings).score.eligible){
    if(review)review.push(recovered);
    const order=candidate=>policy.rankKey(_teamCompetitionEvaluation(candidate,settings).score);
    const complete=finalists.reduce((a,b)=>_isBetterQualityKey(order(b),order(a))?b:a);
    recovered=_teamCopyFinalCandidate(complete);
  }
  const final=_teamPolishTwinSwaps(recovered,settings);
  if(review&&final!==recovered)review.push(recovered);
  return final;
}
// Same-round double swap: neither team's move may help in isolation, but
// changing both pairs together can improve both courts without moving rests.
function _teamPolishTwinSwaps(candidate,settings,{budget=24}={}){
  const policy=globalThis.KokTeamCompetition;
  if(!settings.teamMode||!policy||!(budget>0)||!candidate?.matches?.length||candidate.matches.length>64
    ||candidate.participants.length>64||candidate.matches.some(m=>m.win||m.voided||m.winAt||m.startAt))return candidate;
  let best=candidate,current=_teamCompetitionEvaluation(best,settings);
  if(!current?.score.eligible||current.score.version!==10)return candidate;
  const fields=['team1A','team1B','team2C','team2D'];
  const movable=m=>!m.fixed&&!m.locked&&!m.isLocked&&!m.event&&!m.isEvent&&!m.pinned&&fields.every(k=>!m[k].partnerName&&!m[k].special);
  const weight=MATCH_QUALITY?.constants.partnerGapWeight??.35;
  const pair=(a,b)=>effLevel(a)+effLevel(b)-weight*Math.abs(effLevel(a)-effLevel(b));
  const spread=m=>Math.max(balancePartnerLevelGap([m.team1A,m.team1B]),balancePartnerLevelGap([m.team2C,m.team2D]));
  const gap=m=>Math.abs(pair(m.team1A,m.team1B)-pair(m.team2C,m.team2D));
  const close=x=>Number(x<=.2+1e-9);
  const update=m=>{
    m.team1Level=effLevel(m.team1A)+effLevel(m.team1B);
    m.team2Level=effLevel(m.team2C)+effLevel(m.team2D);
    m.levelDiff=Math.round(Math.abs(m.team1Level-m.team2Level)*10)/10;
  };
  for(let pass=0;pass<2;pass++){
    const ms=best.matches,gaps=ms.map(gap),proposals=[],maxSpread=Math.max(...ms.map(spread));
    for(let i=0;i<ms.length;i++)for(let j=i+1;j<ms.length;j++){
      const a=ms[i],b=ms[j];
      if(a.round!==b.round||!movable(a)||!movable(b))continue;
      const swaps=side=>side.flatMap(f=>fields.filter(g=>a[f].team===b[g].team&&a[f].gender===b[g].gender).map(g=>[f,g]));
      const first=swaps(fields.slice(0,2)),second=swaps(fields.slice(2));
      for(const [f,g] of first)for(const [h,k] of second){
        const x={...a,[f]:b[g],[h]:b[k]},y={...b,[g]:a[f],[k]:a[h]};
        const u=gap(x),v=gap(y),gain=gaps[i]+gaps[j]-u-v;
        const more=close(u)+close(v)-close(gaps[i])-close(gaps[j]);
        if(gain<1e-9||more<0||Math.max(u,v)>Math.max(gaps[i],gaps[j])+1e-9)continue;
        if(Math.max(spread(x),spread(y))>maxSpread+1e-9)continue;
        if(_teamIndividualRisk(x)+_teamIndividualRisk(y)>_teamIndividualRisk(a)+_teamIndividualRisk(b)+1e-9)continue;
        if(![x,y].every(m=>_teamPairBalance([m.team1A,m.team1B],[m.team2C,m.team2D]).allowed))continue;
        update(x);update(y);
        proposals.push({i,j,x,y,gain,more});
      }
    }
    proposals.sort((a,b)=>b.more-a.more||b.gain-a.gain);
    let chosen=null,score=current;
    for(const {i,j,x,y} of proposals.slice(0,Math.min(24,budget))){
      const next={...best,matches:ms.map((m,k)=>k===i?x:k===j?y:m)},e=_teamCompetitionEvaluation(next,settings);
      if(e.score.total<current.score.total||e.score.components.diversity<current.score.components.diversity
        ||e.legacy.asymMatches.length>current.legacy.asymMatches.length
        ||e.legacy.maxLD>current.legacy.maxLD+1e-9
        ||!_isBetterQualityKey(policy.rankKey(e.score),policy.rankKey(score.score)))continue;
      if(['sameFourRepeats','exactMatchRepeats','maxPartnerRepeat','partner3','partner4'].some(k=>(e.legacy[k]||0)>(current.legacy[k]||0)))continue;
      if(!_teamFinalCandidateSafe(best,next,settings,current,e))continue;
      chosen=next;score=e;
    }
    if(!chosen)break;
    best=chosen;current=score;
  }
  return best===candidate?candidate:_teamCopyFinalCandidate(best);
}
function _teamRefineCloseOpponents(candidate,settings){
  const policy=globalThis.KokTeamCompetition;
  const initial=_teamCompetitionEvaluation(candidate,settings);
  let current=initial;
  const female=pair=>pair.filter(p=>p.gender==='F').length;
  const permutations=items=>items.length?items.flatMap((v,i)=>permutations(items.filter((_,j)=>i!==j)).map(t=>[v,...t])):[[]];
  const rounds=[...new Set(candidate.matches.map(m=>m.round))];
  for(const round of rounds){
    const indices=candidate.matches.map((m,i)=>m.round===round?i:-1).filter(i=>i>=0),original=indices.map(i=>candidate.matches[i]);
    if(original.length<2||original.length>6||original.some(m=>m.win||m.voided))continue;
    const pairs=original.map(m=>[m.team2C,m.team2D]),proposals=[];
    for(const order of permutations(pairs.map((_,i)=>i))){
      if(order.every((v,i)=>v===i)||order.some((v,i)=>female(pairs[v])!==female(pairs[i])||pairs[v][0].team!==pairs[i][0].team))continue;
      const matches=candidate.matches.slice();let valid=true;
      indices.forEach((index,j)=>{const m={...matches[index],team2C:pairs[order[j]][0],team2D:pairs[order[j]][1]};
        if(!_teamPairBalance([m.team1A,m.team1B],[m.team2C,m.team2D]).allowed)valid=false;
        m.team1Level=effLevel(m.team1A)+effLevel(m.team1B);m.team2Level=effLevel(m.team2C)+effLevel(m.team2D);m.levelDiff=Math.round(Math.abs(m.team1Level-m.team2Level)*10)/10;matches[index]=m;
      });
      if(!valid)continue;
      const score=policy.assess(current.legacy,matches,candidate.participants,settings,effLevel,_teamBalanceDiff);
      if(_isBetterQualityKey(policy.rankKey(score),policy.rankKey(current.score)))proposals.push({matches,score});
    }
    proposals.sort((a,b)=>_isBetterQualityKey(policy.rankKey(a.score),policy.rankKey(b.score))?-1:1);
    for(const proposal of proposals.slice(0,12)){
      const next=_teamCompetitionEvaluation({...candidate,matches:proposal.matches},settings);
      if(!policy.protects(initial.legacy,next.legacy,initial.score,next.score,candidate.matches,proposal.matches))continue;
      if(!_isBetterQualityKey(policy.rankKey(next.score),policy.rankKey(current.score)))continue;
      candidate.matches=proposal.matches;current=next;break;
    }
  }
  // The same pairs and rounds mean counters, quotas and rest are unchanged.
  const history=_buildHistoryFromMatches(candidate.matches);
  candidate.participants.forEach(p=>{p.partnerCount=history[p.name]?.partnerCount||{};p.opponentCount=history[p.name]?.opponentCount||{};});
}
function _teamAllocationBracket(blue,white,settings){
  const participants=[...blue.map(p=>({...p,team:'청팀'})),...white.map(p=>({...p,team:'홍팀'}))];
  const configured={...settings,..._teamAutoFormatSettings(settings,participants)};
  const count=_participationSlotStats(participants,configured,{}).minimumMatches;
  const women=globalThis.KokWomenDoubles;
  configured._womenPriority=true;
  configured._womenReservationPlan=women.plan(participants.map(p=>({...p,_goal:settings.gamesPerPlayer})),configured,_teamPairBalance,effLevel);
  let best=null;
  for(let attempt=0;attempt<1;attempt++){
    const ps=participants.map(p=>({...p,_goal:settings.gamesPerPlayer,gamesPlayed:0,lastRoundPlayed:0,
      womenDoublesPlayed:0,menDoublesPlayed:0,mixedDoublesPlayed:0,adjustmentPlayed:0,partnerCount:{},opponentCount:{}}));
    const matches=generateMatches(ps,configured,count);fillMissingGames(ps,configured,matches,count);
    _repairParticipation(matches,ps,configured);compactSchedule(matches,configured);
    if(!matches.length)return null;
    const candidate={matches,participants:ps};
    if(!best||_isBetterQualityKey(_teamFinalQualityKey(candidate.matches,candidate.participants,configured),_teamFinalQualityKey(best.matches,best.participants,configured)))best=candidate;
  }
  return best;
}
// Repair hard balance violations before preserving a marginal advantage count.
// Complete candidate guards still protect attendance, women, rest and repeats.
function _teamRepairBalanceFirst(candidate,settings,{budget=96}={}){
  const initial=_teamCompetitionEvaluation(candidate,settings);
  if(!initial||!initial.legacy.balanceHardCount||initial.legacy.structureErr||initial.legacy.genderErr
    ||initial.legacy.underSlots||candidate.matches.length>64||candidate.participants.length>64)return {candidate,accepted:0,evaluations:0};
  const fields=['team1A','team1B','team2C','team2D'],ms=candidate.matches,ps=candidate.participants,rounds=new Map();
  ms.forEach(m=>{if(!rounds.has(m.round))rounds.set(m.round,new Set());fields.forEach(k=>rounds.get(m.round).add(m[k].name));});
  const bad=ms.map((m,i)=>_teamPairBalance([m.team1A,m.team1B],[m.team2C,m.team2D]).allowed?-1:i).filter(i=>i>=0);
  let best=null,bestScore=null,evaluations=0;
  search:for(const i of bad)for(let j=0;j<ms.length;j++)if(i!==j)for(const a of fields)for(const b of fields){
    const x=ms[i],y=ms[j],p=x[a],q=y[b];
    if(p.name===q.name||p.team!==q.team||p.gender!==q.gender||x.win||y.win||x.voided||y.voided||fields.some(k=>x[k].partnerName||y[k].partnerName))continue;
    if(x.round!==y.round&&(rounds.get(x.round).has(q.name)||rounds.get(y.round).has(p.name)))continue;
    const matches=ms.map((m,k)=>k===i?{...m,[a]:q}:k===j?{...m,[b]:p}:m);
    if(![i,j].every(k=>_teamPairBalance([matches[k].team1A,matches[k].team1B],[matches[k].team2C,matches[k].team2D]).allowed))continue;
    [i,j].forEach(k=>{const m=matches[k];m.team1Level=effLevel(m.team1A)+effLevel(m.team1B);m.team2Level=effLevel(m.team2C)+effLevel(m.team2D);m.levelDiff=Math.round(Math.abs(m.team1Level-m.team2Level)*10)/10;});
    if(evaluations>=Math.max(0,Math.min(96,budget)))break search;
    const proposal={participants:ps,matches},next=_teamCompetitionEvaluation(proposal,settings);evaluations++;
    if(!next.score.eligible||!_teamWomenTargetsPreserved(candidate,proposal,settings)
      ||!KokTeamCompetition.protects(initial.legacy,next.legacy,initial.score,next.score,ms,matches))continue;
    if(!best||_isBetterQualityKey(KokTeamCompetition.rankKey(next.score),KokTeamCompetition.rankKey(bestScore))){best=proposal;bestScore=next.score;}
  }
  if(!best)return {candidate,accepted:0,evaluations};
  const participants=ps.map(p=>({...p,partnerCount:{},opponentCount:{}})),by=new Map(participants.map(p=>[p.name,p]));
  const matches=best.matches.map(m=>({...m,team1A:by.get(m.team1A.name),team1B:by.get(m.team1B.name),team2C:by.get(m.team2C.name),team2D:by.get(m.team2D.name)}));
  const history=_buildHistoryFromMatches(matches);
  participants.forEach(p=>{const games=matches.filter(m=>fields.some(k=>m[k].name===p.name));p.gamesPlayed=games.length;p.lastRoundPlayed=Math.max(0,...games.map(m=>m.round));p.womenDoublesPlayed=games.filter(m=>m.type==='여복').length;p.menDoublesPlayed=games.filter(m=>m.type==='남복').length;p.mixedDoublesPlayed=games.filter(m=>m.type==='혼복').length;p.adjustmentPlayed=games.filter(m=>m.type==='보정').length;p.partnerCount=history[p.name]?.partnerCount||{};p.opponentCount=history[p.name]?.opponentCount||{};});
  return {candidate:{participants,matches},accepted:1,evaluations};
}
// Retain the actual current teams as the comparison baseline when they still
// satisfy the updated roster, anchors, partner groups and team sizes. A greedy
// grade surrogate must not silently discard the actual bracket being improved.
function _teamPreviousAssignmentForComparison(all,previous,greedy,blueFixed,whiteFixed,preserveBracket=false){
  if(!previous)return greedy;
  const by=new Map(all.map(p=>[p.name,p])),names=[...previous.blue,...previous.white].map(p=>p.name);
  if(names.length!==all.length||new Set(names).size!==all.length||names.some(n=>!by.has(n)))return greedy;
  const blue=previous.blue.map(p=>by.get(p.name)),white=previous.white.map(p=>by.get(p.name)),bn=new Set(blue.map(p=>p.name)),wn=new Set(white.map(p=>p.name));
  if([...blueFixed].some(n=>!bn.has(n))||[...whiteFixed].some(n=>!wn.has(n)))return greedy;
  if(all.some(p=>p.partnerName&&by.has(p.partnerName)&&bn.has(p.name)!==bn.has(p.partnerName)))return greedy;
  const spread=split=>[Math.abs(split.blue.length-split.white.length),
    Math.abs(split.blue.filter(p=>p.gender==='F').length-split.white.filter(p=>p.gender==='F').length),
    ...['E','ED'].map(gs=>Math.abs(split.blue.filter(p=>gs.includes(p.grade||'?')).length-split.white.filter(p=>gs.includes(p.grade||'?')).length))];
  const current={blue,white},before=spread(current),floor=spread(greedy);
  return !preserveBracket&&before.slice(0,2).some((v,i)=>v>floor[i])?greedy:current;
}
// Bounded whole-bracket comparison for an explicit reassignment only.
// Initial automatic assignment does not call this function.
function _teamJointAllocation(blue,white,settings,locked=[],context={}){
  const steps=_teamJointAllocationSteps(blue,white,settings,locked,context);
  let step;do{step=steps.next();}while(!step.done);
  return step.value;
}
// One preview per step; synchronous and UI callers evaluate the same candidates.
function _teamAllocationCandidateSafe(base,next,settings,before,after){
  const policy=globalThis.KokTeamCompetition,women=globalThis.KokWomenDoubles;
  const feasibleBefore=before.score.diagnostics.womenPreference?.rows.filter(p=>p.eligible)||[];
  const feasibleAfter=new Set((after.score.diagnostics.womenPreference?.rows||[]).filter(p=>p.eligible).map(p=>p.name));
  if(after.score.version>=10&&feasibleBefore.some(p=>!feasibleAfter.has(p.name)))return false;
  // Team labels may change here, but every other member attribute must match.
  const neutral=ps=>ps.map(p=>({...p,team:''}));
  if(!after.score.eligible||policy.reviewContext(neutral(base.participants),settings)!==policy.reviewContext(neutral(next.participants),settings)
    ||(before.score.eligible&&after.score.total<before.score.total)
    ||!women.safe({_qualityAssessment},base,next,settings)||!_teamWomenTargetsPreserved(base,next,settings)
    ||!policy.protects(before.legacy,after.legacy,before.score,after.score,base.matches,next.matches))return false;
  const a=_teamFinalAppearanceBurden(base),b=_teamFinalAppearanceBurden(next);
  if(!before.score.eligible)return true; // repairing mandatory participation may add appearances
  return [...a].every(([name,p])=>{const q=b.get(name);return q&&q.games===p.games&&q.longest<=p.longest&&q.idle<=p.idle;});
}
function _teamExchangeBracket(base,split){
  const blue=new Set(split.blue.map(p=>p.name)),white=new Set(split.white.map(p=>p.name));
  const fromBlue=base.participants.filter(p=>p.team==='청팀'&&white.has(p.name));
  const fromWhite=base.participants.filter(p=>p.team==='홍팀'&&blue.has(p.name));
  if(fromBlue.length!==1||fromWhite.length!==1)return null;
  const a=fromBlue[0],b=fromWhite[0];
  if(a.gender!==b.gender||a.partnerName||b.partnerName)return null;
  const participants=base.participants.map(p=>({...p,team:blue.has(p.name)?'청팀':'홍팀'}));
  const by=new Map(participants.map(p=>[p.name,p])),fields=['team1A','team1B','team2C','team2D'];
  const name=n=>n===a.name?b.name:n===b.name?a.name:n;
  return _teamCopyFinalCandidate({participants,matches:base.matches.map(m=>({...m,
    ...Object.fromEntries(fields.map(k=>[k,by.get(name(m[k].name))]))}))});
}
// Compare intact partner blocks. Equal-size trades keep each team's headcount.
// Two unpaired players may trade places with one fixed pair, but a captain or
// either member of a captain's pair can never move.
function _teamPartnerBlockSplits(blue,white,locked){
  if(blue.length+white.length>40||![...blue,...white].some(p=>p.partnerName))return [];
  const fixed=new Set(locked),level=effLevel;
  const blocks=team=>{
    const by=new Map(team.map(p=>[p.name,p])),pairs=[],singles=[];
    for(const p of team){
      if(fixed.has(p.name))continue;
      if(!p.partnerName){singles.push(p);continue;}
      const q=by.get(p.partnerName);
      if(q&&q.partnerName===p.name&&!fixed.has(q.name)&&p.name<q.name)pairs.push([p,q]);
    }
    const free=singles.flatMap((p,i)=>singles.slice(i+1).map(q=>[p,q]));
    return {pairs,free};
  };
  const a=blocks(blue),b=blocks(white);
  const distribution=globalThis.KokTeamCompetition.distribution;
  const before=distribution(blue,white,level);
  const countWomen=team=>team.filter(p=>p.gender==='F').length;
  const beforeSexGap=Math.abs(countWomen(blue)-countWomen(white));
  const proposals=[];
  function add(left,right){
    const nextBlue=blue.filter(p=>!left.includes(p)).concat(right);
    const nextWhite=white.filter(p=>!right.includes(p)).concat(left);
    const sexGap=Math.abs(countWomen(nextBlue)-countWomen(nextWhite));
    if(sexGap>beforeSexGap)return;
    const next=distribution(nextBlue,nextWhite,level);
    if(next.meanGap>Math.max(.2,before.meanGap+.05)+1e-9||next.gradeSpread.some((v,i)=>v>before.gradeSpread[i]))return;
    proposals.push({blue:nextBlue,white:nextWhite,paired:true,key:[sexGap,next.cost]});
  }
  for(const left of a.pairs){
    for(const right of b.pairs)add(left,right);
    for(const right of b.free)add(left,right);
  }
  for(const right of b.pairs)for(const left of a.free)add(left,right);
  proposals.sort((x,y)=>x.key[0]-y.key[0]||x.key[1]-y.key[1]);
  return proposals.slice(0,3);
}
function* _teamJointAllocationSteps(blue,white,settings,locked=[],context={}){
  const policy=globalThis.KokTeamCompetition,women=globalThis.KokWomenDoubles;
  if(!policy||!women||!settings.teamMode||blue.length<2||white.length<2)return {blue,white};
  const players=[...blue.map(p=>({...p,team:'청팀'})),...white.map(p=>({...p,team:'홍팀'}))];
  let actual=null;
  if(context.currentCandidate?.matches?.length){
    // A changed roster/settings invalidates reuse; generation will build a new
    // complete bracket. Never remap old fixtures onto a different member list.
    const c=context.currentCandidate;
    if(!c.matches.some(m=>m.win||m.voided)
      &&policy.reviewContext(c.participants,settings)===policy.reviewContext(players,settings)
      &&(!c.settings||['courts','gamesPerPlayer','teamMode'].every(k=>c.settings[k]===settings[k])))actual=_teamCopyFinalCandidate(c);
  }
  const original=actual?_teamCompetitionEvaluation(actual,settings):null;
  let best=actual,bestScore=original,bestSplit={blue,white};
  const consider=(candidate,split,origin=actual,initial=original)=>{
    if(!candidate)return;
    const pins=globalThis.TeamConstraints?.collect(actual?.matches)||[];
    if(pins.length&&!globalThis.TeamConstraints.holds(candidate.matches,pins)){
      const fixed=globalThis.TeamConstraints.repair(candidate,pins,settings);
      if(!fixed)return;
      candidate=_teamCopyFinalCandidate(fixed);
    }
    const next=_teamCompetitionEvaluation(candidate,settings);
    if(!next.score.eligible||(bestScore&&!_isBetterQualityKey(policy.rankKey(next.score),policy.rankKey(bestScore.score))))return;
    if(origin&&!_teamAllocationCandidateSafe(origin,candidate,settings,initial,next))return;
    best=candidate;bestScore=next;bestSplit=split;
  };
  if(actual&&original.score.eligible){
    let examined=0;
    // Evaluate every legal single exchange on the real bracket. Mean/grade
    // shortlist positions are poor predictors of the complete schedule quality.
    for(const split of policy.allocationCandidates(blue,white,locked,effLevel,{allSingles:true})){
      if(examined++%8===0)yield '현재 대진으로 선수 교환 효과를 확인하고 있습니다…';
      consider(_teamExchangeBracket(actual,split),split);
    }
    if(best!==actual&&!blue.concat(white).some(p=>p.partnerName))return {blue:bestSplit.blue,white:bestSplit.white,bracket:best};
  }
  const blocks=_teamPartnerBlockSplits(blue,white,locked);
  const candidates=context.pairedOnly?blocks:[...blocks,...policy.allocationCandidates(blue,white,locked,effLevel)];
  if(!candidates.length)return {blue:bestSplit.blue,white:bestSplit.white,...(bestScore?.score.eligible?{bracket:best}:{})};
  // Common deterministic seeds keep the comparison fair and leave the next
  // real generation's random stream untouched. Always restore on exceptions.
  const preview=(b,w,seed)=>{
    const previous=Math.random;let state=seed;
    Math.random=()=>((state=(Math.imul(state,1664525)+1013904223)>>>0)/4294967296);
    try{return _teamAllocationBracket(b,w,{...settings,_closePriority:true});}finally{Math.random=previous;}
  };
  const seeds=[71,227,991],base=[];
  for(const seed of seeds){
    yield '현재 팀 편성을 확인하고 있습니다…';
    base.push(preview(blue,white,seed));
  }
  for(const candidate of base)consider(candidate,{blue,white});
  // One failed preview must not cancel the remaining usable comparisons.
  // Without an existing bracket, retain the best feasible original-team preview
  // as the fixed safety baseline for all alternative teams.
  const origin=actual||best,initial=original||bestScore;
  let alternative=null,alternativeScore=null;
  for(const split of candidates){
    for(let i=0;i<seeds.length;i++){
      yield '청·홍 팀 배정을 검토하고 있습니다…';
      const trial=preview(split.blue,split.white,seeds[i]);
      if(split.paired&&trial){
        const q=_teamCompetitionEvaluation(trial,settings).score;
        if(q.eligible&&(!alternativeScore||_isBetterQualityKey(policy.rankKey(q),policy.rankKey(alternativeScore)))){
          alternative=trial;alternativeScore=q;
        }
      }
      consider(trial,split,origin,initial);
    }
  }
  let pairedNotice='';
  if(alternative&&best){
    const reference=bestSplit.paired?origin:alternative;
    if(reference){
      const metrics=row=>{
        const d=_teamCompetitionEvaluation(row,settings).score.diagnostics;
        return '여복 '+row.matches.filter(m=>m.type==='여복').length+'경기·접전 '+d.closeSensitivity[1].close+'경기';
      };
      const selectedMetrics=metrics(best),otherMetrics=metrics(reference);
      pairedNotice=selectedMetrics===otherMetrics
        ? '팀 배정 당시 모의 대진에서 두 팀안 모두 '+selectedMetrics+'였습니다. 고정 파트너를 유지했습니다.'
        : '팀 배정 당시 모의 대진(고정 파트너 유지) · 선택 팀안 '+selectedMetrics+' / 비교 팀안 '+otherMetrics;
    }
  }
  return {blue:bestSplit.blue,white:bestSplit.white,pairedNotice,...(bestScore?.score.eligible?{bracket:{...best,settings:{...settings}}}:{})};
}

function _teamChooseCompetitionCandidate(base,candidates,settings){
  if(!base)return base;
  const initial=_teamCompetitionEvaluation(base,settings);if(!initial)return base;
  const policy=globalThis.KokTeamCompetition;let best=base,bestScore=initial.score;
  for(const candidate of candidates){
    const next=_teamCompetitionEvaluation(candidate,settings);
    if(!next.score.eligible||!policy.protects(initial.legacy,next.legacy,initial.score,next.score,base.matches,candidate.matches))continue;
    if(_isBetterQualityKey(policy.rankKey(next.score),policy.rankKey(bestScore))){best=candidate;bestScore=next.score;}
  }
  best.participants.forEach(p=>p.lastRoundPlayed=0);
  best.matches.forEach(m=>[m.team1A,m.team1B,m.team2C,m.team2D].forEach(p=>p.lastRoundPlayed=Math.max(p.lastRoundPlayed,m.round)));
  return best;
}
// Secondary heuristic, not a calibrated win probability. Preserve the existing
// safety, participation, balance, diversity and rest measures before accepting it.
function _teamIndividualRisk(m){
  const a=[m.team1A,m.team1B].map(effLevel).sort((x,y)=>x-y);
  const b=[m.team2C,m.team2D].map(effLevel).sort((x,y)=>x-y);
  const gap1=a[1]-a[0],gap2=b[1]-b[0];
  const concentrated=Math.max(0,Math.max(gap1,gap2)-2.25)*Math.max(0,Math.abs(gap1-gap2)-1);
  return (a[0]-b[0])**2+(a[1]-b[1])**2+concentrated**2;
}
function _teamImproveIndividualBalance(candidate,settings){
  const {matches,participants}=candidate;
  const fields=['team1A','team1B','team2C','team2D'];
  const preserved=['structureErr','genderErr','avoidableUnderSlots','avoidableOverSlots',
    'balanceHardCount','balanceSevereCount','balanceCautionCount','asymSevereCount',
    'maxLD','avgLD','balanceRoundBiasMax','avoidableExact','avoidableSameFour',
    'partner4','diversityPenalty'];
  const update=m=>{
    m.team1Level=effLevel(m.team1A)+effLevel(m.team1B);
    m.team2Level=effLevel(m.team2C)+effLevel(m.team2D);
    m.levelDiff=Math.round(Math.abs(m.team1Level-m.team2Level)*10)/10;
  };
  let quality=_qualityAssessment(matches,participants,settings),changed=false;
  for(let pass=0;pass<6;pass++){
    let best=null,attempts=0;
    scan:for(let i=0;i<matches.length;i++)for(let j=i+1;j<matches.length;j++){
      const a=matches[i],b=matches[j];
      if(a.round!==b.round||a.win||b.win||a.voided||b.voided||fields.some(f=>a[f].partnerName||b[f].partnerName))continue;
      for(const fa of fields)for(const fb of fields){
        if(a[fa].gender!==b[fb].gender||(settings.teamMode&&a[fa].team!==b[fb].team))continue;
        if(++attempts>2048)break scan;
        const oldA={...a},oldB={...b},oldRisk=_teamIndividualRisk(a)+_teamIndividualRisk(b);
        [a[fa],b[fb]]=[b[fb],a[fa]];update(a);update(b);
        const gain=oldRisk-_teamIndividualRisk(a)-_teamIndividualRisk(b);
        if(gain>1e-6&&(!best||gain>best.gain)){
          const next=_qualityAssessment(matches,participants,settings);
          if(next.total>=quality.total&&next.sBalance>=quality.sBalance&&next.sInterval>=quality.sInterval
            &&preserved.every(k=>(next[k]||0)<=(quality[k]||0)+1e-9))best={i,j,fa,fb,gain,quality:next};
        }
        Object.assign(a,oldA);Object.assign(b,oldB);
      }
    }
    if(!best)break;
    const {i,j,fa,fb}=best;
    [matches[i][fa],matches[j][fb]]=[matches[j][fb],matches[i][fa]];
    update(matches[i]);update(matches[j]);quality=best.quality;changed=true;
  }
  if(!changed)return;
  const history=_buildHistoryFromMatches(matches);
  participants.forEach(p=>{if(history[p.name]){
    p.partnerCount=history[p.name].partnerCount;p.opponentCount=history[p.name].opponentCount;
  }});
}

// Repetition relief may trade a small amount of aggregate precision for varied
// games. All limits are relative to the original candidate, never cumulative.
function _teamRepeatBalanceStats(matches){
  const partners=new Map(),opponents=new Map();
  const add=(map,a,b)=>{const k=JSON.stringify([a.name,b.name].sort());map.set(k,(map.get(k)||0)+1);};
  for(const m of matches){
    const a=[m.team1A,m.team1B],b=[m.team2C,m.team2D];
    add(partners,...a);add(partners,...b);
    a.forEach(p=>b.forEach(q=>add(opponents,p,q)));
  }
  const risks=matches.map(_teamIndividualRisk);
  return {partnerExcess:[...partners.values()].reduce((s,n)=>s+Math.max(0,n-2),0),
    opponentExcess:[...opponents.values()].reduce((s,n)=>s+Math.max(0,n-3),0),
    risk:risks.reduce((s,n)=>s+n,0),maxRisk:Math.max(0,...risks)};
}
function _teamImproveRepeatBalance(candidate,settings){
  const {matches,participants}=candidate,fields=['team1A','team1B','team2C','team2D'];
  const base=_qualityAssessment(matches,participants,settings),baseStats=_teamRepeatBalanceStats(matches);
  if(!base||(!baseStats.partnerExcess&&!baseStats.opponentExcess))return;
  const preserved=['structureErr','genderErr','avoidableUnderSlots','avoidableOverSlots',
    'balanceHardCount','balanceSevereCount','balanceCautionCount','asymSevereCount',
    'avoidableExact','avoidableSameFour','partner4'];
  const maxLimit=Math.max(base.maxLD,Math.min(1.5,base.maxLD+0.2));
  const update=m=>{
    m.team1Level=effLevel(m.team1A)+effLevel(m.team1B);
    m.team2Level=effLevel(m.team2C)+effLevel(m.team2D);
    m.levelDiff=Math.round(Math.abs(m.team1Level-m.team2Level)*10)/10;
  };
  const key=(q,r)=>[r.partnerExcess,r.opponentExcess,-q.total,r.risk,q.diversityPenalty];
  let quality=base,stats=baseStats,changed=false;
  for(let pass=0;pass<8;pass++){
    let best=null,attempts=0;
    scan:for(let i=0;i<matches.length;i++)for(let j=i+1;j<matches.length;j++){
      const a=matches[i],b=matches[j];
      if(a.round!==b.round||a.win||b.win||a.voided||b.voided||fields.some(f=>a[f].partnerName||b[f].partnerName))continue;
      for(const fa of fields)for(const fb of fields){
        if(a[fa].gender!==b[fb].gender||(settings.teamMode&&a[fa].team!==b[fb].team))continue;
        if(++attempts>2048)break scan;
        const oldA={...a},oldB={...b};
        [a[fa],b[fb]]=[b[fb],a[fa]];update(a);update(b);
        const nextStats=_teamRepeatBalanceStats(matches);
        if(nextStats.partnerExcess<=stats.partnerExcess&&nextStats.opponentExcess<=stats.opponentExcess
          &&nextStats.risk<=baseStats.risk+1e-9&&nextStats.maxRisk<=baseStats.maxRisk+1e-9){
          const next=_qualityAssessment(matches,participants,settings);
          if(next.total>=base.total&&next.sBalance>=base.sBalance&&next.sFair>=base.sFair&&next.sInterval>=base.sInterval
            &&next.maxLD<=maxLimit+1e-9&&next.avgLD<=base.avgLD+0.05+1e-9
            &&preserved.every(k=>(next[k]||0)<=(base[k]||0))
            &&_isBetterQualityKey(key(next,nextStats),key(quality,stats))
            &&(!best||_isBetterQualityKey(key(next,nextStats),key(best.quality,best.stats)))){
            best={i,j,fa,fb,quality:next,stats:nextStats};
          }
        }
        Object.assign(a,oldA);Object.assign(b,oldB);
      }
    }
    if(!best)break;
    const {i,j,fa,fb}=best;
    [matches[i][fa],matches[j][fb]]=[matches[j][fb],matches[i][fa]];
    update(matches[i]);update(matches[j]);quality=best.quality;stats=best.stats;changed=true;
  }
  if(!changed)return;
  const history=_buildHistoryFromMatches(matches);
  participants.forEach(p=>{if(history[p.name]){
    p.partnerCount=history[p.name].partnerCount;p.opponentCount=history[p.name].opponentCount;
  }});
}

function _teamRefineRoundPairs(candidate,settings){
  const fields=['team1A','team1B','team2C','team2D'];
  const groups=[...fields.map(f=>[f]),['team1A','team1B'],['team2C','team2D']];
  const matches=candidate.matches,players=candidate.participants;
  const baseline=_qualityAssessment(matches,players,settings);
  let quality=baseline,key=_teamFinalQualityKey(matches,players,settings);
  const update=m=>{
    m.team1Level=effLevel(m.team1A)+effLevel(m.team1B);
    m.team2Level=effLevel(m.team2C)+effLevel(m.team2D);
    m.levelDiff=Math.round(Math.abs(m.team1Level-m.team2Level)*10)/10;
  };
  // Same-round swaps preserve appearances, rest, team membership and match type.
  // Bound the work and keep fixed partners intact.
  for(let pass=0;pass<2;pass++){
    let improved=false,attempts=0;
    const risk=m=>Math.max(m.levelDiff||0,Math.abs(Math.abs(effLevel(m.team1A)-effLevel(m.team1B))-Math.abs(effLevel(m.team2C)-effLevel(m.team2D))));
    const order=matches.map((_,i)=>i).sort((i,j)=>risk(matches[j])-risk(matches[i]));
    scan:for(const i of order)for(let j=0;j<matches.length;j++){
      if(i===j)continue;
      const a=matches[i],b=matches[j];
      if(a.round!==b.round||a.win||b.win||a.voided||b.voided||fields.some(f=>a[f].partnerName||b[f].partnerName))continue;
      for(const ga of groups)for(const gb of groups){
        if(ga.length!==gb.length||ga.some((fa,k)=>a[fa].gender!==b[gb[k]].gender||(settings.teamMode&&a[fa].team!==b[gb[k]].team)))continue;
        if(++attempts>320)break scan;
        const beforeA={...a},beforeB={...b};
        ga.forEach((fa,k)=>{a[fa]=beforeB[gb[k]];b[gb[k]]=beforeA[fa];});update(a);update(b);
        const next=_qualityAssessment(matches,players,settings);
        const nextKey=_teamFinalQualityKey(matches,players,settings);
        const balanceImproved=next.sBalance>quality.sBalance+0.001
          ||(next.sBalance>=quality.sBalance&&next.maxLD<quality.maxLD-0.001&&next.avgLD<=quality.avgLD);
        if(balanceImproved&&next.avoidableExact<=quality.avoidableExact&&next.total>=baseline.total-3&&_isBetterQualityKey(nextKey,key)){
          quality=next;key=nextKey;improved=true;
        }else{Object.assign(a,beforeA);Object.assign(b,beforeB);}
      }
    }
    if(!improved)break;
  }
  _teamImproveRoundDiversity(candidate,settings);
  const history=_buildHistoryFromMatches(matches);
  players.forEach(p=>{if(history[p.name]){
    p.partnerCount=history[p.name].partnerCount;p.opponentCount=history[p.name].opponentCount;
  }});
}

function _teamImproveRoundDiversity(candidate,settings){
  const {matches,participants}=candidate;
  const fields=['team1A','team1B','team2C','team2D'];
  const update=m=>{
    m.team1Level=effLevel(m.team1A)+effLevel(m.team1B);
    m.team2Level=effLevel(m.team2C)+effLevel(m.team2D);
    m.levelDiff=Math.round(Math.abs(m.team1Level-m.team2Level)*10)/10;
  };
  const preserved=['structureErr','genderErr','avoidableUnderSlots','avoidableOverSlots',
    'balanceHardCount','balanceSevereCount','balanceCautionCount','asymSevereCount',
    'maxLD','avgLD','balanceRoundBiasMax','avoidableExact','avoidableSameFour','partner4'];
  // A clipped zero diversity score can hide useful intermediate improvements.
  // Compare the unrounded penalty while preserving balance and every player's round.
  let quality=_qualityAssessment(matches,participants,settings);
  for(let pass=0;pass<4;pass++){
    let best=null,attempts=0;
    scan:for(let i=0;i<matches.length;i++)for(let j=i+1;j<matches.length;j++){
      const a=matches[i],b=matches[j];
      if(a.round!==b.round||a.win||b.win||a.voided||b.voided||fields.some(f=>a[f].partnerName||b[f].partnerName))continue;
      for(const fa of fields)for(const fb of fields){
        const pa=a[fa],pb=b[fb];
        if(pa.gender!==pb.gender||(settings.teamMode&&pa.team!==pb.team))continue;
        if(++attempts>1024)break scan;
        const oldA={...a},oldB={...b};
        a[fa]=pb;b[fb]=pa;update(a);update(b);
        const next=_qualityAssessment(matches,participants,settings);
        if(next.diversityPenalty<quality.diversityPenalty-1e-9
          &&next.sBalance>=quality.sBalance-1e-9&&next.total>=quality.total
          &&next.asymMatches.length<=quality.asymMatches.length
          &&preserved.every(k=>next[k]<=quality[k]+1e-9)
          &&(!best||next.avoidableExact<best.quality.avoidableExact
            ||(next.avoidableExact===best.quality.avoidableExact&&next.diversityPenalty<best.quality.diversityPenalty))){
          best={i,j,fa,fb,quality:next};
        }
        Object.assign(a,oldA);Object.assign(b,oldB);
      }
    }
    if(!best)break;
    const {i,j,fa,fb}=best;
    [matches[i][fa],matches[j][fb]]=[matches[j][fb],matches[i][fa]];
    update(matches[i]);update(matches[j]);quality=best.quality;
  }
}

function shuffleArray(arr){for(let i=arr.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[arr[i],arr[j]]=[arr[j],arr[i]];}}
function fisherYates(arr){for(let i=arr.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[arr[i],arr[j]]=[arr[j],arr[i]];}return arr;}

/* ═══ WIN BUTTON ═══ */
// winOverride: {idx -> 't1'|'t2'|null}
const winOverride={};
const liveWinAt={};
function clickWin(idx,side){
  if(globalThis.MintonVault?.operate?.())return;
  const prev=winOverride[idx];
  // 같은 버튼 다시 누르면 취소
  winOverride[idx]=(prev===side)?null:side;
  if(winOverride[idx]) liveWinAt[idx]=Date.now();
  else delete liveWinAt[idx];
  // 승패 버튼 사용 시 점수 입력 초기화
  if(winOverride[idx]){
    const s1=document.getElementById('s1_'+idx);
    const s2=document.getElementById('s2_'+idx);
    if(s1)s1.value='';if(s2)s2.value='';
  }
  updateScores();
}

function _resetScoreboard(){
  globalThis.KokTeamPredictionRecap?.reset();
  ['blueWins','bW','bL','bScore','whiteWins','wW','wL','wScore'].forEach(id=>{
    const el=document.getElementById(id);if(el)el.textContent='0';
  });
  const wb=document.getElementById('winnerBanner');if(wb)wb.innerHTML='';
}

/* ═══ SCORE ═══ */
function updateScores(){
  const isTeam=currentSettings.teamMode;
  let bW=0,bL=0,wW=0,wL=0;

  // 개인 승패 초기화
  const personalWins={}, personalLosses={};
  currentParticipants.forEach(p=>{ personalWins[p.name]=0; personalLosses[p.name]=0; });

  currentMatches.forEach((m,i)=>{
    const card=document.getElementById('mc_'+i);
    const resEl=document.getElementById('sr_'+i);
    const wb1=document.getElementById('wb1_'+i);
    const wb2=document.getElementById('wb2_'+i);
    if(!card)return;

    const wo=winOverride[i]||null;
    if(wb1)wb1.classList.toggle('active',wo==='t1');
    if(wb2)wb2.classList.toggle('active',wo==='t2');

    card.classList.remove('win-s1','win-s2');

    const t1Players=[m.team1A,m.team1B];
    const t2Players=[m.team2C,m.team2D];

    if(wo==='t1'){
      card.classList.add('win-s1');
      resEl.className='score-result sr-b';
      if(isTeam){
        const t1b=_teamMatchIsBlueFirst(m);
        resEl.textContent='';
        if(t1b){bW++;wL++;}else{wW++;bL++;}
      }else{ resEl.textContent='A팀 승'; }
      t1Players.forEach(p=>{ if(personalWins[p.name]!==undefined) personalWins[p.name]++; });
      t2Players.forEach(p=>{ if(personalLosses[p.name]!==undefined) personalLosses[p.name]++; });
    } else if(wo==='t2'){
      card.classList.add('win-s2');
      resEl.className='score-result sr-w';
      if(isTeam){
        const t1b=_teamMatchIsBlueFirst(m);
        resEl.textContent='';
        if(t1b){wW++;bL++;}else{bW++;wL++;}
      }else{ resEl.textContent='B팀 승'; }
      t2Players.forEach(p=>{ if(personalWins[p.name]!==undefined) personalWins[p.name]++; });
      t1Players.forEach(p=>{ if(personalLosses[p.name]!==undefined) personalLosses[p.name]++; });
    } else {
      resEl.textContent='';resEl.className='score-result';
    }
  });

  // 개인 승패 저장
  currentParticipants.forEach(p=>{
    p._wins = personalWins[p.name]||0;
    p._losses = personalLosses[p.name]||0;
  });

  if(isTeam){
    set('bW',bW);set('bL',bL);set('blueWins',bW);
    set('wW',wW);set('wL',wL);set('whiteWins',wW);
    const bTotal=bW+bL, wTotal=wW+wL;
    set('bRate', bTotal>0?Math.round(bW/bTotal*100)+'%':'—');
    set('wRate', wTotal>0?Math.round(wW/wTotal*100)+'%':'—');
    const banner=document.getElementById('winnerBanner');
    const bn=teamNames.blue,wn=teamNames.white;
    if(bW+wW===0){banner.innerHTML='';}
    else if(bW>wW) banner.innerHTML=`<div class="winner-banner wb-blue">🔵 ${bn} 승리! ${bW}승 ${bL}패</div>`;
    else if(wW>bW) banner.innerHTML=`<div class="winner-banner wb-white">⚪ ${wn} 승리! ${wW}승 ${wL}패</div>`;
    else banner.innerHTML=`<div class="winner-banner wb-draw">동률 (${bn} ${bW}승 · ${wn} ${wW}승)</div>`;
  }

  // 참가자 현황 테이블 갱신 (승패 컬럼 반영)
  if(_ptParticipants.length) renderPlayersTable();
  updateCurrentRoundHighlight();
  if(typeof renderAutoFlowDashboard==='function')renderAutoFlowDashboard();
  scheduleSave();
  pushLiveState();
}

/* 팀전 중간 현황 공유 (단톡방/밴드) */
const LIVE_TTL_MS=48*60*60*1000;
let _liveId=null, _liveOn=false, _liveMatchStartedAt=null;
let _teamFinishedAt=null;
const TEAM_LIVE_STORAGE_KEY='badminton_team_liveId';
const LEGACY_LIVE_STORAGE_KEY='badminton_liveId';
let _liveLate={}, _liveParty={}, _liveResultInputs={}, _liveResultConflicts={}, _liveAdminRef=null, _liveAdminHandler=null, _liveAdminId=null;
let _liveSubstitutions=[];   // 임원이 현장에서 한 대체 투입 기록(서버가 남긴다)
let _liveApplyingServer=false;   // 서버 상태를 반영하는 동안 게시를 멈춘다(되쏘기 방지)

/* 대회 고유 ID 생성 (6자리) */
function _genLiveId(){
  const c='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s=''; for(let i=0;i<6;i++) s+=c[Math.floor(Math.random()*c.length)];
  return s;
}

function _teamStoredLiveId(){
  try{return localStorage.getItem(TEAM_LIVE_STORAGE_KEY)||localStorage.getItem(LEGACY_LIVE_STORAGE_KEY)||'';}catch(e){return '';}
}
function _teamSaveLiveId(id){
  try{
    if(id)localStorage.setItem(TEAM_LIVE_STORAGE_KEY,id);
    localStorage.removeItem(LEGACY_LIVE_STORAGE_KEY);
  }catch(e){}
}
function _teamClearStoredLiveId(id){
  try{
    const teamId=localStorage.getItem(TEAM_LIVE_STORAGE_KEY);
    if(!id||teamId===id)localStorage.removeItem(TEAM_LIVE_STORAGE_KEY);
    const legacyId=localStorage.getItem(LEGACY_LIVE_STORAGE_KEY);
    if(!id||legacyId===id)localStorage.removeItem(LEGACY_LIVE_STORAGE_KEY);
  }catch(e){}
}
function _teamLiveSigName(name){
  return String(name||'').replace(/\s+/g,'').trim();
}
function _teamLiveSignatureFromMatches(matches){
  return JSON.stringify((matches||[]).map(m=>[
    m.round||0,
    m.court||0,
    String(m.type||''),
    [
      _teamLiveSigName(m.team1A&&m.team1A.name),
      _teamLiveSigName(m.team1B&&m.team1B.name)
    ].sort(),
    [
      _teamLiveSigName(m.team2C&&m.team2C.name),
      _teamLiveSigName(m.team2D&&m.team2D.name)
    ].sort()
  ]).sort((a,b)=>(a[0]-b[0])||(a[1]-b[1])||String(a[2]).localeCompare(String(b[2]))));
}
function _teamLiveSignatureFromData(data){
  return JSON.stringify(((data&&data.matches)||[]).map(m=>[
    m.round||0,
    m.court||0,
    String(m.type||''),
    (m.t1||[]).map(_teamLiveSigName).sort(),
    (m.t2||[]).map(_teamLiveSigName).sort()
  ]).sort((a,b)=>(a[0]-b[0])||(a[1]-b[1])||String(a[2]).localeCompare(String(b[2]))));
}
function _teamLiveSignature(){
  return currentMatches.length?_teamLiveSignatureFromMatches(currentMatches):'';
}
function _teamLiveEventLabel(){
  const title=(_rsvpTitle&&_rsvpTitle())||'팀전';
  const round=currentMatches.length?Math.max(...currentMatches.map(m=>m.round||0)):0;
  return `${title}${round?` · R${round}`:''}`;
}
function _teamConfirmDetachLiveBeforeChange(actionLabel){
  const liveId=_liveId||_teamStoredLiveId();
  if(!liveId)return true;
  if(_liveOn){
    alert(`팀전 중계 중입니다.\n\n${actionLabel} 전에 홈 상단의 "운동 종료"를 눌러 주세요.\n기존 회원 링크에 다른 대진이 섞이지 않도록 막았습니다.`);
    return false;
  }
  if(!confirm(`진행 중이던 팀전 복구 정보가 있습니다.\n\n${actionLabel}하면 기존 회원 링크와 관리자 화면이 분리됩니다.\n기존 링크 내용은 건드리지 않고, 이 화면에서만 연결을 끊을까요?`))return false;
  _teamResetLocalLiveState(liveId);
  return true;
}
function _teamLiveMismatchMessage(){
  return '현재 대진과 기존 팀전 링크의 대진이 다릅니다.\n\n기존 회원 링크에 다른 경기가 섞이지 않도록 송출을 막았습니다.\n기존 LIVE를 종료하거나, 이 대진은 새 링크로 다시 시작해 주세요.';
}
function _teamIsTeamLiveData(data){
  if(!data||!Object.keys(data).length)return false;
  const kind=String(data.kind||data.appMode||'');
  if(kind)return kind==='teamLive';
  return data.isTeam===true
    ||data.matchMode==='free'
    ||!!data.rsvpId
    ||data.lateMode==='explicit'
    ||Array.isArray(data.members?.all);
}
function _teamValidateLiveDataForCurrent(data){
  if(!data||!Object.keys(data).length)return true;
  if(!_teamIsTeamLiveData(data)){
    alert('저장된 LIVE ID가 민턴LIVE 링크입니다.\n팀전와 섞이지 않도록 연결을 끊었습니다.');
    _teamResetLocalLiveState(_liveId);
    return false;
  }
  const ownerRsvpId=_currentBracketRsvpId();
  if((ownerRsvpId&&data.rsvpId&&data.rsvpId!==ownerRsvpId)||!_teamExpansionMatches(data)){
    alert(_teamLiveMismatchMessage());
    _teamResetLocalLiveState(_liveId);
    return false;
  }
  // 지문은 둘 다 본다. 서버가 대진을 고치면(임원 대체 투입) 저장된 `bracketKey` 가
  // 잠시 옛것일 수 있는데, 그걸로 "다른 대진"이라 판정하면 관리자가 자기 팀전에서
  // 튕겨 나간다. 하나라도 맞으면 같은 대진으로 본다.
  const liveSigs=[data.bracketKey,_teamLiveSignatureFromData(data)].filter(Boolean);
  const currentSig=_teamLiveSignature();
  if(liveSigs.length&&currentSig&&!liveSigs.includes(currentSig)){
    alert(_teamLiveMismatchMessage());
    _teamResetLocalLiveState(_liveId);
    return false;
  }
  return true;
}

/* 현재 대진·스코어를 직렬화 (뷰어가 읽을 형태) */
function _buildLiveState(){
  _teamRefreshQualityPhase();
  if(_teamQualitySummary?.bracketKey&&_teamQualitySummary.bracketKey!==_teamLiveSignature())_teamQualitySummary=null;
  const isTeam=!!(currentSettings && currentSettings.teamMode);
  const matchMode=isTeam?'team':'free';
  const _s=(v)=>(v==null?'':String(v));
  const matches=currentMatches.map((m,i)=>{
    const win=winOverride[i]||null;
    if(win && !liveWinAt[i]) liveWinAt[i]=Date.now();
    return {
      round:m.round||0, court:m.court||0, type:_s(m.type), num:m.matchNumber||(i+1),
      ...(m.locked?{locked:true}:{}),
      isFiller:!!m.isFiller,
      // 임원이 「미실시」로 표시한 경기 — 안 실으면 관리자 게시가 되돌려 버린다.
      ...(m.voided?{voided:true}:{}),
      t1:[_s(m.team1A&&m.team1A.name), _s(m.team1B&&m.team1B.name)],
      t2:[_s(m.team2C&&m.team2C.name), _s(m.team2D&&m.team2D.name)],
      t1g:[_s(m.team1A&&m.team1A.grade), _s(m.team1B&&m.team1B.grade)],
      t2g:[_s(m.team2C&&m.team2C.grade), _s(m.team2D&&m.team2D.grade)],
      win,
      winAt: win ? (liveWinAt[i]||Date.now()) : null
    };
  });
  const ordered=matches.map((m,i)=>({m,i})).sort((a,b)=>(a.m.round-b.m.round)||(a.m.court-b.m.court));
  ordered.forEach(({m},pos)=>{
    if(!m.winAt) return;
    const next=ordered.slice(pos+1).find(x=>!x.m.win && x.m.court===m.court);
    if(next && !next.m.startAt) next.m.startAt=m.winAt;
  });
  let bW=0,wW=0;
  if(isTeam){
    bW=parseInt(document.getElementById('blueWins')?.textContent||'0',10);
    wW=parseInt(document.getElementById('whiteWins')?.textContent||'0',10);
  }
  // 현재 진행 라운드
  let cur=null;
  const byR={}; currentMatches.forEach((m,idx)=>{(byR[m.round]=byR[m.round]||[]).push(idx);});
  Object.keys(byR).map(Number).sort((a,b)=>a-b).forEach(r=>{
    if(cur===null && !byR[r].every(idx=>_isMatchDone(idx))) cur=r;
  });
  const bn2=teamNames.blue||'청 팀', wn2=teamNames.white||'홍 팀';
  // 팀원 명단 (뷰어에서 팀원 리스트 표시용)
  // 이름+급수+성별 함께 전송 (뷰어 명단 표시용)
  // 단장/부단장 이름 추출
  const _leaderBlue=captains?.blue?.leader||null;
  const _subBlue=captains?.blue?.sub||null;
  const _leaderWhite=captains?.white?.leader||null;
  const _subWhite=captains?.white?.sub||null;
  // 운영진은 팀전에서도 둘 수 있습니다(운영자 2026-08-14 "꼭 필수는 아니니까
  // 설정해둬도 좋을 듯"). 단장 혼자 3코트를 도는 대신 손을 나눌 수 있습니다.
  const resolvedTemporaryOperators=_teamResolveTemporaryOperators(currentParticipants);
  const temporaryOperatorIds=new Set(resolvedTemporaryOperators.map(_teamEnsureMemberId).filter(Boolean));
  const liveMember=p=>{
    const memberId=_teamEnsureMemberId(p);
    return {
      /* `a`(나이대)를 함께 싣습니다. 이게 없어서 임원 화면의 교체 기울기가
         **나이를 못 보고** 있었습니다 — 관리자 대진 생성은 `effLevel` 로 나이를
         반영하는데 교체는 급수 숫자만 봐서, 30대 C를 40대 C로 바꿔도 "그대로"로
         나왔습니다(운영자 2026-08-12 실전 제보). */
      ...(Number.isFinite(p.skillRating)?{skillRating:p.skillRating}:{}),id:memberId,n:p.name||'',l:p.level||0,g:p.gender||'',gr:p.grade||'',a:p.ageGroup||'',
      ...(p.addedByOfficial?{addedByOfficial:true}:{}),
      isGuest:!!p.isGuest,
      isClubOfficial:!!p.isClubOfficial,
      partnerName:p.partnerName||getPartnerOf(p.name)||'',
      isTemporaryOperator:temporaryOperatorIds.has(memberId)
    };
  };
  const membersBlue=isTeam?(teamAssignment?.blue||[]).map(p=>({
    ...liveMember(p),
    isLeader:p.name===_leaderBlue, isSub:p.name===_subBlue
  })):[];
  const membersRed=isTeam?(teamAssignment?.white||[]).map(p=>({
    ...liveMember(p),
    isLeader:p.name===_leaderWhite, isSub:p.name===_subWhite
  })):[];
  const membersAll=isTeam?[]:currentParticipants.map(liveMember);
  const liveOfficial=p=>p?{memberId:_teamEnsureMemberId(p),name:p.name}:null;
  const ownerRsvpId=_currentBracketRsvpId();
  return {
    kind:'teamLive',
    appMode:'teamLive',
    matchMode,
    expansionSupport:1,
    title: (isTeam? (bn2+' vs '+wn2):'팀전 자유 대진'),
    eventLabel:_teamLiveEventLabel(),
    bracketKey:_teamLiveSignature(),
    members: {blue:membersBlue, red:membersRed, all:membersAll},
    officials:{
      temporaryOperators:resolvedTemporaryOperators.map(liveOfficial).filter(Boolean),
      clubOfficials:currentParticipants.filter(p=>p&&p.isClubOfficial).map(liveOfficial),
      // 단장·부단장도 운영자다 — 이 줄이 없으면 정작 팀전을 이끄는 사람이
      // 서버에서 임원으로 인정되지 않아 자기 폰에서 아무것도 못 한다.
      leaders:(isTeam?[_leaderBlue,_subBlue,_leaderWhite,_subWhite]:[])
        .map(name=>currentParticipants.find(p=>p&&p.name===name))
        .map(liveOfficial).filter(Boolean)
    },
    isTeam: !!isTeam, teamBlue:bn2, teamWhite:wn2,
    blueWins:bW||0, whiteWins:wW||0,
    currentRound: (cur==null?0:cur), matches,
    courts: (currentSettings&&currentSettings.courts)||parseInt(document.getElementById('courts')?.value||'3',10)||3,
    pointSystem: (typeof _pointSystem!=='undefined'?_pointSystem:25),
    quality: _teamQualitySummary||null,
    gamesPerPlayer: (currentSettings&&currentSettings.gamesPerPlayer)||4,
    matchStartedAt: _liveMatchStartedAt||null,
    expiresAt: _liveMatchStartedAt?(_liveMatchStartedAt+LIVE_TTL_MS):null,
    resultInputs:_liveResultInputs||{},
    resultConflicts:_liveResultConflicts||{},
    rsvpId:ownerRsvpId||null,
    lateMode:'explicit',
    attendance:null,
    attendanceSeeded:null,
    attendanceMode:null,
    updatedAt: Date.now()
  };
}

function _teamRefreshQualityPhase(){
  if(_teamQualitySummary?.decisionVersion===1&&_teamQualitySummary.decisionPhase!==_teamDecisionPhase()){
    renderQualityDashboard(currentMatches,currentParticipants,currentSettings);
  }
}

function _liveKey(name){
  return encodeURIComponent(String(name||'')).replace(/[.#$[\]\/]/g,'_');
}
function _rsvpMergeLateMap(base={}){
  const out={...(base||{})};
  if(!_rsvpId)return out;
  const memberIds=new Set(_rsvpSessionMembers().map(m=>m.id));
  _rsvpResponseList().forEach(r=>{
    if(memberIds.size&&!memberIds.has(r.memberId||r.id))return;
    const name=r.memberName||r.name||'';
    if(!name)return;
    const key=_liveKey(name);
    if(_rsvpIsLate(r.status))out[key]={name,team:'',ts:r.updatedAt||Date.now(),source:'member-late'};
    else delete out[key];
  });
  return out;
}
function _rsvpPartyMap(){
  const out={};
  if(!_rsvpId)return out;
  const memberIds=new Set(_rsvpSessionMembers().map(m=>m.id));
  _rsvpResponseList().forEach(r=>{
    if(!memberIds.has(r.memberId||r.id))return;
    if(!r.party)return;
    const name=r.memberName||r.name||'';
    if(!name)return;
    out[_liveKey(name)]={name,team:'',ts:r.updatedAt||Date.now(),source:'rsvp-party'};
  });
  return out;
}
function _liveParticipantStateMap(map){
  const names=new Set((currentParticipants||[]).map(p=>String(p&&p.name||'').trim()).filter(Boolean));
  const out={};
  Object.values(map||{}).forEach(v=>{
    const name=String(v&&v.name||'').trim();
    if(!name||!names.has(name))return;
    out[_liveKey(name)]={...v,name};
  });
  return out;
}
function _teamLegacyLateMap(data){
  if(!data||(!data.attendanceSeeded&&data.attendanceMode!=='rsvp'))return {};
  const arrived=data.attendance||{};
  const out={};
  const members=data.members||{};
  const add=(list,team)=>{
    (list||[]).forEach(p=>{
      const name=String(p?.n||p?.name||'').trim();
      if(!name||arrived[_liveKey(name)])return;
      out[_liveKey(name)]={name,team,ts:data.updatedAt||Date.now(),source:'legacy-rsvp-late'};
    });
  };
  add(members.blue,'blue');
  add(members.red,'red');
  add(members.all,'all');
  return out;
}
function _liveHas(map,name){
  return !!(map && map[_liveKey(name)]);
}
function _duplicateNames(list=currentParticipants){
  const counts={};
  (list||[]).forEach(p=>{
    const n=String(p&&p.name||'').trim();
    if(n) counts[n]=(counts[n]||0)+1;
  });
  return Object.keys(counts).filter(n=>counts[n]>1);
}
function _liveNamesPreview(names,max=5){
  if(!names||!names.length) return '없음';
  const shown=names.slice(0,max).map(esc).join(', ');
  return shown+(names.length>max?` 외 ${names.length-max}명`:'');
}
function _upcomingLiveNames(){
  if(!currentMatches.length) return [];
  const courtCount=Math.max(1,parseInt(currentSettings?.courts||document.getElementById('courts')?.value||'4',10)||4);
  const pending=currentMatches.map((m,i)=>({m,i}))
    .filter(x=>!_isMatchDone(x.i))
    .sort((a,b)=>(a.m.round-b.m.round)||(a.m.court-b.m.court))
    .slice(0,courtCount);
  const seen=new Set(), names=[];
  pending.forEach(({m})=>[m.team1A,m.team1B,m.team2C,m.team2D].forEach(p=>{
    const n=p&&p.name;
    if(n&&!seen.has(n)){seen.add(n);names.push(n);}
  }));
  return names;
}
/**
 * 남은 시간 — 회원 화면(`_liveTimeLeft`)과 **같은 방식**으로 잽니다.
 * 끝난 라운드의 실제 소요를 먼저 보고, 잴 게 없을 때만 점수제 어림값을 씁니다.
 * 두 화면이 다른 숫자를 말하면 임원과 관리자가 서로 다른 답을 하게 됩니다.
 */
function _teamRoundsLeftInfo(){
  const ms=currentMatches||[];
  if(!ms.length)return null;
  const rounds=[...new Set(ms.map(m=>Number(m&&m.round)||0))].filter(Boolean).sort((a,b)=>a-b);
  if(!rounds.length)return null;
  const inRound=r=>ms.filter(m=>Number(m&&m.round)===r);
  const doneRounds=rounds.filter(r=>inRound(r).every(m=>_isMatchDone(ms.indexOf(m))));
  const left=rounds.length-doneRounds.length;
  if(left<=0)return {left:0,minutes:0,perRound:0,basis:'done',endAt:0};
  let sum=0,n=0;
  doneRounds.forEach(r=>{
    const list=inRound(r);
    const starts=list.map(m=>Number(m&&m.startAt)||0).filter(Boolean);
    const ends=list.map((m,i)=>Number(liveWinAt[ms.indexOf(m)])||0).filter(Boolean);
    if(!starts.length||!ends.length)return;
    const span=Math.max(...ends)-Math.min(...starts);
    if(span>0&&span<3*60*60*1000){ sum+=span/60000; n++; }
  });
  const guess=_POINT_MINUTES[_pointSystem]||15;
  const perRound=n?Math.round(sum/n):guess;
  const minutes=Math.max(1,Math.round(perRound*left));
  return {left,minutes,perRound,basis:n?'실측':'예상',endAt:Date.now()+minutes*60000};
}
function _teamFmtMinutes(mm){
  const m=Math.max(0,Math.round(Number(mm)||0));
  if(m<60)return m+'분';
  const h=Math.floor(m/60),r=m%60;
  return r?h+'시간 '+r+'분':h+'시간';
}
function _teamFmtClock(ts){
  const t=Number(ts)||0; if(!t)return '';
  const dt=new Date(t); if(isNaN(dt.getTime()))return '';
  return ('0'+dt.getHours()).slice(-2)+':'+('0'+dt.getMinutes()).slice(-2);
}
function _renderLiveOpsSummary(){
  const el=document.getElementById('liveOpsSummary');
  if(!el) return;
  if(!_liveOn || !currentParticipants.length){
    el.classList.add('hidden');
    el.innerHTML='';
    return;
  }
  const names=currentParticipants.map(p=>p.name).filter(Boolean);
  const lateNames=names.filter(n=>_liveHas(_liveLate,n));
  const upcoming=_upcomingLiveNames();
  const upcomingLate=upcoming.filter(n=>_liveHas(_liveLate,n));
  const partyNames=names.filter(n=>_liveHas(_liveParty,n));
  const dups=_duplicateNames(currentParticipants);
  const conflictCount=Object.values(_liveResultConflicts||{}).reduce((sum,v)=>sum+Object.keys(v||{}).length,0);
  // 임원이 현장에서 한 대체 투입 — 최근 것부터 보여줍니다(누가 바꿨는지 되짚을 수 있게).
  const subs=Array.isArray(_liveSubstitutions)?_liveSubstitutions:[];
  const subPreview=subs.slice(-3).reverse()
    .map(s=>`${s&&s.matchNum?`${s.matchNum}번 `:''}${(s&&s.out)||'?'}→${(s&&s.in)||'?'}${s&&s.by?` (${s.by})`:''}`)
    .join(' · ')||'교체 없음';
  // 「몇 시에 끝나요?」 — 라운드가 끝날 때마다 다시 잰 값입니다.
  const pace=_teamRoundsLeftInfo();
  const paceCard=pace
    ? (pace.left<=0
        ? `<div class="live-ops-card"><div class="live-ops-l">남은 시간</div>
             <div class="live-ops-v">종료</div>
             <div class="live-ops-names">모든 경기가 끝났습니다</div></div>`
        : `<div class="live-ops-card"><div class="live-ops-l">남은 시간</div>
             <div class="live-ops-v">${_teamFmtMinutes(pace.minutes)}</div>
             <div class="live-ops-names">${pace.left}라운드 · ${_teamFmtClock(pace.endAt)} 끝 예정 · 라운드당 ${pace.perRound}분 ${pace.basis}</div></div>`)
    : '';
  el.classList.remove('hidden');
  el.innerHTML=`
    ${paceCard}
    <div class="live-ops-card ${lateNames.length?'warn':''}">
      <div class="live-ops-l">제외</div>
      <div class="live-ops-v">${lateNames.length}명</div>
      <div class="live-ops-names">${lateNames.length?_liveNamesPreview(lateNames):'제외 표시 없음'}</div>
    </div>
    <div class="live-ops-card ${upcomingLate.length?'warn':''}">
      <div class="live-ops-l">다음 경기 제외</div>
      <div class="live-ops-v">${upcomingLate.length}명</div>
      <div class="live-ops-names">${upcomingLate.length?_liveNamesPreview(upcomingLate):'대체 확인 없음'}</div>
    </div>
    <div class="live-ops-card party">
      <div class="live-ops-l">뒷풀이</div>
      <div class="live-ops-v">${partyNames.length}명</div>
      <div class="live-ops-names">${_liveNamesPreview(partyNames)}</div>
    </div>
    ${conflictCount?`<div class="live-ops-card warn">
      <div class="live-ops-l">승패 확인</div>
      <div class="live-ops-v">${conflictCount}건</div>
      <div class="live-ops-names">서로 다른 승패 입력이 있어 확인 필요</div>
    </div>`:''}
    ${subs.length?`<div class="live-ops-card">
      <div class="live-ops-l">임원 교체</div>
      <div class="live-ops-v">${subs.length}건</div>
      <div class="live-ops-names">${esc(subPreview)}</div>
    </div>`:''}
    ${dups.length?`<div class="live-ops-dups">동명이인: ${_liveNamesPreview(dups,8)} · 늦음/뒷풀이 표시가 합쳐질 수 있어 이름 뒤에 A/B 같은 구분자를 붙여주세요.</div>`:''}`;
}

/* 승패는 **경기 번호**로 맞춥니다. 예전에는 `라운드_코트` 로 맞췄는데, 코트는
   임원이 고칠 수 있는 값이라 한 번 바꾸면 **승패가 다른 경기에 옮겨 붙었습니다**
   — 1번 경기의 결과가 2번 경기로 갔습니다(실측 확인, 2026-08-12).
   경기 번호는 대진이 만들어질 때 정해지고 바뀌지 않습니다. */
function _syncLiveWinsFromData(data){
  if(!currentMatches.length || !data || !Array.isArray(data.matches)) return;
  const fbWinMap={}, fbWinAtMap={};
  data.matches.forEach((fm,i)=>{
    const key=Number(fm.num)||(i+1);
    fbWinMap[key]=fm.win||null;
    fbWinAtMap[key]=fm.winAt||null;
  });
  let changed=false;
  currentMatches.forEach((m,i)=>{
    const key=Number(m.matchNumber)||(i+1);
    const next=fbWinMap[key]||null;
    const cur=winOverride[i]||null;
    if(next!==cur){
      if(next) winOverride[i]=next;
      else delete winOverride[i];
      changed=true;
    }
    if(next && fbWinAtMap[key]) liveWinAt[i]=fbWinAtMap[key];
    if(!next) delete liveWinAt[i];
  });
  if(changed) updateScores();
}

/* ── 임원 운영을 서버에서 받아 적기 (v1.10.568) ─────────────────────────────
   운영자 2026-08-13: "관리자는 최초 게임을 생성하는 역할만 하고 이후는 임원이
   모두 운영하는 민턴라이브 방식… 임원 운영을 중심으로 서버 동기화".

   임원이 대체 투입을 하면 **서버의 대진이 바뀐다.** 관리자 화면은 자기 로컬
   대진을 그대로 들고 있어서, 손대지 않으면 두 가지가 깨진다:
     1) 승패를 하나 누르는 순간 `pushLiveState()` 가 **옛 명단으로 덮어쓴다**
        — 임원이 현장에서 한 교체가 소리 없이 사라진다
     2) 앱을 다시 열면 대진 지문이 달라 "다른 대진입니다"로 **연결이 끊긴다**
        (`_teamValidateLiveDataForCurrent`)

   그래서 서버를 진실로 보고 로컬을 맞춘다. 다만 **구조가 같을 때만** — 경기
   번호와 라운드를 보존하고 오늘 명단의 이름만 쓴다. 경기 수의 증가는
   서버가 같은 중계의 증설로 표시한 경우에만 별도로 확인한다. */
const _TEAM_MATCH_SLOTS=[['team1A','t1',0],['team1B','t1',1],['team2C','t2',0],['team2D','t2',1]];
let _teamExpansionAnchor=null;
let _teamSeenWins='';
function _teamWinKey(matches){
  return JSON.stringify(matches.map(m=>[m.num,m.win||'',m.winAt||0]));
}

// 재접속 전에는 저장본에서 가져온 시작 시각을 쓴다. 같은 코드로 열린 다른
// 운동이나, 뒤늦게 수신한 옛 대진이 명단과 승패를 바꾸지 못하게 한다.
function _teamExpansionMatches(data){
  const e=data?.expansion,previous=_teamExpansionAnchor;
  if(!e){
    if(previous?.revision)return false;
    if(!data?.matches||typeof _liveId==='undefined')return true;
    const expected=_liveMatchStartedAt||previous?.matchStartedAt;
    return (!expected||!data.matchStartedAt||expected===data.matchStartedAt)&&
      (!previous?.liveId||previous.liveId===_liveId)&&
      (!data.rsvpId||!_currentBracketRsvpId()||data.rsvpId===_currentBracketRsvpId());
  }
  const rows=data.matches,started=_liveMatchStartedAt||previous?.matchStartedAt;
  if(!currentSettings?.teamMode||data.matchMode!=='team'||!Array.isArray(rows)||!Array.isArray(data.rosterEdits||[])||
      !Number.isSafeInteger(started)||started<=0||started!==data.matchStartedAt||started!==e.matchStartedAt||
      (previous?.liveId&&previous.liveId!==_liveId)||(_currentBracketRsvpId()||null)!==(data.rsvpId||null)||
      e.v!==1||!Number.isSafeInteger(e.revision)||e.revision<1||e.revision<(previous?.revision||0)||
      !Number.isSafeInteger(e.baseCount)||e.baseCount<1||e.baseCount>currentMatches.length||
      (previous?.revision?previous.baseCount!==e.baseCount:currentMatches.length!==e.baseCount)||
      rows.length<currentMatches.length||(previous?.revision===e.revision&&rows.length!==currentMatches.length))return false;
  const names=new Set(currentParticipants.map(p=>_teamLiveSigName(p.name)));
  for(const edit of data.rosterEdits||[]){
    const n=_teamLiveSigName(edit?.name);
    if(edit?.action==='add')names.add(n);
    else if(edit?.action==='remove')names.delete(n);
  }
  const occupied=new Set(),nums=new Set(),players=new Set();
  for(const row of rows){
    if(!row||!Number.isSafeInteger(row.num)||row.num<1||row.num>rows.length||nums.has(row.num)||
        !Number.isSafeInteger(row.round)||row.round<1||!Number.isSafeInteger(row.court)||row.court<1||
        !['여복','남복','혼복','보정','종목 미확인'].includes(row.type)||
        row.court>currentSettings.courts||!Array.isArray(row.t1)||row.t1.length!==2||
        !Array.isArray(row.t2)||row.t2.length!==2)return false;
    nums.add(row.num);
    const local=currentMatches[row.num-1];
    if(local&&(row.num!==local.matchNumber||row.round!==local.round))return false;
    const court=row.round+'/'+row.court;
    if(occupied.has(court))return false;
    occupied.add(court);
    for(const name of [...row.t1,...row.t2]){
      const n=_teamLiveSigName(name);
      const seat=row.round+'/'+n;
      if(!n||!names.has(n)||(!row.voided&&players.has(seat)))return false;
      if(!row.voided)players.add(seat);
    }
  }
  return data.bracketKey===_teamLiveSignatureFromData(data);
}

function _teamRecountAssignments(){
  const byName=new Map();
  for(const p of currentParticipants){
    byName.set(p.name,p);
    p.gamesPlayed=p.lastRoundPlayed=p.menDoublesPlayed=p.womenDoublesPlayed=p.mixedDoublesPlayed=p.adjustmentPlayed=0;
  }
  for(const m of currentMatches){
    if(m.voided)continue;
    const kind=m.type==='남복'?'menDoublesPlayed':m.type==='여복'?'womenDoublesPlayed':m.type==='혼복'?'mixedDoublesPlayed':'adjustmentPlayed';
    for(const [slot] of _TEAM_MATCH_SLOTS){
      const p=byName.get(m[slot]?.name);
      if(p){p.gamesPlayed++;p[kind]++;p.lastRoundPlayed=Math.max(p.lastRoundPlayed,m.round);}
    }
  }
}
function _teamAdoptServerMatches(data){
  const rows=(data&&Array.isArray(data.matches))?data.matches:null;
  const skip={applied:false,changed:0,swaps:[]};
  if(!rows||!rows.length||!currentMatches.length)return skip;
  if(rows.length!==currentMatches.length&&(!data.expansion||!_teamExpansionMatches(data)))return skip;
  const byNum=new Map();
  rows.forEach((row,i)=>{ if(row)byNum.set(Number(row.num)||(i+1),row); });
  const plan=[];
  for(let i=0;i<currentMatches.length;i++){
    const local=currentMatches[i];
    const row=byNum.get(Number(local.matchNumber)||(i+1));
    if(!row)return skip;
    if(Number(row.round||0)!==Number(local.round||0))return skip;
    /* **코트는 서버를 따라갑니다** — 임원이 고칠 수 있는 값이기 때문입니다
       (`team-official-court`). 예전에는 코트가 다르면 여기서 통째로 포기해서,
       임원이 코트를 한 번 바꾸면 그 뒤의 **대체 투입까지 영영 반영되지 않고**
       관리자가 옛 코트로 되돌려 놓았습니다(실측 확인, 2026-08-12). */
    for(const [slot,side,pos] of _TEAM_MATCH_SLOTS){
      const want=_teamLiveSigName((row[side]||[])[pos]);
      const have=_teamLiveSigName(local[slot]&&local[slot].name);
      if(!want||want===have)continue;
      const player=currentParticipants.find(p=>_teamLiveSigName(p&&p.name)===want);
      // 오늘 명단에 없는 이름이면 교체가 아니라 다른 대진일 수 있다 — 받아 적지 않는다.
      if(!player)return skip;
      plan.push({index:i,slot,player,out:(local[slot]&&local[slot].name)||'',in:player.name});
    }
  }
  // 새 경기 번호는 뒤에 붙이되 라운드와 코트는 서버 값을 따른다.
  // 기존 승패는 배열 인덱스에 연결되어 있으므로 원본 배열을 정렬하지 않는다.
  const appended=[];
  for(let num=currentMatches.length+1;num<=rows.length;num++){
    const row=byNum.get(num);
    const next={matchNumber:num,round:row.round,court:row.court,type:row.type,
      ...(row.locked?{locked:true}:{}),
      isFiller:!!row.isFiller,team1Side:'청팀',voided:!!row.voided};
    for(const [slot,side,pos] of _TEAM_MATCH_SLOTS){
      next[slot]=currentParticipants.find(p=>_teamLiveSigName(p.name)===_teamLiveSigName(row[side][pos]));
      if(!next[slot])return skip;
    }
    _teamRecalcMatchLevels(next);
    appended.push(next);
  }
  // 임원이 바꾼 코트·종목·미실시 상태를 다음 게시에 보존한다.
  let metadataChanges=0;
  currentMatches.forEach((local,i)=>{
    const row=byNum.get(Number(local.matchNumber)||(i+1));
    if(!row)return;
    if(row.locked===true&&!local.locked){local.locked=true;metadataChanges++;}
    const want=row.voided===true;
    if(want!==(local.voided===true)){
      if(want)local.voided=true; else delete local.voided;
      metadataChanges++;
    }
    const court=Number(row.court||0);
    if(court&&court!==Number(local.court||0)){ local.court=court; metadataChanges++; }
    if(row.type!==local.type&&['여복','남복','혼복','보정','종목 미확인'].includes(row.type)){
      local.type=row.type;
      metadataChanges++;
    }
  });
  plan.forEach(({index,slot,player})=>{
    const local=currentMatches[index];
    // 청/홍은 대진이 만들어질 때 정해진 그대로 둔다(상대 팀 땜방이 팀 점수를 뒤집지 않게).
    if(!local.team1Side)local.team1Side=(local.team1A&&local.team1A.team)||'';
    local[slot]=player;
  });
  for(const index of new Set(plan.map(change=>change.index)))_teamRecalcMatchLevels(currentMatches[index]);
  currentMatches.push(...appended);
  return {applied:true,added:appended.length,changed:plan.length+metadataChanges+appended.length,swaps:plan.map(p=>({out:p.out,in:p.in}))};
}
/**
 * 임원이 현장에서 고친 **명단**을 관리자도 따라갑니다.
 *
 * 이게 없으면 임원이 넣은 선수가 다음 게시 한 번에 지워집니다 — `_buildLiveState`
 * 는 명단을 관리자 쪽 `teamAssignment` 에서 다시 만들기 때문입니다. 게다가
 * 관리자가 모르는 이름이 대진에 있으면 `_teamAdoptServerMatches` 가 통째로
 * 포기해서, **대체 투입 반영까지 같이 멈춥니다.**
 *
 * `rosterEdits` 는 서버에 순서대로 쌓이는 목록입니다. 매번 처음부터 훑어
 * "이미 반영됐으면 건너뛰기" 로 처리하므로 몇 번을 읽어도 결과가 같습니다.
 */
function _teamAdoptServerRoster(data){
  const edits=(data&&Array.isArray(data.rosterEdits))?data.rosterEdits:[];
  const outcome={applied:false,added:[],removed:[]};
  if(!edits.length) return outcome;
  const has=name=>currentParticipants.some(p=>_teamLiveSigName(p&&p.name)===_teamLiveSigName(name));
  edits.forEach(edit=>{
    const name=String((edit&&edit.name)||'').trim();
    if(!name) return;
    if(edit.action==='add'){
      if(has(name)) return;
      const side=String(edit.team||'')==='red'?'red':'blue';
      const source=(data.members?.[side]||data.members?.all||[]).find(p=>_teamLiveSigName(p.n||p.name)===_teamLiveSigName(name));
      const player={name,memberId:String(source?.id||source?.memberId||''),
        level:Number(source?.l??edit.level)||4,grade:String(source?.gr||edit.grade||''),
        gender:String(source?.g||edit.gender||''),ageGroup:source?.a||source?.ageGroup||edit.ageGroup||'',addedByOfficial:true,
        ...(Number.isFinite(source?.skillRating)?{skillRating:source.skillRating}:{}),
        isGuest:true,isClubOfficial:false,
        team:currentSettings&&currentSettings.teamMode?(side==='red'?'홍팀':'청팀'):''};
      _teamEnsureMemberId(player);
      currentParticipants.push(player);
      if(teamAssignment){
        const bucket=side==='red'?'white':'blue';
        teamAssignment[bucket]=Array.isArray(teamAssignment[bucket])?teamAssignment[bucket]:[];
        teamAssignment[bucket].push(player);
      }
      outcome.added.push(name);
    }else if(edit.action==='remove'){
      if(!has(name)) return;
      const keep=p=>_teamLiveSigName(p&&p.name)!==_teamLiveSigName(name);
      currentParticipants=currentParticipants.filter(keep);
      if(teamAssignment){
        ['blue','white'].forEach(bucket=>{
          if(Array.isArray(teamAssignment[bucket]))teamAssignment[bucket]=teamAssignment[bucket].filter(keep);
        });
      }
      outcome.removed.push(name);
    }
  });
  outcome.applied=!!(outcome.added.length||outcome.removed.length);
  return outcome;
}

/* 받아 적은 뒤 화면·점수·저장까지 맞춥니다. 바뀐 게 없으면 아무것도 하지 않습니다. */
function _teamAdoptServerMatchesAndRender(data,opts={}){
  if(!_teamExpansionMatches(data))return {applied:false,changed:0,swaps:[],blocked:true};
  // 명단이 먼저입니다. 대진에 실린 새 이름을 관리자가 알아야 교체가 반영됩니다.
  const roster=_teamAdoptServerRoster(data);
  const outcome=_teamAdoptServerMatches(data);
  if(data?.expansion&&outcome.applied){
    const e=data.expansion;
    _teamExpansionAnchor={liveId:_liveId,matchStartedAt:e.matchStartedAt,revision:e.revision,baseCount:e.baseCount};
  }
  outcome.rosterChanged=roster.applied;
  if(!outcome.changed && !roster.applied)return outcome;
  _teamRecountAssignments();
  if(typeof _teamQualitySummary!=='undefined')_teamQualitySummary=null;
  if(roster.applied&&typeof renderTeamList==='function'&&teamAssignment)renderTeamList();
  if(currentMatches.length)renderResults(currentMatches,currentParticipants,currentSettings);
  updateScores();   // 팀 합계 재계산 + 저장 예약 + (중계 중이면) 바뀐 명단으로 재게시
  saveState();
  if(opts.notify!==false){
    if(roster.applied){
      const bits=[];
      if(roster.added.length)bits.push(`추가 ${roster.added.join(', ')}`);
      if(roster.removed.length)bits.push(`제외 ${roster.removed.join(', ')}`);
      showWarn(`임원이 명단을 고쳤습니다 — ${bits.join(' · ')}. 관리자 명단도 맞췄습니다.`);
    }
    if(outcome.added){
      showWarn('임원이 '+outcome.added+'경기를 추가했습니다. 총 '+currentMatches.length+'경기로 맞췄습니다.');
    }else if(outcome.swaps.length){
      const preview=outcome.swaps.slice(0,3).map(s=>`${s.out}→${s.in}`).join(', ');
      const more=outcome.swaps.length>3?` 외 ${outcome.swaps.length-3}건`:'';
      showWarn(`임원이 현장에서 대체 투입했습니다 — ${preview}${more}. 대진을 서버 기준으로 맞췄습니다.`);
    }
  }
  return outcome;
}

function _unbindLiveAdminListener(){
  if(_liveAdminRef&&_liveAdminHandler){
    try{_liveAdminRef.off('value',_liveAdminHandler);}catch(e){}
  }
  _liveAdminRef=null;_liveAdminHandler=null;_liveAdminId=null;
}
function _bindLiveAdminListener(){
  if(!_fbDb||!_liveId) return;
  if(_liveAdminRef&&_liveAdminId===_liveId) return;
  _unbindLiveAdminListener();
  _liveAdminId=_liveId;
  _liveAdminRef=_fbDb.ref('live/'+_liveId);
  _liveAdminHandler=snap=>{
    const data=(snap&&snap.exists&&snap.exists())?(snap.val()||{}):{};
    if(!Array.isArray(data.matches)||!_teamExpansionMatches(data))return;
    _teamSeenWins=_teamWinKey(data.matches);
    if(globalThis.KokTeamPredictionRecap?.setOfficialFinish(!!data.finishedAt))scheduleSave();
    _liveLate=data.late||_teamLegacyLateMap(data);
    _liveParty=data.party||{};
    _liveResultInputs=data.resultInputs||{};
    _liveResultConflicts=data.resultConflicts||{};
    _liveSubstitutions=Array.isArray(data.substitutions)?data.substitutions:[];
    temporaryOperators=_teamNormalizeTemporaryOperators(data.officials?.temporaryOperators);
    _teamResolveTemporaryOperators(currentParticipants);
    // 임원 교체를 먼저 받아 적는다 — 그래야 승패 동기화가 옳은 명단 위에서 돈다.
    // 반영하는 동안은 게시를 멈춘다(서버가 진실이므로 되쏠 이유가 없다).
    _liveApplyingServer=true;
    try{
      const outcome=_teamAdoptServerMatchesAndRender(data);
      _syncLiveWinsFromData(data);
      if(outcome.rosterChanged||outcome.added)_teamSyncLiveRsvp();
    }finally{ _liveApplyingServer=false; }
    _renderLiveOpsSummary();
    renderTeamTemporaryOperatorPanel();
    renderAutoFlowDashboard();
  };
  _liveAdminRef.on('value',_liveAdminHandler);
}

/* 실시간 중계 시작 */
async function startLiveBroadcast(){
  if(globalThis.MintonVault?.operate?.())return;
  if(!currentMatches.length){ alert('대진표를 먼저 생성하세요.'); return; }
  const dups=_duplicateNames(currentParticipants);
  if(dups.length&&!confirm('동명이인이 있습니다.\n\n'+dups.join(', ')+'\n\n늦음/뒷풀이 표시가 같은 이름으로 합쳐질 수 있어요.\n가능하면 이름 뒤에 A/B 같은 구분자를 붙이는 것을 권장합니다.\n\n그래도 중계를 시작할까요?')) return;
  if(!_fbInit()){ alert('실시간 서버 연결에 실패했어요. 네트워크를 확인해주세요.'); return; }
  _rsvpEnsureCurrentEventLink({silent:true});
  if(!_liveId) _liveId=_genLiveId();
  // 오래된 중계 데이터 자동 정리 (48시간 경과분 삭제) — 새 중계 시작하는 김에 청소
  const previousStartedAt=_liveMatchStartedAt,previousFinishedAt=_teamFinishedAt,previousLiveOn=_liveOn;
  try{
    const liveRef=_fbDb.ref('live/'+_liveId);
    const prev=await liveRef.once('value');
    const prevData=(prev&&prev.exists())?(prev.val()||{}):{};
    _teamAdoptServerMatchesAndRender(prevData);
    if(!_teamValidateLiveDataForCurrent(prevData))return;
    const prediction=currentSettings.teamMode?globalThis.KokTeamPredictionRecap?.preparePublication(
      currentMatches,currentParticipants,_liveId,!!prev&&!prev.exists(),
      !!(_liveMatchStartedAt||_teamFinishedAt)||currentMatches.some((_,i)=>_isMatchDone(i))):null;
    _liveOn=true;
    temporaryOperators=prevData.officials?_teamNormalizeTemporaryOperators(prevData.officials.temporaryOperators):_teamNormalizeTemporaryOperators(temporaryOperators);
    _teamFinishedAt=null;
    _teamResolveTemporaryOperators(currentParticipants);
    _liveMatchStartedAt=prevData.matchStartedAt||Date.now();
    const ownerRsvpId=_currentBracketRsvpId();
    const activeRsvpOwns=!!(_rsvpId && ownerRsvpId && _rsvpId===ownerRsvpId);
    const sameRsvp=!!(ownerRsvpId && prevData.rsvpId===ownerRsvpId);
    const prevLate=sameRsvp?_liveParticipantStateMap(prevData.late||_teamLegacyLateMap(prevData)):{};
    _liveLate=activeRsvpOwns?_rsvpMergeLateMap(prevLate):prevLate;
    _liveParty={...(sameRsvp?_liveParticipantStateMap(prevData.party||{}):{}),...(activeRsvpOwns?_rsvpPartyMap():{})};
    _liveResultInputs=prevData.resultInputs||{};
    _liveResultConflicts=prevData.resultConflicts||{};
    if(prevData.expansion||prevData.expansionSupport===1){
      _teamSeenWins=_teamWinKey(prevData.matches);
      _liveApplyingServer=true;
      try{_syncLiveWinsFromData(prevData);}finally{_liveApplyingServer=false;}
    }
    const state={..._buildLiveState(),late:_liveLate||{},party:_liveParty||{}};
    if(currentSettings.teamMode&&(prevData.expansionSupport===1||prevData.expansion)){
      if(!await _teamPublishCurrent(liveRef,state))throw Error('임원이 대진을 변경했습니다. 다시 연결해 주세요.');
    }else await liveRef.update(state);
    void _teamWarmCourt(liveRef.key,state);
    if(currentSettings.teamMode&&!prevData.voiceSeal&&globalThis.VoicePublisher){
      const gameId=liveRef.key,start=state.matchStartedAt;
      void globalThis.VoicePublisher.publish({mode:'team',gameId,start,ref:()=>liveRef,
        players:currentParticipants,clubs:rosters.clubs,memberId:_rsvpMemberId,
        current:s=>_liveOn&&_liveId===gameId&&_liveMatchStartedAt===start&&
          s.bracketKey===state.bracketKey&&(s.rsvpId||null)===(state.rsvpId||null)});
    }
    if(typeof _teamWinKey==='function')_teamSeenWins=_teamWinKey(state.matches);
    globalThis.KokTeamPredictionRecap?.restore(prediction,true,!!prevData.finishedAt);
  }catch(e){
    _liveOn=previousLiveOn;_liveMatchStartedAt=previousStartedAt;_teamFinishedAt=previousFinishedAt;
    alert('업로드 실패: '+e.message);_updateLiveUI();_renderLiveOpsSummary();return;
  }
  _bindLiveAdminListener();
  _renderLiveOpsSummary();
  _teamSaveLiveId(_liveId);
  _updateLiveUI();
  saveState();
  await rsvpPushEventState();
  if(typeof _teamSyncLiveRsvp==='function')await _teamSyncLiveRsvp();
}

// 게시된 현재·이후 라운드의 코트와 선수 순서만 비교한다. 점수·시계·운영진 변경은 재요청하지 않는다.
async function _teamWarmCourt(gameId,state){
  let job;
  try{
    if(!_liveOn||gameId!==_liveId||state.matchStartedAt!==_liveMatchStartedAt||
        !/^[A-Z0-9]{6}$/.test(gameId)||new URLSearchParams(globalThis.location?.search).has('sample'))return;
    const matches=state.matches.filter(m=>!m.reservationCancelledAt).sort((a,b)=>a.round-b.round||a.court-b.court);
    const open=matches.filter(m=>!m.win&&!m.voided);
    if(!open.length||state.finishedAt){_teamWarmCourt.current=null;return;}
    const round=(open.find(m=>m.round===state.currentRound)||open[0]).round;
    const active=matches.filter(m=>m.round===round).map(m=>({
      round,court:m.court,t1:m.t1,t2:m.t2,done:!!(m.win||m.voided)
    }));
    const names=['blue','red','all'].flatMap(k=>state.members[k]||[])
      .map(p=>String(typeof p==='string'?p:p.n||p.name||'').trim().normalize());
    const viewer=names.find((n,i)=>n&&n.length<=80&&!/[\x00-\x1f<>@#?=&/]|[0-9a-f]{32}/i.test(n)&&names.lastIndexOf(n)===i&&names.indexOf(n)===i);
    if(!viewer)return;
    const key=JSON.stringify([gameId,state.matchStartedAt,round,
      matches.filter(m=>m.round>=round).map(m=>[m.round,m.court,m.t1,m.t2])]);
    const last=_teamWarmCourt.current;
    if(last?.key===key&&(!last.retryAt||Date.now()<last.retryAt))return;
    job=_teamWarmCourt.current={key,retried:last?.key===key};
    if(!globalThis.CourtCall?.warm)await import('./court-call.js?v='+APP_VERSION);
    if(job!==_teamWarmCourt.current||!_liveOn||gameId!==_liveId||state.matchStartedAt!==_liveMatchStartedAt)return;
    if(await globalThis.CourtCall.warm({gameId,viewer},{round,active,next:[],published:state.matchStartedAt,fixture:key}))return;
  }catch{/* 호명 준비 실패는 게시 결과에 영향을 주지 않는다. */}
  if(job&&!job.retried)job.retryAt=Date.now()+30000;
}

function _teamStoredLiveMatchesCurrentBracket(savedId){
  if(!savedId||!currentMatches.length)return false;
  try{
    _teamMigrateLegacySaveKey();
    const raw=localStorage.getItem(SAVE_KEY);
    if(!raw)return true;
    const state=migrateStateIfNeeded(JSON.parse(raw));
    if(_teamIsDailyBracketState(state))return true;
    if(state.liveId&&state.liveId!==savedId)return false;
    if(!state.matches||!state.matches.length)return true;
    const savedSig=_teamLiveSignatureFromMatches(state.matches);
    const currentSig=_teamLiveSignature();
    return !savedSig||!currentSig||savedSig===currentSig;
  }catch(e){return true;}
}
function _teamHasResumeLiveHint(){
  const savedId=_teamStoredLiveId();
  return !_liveOn && !!currentMatches.length && !!savedId && _teamStoredLiveMatchesCurrentBracket(savedId);
}
function _teamLiveResumeLabel(){
  return '팀전 이어가기';
}

/* 앱 재시작 시 중계 자동 재연결 */
async function _tryResumeLive(opts={}){
  const manual=!!opts.manual;
  if(_liveOn) return true; // 이미 중계 중
  const savedId=_teamStoredLiveId();
  if(!savedId) return false;
  const savedFromTeamKey=(()=>{try{return localStorage.getItem(TEAM_LIVE_STORAGE_KEY)===savedId;}catch(e){return false;}})();
  if(!_fbInit()){
    if(manual)alert('팀전 서버 연결에 실패했어요. 네트워크를 확인한 뒤 다시 눌러주세요.');
    return false;
  }
  try{
    const snap=await _fbDb.ref('live/'+savedId).once('value');
    if(!snap.exists()){
      _teamClearStoredLiveId(savedId);
      _updateLiveUI();
      if(manual)alert('이어 켤 팀전 데이터를 찾지 못했어요. 새 중계를 시작해 주세요.');
      return false;
    }
    const data=snap.val();
    if(!_teamIsTeamLiveData(data)){
      if(savedFromTeamKey)_teamClearStoredLiveId(savedId);
      _updateLiveUI();
      if(manual)alert('저장된 LIVE가 팀전가 아니어서 이어 켤 수 없습니다.');
      return false;
    }
    _liveId=savedId;
    // 임원 교체를 먼저 받아 적는다 — 안 그러면 대진 지문이 달라져 "다른 대진"으로 끊긴다.
    _teamAdoptServerMatchesAndRender(data);
    if(!_teamValidateLiveDataForCurrent(data)){_updateLiveUI();return false;}
    _liveId=null;
    const ownerRsvpId=_currentBracketRsvpId();
    if(ownerRsvpId&&data.rsvpId&&data.rsvpId!==ownerRsvpId){
      _teamClearStoredLiveId(savedId);
      _updateLiveUI();
      if(manual)alert('현재 대진과 저장된 팀전 링크가 달라서 이어 켤 수 없습니다.');
      return false;
    }
    const startedAt=data.matchStartedAt||data.createdAt||data.updatedAt||0;
    const age=Date.now()-startedAt;
    // 대진 시작 후 48시간 초과 or 데이터 없으면 무시
    if(!startedAt||age>LIVE_TTL_MS){
      _teamClearStoredLiveId(savedId);
      _updateLiveUI();
      if(manual)alert('이전 팀전가 48시간을 지나 새 중계를 시작해야 합니다.');
      return false;
    }
    const mins=Math.floor(age/60000);
    const timeStr=mins<60?`${mins}분 전`:`${Math.floor(mins/60)}시간 ${mins%60}분 전`;
    const shouldResume=manual||confirm(`📡 팀전 중계가 ${timeStr}에 끊겼어요.

이어서 중계를 재개할까요?`);
    if(shouldResume){
      _liveId=savedId;
      _liveOn=true;
      globalThis.KokTeamPredictionRecap?.restore(globalThis.KokTeamPredictionRecap?.snapshot(),true,!!data.finishedAt);
      _liveMatchStartedAt=startedAt;
      _liveLate=data.late||_teamLegacyLateMap(data);
      _liveParty=data.party||{};
      _liveResultInputs=data.resultInputs||{};
      _liveResultConflicts=data.resultConflicts||{};
      temporaryOperators=_teamNormalizeTemporaryOperators(data.officials?.temporaryOperators);
      _teamResolveTemporaryOperators(currentParticipants);
      _bindLiveAdminListener();
      _renderLiveOpsSummary();
      renderTeamTemporaryOperatorPanel();
      _updateLiveUI();

      // Firebase의 win 데이터로 winOverride 복원 (앱 재시작으로 초기화됐어도 승패 유지)
      // round+court 기준으로 win 매핑 (인덱스 불일치 방지)
      const fbMatches=data.matches||[];
      _teamSeenWins=_teamWinKey(fbMatches);
      Object.keys(winOverride).forEach(k=>delete winOverride[k]);
      Object.keys(liveWinAt).forEach(k=>delete liveWinAt[k]);
      const fbWinMap={};
      const fbWinAtMap={};
      fbMatches.forEach(fm=>{
        if(fm.win) fbWinMap[`${fm.round}_${fm.court}`]=fm.win;
        if(fm.winAt) fbWinAtMap[`${fm.round}_${fm.court}`]=fm.winAt;
      });
      currentMatches.forEach((m,i)=>{
        const key=`${m.round||0}_${m.court||0}`;
        if(fbWinMap[key]) winOverride[i]=fbWinMap[key];
        if(fbWinAtMap[key]) liveWinAt[i]=fbWinAtMap[key];
      });
      if(currentMatches.length) renderResults(currentMatches,currentParticipants,currentSettings);

      const posted=await pushLiveState(); // 기존 중계도 증설 지원을 알린다.
      if(posted)await _teamSyncLiveRsvp();
      const base=location.origin+location.pathname.replace(/[^/]*$/,'');
      const url=base+'view.html?id='+_liveId;
      alert(`✅ 중계 재개됐어요!
링크: ${url}`);
      saveState();
      return true;
    } else {
      _updateLiveUI();
      return false;
    }
  }catch(e){
    if(manual)alert('중계 재개에 실패했어요. 네트워크를 확인한 뒤 다시 눌러주세요.');
    return false;
  }
}

async function resumeTeamLiveBroadcast(){
  const resumed=await _tryResumeLive({manual:true});
  if(!resumed&&!_teamHasResumeLiveHint()&&!_liveOn)_updateLiveUI();
  return resumed;
}

/* 오래된 실시간 데이터 자동 정리: 대진 시작 후 48시간 지난 중계 노드만 삭제.
   참석투표(rsvp_)와 민턴LIVE 체크인 노드는 장기 투표/운영 기록이므로 삭제하지 않는다. */
/* 오래된 실시간 데이터 정리는 서버(cleanupExpiredLive)가 맡습니다.
   클라이언트가 live 전체를 읽던 경로를 없앴습니다(개인정보 노출 차단). */

// 이전 관리자 탭에서 임원의 확정 대진을 지우지 않도록 읽기와 저장을 한 번에 한다.
// 임원의 증설 기록과 운영 로그는 서버에만 있고 관리자 게시본에는 없다.
async function _teamPublishCurrent(ref,state,rolesOnly=false){
  const revision=_teamExpansionAnchor?.revision||0;
  const seenWins=_teamSeenWins,desiredWins=_teamWinKey(state.matches);
  const roster=m=>['blue','red','all'].flatMap(k=>(m?.[k]||[]).map(p=>k+'|'+p.id+'|'+p.n)).sort();
  const members=JSON.stringify(roster(state.members));
  const result=await _teamExistingTransaction(ref,server=>{
    if(!server||server.matchStartedAt!==state.matchStartedAt||(server.rsvpId||null)!==(state.rsvpId||null)||
       (server.expansion&&server.expansion.matchStartedAt!==state.matchStartedAt)||
       (server.expansion?.revision||0)!==revision||!Array.isArray(server.matches)||
       server.matches.length!==state.matches.length||_teamLiveSignatureFromData(server)!==state.bracketKey||
       JSON.stringify(roster(server.members))!==members)return;
    // A temporary-operator edit must not erase a server-only club officer.
    if(rolesOnly){
      const members={...server.members};
      for(const side of ['blue','red']){
        const selected=new Set((state.members[side]||[]).filter(m=>m.isTemporaryOperator).map(m=>m.id));
        members[side]=(server.members[side]||[]).map(m=>({...m,isTemporaryOperator:selected.has(m.id)}));
      }
      return {...server,officials:{...server.officials,temporaryOperators:state.officials?.temporaryOperators||[]},members,updatedAt:state.updatedAt};
    }
    const serverWins=_teamWinKey(server.matches);
    if(serverWins!==seenWins&&serverWins!==desiredWins)return;
    const matches=state.matches.map((m,i)=>{
      const old=server.matches[i];
      if(old.num!==m.num||!!old.voided!==!!m.voided)return null;
      if((old.win||null)!==m.win)return old.locked?{...m,locked:true}:m;
      return {...old,...m};
    });
    if(matches.includes(null))return;
    const next={...server,...state,members:{...state.members},matches,officials:server.officials||null,
      resultInputs:server.resultInputs||null,resultConflicts:server.resultConflicts||null};
    for(const side of ['blue','red']){
      const byId=new Map((server.members[side]||[]).map(m=>[m.id,m]));
      next.members[side]=state.members[side].map(m=>({...m,isClubOfficial:!!byId.get(m.id)?.isClubOfficial,isTemporaryOperator:!!byId.get(m.id)?.isTemporaryOperator}));
    }
    for(const [i,m] of matches.entries()){
      if(m.win&&server.matches[i].win!==m.win){
        TeamDeskGuard.mark(next,{type:'team-official-result',matchNum:m.num,win:m.win});
      }
    }
    if(server.lateMode==='explicit'){next.late=server.late||null;next.party=server.party||null;}
    return next;
  });
  if(result.committed&&!rolesOnly&&_teamSeenWins===seenWins)_teamSeenWins=desiredWins;
  return result.committed;
}

// 구독하지 않는 경로도 빈 캐시 때문에 중단되지 않도록 트랜잭션 동안만 구독한다.
async function _teamExistingTransaction(ref,update){
  const retain=()=>{};
  ref.on('value',retain);
  try{
    const initial=await ref.once('value');
    if(!initial.exists())return {committed:false};
    return await ref.transaction(update,undefined,false);
  }finally{ref.off('value',retain);}
}

// 회원 링크에서는 liveId뿐 아니라 신청 화면의 명단에도 새 참가자가 있어야 입장할 수 있다.
async function _teamSyncLiveRsvp(){
  if(!_liveOn||!_liveId||!_fbDb||!_rsvpOwnsCurrentEvent())return;
  const payload=_rsvpEventPayload(),members=_rsvpEventMembers();
  const ref=_fbDb.ref(_rsvpPath()+'/session');
  try{
    await _teamExistingTransaction(ref,session=>{
      if(!session||session.liveId!==payload.liveId||session.matchStartedAt!==payload.matchStartedAt||
          session.matchCount>payload.matchCount)return;
      return {...session,members,matchCount:payload.matchCount,roundCount:payload.roundCount,updatedAt:Date.now()};
    });
  }catch(e){showWarn('회원 링크 명단 갱신을 확인하지 못했습니다.');}
}

/* 실시간 상태 갱신 (점수 입력 시 자동 호출) */
async function pushLiveState(){
  // 서버에서 받은 걸 화면에 반영하는 중에는 **되쏘지 않는다.** 그대로 두면
  // 임원이 방금 바꾼 것을 관리자가 옛 값으로 한 번 덮었다가 되돌리는 왕복이
  // 생기고, 그 찰나에 다른 조작이 끼면 진짜로 지워진다.
  if(_liveApplyingServer) return;
  if(!_liveOn || !_liveId || !_fbDb) return;
  if(!currentSettings.teamMode){
    try{
      const ref=_fbDb.ref('live/'+_liveId),state=_buildLiveState();
      await ref.update(state);
      void _teamWarmCourt(ref.key,state);
    }catch(e){return false;}
    rsvpPushEventState();
    return true;
  }
  try{
    const ref=_fbDb.ref('live/'+_liveId),state=_buildLiveState();
    if(!await _teamPublishCurrent(ref,state)){
      showWarn('중계 내용이 바뀌어 덮어쓰지 않았습니다. 최신 대진을 확인해 주세요.');
      return false;
    }
    void _teamWarmCourt(ref.key,state);
  }catch(e){ showWarn('중계 저장을 확인하지 못했습니다. 연결 상태를 확인해 주세요.');return false; }
  if(_teamExpansionAnchor?.revision)await _teamSyncLiveRsvp();
  else rsvpPushEventState();
  return true;
}

function _showCopyFallback(label,text){
  alert(label+'\n\n'+text);
}

function _teamResetLocalLiveState(liveId){
  _teamExpansionAnchor=null;
  _teamSeenWins='';
  _teamClearStoredLiveId(liveId);
  _unbindLiveAdminListener();
  _liveLate={};
  _liveParty={};
  _liveResultInputs={};
  _liveResultConflicts={};
  _liveSubstitutions=[];
  Object.keys(liveWinAt).forEach(k=>delete liveWinAt[k]);
  temporaryOperators=[];
  _liveOn=false;
  _liveId=null;
  _liveMatchStartedAt=null;
  _updateLiveUI();
  _renderLiveOpsSummary();
}

function _teamDiscardLiveForNewBracket(){
  const planned=!_liveOn?temporaryOperators.slice():[];
  const liveId=_liveId||_teamStoredLiveId();
  // 새 대진을 만들 때 기존 회원 링크를 지우면 실전에서 혼란이 커진다.
  // 관리자 화면의 연결만 끊고, 기존 LIVE 노드는 그대로 둔다.
  _teamResetLocalLiveState(liveId);
  temporaryOperators=planned;
  _teamFinishedAt=null;
}

async function _teamClearLiveBroadcastData(explicitLiveId){
  const liveId=explicitLiveId||_liveId||_teamStoredLiveId();
  const db=_fbDb;
  _teamResetLocalLiveState(liveId);
  if(db&&liveId){
    await db.ref('live/'+liveId).remove().catch(()=>{});
  }
}

/* 실시간 중계 종료 */
async function stopLiveBroadcast(){
  if(!confirm('운동을 종료할까요?\n회원 중계를 마치고 최종 결과를 이 기기에 보관합니다.'))return;
  _teamFinishedAt=Date.now();
  if(!_liveId || !_fbDb){
    await _teamClearLiveBroadcastData();
    saveState();
    renderAutoFlowDashboard();
    return;
  }
  await _teamClearLiveBroadcastData();
  await rsvpPushEventState();
  saveState();
  renderAutoFlowDashboard();
  teamGoHome();
}
function startNewTeamWorkout(){
  if(_teamFinishedAt){
    saveState();
    try{
      const state=JSON.parse(localStorage.getItem(SAVE_KEY));
      if(!state||state.finishedAt!==_teamFinishedAt)throw new Error('결과 저장을 확인하지 못했습니다.');
      const slots=getSlots(),id='finished_'+_teamFinishedAt;
      if(!slots.some(s=>s.id===id)){
        if(slots.length>=MAX_SLOTS){alert('결과 보관함이 가득 찼습니다. 저장 목록에서 공간을 확보한 뒤 새 운동을 시작해 주세요.');openLoadSlotModal();return;}
        saveSlots([{id,name:'종료 '+_defaultBracketSlotName(),savedAt:Date.now(),participants:currentParticipants.length,matches:currentMatches.length,state},...slots]);
      }
    }catch(e){alert('결과를 보관하지 못했습니다. 현재 결과를 유지합니다.');return;}
  }
  return resetAll();
}

/* 중계 버튼 UI 갱신 */
function _teamSyncLiveStopShortcuts(){
  // 참가자 카드 안에 있던 사본(mobLiveStopBtn)은 뺐습니다 — 맨 위와 접힌
  // 관리 그룹 두 곳이면 충분합니다(2026-08-12).
  // 보드 본문이 같은 「팀전 이어가기」 CTA 를 그리는 단계에서는 머리쪽 사본을 감춘다(2026-09-03 감사)
  const resumeTop=document.getElementById('liveResumeTopBtn');
  if(resumeTop&&document.querySelector('#autoFlowBody .auto-flow-action.live-start'))resumeTop.classList.add('hidden');
  ['liveStopTopBtn'].forEach(id=>{
    const el=document.getElementById(id);
    if(el)el.classList.toggle('hidden',!_liveOn);
  });
}
function _teamSyncLiveResumeShortcuts(){
  const show=_teamHasResumeLiveHint();
  ['liveResumeTopBtn'].forEach(id=>{
    const el=document.getElementById(id);
    if(el)el.classList.toggle('hidden',!show);
  });
}
function _updateLiveUI(){
  _teamRefreshQualityPhase();
  const btn=document.getElementById('liveBtn');
  if(btn){
    if(_liveOn){ btn.classList.add('on'); btn.classList.remove('resume'); btn.innerHTML='팀전 진행 중'; }
    else if(_teamHasResumeLiveHint()){
      btn.classList.remove('on');
      btn.classList.add('resume');
      btn.innerHTML=_teamLiveResumeLabel();
    }
    else { btn.classList.remove('on','resume'); btn.innerHTML='팀전 시작'; }
  }
  _teamSyncLiveStopShortcuts();
  _teamSyncLiveResumeShortcuts();
  renderTeamTemporaryOperatorPanel();
  if(typeof renderAutoFlowDashboard==='function')renderAutoFlowDashboard();
}

/* 실시간 버튼 클릭: 켜져있으면 종료, 꺼져있으면 시작 */
async function onLiveBtnClick(){
  if(_liveOn){
    stopLiveBroadcast();
  } else if(_teamHasResumeLiveHint()){
    await resumeTeamLiveBroadcast();
  } else {
    startLiveBroadcast();
  }
}

async function shareTeamStatus(){
  if(!currentSettings || !currentSettings.teamMode){
    alert('팀전 모드일 때 사용할 수 있어요.');
    return;
  }
  const bn=teamNames.blue||'청 팀', wn=teamNames.white||'홍 팀';
  const bW=parseInt(document.getElementById('blueWins')?.textContent||'0',10);
  const wW=parseInt(document.getElementById('whiteWins')?.textContent||'0',10);
  // 라운드 진행 현황
  let totalR=0, doneR=0;
  if(currentMatches.length){
    const byR={};
    currentMatches.forEach((m,idx)=>{ (byR[m.round]=byR[m.round]||[]).push(idx); });
    const rns=Object.keys(byR);
    totalR=rns.length;
    doneR=rns.filter(r=>byR[r].every(idx=>_isMatchDone(idx))).length;
  }
  let lead='';
  if(bW>wW) lead=`\n🔵 ${bn} ${bW-wW}점 차로 앞서는 중!`;
  else if(wW>bW) lead=`\n⚪ ${wn} ${wW-bW}점 차로 앞서는 중!`;
  else lead='\n⚖️ 동점! 접전 중';
  const text=`🏸 민턴LIVE 팀전 현황\n\n🔵 ${bn}  ${bW}승\n⚪ ${wn}  ${wW}승`
    + (totalR? `\n\n📊 ${totalR}라운드 중 ${doneR}라운드 완료`:'')
    + lead;
  try{
    if(navigator.share){
      await navigator.share({text, title:'민턴LIVE 팀전 현황'});
    } else if(navigator.clipboard){
      await navigator.clipboard.writeText(text);
      alert('현황을 복사했어요. 단톡방에 붙여넣기 하세요!');
    } else {
      _showCopyFallback('아래 내용을 공유하세요:', text);
    }
  }catch(e){
    if(e.name!=='AbortError'){
      try{ await navigator.clipboard.writeText(text); alert('현황을 복사했어요!'); }
      catch(_){ _showCopyFallback('아래 내용을 공유하세요:', text); }
    }
  }
}


/* 현재 진행 라운드 하이라이트 갱신 (점수 입력에 따라 이동) */
function teamMonitorSchedule(rounds,current,startedAt,pointSystem){
  const index=rounds.indexOf(current);
  const minutes=_POINT_MINUTES[pointSystem]||15;
  return {
    nextRound:index>=0?rounds[index+1]||null:null,
    lastRound:rounds[rounds.length-1]||null,
    endAt:startedAt>0?Number(startedAt)+rounds.length*minutes*60000:null
  };
}
function updateCurrentRoundHighlight(){
  if(!currentMatches.length) return;
  const byRound={};
  currentMatches.forEach(m=>{if(!byRound[m.round])byRound[m.round]=[];byRound[m.round].push(m);});
  const roundNums=Object.keys(byRound).map(Number).sort((a,b)=>a-b);
  let cur=null;
  for(const rn of roundNums){
    const allDone=byRound[rn].every(m=>_isMatchDone(currentMatches.indexOf(m)));
    if(!allDone){ cur=rn; break; }
  }
  window._currentPlayRound=cur;
  const schedule=teamMonitorSchedule(roundNums,cur,_liveMatchStartedAt,_pointSystem);
  const timing=document.getElementById('teamMonitorTiming');
  if(timing){
    const end=schedule.endAt?new Date(schedule.endAt).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit'}):null;
    timing.textContent=_teamFinishedAt?'운동 종료 · 최종 결과':cur===null?'전체 경기 완료':`마지막 R${schedule.lastRound}${end?' · 종료 예상 '+end:''}`;
    timing.title=`${_pointSystem}점 기준, 라운드당 ${_POINT_MINUTES[_pointSystem]||15}분 예상 (휴식·코트 전환 포함)`;
  }
  // 모든 블록에서 강조 제거 후 현재에만 부여
  document.querySelectorAll('.round-block').forEach(el=>{
    el.classList.remove('round-current');
    el.classList.toggle('round-next',el.id==='roundBlock_'+schedule.nextRound);
    const oldNext=el.querySelector('.round-next-badge');if(oldNext)oldNext.remove();
    if(el.id==='roundBlock_'+schedule.nextRound){
      const label=document.createElement('span');label.className='round-next-badge';label.textContent='다음 준비';
      el.querySelector('.round-badge')?.insertAdjacentElement('afterend',label);
    }
    const nb=el.querySelector('.round-now-badge'); if(nb) nb.remove();
  });
  const goBtn=document.getElementById('gotoCurrentBtn');
  if(cur!=null){
    const block=document.getElementById('roundBlock_'+cur);
    if(block){
      block.classList.add('round-current');
      const header=block.querySelector('.round-header');
      const badge=block.querySelector('.round-badge');
      if(header && badge && !header.querySelector('.round-now-badge')){
        const span=document.createElement('span');
        span.className='round-now-badge'; span.textContent='● 진행중';
        badge.insertAdjacentElement('afterend', span);
      }
    }
    if(goBtn){ goBtn.style.display='flex'; goBtn.querySelector('.gcb-round').textContent='R'+cur; }
  } else {
    // 전부 완료
    if(goBtn) goBtn.style.display='none';
  }
}

/* 현재 진행 라운드로 스크롤 이동 */
function scrollToCurrentRound(){
  const cur=window._currentPlayRound;
  if(cur==null) return;
  const block=document.getElementById('roundBlock_'+cur);
  if(block) block.scrollIntoView({behavior:'smooth',block:'start'});
}


function _qualityAssessment(matches,participants,settings){
  if(matches.some(m=>m.voided))matches=matches.filter(m=>!m.voided);
  if(!matches.length||!participants.length)return null;
  const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
  const gpp=settings.gamesPerPlayer||4;
  const balance=_balanceQualityStats(matches,settings);
  const avgLD=balance.avgLD;
  const spikes=matches.filter(m=>_teamBalanceDiff(m)>=3);
  const maxLD=balance.maxLD;
  const counts={};participants.forEach(p=>counts[p.name]=0);
  matches.forEach(m=>[m.team1A,m.team1B,m.team2C,m.team2D].forEach(p=>{
    if(p&&counts[p.name]!==undefined)counts[p.name]++;
  }));
  const pGoal=p=>p._goal!=null?p._goal:gpp;
  const under=participants.filter(p=>counts[p.name]<pGoal(p));
  const over=participants.filter(p=>counts[p.name]>pGoal(p));
  const _slotStats=_participationSlotStats(participants,settings,counts);
  const {underSlots,overSlots,totalGoalSlots,minimumMatches,minimumOver,
    parityAdjustment,avoidableUnderSlots,avoidableOverSlots}= _slotStats;
  const extraMatchCount=Math.max(0,matches.length-minimumMatches);
  const rates=participants.filter(p=>pGoal(p)>0).map(p=>counts[p.name]/pGoal(p));
  const avgRate=rates.reduce((a,b)=>a+b,0)/Math.max(1,rates.length);
  const variance=rates.reduce((s,v)=>s+(v-avgRate)**2,0)/Math.max(1,rates.length);

  const nPlayers=participants.length;
  let excessConsec=0,totalSlots=0;
  const excessNames={};
  const maxRound=Math.max(...matches.map(m=>m.round));
  for(let r=2;r<=maxRound;r++){
    const prev=new Set(matches.filter(m=>m.round===r-1).flatMap(m=>[m.team1A.name,m.team1B.name,m.team2C.name,m.team2D.name]));
    const cur=matches.filter(m=>m.round===r).flatMap(m=>[m.team1A.name,m.team1B.name,m.team2C.name,m.team2D.name]);
    const repeated=cur.filter(n=>prev.has(n));
    const unavoidable=Math.max(0,cur.length-(nPlayers-prev.size));
    const rExcess=Math.max(0,repeated.length-unavoidable);
    excessConsec+=rExcess;totalSlots+=cur.length;
    if(rExcess>0)repeated.slice(-rExcess).forEach(n=>excessNames[n]=(excessNames[n]||0)+1);
  }
  const excessRatio=totalSlots?excessConsec/totalSlots:0;

  const partnerCounts={},sameFourCounts={},exactMatchCounts={};
  matches.forEach(m=>{
    [[m.team1A,m.team1B],[m.team2C,m.team2D]].forEach(pair=>{
      if(pair[0].partnerName===pair[1].name||pair[1].partnerName===pair[0].name)return;
      const k=[pair[0].name,pair[1].name].sort().join('|');
      partnerCounts[k]=(partnerCounts[k]||0)+1;
    });
    const t1=[m.team1A.name,m.team1B.name].sort();
    const t2=[m.team2C.name,m.team2D.name].sort();
    const four=[...t1,...t2].sort().join('|');
    const exact=[t1.join('|'),t2.join('|')].sort().join(' VS ');
    sameFourCounts[four]=(sameFourCounts[four]||0)+1;
    exactMatchCounts[exact]=(exactMatchCounts[exact]||0)+1;
  });
  const pcVals=Object.values(partnerCounts);
  const partner2=pcVals.filter(c=>c===2).length;
  const partner3=pcVals.filter(c=>c===3).length;
  const partner4=pcVals.filter(c=>c>=4).length;
  const repeatedPartnerPairs=pcVals.filter(c=>c>=2).length;
  const maxPartnerRepeat=pcVals.length?Math.max(...pcVals):0;
  const pairPools=settings.teamMode?['청팀','홍팀'].map(t=>participants.filter(p=>p.team===t)):[participants];
  const hasMixed=matches.some(m=>m.type==='혼복'||m.type==='보정');
  const hasSameGender=matches.some(m=>m.type!=='혼복');
  const choose2=n=>n*(n-1)/2;
  const partnerExcess=pcVals.reduce((s,c)=>s+Math.max(0,c-1),0);
  const unavoidablePartnerExcess=_teamUnavoidablePartnerRepeats(matches,participants,settings);
  const avoidablePartnerExcess=Math.max(0,partnerExcess-unavoidablePartnerExcess);
  const sameFourRepeats=Object.values(sameFourCounts).reduce((s,c)=>s+Math.max(0,c-1),0);
  const exactMatchRepeats=Object.values(exactMatchCounts).reduce((s,c)=>s+Math.max(0,c-1),0);
  const choose4=n=>n>=4?n*(n-1)*(n-2)*(n-3)/24:0;
  const kinds=new Set(matches.map(m=>m.type));
  const flexible=[...kinds].some(t=>!['남복','여복','혼복'].includes(t));
  const poolCounts=pairPools.map(pool=>{const f=pool.filter(p=>p.gender==='F'||p.gender==='여').length;return {f,m:pool.length-f,n:pool.length};});
  let possibleFourGroups,possibleExactMatches;
  if(settings.teamMode){
    const [b,w]=poolCounts;
    possibleFourGroups=flexible?choose2(b.n)*choose2(w.n)
      :(kinds.has('남복')?choose2(b.m)*choose2(w.m):0)
       +(kinds.has('여복')?choose2(b.f)*choose2(w.f):0)
       +(kinds.has('혼복')?b.m*b.f*w.m*w.f:0);
    possibleExactMatches=possibleFourGroups;
  }else{
    const p=poolCounts[0];
    const same=(kinds.has('남복')?choose4(p.m):0)+(kinds.has('여복')?choose4(p.f):0);
    const mixed=kinds.has('혼복')?choose2(p.m)*choose2(p.f):0;
    possibleFourGroups=flexible?choose4(nPlayers):same+mixed;
    possibleExactMatches=flexible?possibleFourGroups*3:same*3+mixed*2;
  }
  const unavoidableSameFour=Math.max(0,matches.length-possibleFourGroups);
  const unavoidableExact=Math.max(0,matches.length-possibleExactMatches);
  const avoidableSameFour=Math.max(0,sameFourRepeats-unavoidableSameFour);
  const avoidableExact=Math.max(0,exactMatchRepeats-unavoidableExact);
  // 같은 4명이 다시 만나면 보통 파트너 반복도 함께 생긴다.
  // 대진 다양성 점수에서는 그 겹치는 반복을 한 번만 강하게 본다.
  const partnerOnlyExcess=Math.max(0,avoidablePartnerExcess-avoidableSameFour*2);
  const fillers=matches.filter(m=>m.isFiller);
  const fillerRate=fillers.length/matches.length;

  const genderErr=matches.reduce((s,m)=>s+_matchGenderErrorCount(m),0);
  const structureErr=matches.reduce((s,m)=>s+_matchStructureErrorCount(m,settings),0);
  const adjustments=matches.filter(m=>m.type==='보정');

  // 페어 격차 비대칭 — 합이 같아도 격차 큰 쪽이 진다 (2026-08-14 운영자, 9ZJ2VH
  // 백테스트 4/5 적중). 나란한 격차(초심전 0.5+4 vs 0.5+4)는 서로 상쇄되는 공정한
  // 경기라 감점하지 않고 정보로만 센다 — 생성기(pairGapAsymmetryPenalty)와 같은 잣대.
  const asymMatches=[],mirroredExtremes=[];
  matches.forEach(m=>{
    const g1=Math.abs(effLevel(m.team1A)-effLevel(m.team1B));
    const g2=Math.abs(effLevel(m.team2C)-effLevel(m.team2D));
    const sym=Math.abs(g1-g2);
    if(sym>BALANCE_PARTNER_GAP_SYMMETRY)asymMatches.push({num:m.matchNumber,sym:Math.round(sym*10)/10});
    else if(Math.min(g1,g2)>BALANCE_PARTNER_GAP_CAUTION)mirroredExtremes.push(m.matchNumber);
  });
  const asymSevereCount=asymMatches.filter(a=>a.sym>=3).length;
  // 백중 비율 — 공정성의 헤드라인. 좋은 대진일수록 우세가 뻔한 경기가 적다
  // (어제 9ZJ2VH: 우세 16/25 → 18:7. 새 생성기: 우세 4/25).
  const evenCount=matches.filter(m=>_teamBalanceDiff(m)<=0.5).length;
  const favCount=matches.length-evenCount;

  // 팀 나누기 점검 — 경기가 아니라 나누기 단위의 결함은 경기 잣대에 안 잡힌다
  // (9ZJ2VH: 경기별 합 차는 훌륭했지만 나누기가 기울어 18:7). 수동 이동 뒤에도
  // 이 검사가 남아 있어야 결함이 되돌아오지 않는다.
  const splitAudit=(()=>{
    if(!settings.teamMode)return null;
    const blue=participants.filter(p=>p.team==='청팀'),white=participants.filter(p=>p.team==='홍팀');
    if(!blue.length||!white.length)return null;
    const sum=t=>t.reduce((s,p)=>s+effLevel(p),0);
    const rosterBalance=_teamRosterAverageBalance(blue,white);
    const avgGap=rosterBalance.residual;
    // 초심 기준선은 「풀 최하위 +0.5」였는데, 유난히 낮은 한 명이 섞이면 기준이
    // 끌려 내려가 정작 E조가 초심에서 빠졌다 — 그래서 E조 2명이 한 팀에 몰렸는데도
    // 이 경고가 안 떴다 (2026-09-03 운영자 제보). 나누기와 같은 잣대(가장 낮은 조)로
    // 본다. 수동 이동으로 다시 몰리면 여기서 잡힌다.
    const gradeOf=p=>String(p.grade||levelToGrade(p.level,p.gender)||'').toUpperCase().charAt(0);
    const lowGrade=['E','D','C'].find(g=>participants.filter(p=>gradeOf(p)===g).length>=2)||'E';
    const lows=participants.filter(p=>gradeOf(p)===lowGrade);
    const lowBlue=lows.filter(p=>p.team==='청팀').length;
    const lowStacked=lows.length>=2&&(lowBlue===0||lowBlue===lows.length);
    const isF=p=>p.gender==='F'||p.gender==='여';
    const femGap=Math.abs(blue.filter(isF).length-white.filter(isF).length);
    const genderGap=Math.max(...[true,false].map(f=>{
      const b=blue.filter(p=>isF(p)===f),w=white.filter(p=>isF(p)===f);
      return b.length&&w.length?Math.abs(sum(b)/b.length-sum(w)/w.length-rosterBalance.targetDelta):0;
    }));
    return {nB:blue.length,nW:white.length,genderGap,
      sumB:Math.round(sum(blue)*10)/10,sumW:Math.round(sum(white)*10)/10,
      avgGap:Math.round(avgGap*100)/100,rawAvgGap:Math.round(Math.abs(rosterBalance.rawDelta)*100)/100,
      countCompensation:Math.round(Math.abs(rosterBalance.targetDelta)*100)/100,lowCount:lows.length,lowStacked,femGap};
  })();
  const sTeamSplit=splitAudit
    ?clamp(10
      -(splitAudit.avgGap>0.3?7:splitAudit.avgGap>0.1?3:0)
      -(splitAudit.lowStacked?5:0)
      -(splitAudit.femGap>2?3:splitAudit.femGap===2?1:0),0,10)
    :10; // 자유 대진은 나누기가 없다

  // One loss per match; partner asymmetry is already inside _teamBalanceDiff.
  const losses=matches.map(m=>clamp((_teamBalanceDiff(m)-0.25)/(BALANCE_TEAM_DIFF_LIMIT-0.25),0,1)).sort((a,b)=>b-a);
  const meanLoss=losses.reduce((s,n)=>s+n,0)/losses.length;
  // Fractional tail weighting is invariant when an equivalent schedule is repeated.
  const tailSize=losses.length*0.2;
  const tailLoss=losses.reduce((s,n,i)=>s+n*clamp(tailSize-i,0,1),0)/tailSize;
  const gameQuality=1-(meanLoss*0.75+tailLoss*0.25);
  const splitLoss=splitAudit?Math.max((10-sTeamSplit)/10,clamp((splitAudit.genderGap-0.1)/0.9,0,1)):0;
  const sBalance=Math.round(clamp(splitAudit?40*gameQuality+10*(1-splitLoss):50*gameQuality,0,50));
  const fairLoss=Math.max(avoidableUnderSlots/Math.max(1,totalGoalSlots)*4,avoidableOverSlots/Math.max(1,totalGoalSlots)*2,
    avoidableUnderSlots||avoidableOverSlots?Math.sqrt(variance):0);
  const sFair=Math.round(20*(1-clamp(fairLoss,0,1)));
  // Overlapping repetitions share one penalty rather than stacking three fines.
  const diversityPenalty=partnerOnlyExcess*0.5+Math.max(0,avoidableSameFour-avoidableExact)+avoidableExact*1.5;
  const sDiversity=Math.round(20*(1-clamp(diversityPenalty/matches.length*2,0,1)));
  const rest=_matchRestStats(matches);
  const sInterval=Math.round(clamp(10*(1-excessRatio/.2)-rest.penalty,0,10));
  const extraRate=avoidableOverSlots/Math.max(1,totalGoalSlots);
  const extraMatchRate=extraMatchCount/Math.max(1,minimumMatches);
  const sEfficiency=clamp(5*(1-Math.max(extraMatchRate/.2,extraRate/.1)),0,5);
  const sValid=(genderErr===0&&structureErr===0)?10:Math.max(0,10-(genderErr+structureErr)*4);
  const total=sBalance+sFair+sDiversity+sInterval;
  const grade=total>=95?'S':total>=85?'A':total>=75?'B':total>=65?'C':'D';
  const safetyIssues=[];
  if(structureErr||genderErr)safetyIssues.push('경기 구성 오류');
  if(balance.hardCount)safetyIssues.push('심각한 실력 불균형');
  if(avoidableUnderSlots)safetyIssues.push('출전 목표 미달');
  const gradeLabel=safetyIssues.length?'필수 확인':{S:'매우 우수',A:'우수',B:'양호',C:'보통',D:'개선 권장'}[grade];
  return {gpp,avgLD,spikes,maxLD,balanceCautionCount:balance.cautionCount,
    balanceHardCount:balance.hardCount,balanceSevereCount:balance.severeCount,
    balanceRoundBiasMax:balance.roundBiasMax,counts,pGoal,under,over,underSlots,overSlots,
    minimumMatches,minimumOver,parityAdjustment,avoidableUnderSlots,avoidableOverSlots,extraMatchCount,
    excessConsec,excessNames,excessRatio,partner2,partner3,partner4,
    repeatedPartnerPairs,maxPartnerRepeat,
    sameFourRepeats,exactMatchRepeats,avoidableSameFour,avoidableExact,
    unavoidableSameFour,unavoidableExact,avoidablePartnerExcess,
    unavoidablePartnerExcess,partnerOnlyExcess,fillers,fillerRate,adjustments,genderErr,structureErr,
    asymMatches,asymSevereCount,mirroredExtremes,evenCount,favCount,splitAudit,sTeamSplit,
    restMaxRun:rest.maxRun,restWorstExcess:rest.worstExcess,restTotalExcess:rest.totalExcess,restLongRuns:rest.longRuns,
    scoreVersion:3,safetyIssues,diversityPenalty,sBalance,sFair,sDiversity,sInterval,sEfficiency,sValid,total,grade,gradeLabel};
}

/* ═══ 대진 품질 대시보드 ═══ */
var _teamQualitySummary=null;
function renderQualityDashboard(matches,participants,settings){
  const el=document.getElementById('qualDash');
  if(!el) return;
  const publishedMatches=matches;
  const voidedNumbers=matches.flatMap((m,i)=>m.voided?[m.matchNumber||i+1]:[]).sort((a,b)=>a-b);
  if(voidedNumbers.length)matches=matches.filter(m=>!m.voided);
  if(!matches.length){
    _teamQualitySummary=null;
    el.innerHTML=voidedNumbers.length?'<div class="qd-balance-note">모든 경기가 미실시입니다. 출전 0회 · 평가할 경기가 없습니다.</div>':'';
    return;
  }
  const q=_qualityAssessment(matches,participants,settings);
  const {avgLD,spikes,maxLD,balanceCautionCount,balanceHardCount,balanceRoundBiasMax,
    counts,pGoal:_pGoal,under,over,underSlots,overSlots,
    minimumMatches,minimumOver,parityAdjustment,avoidableUnderSlots,avoidableOverSlots,extraMatchCount,
    excessConsec,excessNames,excessRatio,partner2,partner3,partner4,
    repeatedPartnerPairs,maxPartnerRepeat,
    sameFourRepeats,exactMatchRepeats,avoidableSameFour,avoidableExact,
    unavoidableSameFour,unavoidableExact,avoidablePartnerExcess,
    unavoidablePartnerExcess,partnerOnlyExcess,fillers,adjustments,genderErr,structureErr,
    asymMatches,asymSevereCount,mirroredExtremes,evenCount,favCount,splitAudit,sTeamSplit,
    sBalance,sFair,sDiversity,sInterval,sEfficiency,sValid,total:legacyTotal,grade:legacyGrade,gradeLabel:legacyGradeLabel}=q;
  const competition=_teamCompetitionEvaluation({matches,participants},settings)?.score;
  const womenStatus=()=>{
    const preference=competition?.diagnostics.womenPreference;
    return preference?{rows:preference.rows,total:preference.total,covered:preference.rows.filter(p=>p.women>=p.target).length}:globalThis.KokWomenDoubles.status(matches,participants,settings);
  };
  const total=competition?competition.total:legacyTotal;
  const conditional=competition?_teamConditionalAssessment(publishedMatches,participants,settings):null;
  const grade=competition?(total>=95?'S':total>=85?'A':total>=75?'B':total>=65?'C':'D'):legacyGrade;
  const balanceReview=competition?.diagnostics.formatBalance.some(g=>g.games>=2&&Math.abs(g.blue-g.white)>=Math.ceil(g.games/2));
  const gradeLabel=competition?(competition.eligible?(balanceReview?'종목 편중 확인':({S:'매우 우수',A:'우수',B:'양호',C:'보통',D:'개선 권장'}[grade])):'필수 확인'):legacyGradeLabel;
  const structureLabel=settings.teamMode?'팀배치':'경기구성';
  const structureDetail=settings.teamMode?'팀 배치':'경기 구성';

  // ── 헬퍼 ──
  function barColor(pct){return pct>=0.85?'#3a8c5c':pct>=0.65?'#d48a10':'#c94040';}
  function rowCls(pct){return pct>=0.85?'qd-row-good':pct>=0.65?'qd-row-warn':'qd-row-bad';}
  function icon(pct){return pct>=0.85?'✅':pct>=0.65?'⚠️':'❌';}
  function scoreTag(score,max,status){
    if(score===null) return `<span class="qd-pts-small" style="color:var(--dim);">${status||'참고'}</span>`;
    return `<span class="qd-pts-small">${competition?Number(score.toFixed(1)):Math.round(score)}/${max}</span>`;
  }
  function barHtml(pct){
    return `<div class="qd-bar-wrap"><div class="qd-bar-fill" style="width:${Math.round(pct*100)}%;background:${barColor(pct)};"></div></div>`;
  }
  const escText=s=>String(s||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

  // ── 항목 정의 ──
  const rows=[
    (()=>{
      const pct=sBalance/50;
      // 백중이 많을수록 좋은 대진 — 우세가 뻔한 경기가 승패를 미리 정한다 (9ZJ2VH 18:7).
      let detail=`백중 ${evenCount} · 우세 ${favCount} · 보정 실력차 평균 ${avgLD.toFixed(2)} · 최대 ${maxLD.toFixed(1)}`;
      if(balanceHardCount) detail+=` · 재배정 우선 ${balanceHardCount}경기`;
      else if(balanceCautionCount) detail+=` · 주의 ${balanceCautionCount}경기`;
      if(asymMatches.length) detail+=` · 페어 격차 비대칭 ${asymMatches.length}경기(${asymMatches.map(a=>a.num).join(',')}번)`;
      if(mirroredExtremes.length) detail+=` · 초심전(대칭 격차) ${mirroredExtremes.length}경기`;
      if(!balanceHardCount&&!balanceCautionCount&&!asymMatches.length) detail+=' · 튀는 경기 없음';
      if(balanceRoundBiasMax>2) detail+=` · 라운드 편차 ${balanceRoundBiasMax.toFixed(1)}`;
      return {label:'실력 균형',detail,score:sBalance,max:50,pct};
    })(),
    ...(splitAudit?[(()=>{
      const pct=Math.min(sTeamSplit/10,1-Math.max(0,Math.min(1,(splitAudit.genderGap-0.1)/0.9)));
      const parts=[`${splitAudit.nB}명 ${splitAudit.sumB} vs ${splitAudit.nW}명 ${splitAudit.sumW}`,
        splitAudit.countCompensation?`인원 보정 후 차 ${splitAudit.avgGap} · 인원 보정 ${splitAudit.countCompensation}`:`1인당 평균 차 ${splitAudit.avgGap}`];
      if(splitAudit.lowStacked)parts.push(`⚠ 초심 ${splitAudit.lowCount}명이 한 팀에 몰림`);
      else if(splitAudit.lowCount>=2)parts.push(`초심 ${splitAudit.lowCount}명 분산됨`);
      if(splitAudit.femGap>1)parts.push(`여성 수 차 ${splitAudit.femGap}`);
      parts.push(`남녀별 평균 차 최대 ${splitAudit.genderGap.toFixed(2)} · 실력 균형에 포함`);
      return {label:'팀 나누기',detail:parts.join(' · '),score:null,max:0,pct};
    })()]:[]),
    (()=>{
      const pct=sDiversity/20;
      const parts=[];
      if(partnerOnlyExcess>0||partner3||partner4)parts.push(`파트너 재배정 ${avoidablePartnerExcess}회`);
      if(avoidableSameFour>0)parts.push(`같은 4명 ${avoidableSameFour}건`);
      if(avoidableExact>0)parts.push(`완전 동일 ${avoidableExact}건`);
      let detail=parts.length?parts.join(' · '):'피할 수 있는 반복 없음';
      if(avoidablePartnerExcess>0)detail+=` · 반복 조합 ${repeatedPartnerPairs}쌍 · 최다 ${maxPartnerRepeat}회 · 상대 제외`;
      if(unavoidablePartnerExcess>0)detail+=` · 인원상 불가피한 파트너 반복 ${unavoidablePartnerExcess}회 감점 제외`;
      if((unavoidableSameFour>0||unavoidableExact>0)&&avoidableSameFour===0&&avoidableExact===0)
        detail+=' · 인원상 재대결 감점 제외';
      return {label:'대진 다양성',detail,score:sDiversity,max:20,pct};
    })(),
    (()=>{
      const pct=sInterval/10;
      const ns=Object.keys(excessNames).slice(0,3);
      const detail=(q.restLongRuns?.length?`최장 ${q.restMaxRun}연속 · 부담 집중 ${q.restLongRuns.length}명 · `:'')+(excessConsec===0?'회피 가능한 연속 출전 없음'
        :`회피 가능한 연속 ${excessConsec}건 · ${ns.join(', ')}${Object.keys(excessNames).length>3?' 외':''}`);
      return {label:'휴식·연속 출전',detail,score:sInterval,max:10,pct};
    })(),
    (()=>{
      const pct=sFair/20;
      let detail=under.length===0
        ?`전원 목표달성 · ${participants.length}명`
        :(!competition||competition.version<9)&&avoidableUnderSlots===0&&parityAdjustment>0
          ?`성비상 최소 조정 — ${under.map(p=>`${p.name}(${counts[p.name]}/${_pGoal(p)})`).join(', ')}`
          :`미달 ${under.length}명 — ${under.map(p=>`${p.name}(${counts[p.name]}/${_pGoal(p)})`).join(', ')}`;
      if(over.length){
        detail+=avoidableOverSlots===0
          ?` · 인원수상 최소 초과 ${over.length}명`
          :` · 추가 초과 ${over.length}명(${avoidableOverSlots}게임분)`;
      }
      return {label:'출전 횟수 공정성',detail,score:sFair,max:20,pct};
    })(),
    (()=>{
      const pct=sValid/10;
      const detail=(genderErr===0&&structureErr===0)
        ?(adjustments.length?`${structureDetail}·종목 정상 · 성비 보정 ${adjustments.length}경기`:`${structureDetail}·종목 조건 정상`)
        :`구조 오류 ${structureErr}건 · 종목 성별 오류 ${genderErr}건`;
      return {label:'필수 검사',detail,score:null,max:0,pct};
    })(),
    (()=>{
      const pct=sEfficiency/5;
      const detail=extraMatchCount===0&&avoidableOverSlots===0
        ?(minimumOver>0?`최소 ${minimumMatches}게임 · 불가피한 추가 출전 ${minimumOver}회`:'추가 경기·초과 출전 없음')
        :`추가 경기 ${extraMatchCount}개 · 추가 초과 ${avoidableOverSlots}게임분`;
      return {label:'일정 참고',detail,score:null,max:0,pct};
    })(),
  ];

  if(competition){
    const d=competition.diagnostics,parts=competition.components,max=competition.maxima,count=d.closeSensitivity[1];
    rows.splice(0,splitAudit?2:1,
      {label:'경기 접전·실력 격차',detail:`접전 ${count.close}/${matches.length}경기 · 파트너 보정 격차 평균 ${d.meanAdjustedGap.toFixed(2)} · 최악 20% 평균 ${d.tailAdjustedGap.toFixed(2)} · 최대 ${d.maxAdjustedGap.toFixed(2)} · ${competition.version>=10?'접전(0.20 이하)은 감점 없음 · 평균 75%·최악 20% 평균 25% 반영':'경기별 접전 우선 선택'}`,score:parts.games,max:max.games,pct:parts.games/max.games},
      {label:'팀 실력 분포',detail:`평균 차 ${d.meanGap.toFixed(2)} · 상·중·하위 분포 차 ${d.quantileGap.toFixed(2)} · 남녀별 차 ${d.genderGap.toFixed(2)}${competition.version>=9?' · 확정팀 진단 · 합계 제외':''}`,score:competition.version>=9?null:parts.roster,max:max.roster||0,pct:d.rosterQuality,kind:'진단',status:'진단'},
      {label:'전체 대진 우세 균형',detail:`접전 제외 예상 우세 청 ${count.blue} : 홍 ${count.white} · ${d.formatBalance.map(g=>`${escText(g.type)} 청${g.blue}:홍${g.white}`).join(' · ')} · 경기당 순격차 ${Math.abs(d.netPerGame).toFixed(2)} · 승수 예측 아님`,score:parts.overall,max:max.overall,pct:parts.overall/max.overall});
    for(const [label,key] of [['대진 다양성','diversity'],['휴식·연속 출전','rest'],['출전 횟수 공정성','participation']]){
      const row=rows.find(r=>r.label===label);
      if(key==='participation'&&competition.version>=9){
        const passed=underSlots===0&&avoidableOverSlots===0;
        row.score=null;row.max=0;row.pct=passed?1:0;row.kind='필수';row.status=passed?'통과':'보완 필요';
      }else{row.score=parts[key];row.max=max[key];row.pct=parts[key]/max[key];}
    }
  }

  if(settings.teamMode&&globalThis.KokWomenDoubles){
    const women=womenStatus();
    if(women.total){
      const sideShort=['청팀','홍팀'].some(t=>participants.filter(p=>p.gender==='F'&&p.team===t).length<2);
      const short=women.rows.filter(p=>p.women<p.target);
      const reason=sideShort?'한 팀의 여성이 2명 미만이라 여복 편성 불가':short.length?'여복 50%는 기본 목표입니다. 경기 격차를 줄이는 조건부 조정이나 현재 팀·고정 파트너 제약으로 목표보다 적을 수 있습니다. 출전 횟수와 개인별 여복 횟수를 함께 확인하세요':'';
      const recoveryNote=settings.gamesPerPlayer===3?' · 3경기의 여복 보완은 기존 경기 격차와 개인별 출전·휴식·반복 부담을 지키는 범위에서 적용합니다':'';
      const preference=competition?.diagnostics.womenPreference;
      const scored=!!competition?.maxima.women;
      const scoringNote=preference?(scored?` · 조합 가능한 ${preference.scored}명 중 여복 0회 ${preference.zero}명 · 첫 1회 70%·나머지 목표 30% 반영${preference.excluded?` · 조합 불가 ${preference.excluded}명 감점 제외`:''} · 조합 가능 여부와 전체 일정에서 가능한 횟수는 다릅니다`:' · 현재 팀·고정 파트너·실력 허용 기준에서 가능한 여복 조합이 없어 배점은 경기 접전 항목에 포함합니다'):'';
      rows.push({label:'여복 50% 우선',detail:`여성 ${women.total}명 중 ${women.covered}명 목표 충족 · `+women.rows.map(p=>`${p.name} ${p.women}/${p.total}게임(목표 ${p.target})`).join(' · ')+(reason?' · '+reason:'')+scoringNote+recoveryNote,score:scored?competition.components.women:null,max:competition?.maxima.women||0,pct:preference?preference.fraction:women.covered/women.total,status:preference&&!scored?'배점 제외':undefined});
    }
  }
  // ── 헤더 요약 ──
  const issues=rows.filter(r=>r.score!==null&&r.pct<0.65);
  const warns=rows.filter(r=>r.score!==null&&r.pct>=0.65&&r.pct<0.85);
  let subText;
  if(issues.length===0&&warns.length===0) subText='모든 항목 양호 · 좋은 대진입니다';
  else if(issues.length>0) subText=issues.map(r=>r.label).join(', ')+' 개선 필요';
  else subText=warns.map(r=>r.label).join(', ')+' 확인 권장';

  if(settings.teamMode&&globalThis.KokWomenDoubles){const women=womenStatus();if(women.covered<women.total)subText+=' · 여복 목표 미달 확인';}

  if(competition)subText=!competition.eligible?competition.issues.join(' · ')+' 확인 필요':conditional.verified?conditional.label+' · 현재 팀·설정 기준':'현재 팀·설정의 후보 비교는 미검증입니다';

  const fixedPairs=[];
  const seenPairs=new Set();
  participants.forEach(p=>{
    if(!p.partnerName)return;
    const k=[p.name,p.partnerName].sort().join('|');
    if(seenPairs.has(k))return;
    seenPairs.add(k);
    fixedPairs.push([p.name,p.partnerName]);
  });
  const fixedStats=fixedPairs.map(([a,b])=>{
    const together=matches.filter(m=>[[m.team1A,m.team1B],[m.team2C,m.team2D]]
      .some(t=>t.some(p=>p.name===a)&&t.some(p=>p.name===b))).length;
    const separate=matches.filter(m=>
      [m.team1A,m.team1B,m.team2C,m.team2D].some(p=>p.name===a||p.name===b) &&
      ![[m.team1A,m.team1B],[m.team2C,m.team2D]].some(t=>t.some(p=>p.name===a)&&t.some(p=>p.name===b))
    ).length;
    return {a,b,together,separate};
  });

  const blocking=[];
  if(structureErr>0)blocking.push(`${structureDetail}/선수 중복 오류`);
  if(genderErr>0)blocking.push('종목 성별 오류');
  if(balanceHardCount>0)blocking.push('보정 실력균형 기준 초과');
  if(!competition&&splitAudit&&splitAudit.lowStacked)blocking.push('초심 한 팀 몰림');
  if(!competition&&splitAudit&&splitAudit.avgGap>0.3)blocking.push('팀 1인당 평균 차 과다');
  if((competition?.version>=9?underSlots:avoidableUnderSlots)>0)blocking.push('목표 미달');
  if(competition?.version>=9&&avoidableOverSlots>0)blocking.push('회피 가능한 추가 출전');
  if(avoidableExact>0)blocking.push('똑같은 경기 반복');
  if(fillers.length>2)blocking.push('보완게임 과다');
  const caution=[];
  if(competition&&splitAudit&&(splitAudit.lowStacked||splitAudit.avgGap>0.3))caution.push('확정팀 실력 분포 · 팀 재편성 검토');
  const formatWarnings=competition?competition.diagnostics.formatBalance.filter(g=>g.games>=2&&Math.abs(g.blue-g.white)>=Math.ceil(g.games/2)):[];
  formatWarnings.forEach(g=>caution.push(`${g.type} 우세 한쪽 편중`));
  if(settings.teamMode&&globalThis.KokWomenDoubles){const women=womenStatus();if(women.covered<women.total)caution.push('여복 목표 미달');}
  if(avoidableSameFour>0)caution.push('같은 4명 재경기');
  const repeatedPartnerRate=avoidablePartnerExcess/Math.max(1,matches.length*2);
  if(repeatedPartnerRate>=0.25)blocking.push('파트너 재배정 과다');
  else if(repeatedPartnerRate>=0.125)caution.push('파트너 재배정 많음');
  if(q.restLongRuns?.length)caution.push(`최장 ${q.restMaxRun}연속 출전`);
  if(excessConsec>0)caution.push(`연속 출전 ${excessConsec}건`);
  if(balanceCautionCount>0)caution.push('실력 균형 주의');
  if(!competition&&total<85)caution.push('품질점수 낮음');
  const splitFixed=fixedStats.filter(x=>x.separate>0);
  if(splitFixed.length)caution.push('P 파트너 분리 배정');

  let opClass='ok',opTitle='✅ 바로 진행 가능',opSub='큰 운영 리스크가 없습니다.';
  if(blocking.length){
    opClass='bad';opTitle=voidedNumbers.length?'현장 편성 확인':'❌ 재생성 권장';opSub=blocking.join(', ')+' 확인이 필요합니다.';
  }else if(caution.length||(!competition&&total<90)){
    opClass='warn';opTitle='⚠ 확인 후 진행';opSub=(caution.length?caution.join(' · '):'일부 항목')+' — 이것만 확인하면 됩니다.';
  }
  const decisionPhase=competition?_teamDecisionPhase():'draft';
  const canCompare=competition&&decisionPhase==='draft'&&[3,4].includes(settings.gamesPerPlayer)&&participants.length<=40;
  if(competition){
    const decision=KokTeamCompetition.scheduleDecision(competition,conditional,{blocking,caution,phase:decisionPhase,canCompare});
    opClass=decision.style;opTitle=decision.title;opSub=decision.detail;
  }
  const chip=(label,cls)=>`<span class="op-chip ${cls}">${label}</span>`;
  const ratedCount=participants.filter(p=>Number.isFinite(p.skillRating)).length;
  const opChips=[
    chip('밸런스게임 '+ratedCount+'명 · 기본 '+(participants.length-ratedCount)+'명','ok'),
    chip(balanceHardCount>0?`실력차 ${balanceHardCount}경기`:balanceCautionCount>0?`실력균형 주의 ${balanceCautionCount}경기`:'실력균형 허용범위',balanceHardCount>0?'bad':balanceCautionCount>0?'warn':'ok'),
    chip(structureErr===0?`${structureLabel} 정상`:`${structureLabel} 오류 ${structureErr}건`,structureErr===0?'ok':'bad'),
    chip(genderErr===0?'종목 정상':'종목 오류 '+genderErr+'건',genderErr===0?'ok':'bad'),
    adjustments.length?chip(`성비보정 ${adjustments.length}경기`,'ok'):'',
    chip(under.length===0?'목표 달성':'미달 '+under.length+'명',(competition?.version>=9?underSlots:avoidableUnderSlots)===0?'ok':'bad'),
    chip(avoidableOverSlots===0?(over.length?`최소 초과 ${over.length}명`:'초과 없음'):`추가 초과 ${avoidableOverSlots}`,avoidableOverSlots===0?'ok':competition?.version>=9?'bad':'warn'),
    chip(avoidableExact===0&&avoidableSameFour===0&&avoidablePartnerExcess===0?'반복 없음':`파트너 ${avoidablePartnerExcess}회`,avoidableExact===0&&avoidableSameFour===0&&avoidablePartnerExcess<4?'ok':'warn'),
    chip(excessConsec===0?'연속 없음':`연속 ${excessConsec}건`,excessConsec===0?'ok':'warn'),
    fixedPairs.length?chip(`P 파트너 ${fixedPairs.length}쌍`,splitFixed.length?'warn':'ok'):''
  ].filter(Boolean).join('');
  const issueItems=[];
  if(competition?.version>=9&&underSlots>0)issueItems.push(`출전 목표에 미달한 선수 ${under.length}명에게 총 ${underSlots}회의 출전이 더 필요합니다.`);
  if(competition?.version>=9&&avoidableOverSlots>0)issueItems.push(`인원수상 불가피한 초과를 제외한 추가 출전 ${avoidableOverSlots}회가 있습니다. 출전 필수 조건을 맞추도록 편성을 보완하세요.`);
  formatWarnings.forEach(g=>issueItems.push(`${escText(g.type)} 점수상 우세 청 ${g.blue} : 홍 ${g.white}, 접전 ${g.close}/${g.games}경기입니다. 팀 구성과 경기별 균형을 함께 확인하세요. 실제 승수 예측은 아닙니다.`));
  if(splitAudit&&splitAudit.genderGap>0.3)issueItems.push('남녀별 청·홍팀 실력 차이가 큽니다. 코트를 줄이기 전에 팀 구성을 다시 나누는 것이 좋습니다.');
  if(balanceHardCount>0)issueItems.push(`파트너 격차를 반영한 균형 기준 초과 경기 ${balanceHardCount}개는 재배정을 권장합니다.`);
  else if(balanceCautionCount>0)issueItems.push(`실력 균형 주의 경기 ${balanceCautionCount}개가 있습니다.`);
  if(avoidableExact>0)issueItems.push(`완전히 같은 경기 반복 ${avoidableExact}건은 클레임 가능성이 높습니다.`);
  else if(avoidableSameFour>0)issueItems.push(`같은 4명 재경기 ${avoidableSameFour}건은 필요 시 재배정하세요.`);
  if(partnerOnlyExcess>0||partner3>0||partner4>0)issueItems.push(`파트너 재배정 ${avoidablePartnerExcess}회가 있습니다. 반복 조합 ${repeatedPartnerPairs}쌍, 최다 ${maxPartnerRepeat}회이며 상대 만남은 제외했습니다.`);
  if(over.length&&avoidableOverSlots===0)issueItems.push(`인원 구조상 ${over.length}명 초과 출전은 감점하지 않았습니다.`);
  if((!competition||competition.version<9)&&parityAdjustment>0)issueItems.push('성비상 1게임 차이는 불가피한 최소 조정으로 처리했습니다.');
  if(adjustments.length)issueItems.push(`${settings.teamMode?'팀':'참가자'} 성비 때문에 보정경기 ${adjustments.length}개를 사용했습니다. 전원 출전과 팽팽한 실력 균형을 위한 조합입니다.`);
  if(q.restLongRuns?.length)issueItems.push(`개인별 연속 출전 부담: ${q.restLongRuns.map(p=>`${p.name} ${p.maxRun}연속`).join(', ')}. 휴식 점수와 편성 순위에 반영했습니다.`);
  if(excessConsec>0){
    const ns=Object.keys(excessNames).slice(0,4).map(escText).join(', ');
    issueItems.push(`연속 출전 대상: ${ns}${Object.keys(excessNames).length>4?' 외':''}`);
  }
  if(fixedStats.length){
    fixedStats.forEach(x=>{
      issueItems.push(`P 파트너 ${escText(x.a)}·${escText(x.b)}: 함께 ${x.together}게임${x.separate?`, 분리 ${x.separate}게임`:''}`);
    });
    issueItems.push('P 파트너는 강한 조건이라 전체 품질점수가 조금 낮아질 수 있습니다.');
  }
  if(!issueItems.length&&!blocking.length&&!caution.length)issueItems.push('특이사항 없음');
  const issueHtml=issueItems.map(x=>`<div class="op-issue">${x}</div>`).join('');

  /* 이 요약을 **임원 화면에도** 실어 보냅니다 (운영자 2026-08-12 "품질 점검의
     정보를 모두 추가해줘 보게", "관리자. 임원운영진 포함"). 등급·상태·특이사항은
     참가자 이력과 급수차로 계산되는 값이라 회원 화면에서는 다시 못 만듭니다 —
     관리자가 계산한 그대로 보냅니다. 태그는 떼고 글자만 보냅니다. */
  _teamQualitySummary={
    ...(competition?{decisionVersion:1,decisionPhase,bracketKey:_teamLiveSignatureFromMatches(publishedMatches)}:{}),
    score:total, voidedGames:voidedNumbers.join(','), scoreVersion:competition?competition.version:q.scoreVersion, conditional:conditional||null, grade, gradeLabel, sub:subText,
    opClass, opTitle:String(opTitle).replace(/^[^가-힣A-Za-z]+/,'').trim(), opSub,
    issues:issueItems.map(x=>String(x).replace(/<[^>]*>/g,'').trim()).filter(Boolean).slice(0,12)
  };

  el.innerHTML=`
    ${voidedNumbers.length?`<div class="qd-balance-note">미실시 ${voidedNumbers.length}경기를 제외한 ${matches.length}경기 기준입니다.</div>`:''}
    ${competition?'':`<div class="qd-header"><div class="qd-badge qd-${grade}"><span class="qd-badge-pts">${total}</span><span class="qd-badge-grade">${grade} · ${gradeLabel}</span></div><div class="qd-meta"><div class="qd-meta-title">🎯 경기 조건·운영 부담 참고</div><div class="qd-meta-sub">${subText}</div></div></div>`}
    ${settings.skillLookupOffline?'<div class="qd-balance-note">서버 점수를 확인하지 못해 기기에 저장된 점수로 편성했습니다.</div>':settings.skillLookupLocal?'<div class="qd-balance-note">기기 명부 기준입니다. 서버 보정점수를 쓰려면 명부의 서버 저장 연결에서 로그인하세요.</div>':''}
    <div class="op-check">
      <div class="op-status ${opClass}">
        <div class="op-status-main">${escText(opTitle)}</div>
        <div class="op-status-sub">${escText(opSub)}</div>
      </div>
      ${canCompare&&competition.version>=10&&!conditional.verified&&competition.eligible?'<button class="btn btn-secondary" onclick="teamReviewCurrentBracket()">현재 대진 비교하기</button>':''}
      <div class="op-chip-row">${opChips}</div>
    </div>
    <details class="team-quality-details"><summary>${competition?`상세 점검 · 경기 조건 참고 ${total}점`:'상세 점검'}</summary>
    ${competition?`<div class="qd-header"><div class="qd-badge qd-${grade}"><span class="qd-badge-pts">${total}</span><span class="qd-badge-grade">/ 100점</span></div><div class="qd-meta"><div class="qd-meta-title">합산 품질점수 · 기준 v${competition.version}</div><div class="qd-meta-sub">${competition.eligible?`아래 ${Object.keys(competition.maxima).length}개 배점 항목의 합계입니다. 출전은 필수 조건, 확정팀 분포는 별도 진단입니다. 점수만으로 재생성이 필요하다는 뜻은 아닙니다.`:'필수 조건 확인이 필요합니다. 합산점수와 관계없이 표시된 문제를 먼저 보완하세요.'}</div></div></div>`:''}
    ${conditional?`<div class="qd-balance-note" style="padding:14px;font-size:13px!important;line-height:1.65!important;">
      <strong>${conditional.verified?`현재 팀·설정 기준 후보 비교 ${conditional.score}점 · ${conditional.rank}/${conditional.count}위`:'현재 팀·설정 기준 후보 비교 · 미검증'}</strong><br>
      ${settings.teamComparisonNotice?escText(settings.teamComparisonNotice)+'<br>':''}
      ${conditional.verified?`${escText(conditional.label)} · 전체 대진 ${conditional.examined}회 탐색 중 조건을 통과한 ${conditional.count}개 서로 다른 후보와 비교했습니다. 전원 출전·확정팀·여복 기본 목표/검증된 조건부 조정·일정 범위를 지켰습니다.<br>최대 격차 ${conditional.current.maxAdjustedGap.toFixed(2)} / 비교 최선 ${conditional.best.maxAdjustedGap.toFixed(2)} · 접전 ${conditional.current.closeSensitivity[1].close} / 비교 최선 ${conditional.best.closeSensitivity[1].close}<br>검토 범위 내 순위이며 전체 최적은 미증명입니다. 실제 수동 대진은 비교하지 않았습니다.`:escText(conditional.reason)}${conditional.repairAvailable?`<br>같은 구성원의 균형 개선 후보 확인: 최대 격차 ${conditional.repairAvailable.maxBefore.toFixed(2)} → ${conditional.repairAvailable.maxAfter.toFixed(2)}. 기존 대진은 유지합니다.`:''}<br>${escText(conditional.constraintExplanation||'')}
    </div>`:''}
    <div class="op-issues">
      <div class="op-issues-title">실전 특이사항</div>
      <div class="op-issue-list">${issueHtml}</div>
    </div>
    <div class="qd-balance-note">${competition?'팀전 품질 · 경기별 접전 우선 · 개인 실력점수와 파트너 격차 반영 · 경기 결과를 보장하는 점수가 아닙니다':'실효 실력 기준: 개인 점수 우선 · 점수가 없는 선수는 급수·성별·나이 기준'}</div>
    <div class="qd-rows">
      ${rows.map(row=>`
        <div class="qd-row ${rowCls(row.pct)}">
          <span class="qd-row-icon">${icon(row.pct)}</span>
          <div class="qd-row-body">
            <div class="qd-row-label">${row.label}${row.max
              ?` <span style="font-size:.6rem;color:var(--dim);font-weight:400;">(${row.max}점)</span>`
              :` <span style="font-size:.6rem;color:var(--dim);font-weight:400;">(${row.kind||'참고'})</span>`}</div>
            <div class="qd-row-detail">${row.detail}</div>
          </div>
          <div class="qd-row-score">
            ${scoreTag(row.score,row.max,row.status)}
            ${row.score===null?'':barHtml(row.pct)}
          </div>
        </div>`).join('')}
    </div>
    </details>
    <div class="qd-footer">
      ${settings.teamMode&&matches.some(m=>m.locked)?'<div class="pin-count">고정 '+matches.filter(m=>m.locked).length+'경기 · 선수와 라운드, 코트를 유지합니다.</div>':''}
      <div style="display:flex;gap:8px;">
        <button id="teamReshuffleBtn" class="btn btn-gen" style="flex:1;padding:10px;font-size:.88rem;" onclick="reshuffleMatches()" ${_teamFullReassignmentLocked()||_teamAssignmentBusy?'disabled':''}>🎲 재배정</button>
        <button id="undoBtn" class="btn btn-undo" style="padding:10px 14px;font-size:.88rem;flex-shrink:0;" onclick="undoAction()" title="되돌릴 내역 없음" disabled>↩ 복원</button>
      </div>
    </div>
      <p id="teamReshuffleStatus" class="team-assign-status" role="status" aria-live="polite" data-state="${esc(_teamReshuffleState)}" ${_teamReshuffleMessage?'':'hidden'}>${esc(_teamReshuffleMessage)}</p>
    ${!competition&&total<=82?`<div class="qd-hint">💡 ${splitAudit&&splitAudit.genderGap>0.3?'팀 나누기부터 확인하세요. 같은 팀에서 재배정만 반복하면 개선이 작을 수 있습니다.':total<=70?'재생성을 권장합니다. 재배정 버튼을 눌러보세요.':'점수가 낮은 항목을 확인하고 필요 시 재배정하세요.'}</div>`:''}`;
}

function openQualityPanelAfterRender(scroll=false){
  const section=_teamForceOpenSection('sec-quality')||document.getElementById('sec-quality');
  const result=document.getElementById('resultArea');
  if(result)result.classList.remove('hidden');
  if(scroll){
    setTimeout(()=>{
      const target=document.getElementById('qualDash')||section||result;
      if(target)target.scrollIntoView({behavior:'smooth',block:'start'});
    },80);
  }
}


/* ═══ RENDER RESULTS ═══ */
function renderResults(matches,participants,settings){
  const isTeam=settings.teamMode;
  const wD=matches.filter(m=>m.type==='여복').length;
  const mD=matches.filter(m=>m.type==='남복').length;
  const xD=matches.filter(m=>m.type==='혼복').length;
  const aD=matches.filter(m=>m.type==='보정').length;
  const rounds=matches.length?Math.max(...matches.map(m=>m.round)):0;
  const avgLD=matches.length?matches.reduce((s,m)=>s+m.levelDiff,0)/matches.length:0;
  const unmet=participants.filter(p=>p.gamesPlayed<(p._goal!=null?p._goal:settings.gamesPerPlayer));
  const fillerCnt=matches.filter(m=>m.isFiller).length;

  // 예상 시간 계산 (점수제별 경기당 시간 반영)
  const perGameMin=_POINT_MINUTES[_pointSystem]||15;
  const totalMins=rounds*perGameMin;
  const fmtMin=(mm)=>mm>=60?`${Math.floor(mm/60)}시간 ${mm%60?mm%60+'분':''}`.trim():mm+'분';
  const timeStr=fmtMin(totalMins);
  // 점수제 비교 (다른 점수제면 얼마나 걸리는지) — 툴팁/부가표시용
  const altText=[25,21,15].filter(p=>p!==_pointSystem)
    .map(p=>`${p}점 ${fmtMin(rounds*_POINT_MINUTES[p])}`).join(' · ');

  /* 진행이 시작되면 **남은 양**을 함께 보여 줍니다 (운영자 2026-08-12
     "4경기 끝나면 총 경기 및 남은 경기는 21/25경기 이런 식으로"). 총 경기 수만
     있으면 지금 어디쯤인지 알 수 없습니다 — 라벨에 「남은」을 붙여 두 숫자의
     뜻을 못 헷갈리게 합니다(임원 화면의 진행률은 완료/전체라 방향이 반대입니다). */
  const doneCount=matches.filter((m,i)=>_isMatchDone(i)).length;
  const doneRoundCount=(()=>{
    const rs=[...new Set(matches.map(m=>Number(m&&m.round)||0))].filter(Boolean);
    return rs.filter(r=>matches.every((m,i)=>Number(m.round)!==r||_isMatchDone(i))).length;
  })();
  const started=doneCount>0;
  const sumItems=[
    started
      ? ['총 경기<span class="sv-sub">남은/전체</span>',`${matches.length-doneCount}/${matches.length}`,'sv-bl']
      : ['총 경기',matches.length,'sv-bl'],
    started
      ? ['라운드<span class="sv-sub">남은/전체</span>',`${rounds-doneRoundCount}/${rounds}`,'sv-bl']
      : ['라운드',rounds,'sv-bl'],
    [`예상 시간<span class="sv-sub">${_pointSystem}점 기준</span>`,timeStr,'sv-time'],
    ['여복',wD,'sv-wo'],['남복',mD,'sv-me'],['혼복',xD,'sv-mx'],
  ];
  if(aD)sumItems.push(['보정',aD,'sv-ac']);
  document.getElementById('sumGrid').innerHTML=sumItems
    .map(([l,v,c])=>`<div class="sum-box"><div class="sum-box-l">${l}</div><div class="sum-box-v ${c}" style="${String(v).length>4?'font-size:.9rem':''}">${v}</div></div>`).join('');

  // 점수제 비교 안내 (코트 부족 시 의사결정 도움)
  const cmpEl=document.getElementById('timeCompare');
  if(cmpEl) cmpEl.innerHTML=`⏱ 다른 점수제로 진행 시: ${altText}`;

  document.getElementById('statRow').innerHTML=[
    `<div class="stat-pill">목표달성 <b>${participants.length-unmet.length}/${participants.length}명</b></div>`,
    `<div class="stat-pill">여복<b>${wD}</b></div>`,
    `<div class="stat-pill">남복<b>${mD}</b></div>`,
    `<div class="stat-pill">혼복<b>${xD}</b></div>`,
    aD?`<div class="stat-pill">보정<b>${aD}</b></div>`:'',
    fillerCnt?`<div class="stat-pill">보완<b>${fillerCnt}</b></div>`:'',
    unmet.length?`<div class="stat-pill" style="color:var(--red)">미달 <b>${unmet.map(p=>p.name).join(', ')}</b></div>`:''
  ].join('');

  // 대진이 생겼으니 맨 위 품질 점검 카드를 엽니다(그 전까지는 숨어 있습니다).
  const qualityCard=document.getElementById('sec-quality');
  if(qualityCard)qualityCard.classList.toggle('hidden',!matches.length);

  renderQualityDashboard(matches,participants,settings);
  // 품질 패널 렌더 후 되돌리기 버튼 상태 동기화 (동적 생성된 버튼이 disabled로 초기화되기 때문)
  _updateUndoBtn();
  // 스코어보드: 팀 모드일 때만 표시
  document.getElementById('scoreboardSec').classList.toggle('hidden',!isTeam);
  // sync team names to scoreboard inputs
  document.getElementById('sbBlueName').value=teamNames.blue;
  document.getElementById('sbWhiteName').value=teamNames.white;

  // 연속 출전 경고 제거 (품질점검 "대진 간격" 항목으로 충분히 확인 가능)
  const _consecWarning={};

  // Build bracket
  const byRound={};
  matches.forEach(m=>{if(!byRound[m.round])byRound[m.round]=[];byRound[m.round].push(m);});

  // 현재 진행 라운드 = 아직 결과가 다 입력되지 않은 첫 라운드
  const _roundNums=Object.keys(byRound).map(Number).sort((a,b)=>a-b);
  let _currentPlayRound=null;
  for(const rn of _roundNums){
    const allDone=byRound[rn].every(m=>_isMatchDone(matches.indexOf(m)));
    if(!allDone){ _currentPlayRound=rn; break; }
  }
  // 전부 완료면 마지막 라운드를 현재로(완료 상태)
  const _allFinished = _currentPlayRound===null;
  window._currentPlayRound = _currentPlayRound; // 플로팅 버튼에서 참조

  const canPin=isTeam&&!!globalThis.TeamConstraints&&!_teamFullReassignmentLocked();
  const bracketHtml=Object.keys(byRound).sort((a,b)=>a-b).map(r=>{
    const ms=byRound[r].slice().sort((a,b)=>a.court-b.court);
    const cards=ms.map(m=>{
      const idx=matches.indexOf(m);
      const tc=m.type==='여복'?'women':m.type==='남복'?'men':m.type==='보정'?'adjust':'mixed';
      const tbc=m.type==='여복'?'tb-w':m.type==='남복'?'tb-m':m.type==='보정'?'tb-a':'tb-x';
      const ts=m.type+(m.isFiller?'(보완)':'');
      const t1b=isTeam&&_teamMatchIsBlueFirst(m);
      const p1label=isTeam?(t1b?teamNames.blue:teamNames.white):'A';
      const p2label=isTeam?(t1b?teamNames.white:teamNames.blue):'B';
      const p1cls=isTeam?(t1b?'tm-blue':'tm-white'):'tm-a';
      const p2cls=isTeam?(t1b?'tm-white':'tm-blue'):'tm-b';
      const sl1=isTeam?(t1b?teamNames.blue:teamNames.white):'A';
      const sl2=isTeam?(t1b?teamNames.white:teamNames.blue):'B';
      const sd1=isTeam?(t1b?'blue':'red'):'blue';
      const sd2=isTeam?(t1b?'red':'blue'):'red';
      const wl1Text=isTeam?(sd1==='blue'?'청 승':'홍 승'):`${sl1} 승`;
      const wl2Text=isTeam?(sd2==='blue'?'청 승':'홍 승'):`${sl2} 승`;
      const wl1=isTeam?`<span class="win-dot ${sd1}"></span><span class="win-label">${wl1Text}</span>`:wl1Text;
      const wl2=isTeam?`<span class="win-dot ${sd2}"></span><span class="win-label">${wl2Text}</span>`:wl2Text;
      return `<div class="match-card ${tc}${m.isFiller?' filler':''}" id="mc_${idx}">
        <div class="match-top">
          <span class="court-badge">${m.court}코트</span>
          ${canPin?`<button type="button" class="team-pin" aria-pressed="${!!m.locked}" aria-label="${m.round}라운드 ${m.court}코트 경기 고정" title="재배정할 때 이 선수와 코트를 유지합니다" onclick="toggleTeamPin(${idx},this)">${m.locked?'고정됨':'고정'}</button>`:m.locked?'<span class="team-pin">고정됨</span>':''}
          <span class="mtb ${tbc}">${ts}</span>
        </div>
        <div class="match-body">
          <div class="tm-side ${p1cls}">
            <span class="tm-prefix">${p1label}</span>
            <div class="tm-names">
              <span class="tm-name">${esc(m.team1A.name)}${m.team1A.isGuest?'<span class="guest-badge">G</span>':''}</span>
              <span class="tm-name">${esc(m.team1B.name)}${m.team1B.isGuest?'<span class="guest-badge">G</span>':''}</span>
            </div>
          </div>
          <div class="tm-vs">VS</div>
          <div class="tm-side ${p2cls}">
            <span class="tm-prefix">${p2label}</span>
            <div class="tm-names">
              <span class="tm-name">${esc(m.team2C.name)}${m.team2C.isGuest?'<span class="guest-badge">G</span>':''}</span>
              <span class="tm-name">${esc(m.team2D.name)}${m.team2D.isGuest?'<span class="guest-badge">G</span>':''}</span>
            </div>
          </div>
        </div>
        <div class="win-row">
          <button class="win-btn side1" id="wb1_${idx}" onclick="clickWin(${idx},'t1')">${wl1}</button>
          <button class="win-btn side2" id="wb2_${idx}" onclick="clickWin(${idx},'t2')">${wl2}</button>
          <span class="score-result" id="sr_${idx}"></span>
        </div>
      </div>`;
    }).join('');
    const isLocked=_lockedBeforeRound!=null && r<_lockedBeforeRound;
    const editBtn=settings.teamMode
      ? ''
      : isLocked
      ? `<button class="round-edit-btn locked" onclick="alertRoundLocked(${r})">🔒 변경 잠금</button>`
      : `<button class="round-edit-btn" onclick="openRoundChange(${r})">✏️ 선수 변경</button>`;
    const isCurrent = (+r===_currentPlayRound);
    const nowBadge = isCurrent ? `<span class="round-now-badge">● 진행중</span>` : '';
    return `<div class="round-block${isCurrent?' round-current':''}" id="roundBlock_${r}"><div class="round-header"><span class="round-badge">ROUND ${r}</span>${nowBadge}${editBtn}<div class="round-line"></div></div><div class="match-grid">${cards}</div></div>`;
  }).join('');
  document.getElementById('tabBracket').innerHTML=bracketHtml;

  // Players tab — sortable + filterable
  buildPlayersTable(participants, settings);

  // 현재 진행 라운드 하이라이트 + 플로팅 버튼 초기화
  updateCurrentRoundHighlight();
  _renderLiveOpsSummary();
  if(typeof renderAutoFlowDashboard==='function')renderAutoFlowDashboard();

}

/* ═══ 예측 설문 (예측왕 퀴즈) ═══
   대진안을 고수들에게 보내 승자 예측(5단계)을 모은다 — 급수 영점 조정의 입력.
   규칙 (2026-08-14 운영자):
   - payload 에는 **이름만** 싣는다. 급수·합계를 실으면 응답이 급수를 되읽는다(앵커링).
   - 설문 링크는 응답 대상에게만 — 전체 공개는 본대진 하나뿐이다.
   - 집계는 기대 점수로 — 픽 개수 집계는 박빙 10개를 통승 10개로 부풀린다(5:20 오판의 원인).
   저장 경로는 live/<6자리 ID> — 보안 규칙(database.rules.json)이 live/ 아래
   세션형 키만 허용하므로, 새 최상위(quiz/)나 새 접두사(quiz_)는 규칙 배포 없이는
   막힌다. 규칙은 임의로 배포하지 않는다(운영자 보류 사항). kind:'expertQuiz' 로 구분. */
const TEAM_QUIZ_STORAGE_KEY='badminton_team_quizId';
// 지난 설문들의 ID 이력 — 대진이 바뀌어도 응답은 선수 영점 조정 재료로 남는다.
// 새 설문이 이전 것을 덮어써서 서버의 응답을 찾을 길이 사라지면 안 된다.
const TEAM_QUIZ_HISTORY_KEY='badminton_team_quizHistory';
function _teamQuizRemember(qid,sig){
  try{
    const h=KokMatchStorage.getJson(TEAM_QUIZ_HISTORY_KEY,[]);
    if(!h.some(x=>x&&x.qid===qid)){
      h.push({qid,sig,createdAt:Date.now()});
      KokMatchStorage.setJson(TEAM_QUIZ_HISTORY_KEY,h.slice(-40));
    }
  }catch(e){}
}
let _quizWatchRef=null,_quizWatchId=null;
function _teamQuizPayload(){
  return {
    kind:'expertQuiz',
    createdAt:Date.now(),
    expiresAt:Date.now()+2*24*60*60*1000,
    sig:_teamLiveSignature(),
    matches:currentMatches.map(m=>{
      const t1b=_teamMatchIsBlueFirst(m);
      const p1=[m.team1A.name,m.team1B.name],p2=[m.team2C.name,m.team2D.name];
      return {num:Number(m.matchNumber),round:Number(m.round),court:Number(m.court),
        type:m.type,t1:t1b?p1:p2,t2:t1b?p2:p1};
    }),
    // 시스템의 경기별 기대(청 승률 버킷) — 응답 페이지가 **제출 후에만** 보여준다.
    // 결과 대조가 있어야 재미가 있고, 갈린 지점을 생각해보는 게 개선 재료가 된다
    // (운영자 2026-08-15). 급수 숫자가 아니라 확률 버킷이라 앵커링 정보는 아니다.
    sys:_teamQuizSystemExpectation(currentMatches).probs,
    players:currentParticipants.map(p=>p.name)
  };
}
function _teamQuizUrl(qid){
  const base=location.origin+location.pathname.replace(/[^/]*$/,'');
  return base+'quiz.html?q='+qid;
}
async function teamQuizShare(){
  closePrintMenu();
  if(!currentMatches.length){alert('대진표를 먼저 생성해 주세요.');return;}
  if(!currentSettings.teamMode){alert('예측 설문은 청·홍 팀전 대진에서만 만들 수 있습니다.');return;}
  if(!_fbInit()){alert('서버 연결에 실패했어요. 네트워크를 확인해 주세요.');return;}
  const sig=_teamLiveSignature();
  const stored=KokMatchStorage.getJson(TEAM_QUIZ_STORAGE_KEY,null);
  // 새 설문을 만들기 전에 지금 것부터 이력에 — 응답은 드랍하지 않는다.
  if(stored&&stored.qid)_teamQuizRemember(stored.qid,stored.sig||'');
  let qid=(stored&&stored.sig===sig)?stored.qid:null;
  try{
    if(!qid){
      qid=_genLiveId();
      await _fbDb.ref('live/'+qid).set(_teamQuizPayload());
      KokMatchStorage.setJson(TEAM_QUIZ_STORAGE_KEY,{qid,sig});
      _teamQuizRemember(qid,sig);
    }
  }catch(e){alert('설문 저장에 실패했습니다. 네트워크를 확인해 주세요.');return;}
  _teamQuizWatch(qid);
  const url=_teamQuizUrl(qid);
  const text=`🎯 예측왕 퀴즈\n이번 팀전, 누가 이길까요? 다른 분과 상의 없이 혼자 찍어 주세요.\n\n${url}`;
  if(navigator.share){
    try{await navigator.share({title:'예측왕 퀴즈',text});return;}
    catch(e){if(e&&e.name==='AbortError')return;}
  }
  try{
    await navigator.clipboard.writeText(text);
    alert('설문 링크를 복사했습니다. 고수들에게 「개인톡」으로 보내 주세요.\n(단톡방에 뿌리면 서로 상의하게 되어 5표가 1표가 됩니다)');
  }catch(e){prompt('아래 링크를 복사해 개인톡으로 보내 주세요.',url);}
}
function _teamQuizAutoWatch(){
  const stored=(typeof KokMatchStorage!=='undefined'&&KokMatchStorage.getJson)
    ?KokMatchStorage.getJson(TEAM_QUIZ_STORAGE_KEY,null):null;
  if(!stored||!stored.qid){_teamQuizPanel(null);return;}
  if(!currentMatches.length){_teamQuizPanel(null);return;}
  if(stored.sig!==_teamLiveSignature()){
    // 대진이 바뀌어도 응답은 버리지 않는다 — 설문의 산출물은 「보정된 대진」이 아니라
    // 「보정된 선수」다(운영자 2026-08-14 "해당 경기가 아니더라도 시스템 예측과
    // 직관이 얼마나 일치하는지는 알 수 있잖아"). 채점(예측왕)만 실전이 있어야 한다.
    if(_quizWatchRef){_quizWatchRef.off();_quizWatchRef=null;_quizWatchId=null;}
    const el=document.getElementById('quizPanel');
    if(el){
      el.classList.remove('hidden');
      el.innerHTML='이전 설문은 <b>대진이 바뀌어 마감됐습니다</b>. 기존 응답은 보관됩니다. 위의 「설문 링크 공유」에서 새 설문을 만들 수 있습니다.';
    }
    return;
  }
  if(!_fbInit())return;
  _teamQuizWatch(stored.qid);
}
function _teamQuizWatch(qid){
  if(!_fbDb||!qid)return;
  if(_quizWatchRef&&_quizWatchId===qid)return;
  if(_quizWatchRef)_quizWatchRef.off();
  _quizWatchId=qid;
  _quizWatchRef=_fbDb.ref('live/'+qid+'/responses');
  _quizWatchRef.on('value',snap=>_teamQuizPanel(snap.val()||{}),()=>{});
}
function _teamQuizConsensus(responses,matches){
  const P={1:.9,2:.675,3:.5,4:.325,5:.1};
  let blue=0; const split=[]; const probs={};
  (matches||[]).forEach(m=>{
    const num=Number(m.matchNumber!=null?m.matchNumber:m.num);
    const ps=Object.values(responses||{}).map(r=>P[r&&r.a&&r.a[num]]).filter(v=>v!=null);
    if(!ps.length){blue+=0.5;return;}
    const avg=ps.reduce((s,v)=>s+v,0)/ps.length;
    probs[num]={p:avg,n:ps.length};
    blue+=avg;
    const b=ps.filter(v=>v>0.5).length,w=ps.filter(v=>v<0.5).length;
    if(b&&w)split.push(num);
  });
  const r1=x=>Math.round(x*10)/10;
  return {blue:r1(blue),red:r1((matches||[]).length-blue),split,probs};
}
/* 시스템 자체의 경기별 기대 — 백중 .5 · 우세 .75 · 큰 우세 .9
   (9ZJ2VH 백테스트: 우세 판정 적중 12/16 = 75%). 설문 합의와 같은 단위라 바로 비교된다. */
function _teamQuizSystemExpectation(matches){
  let blue=0; const probs={};
  (matches||[]).forEach(m=>{
    const t1b=_teamMatchIsBlueFirst(m);
    const d=(Number(m.team1Level)||0)-(Number(m.team2Level)||0);
    const blueDiff=t1b?d:-d;
    const a=Math.abs(blueDiff);
    const p=a<=0.5?0.5:(a<=1.5?0.75:0.9);
    const bp=Math.round((blueDiff>=0?p:1-p)*100)/100;
    probs[Number(m.matchNumber)]=bp;
    blue+=bp;
  });
  return {blue:Math.round(blue*10)/10,probs};
}
/* 정합 판정 (운영자 2026-08-15 "실전과 상관없이 시스템 예측과 얼마나 유사한지,
   오차가 크지 않다면 그게 성공"): 총점 오차 ≤2 그리고 강한 불일치 ≤2경기 = 성공.
   강한 불일치 경기의 선수들이 급수 재검토 후보다. */
function _teamQuizCompare(responses,matches){
  const exp=_teamQuizConsensus(responses,matches);
  const sys=_teamQuizSystemExpectation(matches);
  const flags=[];
  (matches||[]).forEach(m=>{
    const num=Number(m.matchNumber!=null?m.matchNumber:m.num);
    const e=exp.probs[num];
    if(!e)return;
    if(Math.abs(sys.probs[num]-e.p)>=0.35){
      const t1b=_teamMatchIsBlueFirst(m);
      const names=[m.team1A,m.team1B,m.team2C,m.team2D].map(p=>p&&p.name).filter(Boolean);
      flags.push({num,names,sys:sys.probs[num],exp:Math.round(e.p*100)/100,votes:e.n});
    }
  });
  const gap=Math.round(Math.abs(sys.blue-exp.blue)*10)/10;
  return {exp,sys,gap,flags,ok:gap<=2&&flags.length<=2};
}
function _teamQuizPanel(responses){
  const el=document.getElementById('quizPanel'); if(!el)return;
  if(responses===null){el.classList.add('hidden');el.innerHTML='';return;}
  const rows=Object.values(responses||{});
  el.classList.remove('hidden');
  if(!rows.length){
    el.innerHTML='🎯 예측 설문: 아직 응답이 없습니다 — 링크를 받은 고수들이 제출하면 여기 모입니다.';
    return;
  }
  const cmp=_teamQuizCompare(responses,currentMatches);
  const names=rows.map(r=>esc(r.n||'?')).join(' · ');
  const sysRed=Math.round((currentMatches.length-cmp.sys.blue)*10)/10;
  let html='🎯 예측 설문 응답 <b>'+rows.length+'명</b> ('+names+')'
    +'<br>시스템 <b>청 '+cmp.sys.blue+' : '+sysRed+' 홍</b>'
    +' · 고수 합의 <b>청 '+cmp.exp.blue+' : '+cmp.exp.red+' 홍</b>'
    +' · 총점 오차 <b>'+cmp.gap+'점</b> '
    +(cmp.ok?'✅ 정합(기준: 오차 ≤2 · 강한 불일치 ≤2)':'⚠ 재검토 권장');
  if(cmp.flags.length){
    const flagNums=cmp.flags.map(f=>f.num).join(', ');
    const flagNames=[...new Set(cmp.flags.flatMap(f=>f.names))].map(esc).join('·');
    html+='<br>강한 불일치 '+cmp.flags.length+'경기('+flagNums+'번) — 급수 재검토 후보: '+flagNames;
  }
  if(cmp.exp.split.length)html+='<br>고수끼리 갈린 경기: '+cmp.exp.split.join(', ')+'번';
  el.innerHTML=html;
}

/* 참가자 현황 테이블 — 정렬/필터 */
let _ptSort={col:'name',dir:1};
let _ptParticipants=[];
let _ptSettings={};

function buildPlayersTable(participants, settings){
  _ptParticipants=participants;
  _ptSettings=settings;
  _ptSort={col:'name',dir:1};
  // 새 대진표 생성 시 필터 영역 초기화
  document.getElementById('tabPlayers').innerHTML='';
  renderPlayersTable();
}

function ptSortBy(col){
  if(_ptSort.col===col) _ptSort.dir*=-1;
  else {_ptSort.col=col;_ptSort.dir=1;}
  renderPlayersTable();
}

function renderPlayersTable(){
  const s=_ptSort, st=_ptSettings;
  const filterTeam=document.getElementById('ptFilterTeam')?.value||'all';
  const filterGender=document.getElementById('ptGenderVal')?.value||'all';

  let rows=[..._ptParticipants];
  if(filterTeam!=='all') rows=rows.filter(p=>p.team===(filterTeam==='blue'?'청팀':'홍팀'));
  if(filterGender!=='all') rows=rows.filter(p=>p.gender===(filterGender==='M'?'M':'F'));

  rows.sort((a,b)=>{
    let av,bv;
    if(s.col==='name'){av=a.name;bv=b.name;return av.localeCompare(bv,'ko')*s.dir;}
    if(s.col==='team'){av=a.team;bv=b.team;}
    if(s.col==='level'){av=a.level;bv=b.level;}
    if(s.col==='gender'){av=a.gender;bv=b.gender;}
    if(s.col==='games'){av=a.gamesPlayed;bv=b.gamesPlayed;}
    if(s.col==='wins'){av=a._wins||0;bv=b._wins||0;}
    if(s.col==='losses'){av=a._losses||0;bv=b._losses||0;}
    if(s.col==='women'){av=a.womenDoublesPlayed;bv=b.womenDoublesPlayed;}
    if(s.col==='men'){av=a.menDoublesPlayed;bv=b.menDoublesPlayed;}
    if(s.col==='mixed'){av=a.mixedDoublesPlayed;bv=b.mixedDoublesPlayed;}
    if(s.col==='adjust'){av=a.adjustmentPlayed||0;bv=b.adjustmentPlayed||0;}
    return (av>bv?1:av<bv?-1:0)*s.dir;
  });

  const arrow=col=>s.col===col?(s.dir===1?' ▲':' ▼'):'';

  const hasTeam=_ptParticipants.some(p=>p.team==='청팀'||p.team==='홍팀');
  const bn=teamNames.blue, wn=teamNames.white;

  const pRowsHtml=rows.map(p=>{
    // 중간 투입 선수는 개인 목표(_njGames) 기준, 그 외는 전체 목표
    const pGoal=(p._njGames!=null?p._njGames:st.gamesPerPlayer);
    const stEl=p.gamesPlayed<pGoal?`<span class="st-bad">❌${p.gamesPlayed}</span>`:
               p.gamesPlayed===pGoal?`<span class="st-ok">✅${p.gamesPlayed}</span>`:
               `<span class="st-plus">+${p.gamesPlayed-pGoal}(${p.gamesPlayed})</span>`;
    const _ti=p.team==='청팀'?'🔵':p.team==='홍팀'?'🔴':'';
    const tn=p.team==='청팀'?(_ti+' '+bn):p.team==='홍팀'?(_ti+' '+wn):'—';
    const tc=p.team==='청팀'?'class="td-blue"':p.team==='홍팀'?'class="td-brown"':'class="td-dim"';
    const joinerBadge=p.isNewJoiner?`<span class="joiner-badge" title="중간 투입 (목표 ${pGoal}게임)">중간</span>`:'';
    return `<tr>
      <td>${esc(p.name)}${p.isGuest?'<span class="guest-badge">G</span>':''}${joinerBadge}</td>
      <td ${tc}>${tn}</td>
      <td>${p.gender==='M'?'남':'여'}</td>
      <td>${stEl}</td>
      <td class="td-blue td-bold">${p._wins||0}</td>
      <td class="td-brown td-bold">${p._losses||0}</td>
      <td class="td-dim">${p.womenDoublesPlayed}</td>
      <td class="td-dim">${p.menDoublesPlayed}</td>
      <td class="td-dim">${p.mixedDoublesPlayed}</td>
      <td class="td-dim">${p.adjustmentPlayed||0}</td>
    </tr>`;
  }).join('');

  const hasTeamFilter = hasTeam;
  const bn2=teamNames.blue, wn2=teamNames.white;

  // 필터 영역은 처음 한 번만 그림 (이미 존재하면 값 유지)
  const filterArea = document.getElementById('ptFilterArea');
  if(!filterArea){
    // tabPlayers 초기화 및 필터 영역 생성
    const teamOpts = hasTeamFilter
      ? `<option value="all">팀 전체</option><option value="blue">${bn2}</option><option value="white">${wn2}</option>`
      : `<option value="all">팀 전체</option>`;
    document.getElementById('tabPlayers').innerHTML=`
      <div id="ptFilterArea" style="display:flex;gap:6px;margin-bottom:9px;flex-wrap:wrap;align-items:center;">
        <select id="ptFilterTeam" onchange="renderPlayersTable()" style="background:var(--sur2);border:1px solid var(--bdr);color:var(--txt);border-radius:6px;padding:5px 9px;font-size:.74rem;font-family:'Noto Sans KR',sans-serif;outline:none;">${teamOpts}</select>
        <div id="ptGenderBtns" style="display:flex;gap:4px;"></div>
        <span style="font-size:.66rem;color:var(--dim);margin-left:2px;">열 제목 클릭 → 정렬</span>
        <span id="ptCountLabel" style="margin-left:auto;font-size:.7rem;color:var(--dim);"></span>
      </div>
      <div id="ptTableArea"></div>`;
    renderGenderBtns();
  } else {
    // 팀 옵션 텍스트 갱신 (팀명 변경 대응)
    const sel=document.getElementById('ptFilterTeam');
    if(sel&&sel.options.length>1){
      if(sel.options[1]) sel.options[1].text=bn2;
      if(sel.options[2]) sel.options[2].text=wn2;
    }
  }

  document.getElementById('ptCountLabel').textContent=`${rows.length}명 표시`;

  const th=(col,label)=>`<th class="pt-th" onclick="ptSortBy('${col}')">${label}${arrow(col)}</th>`;
  document.getElementById('ptTableArea').innerHTML=`
    <div class="ptable-wrap"><table class="ptable">
      <thead><tr>
        ${th('name','이름')}${th('team','팀')}${th('gender','성별')}
        ${th('games','게임수')}${th('wins','승')}${th('losses','패')}${th('women','여복')}${th('men','남복')}${th('mixed','혼복')}${th('adjust','보정')}
      </tr></thead>
      <tbody>${pRowsHtml}</tbody>
    </table></div>`;
}

function renderGenderBtns(){
  const cur=document.getElementById('ptFilterGender_val')||'all';
  const btns=[['all','전체'],['M','남'],['F','여']];
  const container=document.getElementById('ptGenderBtns');
  if(!container)return;
  // store current value in a hidden element
  const stored=document.getElementById('ptGenderVal')?.value||'all';
  container.innerHTML=btns.map(([v,l])=>{
    const active=stored===v;
    return `<button onclick="setGenderFilter('${v}')" style="
      padding:4px 11px;border-radius:6px;font-size:.74rem;font-weight:700;
      font-family:'Noto Sans KR',sans-serif;cursor:pointer;transition:all .15s;
      border:1.5px solid ${active?'var(--bll)':'var(--bdr)'};
      background:${active?'rgba(96,165,250,.15)':'transparent'};
      color:${active?'var(--bll)':'var(--dim)'};">${l}</button>`;
  }).join('')+'<input type="hidden" id="ptGenderVal" value="'+stored+'">';
}

function setGenderFilter(val){
  const el=document.getElementById('ptGenderVal');
  if(el) el.value=val;
  renderGenderBtns();
  renderPlayersTable();
}

/* ═══ PRINT ═══ */
function togglePrintMenu(){
  if(isMobile()){
    // 모바일: 바텀시트
    document.getElementById('printSheet').classList.add('open');
    document.getElementById('printSheetOverlay').classList.add('open');
  } else {
    // 데스크탑: 기존 드롭다운
    const m=document.getElementById('printMenu');
    m.classList.toggle('open');
    if(m.classList.contains('open')){
      setTimeout(()=>document.addEventListener('click',closePrintMenu,{once:true}),0);
    }
  }
}
function closePrintMenu(){
  // 드롭다운
  const m=document.getElementById('printMenu');
  if(m) m.classList.remove('open');
  // 바텀시트
  const sheet=document.getElementById('printSheet');
  const overlay=document.getElementById('printSheetOverlay');
  if(sheet) sheet.classList.remove('open');
  if(overlay) overlay.classList.remove('open');
}

function doPrint(mode){
  closePrintMenu();
  if(!currentMatches.length){alert('대진표를 먼저 생성해주세요.');return;}

  const isTeam=currentSettings.teamMode;
  const bn=teamNames?teamNames.blue:'청 팀';
  const wn=teamNames?teamNames.white:'홍 팀';

  // 렌더링용 HTML 생성
  const html = buildPrintHtml(mode, isTeam, bn, wn);

  if(isMobile()){
    // 모바일: 이미지 미리보기
    showImgPreview(mode, html, bn, wn);
  } else {
    // 데스크탑: 기존 인쇄
    document.getElementById('printPage').innerHTML = html;
    window.print();
  }
}

function buildPrintHtml(mode, isTeam, bn, wn){
  if(mode==='bracket'){
    const byRound={};
    currentMatches.forEach(m=>{if(!byRound[m.round])byRound[m.round]=[];byRound[m.round].push(m);});
    const rounds=Object.keys(byRound).sort((a,b)=>a-b);
    const roundsHtml=rounds.map(r=>{
      const cards=byRound[r].map(m=>{
        const tc=m.type==='여복'?'p-women':m.type==='남복'?'p-men':m.type==='보정'?'p-adjust':'p-mixed';
        const ptc=m.type==='여복'?'pw':m.type==='남복'?'pm':m.type==='보정'?'pa':'px';
        const ts=m.type+(m.isFiller?'(보완)':'');
        const t1b=isTeam&&_teamMatchIsBlueFirst(m);
        const p1label=isTeam?(t1b?bn:wn):'A';
        const p2label=isTeam?(t1b?wn:bn):'B';
        const p1side=isTeam?(t1b?'pb':'pw2'):'pa';
        const p2side=isTeam?(t1b?'pw2':'pb'):'pbb';
        return `<div class="p-card ${tc}${m.isFiller?' p-filler':''}">
          <div class="p-top"><span class="p-type ${ptc}">${ts}</span><span>코트 ${m.court}</span></div>
          <div class="p-body">
            <div class="p-side ${p1side}"><span class="p-prefix">${p1label}</span>
              <div>
                <div class="p-row">${m.team1A.name}${m.team1A.isGuest?'<span class="p-guest-badge">G</span>':''}</div>
                <div class="p-row">${m.team1B.name}${m.team1B.isGuest?'<span class="p-guest-badge">G</span>':''}</div>
              </div>
            </div>
            <div class="p-vs">VS</div>
            <div class="p-side ${p2side}"><span class="p-prefix">${p2label}</span>
              <div>
                <div class="p-row">${m.team2C.name}${m.team2C.isGuest?'<span class="p-guest-badge">G</span>':''}</div>
                <div class="p-row">${m.team2D.name}${m.team2D.isGuest?'<span class="p-guest-badge">G</span>':''}</div>
              </div>
            </div>
          </div>
        </div>`;
      }).join('');
      return `<div class="p-round-block"><div class="p-round-title">ROUND ${r}</div><div class="p-match-grid">${cards}</div></div>`;
    }).join('');
    const titleSuffix=isTeam?` — ${bn} vs ${wn}`:'';
    return `<div class="p-main-head"><h1>🏸 배드민턴 대진표${titleSuffix}</h1></div>${roundsHtml}`;
  } else {
    const all=currentParticipants.slice().sort((a,b)=>a.name.localeCompare(b.name,'ko'));
    const blue=all.filter(p=>p.team==='청팀');
    const white=all.filter(p=>p.team==='홍팀');
    const getRole=(name,side)=>{
      if(captains[side].leader===name) return '단장';
      if(captains[side].sub===name) return '부단장';
      return '';
    };
    const sortWithRoles=(list,side)=>[...list].sort((a,b)=>{
      const ra=a.name===captains[side].leader?0:a.name===captains[side].sub?1:2;
      const rb=b.name===captains[side].leader?0:b.name===captains[side].sub?1:2;
      return ra-rb||a.name.localeCompare(b.name,'ko');
    });
    const rosterBlock=(players,cls,title,side)=>{
      if(!players.length) return '';
      const sorted=side?sortWithRoles(players,side):players;
      const names=sorted.map(p=>{
        const role=side?getRole(p.name,side):'';
        const roleBadge=role?`<span class="p-cap-badge p-cap-${role==='단장'?'leader':'sub'}">${role}</span>`:'';
        const guestBadge=p.isGuest?'<span class="p-guest-badge">G</span>':'';
        return `<div class="p-roster-name">${esc(p.name)}${guestBadge}${roleBadge}</div>`;
      }).join('');
      return `<div class="p-roster-section"><div class="p-roster-title ${cls}">${title} (${players.length}명)</div><div class="p-roster-grid">${names}</div></div>`;
    };
    let content='';
    if(mode==='all'){
      content=rosterBlock(all,'all','전체 선수 명단',null);
      if(blue.length) content+=rosterBlock(blue,'blue',bn+' 명단','blue');
      if(white.length) content+=rosterBlock(white,'white',wn+' 명단','white');
    } else if(mode==='blue'){
      content=rosterBlock(blue,'blue',bn+' 명단','blue');
    } else if(mode==='white'){
      content=rosterBlock(white,'white',wn+' 명단','white');
    }
    return `<div class="p-main-head"><h1>🏸 배드민턴 선수 명단</h1></div>${content}`;
  }
}

// ── 모바일 이미지 빌더 ──
function buildMobileHtml(mode, isTeam, bn, wn){
  if(mode==='bracket'){
    const byRound={};
    currentMatches.forEach(m=>{if(!byRound[m.round])byRound[m.round]=[];byRound[m.round].push(m);});
    const rounds=Object.keys(byRound).sort((a,b)=>a-b);
    const roundsHtml=rounds.map(r=>{
      const cards=byRound[r].map(m=>{
        const tc=m.type==='여복'?'type-w':m.type==='남복'?'type-m':m.type==='보정'?'type-a':'type-x';
        const ts=m.type+(m.isFiller?'(보완)':'');
        return `<div class="render-card ${tc}">
          <div class="render-card-top"><span class="rt-type">${ts}</span><span class="rt-court">코트 ${m.court}</span></div>
          <div class="render-card-body">
            <div class="render-side sb">
              <div class="render-name">${m.team1A.name}</div>
              <div class="render-name">${m.team1B.name}</div>
            </div>
            <div class="render-vs">VS</div>
            <div class="render-side sw">
              <div class="render-name">${m.team2C.name}</div>
              <div class="render-name">${m.team2D.name}</div>
            </div>
          </div>
        </div>`;
      }).join('');
      return `<div class="render-round"><div class="render-round-badge">ROUND ${r}</div><div class="render-match-grid">${cards}</div></div>`;
    }).join('');
    return `<div class="render-wrap"><div class="render-title">🏸 배드민턴 대진표${isTeam?' — '+bn+' vs '+wn:''}</div>${roundsHtml}</div>`;
  } else {
    const all=currentParticipants.slice().sort((a,b)=>a.name.localeCompare(b.name,'ko'));
    const blue=all.filter(p=>p.team==='청팀');
    const white=all.filter(p=>p.team==='홍팀');
    const getRole=(name,side)=>captains[side].leader===name?'단장':captains[side].sub===name?'부단장':'';
    const sortWithRoles=(list,side)=>[...list].sort((a,b)=>{
      const ra=a.name===captains[side].leader?0:a.name===captains[side].sub?1:2;
      const rb=b.name===captains[side].leader?0:b.name===captains[side].sub?1:2;
      return ra-rb||a.name.localeCompare(b.name,'ko');
    });
    const block=(players,cls,title,side)=>{
      if(!players.length)return'';
      const sorted=side?sortWithRoles(players,side):players;
      const names=sorted.map(p=>{
        const role=side?getRole(p.name,side):'';
        const badge=role?`<span class="render-cap ${role==='단장'?'leader':'sub'}">${role}</span>`:'';
        const guestB=p.isGuest?'<span class="render-guest-badge">G</span>':'';
        return `<div class="render-roster-name">${esc(p.name)}${guestB}${badge}</div>`;
      }).join('');
      return `<div class="render-roster-section"><div class="render-roster-title ${cls}">${title} (${players.length}명)</div><div class="render-roster-grid">${names}</div></div>`;
    };
    let content='';
    if(mode==='all'){content=block(all,'all','전체 선수',null);if(blue.length)content+=block(blue,'blue',bn,side='blue');if(white.length)content+=block(white,'white',wn,side='white');}
    else if(mode==='blue') content=block(blue,'blue',bn+' 명단','blue');
    else if(mode==='white') content=block(white,'white',wn+' 명단','white');
    return `<div class="render-wrap"><div class="render-title">🏸 선수 명단</div>${content}</div>`;
  }
}

let _previewImgDataUrl='';
let _previewImgUrls=[]; // 여러 장일 때
let _previewCurrentPage=0;

function showImgPreview(mode, printHtml, bn, wn){
  const isTeam=currentSettings.teamMode;
  const titleMap={'bracket':'대진표','all':'선수 전체 명단','blue':bn+' 명단','white':wn+' 명단'};
  document.getElementById('imgPreviewTitle').textContent='🖨️ '+titleMap[mode];
  document.getElementById('imgPreviewImg').style.display='none';
  document.getElementById('imgLoading').style.display='block';
  document.getElementById('imgLoading').textContent='🔄 이미지 생성 중...';
  document.getElementById('imgPreviewOverlay').classList.remove('hidden');
  document.getElementById('printPage').innerHTML=printHtml;

  _previewImgUrls=[];
  _previewCurrentPage=0;

  // 대진표는 라운드 청크로 분할, 명단은 단일
  const chunks=buildMobileChunks(mode, isTeam, bn, wn);

  // 페이지 인디케이터 표시 설정
  const pageEl=document.getElementById('imgPageIndicator');
  if(pageEl) pageEl.style.display=chunks.length>1?'block':'none';

  captureChunksSequentially(chunks, 0, ()=>{
    showPage(0);
    document.getElementById('imgLoading').style.display='none';
    if(navigator.share||navigator.canShare){
      document.getElementById('imgBtnShare').style.display='flex';
    }
  });
}

// 청크 배열을 순서대로 캡처
function captureChunksSequentially(chunks, idx, onDone){
  if(idx>=chunks.length){ onDone(); return; }

  const renderDiv=document.createElement('div');
  renderDiv.style.cssText='position:fixed;left:-9999px;top:0;width:390px;background:#fff;padding:0;margin:0;';
  renderDiv.innerHTML=chunks[idx];
  document.body.appendChild(renderDiv);

  setTimeout(()=>{
    // 콘텐츠 높이에 따라 scale 동적 결정
    // iOS Safari 캔버스 최대 크기: 4096×4096 (16MB)
    const MAX_CANVAS_PX=4000;
    const w=390;
    const h=renderDiv.scrollHeight;
    let scale=Math.min(3, Math.floor(MAX_CANVAS_PX/Math.max(w,h)*10)/10);
    scale=Math.max(1.5, scale); // 최소 1.5

    html2canvas(renderDiv,{
      scale,
      useCORS:true,
      backgroundColor:'#ffffff',
      logging:false,
      width:w,
      height:h,
      windowWidth:390,
    }).then(canvas=>{
      // JPEG로 압축 (PNG 대비 파일 크기 70% 감소, 화질 유지)
      _previewImgUrls.push(canvas.toDataURL('image/jpeg',0.92));
      document.body.removeChild(renderDiv);
      // 첫 장 완료 시 즉시 표시
      if(idx===0){
        showPage(0);
        document.getElementById('imgLoading').textContent=`🔄 ${idx+2}/${chunks.length} 생성 중...`;
      }
      captureChunksSequentially(chunks, idx+1, onDone);
    }).catch(()=>{
      document.body.removeChild(renderDiv);
      captureChunksSequentially(chunks, idx+1, onDone);
    });
  },150);
}

function showPage(page){
  if(!_previewImgUrls.length) return;
  _previewCurrentPage=Math.max(0,Math.min(page,_previewImgUrls.length-1));
  const img=document.getElementById('imgPreviewImg');
  img.src=_previewImgUrls[_previewCurrentPage];
  img.style.display='block';
  _previewImgDataUrl=_previewImgUrls[_previewCurrentPage];

  // 페이지 인디케이터 업데이트
  const pageEl=document.getElementById('imgPageIndicator');
  if(pageEl && _previewImgUrls.length>1){
    pageEl.textContent=`${_previewCurrentPage+1} / ${_previewImgUrls.length}`;
    pageEl.style.display='block';
  }
  // 이전/다음 버튼
  const prevBtn=document.getElementById('imgBtnPrev');
  const nextBtn=document.getElementById('imgBtnNext');
  if(prevBtn) prevBtn.style.display=_previewImgUrls.length>1?'flex':'none';
  if(nextBtn) nextBtn.style.display=_previewImgUrls.length>1?'flex':'none';
  if(prevBtn) prevBtn.disabled=_previewCurrentPage===0;
  if(nextBtn) nextBtn.disabled=_previewCurrentPage>=_previewImgUrls.length-1;
  // 네비 영역 + 전체저장 버튼
  const navEl=document.getElementById('imgPreviewNav');
  if(navEl) navEl.style.display=_previewImgUrls.length>1?'flex':'none';
  const pdfBtn=document.getElementById('imgBtnPdf');
  if(pdfBtn) pdfBtn.style.display='flex';
}

// buildMobileHtml → 청크 배열 반환 (대진표: 라운드 3개씩 분할)
function buildMobileChunks(mode, isTeam, bn, wn){
  if(mode!=='bracket'){
    return [buildMobileHtml(mode, isTeam, bn, wn)];
  }
  // 대진표: 라운드를 균등 분할 (단톡방에서 한 장씩 잘 보이도록)
  const byRound={};
  currentMatches.forEach(m=>{
    if(!byRound[m.round]) byRound[m.round]=[];
    byRound[m.round].push(m);
  });
  const rounds=Object.keys(byRound).sort((a,b)=>a-b);
  const MAX_PER_CHUNK=3;
  const numChunks=Math.max(1, Math.ceil(rounds.length/MAX_PER_CHUNK));
  const baseTake=Math.floor(rounds.length/numChunks);
  const extraTake=rounds.length%numChunks;
  const chunks=[];
  let _ci=0;
  for(let c=0;c<numChunks;c++){
    const take=baseTake+(c<extraTake?1:0);
    const slice=rounds.slice(_ci, _ci+take);
    _ci+=take;
    const roundsHtml=slice.map(r=>{
      const cards=byRound[r].map(m=>{
        const tc=m.type==='여복'?'type-w':m.type==='남복'?'type-m':m.type==='보정'?'type-a':'type-x';
        const ts=m.type+(m.isFiller?'(보완)':'');
        return `<div class="render-card ${tc}">
          <div class="render-card-top">
            <span class="rt-type">${ts}</span>
            <span class="rt-court">코트 ${m.court}</span>
          </div>
          <div class="render-card-body">
            <div class="render-side sb">
              <div class="render-name">${m.team1A.name}</div>
              <div class="render-name">${m.team1B.name}</div>
            </div>
            <div class="render-vs">VS</div>
            <div class="render-side sw">
              <div class="render-name">${m.team2C.name}</div>
              <div class="render-name">${m.team2D.name}</div>
            </div>
          </div>
        </div>`;
      }).join('');
      return `<div class="render-round"><div class="render-round-badge">ROUND ${r}</div><div class="render-match-grid">${cards}</div></div>`;
    }).join('');
    const totalChunks=numChunks;
    const chunkNum=c+1;
    const subtitle=totalChunks>1?` (${chunkNum}/${totalChunks})`:'' ;
    chunks.push(`<div class="render-wrap"><div class="render-title">🏸 배드민턴 대진표${isTeam?' — '+bn+' vs '+wn:''}${subtitle}</div>${roundsHtml}</div>`);
  }
  return chunks;
}

function closeImgPreview(){
  document.getElementById('imgPreviewOverlay').classList.add('hidden');
  _previewImgDataUrl='';
  _previewImgUrls=[];
  _previewCurrentPage=0;
}

function savePreviewImg(){
  if(!_previewImgDataUrl) return;
  const a=document.createElement('a');
  a.href=_previewImgDataUrl;
  const page=_previewImgUrls.length>1?`_${_previewCurrentPage+1}of${_previewImgUrls.length}`:'';
  a.download=`배드민턴_대진표${page}_${new Date().toLocaleDateString('ko-KR').replace(/\./g,'').replace(/ /g,'')}.jpg`;
  a.click();
}

// 모든 청크를 PDF 페이지로 저장 (길이 제한 없음)
async function saveAsPdf(){
  if(!_previewImgUrls.length) return;
  const btn=document.getElementById('imgBtnPdf');
  if(btn){btn.textContent='⏳ PDF 생성 중...';btn.disabled=true;}

  try{
    const {jsPDF}=window.jspdf;
    const pdfW=210; // A4 너비(mm) 기준

    // 모든 이미지 미리 로드
    const imgs=await Promise.all(_previewImgUrls.map(url=>loadImg(url)));

    // 첫 페이지: 첫 이미지 비율로 생성
    const firstH=Math.round(pdfW*imgs[0].naturalHeight/imgs[0].naturalWidth);
    const pdf=new jsPDF({
      orientation:firstH>pdfW?'p':'l',
      unit:'mm',
      format:[pdfW,firstH]
    });
    pdf.addImage(_previewImgUrls[0],'JPEG',0,0,pdfW,firstH,undefined,'FAST');

    // 나머지 페이지: 각자 이미지 비율로 페이지 크기 지정
    for(let i=1;i<imgs.length;i++){
      const pageH=Math.round(pdfW*imgs[i].naturalHeight/imgs[i].naturalWidth);
      pdf.addPage([pdfW,pageH], pageH>pdfW?'p':'l');
      pdf.addImage(_previewImgUrls[i],'JPEG',0,0,pdfW,pageH,undefined,'FAST');
      if(btn) btn.textContent=`⏳ ${i+1}/${imgs.length} 처리 중...`;
    }

    const fname=`배드민턴_대진표_${new Date().toLocaleDateString('ko-KR').replace(/\./g,'').replace(/ /g,'')}.pdf`;
    pdf.save(fname);
  }catch(e){
    alert('PDF 생성에 실패했습니다: '+e.message);
  }

  if(btn){btn.textContent='📄 PDF 저장';btn.disabled=false;}
}

function loadImg(src){
  return new Promise((res,rej)=>{
    const img=new Image();
    img.onload=()=>res(img);
    img.onerror=rej;
    img.src=src;
  });
}

async function sharePreviewImg(){
  if(!_previewImgUrls.length) return;
  try{
    // 모든 페이지(라운드 묶음)를 한 번에 공유 — 단톡방/밴드에서 여러 장이 바로 보임
    const files=[];
    for(let i=0;i<_previewImgUrls.length;i++){
      const res=await fetch(_previewImgUrls[i]);
      const blob=await res.blob();
      const name=_previewImgUrls.length>1
        ? `배드민턴_대진표_${i+1}.jpg`
        : `배드민턴_대진표.jpg`;
      files.push(new File([blob],name,{type:'image/jpeg'}));
    }
    // 여러 파일 공유 가능 여부 확인 후 분기
    if(navigator.canShare && navigator.canShare({files})){
      await navigator.share({files,title:'배드민턴 대진표'});
    } else if(files.length===1 && navigator.share){
      await navigator.share({files,title:'배드민턴 대진표'});
    } else {
      // 여러 장 공유 미지원 기기: 현재 보는 장만 공유 + 안내
      const cur=_previewCurrentPage||0;
      const res=await fetch(_previewImgUrls[cur]);
      const blob=await res.blob();
      const file=new File([blob],`배드민턴_대진표_${cur+1}.jpg`,{type:'image/jpeg'});
      await navigator.share({files:[file],title:'배드민턴 대진표'});
      alert(`이 기기는 한 번에 한 장만 공유돼요.\n총 ${_previewImgUrls.length}장이니, 각 장을 넘기며 공유하거나 "저장" 후 함께 올려주세요.`);
    }
  }catch(e){
    if(e.name!=='AbortError') alert('공유에 실패했습니다.');
  }
}

/* ═══ LOCAL STORAGE ═══ */
const LEGACY_SHARED_SAVE_KEY='badminton_bracket_v7';
const SAVE_KEY='badminton_team_bracket_v7';
const LV_VERSION=2; // 레벨 체계 버전: 1=구버전(E여자=0), 2=신버전(E여자=1)

// 선수 객체 레벨 +1 (이름+레벨 구조일 때만)
function migratePlayerLevel(p){
  if(!p||typeof p.level!=='number') return p;
  return {...p, ...(Number.isFinite(p.skillRating)?{skillRating:p.skillRating}:{}), level: p.level+1};
}

// 저장 state 전체를 구버전→신버전으로 마이그레이션
function _migrateTeamLabel(state){
  // '백팀'/'백 팀' 식별자·이름을 '홍팀'/'홍 팀'으로 변환 (구버전 데이터 호환)
  if(!state) return state;
  function fixTeam(v){ return v==='백팀'?'홍팀':v; }
  function fixArr(a){ if(Array.isArray(a)) a.forEach(p=>{ if(p&&p.team) p.team=fixTeam(p.team); }); }
  if(state.directPlayers) fixArr(state.directPlayers);
  if(state.participants) fixArr(state.participants);
  if(state.teamAssignment){ fixArr(state.teamAssignment.blue); fixArr(state.teamAssignment.white); }
  if(Array.isArray(state.matches)) state.matches.forEach(m=>{
    ['team1A','team1B','team2C','team2D'].forEach(k=>{ if(m[k]&&m[k].team) m[k].team=fixTeam(m[k].team); });
  });
  if(state.teamNames){ if(state.teamNames.white==='백 팀'||state.teamNames.white==='백팀') state.teamNames.white='홍 팀'; }
  return state;
}
function migrateStateIfNeeded(state){
  if(!state) return state;
  state=_migrateTeamLabel(state);
  if((state._lvVersion||1)>=LV_VERSION) return state; // 이미 마이그레이션됨
  const s={...state, _lvVersion:LV_VERSION};

  // directPlayers
  if(Array.isArray(s.directPlayers)){
    s.directPlayers=s.directPlayers.map(migratePlayerLevel);
  }
  // participants
  if(Array.isArray(s.participants)){
    s.participants=s.participants.map(migratePlayerLevel);
  }
  // teamAssignment
  if(s.teamAssignment){
    if(Array.isArray(s.teamAssignment.blue))
      s.teamAssignment={...s.teamAssignment, blue:s.teamAssignment.blue.map(migratePlayerLevel)};
    if(Array.isArray(s.teamAssignment.white))
      s.teamAssignment={...s.teamAssignment, white:s.teamAssignment.white.map(migratePlayerLevel)};
  }
  // matches — 각 경기의 4명 선수 레벨
  if(Array.isArray(s.matches)){
    s.matches=s.matches.map(m=>{
      const nm={...m};
      ['team1A','team1B','team2C','team2D'].forEach(k=>{
        if(nm[k]) nm[k]=migratePlayerLevel(nm[k]);
      });
      // team1Level, team2Level 재계산 (실효 레벨 기준)
      if(nm.team1A&&nm.team1B) nm.team1Level=effLevel(nm.team1A)+effLevel(nm.team1B);
      if(nm.team2C&&nm.team2D) nm.team2Level=effLevel(nm.team2C)+effLevel(nm.team2D);
      if(nm.team1Level!==undefined&&nm.team2Level!==undefined)
        nm.levelDiff=Math.round(Math.abs(nm.team1Level-nm.team2Level)*10)/10;
      return nm;
    });
  }
  return s;
}
let saveTimer=null;

function scheduleSave(){
  if(isTeamSampleMode()){
    setSaveStatus('','샘플 모드 · 저장 안 함');
    return;
  }
  clearTimeout(saveTimer);
  saveTimer=setTimeout(saveState,800);
  setSaveStatus('saving');
}

function setSaveStatus(type,msg){
  // 데스크탑 (nav-bar)
  const el=document.getElementById('saveStatus');
  el.className='save-status '+(type||'');
  if(type==='saved') el.textContent='✓ 자동저장 '+new Date().toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit'});
  else if(type==='saving') el.textContent='저장 중...';
  else el.textContent=msg||'';

  // 모바일 바 동기화
  const mel=document.getElementById('mobSaveStatus');
  if(mel){
    mel.className='mob-save-status '+(type||'');
    if(type==='saved') mel.textContent='✓ 자동저장됨';
    else if(type==='saving') mel.textContent='저장 중...';
    else mel.textContent=msg||'대진표 저장 안 됨';
  }
  if(typeof renderBracketSaveQuick==='function')renderBracketSaveQuick();
}

function _teamGenderCode(g){
  return g==='F'||g==='여'?'F':'M';
}
function _teamProfileMap(...lists){
  const map=new Map();
  lists.flat().forEach(p=>{
    if(!p||!p.name)return;
    const prev=map.get(p.name)||{};
    map.set(p.name,{...prev,...p});
  });
  return map;
}
function _teamEnrichAssignmentProfiles(assignment,...sources){
  if(!assignment)return assignment;
  const byName=_teamProfileMap(...sources);
  const fill=p=>{
    if(!p||!p.name)return p;
    const src=byName.get(p.name)||{};
    const gender=p.gender||src.gender||'M';
    const level=Number.isFinite(+p.level)?+p.level:(Number.isFinite(+src.level)?+src.level:4);
    return {
      ...p,
      ...(Number.isFinite(src.skillRating)?{skillRating:src.skillRating}:{}),
      memberId:p.memberId||src.memberId||'',
      name:p.name,
      level,
      grade:p.grade||src.grade||src._grade||levelToGrade(level,gender)||'C',
      gender:_teamGenderCode(gender),
      team:p.team||src.team||'',
      club:p.club||src.club||'',
      isGuest:!!(p.isGuest||src.isGuest),
      isClubOfficial:Object.prototype.hasOwnProperty.call(src,'isClubOfficial')?!!src.isClubOfficial:!!p.isClubOfficial,
      ageGroup:p.ageGroup||src.ageGroup||(p.addedByOfficial?'':'40대'),
      partnerName:p.partnerName||src.partnerName||null
    };
  };
  return {
    ...assignment,
    blue:Array.isArray(assignment.blue)?assignment.blue.map(fill):[],
    white:Array.isArray(assignment.white)?assignment.white.map(fill):[]
  };
}
function _teamApplyDirectProfileToPlayer(p,byName){
  if(!p||!p.name)return false;
  const src=byName.get(p.name);
  if(!src)return false;
  if(p.clubId&&src.clubId?p.clubId!==src.clubId:!!(p.club&&src.club&&p.club!==src.club))return false;
  const gender=_teamGenderCode(src.gender||p.gender);
  const grade=src.grade||p.grade||levelToGrade(p.level||src.level||4,gender)||'C';
  const level=src.level||gradeToLevel(grade,gender)||p.level||4;
  const next={
    skillRating:Number.isFinite(src.skillRating)?src.skillRating:null,
    memberId:src.memberId||p.memberId||'',
    grade,
    gender,
    level,
    ageGroup:src.ageGroup||p.ageGroup||'40대',
    ...(src.clubId?{clubId:src.clubId}:{}),club:src.club||p.club||'',
    isGuest:!!(p.isGuest||src.isGuest),
    isClubOfficial:Object.prototype.hasOwnProperty.call(src,'isClubOfficial')?!!src.isClubOfficial:!!p.isClubOfficial
  };
  let changed=false;
  Object.keys(next).forEach(key=>{
    if(String(p[key]||'')!==String(next[key]||'')){
      p[key]=next[key];
      changed=true;
    }
  });
  return changed;
}
function _teamRecalcMatchLevels(m){
  if(!m||!m.team1A||!m.team1B||!m.team2C||!m.team2D)return;
  m.team1Level=effLevel(m.team1A)+effLevel(m.team1B);
  m.team2Level=effLevel(m.team2C)+effLevel(m.team2D);
  m.levelDiff=Math.round(Math.abs(m.team1Level-m.team2Level)*10)/10;
}
function _teamSyncGeneratedProfilesFromDirectPlayers(){
  if(!_directPlayers.length)return false;
  // New brackets own a rating snapshot. Later assessments update the roster and
  // the next generation, never the skill values of already generated games.
  if(typeof currentSettings!=='undefined'&&currentSettings?.skillScoresFrozen&&currentMatches.length)return false;
  if(currentMatches.length&&typeof window!=='undefined'&&window.teamEventProtectsBracket?.())return false;
  const byName=new Map(_directPlayers.filter(p=>p&&p.name).map(p=>[p.name,p]));
  let changed=false;
  if(teamAssignment){
    (teamAssignment.blue||[]).forEach(p=>{if(_teamApplyDirectProfileToPlayer(p,byName))changed=true;});
    (teamAssignment.white||[]).forEach(p=>{if(_teamApplyDirectProfileToPlayer(p,byName))changed=true;});
  }
  (currentParticipants||[]).forEach(p=>{if(_teamApplyDirectProfileToPlayer(p,byName))changed=true;});
  (currentMatches||[]).forEach(m=>{
    ['team1A','team1B','team2C','team2D'].forEach(k=>{
      if(_teamApplyDirectProfileToPlayer(m[k],byName))changed=true;
    });
    _teamRecalcMatchLevels(m);
  });
  return changed;
}

function saveState(){
  // A cooperative reassignment may yield between a new team split and its new
  // bracket. Persist only the completed pair, never this intermediate state.
  if(_teamAssignmentBusy)return;
  _teamSaveRosterBridge();
  if(!currentMatches.length)return;
  const scores=currentMatches.map((m,i)=>{
    const s1=document.getElementById('s1_'+i);
    const s2=document.getElementById('s2_'+i);
    return{s1:s1?parseInt(s1.value)||0:0,s2:s2?parseInt(s2.value)||0:0};
  });
  const state={
    mode:'team',
    appMode:'teamLive',
    savedAt:Date.now(),
    directPlayers:_directPlayers.slice(),
    courts:document.getElementById('courts').value,
    gamesPerPlayer:document.getElementById('gamesPerPlayer').value,
    teamNames:{...teamNames},
    matchMode:_teamUsesFixedTeams()?'team':'free',
    teamModeOverride: _teamModeOverride,
    captains: JSON.parse(JSON.stringify(captains)),
    partners: JSON.parse(JSON.stringify(_partners)),
    _lvVersion: LV_VERSION,
    teamAssignment:teamAssignment?{
      blue:teamAssignment.blue.map(p=>({memberId:p.memberId||'',name:p.name,...(Number.isFinite(p.skillRating)?{skillRating:p.skillRating}:{}), level:p.level,grade:p.grade||'',gender:p.gender,team:p.team,...(p.clubId?{clubId:p.clubId}:{}),club:p.club||'',isGuest:!!p.isGuest,isClubOfficial:!!p.isClubOfficial,ageGroup:p.ageGroup||'40대',partnerName:p.partnerName||null})),
      white:teamAssignment.white.map(p=>({memberId:p.memberId||'',name:p.name,...(Number.isFinite(p.skillRating)?{skillRating:p.skillRating}:{}), level:p.level,grade:p.grade||'',gender:p.gender,team:p.team,...(p.clubId?{clubId:p.clubId}:{}),club:p.club||'',isGuest:!!p.isGuest,isClubOfficial:!!p.isClubOfficial,ageGroup:p.ageGroup||'40대',partnerName:p.partnerName||null}))
    }:null,
    matches:currentMatches.map(m=>({
      matchNumber:m.matchNumber,round:m.round,court:m.court,
        ...(typeof m.locked==='boolean'?{locked:m.locked}:globalThis.TeamConstraints?.fixed(m)?{locked:true}:{}),
      type:m.type,isFiller:m.isFiller||false,levelDiff:m.levelDiff,
      team1Level:m.team1Level,team2Level:m.team2Level,
      team1Side:m.team1Side||'',   // 임원이 상대 팀 선수를 넣어도 청/홍이 뒤집히지 않게
      voided:m.voided===true,
      team1A:slim(m.team1A),team1B:slim(m.team1B),
      team2C:slim(m.team2C),team2D:slim(m.team2D)
    })),
    participants:currentParticipants.map(p=>({
      memberId:p.memberId||'',name:p.name,...(Number.isFinite(p.skillRating)?{skillRating:p.skillRating}:{}), level:p.level,grade:p.grade||'',gender:p.gender,team:p.team,...(p.clubId?{clubId:p.clubId}:{}),club:p.club||'',
      partnerName:p.partnerName||getPartnerOf(p.name)||null,
      partnerId:p.partnerId||(getPartnerInfo(p.name)||{}).id||null,
      isGuest:!!p.isGuest,isClubOfficial:!!p.isClubOfficial,ageGroup:p.ageGroup||(p.addedByOfficial?'':'40대'),
      ...(p.addedByOfficial?{addedByOfficial:true}:{}),
      gamesPlayed:p.gamesPlayed,
      womenDoublesPlayed:p.womenDoublesPlayed,
      menDoublesPlayed:p.menDoublesPlayed,
      mixedDoublesPlayed:p.mixedDoublesPlayed,
      adjustmentPlayed:p.adjustmentPlayed||0,
      isNewJoiner:!!p.isNewJoiner,
      _njGames:p._njGames!=null?p._njGames:null
    })),
    settings:_teamAutoFormatSettings(currentSettings,currentParticipants),scores,
    winOverride:JSON.parse(JSON.stringify(winOverride)),
    liveWinAt:JSON.parse(JSON.stringify(liveWinAt)),
    liveId:_liveOn?(_liveId||_teamStoredLiveId()||null):_teamExpansionAnchor?.liveId||null,
    liveOn:!!(_liveOn||_teamExpansionAnchor?.liveId),
    predictionBaseline:globalThis.KokTeamPredictionRecap?.snapshot(),
    predictionOfficialFinish:globalThis.KokTeamPredictionRecap?.officialFinish(),
    finishedAt:_teamFinishedAt,
    plannedOperators:!_liveOn?_teamNormalizeTemporaryOperators(temporaryOperators):[],
    liveMatchStartedAt:_liveMatchStartedAt||_teamExpansionAnchor?.matchStartedAt||null,
    liveExpansion:_teamExpansionAnchor?.revision?_teamExpansionAnchor:null,
    lockedBeforeRound:_lockedBeforeRound,
    pointSystem:_pointSystem
  };
  // 실시간 중계 ID 저장 (앱 종료 후 재시작 시 자동 재연결용)
  if(_liveId) {
    _teamSaveLiveId(_liveId);
  }
  try{localStorage.setItem(SAVE_KEY,JSON.stringify(state));setSaveStatus('saved');}
  catch(e){setSaveStatus('','⚠ 저장 실패');}
}

function slim(p){return{memberId:p.memberId||'',name:p.name,...(Number.isFinite(p.skillRating)?{skillRating:p.skillRating}:{}), level:p.level,grade:p.grade||'',gender:p.gender,team:p.team||'',...(p.clubId?{clubId:p.clubId}:{}),club:p.club||'',isGuest:!!p.isGuest,isClubOfficial:!!p.isClubOfficial,ageGroup:p.ageGroup||'40대'};}

function _teamIsDailyBracketState(state){
  if(!state)return false;
  if(state.mode==='daily'||state.appMode==='dailyLive')return true;
  if(state.mode==='team'||state.appMode==='teamLive')return false;
  if(state.teamAssignment&&((state.teamAssignment.blue||[]).length||(state.teamAssignment.white||[]).length))return false;
  if(state.teamModeOverride===true||(state.settings&&state.settings.teamMode===true))return false;
  return !!(state.settings&&state.settings.operationPreset==='daily');
}

function _teamMigrateLegacySaveKey(){
  try{
    if(localStorage.getItem(SAVE_KEY))return false;
    const raw=localStorage.getItem(LEGACY_SHARED_SAVE_KEY);
    if(!raw)return false;
    const state=migrateStateIfNeeded(JSON.parse(raw));
    if(_teamIsDailyBracketState(state))return false;
    if(!state.matches||!state.matches.length)return false;
    localStorage.setItem(SAVE_KEY,JSON.stringify(state));
    return true;
  }catch(e){return false;}
}

function _restoreJoinerGoals(participants,settings){
  const defaultGoal=(settings&&settings.gamesPerPlayer)||4;
  participants.forEach(p=>{
    if(!p.isNewJoiner)return;
    // 구버전 저장본에서 중간 투입 목표가 누락됐으면 실제 배정 경기 수로 복원한다.
    const goal=p._njGames!=null?p._njGames
      :(p._goal!=null?p._goal:(p.gamesPlayed!=null?p.gamesPlayed:defaultGoal));
    p._njGames=goal;
    p._goal=goal;
  });
  return participants;
}

function _teamSavedBracketRestoreInfo(){
  if(isTeamSampleMode())return null;
  try{
    _teamMigrateLegacySaveKey();
    const raw=localStorage.getItem(SAVE_KEY);
    if(!raw)return null;
    const state=migrateStateIfNeeded(JSON.parse(raw));
    if(_teamIsDailyBracketState(state))return null;
    if(!state.matches||!state.matches.length)return null;
    const liveId=_teamStoredLiveId()||(state.liveOn&&state.liveId?state.liveId:'');
    const age=Date.now()-(state.savedAt||Date.now());
    const h=Math.floor(age/3600000),m=Math.floor((age%3600000)/60000);
    const ageStr=h>0?`${h}시간 ${m}분 전`:`${m}분 전`;
    const pCount=state.participants?state.participants.length:'?';
    return {liveId,state,ageStr,pCount,hasLive:!!liveId};
  }catch(e){return null;}
}
function _teamSavedLiveRestoreInfo(){
  const info=_teamSavedBracketRestoreInfo();
  return info&&info.liveId?info:null;
}
function _teamNeedsSavedLiveRestore(){
  return !_liveOn && !currentMatches.length && !!_teamSavedLiveRestoreInfo();
}
function restoreTeamLiveAndResume(){
  restoreState({resumeLive:true});
}
function restoreSavedBracketAction(){
  const info=_teamSavedBracketRestoreInfo();
  if(info&&info.liveId)return restoreTeamLiveAndResume();
  return restoreState();
}

function checkSavedState(){
  if(isTeamSampleMode())return;
  try{
    _teamMigrateLegacySaveKey();
    const raw=localStorage.getItem(SAVE_KEY);
    if(!raw)return;
    const state=migrateStateIfNeeded(JSON.parse(raw));
    if(_teamIsDailyBracketState(state))return;
    if(!state.matches||!state.matches.length)return;
    const age=Date.now()-state.savedAt;
    const h=Math.floor(age/3600000),m=Math.floor((age%3600000)/60000);
    const ageStr=h>0?`${h}시간 ${m}분 전`:`${m}분 전`;
    const pCount=state.participants?state.participants.length:'?';
    const restoreInfo=_teamSavedBracketRestoreInfo();
    const hasLive=!!(restoreInfo&&restoreInfo.liveId);
    const restoreBtn=document.getElementById('restoreBtn');
    restoreBtn.textContent=hasLive
      ? `🔴 팀전 이어가기 (${pCount}명 · ${ageStr})`
      : `📂 이전 대진표 불러오기 (${pCount}명 · ${ageStr} 저장)`;
    restoreBtn.onclick=restoreSavedBracketAction;
    restoreBtn.classList.toggle('live-restore',hasLive);
    restoreBtn.classList.remove('hidden');
    // 모바일 버튼도 표시
    const mb=document.getElementById('mobRestoreBtn');
    if(mb){
      mb.textContent=hasLive?`🔴 LIVE 이어가기 (${pCount}명)`:`📂 불러오기 (${pCount}명 · ${ageStr})`;
      mb.onclick=restoreSavedBracketAction;
      mb.classList.toggle('live-restore',hasLive);
      mb.classList.remove('hidden');
    }
    const ms=document.getElementById('mobSaveStatus');
    if(ms){ms.textContent=`마지막 저장: ${new Date(state.savedAt).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}`;}
    setSaveStatus('',`마지막 저장: ${new Date(state.savedAt).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}`);
    if(typeof renderAutoFlowDashboard==='function')renderAutoFlowDashboard();
  }catch(e){}
}

function restoreState(opts={}){
  try{
    _teamMigrateLegacySaveKey();
    const raw=localStorage.getItem(SAVE_KEY);
    if(!raw){alert('저장된 데이터가 없습니다.');return;}
    const state=migrateStateIfNeeded(JSON.parse(raw));
    if(_teamIsDailyBracketState(state)){
      alert('민턴LIVE 저장본입니다. 민턴LIVE에서 복구하세요.');
      return;
    }
    // 마이그레이션 결과를 즉시 다시 저장 (다음 실행 시 중복 적용 방지)
    try{localStorage.setItem(SAVE_KEY,JSON.stringify(state));}catch(e){}

    document.getElementById('courts').value=state.courts||4;
    document.getElementById('gamesPerPlayer').value=state.gamesPerPlayer||4;
    // 직접입력 목록 복원 (구버전 pasteText 호환 포함)
    if(state.directPlayers&&state.directPlayers.length){
      _directPlayers=state.directPlayers.slice();
    } else if(state.pasteText){
      // 구버전 호환: pasteText 파싱 후 directPlayers로 변환
      const parsed=parseParticipants(state.pasteText).filter(p=>p._valid);
      _directPlayers=parsed.map(p=>({
        name:p.name,...(Number.isFinite(p.skillRating)?{skillRating:p.skillRating}:{}), level:p.level,
        grade:p._grade||levelToGrade(p.level,p.gender),
        gender:p.gender==='M'?'남':'여',team:p.team||''
      }));
    }
    globalThis.KokTeamPredictionRecap?.restore(state.predictionBaseline,
      !!(state.liveOn||state.liveMatchStartedAt||state.finishedAt)||Object.values(state.winOverride||{}).some(Boolean),state.predictionOfficialFinish);
    _teamFinishedAt=state.finishedAt||null;
    temporaryOperators=_teamNormalizeTemporaryOperators(state.plannedOperators);
    renderDirectPlayerList();
    const parseStatus=document.getElementById('parseStatus');
    if(_directPlayers.length&&parseStatus){
      parseStatus.style.color='var(--green)';
      parseStatus.textContent='✓ 저장된 참가자 '+_directPlayers.length+'명 복원됨';
    }

    // Restore team names
    if(state.teamNames){
      teamNames={...state.teamNames};
      if(teamNames.white==='백 팀'||teamNames.white==='백팀') teamNames.white='홍 팀';
    }
    syncFixedTeamNames();
    const restoredFree=state.matchMode==='free'||state.teamModeOverride===false||(!state.teamAssignment&&state.settings?.teamMode===false);
    _teamModeOverride=restoredFree?false:null;
    _teamWanted=!restoredFree;
    if(state.captains) captains=state.captains;
    else captains={blue:{leader:'',sub:''},white:{leader:'',sub:''}};

    // 파트너 복원
    if(state.partners) _partners=state.partners;
    else _partners=[];
    // 파트너 배지 반영해서 선수 목록 재렌더링
    renderDirectPlayerList();

    if(state.teamAssignment){
      teamAssignment=state.settings?.skillScoresFrozen||(typeof window!=='undefined'&&window.teamEventProtectsBracket?.())?JSON.parse(JSON.stringify(state.teamAssignment)):_teamEnrichAssignmentProfiles(state.teamAssignment,state.participants||[],state.directPlayers||[],_directPlayers||[]);
      _attachPartnerNames(teamAssignment.blue||[]);
      _attachPartnerNames(teamAssignment.white||[]);
      const btn=document.getElementById('teamAssignBtn');
      btn.classList.add('done','hidden');
      btn.innerHTML='🔀 청/홍팀 재배정 (클릭 시 새로 배정)';
      const rbtn=document.getElementById('teamReassignBtn');
      if(rbtn) rbtn.classList.remove('hidden');
      updateTeamModeBadge();
      renderTeamList();
    } else {teamAssignment=null;updateTeamModeBadge();}

    currentParticipants=state.participants.map(p=>Object.assign({
      _valid:true,partnerCount:{},opponentCount:{},lastRoundPlayed:0,_levelRaw:'',_genderRaw:'',isGuest:!!p.isGuest,isClubOfficial:!!p.isClubOfficial,
      adjustmentPlayed:0,
      memberId:'',club:'',
      ageGroup:'40대' // 구버전 저장 데이터 호환: ageGroup 없으면 40대 기본값
    },p));
    _attachPartnerNames(currentParticipants);
    _restoreJoinerGoals(currentParticipants,state.settings);
    // 예전 저장 형식은 소속 팀과 참가자에 각각 회원 정보를 담는다.
    // 현장에서 입력한 연령이 없을 때도 복원하면서 임의 보정하지 않는다.
    if(teamAssignment){
      for(const p of currentParticipants.filter(p=>p.addedByOfficial)){
        const bucket=p.team==='홍팀'?'white':'blue';
        const i=teamAssignment[bucket].findIndex(x=>x.memberId===p.memberId);
        if(i>=0)teamAssignment[bucket][i]=p;
      }
    }
    currentMatches=state.matches.map(m=>{
      const findP=name=>currentParticipants.find(p=>p.name===name)||{name,level:3,gender:'M',team:'',ageGroup:'40대',grade:'',memberId:'',club:''};
      return{
        matchNumber:m.matchNumber,round:m.round,court:m.court,
        ...(typeof m.locked==='boolean'?{locked:m.locked}:globalThis.TeamConstraints?.fixed(m)?{locked:true}:{}),
        type:m.type,isFiller:m.isFiller||false,levelDiff:m.levelDiff,
        team1Level:m.team1Level,team2Level:m.team2Level,
        team1Side:m.team1Side||'',
        ...(m.voided?{voided:true}:{}),
        team1A:findP(m.team1A.name),team1B:findP(m.team1B.name),
        team2C:findP(m.team2C.name),team2D:findP(m.team2D.name)
      };
    });
    currentSettings=_teamAutoFormatSettings(state.settings,currentParticipants);
    const profileChanged=_teamSyncGeneratedProfilesFromDirectPlayers();
    if(!state.settings?.pinVersion&&globalThis.TeamConstraints?.migrate(currentMatches,currentSettings))delete currentSettings.conditionalReview;
    _teamParticipantSourceRsvpId=currentSettings?.rsvpId||null;
    if(_teamParticipantSourceRsvpId)_rsvpEnsureCurrentEventLink({silent:true});
    _lockedBeforeRound = state.lockedBeforeRound ?? null;
    Object.keys(winOverride).forEach(k=>delete winOverride[k]);
    Object.assign(winOverride,state.winOverride||{});
    Object.keys(liveWinAt).forEach(k=>delete liveWinAt[k]);
    Object.assign(liveWinAt,state.liveWinAt||{});
    _teamExpansionAnchor=state.liveOn&&state.liveId&&state.liveMatchStartedAt
      ?{liveId:state.liveId,matchStartedAt:state.liveMatchStartedAt,revision:state.liveExpansion?.revision||0,baseCount:state.liveExpansion?.baseCount||0}:null;
    if(state.liveOn&&state.liveId)_teamSaveLiveId(state.liveId);
    if(state.pointSystem){ _pointSystem=state.pointSystem; document.querySelectorAll('.pseg-btn').forEach(b=>b.classList.toggle('active',+b.dataset.pt===_pointSystem)); }

    if(profileChanged&&teamAssignment)renderTeamList();
    renderResults(currentMatches,currentParticipants,currentSettings);
    _teamSaveRosterBridge();
    if(profileChanged)showWarn(currentSettings?.teamMode
      ?'명부의 급수 수정이 현재 팀 목록과 대진표에 반영됐습니다. 단, 청/홍팀 구성은 기존 그대로입니다. 팀 밸런스까지 다시 맞추려면 운영 전 "다시 배정하기"를 눌러 새 팀과 대진표를 다시 만들어 주세요.'
      :'명부의 급수 수정이 현재 자유 대진표에 반영됐습니다. 기존 조합은 이전 실력값으로 만든 것이므로, 운영 전이면 "대진표 생성"을 눌러 새 균형으로 다시 만들어 주세요.');
    show('resultArea');

    setTimeout(()=>{
      if(state.scores){
        state.scores.forEach((sc,i)=>{
          const s1=document.getElementById('s1_'+i);
          const s2=document.getElementById('s2_'+i);
          if(s1&&sc.s1)s1.value=sc.s1;
          if(s2&&sc.s2)s2.value=sc.s2;
        });
        updateScores();
      }
      document.getElementById('restoreBtn').classList.add('hidden');
      const mb=document.getElementById('mobRestoreBtn');
      if(mb) mb.classList.add('hidden');
      setSaveStatus('saved');
      (document.getElementById('qualDash')||document.getElementById('resultArea')).scrollIntoView({behavior:'smooth',block:'start'});
      // 중계 자동 재연결: 저장된 liveId가 있으면 Firebase 확인 후 재개
      _tryResumeLive(opts.resumeLive?{manual:true}:{});
    },100);
  }catch(e){alert('복원 중 오류: '+e.message);console.error(e);}
}

/* ════════════════════════════════
   이름 붙여 저장 (슬롯 시스템)
════════════════════════════════ */
const SLOTS_KEY='badminton_slots_v1';
const MAX_SLOTS=10;

function getSlots(){
  try{return JSON.parse(localStorage.getItem(SLOTS_KEY))||[];}
  catch{return [];}
}
function saveSlots(slots){
  localStorage.setItem(SLOTS_KEY,JSON.stringify(slots));
  renderBracketSaveQuick();
}

function _defaultBracketSlotName(){
  const now=new Date();
  const pad=n=>String(n).padStart(2,'0');
  const stamp=`${now.getMonth()+1}/${now.getDate()} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const mode=currentSettings?.teamMode===false
    ?'자유대진'
    :`${String(teamNames.blue||'청').replace(/\s+/g,'')}-${String(teamNames.white||'홍').replace(/\s+/g,'')}`;
  return `${mode} ${stamp}`.slice(0,20);
}

function renderBracketSaveQuick(){
  const sample=isTeamSampleMode();
  const slots=sample?[]:getSlots();
  const count=slots.length;
  const hasBracket=!!currentMatches.length;
  const canSave=hasBracket&&!sample;
  const quick=document.getElementById('bracketSaveQuick');
  if(quick)quick.classList.toggle('hidden',sample||(!hasBracket&&!count));
  document.querySelectorAll('[data-bracket-save]').forEach(btn=>{
    btn.disabled=!canSave;
    btn.classList.toggle('hidden',!canSave);
    btn.title=canSave?'현재 대진안을 이름 붙여 저장':'대진표를 먼저 생성하세요';
  });
  document.querySelectorAll('[data-slot-count]').forEach(el=>{el.textContent=String(count);el.closest('button')?.classList.toggle('hidden',!count);});
  const latest=slots[0];
  const quickMeta=document.getElementById('bracketSaveQuickMeta');
  const primaryMeta=document.getElementById('bracketSavePrimaryMeta');
  const text=sample
    ?'샘플 모드에서는 저장하지 않습니다.'
    :hasBracket
      ?count?`자동저장 중 · 대진안 ${count}개 보관 · 최근 ${latest.name}`:'자동저장 중 · 필요할 때 이름 붙여 별도 보관하세요.'
      :count?`저장된 대진안 ${count}개 · 목록에서 골라 불러오세요.`:'대진 생성 후 이름 붙여 보관할 수 있습니다.';
  if(quickMeta)quickMeta.textContent=text;
  if(primaryMeta)primaryMeta.textContent=text;
  // 진행 설정 쪽 사본을 감출지는 teamApplyStageLayout 이 정한다(주인 한 곳)
}

function openSaveSlotModal(){
  if(!currentMatches.length){alert('대진표를 먼저 생성해주세요.');return;}
  const input=document.getElementById('slotNameInput');
  input.value=_defaultBracketSlotName();
  document.getElementById('slotSaveMsg').textContent='';
  document.getElementById('saveSlotModal').classList.remove('hidden');
  setTimeout(()=>{input.select();},100);
}
function closeSaveSlotModal(){
  document.getElementById('saveSlotModal').classList.add('hidden');
}

function confirmSaveSlot(){
  const name=document.getElementById('slotNameInput').value.trim();
  if(!name){document.getElementById('slotSaveMsg').textContent='⚠️ 이름을 입력해주세요.';return;}

  const slots=getSlots();
  // 같은 이름 있으면 덮어쓸지 확인
  const existing=slots.findIndex(s=>s.name===name);
  if(existing<0&&slots.length>=MAX_SLOTS){
    document.getElementById('slotSaveMsg').textContent=`⚠️ 최대 ${MAX_SLOTS}개까지 저장 가능합니다. 목록에서 삭제 후 시도해주세요.`;
    return;
  }
  if(existing>=0){
    if(!confirm(`'${name}' 이름의 저장이 이미 있습니다.\n덮어쓸까요?`)) return;
  }

  saveState();
  const raw=localStorage.getItem(SAVE_KEY);
  if(!raw){document.getElementById('slotSaveMsg').textContent='⚠️ 저장할 데이터가 없습니다.';return;}

  const slot={
    id: existing>=0 ? slots[existing].id : 'slot_'+Date.now(),
    name,
    savedAt: Date.now(),
    participants: currentParticipants.length,
    matches: currentMatches.length,
    state: JSON.parse(raw),
  };

  if(existing>=0)slots.splice(existing,1);
  slots.unshift(slot); // 최신 순

  saveSlots(slots);
  setSaveStatus('saved');
  document.getElementById('slotSaveMsg').textContent='✅ 저장됐습니다!';
  setTimeout(()=>closeSaveSlotModal(), 800);
}

function openLoadSlotModal(){
  renderSlotList();
  document.getElementById('loadSlotModal').classList.remove('hidden');
}
function closeLoadSlotModal(){
  document.getElementById('loadSlotModal').classList.add('hidden');
}

function renderSlotList(){
  const slots=getSlots();
  const el=document.getElementById('slotList');
  const countEl=document.getElementById('slotListCount');
  if(countEl)countEl.textContent=`${slots.length}/${MAX_SLOTS}`;
  renderBracketSaveQuick();
  if(!slots.length){
    el.innerHTML='<div class="dir-empty" style="padding:24px;">저장된 대진표가 없습니다.</div>';
    return;
  }
  el.innerHTML=slots.map(s=>{
    const date=new Date(s.savedAt).toLocaleDateString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
    return `<div class="slot-item">
      <div class="slot-info">
        <div class="slot-name">${esc(s.name)}</div>
        <div class="slot-meta">${date} · 선수 ${s.participants}명 · ${s.matches}게임</div>
      </div>
      <div class="slot-actions">
        <button class="slot-btn load" onclick="loadSlot('${s.id}')">불러오기</button>
        <button class="slot-btn del" onclick="deleteSlot('${s.id}')">삭제</button>
      </div>
    </div>`;
  }).join('');
}

function loadSlot(id){
  const slot=getSlots().find(s=>s.id===id);
  if(!slot){alert('저장 데이터를 찾을 수 없습니다.');return;}
  if(!_teamConfirmDetachLiveBeforeChange('저장 대진표 불러오기'))return;
  if(!confirm(`'${slot.name}' 을 불러올까요?\n현재 작업 내용은 자동저장으로 복원할 수 있습니다.`)) return;
  localStorage.setItem(SAVE_KEY,JSON.stringify(slot.state));
  restoreState();
  closeLoadSlotModal();
  renderBracketSaveQuick();
  alert(`✅ '${slot.name}' 을 불러왔습니다.`);
}

function deleteSlot(id){
  const slots=getSlots();
  const slot=slots.find(s=>s.id===id);
  if(!slot) return;
  if(!confirm(`'${slot.name}' 저장을 삭제할까요?`)) return;
  saveSlots(slots.filter(s=>s.id!==id));
  renderSlotList();
}

/* ════════════════════════════════
   JSON 내보내기 / 불러오기
════════════════════════════════ */

// 대진표 상태 JSON 내보내기
function exportBracketJson(){
  saveState();
  const raw=localStorage.getItem(SAVE_KEY);
  if(!raw){alert('저장된 대진표가 없습니다.\n대진표를 먼저 생성해주세요.');return;}
  const state=JSON.parse(raw);
  const blob=new Blob([JSON.stringify(state,null,2)],{type:'application/json'});
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');
  a.href=url;
  const date=new Date().toLocaleDateString('ko-KR').replace(/\./g,'').replace(/ /g,'');
  a.download=`배드민턴_대진표_${date}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

// 대진표 상태 JSON 불러오기
function importBracketJson(e){
  const file=e.target.files[0];
  if(!file) return;
  const reader=new FileReader();
  reader.onload=ev=>{
    try{
      const state=JSON.parse(ev.target.result);
      // 유효성 검사
      if(!state.matches||!state.participants){
        alert('올바른 대진표 파일이 아닙니다.');return;
      }
      if(!_teamConfirmDetachLiveBeforeChange('대진표 파일 불러오기')){e.target.value='';return;}
      if(!confirm(`저장된 대진표를 불러올까요?\n선수 ${state.participants?.length||0}명, 경기 ${state.matches?.length||0}게임\n현재 데이터는 덮어씌워집니다.`)){return;}
      // localStorage에 저장 후 복원
      localStorage.setItem(SAVE_KEY,JSON.stringify(state));
      restoreState();
      alert('✅ 대진표를 불러왔습니다.');
    }catch(err){
      alert('파일 읽기 오류: '+err.message);
    }
    e.target.value='';
  };
  reader.readAsText(file);
}

// 명부 JSON 내보내기 (기존 exportRosters 있으면 통합)
function exportBracketAll(){
  saveState();
  const bracketRaw=localStorage.getItem(SAVE_KEY);
  const rosterRaw=localStorage.getItem(ROSTER_KEY);
  const slotsRaw=localStorage.getItem(SLOTS_KEY);
  const slots=slotsRaw?JSON.parse(slotsRaw):[];
  const combined={
    exportedAt:new Date().toISOString(),
    version:'badminton-all-v2',
    bracket:bracketRaw?JSON.parse(bracketRaw):null,
    roster:rosterRaw?JSON.parse(rosterRaw):null,
    slots:slots.length>0?slots:null,
  };
  const blob=new Blob([JSON.stringify(combined,null,2)],{type:'application/json'});
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');
  a.href=url;
  const date=new Date().toLocaleDateString('ko-KR').replace(/\./g,'').replace(/ /g,'');
  const slotSuffix=slots.length>0?`_슬롯${slots.length}개`:'';
  a.download=`배드민턴_전체백업_${date}${slotSuffix}.json`;
  a.click();
  URL.revokeObjectURL(url);
  // 슬롯 포함 여부 알림
  if(slots.length>0){
    setSaveStatus('saved');
    // 잠깐 확인 메시지
    setTimeout(()=>setSaveStatus('',`✓ 저장 슬롯 ${slots.length}개 포함 내보냄`),100);
  }
}

function importBracketAll(e){
  const file=e.target.files[0];
  if(!file) return;
  const reader=new FileReader();
  reader.onload=ev=>{
    try{
      const combined=JSON.parse(ev.target.result);
      if(combined.version==='badminton-all-v1'||combined.version==='badminton-all-v2'){
        const bCount=combined.bracket?.participants?.length||0;
        const rCount=combined.roster?.clubs?.reduce((s,c)=>s+c.members.length,0)||0;
        const sCount=combined.slots?.length||0;
        if(!_teamConfirmDetachLiveBeforeChange('전체 백업 불러오기')){e.target.value='';return;}
        if(!confirm(
          `전체 백업 불러오기\n`+
          `• 대진표: 선수 ${bCount}명\n`+
          `• 명부: 회원 ${rCount}명\n`+
          (sCount?`• 저장 슬롯: ${sCount}개\n`:'')+
          `\n현재 데이터를 모두 덮어씌울까요?`
        )){e.target.value='';return;}

        if(combined.bracket){
          localStorage.setItem(SAVE_KEY,JSON.stringify(combined.bracket));
        }
        if(combined.roster){
          localStorage.setItem(ROSTER_KEY,JSON.stringify(combined.roster));
          loadRosters();renderClubList();
        }
        // 슬롯 복원 먼저 저장 (restoreState 이전에)
        if(combined.slots&&combined.slots.length){
          const existing=getSlots();
          const existingIds=new Set(existing.map(s=>s.id));
          const newSlots=combined.slots.filter(s=>!existingIds.has(s.id));
          const merged=[...newSlots,...existing].slice(0,MAX_SLOTS);
          saveSlots(merged);
        }
        // restoreState는 마지막에 (자동저장 트리거 방지를 위해 슬롯 저장 후)
        if(combined.bracket){
          restoreState();
        }
        const sMsg=sCount?` + 슬롯 ${sCount}개`:'';
        alert(`✅ 전체 백업을 불러왔습니다.${sMsg}`);
      } else {
        importBracketJson(e);
        return;
      }
    }catch(err){alert('파일 읽기 오류: '+err.message);}
    e.target.value='';
  };
  reader.readAsText(file);
}

function clearSaved(){
  if(!confirm('저장된 대진표를 삭제하시겠습니까?'))return;
  localStorage.removeItem(SAVE_KEY);
  document.getElementById('restoreBtn').classList.add('hidden');
  setSaveStatus('','저장 데이터 삭제됨');
  setTimeout(()=>setSaveStatus(''),3000);
}

/* ═══ 선수 변동 재배정 ═══ */
let _cpExcluded=new Set();
let _cpNewPlayers=[];
let _cpFromRound=null; // 선택한 라운드 (이 라운드부터 재생성). null이면 기존 방식(완료 게임 기준)
let _lockedBeforeRound=null; // 이 라운드 미만은 대진 잠금 (중간 투입 시 설정)

function _isMatchDone(idx){
  // 임원이 「미실시」로 표시한 경기는 치르지 않으므로 끝난 것으로 셉니다.
  if(currentMatches[idx]&&currentMatches[idx].voided)return true;
  const s1=parseInt(document.getElementById('s1_'+idx)?.value)||0;
  const s2=parseInt(document.getElementById('s2_'+idx)?.value)||0;
  const wo=winOverride[idx];
  return(wo==='t1'||wo==='t2')||(s1>0||s2>0);
}
function _readCompletedScoreState(idx){
  const s1=document.getElementById('s1_'+idx);
  const s2=document.getElementById('s2_'+idx);
  return{
    wo:winOverride[idx]||null,
    s1:s1?parseInt(s1.value)||0:0,
    s2:s2?parseInt(s2.value)||0:0
  };
}
function _restoreCompletedScoreState(sc,idx){
  if(!sc)return;
  if(sc.wo)winOverride[idx]=sc.wo;
  const s1=document.getElementById('s1_'+idx);
  const s2=document.getElementById('s2_'+idx);
  if(s1&&sc.s1)s1.value=sc.s1;
  if(s2&&sc.s2)s2.value=sc.s2;
}

/* 라운드 단위 선수 변경: 선택 라운드부터 이후 전부 재생성 */
/* 잠긴 라운드 클릭 시 안내 */
function alertRoundLocked(r){
  alert(`ROUND ${r}은(는) 중간 선수 투입 이후 확정되어 대진을 변경할 수 없습니다.\n\n승/패 입력은 그대로 가능합니다.\n(변경하려면 ROUND ${_lockedBeforeRound} 이상에서 선수 변경을 하세요.)`);
}

function _syncChangeModalTeamPolicy(){
  const isTeam=!!currentSettings?.teamMode;
  const title=document.getElementById('cpNewTitle');
  const addRow=document.getElementById('cpAddRow');
  const notice=document.getElementById('cpTeamJoinNotice');
  const teamSel=document.getElementById('cpNewTeam');
  if(teamSel)teamSel.style.display=isTeam?'':'none';
  if(title)title.style.display=isTeam?'none':'';
  if(addRow)addRow.style.display=isTeam?'none':'flex';
  if(notice)notice.classList.toggle('hidden',!isTeam);
  if(isTeam){
    _cpNewPlayers=[];
    const nameEl=document.getElementById('cpNewName');
    if(nameEl)nameEl.value='';
  }
}

function openRoundChange(r){
  if(globalThis.MintonVault?.operate?.())return;
  if(!currentMatches.length){alert('먼저 대진표를 생성해주세요.');return;}
  // 잠긴 라운드는 변경 불가
  if(_lockedBeforeRound!=null && r<_lockedBeforeRound){
    alertRoundLocked(r);return;
  }
  _cpFromRound=r;
  _cpExcluded=new Set();
  _cpNewPlayers=[];
  _syncChangeModalTeamPolicy();
  // r 이전 라운드는 유지, r 이후(r 포함) 재생성
  const keepCount=currentMatches.filter(m=>m.round<r).length;
  const regenCount=currentMatches.filter(m=>m.round>=r).length;
  document.getElementById('cpInfoBox').innerHTML=
    `<b>ROUND ${r}부터</b> 선수 변경 후 재배정합니다.<br>`+
    `유지: <b>ROUND ${r} 이전 ${keepCount}게임</b> · 재생성: <b>ROUND ${r}~ ${regenCount}게임</b>`;
  _cpRenderPlayerList();
  _cpRenderNewList();
  _cpUpdateSummary();
  document.getElementById('changeModal').classList.remove('hidden');
}

function openChangeModal(){
  if(globalThis.MintonVault?.operate?.())return;
  if(!currentMatches.length){alert('먼저 대진표를 생성해주세요.');return;}
  _cpFromRound=null;
  _cpExcluded=new Set();
  _cpNewPlayers=[];
  _syncChangeModalTeamPolicy();
  const doneCount=currentMatches.filter((_,i)=>_isMatchDone(i)).length;
  const pendCount=currentMatches.length-doneCount;
  document.getElementById('cpInfoBox').innerHTML=
    `완료된 게임: <b>${doneCount}게임</b> — 이 게임은 유지됩니다<br>`+
    `재배정 대상: <b>${pendCount}게임</b> (미완료 게임 이후 재생성)`;
  _cpRenderPlayerList();
  _cpRenderNewList();
  _cpUpdateSummary();
  document.getElementById('changeModal').classList.remove('hidden');
}

function closeChangeModal(){document.getElementById('changeModal').classList.add('hidden');}

let _cpSortByName=false; // false: 입력순, true: 가나다순

function cpToggleSort(){
  _cpSortByName=!_cpSortByName;
  const btn=document.getElementById('cpSortBtn');
  if(btn) btn.textContent=_cpSortByName?'↕ 가나다순':'↕ 입력순';
  _cpRenderPlayerList();
}

function _cpRenderPlayerList(){
  const isTeam=currentSettings.teamMode;
  let list=currentParticipants.slice();
  if(_cpSortByName) list.sort((a,b)=>a.name.localeCompare(b.name,'ko'));
  document.getElementById('cpPlayerList').innerHTML=list.map(p=>{
    const gDone=currentMatches.filter((m,i)=>_isMatchDone(i)&&
      [m.team1A,m.team1B,m.team2C,m.team2D].some(x=>x.name===p.name)).length;
    const teamBadge=isTeam?` · <span style="color:${p.team==='청팀'?'var(--bl)':'var(--dim)'}">${p.team||'미배정'}</span>`:'';
    const excludeBtn=isTeam?'':`<button class="cp-excl-btn${_cpExcluded.has(p.name)?' excluded':''}" data-pname="${esc(p.name)}" onclick="cpToggleExclude(this.dataset.pname)">${_cpExcluded.has(p.name)?'✕ 제외중':'제외'}</button>`;
    return `<div class="cp-player-row">
      <div class="cp-player-name">${esc(p.name)}</div>
      <div class="cp-player-meta"><span>${p.grade||LV_LABEL[p.level]||'?'}</span><span>${p.gender==='M'?'남':'여'}</span><span>${p.ageGroup||'40대'}</span>${teamBadge}</div>
      ${gDone>0?`<span class="cp-done-badge">완료 ${gDone}G</span>`:''}
      ${excludeBtn}
    </div>`;
  }).join('');
}

function cpToggleExclude(name){
  if(_cpExcluded.has(name))_cpExcluded.delete(name);else _cpExcluded.add(name);
  _cpRenderPlayerList();_cpUpdateSummary();
}

function cpAddNewPlayer(){
  if(currentSettings?.teamMode){
    alert(document.getElementById('cpTeamJoinNotice').textContent.trim());
    return;
  }
  const name=document.getElementById('cpNewName').value.trim();
  if(!name){alert('이름을 입력해주세요.');return;}
  if(currentParticipants.some(p=>p.name===name)||_cpNewPlayers.some(p=>p.name===name)){
    alert(`"${name}"은(는) 이미 있는 이름입니다.`);return;
  }
  const grade=document.getElementById('cpNewGrade').value;
  const gender=document.getElementById('cpNewGender').value;
  const ageGroup=document.getElementById('cpNewAge').value;
  const team=currentSettings.teamMode?document.getElementById('cpNewTeam').value:'';
  const _lvRaw=gradeToLevel(grade,gender);
  const level=(_lvRaw!==null&&_lvRaw!==undefined)?_lvRaw:1;
  _cpNewPlayers.push({name,grade,level,gender,ageGroup,team});
  document.getElementById('cpNewName').value='';
  _cpRenderNewList();_cpUpdateSummary();
}

function cpRemoveNew(idx){_cpNewPlayers.splice(idx,1);_cpRenderNewList();_cpUpdateSummary();}

function _cpRenderNewList(){
  const el=document.getElementById('cpNewList');
  if(!_cpNewPlayers.length){el.innerHTML='<div style="font-size:.72rem;color:var(--dim2);padding:3px 0;">추가된 선수 없음</div>';return;}
  el.innerHTML=_cpNewPlayers.map((p,i)=>
    `<div class="cp-new-row">
      <span style="flex:1;">${esc(p.name)}</span>
      <span style="color:var(--dim);font-size:.71rem;">${p.grade} · ${p.gender} · ${p.ageGroup||'40대'}${p.team?' · '+p.team:''}</span>
      <button class="cp-rm-btn" onclick="cpRemoveNew(${i})">✕</button>
    </div>`
  ).join('');
}

function _cpUpdateSummary(){
  const target=currentSettings.gamesPerPlayer||4;
  let remaining=0;
  currentParticipants.forEach(p=>{
    if(_cpExcluded.has(p.name))return;
    const gDone=currentMatches.filter((m,i)=>_isMatchDone(i)&&
      [m.team1A,m.team1B,m.team2C,m.team2D].some(x=>x.name===p.name)).length;
    remaining+=Math.max(0,target-gDone);
  });
  _cpNewPlayers.forEach(()=>remaining+=target);
  const activeCount=currentParticipants.length-_cpExcluded.size+_cpNewPlayers.length;
  const newMatchCount=Math.ceil(remaining/4);
  document.getElementById('cpSummary').textContent=
    `재배정 선수 ${activeCount}명 · 예상 ${newMatchCount}게임`;
}

/* ═══ 다중 시도 → 최고점 선택 헬퍼 (재배정 품질 최적화) ═══ */
// 동일 조건으로 N회 시도 후 품질 점수 최고인 결과 반환
// 시뮬: 5회 시도 시 평균 +0.9점, 10회 +1.4점 (속도/품질 균형상 5회 채택)
function _genBestMatches(activeParticipants, settings, totalNewMatches, tries=5, historyMatches=[], finalQuality=false){
  // _bracketQualityScore는 페널티 점수 → 낮을수록 좋은 대진
  const _njNames=new Set(activeParticipants.filter(p=>p.isNewJoiner).map(p=>p.name));
  const _hasNJ=_njNames.size>0;
  // 중도 투입은 출전 이력이 서로 달라 후보별 편차가 크다.
  // 20회 안에 공정한 후보가 없을 때만 최대 60회까지 추가 탐색한다.
  const minTries=_hasNJ?Math.max(tries,20):tries;
  // 60회 안에 목표 미달이 남을 때만 추가 탐색하며, 대부분은 20회에서 종료된다.
  const maxTries=_hasNJ?Math.max(minTries,200):minTries;
  const _isTeam=!!(settings.teamMode);
  let bestMatches=null, bestParticipants=null, bestKey=null;
  const finalists=[];
  for(let t=0;t<maxTries;t++){
    const pCopy=activeParticipants.map(p=>({...p,
      partnerCount:{...p.partnerCount},opponentCount:{...p.opponentCount}}));
    const m=generateMatches(pCopy,settings,totalNewMatches);
    fillMissingGames(pCopy,settings,m,totalNewMatches);
    _repairParticipation(m,pCopy,settings,historyMatches);
    let score=_bracketQualityScore(m,pCopy,settings);
    // 신규선수 미달 시 강한 페널티 (시뮬: +1.3점 품질 향상)
    if(_hasNJ){
      pCopy.filter(p=>_njNames.has(p.name)).forEach(p=>{
        const miss=Math.max(0,(p._goal!=null?p._goal:settings.gamesPerPlayer)-(p.gamesPlayed||0));
        score+=miss*150;
      });
    }
    // 팀전: 파트너 중복 추가 패널티 (시뮬: 파트너중복 4.8→3.1쌍, +0.7점)
    if(_isTeam){
      const pairCnt={};
      m.forEach(mx=>[[mx.team1A,mx.team1B],[mx.team2C,mx.team2D]].forEach(pair=>{
        const k=[pair[0].name,pair[1].name].sort().join('|');
        pairCnt[k]=(pairCnt[k]||0)+1;
      }));
      score+=Object.values(pairCnt).filter(c=>c>=2).reduce((s,c)=>s+(c-1)*25,0);
    }
    // 완료 경기까지 함께 비교해야 같은 4명·같은 파트너 재등장을 피할 수 있다.
    const qualityMatches=historyMatches.length?[...historyMatches,...m]:m;
    const key=finalQuality?_teamFinalQualityKey(qualityMatches,pCopy,settings):_candidateQualityKey(qualityMatches,pCopy,settings,score);
    if(finalQuality&&!historyMatches.length){
      compactSchedule(m,settings);
      _teamKeepFinalist(finalists,{matches:m,participants:pCopy},settings);
    }
    if(_isBetterQualityKey(key,bestKey)){bestKey=key;bestMatches=m;bestParticipants=pCopy;}
    const requiredSlots=activeParticipants.reduce((sum,p)=>
      sum+Math.max(0,(p._goal!=null?p._goal:settings.gamesPerPlayer)-(p.gamesPlayed||0)),0);
    const minimumOver=Math.max(0,totalNewMatches*4-requiredSlots);
    if(t+1>=minTries&&bestKey&&bestKey[0]===0&&bestKey[1]===0&&bestKey[2]===0)break;
  }
  if(finalists.length){
    const best=_teamOptimizeFinalists(finalists,settings);
    return {matches:best.matches,participants:best.participants};
  }
  return{matches:bestMatches||[],participants:bestParticipants||activeParticipants};
}

function _teamAcceptReshuffle(matches,participants,previousMatches,previousParticipants,settings){
  const next=_teamFinalQualityKey(matches,participants,settings);
  const previous=_teamFinalQualityKey(previousMatches,previousParticipants,settings);
  const nextQuality=_qualityAssessment(matches,participants,settings);
  const previousQuality=_qualityAssessment(previousMatches,previousParticipants,settings);
  // A small total-score trade is allowed only for a real balance improvement.
  const acceptableScore=nextQuality.total>=previousQuality.total
    ||(nextQuality.sBalance>previousQuality.sBalance&&nextQuality.total>=previousQuality.total-3);
  return !_isBetterQualityKey(previous,next)&&acceptableScore;
}

/* ═══ 완료 게임에서 대진 기록(상대/파트너) 역산 헬퍼 ═══ */
function _buildHistoryFromMatches(completedMatches){
  const hist={};
  const _inc=(obj,key)=>{obj[key]=(obj[key]||0)+1;};
  completedMatches.forEach(m=>{
    [m.team1A,m.team1B,m.team2C,m.team2D].forEach(p=>{
      if(!hist[p.name])hist[p.name]={partnerCount:{},opponentCount:{}};
    });
    _inc(hist[m.team1A.name].partnerCount,m.team1B.name);
    _inc(hist[m.team1B.name].partnerCount,m.team1A.name);
    _inc(hist[m.team2C.name].partnerCount,m.team2D.name);
    _inc(hist[m.team2D.name].partnerCount,m.team2C.name);
    [m.team1A,m.team1B].forEach(a=>[m.team2C,m.team2D].forEach(b=>{
      _inc(hist[a.name].opponentCount,b.name);
      _inc(hist[b.name].opponentCount,a.name);
    }));
  });
  return hist;
}

/* ═══ 간편 재배정 (선수 변동 없이 현재 구성으로 다시 섞기) ═══ */
/* 특정 라운드부터 재배정 (선수 변경 없이, r 이전 유지) */
function reshuffleFromRound(r){
  if(globalThis.MintonVault?.operate?.())return;
  if(!currentMatches.length){alert('먼저 대진표를 생성해주세요.');return;}
  if(_lockedBeforeRound!=null && r<_lockedBeforeRound){alertRoundLocked(r);return;}
  // 잠금 라운드 업데이트 → 이후 reshuffleMatches() 반복 시 동일 서명으로 점수 누적 비교
  if(currentMatches.some((m,i)=>m.round>=r&&_isMatchDone(i))){alert('완료된 경기가 있습니다. 다음 라운드부터 재배정해 주세요.');return;}

  // r 이전 라운드 유지, r 이후(r 포함) 재생성
  const completedMatches=currentMatches.filter(m=>m.round<r);
  const completedScores=[];
  currentMatches.forEach((m,i)=>{ if(m.round<r) completedScores.push(_readCompletedScoreState(i)); });

  const gDoneMap={};
  completedMatches.forEach(m=>{
    [m.team1A,m.team1B,m.team2C,m.team2D].forEach(p=>{gDoneMap[p.name]=(gDoneMap[p.name]||0)+1;});
  });

  const target=currentSettings.gamesPerPlayer||4;
  const _hist1=_buildHistoryFromMatches(completedMatches);
  const activeParticipants=currentParticipants.map(p=>{
    const wasJoiner=p.isNewJoiner||p._njGames!=null;
    const h=_hist1[p.name]||{partnerCount:{},opponentCount:{}};
    return Object.assign({},p,{
      gamesPlayed:gDoneMap[p.name]||0,
      _goal: wasJoiner ? (p._njGames!=null?p._njGames:target) : target,
      isNewJoiner: wasJoiner,
      _njGames: wasJoiner ? (p._njGames!=null?p._njGames:undefined) : undefined,
      lastRoundPlayed:0,
      womenDoublesPlayed:0,menDoublesPlayed:0,mixedDoublesPlayed:0,adjustmentPlayed:0,
      partnerCount:h.partnerCount,opponentCount:h.opponentCount
    });
  });

  const remaining=activeParticipants.reduce((s,p)=>s+Math.max(0,(p._goal!=null?p._goal:target)-p.gamesPlayed),0);
  const totalNewMatches=Math.ceil(remaining/4);
  if(totalNewMatches===0){alert('재배정할 게임이 없습니다.');return;}

  _captureUndoSnapshot('라운드 재배정 전');
  document.getElementById('loadingOverlay').classList.add('on');
  setTimeout(()=>{
    try{
      _skipNewFirstRound=false;
      const _tries=_autoSearchTries(activeParticipants.length,activeParticipants.some(p=>p.isNewJoiner));
      const {matches:newMatches,participants:bestP1}=_genBestMatches(activeParticipants,currentSettings,totalNewMatches,_tries,completedMatches);
      compactSchedule(newMatches,currentSettings);
      _optimizeFutureRounds(newMatches,currentSettings,_lastCompletedRoundPlayers(completedMatches));
      newMatches.sort((a,b)=>a.round-b.round||a.court-b.court);
      const lastKeepRound=r-1;
      newMatches.forEach(m=>m.round+=lastKeepRound);
      if(globalThis.TeamConstraints)_teamProtectTail(completedMatches,newMatches,bestP1);
      _lockedBeforeRound = Math.max(_lockedBeforeRound||0, r);
      const allMatches=[...completedMatches,...newMatches];
      allMatches.forEach((m,i)=>m.matchNumber=i+1);
      currentMatches=allMatches;
      currentParticipants=bestP1;
      Object.keys(winOverride).forEach(k=>delete winOverride[k]);
      renderResults(currentMatches,currentParticipants,currentSettings);
      openQualityPanelAfterRender();
      setTimeout(()=>{
        completedScores.forEach((sc,i)=>_restoreCompletedScoreState(sc,i));
        updateScores();scheduleSave();
      },100);
      const _cw=checkEmptyCourts(newMatches.length?newMatches:allMatches,currentSettings,activeParticipants);
      if(_cw.length){let _msg='⚠ 일부 라운드에 빈 코트가 있습니다\n\n';_cw.forEach(w=>_msg+='• 라운드 '+w.round+': 코트 '+w.emptyCourts.join(', ')+'\n');showWarn(_msg);}else{hideWarn();}
    }catch(err){showErr('재배정 오류: '+err.message);console.error(err);}
    finally{document.getElementById('loadingOverlay').classList.remove('on');_skipNewFirstRound=true;}
  },50);
}

function toggleTeamPin(idx,button){
  const m=currentMatches[idx];
  if(!m||!currentSettings.teamMode||_teamAssignmentBusy||_teamBlockFullReassignment())return;
  _captureUndoSnapshot(m.locked?'경기 고정 해제 전':'경기 고정 전');
  m.locked=!m.locked;
  currentSettings.pinVersion=1;
  delete currentSettings.conditionalReview;delete currentSettings.womenRecoveryOrigin;
  button.textContent=m.locked?'고정됨':'고정';
  button.setAttribute('aria-pressed',String(m.locked));
  renderQualityDashboard(currentMatches,currentParticipants,currentSettings);
  _updateUndoBtn();saveState();
}
function _teamPinBlocksChange(name){
  if(!globalThis.TeamConstraints.collect(currentMatches).some(m=>[m.team1A,m.team1B,m.team2C,m.team2D].some(p=>p.name===name)))return false;
  alert('고정 경기의 선수입니다. 해당 경기 고정을 먼저 해제해 주세요.');return true;
}
function _teamProtectTail(done,future,players){
  if(!currentSettings.teamMode||!globalThis.TeamConstraints.collect(currentMatches).length)return;
  const repaired=globalThis.TeamConstraints.repairTail(currentMatches,done,future,players,currentSettings);
  if(!repaired)throw Error('고정 경기와 코트를 지킬 수 없어 기존 대진을 유지합니다.');
  const copy=_teamCopyFinalCandidate({matches:repaired,participants:players});
  future.splice(0,future.length,...copy.matches);
  const history=_buildHistoryFromMatches([...done,...future]);
  copy.participants.forEach(p=>{
    const player=players.find(x=>x.name===p.name);
    const prior=done.filter(m=>!m.voided&&[m.team1A,m.team1B,m.team2C,m.team2D].some(q=>p.name===q.name));
    for(const m of prior){
      p.gamesPlayed++;p.lastRoundPlayed=Math.max(m.round,p.lastRoundPlayed);
      p[m.type==='여복'?'womenDoublesPlayed':m.type==='남복'?'menDoublesPlayed':m.type==='혼복'?'mixedDoublesPlayed':'adjustmentPlayed']++;
    }
    Object.assign(player,{...p,partnerCount:history[p.name]?.partnerCount||{},opponentCount:history[p.name]?.opponentCount||{}});
  });
  const by=new Map(players.map(p=>[p.name,p]));
  for(const m of future)for(const k of ['team1A','team1B','team2C','team2D'])m[k]=by.get(m[k].name);
}

function _teamFullReassignmentLocked(){
  return !!currentMatches.length && (!!_liveOn || !!_liveMatchStartedAt || !!_teamFinishedAt || currentMatches.some((_,i)=>_isMatchDone(i)));
}

function _teamBlockFullReassignment(){
  if(!_teamFullReassignmentLocked())return false;
  alert('운동 시작 후에는 전체 재배정할 수 없습니다.\n현장 교체는 회원 링크에서 운영진이 경기의 선수 이름을 눌러 진행하세요.');
  return true;
}

function reshuffleMatches(){
  if(_teamAssignmentBusy)return false;
  if(_teamBlockFullReassignment())return false;
  if(!currentMatches.length){alert('먼저 대진표를 생성해주세요.');return;}
  if(currentSettings.teamMode&&(!_lockedBeforeRound||_lockedBeforeRound<=1))return doTeamAssignFromUI({bracketOnly:true});
  // 완료된 게임과 변경 잠금 이전 라운드는 유지하고, 나머지만 재생성
  const doneIdxs=[];
  currentMatches.forEach((m,i)=>{
    if(_isMatchDone(i)||(_lockedBeforeRound!=null&&m.round<_lockedBeforeRound))doneIdxs.push(i);
  });
  const completedMatches=doneIdxs.map(i=>currentMatches[i]);
  const completedScores=doneIdxs.map(i=>_readCompletedScoreState(i));

  const gDoneMap={};
  completedMatches.forEach(m=>{
    [m.team1A,m.team1B,m.team2C,m.team2D].forEach(p=>{gDoneMap[p.name]=(gDoneMap[p.name]||0)+1;});
  });

  const target=currentSettings.gamesPerPlayer||4;
  const _hist2=_buildHistoryFromMatches(completedMatches);
  // 현재 참가자 그대로 사용 — 신규선수 목표(_njGames) 보존 (재배정 반복해도 게임수 유지)
  const activeParticipants=currentParticipants.map(p=>{
    const wasJoiner=p.isNewJoiner||p._njGames!=null;
    const h=_hist2[p.name]||{partnerCount:{},opponentCount:{}};
    return Object.assign({},p,{
      gamesPlayed:gDoneMap[p.name]||0,
      _goal: wasJoiner ? (p._njGames!=null?p._njGames:target) : target,
      isNewJoiner: wasJoiner,
      _njGames: wasJoiner ? (p._njGames!=null?p._njGames:undefined) : undefined,
      lastRoundPlayed:0,
      womenDoublesPlayed:0,menDoublesPlayed:0,mixedDoublesPlayed:0,adjustmentPlayed:0,
      partnerCount:h.partnerCount,opponentCount:h.opponentCount
    });
  });

  const remainingParticipants=activeParticipants.map(p=>({...p,_goal:Math.max(0,(p._goal!=null?p._goal:target)-p.gamesPlayed)}));
  const totalNewMatches=_participationSlotStats(remainingParticipants,currentSettings,{}).minimumMatches;
  if(totalNewMatches===0){alert('모든 선수가 목표 게임 수를 달성해 재배정할 게임이 없습니다.');return;}

  document.getElementById('loadingOverlay').classList.add('on');
  setTimeout(()=>{
    try{
      _skipNewFirstRound=false; // 이미 투입된 선수이므로 1라운드 제외 안 함
      const _tries=_autoSearchTries(activeParticipants.length,activeParticipants.some(p=>p.isNewJoiner));
      const {matches:newMatches,participants:bestP2}=_genBestMatches(activeParticipants,currentSettings,totalNewMatches,_tries,completedMatches,true);
      if(completedMatches.length){
        compactSchedule(newMatches,currentSettings);
        _optimizeFutureRounds(newMatches,currentSettings,_lastCompletedRoundPlayers(completedMatches));
      }
      newMatches.sort((a,b)=>a.round-b.round||a.court-b.court);
      const lastDoneRound=completedMatches.length?Math.max(...completedMatches.map(m=>m.round)):0;
      // 잠금 라운드를 완료 라운드+1로 동기화 → 서명 일치로 점수 누적 비교 보장
      newMatches.forEach(m=>m.round+=lastDoneRound);
      if(globalThis.TeamConstraints)_teamProtectTail(completedMatches,newMatches,bestP2);
      const allMatches=[...completedMatches,...newMatches];
      if(!_teamAcceptReshuffle(allMatches,bestP2,currentMatches,currentParticipants,currentSettings)){
        alert('더 나은 대진을 찾지 못해 기존 대진을 유지합니다.');
        return;
      }
      _captureUndoSnapshot('재배정 전');
      if(lastDoneRound>0) _lockedBeforeRound=Math.max(_lockedBeforeRound||0, lastDoneRound+1);
      allMatches.forEach((m,i)=>m.matchNumber=i+1);
      currentMatches=allMatches;
      currentParticipants=bestP2;
      Object.keys(winOverride).forEach(k=>delete winOverride[k]);
      renderResults(currentMatches,currentParticipants,currentSettings);
      openQualityPanelAfterRender();
      setTimeout(()=>{
        completedScores.forEach((sc,i)=>_restoreCompletedScoreState(sc,i));
        updateScores();scheduleSave();
        openQualityPanelAfterRender(true);},100);
      const _cw=checkEmptyCourts(newMatches.length?newMatches:allMatches,currentSettings,activeParticipants);
      if(_cw.length){let _msg='⚠ 일부 라운드에 빈 코트가 있습니다\n\n';_cw.forEach(w=>_msg+='• 라운드 '+w.round+': 코트 '+w.emptyCourts.join(', ')+'\n');showWarn(_msg);}else{hideWarn();}
    }catch(err){showErr('재배정 오류: '+err.message);console.error(err);}
    finally{document.getElementById('loadingOverlay').classList.remove('on');_skipNewFirstRound=true;}
  },50);
}

function _teamSyncAssignmentAfterExclusion(participants,excludedNames){
  if(!currentSettings?.teamMode||!teamAssignment||!excludedNames?.size)return;
  const byName=new Map((participants||[]).map(p=>[p.name,p]));
  const sync=(list,team)=> (list||[])
    .filter(p=>!excludedNames.has(p.name)&&byName.has(p.name))
    .map(p=>({...p,...byName.get(p.name),team}));
  teamAssignment.blue=sync(teamAssignment.blue,'청팀');
  teamAssignment.white=sync(teamAssignment.white,'홍팀');
  ['blue','white'].forEach(side=>{
    if(excludedNames.has(captains[side].leader))captains[side].leader='';
    if(excludedNames.has(captains[side].sub))captains[side].sub='';
  });
  _partners=_partners.filter(pair=>!(pair.members||[]).some(name=>excludedNames.has(name)));
}

function executeChangeModal(options={}){
  if(globalThis.MintonVault?.operate?.())return;
  const onComplete=typeof options?.onComplete==='function'?options.onComplete:null;
  const onError=typeof options?.onError==='function'?options.onError:null;
  if(currentSettings?.teamMode&&_cpNewPlayers.length){
    alert(document.getElementById('cpTeamJoinNotice').textContent.trim());
    _cpNewPlayers=[];
    _cpRenderNewList();
    _cpUpdateSummary();
    return;
  }
  if(currentSettings?.teamMode&&_cpFromRound!=null&&currentMatches.some((m,i)=>m.round>=_cpFromRound&&_isMatchDone(i))){
    alert('완료된 경기가 있습니다. 다음 라운드부터 재배정해 주세요.');return;
  }
  // 1. 유지할 게임 결정
  let completedMatches, completedScores, doneIdxs;
  if(_cpFromRound!==null){
    // 라운드 기준: 선택 라운드 이전(<r)은 유지, 이후(>=r)는 재생성
    doneIdxs=[];
    currentMatches.forEach((m,i)=>{ if(m.round<_cpFromRound) doneIdxs.push(i); });
    completedMatches=doneIdxs.map(i=>currentMatches[i]);
    completedScores=doneIdxs.map(i=>_readCompletedScoreState(i));
  } else {
    // 기존 방식: 점수 입력된 완료 게임 유지
    doneIdxs=[];
    currentMatches.forEach((_,i)=>{if(_isMatchDone(i))doneIdxs.push(i);});
    completedMatches=doneIdxs.map(i=>currentMatches[i]);
    completedScores=doneIdxs.map(i=>_readCompletedScoreState(i));
  }

  // 2. 완료 게임당 선수별 gamesPlayed 집계
  const gDoneMap={};
  completedMatches.forEach(m=>{
    [m.team1A,m.team1B,m.team2C,m.team2D].forEach(p=>{
      gDoneMap[p.name]=(gDoneMap[p.name]||0)+1;
    });
  });

  // 3. 활성 선수 목록 구성
  const target=currentSettings.gamesPerPlayer||4;

  // 진행 라운드 및 잔여율 계산 (신규 선수 게임수 산정용)
  const totalRounds=currentMatches.length?Math.max(...currentMatches.map(m=>m.round)):0;
  // 라운드 기준이면 (선택 라운드-1)까지 진행된 것으로, 아니면 완료 게임 최대 라운드
  const doneRoundMax=_cpFromRound!==null
    ? (_cpFromRound-1)
    : (completedMatches.length?Math.max(...completedMatches.map(m=>m.round)):0);
  // 잔여율 = 남은 라운드 / 전체 라운드
  const remainRatio=totalRounds>0?Math.max(0,(totalRounds-doneRoundMax)/totalRounds):1;
  // 신규선수 목표게임 = D공식: 잔여율 기반 vs 코트슬롯 기반 중 보수적(작은) 값, 최소 1
  // - 잔여율 기반: ceil(잔여율 × target)
  // - 코트슬롯 기반: round((남은라운드 × 코트수 × 4) / 전체선수수)
  //   → 남은 슬롯을 전체 선수에게 공정 분배 시 신규선수 몫
  // 시뮬 결과: R6+ 투입 시 보완게임 5→2~3개, 초과인원 0으로 감소
  const _remRounds=totalRounds-doneRoundMax;
  const _courts=currentSettings.courts||3;
  const _nPlayers=(currentParticipants.length||20)+_cpNewPlayers.length;
  const _slotFair=_nPlayers>0?Math.round(_remRounds*_courts*4/_nPlayers):target;
  const newJoinerGames=Math.min(target,Math.max(1,Math.min(Math.ceil(remainRatio*target),_slotFair)));

  const _hist3=_buildHistoryFromMatches(completedMatches);
  const activeParticipants=[];
  currentParticipants.forEach(p=>{
    if(_cpExcluded.has(p.name))return;
    // 이미 투입된 신규선수는 원래 목표(_njGames) 유지 — 재배정 반복해도 4게임으로 늘지 않음
    const wasJoiner=p.isNewJoiner||p._njGames!=null;
    const h=_hist3[p.name]||{partnerCount:{},opponentCount:{}};
    activeParticipants.push(Object.assign({},p,{
      gamesPlayed:gDoneMap[p.name]||0,
      _goal: wasJoiner ? (p._njGames!=null?p._njGames:newJoinerGames) : target,
      isNewJoiner: wasJoiner, // 딱지 유지
      _njGames: wasJoiner ? (p._njGames!=null?p._njGames:newJoinerGames) : undefined,
      partnerName:_cpExcluded.has(p.partnerName)?null:(p.partnerName||null),
      partnerId:_cpExcluded.has(p.partnerName)?null:(p.partnerId||null),
      lastRoundPlayed:0,
      womenDoublesPlayed:0,menDoublesPlayed:0,mixedDoublesPlayed:0,adjustmentPlayed:0,
      partnerCount:h.partnerCount,opponentCount:h.opponentCount
    }));
  });
  _cpNewPlayers.forEach(np=>{
    activeParticipants.push({
      name:np.name,...(Number.isFinite(np.skillRating)?{skillRating:np.skillRating}:{}), level:np.level,grade:np.grade,
      gender:np.gender==='남'?'M':'F',
      team:np.team||'',
      // 신규 선수: gamesPlayed=0, 개인 목표(_goal)만 잔여율 기반으로 낮춤
      gamesPlayed:0,
      _goal:newJoinerGames,
      lastRoundPlayed:0,
      womenDoublesPlayed:0,menDoublesPlayed:0,mixedDoublesPlayed:0,adjustmentPlayed:0,
      partnerCount:{},opponentCount:{},
      _valid:true,isNewJoiner:true,_njGames:newJoinerGames
    });
  });
  if(activeParticipants.length<4){alert('재배정에 최소 4명이 필요합니다.');return;}
  if(currentSettings.teamMode){
    const b=activeParticipants.filter(p=>p.team==='청팀');
    const w=activeParticipants.filter(p=>p.team==='홍팀');
    if(b.length<2){alert('청팀 최소 2명이 필요합니다.');return;}
    if(w.length<2){alert('홍팀 최소 2명이 필요합니다.');return;}
  }

  // 4. 새 경기 수 계산 — 선수별 목표(_goal) 기준 잔여 합
  const remaining=activeParticipants.reduce((s,p)=>s+Math.max(0,(p._goal!=null?p._goal:target)-p.gamesPlayed),0);
  const totalNewMatches=Math.ceil(remaining/4); // 목표를 담는 최소 경기 수
  if(totalNewMatches===0){alert('모든 선수가 이미 목표 게임 수를 달성했습니다.');closeChangeModal();return;}

  document.getElementById('loadingOverlay').classList.add('on');
  _captureUndoSnapshot('선수 변동 재배정 전');
  closeChangeModal();
  setTimeout(()=>{
    try{
      // 라운드 직접 선택이면 신규선수 1라운드 제외 끔 (선택 라운드부터 바로 투입)
      _skipNewFirstRound = (_cpFromRound===null);
      // 5. 새 경기 생성: 한 번에 여러 후보를 비교해 최고 대진 선택
      const _tries=_autoSearchTries(activeParticipants.length,activeParticipants.some(p=>p.isNewJoiner));
      const {matches:newMatches,participants:bestP3}=_genBestMatches(activeParticipants,currentSettings,totalNewMatches,_tries,completedMatches);
      compactSchedule(newMatches,currentSettings);
      _optimizeFutureRounds(newMatches,currentSettings,_lastCompletedRoundPlayers(completedMatches));
      newMatches.sort((a,b)=>a.round-b.round||a.court-b.court);

      // 6. 라운드 번호 이어붙이기
      const lastDoneRound=_cpFromRound!==null
        ? (_cpFromRound-1)
        : (completedMatches.length?Math.max(...completedMatches.map(m=>m.round)):0);
      newMatches.forEach(m=>m.round+=lastDoneRound);

      if(globalThis.TeamConstraints)_teamProtectTail(completedMatches,newMatches,bestP3);
      // 7. 전체 매치 번호 재부여
      const allMatches=[...completedMatches,...newMatches];
      allMatches.forEach((m,i)=>m.matchNumber=i+1);

      currentMatches=allMatches;
      currentParticipants=bestP3;

      // 라운드 기준 + 신규 선수 투입 시: 선택 라운드 이전을 대진 잠금
      if(_cpFromRound!=null && _cpNewPlayers.length>0){
        // 기존 잠금보다 앞쪽이면 갱신하지 않음 (가장 마지막 투입 기준 유지)
        _lockedBeforeRound = Math.max(_lockedBeforeRound||0, _cpFromRound);
      }
      _cpExcluded.forEach(name=>{
        const idx=_directPlayers.findIndex(p=>p.name===name);
        if(idx>=0)_directPlayers.splice(idx,1);
      });
      _cpNewPlayers.forEach(np=>{
        if(!_directPlayers.some(p=>p.name===np.name)){
          const added={name:np.name,grade:np.grade,...(Number.isFinite(np.skillRating)?{skillRating:np.skillRating}:{}), level:np.level,gender:np.gender,team:np.team||''};
          _teamEnsureMemberId(added);
          _directPlayers.push(added);
        }
      });
      _teamSyncAssignmentAfterExclusion(currentParticipants,new Set(_cpExcluded));
      renderDirectPlayerList();
      if(currentSettings.teamMode&&teamAssignment)renderTeamList();

      renderResults(currentMatches,currentParticipants,currentSettings);
      openQualityPanelAfterRender();
      show('resultArea');

      // 9. 완료된 게임 점수 복원 + winOverride 복원
      setTimeout(()=>{
        Object.keys(winOverride).forEach(k=>delete winOverride[k]);
        completedScores.forEach((sc,i)=>_restoreCompletedScoreState(sc,i));
        updateScores();
        scheduleSave();
        rsvpPushSession();
        if(_liveOn)pushLiveState();
        openQualityPanelAfterRender(true);
        if(onComplete){
          Promise.resolve(onComplete({matches:currentMatches,participants:currentParticipants})).catch(err=>console.warn('선수 변동 완료 처리 실패',err));
        }
      },100);

      // 빈 코트 경고
      const _cw=checkEmptyCourts(newMatches.length?newMatches:allMatches,currentSettings,activeParticipants);
      if(_cw.length){
        let _msg='⚠ 일부 라운드에 빈 코트가 있습니다\n\n';
        _cw.forEach(w=>_msg+='• 라운드 '+w.round+': 코트 '+w.emptyCourts.join(', ')+'\n');
        showWarn(_msg);
      }else{hideWarn();}
    }catch(err){
      showErr('재배정 오류: '+err.message);console.error(err);
      if(onError)Promise.resolve(onError(err)).catch(()=>{});
    }
    finally{
      document.getElementById('loadingOverlay').classList.remove('on');
      _skipNewFirstRound=true; // 플래그 복원
      _cpFromRound=null;       // 라운드 선택 초기화
    }
  },50);
}

/* ═══ UI UTILS ═══ */
function showTab(tab){
  document.querySelectorAll('.res-tab').forEach((t,i)=>t.classList.toggle('active',['bracket','players','summary'][i]===tab));
  document.getElementById('tabBracket').classList.toggle('hidden',tab!=='bracket');
  document.getElementById('tabPlayers').classList.toggle('hidden',tab!=='players');
  document.getElementById('tabSummary').classList.toggle('hidden',tab!=='summary');
  if(tab==='summary') renderTodaySummary();
}

/* ═══ 오늘의 요약 (전적·MVP·개인 카드) ═══ */
function renderTodaySummary(){
  const el=document.getElementById('tabSummary');
  if(!currentMatches.length){ el.innerHTML='<div class="ts-empty">대진표를 먼저 생성하세요.</div>'; return; }
  const stat={};
  const goalOf={}; // 선수별 목표 게임 수
  currentParticipants.forEach(p=>{
    stat[p.name]={name:p.name, w:0, l:0, games:0, countedGames:0, extraGames:0, partners:{}};
    goalOf[p.name] = (p._goal!=null?p._goal:(currentSettings.gamesPerPlayer||4));
  });
  // 라운드·경기 순서대로 처리 (앞 경기부터 = 본인 1,2,3...번째 게임)
  const ordered=currentMatches.map((m,i)=>({m,i})).sort((a,b)=> (a.m.round-b.m.round) || (a.m.court-b.m.court));
  let doneCount=0, totalRatedSlots=0;
  const playedCnt={}; // 선수별 누적 출전 (목표 이내 판정용)
  currentParticipants.forEach(p=>playedCnt[p.name]=0);

  ordered.forEach(({m,i})=>{
    const wo=winOverride[i];
    const t1=[m.team1A,m.team1B], t2=[m.team2C,m.team2D];
    const four=[...t1,...t2];
    const addPartner=(a,b)=>{ if(stat[a.name]) stat[a.name].partners[b.name]=(stat[a.name].partners[b.name]||0)+1; };
    addPartner(t1[0],t1[1]); addPartner(t1[1],t1[0]); addPartner(t2[0],t2[1]); addPartner(t2[1],t2[0]);
    // 이 경기가 각 선수에게 목표 이내(전적 포함)인지 판정
    const within={};
    four.forEach(p=>{
      if(!stat[p.name]) return;
      playedCnt[p.name]++;
      stat[p.name].games++;
      const ok = playedCnt[p.name] <= goalOf[p.name]; // 목표 이내 게임만 전적
      within[p.name]=ok;
      if(ok) stat[p.name].countedGames++; else stat[p.name].extraGames++;
    });
    if(!wo) return;
    doneCount++;
    const winners = wo==='t1'?t1:t2, losers = wo==='t1'?t2:t1;
    winners.forEach(p=>{ if(stat[p.name] && within[p.name]) stat[p.name].w++; });
    losers.forEach(p=>{ if(stat[p.name] && within[p.name]) stat[p.name].l++; });
  });
  const arr=Object.values(stat).filter(s=>s.games>0);
  if(!arr.length){ el.innerHTML='<div class="ts-empty">참가자 정보가 없습니다.</div>'; return; }
  // 진행률: 결과 입력된 경기 / 전체 경기
  const totalMatches=currentMatches.length;
  const enteredCnt=currentMatches.filter((_,i)=>winOverride[i]).length;
  const enteredPct = totalMatches? Math.round(enteredCnt/totalMatches*100):0;
  const anyExtra = arr.some(s=>s.extraGames>0);
  const rated=arr.filter(s=>(s.w+s.l)>0);
  const byWin=[...rated].sort((a,b)=> b.w-a.w || (b.w/(b.w+b.l))-(a.w/(a.w+a.l)) );
  const byRate=[...rated].sort((a,b)=> (b.w/(b.w+b.l))-(a.w/(a.w+a.l)) || b.w-a.w );
  const rateStr=(s)=> (s.w+s.l)>0? Math.round(s.w/(s.w+s.l)*100)+'%':'—';
  // 공동 순위 판정: 같은 승수 AND 같은 승률(반올림)
  const sameRank=(a,b)=> a.w===b.w && (a.w+a.l>0) && (b.w+b.l>0) && Math.round(a.w/(a.w+a.l)*100)===Math.round(b.w/(b.w+b.l)*100);
  // MVP = 승률 최고, 공동이면 모두
  let mvpPool=[];
  if(byRate.length){ const top=byRate[0]; mvpPool=byRate.filter(s=>sameRank(s,top)); }
  // 최다승 = 승수 최고, 공동이면 모두
  let mostPool=[];
  if(byWin.length){ const topW=byWin[0].w; mostPool=byWin.filter(s=>s.w===topW); }
  const joinNames=(list)=> list.map(s=>esc(s.name)).join(', ');

  let html=`<div class="ts-progress">결과 입력 <b>${enteredCnt}/${totalMatches}</b> 경기 (${enteredPct}%)${enteredPct<100?' · 입력할수록 정확해집니다':''}${anyExtra?`<br><span style="font-size:.66rem;color:var(--dim2)">※ 목표 게임 수 초과분(보완게임 등)은 전적에서 제외</span>`:''}</div>`;
  if(mvpPool.length){
    const m0=mvpPool[0], w0=mostPool[0];
    html+=`<div class="ts-highlight">
      <div class="ts-hl-card ts-mvp">
        <div class="ts-hl-label">🏆 오늘의 MVP${mvpPool.length>1?` (공동 ${mvpPool.length}명)`:''}</div>
        <div class="ts-hl-name">${joinNames(mvpPool)}</div>
        <div class="ts-hl-sub">${m0.w}승 ${m0.l}패 · 승률 ${rateStr(m0)}</div>
      </div>
      <div class="ts-hl-card ts-most">
        <div class="ts-hl-label">🔥 최다승${mostPool.length>1?` (공동 ${mostPool.length}명)`:''}</div>
        <div class="ts-hl-name">${joinNames(mostPool)}</div>
        <div class="ts-hl-sub">${w0.w}승 ${w0.l}패</div>
      </div>
    </div>`;
  }
  html+=`<div class="ts-rank-title">전적 순위</div><div class="ts-rank">`;
  // 공동 순위(1,1,3 방식)로 메달 부여
  let rankNum=0, prevS=null;
  byWin.forEach((s,i)=>{
    if(prevS===null || !sameRank(s,prevS)) rankNum=i+1;
    prevS=s;
    const medalStr = rankNum===1?'🥇':rankNum===2?'🥈':rankNum===3?'🥉':`${rankNum}`;
    html+=`<div class="ts-rank-row${rankNum<=3?' ts-top':''}">
      <span class="ts-rank-medal">${medalStr}</span>
      <span class="ts-rank-name">${esc(s.name)}</span>
      <span class="ts-rank-record">${s.w}승 ${s.l}패</span>
      <span class="ts-rank-rate">${rateStr(s)}</span>
    </div>`;
  });
  const noResult=arr.filter(s=>(s.w+s.l)===0);
  if(noResult.length){
    html+=`<div class="ts-rank-row ts-noresult"><span class="ts-rank-medal">·</span><span class="ts-rank-name" style="color:var(--dim2)">결과 대기: ${noResult.map(s=>esc(s.name)).join(', ')}</span></div>`;
  }
  html+=`</div>`;
  html+=`<div class="ts-rank-title">개인별 상세</div><div class="ts-personal">`;
  byWin.concat(noResult).forEach(s=>{
    const partners=Object.entries(s.partners).sort((a,b)=>b[1]-a[1]).map(([n,c])=>esc(n)+(c>1?` ×${c}`:'')).join(', ')||'—';
    html+=`<div class="ts-person-card">
      <div class="ts-person-head"><span class="ts-person-name">${esc(s.name)}</span><span class="ts-person-rec">${s.w}승 ${s.l}패${s.extraGames>0?` <span style="color:var(--dim2)">(+초과 ${s.extraGames})</span>`:''}</span></div>
      <div class="ts-person-partners">함께한 파트너: ${partners}</div>
    </div>`;
  });
  html+=`</div>`;
  el.innerHTML=html;
}

function show(id){document.getElementById(id).classList.remove('hidden');}
function set(id,v){const el=document.getElementById(id);if(el)el.textContent=v;}
function esc(s){return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');}
function showErr(m){const b=document.getElementById('errBar');b.textContent=m;b.classList.add('on');setTimeout(()=>b.classList.remove('on'),7000);}
function hideErr(){document.getElementById('errBar').classList.remove('on');}
function showWarn(m){const b=document.getElementById('warnBar');if(!b)return;b.textContent=m;b.classList.add('on');}
function hideWarn(){const b=document.getElementById('warnBar');if(b)b.classList.remove('on');}
async function resetAll(){
  if(!confirm(_teamFinishedAt?'새 운동을 시작할까요?\n최종 결과는 저장 목록에 보관됩니다.\n참가자 등록 화면으로 돌아갑니다.':'새로 시작할까요?\n현재 참가자·대진표·승패와 중계를 비웁니다.\n클럽 명부는 유지됩니다.'))return;
  const resetLiveId=_liveId||_teamStoredLiveId()||_teamSavedBracketRestoreInfo()?.liveId||'';
  if(saveTimer)clearTimeout(saveTimer);
  saveTimer=null;
  try{
    localStorage.removeItem(SAVE_KEY);
    const legacyRaw=localStorage.getItem(LEGACY_SHARED_SAVE_KEY);
    if(legacyRaw){
      const legacyState=migrateStateIfNeeded(JSON.parse(legacyRaw));
      if(!_teamIsDailyBracketState(legacyState))localStorage.removeItem(LEGACY_SHARED_SAVE_KEY);
    }
  }catch(e){}
  if(currentMatches.length || _directPlayers.length) _captureUndoSnapshot('전체 초기화 전');
  _lastRsvpImportSummary=null;
  const _ps=document.getElementById('parseStatus');if(_ps)_ps.textContent='';
  document.getElementById('teamListWrap').classList.remove('show');
  document.getElementById('teamAssignBtn').classList.remove('done','hidden');
  document.getElementById('teamAssignBtn').innerHTML='⚖️ 청/홍팀 자동 배정 <span style="font-size:.7rem;opacity:.6">(선택)</span>';
  const rbtn=document.getElementById('teamReassignBtn');
  if(rbtn) rbtn.classList.add('hidden');
  teamAssignment=null;_teamModeOverride=null;_teamWanted=true;captains={blue:{leader:'',sub:''},white:{leader:'',sub:''}};
  temporaryOperators=[];
  _partners=[];_partnerSelectMode=false;_partnerSelectName=null;
  currentMatches=[];currentParticipants=[];currentSettings={};
  _teamParticipantSourceRsvpId=null;
  Object.keys(winOverride).forEach(k=>delete winOverride[k]);
  Object.keys(liveWinAt).forEach(k=>delete liveWinAt[k]);
  _lockedBeforeRound=null;
  teamNames={blue:'청 팀',white:'홍 팀'};
  document.getElementById('blueNameInput').value='청 팀';
  document.getElementById('whiteNameInput').value='홍 팀';
  document.getElementById('sbBlueName').value='청 팀';
  document.getElementById('sbWhiteName').value='홍 팀';
  updateTeamModeBadge();
  document.getElementById('resultArea').classList.add('hidden');
  hideErr();setSaveStatus('');
  window.scrollTo({top:0,behavior:'smooth'});
  // 직접입력 초기화
  _directPlayers=[];
  _teamSaveRosterBridge();
  renderDirectPlayerList();
  _ptParticipants=[];
  _resetScoreboard();
  await _teamClearLiveBroadcastData(resetLiveId);
  await _rsvpClearActiveLinkData();
  rsvpRenderClubSelect();
  rsvpRender();
  renderAutoFlowDashboard();
  ['restoreBtn','mobRestoreBtn'].forEach(id=>{
    const btn=document.getElementById(id);
    if(btn)btn.classList.add('hidden');
  });
  // 삭제가 끝난 뒤 공통 준비 화면으로 이동한다. 뒤로가기로 초기화 전 화면을 열지 않는다.
  if(saveTimer)clearTimeout(saveTimer);
  saveTimer=null;
  location.replace('index.html?from=team-reset');
}


/* ═══ DIRECT ENTRY ═══ */
let _dirGrade = 'C';
let _dirGender = '남';
let _dirAge = '40대';
let _directPlayers = [];
let _dirSort = 'name'; // 'name' | 'level'
let _rsvpSyncingImportedPlayers = false;

function _teamEnsureMemberId(player){
  if(!player)return '';
  if(!player.memberId){
    player.memberId=_rsvpMemberId({name:player.name||'',club:player.club||''});
  }
  return String(player.memberId||'');
}

function _teamNormalizeOfficial(value){
  if(!value)return {memberId:'',name:''};
  if(typeof value==='string')return {memberId:'',name:value};
  return {memberId:String(value.memberId||value.id||''),name:String(value.name||'')};
}

function _teamNormalizeTemporaryOperators(raw){
  const list=Array.isArray(raw)?raw:(raw&&typeof raw==='object'?Object.values(raw):[]);
  const seen=new Set();
  const out=[];
  list.forEach(value=>{
    const operator=_teamNormalizeOfficial(value);
    const key=operator.memberId?`id:${operator.memberId}`:`name:${operator.name}`;
    if((!operator.memberId&&!operator.name)||seen.has(key)||out.length>=TEAM_TEMPORARY_OPERATOR_MAX)return;
    seen.add(key);
    out.push(operator);
  });
  return out;
}

function _teamResolveTemporaryOperators(players=_directPlayers){
  const list=(players||[]).filter(p=>p&&p.name);
  list.forEach(_teamEnsureMemberId);
  const resolved=[];
  _teamNormalizeTemporaryOperators(temporaryOperators).forEach(operator=>{
    const found=operator.memberId
      ?list.find(p=>_teamEnsureMemberId(p)===operator.memberId)||null
      :null;
    if(!found||found.isGuest||found.isClubOfficial)return;
    if(resolved.some(p=>_teamEnsureMemberId(p)===_teamEnsureMemberId(found)))return;
    resolved.push(found);
  });
  temporaryOperators=resolved.slice(0,TEAM_TEMPORARY_OPERATOR_MAX).map(p=>({
    memberId:_teamEnsureMemberId(p),
    name:p.name
  }));
  return resolved;
}

async function setTeamTemporaryOperator(memberId,enabled){
  if(_teamTemporaryOperatorBusy)return false;
  if(_teamFinishedAt){
    alert('새 운동에서 운영진을 지정해 주세요.');
    return false;
  }
  _teamResolveTemporaryOperators();
  const next=String(memberId||'');
  const player=_directPlayers.find(p=>_teamEnsureMemberId(p)===next);
  if(!player||player.isGuest)return false;
  if(player.isClubOfficial){
    alert('클럽 임원은 이미 모든 경기 승패를 입력할 수 있습니다.');
    return false;
  }
  const exists=temporaryOperators.some(operator=>operator.memberId===next);
  if(!!enabled===exists)return true;
  if(enabled&&temporaryOperators.length>=TEAM_TEMPORARY_OPERATOR_MAX){
    alert(`운영진은 최대 ${TEAM_TEMPORARY_OPERATOR_MAX}명까지 지정할 수 있습니다.`);
    return false;
  }
  const previous=temporaryOperators.map(operator=>({...operator}));
  if(enabled){
    temporaryOperators.push({memberId:next,name:player.name});
  }else{
    temporaryOperators=temporaryOperators.filter(operator=>operator.memberId!==next);
  }
  _teamResolveTemporaryOperators();
  _teamTemporaryOperatorBusy=true;
  renderTeamTemporaryOperatorPanel();
  try{
    if(!_liveOn){saveState();return true;}
    if(!_fbDb&&!_fbInit())throw new Error('실시간 서버에 연결하지 못했습니다.');
    const state=_buildLiveState();
    if(currentSettings.teamMode){
      if(!await _teamPublishCurrent(_fbDb.ref('live/'+_liveId),state,true))throw Error('팀전이 변경되었습니다.');
    }else{
      await _fbDb.ref('live/'+_liveId).update({
        officials:state.officials,
        members:state.members,
        updatedAt:Date.now()
      });
    }
    _teamSyncMatchModeSession();
    return true;
  }catch(error){
    temporaryOperators=previous;
    alert('운영진 변경을 저장하지 못했습니다. 네트워크를 확인한 뒤 다시 시도해 주세요.');
    return false;
  }finally{
    _teamTemporaryOperatorBusy=false;
    renderTeamTemporaryOperatorPanel();
  }
}

function grantTeamTemporaryOperator(){
  const memberId=document.getElementById('teamTemporaryOperatorSelect')?.value||'';
  if(!memberId){
    alert('운영을 도와줄 회원을 선택해 주세요.');
    return false;
  }
  return setTeamTemporaryOperator(memberId,true);
}

function openTeamOperatorDialog(){
  if(globalThis.MintonVault?.share?.())return;
  if(_teamFinishedAt||!_directPlayers.length)return;
  renderTeamTemporaryOperatorPanel();
  const dialog=document.getElementById('teamOperatorDialog');
  if(dialog&&!dialog.open)dialog.showModal();
}
function renderTeamTemporaryOperatorPanel(){
  const panel=document.getElementById('teamTemporaryOperatorPanel');
  if(!panel)return;
  const players=(_directPlayers||[]).filter(p=>p&&p.name);
  players.forEach(_teamEnsureMemberId);
  _teamResolveTemporaryOperators(players);
  const opener=document.getElementById('teamOperatorOpenBtn');
  if(opener){
    opener.classList.toggle('hidden',!players.length||!!_teamFinishedAt);
    const label=opener.querySelector('span');
    if(label)label.textContent=`운영진${temporaryOperators.length?' '+temporaryOperators.length+'명':''}`;
  }
  if(!players.length||_teamFinishedAt){
    const dialog=document.getElementById('teamOperatorDialog');
    if(dialog?.open)dialog.close();
    panel.classList.add('hidden');
    panel.innerHTML='';
    return;
  }
  panel.classList.remove('hidden');
  const activeIds=new Set(temporaryOperators.map(operator=>operator.memberId));
  const candidates=players
    .filter(p=>!p.isGuest&&!p.isClubOfficial&&!activeIds.has(_teamEnsureMemberId(p)))
    .sort((a,b)=>a.name.localeCompare(b.name,'ko'));
  const options=candidates.map(p=>`<option value="${esc(_teamEnsureMemberId(p))}">${esc(p.name)}</option>`).join('');
  const disabled=_teamTemporaryOperatorBusy?'disabled':'';
  const chips=temporaryOperators.map(operator=>`<span class="team-temporary-operator-chip">
    <b>${esc(operator.name)}</b>
    <button type="button" ${disabled} onclick="setTeamTemporaryOperator('${esc(operator.memberId)}',false)" aria-label="${esc(operator.name)} 운영진 해제">해제</button>
  </span>`).join('');
  const officialCount=players.filter(p=>p.isClubOfficial).length;
  panel.innerHTML=`<div class="team-temporary-operator-head">
      <div><b>운영진</b><small>${officialCount?`클럽 임원 ${officialCount}명은 자동 권한 · `:''}${_liveOn?'이번 운동에서 승패 입력':'운동 시작 시 권한 적용'}</small></div>
      <span>${temporaryOperators.length}/${TEAM_TEMPORARY_OPERATOR_MAX}명</span>
    </div>
    ${chips?`<div class="team-temporary-operator-list">${chips}</div>`:''}
    <div class="team-temporary-operator-add">
      <select id="teamTemporaryOperatorSelect" ${disabled||!options||temporaryOperators.length>=TEAM_TEMPORARY_OPERATOR_MAX?'disabled':''} aria-label="자유대진 운영진 선택">
        <option value="">회원 선택</option>${options}
      </select>
      <button type="button" ${disabled||!options||temporaryOperators.length>=TEAM_TEMPORARY_OPERATOR_MAX?'disabled':''} onclick="grantTeamTemporaryOperator()">지정</button>
    </div>`;
}

function setDirSort(mode){
  _dirSort = mode==='level'?'level':'name';
  ['name','level'].forEach(m=>{
    const btn=document.getElementById('dsb-'+m);
    if(btn) btn.classList.toggle('active', m===_dirSort);
  });
  renderDirectPlayerList();
}

function gradeToLevel(grade,gender){
  const G={'S':7,'A':6,'B':5,'C':4,'D':3,'E':2};
  const g=(grade||'').toUpperCase();
  const isF=gender==='여'||gender==='F';
  if(g in G) return Math.max(1, isF?G[g]-1:G[g]); // 최솟값 1 보장
  return null;
}

function setInputMode(mode){ /* 미사용 — 직접입력 전용 */ }

function selectDirAge(age){
  _dirAge = age;
  document.querySelectorAll('#dirAgeBtns .age-sel-btn').forEach(b=>
    b.classList.toggle('sel', b.dataset.age===age));
}
function selectDirGrade(grade){
  _dirGrade = grade;
  document.querySelectorAll('#dirGradeBtns .lv-sel-btn').forEach(b=>
    b.classList.toggle('sel', b.dataset.grade===grade));
}

function selectDirGender(g){
  _dirGender = g;
  document.querySelectorAll('.gender-sel-btn').forEach(b=>{
    const isThis = b.dataset.gender === g;
    b.classList.remove('sel-m','sel-f');
    if(isThis) b.classList.add(g==='남'?'sel-m':'sel-f');
  });
}

let _isGuest = false;

// 파트너 시스템: [{id:'p1', members:['이름A','이름B'], color:'#...'}]
let _partners = [];
const PARTNER_COLORS = [
  '#ef4444','#3b82f6','#22c55e','#f97316','#a855f7',
  '#ec4899','#14b8a6','#eab308','#6366f1','#64748b'
];

function getPartnerInfo(name){
  const pair = _partners.find(p=>p.members.includes(name));
  return pair || null;
}
function getPartnerOf(name){
  const pair = getPartnerInfo(name);
  if(!pair) return null;
  return pair.members.find(m=>m!==name) || null;
}
function _attachPartnerNames(players){
  if(!Array.isArray(players))return players;
  players.forEach(p=>{
    const pair=getPartnerInfo(p.name);
    if(!pair)return;
    p.partnerName=pair.members.find(m=>m!==p.name)||p.partnerName||null;
    p.partnerId=pair.id||p.partnerId||null;
  });
  return players;
}

function _teamAssignmentHasSplitPartners(){
  if(!teamAssignment)return false;
  const blue=new Set((teamAssignment.blue||[]).map(p=>p.name));
  const white=new Set((teamAssignment.white||[]).map(p=>p.name));
  return _partners.some(pair=>{
    const [a,b]=pair.members;
    return (blue.has(a)&&white.has(b))||(white.has(a)&&blue.has(b));
  });
}

let _partnerSelectMode = false; // 파트너 선택 중인 선수 이름
let _partnerSelectName = null;

function toggleGuestMode(){
  _isGuest = !_isGuest;
  const btn = document.getElementById('guestBtn');
  if(_isGuest){
    btn.classList.add('on');
    btn.title = '게스트 모드 켜짐 — 클릭해서 해제';
    document.getElementById('dirName').placeholder = '게스트 이름 입력';
  } else {
    btn.classList.remove('on');
    btn.title = '게스트로 추가';
    document.getElementById('dirName').placeholder = '이름 입력';
  }
}

function _teamRosterBridge(){
  return typeof window!=='undefined' ? window.KokMatchRosterBridge || null : null;
}
function _teamSaveRosterBridge(){
  const bridge=_teamRosterBridge();
  return bridge?bridge.save('team',_directPlayers):null;
}
function _teamDailyRosterSnapshot(){
  const bridge=_teamRosterBridge();
  return bridge?bridge.load('daily'):{players:[],savedAt:0};
}
function _teamParticipantHandoffSnapshot(){
  const bridge=_teamRosterBridge();
  return bridge&&typeof bridge.loadHandoff==='function'?bridge.loadHandoff():{players:[],source:'',savedAt:0};
}
function _teamApplyParticipantProfiles(source){
  _directPlayers=source.map(raw=>{
    const gender=raw.gender==='여'?'여':'남';
    const grade=raw.grade||levelToGrade(raw.level||4,gender)||'C';
    const player={
      memberId:raw.memberId||'',
      name:raw.name,
      grade,
      ...(Number.isFinite(raw.skillRating)?{skillRating:raw.skillRating}:{}),
      level:Number(raw.level)||gradeToLevel(grade,gender)||4,
      gender,
      ageGroup:raw.ageGroup||'40대',
      ...(raw.clubId?{clubId:raw.clubId}:{}),club:raw.club||'',
      isGuest:!!raw.isGuest,
      isClubOfficial:!!raw.isClubOfficial
    };
    _teamEnsureMemberId(player);
    return player;
  });
  _partners=[];
  _partnerSelectMode=false;
  _partnerSelectName=null;
  teamAssignment=null;
  captains={blue:{leader:'',sub:''},white:{leader:'',sub:''}};
  temporaryOperators=[];
  currentParticipants=[];
  currentSettings={};
  _teamParticipantSourceRsvpId=null;
  _lastRsvpImportSummary=null;
  _teamSaveRosterBridge();
  renderDirectPlayerList();
  syncDirectToPaste();
  updateTeamModeBadge();
  rsvpSyncRosterChange();
  renderAutoFlowDashboard();
  closeImportModal();
}
function teamImportDailyRoster(options={}){
  if(isTeamSampleMode()){
    alert('샘플 모드에서는 선수 명단을 바꿀 수 없습니다.');
    return;
  }
  if(currentMatches.length||teamAssignment||_liveOn||_liveId||_teamStoredLiveId()||_teamSavedBracketRestoreInfo()){
    alert('대진 또는 팀전가 시작된 뒤에는 선수 명단을 바꿀 수 없습니다.\n필요하면 현재 운영을 종료하고 전체 초기화한 뒤 가져와 주세요.');
    return;
  }
  const snapshot=options.snapshot||_teamDailyRosterSnapshot();
  const source=snapshot.players||[];
  if(!source.length){
    alert('가져올 민턴LIVE 선수 명단이 없습니다.');
    return;
  }
  if(!options.silent&&_directPlayers.length&&!confirm(`현재 팀전 선수 ${_directPlayers.length}명을 지우고\n민턴LIVE 선수 ${source.length}명을 가져올까요?`))return;
  if(!options.silent&&_directPlayers.length)_captureUndoSnapshot('민턴LIVE 선수 명단 가져오기 전');
  _teamApplyParticipantProfiles(source);
  if(!options.silent)alert(`민턴LIVE 선수 ${_directPlayers.length}명을 팀전 명단으로 가져왔습니다.`);
  return true;
}
function teamApplyParticipantHandoff(){
  const params=new URLSearchParams(location.search);
  if(params.get('from')!=='participants'||params.get('source')!=='daily')return false;
  if(currentMatches.length||teamAssignment||_liveOn||_liveId||_teamStoredLiveId())return false;
  const snapshot=_teamParticipantHandoffSnapshot();
  if(snapshot.source!=='daily'||!(snapshot.players||[]).length)return false;
  return !!teamImportDailyRoster({snapshot,silent:true});
}
function addDirectPlayer(){
  const nameEl = document.getElementById('dirName');
  const name = nameEl.value.trim();
  if(!name){ nameEl.focus(); return; }
  if(_directPlayers.some(p=>p.name===name)){
    nameEl.select();
    document.getElementById('teamDirectStatus').textContent='이미 등록된 이름입니다.';
    return;
  }
  const _newLv = gradeToLevel(_dirGrade, _dirGender) ?? 1;
  _directPlayers.push({
    memberId:_rsvpMemberId({name,club:''}),
    name, grade:_dirGrade, level:_newLv, gender:_dirGender, isGuest:_isGuest, ageGroup:_dirAge
  });
  nameEl.value='';
  nameEl.focus();
  _importSelections.delete(name);
  _teamImportDirectAdded=true;
  renderDirectPlayerList();
  renderImportMembers();
  document.getElementById('teamDirectStatus').textContent=name+' 등록 완료';
  syncDirectToPaste();
  rsvpSyncRosterChange();
}

// ── 직접입력 선수 편집 ──
let _editDirIdx = -1;
let _editDirGrade = 'C';
let _editDirGender = '남';
let _editDirAge = '40대';

function openEditDirectPlayer(idx){
  const p = _directPlayers[idx];
  if(!p) return;
  _editDirIdx = idx;
  _editDirGrade = p.grade || 'C';
  _editDirGender = p.gender || '남';
  _editDirAge = p.ageGroup || '40대';
  document.getElementById('editDirectName').value = p.name;
  document.getElementById('editDirErrMsg').textContent = '';
  document.querySelectorAll('#editDirGradeBtns .lv-sel-btn').forEach(b=>b.classList.toggle('sel',b.dataset.grade===_editDirGrade));
  document.querySelectorAll('#editDirGenderBtns .gender-sel-btn').forEach(b=>{
    b.classList.remove('sel-m','sel-f');
    if(b.dataset.gender===_editDirGender) b.classList.add(_editDirGender==='남'?'sel-m':'sel-f');
  });
  document.querySelectorAll('#editDirAgeBtns .age-sel-btn').forEach(b=>b.classList.toggle('sel',b.dataset.age===_editDirAge));
  document.getElementById('editDirectModal').classList.remove('hidden');
  setTimeout(()=>document.getElementById('editDirectName').focus(),120);
}
function closeEditDirectModal(){
  document.getElementById('editDirectModal').classList.add('hidden');
  _editDirIdx = -1;
}
function selectEditDirGrade(grade){
  _editDirGrade=grade;
  document.querySelectorAll('#editDirGradeBtns .lv-sel-btn').forEach(b=>b.classList.toggle('sel',b.dataset.grade===grade));
}
function selectEditDirGender(g){
  _editDirGender=g;
  document.querySelectorAll('#editDirGenderBtns .gender-sel-btn').forEach(b=>{
    b.classList.remove('sel-m','sel-f');
    if(b.dataset.gender===g) b.classList.add(g==='남'?'sel-m':'sel-f');
  });
}
function selectEditDirAge(age){
  _editDirAge=age;
  document.querySelectorAll('#editDirAgeBtns .age-sel-btn').forEach(b=>b.classList.toggle('sel',b.dataset.age===age));
}
function saveEditDirectPlayer(){
  if(_editDirIdx<0) return;
  const previous=_directPlayers[_editDirIdx];
  const name = document.getElementById('editDirectName').value.trim();
  if(name!==previous.name&&globalThis.TeamConstraints&&_teamPinBlocksChange(previous.name))return;
  const errEl = document.getElementById('editDirErrMsg');
  if(!name){ errEl.textContent='이름을 입력해주세요.'; return; }
  const sameSkillProfile=previous.grade===_editDirGrade&&previous.gender===_editDirGender;
  const newLevel = Number.isFinite(previous.skillRating)?rosterSkillLevel({...previous,grade:_editDirGrade,gender:_editDirGender,ageGroup:_editDirAge}):
    sameSkillProfile&&previous.level!=null&&Number.isFinite(Number(previous.level))?Number(previous.level):(gradeToLevel(_editDirGrade, _editDirGender) ?? 1);
  _directPlayers[_editDirIdx] = {
    ...previous,
    name, grade:_editDirGrade, level:newLevel,
    ...(sameSkillProfile?{}:{skillStep:0}),
    gender:_editDirGender, ageGroup:_editDirAge
  };
  _teamEnsureMemberId(_directPlayers[_editDirIdx]);
  temporaryOperators=temporaryOperators.map(operator=>
    operator.memberId===_directPlayers[_editDirIdx].memberId||(!operator.memberId&&operator.name===previous.name)
      ?{memberId:_directPlayers[_editDirIdx].memberId,name}
      :operator
  );
  closeEditDirectModal();
  renderDirectPlayerList();
  syncDirectToPaste();
  saveState();
  if(_liveOn)pushLiveState();
  rsvpSyncRosterChange();
}

function removeDirectPlayer(idx){
  if(globalThis.TeamConstraints&&_teamPinBlocksChange(_directPlayers[idx]?.name))return;
  _captureUndoSnapshot('선수 삭제: '+(_directPlayers[idx]?.name||''));
  const removed=_directPlayers[idx];
  _directPlayers.splice(idx,1);
  if(removed)temporaryOperators=temporaryOperators.filter(operator=>
    operator.memberId!==removed.memberId&&operator.name!==removed.name
  );
  renderDirectPlayerList();
  syncDirectToPaste();
  if(currentMatches.length)saveState();
  if(_liveOn)pushLiveState();
  rsvpSyncRosterChange();
}

function _renderRsvpImportSummary(){
  const box=document.getElementById('rsvpImportSummary');
  if(!box)return;
  const s=_lastRsvpImportSummary;
  if(!s){
    box.classList.add('hidden');
    box.innerHTML='';
    return;
  }
  const activeNames=new Set(_directPlayers.map(p=>p.name));
  const guestCount=_directPlayers.filter(p=>p.isGuest).length;
  const memberCount=Math.max(0,_directPlayers.length-guestCount);
  const partnerCount=_partners.filter(pair=>pair.members.every(n=>activeNames.has(n))).length;
  const chips=[
    ['참가',`${memberCount}명`],
    ['제외',`${s.late||0}명`],
    ['게스트',`${guestCount}명`],
    ['P',`${partnerCount}쌍`]
  ];
  box.classList.remove('hidden');
  box.innerHTML=`<div class="rsvp-import-summary-title">참가자 불러오기 완료</div>
    <div class="rsvp-import-summary-chips">
      ${chips.map(([label,value])=>`<span><b>${esc(value)}</b>${esc(label)}</span>`).join('')}
    </div>
    <div class="rsvp-import-summary-next">다음: 참가자 확인 후 청/홍팀 배정</div>`;
}

function _rsvpSyncImportedPlayersFromRoster(){
  if(_rsvpSyncingImportedPlayers)return false;
  if(!_directPlayers.length)return false;
  const hasBracket=!!currentMatches.length;
  const clubs=_rsvpClubs();
  const selected=_rsvpSelectedSource();
  const selectedClub=selected&&selected!==RSVP_DIRECT_VALUE?clubs.find(c=>c.id===selected):null;
  if(!clubs.length)return false;
  _rsvpSyncingImportedPlayers=true;
  try{
    let changed=false;
    let competitiveChanged=false;
    const renamed=new Map();
    _directPlayers=_directPlayers.map(p=>{
      if(!p||p.isGuest)return p;
      const roster=_teamRosterBridge()?.resolveMember(clubs,p,selectedClub?.id||'',_rsvpMemberId);
      if(!roster||p.memberId&&roster.memberId&&p.memberId!==roster.memberId&&p.memberId!==_rsvpMemberId(p))return p;
      const gender=roster.gender||p.gender||'남';
      const grade=roster.grade||p.grade||levelToGrade(p.level||4,gender)||'C';
      const linked=clubs.find(c=>c.id===roster.clubId);
      const original=linked?.members?.find(m=>m.name===roster.name);
      const keepRating=!Number.isFinite(roster.skillRating)&&Number.isFinite(p.skillRating)
        &&!globalThis.KokSkillBatch?.currentSource(linked,original)?.undone;
      const level=keepRating?rosterSkillLevel({...p,gender,ageGroup:roster.ageGroup||p.ageGroup}):
        roster.level??gradeToLevel(grade,gender)??p.level??4;
      const next={
        ...p,
        skillRating:keepRating?p.skillRating:Number.isFinite(roster.skillRating)?roster.skillRating:null,
        ...(roster.clubId?{clubId:roster.clubId}:{}),memberId:roster.memberId,
        name:hasBracket?p.name:(roster.name||p.name),
        grade,
        gender,
        level,
        ageGroup:roster.ageGroup||p.ageGroup||'40대',
        club:roster.club||p.club||'',
        isClubOfficial:!!roster.isClubOfficial
      };
      ['memberId','clubId','name','grade','gender','level','skillRating','ageGroup','club','isClubOfficial'].forEach(key=>{
        if(String(next[key]??'')!==String(p[key]??'')){
          changed=true;
          if(['name','grade','gender','level','skillRating','ageGroup'].includes(key))competitiveChanged=true;
        }
      });
      if(!hasBracket&&next.name!==p.name)renamed.set(p.name,next.name);
      return next;
    });
    if(!changed)return false;
    if(renamed.size){
      _partners=_partners.map(pair=>({
        ...pair,
        members:pair.members.map(name=>renamed.get(name)||name)
      }));
    }
    if(hasBracket){
      const synced=_teamSyncGeneratedProfilesFromDirectPlayers();
      if(teamAssignment)renderTeamList();
      if(currentMatches.length){
        renderResults(currentMatches,currentParticipants,currentSettings);
        if(Object.keys(winOverride).some(k=>winOverride[k]))updateScores();
      }
      if(competitiveChanged&&!synced)showWarn('명부의 새 실력점수는 다음 팀·대진 생성에 반영됩니다. 현재 대진은 생성 당시 점수를 유지합니다.');
      else if(competitiveChanged)showWarn(currentSettings?.teamMode
        ?'명부의 급수 수정이 현재 팀 목록과 대진표에 반영됐습니다. 이미 생성된 대진 조합은 이전 실력값으로 만든 것이므로, 운영 전이면 대진표 생성을 눌러 새 대진을 다시 만드는 것을 권장합니다.'
        :'명부의 급수 수정이 현재 자유 대진표에 반영됐습니다. 기존 조합은 이전 실력값으로 만든 것이므로, 운영 전이면 대진표 생성을 눌러 새 대진을 다시 만드는 것을 권장합니다.');
      if(synced)scheduleSave();
    }else if(teamAssignment){
      teamAssignment=null;
    }
    syncDirectToPaste();
    updateTeamModeBadge();
    scheduleSave();
    if(_liveOn)pushLiveState();
    return true;
  }finally{
    _rsvpSyncingImportedPlayers=false;
  }
}

function renderDirectPlayerList(){
  _rsvpSyncImportedPlayersFromRoster();
  const list = document.getElementById('directPlayerList');
  const bar  = document.getElementById('dirCountBar');
  const sortBar = document.getElementById('dirSortBar');
  const partnerHint = document.getElementById('partnerHint');
  _renderRsvpImportSummary();
  const syncPartnerHint=()=>{
    if(!partnerHint)return;
    const activeNames=new Set(_directPlayers.map(p=>p.name));
    const activePairs=_partners.filter(pair=>pair.members.every(n=>activeNames.has(n)));
    if(!activePairs.length){
      partnerHint.classList.remove('show');
      partnerHint.innerHTML='';
      return;
    }
    const pairText=activePairs.map(pair=>pair.members.map(esc).join('·')).join(', ');
    partnerHint.innerHTML=`P 파트너 ${activePairs.length}쌍: ${pairText}<br>대진 생성 시 같은 편으로 고정 배정됩니다. 강한 조건이라 점수가 조금 낮아져도 정상일 수 있습니다.`;
    partnerHint.classList.add('show');
  };
  if(!_directPlayers.length){
    list.innerHTML = '<div class="dir-empty">아직 추가된 선수가 없습니다</div>';
    bar.className = 'dir-count-bar';
    if(sortBar) sortBar.style.display='none';
    if(partnerHint){partnerHint.classList.remove('show');partnerHint.innerHTML='';}
    renderTeamTemporaryOperatorPanel();
    if(typeof renderAutoFlowDashboard==='function')renderAutoFlowDashboard();
    return;
  }
  bar.textContent = `✓ ${_directPlayers.length}명 등록됨`;
  bar.className = 'dir-count-bar show';
  if(sortBar) sortBar.style.display='flex';
  syncPartnerHint();

  // 정렬: 원본 인덱스 보존해서 삭제 시 정확하게 처리
  const indexed = _directPlayers.map((p,i)=>({...p, _origIdx:i}));
  if(_dirSort==='name'){
    indexed.sort((a,b)=>a.name.localeCompare(b.name,'ko'));
  } else if(_dirSort==='level'){
    indexed.sort((a,b)=>effLevel(b)-effLevel(a) || a.name.localeCompare(b.name,'ko'));
  }
  const LV_COLOR={7:'lv6',6:'lv6',5:'lv5',4:'lv4',3:'lv3',2:'lv2',1:'lv1',0:'lv1'};
  list.innerHTML = indexed.map((p)=>{
    const pair=getPartnerInfo(p.name);
    const pBadge=pair?`<span class="partner-badge" style="background:${pair.color}" title="파트너: ${getPartnerOf(p.name)}" onclick="removePartner('${esc(p.name)}')">P</span>`:'';
    const gBadge=p.isGuest?'<span class="guest-badge">G</span>':'';
    const officialBadge=p.isClubOfficial?'<span class="club-official-badge">임원</span>':'';
    const isSelecting=_partnerSelectName===p.name;
    const isTarget=_partnerSelectMode&&_partnerSelectName!==p.name&&!pair&&!getPartnerInfo(_partnerSelectName)?.members.includes(p.name);
    const itemCls=`dir-player-item${isSelecting?' partner-selecting':isTarget?' partner-target':''}`;
    const pBtn=pair
      ?`<button class="dpi-partner-btn" onclick="removePartner('${esc(p.name)}')" title="파트너 해제">P✕</button>`
      :_partnerSelectName===p.name
        ?`<button class="dpi-partner-btn" style="border-color:#ef4444;color:#ef4444;" onclick="cancelPartnerSelect()">취소</button>`
        :_partnerSelectMode&&!pair
          ?`<button class="dpi-partner-btn" style="border-color:#22c55e;color:#22c55e;" onclick="confirmPartner('${esc(p.name)}')">P선택</button>`
          :!pair?`<button class="dpi-partner-btn" onclick="startPartnerSelect('${esc(p.name)}')">P+</button>`:'';
    const ageBadge=p.ageGroup?`<span class="age-badge">${p.ageGroup}</span>`:`<span class="age-badge">40대</span>`;
    return `<div class="${itemCls}" id="dpi-${p._origIdx}">
      <span class="dpi-name">${esc(p.name)}${gBadge}${officialBadge}${pBadge}${ageBadge}</span>
      <span class="dpi-meta">
        <span class="lv-badge ${LV_COLOR[p.level]||'lv3'}">${p.grade||LV_LABEL[p.level]||'?'}</span>
        ${p.gender}</span>
      ${pBtn}
      <button class="dpi-edit" onclick="openEditDirectPlayer(${p._origIdx})" title="편집" style="background:none;border:none;cursor:pointer;color:var(--dim);font-size:.8rem;padding:4px 6px;">✏️</button>
      <button class="dpi-del" onclick="removeDirectPlayer(${p._origIdx})">✕</button>
    </div>`;
  }).join('');
  renderTeamTemporaryOperatorPanel();
  if(typeof renderAutoFlowDashboard==='function')renderAutoFlowDashboard();
}

function renderDirectPlayerListStable(anchorName){
  const scroller = document.scrollingElement || document.documentElement;
  const beforeY = scroller ? scroller.scrollTop : window.scrollY;
  renderDirectPlayerList();
  const section = document.getElementById('sec-players');
  if(section && section.tagName==='DETAILS') section.open = true;
  requestAnimationFrame(()=>{
    const currentSection = document.getElementById('sec-players');
    if(currentSection && currentSection.tagName==='DETAILS') currentSection.open = true;
    if(scroller) scroller.scrollTop = beforeY;
    else window.scrollTo(0,beforeY);
    if(anchorName){
      const rows = [...document.querySelectorAll('.dir-player-item')];
      const target = rows.find(el=>el.textContent.includes(anchorName));
      if(target){
        const rect = target.getBoundingClientRect();
        if(rect.top<90 || rect.bottom>window.innerHeight-120){
          target.scrollIntoView({block:'center'});
        }
      }
    }
  });
}

function startPartnerSelect(name){
  _partnerSelectMode = true;
  _partnerSelectName = name;
  renderDirectPlayerListStable(name);
}
function cancelPartnerSelect(){
  const anchor = _partnerSelectName;
  _partnerSelectMode = false;
  _partnerSelectName = null;
  renderDirectPlayerListStable(anchor);
}
function confirmPartner(targetName){
  const srcName = _partnerSelectName;
  if(!srcName || srcName===targetName) return;
  // 이미 파트너 있으면 불가
  if(getPartnerInfo(srcName)||getPartnerInfo(targetName)){
    alert('이미 파트너가 있습니다. 기존 파트너를 먼저 해제해주세요.');
    cancelPartnerSelect(); return;
  }
  const colorIdx = _partners.length % PARTNER_COLORS.length;
  _partners.push({id:'p'+(Date.now()), members:[srcName, targetName], color:PARTNER_COLORS[colorIdx]});
  _partnerSelectMode = false;
  _partnerSelectName = null;
  saveState();
  rsvpSyncRosterChange();
  renderDirectPlayerListStable(targetName);
}
function removePartner(name){
  _partners = _partners.filter(p=>!p.members.includes(name));
  saveState();
  rsvpSyncRosterChange();
  renderDirectPlayerListStable(name);
}

function syncDirectToPaste(){ /* 미사용 */ }


/* ═══ TEAM RSVP LINK ═══ */
const RSVP_KEY='kokmatch_team_rsvp_id';
const RSVP_TITLE_KEY='kokmatch_team_rsvp_title';
const RSVP_TITLE_AUTO_KEY='kokmatch_team_rsvp_title_auto';
const RSVP_CLUB_KEY='kokmatch_team_rsvp_club_id';
const RSVP_CREATED_KEY='kokmatch_team_rsvp_created_at';
const RSVP_HISTORY_KEY='kokmatch_team_rsvp_history';
const RSVP_DIRECT_VALUE='__direct__';
const TEAM_SAMPLE_CLUB_ID='sample_mir_club';
let _rsvpId=null;
let _rsvpCreatedAt=null;
let _rsvpListening=false;
let _rsvpListenPath='';
let _rsvpResponses={};
let _rsvpSyncTimer=null;
let _rsvpRosterRefreshLock=false;
let _rsvpAdminSort='status';
let _rsvpAdminQuery='';
let _rsvpAdminPanelOpen=false;
let _teamParticipantSourceRsvpId=null;
let _autoFlowRendering=false;
let _lastRsvpImportSummary=null;
function isTeamSampleMode(){
  const v=new URLSearchParams(location.search).get('sample');
  return v==='1'||v==='team';
}

function _rsvpShortDate(ts){
  const d=ts?new Date(ts):new Date();
  const mm=String(d.getMonth()+1).padStart(2,'0');
  const dd=String(d.getDate()).padStart(2,'0');
  return `${mm}.${dd}`;
}
function _rsvpCleanLabel(label){
  const s=String(label||'').trim();
  if(!s||s==='클럽 미선택')return '팀전';
  return s.replace(/\s*명부$/,'').trim()||'팀전';
}
function _rsvpDefaultTitle(ts){
  const day=_rsvpShortDate(ts||_rsvpCreatedAt||Date.now());
  return `팀전 ${day}`;
}
function _rsvpLegacyClubTitle(ts){
  const base=_rsvpCleanLabel(_rsvpSelectedLabel());
  const day=_rsvpShortDate(ts||_rsvpCreatedAt||Date.now());
  return base==='팀전'?`팀전 ${day}`:`${base} 팀전 ${day}`;
}
function _rsvpIsAutoTitle(current,prevAuto){
  const s=String(current||'').trim();
  if(!s)return true;
  if(prevAuto&&s===prevAuto)return true;
  if(s==='팀전'||/^\d{1,2}월\s*팀전$/.test(s))return true;
  const created=_rsvpCreatedAt||Date.now();
  if(s===_rsvpLegacyClubTitle(created))return true;
  const selected=_rsvpCleanLabel(_rsvpSelectedLabel());
  const escaped=selected.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  return !!selected&&selected!=='팀전'&&new RegExp(`^${escaped}\\s+팀전\\s+\\d{2}\\.\\d{2}$`).test(s);
}
function _rsvpApplyAutoTitle(force){
  const el=document.getElementById('rsvpTitle');
  const current=(el&&el.value.trim())||localStorage.getItem(RSVP_TITLE_KEY)||'';
  const prevAuto=localStorage.getItem(RSVP_TITLE_AUTO_KEY)||'';
  if(force||_rsvpIsAutoTitle(current,prevAuto)){
    const title=_rsvpDefaultTitle(_rsvpCreatedAt||Date.now());
    if(el)el.value=title;
    localStorage.setItem(RSVP_TITLE_KEY,title);
    localStorage.setItem(RSVP_TITLE_AUTO_KEY,title);
    return title;
  }
  return current;
}
function _rsvpTitle(){
  const el=document.getElementById('rsvpTitle');
  return (el&&el.value.trim())||localStorage.getItem(RSVP_TITLE_KEY)||_rsvpDefaultTitle();
}
function _rsvpGuestLimit(){
  return null;
}
function _rsvpGenId(){
  const c='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s='T';
  for(let i=0;i<7;i++)s+=c[Math.floor(Math.random()*c.length)];
  return s;
}
function _rsvpPath(){
  return _rsvpId?'live/rsvp_'+_rsvpId:'';
}
function _rsvpUrl(){
  if(!_rsvpId)return '';
  return _rsvpUrlFor(_rsvpId);
}
function _rsvpUrlFor(id){
  if(!id)return '';
  const base=location.origin+location.pathname.replace(/[^/]*$/,'');
  return base+'rsvp.html?id='+id;
}
function _liveUrl(){
  if(!_liveId)return '';
  const base=location.origin+location.pathname.replace(/[^/]*$/,'');
  return base+'view.html?id='+_liveId;
}
function _currentBracketRsvpId(){
  return (currentSettings&&currentSettings.rsvpId)||_teamParticipantSourceRsvpId||null;
}
function _rsvpOwnsCurrentEvent(){
  return !!(_rsvpId && currentMatches.length && _currentBracketRsvpId()===_rsvpId);
}
function _rsvpHistoryItem(id){
  if(!id)return null;
  return _rsvpHistoryList().find(x=>x&&x.id===id)||null;
}
function _rsvpActivateEventId(id,{restoreMeta=true,resetMissingMeta=false}={}){
  if(!id)return false;
  const changed=_rsvpId!==id;
  const item=restoreMeta?_rsvpHistoryItem(id):null;
  _rsvpId=id;
  localStorage.setItem(RSVP_KEY,_rsvpId);
  _rsvpCreatedAt=(item&&item.createdAt)||((changed&&resetMissingMeta)?Date.now():(_rsvpCreatedAt||Date.now()));
  localStorage.setItem(RSVP_CREATED_KEY,String(_rsvpCreatedAt));
  const titleEl=document.getElementById('rsvpTitle');
  if(item&&item.title){
    localStorage.setItem(RSVP_TITLE_KEY,item.title);
    if(item.defaultTitle)localStorage.setItem(RSVP_TITLE_AUTO_KEY,item.defaultTitle);
    if(titleEl)titleEl.value=item.title;
  }else if(resetMissingMeta||changed){
    const savedTitle=currentSettings?.rsvpTitle||'';
    const nextTitle=savedTitle||_rsvpDefaultTitle(_rsvpCreatedAt||Date.now());
    localStorage.setItem(RSVP_TITLE_KEY,nextTitle);
    localStorage.setItem(RSVP_TITLE_AUTO_KEY,nextTitle);
    if(titleEl)titleEl.value=nextTitle;
  }
  if(item&&item.source==='directPlayers')localStorage.setItem(RSVP_CLUB_KEY,RSVP_DIRECT_VALUE);
  else if(item&&item.clubId)localStorage.setItem(RSVP_CLUB_KEY,item.clubId);
  else if(currentSettings?.rsvpClubId)localStorage.setItem(RSVP_CLUB_KEY,currentSettings.rsvpClubId);
  return changed;
}
function _rsvpEnsureCurrentEventLink({silent=true,createIfMissing=false}={}){
  if(globalThis.MintonVault?.owns?.())return false;
  if(!currentMatches.length)return false;
  let ownerId=_currentBracketRsvpId();
  if(!ownerId&&createIfMissing){
    ownerId=_rsvpGenId();
    _rsvpCreatedAt=Date.now();
    _teamParticipantSourceRsvpId=ownerId;
    currentSettings=currentSettings||{};
    currentSettings.rsvpId=ownerId;
    currentSettings.rsvpTitle=_rsvpDefaultTitle(_rsvpCreatedAt);
    currentSettings.rsvpClubId=_rsvpSelectedSource();
  }
  if(!ownerId)return false;
  if(_teamParticipantSourceRsvpId!==ownerId)_teamParticipantSourceRsvpId=ownerId;
  if(currentSettings&&currentSettings.rsvpId!==ownerId)currentSettings.rsvpId=ownerId;
  const changed=_rsvpActivateEventId(ownerId,{restoreMeta:true,resetMissingMeta:!_rsvpHistoryItem(ownerId)});
  if(changed&&_fbDb)rsvpStartListener();
  if(changed&&!silent)alert('현재 대진의 팀전 링크로 전환했습니다.');
  return changed;
}
function _rsvpEventPayload(){
  const roundCount=currentMatches.length?Math.max(...currentMatches.map(m=>m.round||0)):0;
  const ownsEvent=_rsvpOwnsCurrentEvent();
  const liveActive=!!(ownsEvent&&_liveOn&&_liveId);
  return {
    matchMode:currentSettings?.teamMode===false?'free':(_teamUsesFixedTeams()?'team':'free'),
    phase:liveActive?'live':(ownsEvent?'bracket':'rsvp'),
    bracketReady:!!ownsEvent,
    matchCount:ownsEvent?(currentMatches.length||0):0,
    roundCount:ownsEvent?roundCount:0,
    liveId:liveActive?_liveId:null,
    liveUrl:liveActive?_liveUrl():null,
    matchStartedAt:liveActive?(_liveMatchStartedAt||null):null,
    expiresAt:liveActive&&_liveMatchStartedAt?(_liveMatchStartedAt+LIVE_TTL_MS):null,
    eventUpdatedAt:Date.now()
  };
}
async function rsvpPushEventState(){
  if(globalThis.MintonVault?.owns?.())return null;
  if(currentMatches.length){
    _rsvpEnsureCurrentEventLink({silent:true});
    if(!_currentBracketRsvpId()||_rsvpId!==_currentBracketRsvpId())return null;
  }
  if(!_rsvpId||!_fbDb)return null;
  try{
    const payload=_rsvpEventPayload();
    await _fbDb.ref(_rsvpPath()).update({kind:'tournamentRsvp',updatedAt:Date.now()});
    await _fbDb.ref(_rsvpPath()+'/session').update(payload);
    return payload;
  }catch(e){return null;}
}
function _rsvpHash(str){
  let h=2166136261;
  for(let i=0;i<str.length;i++){
    h^=str.charCodeAt(i);
    h+=(h<<1)+(h<<4)+(h<<7)+(h<<8)+(h<<24);
  }
  return (h>>>0).toString(36);
}
function _rsvpMemberId(m){
  return 'm_'+_rsvpHash(`${m.club||''}|${m.name||''}`);
}
function _rsvpNameKey(name){
  return String(name||'').replace(/\s+/g,'').toLowerCase();
}
function _rsvpRefreshRostersFromStorage(){
  if(_rsvpRosterRefreshLock)return;
  if(typeof loadRosters!=='function')return;
  try{
    _rsvpRosterRefreshLock=true;
    loadRosters();
  }catch(e){
  }finally{
    _rsvpRosterRefreshLock=false;
  }
}
function _rsvpClubs(includeWithdrawn=false){
  const sampleMode=isTeamSampleMode();
  if(!sampleMode)_rsvpRefreshRostersFromStorage();
  const clubs=(rosters.clubs||[])
    .map(club=>({...club,members:(club.members||[]).filter(m=>includeWithdrawn||m.membershipStatus!=='withdrawn')}))
    .filter(club=>club.members.length);
  if(!sampleMode)return clubs;
  const sample=_teamSampleRoster();
  return [sample,...clubs.filter(c=>c.id!==sample.id)];
}
function _rsvpSelectedSource(){
  const clubs=_rsvpClubs();
  const saved=localStorage.getItem(RSVP_CLUB_KEY)||'';
  if(isTeamSampleMode()){
    if(clubs.some(c=>c.id===saved))return saved;
    if(clubs.some(c=>c.id===TEAM_SAMPLE_CLUB_ID))return TEAM_SAMPLE_CLUB_ID;
    return RSVP_DIRECT_VALUE;
  }
  if(saved===RSVP_DIRECT_VALUE&&_directPlayers.length)return RSVP_DIRECT_VALUE;
  if(clubs.some(c=>c.id===saved))return saved;
  if(!clubs.length&&_directPlayers.length)return RSVP_DIRECT_VALUE;
  return '';
}
function _rsvpSelectedLabel(){
  const src=_rsvpSelectedSource();
  if(src===RSVP_DIRECT_VALUE)return '현재 참가자 입력';
  const club=_rsvpClubs().find(c=>c.id===src);
  return club?club.name:'클럽 미선택';
}
function _rsvpSelectedDisplayLabel(){
  const src=_rsvpSelectedSource();
  if(src===RSVP_DIRECT_VALUE)return `오늘 팀전 명단 (${_directPlayers.length}명)`;
  const club=_rsvpClubs().find(c=>c.id===src);
  return club?`오늘 팀전 명부 (${(club.members||[]).length}명)`:'명부 선택';
}
function _rsvpSelectedSourceNote(){
  const src=_rsvpSelectedSource();
  if(src===RSVP_DIRECT_VALUE)return _directPlayers.length?`출처: 현재 참가자 입력 · ${_directPlayers.length}명`:'';
  const club=_rsvpClubs().find(c=>c.id===src);
  return club?`출처: ${club.name} 명부 · ${(club.members||[]).length}명`:'';
}
function _rsvpNeedsClubSelection(){
  return !_rsvpSelectedSource()&&_rsvpClubs().length>1;
}
function rsvpRenderClubSelect(){
  const sel=document.getElementById('rsvpClubSelect');
  if(!sel)return;
  const note=document.getElementById('rsvpSelectedSourceNote');
  const clubs=_rsvpClubs();
  const src=_rsvpSelectedSource();
  const opts=[];
  if(src){
    opts.push(`<option value="${esc(src)}">${esc(_rsvpSelectedDisplayLabel())}</option>`);
    const otherClubs=clubs.filter(c=>c.id!==src);
    if(otherClubs.length)opts.push('<option value="" disabled>다른 명부 선택</option>');
    otherClubs.forEach(c=>opts.push(`<option value="${esc(c.id)}">${esc(c.name)} 명부 (${(c.members||[]).length}명)</option>`));
    if(src!==RSVP_DIRECT_VALUE&&_directPlayers.length)opts.push(`<option value="${RSVP_DIRECT_VALUE}">현재 참가자 입력 (${_directPlayers.length}명)</option>`);
  }else{
    opts.push(`<option value="">${clubs.length?'단톡방에 보낼 명부 선택':'현재 주소에 저장된 클럽 명부 없음'}</option>`);
    clubs.forEach(c=>opts.push(`<option value="${esc(c.id)}">${esc(c.name)} 명부 (${(c.members||[]).length}명)</option>`));
    if(_directPlayers.length)opts.push(`<option value="${RSVP_DIRECT_VALUE}">현재 참가자 입력 (${_directPlayers.length}명)</option>`);
  }
  sel.innerHTML=opts.join('');
  sel.value=src;
  if(note){
    const text=_rsvpSelectedSourceNote();
    note.textContent=text;
    note.classList.toggle('hidden',!text);
  }
}
async function rsvpSetClub(value){
  if(value)localStorage.setItem(RSVP_CLUB_KEY,value);
  else localStorage.removeItem(RSVP_CLUB_KEY);
  if(value&&(!_rsvpId||!localStorage.getItem(RSVP_TITLE_KEY))){
    _rsvpApplyAutoTitle(true);
  }else{
    _rsvpApplyAutoTitle(false);
  }
  rsvpRender();
  if(value&&_rsvpId&&_rsvpSessionMembers().length)rsvpPushSession();
}
function _rsvpRosterMembers(){
  const src=_rsvpSelectedSource();
  const map=new Map();
  const selectedClubs=src&&src!==RSVP_DIRECT_VALUE
    ? _rsvpClubs().filter(c=>c.id===src)
    : [];
  selectedClubs.forEach(club=>{
    (club.members||[]).forEach(m=>{
      if(!m||!m.name)return;
      const base={name:m.name,grade:m.grade||'C',...(Number.isFinite(m.skillRating)?{skillRating:m.skillRating}:{}), level:m.level,gender:m.gender||'남',ageGroup:m.ageGroup||'40대',club:club.name||'',isClubOfficial:!!m.isClubOfficial};
      base.id=_rsvpMemberId(base);
      if(!map.has(base.id))map.set(base.id,base);
    });
  });
  if(src===RSVP_DIRECT_VALUE)_rsvpManagedMembers().forEach(base=>map.set(base.id,base));
  return [...map.values()].sort((a,b)=>a.name.localeCompare(b.name,'ko')||String(a.club||'').localeCompare(String(b.club||''),'ko'));
}
function _rsvpManagedMembers(){
  const map=new Map();
  (_directPlayers||[]).forEach(p=>{
    if(!p||!p.name)return;
    const gender=p.gender||'남';
    const grade=p.grade||levelToGrade(p.level||4,gender)||'C';
    const base={
      name:p.name,grade,gender,ageGroup:p.ageGroup||'40대',...(p.clubId?{clubId:p.clubId}:{}),club:p.club||'',
      isGuest:!!p.isGuest,
      isClubOfficial:!!p.isClubOfficial,
      id:p.memberId||_rsvpMemberId({name:p.name,club:p.club||''}),
      ...(Number.isFinite(p.skillRating)?{skillRating:p.skillRating}:{}), level:p.level
    };
    if(!map.has(base.id))map.set(base.id,base);
  });
  return [...map.values()].sort((a,b)=>a.name.localeCompare(b.name,'ko')||String(a.club||'').localeCompare(String(b.club||''),'ko'));
}
function _rsvpKoreanGender(g){
  return g==='F'||g==='여'?'여':'남';
}
function _rsvpEventMembers(){
  if(!currentMatches.length||!currentParticipants.length)return [];
  const directByName=new Map((_directPlayers||[]).filter(p=>p&&p.name).map(p=>[p.name,p]));
  const map=new Map();
  currentParticipants.forEach(p=>{
    if(!p||!p.name)return;
    const src=directByName.get(p.name)||{};
    const gender=_rsvpKoreanGender(p.gender||src.gender);
    const grade=p.grade||p._grade||src.grade||levelToGrade(p.level||src.level||4,gender)||'C';
    const club=p.club||src.club||'';
    const base={
      id:p.memberId||src.memberId||_rsvpMemberId({name:p.name,club}),
      ...(Number.isFinite(p.skillRating)?{skillRating:p.skillRating}:{}), level:p.level||src.level,
      name:p.name,
      grade,
      gender,
      ageGroup:p.ageGroup||src.ageGroup||(p.addedByOfficial?'':'40대'),
      club,
      isGuest:!!(p.isGuest||src.isGuest),
      isClubOfficial:Object.prototype.hasOwnProperty.call(src,'isClubOfficial')?!!src.isClubOfficial:!!p.isClubOfficial
    };
    if(!map.has(base.id))map.set(base.id,base);
  });
  return [...map.values()].sort((a,b)=>a.name.localeCompare(b.name,'ko')||String(a.club||'').localeCompare(String(b.club||''),'ko'));
}
function _rsvpSessionMembers(){
  const eventMembers=_rsvpEventMembers();
  if(eventMembers.length)return eventMembers;
  return _rsvpManagedMembers();
}
function _rsvpRosterMemberMap(){
  const map=new Map();
  _rsvpSessionMembers().forEach(m=>{
    if(m&&m.id)map.set(m.id,m);
  });
  return map;
}
function _rsvpMergedMemberProfile(memberId,fallback={},rosterMap=null){
  const roster=memberId?(rosterMap||_rsvpRosterMemberMap()).get(memberId):null;
  const base=roster||{};
  const gender=base.gender||fallback.gender||'남';
  const fallbackLevel=Number.isFinite(+fallback.level)?+fallback.level:4;
  const grade=base.grade||fallback.grade||levelToGrade(fallbackLevel,gender)||'C';
  return {
    memberId,
    memberName:base.name||fallback.memberName||fallback.name||'',
    ...(Number.isFinite(base.skillRating)?{skillRating:base.skillRating}:{}), level:base.level||fallback.level,
    name:base.name||fallback.name||fallback.memberName||'',
    club:base.club||fallback.club||'',
    grade,
    gender,
    ageGroup:base.ageGroup||fallback.ageGroup||'40대',
    isClubOfficial:Object.prototype.hasOwnProperty.call(base,'isClubOfficial')?!!base.isClubOfficial:!!fallback.isClubOfficial
  };
}
function _rsvpSessionPayload(){
  _rsvpApplyAutoTitle(false);
  const src=_rsvpSelectedSource();
  const club=_rsvpClubs().find(c=>c.id===src);
  const gamesEl=document.getElementById('gamesPerPlayer');
  return {
    kind:'tournamentRsvp',
    mode:'team',
    matchMode:currentSettings?.teamMode===false?'free':(_teamUsesFixedTeams()?'team':'free'),
    title:_rsvpTitle(),
    rsvpId:_rsvpId||'',
    createdAt:_rsvpCreatedAt||Date.now(),
    clubId:src===RSVP_DIRECT_VALUE?'':(club?.id||''),
    clubName:src===RSVP_DIRECT_VALUE?'현재 참가자 입력':(club?.name||''),
    source:'managedParticipants',
    updatedAt:Date.now(),
    version:APP_VERSION,
    guestLimit:_rsvpGuestLimit(),
    gamesPerPlayer:parseInt(gamesEl?.value||'4',10)||4,
    members:_rsvpSessionMembers(),
    ..._rsvpEventPayload()
  };
}
function rsvpSaveLocal(){
  localStorage.setItem(RSVP_TITLE_KEY,_rsvpTitle());
  localStorage.removeItem('kokmatch_team_rsvp_guest_limit');
  if(currentMatches.length&&_currentBracketRsvpId()){
    currentSettings.rsvpTitle=_rsvpTitle();
    currentSettings.rsvpClubId=_rsvpSelectedSource();
  }
  if(_rsvpId)_teamWarmShareLink();
}
function rsvpEnsureId(){
  if(currentMatches.length)_rsvpEnsureCurrentEventLink({silent:true,createIfMissing:true});
  if(!_rsvpId){
    _rsvpId=localStorage.getItem(RSVP_KEY)||_rsvpGenId();
    localStorage.setItem(RSVP_KEY,_rsvpId);
  }
  if(!_rsvpCreatedAt){
    const saved=parseInt(localStorage.getItem(RSVP_CREATED_KEY)||'0',10);
    _rsvpCreatedAt=Number.isFinite(saved)&&saved>0?saved:Date.now();
    localStorage.setItem(RSVP_CREATED_KEY,String(_rsvpCreatedAt));
  }
  _rsvpApplyAutoTitle(false);
  return _rsvpId;
}
function _rsvpHistoryList(){
  try{
    const list=JSON.parse(localStorage.getItem(RSVP_HISTORY_KEY)||'[]')||[];
    return list.filter(x=>x&&x.id);
  }catch(e){return [];}
}
function _rsvpRememberHistory(){
  if(!_rsvpId)return;
  _rsvpApplyAutoTitle(false);
  let list=_rsvpHistoryList();
  const src=_rsvpSelectedSource();
  const item={
    id:_rsvpId,
    title:_rsvpTitle(),
    clubName:_rsvpSelectedLabel(),
    clubId:src===RSVP_DIRECT_VALUE?'':src,
    source:'managedParticipants',
    createdAt:_rsvpCreatedAt||Date.now(),
    updatedAt:Date.now(),
    url:_rsvpUrl(),
    defaultTitle:_rsvpDefaultTitle(_rsvpCreatedAt||Date.now())
  };
  list=[item,...list.filter(x=>x&&x.id!==_rsvpId)].slice(0,20);
  try{localStorage.setItem(RSVP_HISTORY_KEY,JSON.stringify(list));}catch(e){}
}
function _rsvpSavedDate(ts){
  if(!ts)return '';
  try{
    return new Date(ts).toLocaleDateString('ko-KR',{month:'numeric',day:'numeric'});
  }catch(e){return '';}
}
function _rsvpDetailsCloseButton(){
  return `<button type="button" class="rsvp-summary-close" onclick="rsvpCloseDetailsPanel(this,event)">접기</button>`;
}
function rsvpCloseDetailsPanel(btn,event){
  if(event){
    event.preventDefault();
    event.stopPropagation();
  }
  const panel=btn&&btn.closest?btn.closest('details'):null;
  if(!panel)return;
  panel.open=false;
  if(panel.id&&panel.classList.contains('card'))_teamManualClosedSections.add(panel.id);
  if(panel.classList.contains('rsvp-admin-panel'))_rsvpAdminPanelOpen=false;
}
function rsvpRenderSavedBox(){
  const box=document.getElementById('rsvpSavedBox');
  if(!box)return;
  const list=_rsvpHistoryList().slice(0,6);
  if(!list.length){box.innerHTML='';return;}
  box.className='rsvp-archive-wrap';
  const rows=list.map(item=>{
    const active=item.id===_rsvpId;
    const meta=[item.clubName||'클럽 미확인', _rsvpSavedDate(item.createdAt), item.id?`ID ${String(item.id).slice(-4)}`:'', active?'현재 열림':''].filter(Boolean).join(' · ');
    return `<div class="rsvp-saved-row">
      <div class="rsvp-saved-main">
        <div class="rsvp-saved-name">${esc(item.title||'팀전')}</div>
        <div class="rsvp-saved-meta">${esc(meta)}</div>
      </div>
      <button class="rsvp-saved-btn ${active?'active':''}" onclick="rsvpLoadSaved('${esc(item.id)}')">${active?'열림':'열기'}</button>
      <button class="rsvp-saved-btn danger" onclick="rsvpRemoveSaved('${esc(item.id)}')">삭제</button>
    </div>`;
  }).join('');
  box.innerHTML=`<details class="rsvp-archive">
    <summary><span>이전 팀전 ${list.length}개</span>${_rsvpDetailsCloseButton()}</summary>
    <div class="rsvp-archive-list">${rows}</div>
  </details>`;
}
async function rsvpCopySavedLink(id){
  const item=_rsvpHistoryList().find(x=>x&&x.id===id);
  const url=(item&&item.url)||_rsvpUrlFor(id);
  if(!url){alert('복사할 링크를 찾을 수 없습니다.');return;}
  const title=item?.title||'팀전';
  const text=`🏸 ${title}\n내 이름을 눌러 실중계에 들어가세요.\n\n${url}`;
  if(navigator.share){
    try{
      await navigator.share({title:`${title} 팀전`,text});
      return;
    }catch(e){
      if(e&&e.name==='AbortError')return;
    }
  }
  try{
    await navigator.clipboard.writeText(text);
    alert('팀전 링크를 복사했습니다. 단톡방이나 밴드에 붙여넣어 주세요.');
  }catch(e){
    alert('공유창을 열 수 없습니다. 링크 복사를 다시 시도해 주세요.');
  }
}
async function rsvpCreateNew(){
  if(!_rsvpSessionMembers().length){
    alert('관리자가 오늘 팀전 참가자를 먼저 세팅해 주세요.');
    teamLiveOpenPlayers();
    return;
  }
  if(_rsvpId&&!confirm('새 팀전 링크를 만들까요?\n현재 열려 있는 팀전은 보관함에 그대로 남습니다.'))return;
  _teamResetLocalLiveState(_liveId||_teamStoredLiveId());
  _teamParticipantSourceRsvpId=null;
  _lastRsvpImportSummary=null;
  _rsvpId=_rsvpGenId();
  _rsvpCreatedAt=Date.now();
  localStorage.setItem(RSVP_KEY,_rsvpId);
  localStorage.setItem(RSVP_CREATED_KEY,String(_rsvpCreatedAt));
  localStorage.removeItem(RSVP_TITLE_KEY);
  localStorage.removeItem(RSVP_TITLE_AUTO_KEY);
  _rsvpResponses={};
  _rsvpApplyAutoTitle(true);
  await rsvpShareLink();
}
function rsvpLoadSaved(id){
  const item=_rsvpHistoryList().find(x=>x&&x.id===id);
  if(!item){alert('저장된 투표를 찾을 수 없습니다.');return;}
  _teamResetLocalLiveState(_liveId||_teamStoredLiveId());
  _teamParticipantSourceRsvpId=null;
  _lastRsvpImportSummary=null;
  _rsvpId=item.id;
  _rsvpCreatedAt=item.createdAt||Date.now();
  localStorage.setItem(RSVP_KEY,_rsvpId);
  localStorage.setItem(RSVP_CREATED_KEY,String(_rsvpCreatedAt));
  localStorage.setItem(RSVP_TITLE_KEY,item.title||_rsvpDefaultTitle());
  if(item.defaultTitle)localStorage.setItem(RSVP_TITLE_AUTO_KEY,item.defaultTitle);
  if(item.source==='directPlayers')localStorage.setItem(RSVP_CLUB_KEY,RSVP_DIRECT_VALUE);
  else if(item.clubId)localStorage.setItem(RSVP_CLUB_KEY,item.clubId);
  const titleEl=document.getElementById('rsvpTitle');
  if(titleEl)titleEl.value=item.title||_rsvpDefaultTitle();
  _rsvpResponses={};
  if(_fbInit())rsvpStartListener(true);
  rsvpRenderClubSelect();
  rsvpRender();
}
function rsvpRemoveSaved(id){
  const item=_rsvpHistoryList().find(x=>x&&x.id===id);
  if(!confirm(`${item?.title||'이 팀전'}를 저장 목록에서 삭제할까요?\n공유된 링크 자체는 삭제되지 않습니다.`))return;
  const list=_rsvpHistoryList().filter(x=>x&&x.id!==id);
  try{localStorage.setItem(RSVP_HISTORY_KEY,JSON.stringify(list));}catch(e){}
  rsvpRenderSavedBox();
}
function _rsvpRemoveHistoryId(id){
  if(!id)return;
  try{
    const list=_rsvpHistoryList().filter(x=>x&&x.id!==id);
    localStorage.setItem(RSVP_HISTORY_KEY,JSON.stringify(list));
  }catch(e){}
}
async function _rsvpClearActiveLinkData(){
  const id=_rsvpId;
  const path=_rsvpPath();
  if(_rsvpListening&&_rsvpListenPath&&_fbDb){
    try{_fbDb.ref(_rsvpListenPath).off();}catch(e){}
  }
  _rsvpListening=false;
  _rsvpListenPath='';
  if(path&&_fbDb){
    await _fbDb.ref(path).remove().catch(()=>{});
  }
  _rsvpRemoveHistoryId(id);
  localStorage.removeItem(RSVP_KEY);
  localStorage.removeItem(RSVP_CREATED_KEY);
  localStorage.removeItem(RSVP_TITLE_KEY);
  localStorage.removeItem(RSVP_TITLE_AUTO_KEY);
  _rsvpId=null;
  _rsvpCreatedAt=null;
  _rsvpResponses={};
  _teamParticipantSourceRsvpId=null;
  _lastRsvpImportSummary=null;
  _rsvpApplyAutoTitle(true);
}
function rsvpPushSession(){
  if(globalThis.MintonVault?.owns?.())return null;
  if(currentMatches.length){
    _rsvpEnsureCurrentEventLink({silent:true});
    if(!_currentBracketRsvpId()||_rsvpId!==_currentBracketRsvpId())return;
  }
  if(!_rsvpId||!_fbDb)return;
  if(!_rsvpSessionMembers().length)return;
  const path=_rsvpPath();
  if(!_rsvpCreatedAt)rsvpEnsureId();
  _rsvpApplyAutoTitle(false);
  _rsvpRememberHistory();
  _fbDb.ref(path).update({kind:'tournamentRsvp',mode:'team',createdAt:_rsvpCreatedAt||Date.now(),updatedAt:Date.now()}).catch(()=>{});
  _fbDb.ref(path+'/session').set(_rsvpSessionPayload()).catch(()=>{});
}
function rsvpSyncRosterChange(){
  const adminView=_rsvpAdminViewSnapshot();
  const changed=_rsvpSyncImportedPlayersFromRoster();
  _teamSaveRosterBridge();
  if(adminView.open){
    _rsvpAdminPanelOpen=true;
    if(!rsvpRefreshAdminContext(adminView))rsvpRenderPreservingAdmin(adminView);
  }else{
    rsvpRender();
  }
  if(changed&&document.getElementById('directPlayerList'))renderDirectPlayerList();
  if(!_rsvpId||!_fbDb)return;
  const hasEventMembers=!!_rsvpEventMembers().length;
  if((!hasEventMembers&&_rsvpNeedsClubSelection())||!_rsvpSessionMembers().length)return;
  clearTimeout(_rsvpSyncTimer);
  _rsvpSyncTimer=setTimeout(()=>rsvpPushSession(),250);
}
async function rsvpPublishSession(silent){
  if(globalThis.MintonVault?.owns?.())return null;
  if(currentMatches.length)_rsvpEnsureCurrentEventLink({silent:true,createIfMissing:true});
  const members=_rsvpSessionMembers();
  if(!members.length){
    if(!silent)alert('관리자가 오늘 팀전 참가자를 먼저 세팅해 주세요.');
    return null;
  }
  if(!_fbInit()){
    if(!silent)alert('팀전 링크 서버 연결에 실패했어요. 네트워크를 확인해 주세요.');
    return null;
  }
  rsvpEnsureId();
  const path=_rsvpPath();
  _rsvpApplyAutoTitle(false);
  _rsvpRememberHistory();
  await _fbDb.ref(path).update({kind:'tournamentRsvp',mode:'team',createdAt:_rsvpCreatedAt||Date.now(),updatedAt:Date.now()});
  await _fbDb.ref(path+'/session').set(_rsvpSessionPayload());
  rsvpStartListener();
  rsvpRender();
  return _rsvpId;
}
let _teamShareActive=false;
async function rsvpShareLink(channel){
  if(globalThis.MintonVault?.share?.())return;
  if(_teamShareActive)return false;
  _teamShareActive=true;
  try{return await rsvpCopyShareText(false,channel);}
  finally{_teamShareActive=false;}
}
/* 채널별 바로 공유 — 민턴LIVE(daily.js)와 같은 방식(2026-09-03 운영자 "팀전도 동일하게").
   밴드 창은 사용자 제스처 안에서 먼저 열어야 팝업 차단에 걸리지 않는다(await 뒤 window.open 은 막힌다). */
function _teamOpenSharePopup(){
  try{return window.open('about:blank','_blank');}catch(e){return null;}
}
function _teamBandShareUrl(text,url){
  return `https://band.us/plugin/share?body=${encodeURIComponent(text)}&route=${encodeURIComponent(url)}`;
}
function _teamShareToBand(popup,text,url){
  const share=_teamBandShareUrl(text,url);
  if(popup&&!popup.closed){popup.location.href=share;try{popup.focus();}catch(e){}return;}
  location.href=share;
}
let _teamKakaoSdkPromise=null;
function _teamLoadKakaoSdk(){
  if(window.Kakao)return Promise.resolve();
  if(_teamKakaoSdkPromise)return _teamKakaoSdkPromise;
  _teamKakaoSdkPromise=new Promise((resolve,reject)=>{
    const el=document.createElement('script');
    el.src='https://t1.kakaocdn.net/kakao_js_sdk/2.7.4/kakao.min.js';
    el.crossOrigin='anonymous';
    el.onload=resolve;
    el.onerror=()=>{_teamKakaoSdkPromise=null;reject(new Error('kakao sdk load failed'));};
    document.head.appendChild(el);
  });
  return _teamKakaoSdkPromise;
}
async function _teamShareToKakao(text,url){
  const key=String(window.KOKMATCH_KAKAO_JS_KEY||'').trim();
  if(!key)return false;   // 키가 없으면 기기 공유 시트로 (team.html 설정 참조)
  try{
    await _teamLoadKakaoSdk();
    if(!window.Kakao)return false;
    if(!Kakao.isInitialized())Kakao.init(key);
    Kakao.Share.sendDefault({objectType:'text',text,link:{mobileWebUrl:url,webUrl:url}});
    return true;
  }catch(e){
    console.warn('카카오톡 공유 실패 — 기기 공유 시트로 대체',e);
    return false;
  }
}
// 2초짜리 짧은 안내 — alert 처럼 확인을 누르게 하지 않는다
function _teamFlashNote(message){
  let el=document.getElementById('teamFlashNote');
  if(!el){
    el=document.createElement('div');
    el.id='teamFlashNote';
    el.className='team-flash-note';
    el.setAttribute('role','status');
    document.body.appendChild(el);
  }
  el.textContent=String(message||'');
  el.classList.add('on');
  clearTimeout(_teamFlashNote._t);
  _teamFlashNote._t=setTimeout(()=>el.classList.remove('on'),2200);
}
let _teamShareReadyKey='',_teamSharePreparing=null;
// A live board can exist without a sign-up sheet. Rendering the share control
// must not assign a fresh RSVP id: the server still owns the original identity.
function _teamDirectShareUrl(){
  if(typeof _liveId==='undefined'||!_liveId||!currentMatches.length||
     !(_liveOn||_liveMatchStartedAt)||_currentBracketRsvpId())return '';
  return _liveUrl();
}
function _teamShareSnapshot(){
  if(globalThis.MintonVault?.owns?.())return null;
  if(_teamDirectShareUrl())return null;
  if(currentMatches.length)_rsvpEnsureCurrentEventLink({silent:true,createIfMissing:true});
  if(!_rsvpSessionMembers().length||!_fbInit())return null;
  rsvpEnsureId();
  const payload=_rsvpSessionPayload();
  const stable={...payload};delete stable.updatedAt;delete stable.eventUpdatedAt;
  return {id:_rsvpId,payload,key:JSON.stringify(stable)};
}
function _teamShareButtons(pending){
  document.querySelectorAll('[onclick="rsvpShareLink()"]').forEach(button=>{
    button.disabled=pending;
    button.setAttribute('aria-busy',String(pending));
    const text=button.lastChild;
    if(text&&text.nodeType===3)text.nodeValue=pending?'공유 준비 중':'공유하기';
  });
}
async function _teamPrepareShareLink(){
  const snapshot=_teamShareSnapshot();
  if(!snapshot)return false;
  if(snapshot.key===_teamShareReadyKey){_teamShareButtons(false);return true;}
  _teamShareButtons(true);
  if(_teamSharePreparing){const ready=await _teamSharePreparing;return ready?_teamPrepareShareLink():false;}
  _teamSharePreparing=(async()=>{
    try{
      const path='live/rsvp_'+snapshot.id;
      await _fbDb.ref(path).update({kind:'tournamentRsvp',mode:'team',createdAt:snapshot.payload.createdAt,updatedAt:Date.now()});
      await _fbDb.ref(path+'/session').set(snapshot.payload);
      _teamShareReadyKey=snapshot.key;
      _rsvpRememberHistory();
      if(_rsvpId===snapshot.id)rsvpStartListener();
      return true;
    }catch(e){return false;}
    finally{_teamSharePreparing=null;_teamShareButtons(false);}
  })();
  const ready=await _teamSharePreparing;
  // Changes during an in-flight save must be acknowledged too.
  if(ready&&_teamShareSnapshot()?.key!==_teamShareReadyKey)return _teamPrepareShareLink();
  return ready;
}
function _teamWarmShareLink(){
  Promise.resolve().then(()=>_teamPrepareShareLink()).catch(()=>{});
}
async function rsvpCopyShareText(auto,channel){
  if(globalThis.MintonVault?.share?.())return;
  channel=String(channel||'');
  // 밴드 창을 제스처 안에서 먼저 연다 — 아래 await(게시) 뒤에는 팝업 차단에 걸린다
  const popup=channel==='band'?_teamOpenSharePopup():null;
  const failShare=(msg)=>{if(popup&&!popup.closed)popup.close();alert(msg);return false;};
  const direct=typeof _teamDirectShareUrl==='function'?_teamDirectShareUrl():'';
  if(!direct&&currentMatches.length)_rsvpEnsureCurrentEventLink({silent:true,createIfMissing:true});
  if(!_rsvpSessionMembers().length){
    teamLiveOpenPlayers();
    return failShare('관리자가 오늘 팀전 참가자를 먼저 세팅해 주세요.');
  }
  if(!_fbInit())return failShare('팀전 링크 서버 연결에 실패했어요. 네트워크를 확인해 주세요.');
  if(!direct)rsvpEnsureId();
  const url=direct||_rsvpUrl();
  _rsvpApplyAutoTitle(false);
  const title=_rsvpTitle();
  // 카카오톡은 link 필드가 주소를 붙이므로 본문에는 넣지 않는다(넣으면 주소가 두 번 보인다)
  const body=`🏸 ${title}\n내 이름을 눌러 실중계에 들어가세요.`;
  const text=`${body}\n\n${url}`;
  // Acknowledged preparation lets Web Share run in the original click gesture.
  if(!direct&&_teamShareSnapshot()?.key!==_teamShareReadyKey){
    if(!await _teamPrepareShareLink())return failShare('팀전 링크 저장에 실패했습니다. 네트워크를 확인한 뒤 다시 시도해 주세요.');
  }
  // 채널 버튼을 눌렀으면 그 앱의 공유가 바로 열린다 — 안내창은 띄우지 않는다
  if(channel==='band'){_teamShareToBand(popup,text,url);return true;}
  if(channel==='kakao'&&await _teamShareToKakao(body,url))return true;
  if(navigator.share){
    try{
      await navigator.share({title,text:body,url});
      return true;
    }catch(e){
      if(e&&e.name==='AbortError'){
        return true;
      }
    }
  }
  // 공유 시트가 없는 환경(PC): 조용히 복사하고 짧게만 알린다 — 확인창을 누르게 하지 않는다
  try{
    await navigator.clipboard.writeText(text);
    _teamFlashNote('링크를 복사했습니다 — 붙여넣어 보내세요');
    return true;
  }catch(e){
    if(typeof prompt==='function')prompt('복사가 막혔습니다. 아래 주소를 길게 눌러 복사하세요.',url);
    return false;
  }
}
function rsvpLoad(){
  const titleEl=document.getElementById('rsvpTitle');
  if(titleEl&&!titleEl.value)titleEl.value=localStorage.getItem(RSVP_TITLE_KEY)||_rsvpDefaultTitle();
  localStorage.removeItem('kokmatch_team_rsvp_guest_limit');
  rsvpRenderClubSelect();
  _rsvpId=localStorage.getItem(RSVP_KEY)||null;
  const savedCreated=parseInt(localStorage.getItem(RSVP_CREATED_KEY)||'0',10);
  _rsvpCreatedAt=Number.isFinite(savedCreated)&&savedCreated>0?savedCreated:null;
  _rsvpApplyAutoTitle(false);
  if(_rsvpId&&_fbInit()){
    if(_rsvpSessionMembers().length)rsvpPushSession();
    rsvpStartListener();
  }
}
function rsvpStartListener(){
  if(!_rsvpId||!_fbDb)return;
  const path=_rsvpPath()+'/responses';
  if(_rsvpListening&&_rsvpListenPath===path)return;
  if(_rsvpListening&&_rsvpListenPath){
    try{_fbDb.ref(_rsvpListenPath).off();}catch(e){}
  }
  _rsvpListening=true;
  _rsvpListenPath=path;
  _fbDb.ref(path).on('value',snap=>{
    _rsvpResponses=snap.val()||{};
    if(document.querySelector('.rsvp-admin-panel[open]'))rsvpRenderPreservingAdmin();
    else rsvpRender();
  });
}
function _rsvpResponseList(){
  return Object.keys(_rsvpResponses||{}).map(id=>({id,..._rsvpResponses[id]}));
}
function _rsvpIsAttending(status){
  return status==='attend'||status==='ready'||status==='late';
}
function _rsvpIsLate(status){
  return status==='late'||status==='attend';
}
function _rsvpNormalizeLateStatus(status){
  return _rsvpIsLate(status)?'late':'none';
}
function _rsvpGuestStatusValue(status){
  return status==='late'||status==='ready'||status==='attend'||status==='none'||status==='decline'?status:'';
}
function _rsvpGuestEffectiveStatus(g,r){
  const explicit=_rsvpGuestStatusValue(g?.status);
  if(explicit)return explicit;
  return _rsvpIsAttending(r?.status)?r.status:'none';
}
function _rsvpNormalizeGuestForTeam(g,fallbackAgeGroup='40대'){
  if(!g||!String(g.name||'').trim())return null;
  const status=_rsvpGuestStatusValue(g.status);
  const item={
    name:String(g.name).trim(),
    gender:g.gender||'남',
    grade:g.grade||'C',
    ageGroup:g.ageGroup||fallbackAgeGroup||'40대'
  };
  if(status)item.status=status;
  return item;
}
function _rsvpResponseGuestEntries(r){
  const list=[];
  const seen=new Set();
  const add=(g,index)=>{
    const item=_rsvpNormalizeGuestForTeam(g,r?.ageGroup||'40대');
    if(!item)return;
    const key=[item.name,item.gender,item.grade,item.ageGroup].join('|');
    if(seen.has(key))return;
    seen.add(key);
    list.push({guest:item,index,response:r});
  };
  if(Array.isArray(r?.guests))r.guests.forEach((g,i)=>add(g,i));
  add(r?.guest,Array.isArray(r?.guests)?r.guests.length:0);
  return list;
}
function _rsvpResponseGuests(r){
  return _rsvpResponseGuestEntries(r).map(entry=>entry.guest);
}
function _rsvpStats(){
  const members=_rsvpSessionMembers();
  const memberIds=new Set(members.map(m=>m.id));
  const responses=_rsvpResponseList().filter(r=>memberIds.has(r.memberId||r.id));
  const counts={late:0,plan:0,guest:0,guestAll:0,party:0,issues:0,partner:0,total:members.length};
  responses.forEach(r=>{
    const guestList=_rsvpResponseGuests(r);
    const activeGuests=guestList.filter(g=>_rsvpIsAttending(_rsvpGuestEffectiveStatus(g,r)));
    if(_rsvpIsLate(r.status)){counts.late++;counts.plan++;}
    counts.guest+=activeGuests.length;
    counts.guestAll+=guestList.length;
    if(r.party)counts.party++;
    if(r.partnerRequest&&r.partnerRequest.memberId)counts.partner++;
    if(activeGuests.some(g=>!g.gender||!g.grade))counts.issues++;
  });
  return {members,responses,counts};
}
function _rsvpStatusLabel(status){
  return _rsvpIsLate(status)?'늦음':'정상';
}
function rsvpSetAdminSort(sort){
  _rsvpAdminSort=sort||'status';
  _rsvpAdminPanelOpen=true;
  rsvpRenderPreservingAdmin();
}
function rsvpSetAdminQuery(value){
  _rsvpAdminQuery=String(value||'').trim();
  _rsvpAdminPanelOpen=true;
  if(!rsvpRefreshAdminList())rsvpRender();
}
function rsvpToggleAdminPanel(open){
  _rsvpAdminPanelOpen=!!open;
}
function rsvpRefreshAdminList(){
  const list=document.querySelector('.rsvp-admin-list');
  if(!list)return false;
  const {members,responses}=_rsvpStats();
  list.innerHTML=_rsvpAdminRosterRowsHtml(members,responses);
  return true;
}
function _rsvpAdminViewSnapshot(){
  const panel=document.querySelector('.rsvp-admin-panel');
  const list=document.querySelector('.rsvp-admin-list');
  return {
    open:!!(panel&&panel.open),
    pageY:typeof window!=='undefined'&&Number.isFinite(window.scrollY)?window.scrollY:0,
    listTop:list?list.scrollTop:0
  };
}
function _rsvpRestoreAdminView(snapshot){
  if(!snapshot||!snapshot.open)return;
  const restore=()=>{
    const list=document.querySelector('.rsvp-admin-list');
    if(list)list.scrollTop=snapshot.listTop||0;
    if(typeof window!=='undefined'&&typeof window.scrollTo==='function'){
      try{
        window.scrollTo({top:snapshot.pageY||0,left:0,behavior:'auto'});
      }catch(e){
        window.scrollTo(0,snapshot.pageY||0);
      }
    }
  };
  restore();
  if(typeof requestAnimationFrame==='function'){
    requestAnimationFrame(()=>{ restore(); setTimeout(restore,0); });
  }else{
    setTimeout(restore,0);
  }
}
function rsvpRenderPreservingAdmin(snapshot){
  const state=snapshot||_rsvpAdminViewSnapshot();
  if(state.open)_rsvpAdminPanelOpen=true;
  rsvpRender();
  _rsvpRestoreAdminView(state);
}
function rsvpRefreshSummaryBits(){
  const {counts}= _rsvpStats();
  const guestLimit=_rsvpGuestLimit();
  const guestText=guestLimit?`${counts.guest}/${guestLimit}`:String(counts.guest);
  const summary=document.getElementById('rsvpSummary');
  /* 제목 옆 요약은 카드를 **접었을 때** 보는 것입니다. 펼치면 바로 아래 본문이
   같은 말을 하므로 인원만 남깁니다 (운영자 2026-08-12 "뭔가 중복 아냐?").
   「늦음」은 뺐습니다 — 참가자가 늦음을 설정할 경로가 없어(v1.10.592) 늘 0입니다.
   현장 지각은 임원이 팀 명단에서 표시하고, 그 수는 임원 콘솔이 보여 줍니다. */
if(summary)summary.textContent=_rsvpId?`(${counts.total}명 확정)`:'';
  const currentMeta=document.querySelector('.rsvp-current-meta');
  if(currentMeta)currentMeta.textContent=`선수 ${counts.total}명 확정`;
}
function rsvpRefreshAdminContext(snapshot){
  const state=snapshot||_rsvpAdminViewSnapshot();
  if(state.open)_rsvpAdminPanelOpen=true;
  const refreshed=rsvpRefreshAdminList();
  rsvpRefreshSummaryBits();
  renderAutoFlowDashboard();
  _rsvpRestoreAdminView(state);
  return refreshed;
}
function _rsvpInitials(text){
  const CHO=['ㄱ','ㄲ','ㄴ','ㄷ','ㄸ','ㄹ','ㅁ','ㅂ','ㅃ','ㅅ','ㅆ','ㅇ','ㅈ','ㅉ','ㅊ','ㅋ','ㅌ','ㅍ','ㅎ'];
  return String(text||'').split('').map(ch=>{
    const code=ch.charCodeAt(0)-44032;
    if(code<0||code>11171)return ch;
    return CHO[Math.floor(code/588)]||ch;
  }).join('');
}
function _rsvpAdminPartnerOptions(memberId,selectedId){
  const members=_rsvpSessionMembers();
  return ['<option value="">P 없음</option>']
    .concat(members
      .filter(m=>m.id!==memberId)
      .sort((a,b)=>a.name.localeCompare(b.name,'ko'))
      .map(m=>`<option value="${esc(m.id)}" ${m.id===selectedId?'selected':''}>${esc(m.name)} · ${esc(m.gender||'')} · ${esc(m.grade||'C')}</option>`))
    .join('');
}
function _rsvpAdminRosterRowsHtml(members,responses){
  const responseMap=new Map(responses.map(r=>[r.memberId||r.id,r]));
  const q=String(_rsvpAdminQuery||'').trim().toLowerCase();
  const memberItems=members.map(m=>({type:'member',member:m,response:responseMap.get(m.id)||{}}));
  const guestItems=responses.flatMap(r=>{
    const ownerId=r.memberId||r.id;
    return _rsvpResponseGuestEntries(r).map(entry=>({
      type:'guest',
      ownerId,
      guest:entry.guest,
      index:entry.index,
      response:r
    }));
  });
  const filtered=memberItems.concat(guestItems).filter(item=>{
    if(!q)return true;
    const p=item.type==='guest'?item.guest:item.member;
    const r=item.response||{};
    const hay=[
      p.name,p.club||r.club,p.grade,p.gender,p.ageGroup,
      item.type==='guest'?'게스트':'회원',
      item.type==='guest'?r.memberName||r.name:'',
      _rsvpInitials(p.name)
    ].join(' ').toLowerCase();
    return hay.includes(q);
  });
  const statusRank=s=>_rsvpIsLate(s)?0:1;
  const itemStatus=item=>item.type==='guest'
    ? _rsvpGuestEffectiveStatus(item.guest,item.response)
    : ((item.response||{}).status||'none');
  const itemName=item=>item.type==='guest'?item.guest.name:item.member.name;
  const levelOf=item=>{
    const p=item.type==='guest'?item.guest:item.member;
    return gradeToLevel(p.grade||'C',p.gender||'남')||p.level||0;
  };
  filtered.sort((a,b)=>{
    if(_rsvpAdminSort==='name')return itemName(a).localeCompare(itemName(b),'ko');
    if(_rsvpAdminSort==='level')return levelOf(b)-levelOf(a)||itemName(a).localeCompare(itemName(b),'ko');
    return statusRank(itemStatus(a))-statusRank(itemStatus(b))||itemName(a).localeCompare(itemName(b),'ko');
  });
  const rows=filtered.map(item=>{
    if(item.type==='guest'){
      const g=item.guest||{};
      const r=item.response||{};
      const ownerId=item.ownerId||r.memberId||r.id||'';
      const status=_rsvpNormalizeLateStatus(_rsvpGuestEffectiveStatus(g,r));
      return `<div class="rsvp-admin-row guest ${esc(status)}">
        <div>
          <div class="rsvp-name">${esc(g.name)} <span class="guest-badge">G</span> <span class="rsvp-badge ${esc(status)}">${esc(_rsvpStatusLabel(status))}</span></div>
          <div class="rsvp-meta">신청자 ${esc(r.memberName||r.name||'확인 필요')} · ${esc(g.grade||'C')} · ${esc(g.gender||'남')} · ${esc(g.ageGroup||'40대')}</div>
        </div>
        <div class="rsvp-admin-actions">
          <button class="rsvp-action-btn ready ${status==='none'?'primary':''}" onclick="rsvpSetGuestStatus('${esc(ownerId)}',${Number(item.index)||0},'none')">정상</button>
          <button class="rsvp-action-btn late-status ${status==='late'?'primary':''}" onclick="rsvpSetGuestStatus('${esc(ownerId)}',${Number(item.index)||0},'late')">늦음</button>
        </div>
      </div>`;
    }
    const m=item.member;
    const r=item.response||{};
    const status=_rsvpNormalizeLateStatus(r.status);
    const partner=r.partnerRequest||{};
    const partnerName=partner.memberName?` · P ${partner.memberName}`:'';
    return `<div class="rsvp-admin-row ${esc(status)}">
      <div>
        <div class="rsvp-name">${esc(m.name)} <span class="rsvp-badge ${esc(status)}">${esc(_rsvpStatusLabel(status))}</span></div>
        <div class="rsvp-meta">${esc(m.club||_rsvpSelectedLabel())} · ${esc(m.grade||'C')} · ${esc(m.gender||'남')} · ${esc(m.ageGroup||'40대')}${esc(partnerName)}</div>
      </div>
      <div class="rsvp-admin-actions">
        <button class="rsvp-action-btn ready ${status==='none'?'primary':''}" onclick="rsvpSetResponseStatus('${esc(m.id)}','none')">정상</button>
        <button class="rsvp-action-btn late-status ${status==='late'?'primary':''}" onclick="rsvpSetResponseStatus('${esc(m.id)}','late')">늦음</button>
      </div>
      <details class="rsvp-admin-pair" ${partner.memberId?'open':''}>
        <summary>파트너 ${partner.memberName?esc(partner.memberName):'지정'}</summary>
        <div class="rsvp-admin-pair-body">
          <select id="rsvpAdminP_${esc(m.id)}">${_rsvpAdminPartnerOptions(m.id,partner.memberId||'')}</select>
          <button class="rsvp-action-btn primary" onclick="rsvpSetPartnerRequest('${esc(m.id)}')">P 저장</button>
        </div>
      </details>
    </div>`;
  }).join('');
  return rows||'<div class="rsvp-admin-empty">검색된 회원이 없습니다.</div>';
}
function _rsvpAdminRosterHtml(members,responses){
  const sortBtn=(key,label)=>`<button class="rsvp-sort-btn ${_rsvpAdminSort===key?'active':''}" onclick="rsvpSetAdminSort('${key}')">${label}</button>`;
  const openAttr=(_rsvpAdminPanelOpen||_rsvpAdminQuery)?' open':'';
  const guestCount=responses.reduce((sum,r)=>sum+_rsvpResponseGuests(r).length,0);
  const countText=`${members.length}명${guestCount?` · G ${guestCount}명`:''}`;
  return `<details class="rsvp-admin-panel"${openAttr} ontoggle="rsvpToggleAdminPanel(this.open)">
    <summary><span>관리자 상태 관리 · ${esc(countText)}</span>${_rsvpDetailsCloseButton()}</summary>
    <div class="rsvp-admin-tools">
      <input class="rsvp-admin-search" value="${esc(_rsvpAdminQuery)}" placeholder="이름/초성 검색" oninput="rsvpSetAdminQuery(this.value)">
      <div class="rsvp-admin-sort">
        ${sortBtn('status','상태순')}
        ${sortBtn('name','이름순')}
        ${sortBtn('level','급수순')}
      </div>
    </div>
    <div class="rsvp-admin-list">${_rsvpAdminRosterRowsHtml(members,responses)}</div>
  </details>`;
}
function _autoFlowMetric(label,value){
  return `<div class="auto-flow-metric"><b>${esc(String(value))}</b><span>${esc(label)}</span></div>`;
}
/* 준비 단계와 상황판에서 같은 공유 동작을 사용한다. */
function _autoFlowShareAction(){
  _teamWarmShareLink();
  return `<div class="auto-flow-action share">
    <div class="auto-flow-share-btns">
      <button class="auto-flow-btn share-primary" type="button" onclick="rsvpShareLink()"><img src="icons/lucide/share-2.svg" alt="">공유하기</button>
    </div>
  </div>`;
}
/* 버튼 위에 보조문구(.auto-flow-next)를 두던 자리다. 그 줄은 css 의
   `.auto-flow-focus .auto-flow-next{display:none}` 때문에 어느 단계에서도 화면에
   나온 적이 없었고, 문구는 바로 위 안내문과 같은 말이었다 — 생성을 없앴다(2026-09-03). */
function _autoFlowAction(label,fnName,cls=''){
  if(!label||!fnName)return '';
  const safeCls=String(cls||'').replace(/[^a-z0-9_-]/gi,'');
  const extra=safeCls?` ${safeCls}`:'';
  return `<div class="auto-flow-action${extra}">
    <button class="auto-flow-btn${extra}" onclick="${fnName}()">${esc(label)}</button>
  </div>`;
}
function _autoFlowPanel(title,value,note,cls='',target=''){
  const safeTarget=target?esc(target):'';
  const interactive=!!safeTarget;
  const attrs=interactive
    ? ` role="button" tabindex="0" onclick="teamLiveOpenPanel('${safeTarget}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();teamLiveOpenPanel('${safeTarget}');}" aria-label="${esc(title)} 보기"`
    : '';
  return `<div class="auto-flow-panel ${esc(cls)}${interactive?' is-link':''}"${attrs}>
    <div class="auto-flow-panel-title">${esc(title)}</div>
    <div class="auto-flow-panel-value">${esc(String(value))}</div>
    <div class="auto-flow-panel-note">${esc(note||'')}</div>
  </div>`;
}
function _teamLiveMatchNames(m,side){
  if(!m)return '';
  const arr=side==='t1'?[m.team1A,m.team1B]:[m.team2C,m.team2D];
  return arr.map(p=>p?.name||'').filter(Boolean).join(' · ');
}
function _teamLiveMatchSideMeta(m,side){
  if(!currentSettings?.teamMode||!m)return side==='t1'?'A':'B';
  const isBlue=side==='t1'
    ? m.team1A?.team==='청팀'
    : m.team2C?.team==='청팀';
  return isBlue?(teamNames.blue||'청 팀'):(teamNames.white||'홍 팀');
}
function _teamLiveMatchListHtml(rows,emptyText='진행 중인 라운드가 없습니다.'){
  if(!rows.length)return `<div class="auto-flow-match-empty">${esc(emptyText)}</div>`;
  return rows.slice(0,4).map(({m,i})=>{
    const done=_isMatchDone(i);
    return `<button class="auto-flow-match-card ${done?'done':''}" type="button" onclick="teamLiveOpenPanel('scoreboard')">
      <span class="auto-flow-match-top">
        <b>${esc(`R${m.round||'-'} · ${m.court||'-'}코트`)}</b>
        <em>${done?'입력완료':'승패입력'}</em>
      </span>
      <span class="auto-flow-match-body">
        <span><small>${esc(_teamLiveMatchSideMeta(m,'t1'))}</small>${esc(_teamLiveMatchNames(m,'t1'))}</span>
        <i>vs</i>
        <span><small>${esc(_teamLiveMatchSideMeta(m,'t2'))}</small>${esc(_teamLiveMatchNames(m,'t2'))}</span>
      </span>
    </button>`;
  }).join('');
}
function _teamLiveScoreCounts(){
  let blueWins=0,whiteWins=0;
  currentMatches.forEach((m,i)=>{
    const win=winOverride[i]||null;
    if(!win)return;
    const t1Blue=m.team1A?.team==='청팀';
    if(win==='t1'){
      if(t1Blue)blueWins++;
      else whiteWins++;
    }else if(win==='t2'){
      if(t1Blue)whiteWins++;
      else blueWins++;
    }else if(win==='blue'){
      blueWins++;
    }else if(win==='white'||win==='red'){
      whiteWins++;
    }
  });
  return {blueWins,whiteWins};
}
function _teamLivePendingCourts(roundNum){
  if(!roundNum)return [];
  return currentMatches
    .map((m,i)=>({m,i}))
    .filter(({m,i})=>m.round===roundNum&&!_isMatchDone(i))
    .sort((a,b)=>(a.m.court-b.m.court))
    .map(({m})=>`${m.court||'-'}코트`);
}
function _teamLiveConflictCount(){
  return Object.values(_liveResultConflicts||{}).reduce((sum,v)=>sum+Object.keys(v||{}).length,0);
}
function _teamLiveLiveStripHtml({currentRound,currentRoundNum,done,matches,remaining,counts}){
  const pendingCourts=_teamLivePendingCourts(currentRoundNum);
  const conflictCount=_teamLiveConflictCount();
  const participantNames=new Set((currentParticipants||[]).map(p=>p?.name).filter(Boolean));
  const lateCount=Object.values(_liveLate||{}).filter(v=>participantNames.has(v?.name)).length;
  const allDone=matches>0&&remaining===0;
  const stateClass=conflictCount?'warn':allDone?'done':'live';
  const status=allDone?'입력 완료':(currentRound==='-'?'중계 중':`${currentRound} 진행`);
  const title=conflictCount
    ? '승패 확인 필요'
    : allDone
      ? '모든 경기 입력 완료'
      : pendingCourts.length
        ? `${pendingCourts.length}코트 입력 필요`
        : '현재 라운드 입력 완료';
  const detail=conflictCount
    ? `${conflictCount}건이 서로 다르게 입력됐습니다`
    : allDone
      ? '승패 집계와 최종 대진을 확인하세요'
      : pendingCourts.length
        ? pendingCourts.join(' · ')
        : '다음 라운드를 확인하세요';
  const chips=[];
  if(conflictCount)chips.push(`<button class="team-live-alert warn" type="button" onclick="teamLiveOpenPanel('scoreboard')">승패 확인 ${conflictCount}</button>`);
  if(lateCount)chips.push(`<button class="team-live-alert" type="button" onclick="teamLiveOpenPanel('late')">제외 ${lateCount}명 · 대체 확인</button>`);
  return `<div class="team-live-ops-strip ${stateClass}">
      <div class="team-live-ops-main">
        <span>${esc(status)}</span>
        <b>${esc(title)}</b>
        <small>${esc(detail)}</small>
      </div>
    </div>
    ${chips.length?`<div class="team-live-alert-row">${chips.join('')}</div>`:''}`;
}
function _autoFlowSetSection(id,open,force=false){
  const el=document.getElementById(id);
  if(!el||el.tagName!=='DETAILS')return;
  if(!open)return;
  if(force)_teamForceOpenSection(id);
  if(!_teamManualClosedSections.has(id))el.open=true;
}
function _teamForceOpenSection(id){
  const el=document.getElementById(id);
  if(!el||el.tagName!=='DETAILS')return null;
  _teamManualClosedSections.delete(id);
  if(id==='sec-rsvp'||(id==='sec-players'&&_directPlayers.length))el.dataset.editing='1';
  el.classList.remove('hidden');
  el.open=true;
  return el;
}
function teamLiveFocusRoster(){switchNav('roster');}
function teamLiveOpenRsvp(){
  const el=_teamForceOpenSection('sec-rsvp');
  if(el){el.open=true;el.scrollIntoView({behavior:'smooth',block:'start'});}
}
function teamLiveOpenPlayers(){
  const el=_teamForceOpenSection('sec-players');
  if(el){el.open=true;el.scrollIntoView({behavior:'smooth',block:'start'});}
}
function teamLiveSetupParticipants(){
  openImportModal();
}
function teamLiveOpenScoreboard(){
  if(currentSettings?.teamMode===false){
    showTab('summary');
    const summary=document.getElementById('tabSummary');
    if(summary)summary.scrollIntoView({behavior:'smooth',block:'start'});
    return;
  }
  const sec=document.getElementById('scoreboardSec');
  if(sec)sec.classList.remove('hidden');
  const el=_teamForceOpenSection('sec-scoreboard');
  if(el){el.open=true;el.scrollIntoView({behavior:'smooth',block:'start'});}
}
function teamLiveOpenPanel(target){
  if(currentSettings?.teamMode===false&&(target==='scoreboard'||target==='live'))target='summary';
  const map={
    rsvp:{tab:'dashboard',id:'sec-rsvp',open:'sec-rsvp'},
    players:{tab:'players',id:'sec-players',open:'sec-players'},
    team:{tab:'players',id:'teamListWrap',open:'sec-settings'},
    mode:{tab:'bracket',id:'matchModeControl',open:'sec-settings'},
    settings:{tab:'bracket',id:'sec-settings',open:'sec-settings'},
    bracket:{tab:'bracket',id:'sec-bracket'},
    scoreboard:{tab:'result',id:'scoreboardSec',open:'sec-scoreboard'},
    summary:{tab:'result',id:'tabSummary'},
    late:{tab:'result',id:'liveOpsSummary'},
    live:{tab:'result',id:'scoreboardSec',open:'sec-scoreboard'}
  };
  const cfg=map[target]||map.rsvp;
  if(cfg.open==='sec-settings')teamToggleSetupReview(true);
  if(typeof switchMobileTab==='function')switchMobileTab(cfg.tab||'dashboard');
  else switchNav('main');
  document.querySelectorAll('.bnav-btn').forEach(b=>b.classList.remove('active'));
  const btn=document.getElementById('bnav-'+(cfg.tab||'dashboard'));
  if(btn)btn.classList.add('active');
  if(cfg.open){
    _teamForceOpenSection(cfg.open);
  }
  if(target==='team'){
    const review=document.querySelector('.team-lineup-review');
    if(review)review.open=true;
    if(!teamAssignment&&!_teamFullReassignmentLocked())_teamPrepareAutomaticLineup();
    renderTeamList();
    document.querySelectorAll('#teamListWrap .move-btn').forEach(b=>b.disabled=_teamFullReassignmentLocked());
  }
  const el=document.getElementById(cfg.id);
  if(el){
    if(el.classList&&el.classList.contains('hidden'))el.classList.remove('hidden');
    if(el.tagName==='DETAILS')_teamForceOpenSection(el.id);
    const top=el.getBoundingClientRect().top+window.scrollY-8;
    window.scrollTo({top,behavior:'smooth'});
  }
}
/* 화면 단계 — 세팅 중에는 아직 할 수 없는 카드·버튼을 감춘다 (민턴LIVE 와 같은 원리,
   운영자 2026-09-03 "민턴라이브처럼 팀전라이브도 동일하게"). 판정은 상태에서만 — 저장하지 않는다.
   empty : 참가자 0명·대진 없음 → 참가자 확인 카드만. 링크·팀 배정·대진 생성은 눌러도 안내창뿐이다.
   roster: 참가자 있음·대진 없음 → 링크·진행 설정까지 열린다.
   live  : 대진이 만들어진 뒤 → 결과가 먼저 오도록 세팅 카드는 접는다. */
function teamToggleMonitorManagement(button){
  const page=document.getElementById('pageMain');
  page.classList.add('team-management-open');
  if(button)button.setAttribute('aria-expanded','true');
}
function teamToggleMonitorMatches(button){
  const page=document.getElementById('pageMain');
  page.classList.add('team-all-rounds');
  showTab('bracket');
  if(button)button.setAttribute('aria-pressed','true');
}
function teamGoHome(){
  switchNav('main');
  const page=document.getElementById('pageMain');
  page.classList.remove('team-management-open','team-all-rounds','team-review-open');
  ['sec-players','sec-rsvp'].forEach(id=>{const el=document.getElementById(id);if(el)delete el.dataset.editing;});
  teamToggleSetupReview(false);
  document.querySelectorAll('#teamMonitorTools [aria-expanded],#teamMonitorTools [aria-pressed]').forEach(el=>{
    if(el.hasAttribute('aria-expanded'))el.setAttribute('aria-expanded','false');
    if(el.hasAttribute('aria-pressed'))el.setAttribute('aria-pressed','false');
  });
  showTab('bracket');
  teamApplyStageLayout();
  document.querySelectorAll('.bnav-btn').forEach(el=>el.classList.remove('active'));
  document.getElementById('bnav-dashboard')?.classList.add('active');
  document.getElementById(_liveOn||_teamFinishedAt?'teamMonitorTools':'autoFlowCard')?.scrollIntoView({behavior:'smooth',block:'start'});
}
function teamToggleSetupReview(force){
  const page=document.getElementById('pageMain');
  if(!page)return;
  const open=typeof force==='boolean'?force:!page.classList.contains('team-review-open');
  page.classList.toggle('team-review-open',open);
  const button=document.getElementById('teamReviewToggle');
  if(button){
    button.setAttribute('aria-expanded',String(open));
    const label=button.querySelector('span');
    if(label)label.textContent=open?'설정·점검 닫기':'설정·점검';
  }
}
function _teamUiStage(){
  if((typeof currentMatches!=='undefined'&&currentMatches.length)||(typeof _liveOn!=='undefined'&&_liveOn))return 'live';
  return (typeof _directPlayers!=='undefined'&&_directPlayers.length)?'roster':'empty';
}
let _teamUiStageShown='';
/* 저장 대진 복구 대기 여부 — renderAutoFlowDashboard 가 계산한 restoreBracket/restoreLive 를 받아 둔다.
   그 화면은 참가자 0명이라 단계는 empty 지만, 판 넷이 「무엇을 되살리는지」를 말하는 유일한 자리다. */
let _teamRestoreHint=false;
function teamApplyStageLayout(){
  document.querySelectorAll('[onclick="reshuffleMatches()"]').forEach(button=>{
    button.disabled=_teamFullReassignmentLocked();
    button.title=button.disabled?'운동 시작 후 재배정할 수 없습니다':'';
  });
  const stage=_teamUiStage();
  const empty=stage==='empty';
  const finished=typeof _teamFinishedAt!=='undefined'&&!!_teamFinishedAt;
  const page=document.getElementById('pageMain');
  if(page)['empty','roster','live'].forEach(s=>page.classList.toggle('team-stage-'+s,stage===s));
  if(page){page.classList.toggle('team-monitoring',!!_liveOn||finished);page.classList.toggle('team-finished',finished);}
  const hide=(sel,on)=>document.querySelectorAll(sel).forEach(el=>el.classList.toggle('hidden',!!on));
  globalThis.KokTeamPredictionRecap?.render(document.getElementById('teamPredictionRecap'),currentMatches,winOverride,!!currentSettings?.teamMode,finished);
  hide('#teamMonitorTools',!_liveOn&&!finished);
  const fieldHelp=document.getElementById('teamFieldChangeHelp');
  if(fieldHelp){
    const showFieldHelp=!!(_liveOn&&!finished&&currentSettings?.teamMode);
    fieldHelp.classList.toggle('hidden',!showFieldHelp);
    if(showFieldHelp)fieldHelp.querySelector('a').href=_rsvpUrlFor(_currentBracketRsvpId())||_liveUrl();
  }
  hide('#teamNewWorkoutBtn',!finished);
  if((_liveOn||finished)&&typeof updateCurrentRoundHighlight==='function')updateCurrentRoundHighlight();
  // 저장 상태 줄은 내용이 있을 때만 — 빈 채로 두면 파란 빈 상자가 카드 맨 위를 차지한다
  const saveBar=document.getElementById('mobSaveBar');
  if(saveBar){
    const status=document.getElementById('mobSaveStatus');
    const restore=document.getElementById('mobRestoreBtn');
    const hasStatus=!!String(status?.textContent||'').trim();
    const hasRestore=!!(restore&&!restore.classList.contains('hidden'));
    saveBar.classList.toggle('hidden',!hasStatus&&!hasRestore);
  }
  // 등록이 끝난 화면에는 설정을 반복하지 않는다. 수정할 때만 펼친다.
  hide('#sec-rsvp',!document.getElementById('sec-rsvp')?.dataset.editing);
  hide('#sec-players',!document.getElementById('sec-players')?.dataset.editing);
  hide('#teamEmptyLinks',!empty||!(_rsvpId||_rsvpHistoryList().length));
  hide('.team-reset-top',empty&&!_teamRestoreHint&&!_rsvpId&&!_teamHasResumeLiveHint());
  hide('#teamParticipantQuick',empty);
  hide('#teamLineupOpenBtn',empty||!_teamUsesFixedTeams());
  const participantCount=document.getElementById('teamParticipantCount');
  if(participantCount)participantCount.textContent=`참가자 ${_directPlayers.length}명`;
  const playersTitle=document.getElementById('teamPlayersTitle');
  if(playersTitle)playersTitle.textContent=empty?'참가자 등록':'참가자 수정';
  const playersAdd=document.getElementById('teamPlayersAdd');
  if(playersAdd)playersAdd.textContent=empty?'참가자 등록':'선수 추가';
  // 팀 배정·빈 청홍 상자·대진 생성·대진안 저장은 참가자가 있어야 뜻이 있다
  hide('#teamListWrap',empty);
  // 대진을 버리는 경로(전체 초기화·미진행 대진 정리)는 renderResults 를 부르지 않는다 —
  // 지난 총 경기·라운드·예상 시간·품질 등급이 참가자 0명 화면에 남지 않도록 여기서도 접는다.
  const hasBracket=!!(typeof currentMatches!=='undefined'&&currentMatches.length);
  hide('#resultArea',!hasBracket);
  hide('#sec-quality',!hasBracket);
  // 팀 배정·대진 생성은 4명부터다 — 그 아래에서 누르면 빨간 안내막대만 뜬다
  const canBuild=(typeof _directPlayers!=='undefined'?_directPlayers.length:0)>=4;
  // 청/홍 배정 버튼의 주인은 updateTeamModeBadge() 다 — 여기서 hidden 을 떼면
  // 자유 대진에서 청·홍 배정 버튼이 되살아난다(2026-09-03 감사). 우리가 감춘 것만 되돌린다.
  ['teamAssignBtn','teamReassignBtn'].forEach(id=>{
    const el=document.getElementById(id);
    if(!el)return;
    if(empty||!canBuild){
      if(!el.classList.contains('hidden')){el.classList.add('hidden');el.dataset.hiddenByStage='1';}
    }else if(el.dataset.hiddenByStage==='1'){
      el.classList.remove('hidden');el.dataset.hiddenByStage='';
    }
  });
  // 대진안 저장은 여기 한 곳에서만 정한다 — 상황판 사본이 떠 있으면 진행 설정 사본은 감춘다
  const saveQuick=document.getElementById('bracketSaveQuick');
  const quickVisible=!!saveQuick&&!saveQuick.classList.contains('hidden');
  // 중계 중에는 상황판 빠른 저장이 스스로 숨는다 — 진행 설정 사본도 같은 기준으로 감춘다
  const liveOn=(typeof _liveOn!=='undefined'&&!!_liveOn);
  hide('.bracket-save-primary',empty||quickVisible||liveOn);
  const genBtn=document.querySelector('#sec-settings .btn-gen');
  if(genBtn){
    // 이 줄에는 되돌리기(#undoBtnMain)가 같이 있다 — 0명일 때만 줄째 감추고,
    // 1~3명에서는 생성 버튼만 감춰 「선수 삭제 되돌리기」를 남긴다
    if(genBtn.parentElement)genBtn.parentElement.classList.toggle('hidden',empty);
    genBtn.classList.toggle('hidden',!canBuild);
  }
  // 빈 화면의 상태 타일 넷 중 셋(링크·방식·대진)은 눌러도 갈 곳이 없고, 남은 하나는 위
  // 「다음 할 일」과 같은 말이다 — 진행 흐름 칩만 남긴다
  // 상태 판은 복구 대기 화면 전용이 됐다(진행 표시는 흐름 타일이 맡는다, 2026-09-03)
  hide('.auto-flow-board.setup-board',!_teamRestoreHint);
  // 대진표·결과 탭은 대진이 만들어진 뒤에야 갈 곳이 있다
  hide('#bnav-bracket,#bnav-result',stage!=='live');
  hide('#bnav-roster',stage==='live');
  hide('#teamReviewToggle',stage!=='live');
  // 참가자가 없으면 공유는 눌러도 안내창뿐이다 — 민턴LIVE 와 같은 기준.
  // 「다음 할 일」이 공유일 때도 머리쪽 사본을 감춘다 — 같은 버튼 넷이 한 화면에 서지 않게.
  const shareCta=!!document.querySelector('#autoFlowBody .auto-flow-share-btns');
  const shareActions=document.querySelector('.auto-flow-quick-actions');
  const shareHome=document.querySelector('#autoFlowCard .auto-flow-actions');
  const shareMonitor=document.getElementById('teamMonitorTools');
  const shareTarget=_liveOn?shareMonitor:shareHome;
  // Keep one share control outside the collapsed management card after publishing.
  if(shareActions&&shareTarget&&shareActions.parentElement!==shareTarget){
    shareTarget.insertBefore(shareActions,_liveOn
      ?document.getElementById('teamMonitorTiming')?.nextSibling
      :shareHome.querySelector('.team-reset-top'));
  }
  hide('.auto-flow-quick-actions',!_liveOn&&((empty&&!_rsvpId)||shareCta));
  // 시작·이어가기·종료는 모두 운영 보드에 있다. 결과 영역의 사본은 LIVE 중 「팀전 진행 중」
  // 이라는 상태 알약처럼 보이는데 누르면 중계가 끊긴다 — 오조작 위험이라 감춘다.
  hide('#teamLiveActionRow',true);
  // 되돌리기는 대진 옆(#undoBtn) 하나로 — 대진이 생기면 진행 설정의 사본은 감춘다
  hide('#undoBtnMain',stage==='live');
  // 접힘은 단계가 바뀌는 순간에만 손댄다 — 사용자가 펼쳐 둔 것을 매 렌더마다 뒤집지 않도록
  if(_teamUiStageShown!==stage){
    if(stage==='roster'){
      const settings=document.getElementById('sec-settings');
      if(settings&&settings.tagName==='DETAILS')_teamSetOpenSilently(settings,true);
    }
    if(empty){
      const settings=document.getElementById('sec-settings');
      if(settings&&settings.tagName==='DETAILS')_teamSetOpenSilently(settings,false);
    }
    if(stage==='live'){
      ['sec-players','sec-settings','sec-rsvp'].forEach(id=>{
        const el=document.getElementById(id);
        if(el&&el.tagName==='DETAILS')_teamSetOpenSilently(el,false);
      });
    }
    if(stage==='roster'&&_teamUiStageShown==='live'){
      // 되돌리기로 대진만 사라지고 명단이 남으면, live 에서 접어 둔 카드를 도로 편다.
      // 「닫기」로 손수 접어 둔 것은 그대로 둔다(_autoFlowSetSection 과 같은 계약).
      ['sec-players','sec-settings'].forEach(id=>{
        const el=document.getElementById(id);
        if(!el||el.tagName!=='DETAILS')return;
        if(typeof _teamManualClosedSections!=='undefined'&&_teamManualClosedSections.has(id))return;
        el.open=true;
      });
    }
  }
  _teamUiStageShown=stage;
}
function _autoFlowSetResultSections(stage){
  _autoFlowSetSection('sec-quality',stage==='broadcast'||stage==='resume');
  _autoFlowSetSection('sec-scoreboard',stage==='live');
}
function _teamPrepareAutomaticLineup(){
  if(!_teamUsesFixedTeams()||_directPlayers.length<4||currentMatches.length||_liveOn||_teamFinishedAt)return;
  const assign=()=>{
    if(!_teamUsesFixedTeams()||_directPlayers.length<4||currentMatches.length||_liveOn||_teamFinishedAt||globalThis.KokAutoSkill&&(_teamAssignmentBusy||_teamWaitingForRatings))return;
    if(!teamAssignment)doTeamAssign();
    const review=document.querySelector('.team-lineup-review');
    if(review&&teamAssignment)review.open=true;
  };
  if(!teamAssignment&&globalThis.KokAutoSkill&&!isTeamSampleMode())return window.KokAutoSkill.whenReady(assign);
  assign();
}

function renderAutoFlowDashboard(){
  if(_autoFlowRendering)return;
  const subEl=document.getElementById('autoFlowSub');
  const badgeEl=document.getElementById('autoFlowBadge');
  const body=document.getElementById('autoFlowBody');
  const card=document.getElementById('autoFlowCard');
  if(!subEl||!badgeEl||!body)return;
  if(typeof renderBracketSaveQuick==='function')renderBracketSaveQuick();
  const savedBracketRestore=_teamSavedBracketRestoreInfo();
  _autoFlowRendering=true;
  try{
    if(!savedBracketRestore&&!_teamHasResumeLiveHint())_teamPrepareAutomaticLineup();
    let stats={counts:{late:0,party:0,partner:0,total:0},responses:[],members:[]};
    try{ stats=_rsvpStats(); }catch(e){}
    const counts=stats.counts||{};
    const players=_directPlayers.length;
    const fixedTeamMode=_teamUsesFixedTeams();
    const teamReady=fixedTeamMode&&!!teamAssignment;
    const modeReady=!fixedTeamMode||teamReady;
    const matches=currentMatches.length;
    const done=matches?currentMatches.filter((_,i)=>_isMatchDone(i)).length:0;
    const live=!!_liveOn;
    const blue=teamAssignment?.blue||[];
    const white=teamAssignment?.white||[];
    const genderCount=arr=>({m:arr.filter(p=>p.gender==='M'||p.gender==='남').length,f:arr.filter(p=>p.gender==='F'||p.gender==='여').length});
    const bg=genderCount(blue), wg=genderCount(white);
    let currentRound='-';
    let currentRoundNum=null;
    if(matches){
      const rounds=[...new Set(currentMatches.map(m=>m.round))].sort((a,b)=>a-b);
      currentRoundNum=rounds.find(r=>currentMatches.some((m,i)=>m.round===r&&!_isMatchDone(i)))||null;
      currentRound=currentRoundNum?`R${currentRoundNum}`:'완료';
    }
    /* 늦음·뒷풀이는 이 화면에서 설정할 수 없게 된 뒤로 늘 0입니다(v1.10.662) —
       빈 값이 자리만 차지하지 않도록 뺐습니다. 실제 수는 임원 콘솔이 보여 줍니다. */
    const rsvpBits=[
      counts.partner?`P ${counts.partner}`:''
    ].filter(Boolean);
    const rsvpNote=rsvpBits.join(' · ')||(_rsvpId?'본인 확인·실중계 링크':'공유 전');
    const activePairCount=_partners.filter(pair=>pair.members.every(n=>_directPlayers.some(p=>p.name===n))).length;
    const teamSummary=teamReady?_teamDisplaySummary(blue,white):null;
    const teamValue=!fixedTeamMode?'자유':teamReady?`${blue.length}:${white.length}`:(players?'청·홍':'대기');
    const teamNote=!fixedTeamMode
      ? '매 경기 실력·출전 균형'
      :teamReady
        ? `${teamSummary.label} ${Math.abs(teamSummary.difference).toFixed(teamSummary.unequal?2:1)} · P ${activePairCount}쌍`
        :(players?'배정 전':'참가자 필요');
    const matchValue=matches?`${done}/${matches}`:'생성 전';
    const remaining=Math.max(0,matches-done);
    const matchNote=matches?`${currentRound} · ${remaining} 남음`:(modeReady?'생성 필요':'팀 배정 필요');
    const resumeLive=_teamHasResumeLiveHint();
    const restoreLive=!!(savedBracketRestore&&savedBracketRestore.liveId) && !_liveOn && !matches;
    const restoreBracket=!!savedBracketRestore && !_liveOn && !matches && !restoreLive;
    const liveValue=live?'진행 중':(resumeLive?'복구 필요':(matches?'시작 전':'대진 전'));
    const liveNote=live?'링크 활성':(resumeLive?'같은 링크로 이어가기':(matches?'시작 전':'대진 필요'));
    /* 제목은 team.html 이 「상황판」으로 고정한다 — 민턴LIVE 와 같은 말이고 하단 내비 라벨과도
       같다. 배지는 「단계」가 아니라 「상태」만 말한다: 단계 이름은 아래 stageGuide 와 흐름 칩이
       이미 두 번 말하고 있었다(운영자 2026-09-03 "다른 서비스를 붙여놓은 것 같다"). */
    let stage='playerSetup';
    let cfg={badge:'운영 준비',sub:''};
    if(_teamFinishedAt){
      body.innerHTML='<strong>최종 결과</strong>';
    }else if(live){
      stage='live';
      cfg={badge:'진행 중',sub:''};
    } else if(restoreLive){
      stage='restoreLive';
      cfg={badge:'이어가기',sub:''};
    } else if(restoreBracket){
      stage='restoreBracket';
      cfg={badge:'불러오기',sub:''};
    } else if(resumeLive){
      stage='resume';
      cfg={badge:'이어가기',sub:''};
    } else if(matches){
      stage='broadcast';
      cfg={badge:'운영 준비',sub:''};
    } else if(teamReady||(!fixedTeamMode&&players>=4)){
      stage='generate';
      cfg={badge:'운영 준비',sub:''};
    } else if(players>=4){
      stage='playerReview';
      cfg={badge:'운영 준비',sub:''};
    }
    document.getElementById('pageMain')?.classList.toggle('team-ready',stage==='broadcast');
    if(card)card.classList.toggle('live-compact',live);
    if(card)card.classList.toggle('live-resume-ready',stage==='restoreLive'||stage==='resume');
    /* 점(.daily-dot)은 형제로 두고 글자만 갈아 끼운다 — textContent 로 통째 쓰면 점이 지워진다 */
    const badgeTextEl=document.getElementById('autoFlowBadgeText');
    if(badgeTextEl)badgeTextEl.textContent=cfg.badge; else badgeEl.textContent=cfg.badge;
    badgeEl.classList.toggle('live',live);
    badgeEl.classList.toggle('resume',resumeLive||restoreLive||restoreBracket);
    /* 부제는 어느 단계에서도 쓰지 않는다 — 「다음 할 일」 제목·버튼과 같은 말이었고,
       진행 중 라운드 표시는 LIVE 스트립(_teamLiveLiveStripHtml) 한 곳이 맡는다(2026-09-03). */
    subEl.textContent=cfg.sub||'';
    subEl.classList.toggle('hidden',!cfg.sub);
    const stepState=(step)=>{
      const order=['restoreLive','restoreBracket','playerSetup','link','playerReview','generate','broadcast','resume','live'];
      const idx=order.indexOf(stage);
      const steps=Array.isArray(step)?step:[step];
      if(steps.includes(stage))return 'on';
      const stepIdx=Math.max(...steps.map(s=>order.indexOf(s)).filter(n=>n>=0));
      if(stepIdx>=0&&stepIdx<idx)return 'done';
      return '';
    };
    const actionHtml={
      playerSetup:_autoFlowAction('참가자 등록','teamLiveSetupParticipants'),
      link:_autoFlowShareAction(),
      playerReview:_autoFlowAction('청·홍 배정','doTeamAssignFromUI'),
      generate:_autoFlowAction('대진 생성','generate'),
      broadcast:_autoFlowAction('대진 게시','onLiveBtnClick','live-start'),
      restoreLive:_autoFlowAction('팀전 이어가기','restoreTeamLiveAndResume','live-start'),
      restoreBracket:_autoFlowAction('이전 대진표 불러오기','restoreState','live-start'),
      resume:_autoFlowAction('팀전 이어가기','resumeTeamLiveBroadcast','live-start'),
      live:''
    }[stage]||'';
    const stageGuide={
      playerSetup:{k:'참가자 등록',t:'관리자가 사전 고지된 선수 명단을 확정하세요.'},
      link:{k:'링크 공유',t:'선수는 이름 확인 후 같은 링크로 실중계에 들어갑니다.'},
      playerReview:{k:'청·홍 배정',t:'늦음과 파트너만 확인하고 팀을 나눕니다.'},
      generate:{k:'대진 생성',t:fixedTeamMode?'청·홍팀 확인 후 전체 라운드를 만듭니다.':'청·홍 구분 없이 매 경기 균형을 맞춰 전체 라운드를 만듭니다.'},
      broadcast:{k:'LIVE 시작',t:'대진표가 준비됐습니다. 실중계 링크를 여세요.'},
      restoreLive:{k:'팀전 이어가기',t:`${savedBracketRestore?.pCount||'?'}명 대진을 불러오고 기존 회원 링크로 중계를 재개합니다.`},
      restoreBracket:{k:'이전 대진표 불러오기',t:`${savedBracketRestore?.pCount||'?'}명 저장 대진을 먼저 복원합니다.`},
      resume:{k:'팀전 이어가기',t:'앱이 꺼졌던 중계를 기존 회원 링크 그대로 재개합니다.'},
      live:{k:'운영 중',t:remaining?'현재 라운드 승패를 입력하세요.':'결과를 확인하세요.'}
    }[stage]||{k:'다음 단계',t:''};
    /* restoreLive 는 여기까지 오지 않는다 — directResumeMode 가 판 대신 안내 한 줄을 쓴다.
       그 갈래의 타일 4장은 그린 적이 없는 코드였다(2026-09-03). */
    const boardHtml=restoreBracket?[
      _autoFlowPanel('저장 대진',`${savedBracketRestore.pCount}명`,`${savedBracketRestore.ageStr} 저장`,'live',''),
      _autoFlowPanel('대진','불러오기','버튼 한 번으로 복원','warn','')
    ].join(''):'';
    /* 진행 표시는 하나여야 한다 — 예전에는 흐름 칩(자리)과 상태 타일(값)이 같은 진행 상황을
       두 문법으로 말했다. 민턴LIVE 의 .daily-start-guide-list 처럼 「번호 + 이름 + 값 + 한 줄」
       타일 한 벌로 합쳤고, 값·보조문·이동 대상은 옛 타일 인자를 그대로 물려받는다.
       갈 곳이 없는 단계는 role/onclick 을 붙이지 않는다 — 빈 화면의 죽은 링크를 만들지 않기
       위해서고, 그래야 teamApplyStageLayout 이 감춘 카드를 이 타일이 몰래 열지 않는다. */
    const flowSteps=[
      {n:1,name:'참가자',at:'playerSetup',value:players?`${players}명`:'미설정',
       note:players?'관리자 확정 명단':'먼저 등록',target:'players',warn:!players},
      {n:2,name:'링크',at:'link',value:_rsvpId?'공유됨':'공유 전',
       note:rsvpNote,target:players?'rsvp':'',warn:!!counts.late},
      {n:3,name:'방식',at:['playerReview','generate'],value:teamValue,
       note:teamNote,target:players?'mode':'',warn:!modeReady},
      {n:4,name:'대진',at:'broadcast',value:matchValue,
       note:matchNote,target:matches?'bracket':(players?'settings':''),warn:!!(matches&&!live&&!resumeLive)},
      {n:5,name:'LIVE',at:['restoreLive','restoreBracket','resume','live'],value:liveValue,
       note:liveNote,target:matches?'bracket':'',warn:false}
    ];
    const flowStates=flowSteps.map(f=>stepState(f.at));
    const doneSteps=flowStates.filter(v=>v==='done').length;
    const stepHtml=`<div class="team-live-flow" aria-label="팀전 진행 흐름">
        ${flowSteps.map((f,i)=>{
          const st=flowStates[i];
          const note=(f.note&&f.note!==f.value)?f.note:'';
          const go=f.target?` role="button" tabindex="0" onclick="teamLiveOpenPanel('${f.target}')"`
            +` onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();teamLiveOpenPanel('${f.target}');}"`
            +` aria-label="${esc(f.name)} 보기"`:'';
          return `<div class="team-live-step ${st}${f.warn?' warn':''}${f.target?' go':''}"${go}>
            <span class="team-live-step-num">${st==='done'?'✓':f.n}</span>
            <strong>${esc(f.name)}</strong>
            <span class="team-live-step-value">${esc(f.value)}</span>
            <span class="team-live-step-note">${esc(note)}</span>
          </div>`;
        }).join('')}
      </div>`;
    const directResumeMode=stage==='restoreLive'||stage==='resume';
    const supportHtml=directResumeMode
      ? '<div class="auto-flow-resume-note">기존 회원 링크와 입력된 결과를 그대로 이어갑니다.</div>'
      : `${stepHtml}${boardHtml?`<div class="auto-flow-board setup-board">${boardHtml}</div>`:''}`;
    if(live){
      body.innerHTML=`
        ${_teamLiveLiveStripHtml({currentRound,currentRoundNum,done,matches,remaining,counts})}`;
    }else if(!matches&&players&&!directResumeMode&&!restoreBracket){
      body.innerHTML='';
    }else{
      body.innerHTML=`
        <div class="auto-flow-focus">
          <div class="auto-flow-focus-main">
            <div>
              <b>${directResumeMode||restoreBracket?esc(stageGuide.k):esc(teamValue)}</b>
            </div>
          </div>
          ${actionHtml}
        </div>
        ${directResumeMode||restoreBracket?supportHtml:''}`;
    }
    _autoFlowSetSection('sec-rsvp',stage==='link');
    document.getElementById('teamPublishAction')?.remove();
    if(stage==='broadcast'){
      const action=body.querySelector('.auto-flow-action.live-start');
      const quality=document.getElementById('qualDash');
      if(action&&quality){action.id='teamPublishAction';quality.prepend(action);}
    }
    _autoFlowSetSection('sec-players',stage==='playerSetup');
    _autoFlowSetSection('sec-settings',stage==='generate'||stage==='playerReview'||(stage==='playerSetup'&&players>0));
    _autoFlowSetResultSections(stage);
    _teamRestoreHint=stage==='restoreBracket'||stage==='restoreLive';
    teamApplyStageLayout();
  }finally{
    _autoFlowRendering=false;
  }
}
function rsvpRender(){
  const box=document.getElementById('rsvpBox');
  const summary=document.getElementById('rsvpSummary');
  if(!box)return;
  if(currentMatches.length)_rsvpEnsureCurrentEventLink({silent:true});
  rsvpRenderClubSelect();
  rsvpRenderSavedBox();
  const {members,responses,counts}=_rsvpStats();
  /* 제목 옆 요약은 카드를 **접었을 때** 보는 것입니다. 펼치면 바로 아래 본문이
   같은 말을 하므로 인원만 남깁니다 (운영자 2026-08-12 "뭔가 중복 아냐?").
   「늦음」은 뺐습니다 — 참가자가 늦음을 설정할 경로가 없어(v1.10.592) 늘 0입니다.
   현장 지각은 임원이 팀 명단에서 표시하고, 그 수는 임원 콘솔이 보여 줍니다. */
if(summary)summary.textContent=_rsvpId?`(${counts.total}명 확정)`:'';
  if(!members.length){
    box.className='rsvp-panel';
    box.innerHTML=`<div class="rsvp-create-box">
      <div class="rsvp-create-title">참가자 등록 필요</div>
      <button class="rsvp-action-btn primary soft" onclick="teamLiveSetupParticipants()">참가자 세팅</button>
    </div>`;
    renderAutoFlowDashboard();
    return;
  }
  box.className='rsvp-panel';
  box.innerHTML=`
    <div class="rsvp-current rsvp-import-only">
      <div class="rsvp-current-top">
        <div>
          <div class="rsvp-current-k">${_rsvpId?'팀전 링크':'링크 공유 준비'}</div>
          <div class="rsvp-current-meta">선수 ${counts.total}명 확정</div>
        </div>
      </div>
      <div class="rsvp-current-actions">
        <button class="rsvp-action-btn primary soft share share-primary" onclick="rsvpShareLink()"><img src="icons/lucide/share-2.svg" alt="">공유하기</button>
        <button class="rsvp-action-btn primary soft" onclick="teamLiveOpenPlayers()">참가자 수정</button>
      </div>
    </div>
    ${_rsvpId?_rsvpAdminRosterHtml(members,responses):''}`;
  renderAutoFlowDashboard();
  _teamWarmShareLink();
}
function _rsvpGuestRowHtml(item){
  const r=item.response||item;
  const g=item.guest||r.guest||{};
  const status=_rsvpGuestEffectiveStatus(g,r);
  const updated=r.updatedAt?new Date(r.updatedAt).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit'}):'';
  return `<div class="rsvp-row guest">
    <div>
      <div class="rsvp-name">${esc(g.name||'게스트 이름 없음')} <span class="rsvp-meta">(${esc(g.gender||'성별?')} · ${esc(g.grade||'급수?')})</span></div>
      <div class="rsvp-meta">신청자 ${esc(r.memberName||r.name||'확인 필요')}${r.club?` · ${esc(r.club)}`:''}${updated?` · ${esc(updated)}`:''}</div>
    </div>
    <span class="rsvp-badge ${esc(status)}">G ${esc(_rsvpStatusLabel(status))}</span>
  </div>`;
}
function _rsvpRowHtml(r,warn){
  const guestList=_rsvpResponseGuests(r);
  const guest=guestList.length?` · 게스트 ${guestList.map(g=>{
    const status=_rsvpGuestEffectiveStatus(g,r);
    return `${g.name}(${g.gender||'성별?'}/${g.grade||'급수?'}${_rsvpIsLate(status)?'·늦음':'·정상'})`;
  }).join(', ')}`:'';
  const partner=r.partnerRequest&&r.partnerRequest.memberName?` · P ${r.partnerRequest.memberName}`:'';
  const updated=r.updatedAt?new Date(r.updatedAt).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit'}):'';
  return `<div class="rsvp-row ${warn?'warn':''}">
    <div>
      <div class="rsvp-name">${esc(r.memberName||r.name||'이름 없음')}${guest?esc(guest):''}</div>
      <div class="rsvp-meta">${esc(r.club||'')} ${partner?esc(partner):''} ${updated?`· ${esc(updated)}`:''}${r.note?` · ${esc(r.note)}`:''}</div>
    </div>
    <div class="rsvp-actions">
      <span class="rsvp-badge ${esc(_rsvpNormalizeLateStatus(r.status))}">${esc(_rsvpStatusLabel(r.status))}</span>
      <button class="rsvp-action-btn ready ${!_rsvpIsLate(r.status)?'primary':''}" onclick="rsvpSetResponseStatus('${esc(r.memberId||r.id)}','none')">정상</button>
      <button class="rsvp-action-btn late-status ${_rsvpIsLate(r.status)?'primary':''}" onclick="rsvpSetResponseStatus('${esc(r.memberId||r.id)}','late')">늦음</button>
    </div>
  </div>`;
}
async function rsvpSetResponseStatus(memberId,status){
  if(!_rsvpId||!memberId)return;
  const adminView=_rsvpAdminViewSnapshot();
  _rsvpAdminPanelOpen=adminView.open;
  const rosterMap=_rsvpRosterMemberMap();
  const member=rosterMap.get(memberId);
  const prev=_rsvpResponses?.[memberId]||{};
  if(!member&&!prev.memberName&&!prev.name)return;
  const profile=_rsvpMergedMemberProfile(memberId,prev,rosterMap);
  const nextStatus=_rsvpIsLate(status)?'late':'none';
  const payload={
    ...prev,
    ...profile,
    status:nextStatus,
    updatedAt:Date.now(),
    source:'admin-rsvp'
  };
  _rsvpResponses[memberId]=payload;
  const name=payload.memberName||payload.name||'';
  const liveKey=name?_liveKey(name):'';
  if(liveKey){
    if(nextStatus==='late')_liveLate[liveKey]={name,team:'',ts:Date.now(),source:'admin-late'};
    else delete _liveLate[liveKey];
  }
  if(_fbDb){
    const updates={};
    updates[_rsvpPath()+'/responses/'+memberId]=payload;
    if(_liveOn&&_liveId&&liveKey){
      const effect=TeamDeskGuard.effect({type:'team-official-late',playerName:name,late:nextStatus==='late'});
      updates['live/'+_liveId+'/deskHistory/'+effect]=firebase.database.ServerValue.TIMESTAMP;
      updates['live/'+_liveId+'/late/'+liveKey]=nextStatus==='late'
        ?{name,team:'',source:'admin-late',ts:firebase.database.ServerValue.TIMESTAMP}
        :null;
    }
    await _fbDb.ref().update(updates).catch(()=>{});
  }
  if(!rsvpRefreshAdminContext(adminView))rsvpRenderPreservingAdmin(adminView);
}
async function rsvpSetGuestStatus(memberId,guestIndex,status){
  if(!_rsvpId||!memberId)return;
  const nextStatus=_rsvpIsLate(status)?'late':'none';
  const adminView=_rsvpAdminViewSnapshot();
  _rsvpAdminPanelOpen=adminView.open;
  const prev=_rsvpResponses?.[memberId]||{};
  const rosterMap=_rsvpRosterMemberMap();
  const profile=_rsvpMergedMemberProfile(memberId,prev,rosterMap);
  const rawGuests=Array.isArray(prev.guests)?prev.guests.slice():[];
  if(prev.guest){
    const single=_rsvpNormalizeGuestForTeam(prev.guest,profile.ageGroup||'40대');
    const exists=single&&rawGuests.some(g=>{
      const item=_rsvpNormalizeGuestForTeam(g,profile.ageGroup||'40대');
      return item&&[item.name,item.gender,item.grade,item.ageGroup].join('|')===[single.name,single.gender,single.grade,single.ageGroup].join('|');
    });
    if(single&&!exists)rawGuests.push(prev.guest);
  }
  const guests=rawGuests.map(g=>_rsvpNormalizeGuestForTeam(g,profile.ageGroup||'40대')).filter(Boolean);
  const idx=parseInt(guestIndex,10);
  if(!Number.isFinite(idx)||idx<0||idx>=guests.length)return;
  guests[idx]={...guests[idx],status:nextStatus};
  const payload={
    ...prev,
    ...profile,
    status:prev.status||'none',
    guest:guests[0]||null,
    guests,
    updatedAt:Date.now(),
    source:'admin-rsvp'
  };
  _rsvpResponses[memberId]=payload;
  if(_fbDb){
    await _fbDb.ref(_rsvpPath()+'/responses/'+memberId).set(payload).catch(()=>{});
  }
  if(!rsvpRefreshAdminContext(adminView))rsvpRenderPreservingAdmin(adminView);
}
async function rsvpSetPartnerRequest(memberId){
  if(!_rsvpId||!memberId)return;
  const adminView=_rsvpAdminViewSnapshot();
  _rsvpAdminPanelOpen=adminView.open;
  const rosterMap=_rsvpRosterMemberMap();
  const member=rosterMap.get(memberId);
  if(!member)return;
  const select=document.getElementById('rsvpAdminP_'+memberId);
  const partnerId=select?select.value:'';
  const partner=rosterMap.get(partnerId);
  const prev=_rsvpResponses?.[memberId]||{};
  const status=_rsvpNormalizeLateStatus(prev.status);
  const now=Date.now();
  const profile=_rsvpMergedMemberProfile(memberId,prev,rosterMap);
  const payload={
    ...prev,
    ...profile,
    status,
    partnerRequest:partner?{
      memberId:partner.id,
      memberName:partner.name,
      grade:partner.grade||'C',
      gender:partner.gender||'남',
      updatedAt:now,
      source:'admin-rsvp'
    }:null,
    updatedAt:now,
    source:'admin-rsvp'
  };
  _rsvpResponses[memberId]=payload;
  if(partner){
    const pPrev=_rsvpResponses?.[partner.id]||{};
    const partnerProfile=_rsvpMergedMemberProfile(partner.id,pPrev,rosterMap);
    const partnerPayload={
      ...pPrev,
      ...partnerProfile,
      status:_rsvpNormalizeLateStatus(pPrev.status),
      partnerRequest:{
        memberId:member.id,
        memberName:member.name,
        grade:member.grade||'C',
        gender:member.gender||'남',
        updatedAt:now,
        source:'admin-rsvp'
      },
      updatedAt:now,
      source:'admin-rsvp'
    };
    _rsvpResponses[partner.id]=partnerPayload;
  }else if(prev.partnerRequest&&prev.partnerRequest.memberId&&_rsvpResponses[prev.partnerRequest.memberId]?.partnerRequest?.memberId===memberId){
    const pId=prev.partnerRequest.memberId;
    _rsvpResponses[pId]={..._rsvpResponses[pId],partnerRequest:null,updatedAt:now,source:'admin-rsvp'};
  }
  if(_fbDb){
    await _fbDb.ref(_rsvpPath()+'/responses/'+memberId).set(payload).catch(()=>{});
    if(partner){
      await _fbDb.ref(_rsvpPath()+'/responses/'+partner.id).set(_rsvpResponses[partner.id]).catch(()=>{});
    }else if(prev.partnerRequest&&prev.partnerRequest.memberId&&_rsvpResponses[prev.partnerRequest.memberId]){
      await _fbDb.ref(_rsvpPath()+'/responses/'+prev.partnerRequest.memberId).set(_rsvpResponses[prev.partnerRequest.memberId]).catch(()=>{});
    }
  }
  if(!rsvpRefreshAdminContext(adminView))rsvpRenderPreservingAdmin(adminView);
}
function _rsvpBracketHasStarted(){
  if(!currentMatches.length)return false;
  if(_liveOn)return true;
  return currentMatches.some((_,i)=>_isMatchDone(i));
}
function _rsvpClearUnstartedBracket(){
  if(!currentMatches.length)return;
  _captureUndoSnapshot('참가자 불러오기 전');
  const keepFree=!_teamUsesFixedTeams();
  teamAssignment=null;
  _teamModeOverride=keepFree?false:null;
  _teamWanted=!keepFree;
  captains={blue:{leader:'',sub:''},white:{leader:'',sub:''}};
  temporaryOperators=[];
  currentMatches=[];
  currentParticipants=[];
  currentSettings={};
  _teamParticipantSourceRsvpId=null;
  Object.keys(winOverride).forEach(k=>delete winOverride[k]);
  _resetScoreboard();
  const result=document.getElementById('resultArea');
  if(result)result.classList.add('hidden');
  const teamWrap=document.getElementById('teamListWrap');
  if(teamWrap)teamWrap.classList.remove('show');
  updateTeamModeBadge();
  hideErr();
  rsvpPushEventState();
}
function rsvpImportAttendees(){
  alert('팀전 참가자는 응답으로 불러오지 않습니다. 관리자가 참가자 명단을 직접 세팅해 주세요.');
  teamLiveSetupParticipants();
}
function _legacyRsvpImportAttendees(){
  const {responses,counts}= _rsvpStats();
  const attendees=responses.filter(r=>_rsvpIsAttending(r.status)||_rsvpResponseGuests(r).some(g=>_rsvpIsAttending(_rsvpGuestEffectiveStatus(g,r))));
  const memberAttendees=attendees.filter(r=>_rsvpIsAttending(r.status));
  const importCount=(counts.attend||0)+(counts.guest||0);
  const rosterMap=_rsvpRosterMemberMap();
  if(!attendees.length||importCount===0){alert('참가자가 아직 없습니다.');return;}
  if(currentMatches.length){
    if(_rsvpBracketHasStarted()){
      alert('이미 진행되었거나 결과가 입력된 기존 대진표가 있습니다.\n기록 보호를 위해 자동 초기화하지 않습니다.\n필요하면 전체 초기화 후 다시 가져와 주세요.');
      return;
    }
    if(!confirm('기존 대진표가 아직 남아 있습니다.\n미진행 대진표를 초기화하고 참가자를 불러올까요?'))return;
  }
  if(_directPlayers.length&&!confirm(`현재 참가자 ${_directPlayers.length}명을 지우고 응답자 ${importCount}명으로 교체할까요?`))return;
  if(_liveId||_teamStoredLiveId()){
    if(!_teamConfirmDetachLiveBeforeChange('참가자 불러오기'))return;
  }
  if(currentMatches.length)_rsvpClearUnstartedBracket();
  if(_liveId||_teamStoredLiveId())_teamResetLocalLiveState(_liveId||_teamStoredLiveId());
  _teamParticipantSourceRsvpId=_rsvpId||null;
  const next=[];
  const seen=new Set();
  const usedNames=new Set();
  const finalNameByMemberId=new Map();
  const uniqueName=(name,isGuest)=>{
    if(!usedNames.has(name)){
      usedNames.add(name);
      return name;
    }
    const suffix=isGuest?'게스트':'동명이인';
    let candidate=`${name}(${suffix})`;
    let n=2;
    while(usedNames.has(candidate))candidate=`${name}(${suffix}${n++})`;
    usedNames.add(candidate);
    return candidate;
  };
  const add=(p,scope='member')=>{
    const rawName=(p.name||'').trim();
    const key=`${scope}|${_rsvpNameKey(rawName)}|${p.club||''}`;
    if(!rawName||seen.has(key))return '';
    seen.add(key);
    const name=uniqueName(rawName,!!p.isGuest);
    const gender=p.gender||'남';
    const grade=p.grade||levelToGrade(p.level||4,gender)||'C';
    next.push({
      memberId:p.memberId||'',
      name,
      grade,
      gender,
      ...(Number.isFinite(p.skillRating)?{skillRating:p.skillRating}:{}), level:p.level||gradeToLevel(grade,gender)||4,
      ageGroup:p.ageGroup||'40대',
      ...(p.clubId?{clubId:p.clubId}:{}),club:p.club||'',
      isGuest:!!p.isGuest,
      isClubOfficial:!!p.isClubOfficial
    });
    return name;
  };
  attendees.forEach(r=>{
    let memberName='';
    const memberId=r.memberId||r.id;
    const memberProfile=_rsvpMergedMemberProfile(memberId,r,rosterMap);
    if(_rsvpIsAttending(r.status)){
      memberName=add(memberProfile,'member');
    }
    if(memberName&&memberId)finalNameByMemberId.set(memberId,memberName);
    _rsvpResponseGuests(r).forEach((g,idx)=>{
      if(!_rsvpIsAttending(_rsvpGuestEffectiveStatus(g,r)))return;
      add({
        name:g.name,
        grade:g.grade||'C',
        gender:g.gender||'남',
        ageGroup:g.ageGroup||memberProfile.ageGroup||'40대',
        club:memberProfile.club||r.club,
        isGuest:true
      },`guest:${_rsvpNameKey(r.memberName||r.name||'')}:${idx}`);
    });
  });
  const rsvpPairs=[];
  const pairKeys=new Set();
  const pairUsedNames=new Set();
  memberAttendees.forEach(r=>{
    const memberId=r.memberId||r.id;
    const a=finalNameByMemberId.get(memberId);
    const req=r.partnerRequest||null;
    const partnerId=req?.memberId||req?.id||'';
    const b=partnerId?finalNameByMemberId.get(partnerId):'';
    if(!a||!b||a===b)return;
    const key=[a,b].sort().join('|');
    if(pairKeys.has(key)||pairUsedNames.has(a)||pairUsedNames.has(b))return;
    pairKeys.add(key);
    pairUsedNames.add(a);
    pairUsedNames.add(b);
    rsvpPairs.push([a,b]);
  });
  _directPlayers=next;
  _partners=rsvpPairs.map((members,i)=>({
    id:'p_rsvp_'+Date.now()+'_'+i,
    members,
    color:PARTNER_COLORS[i%PARTNER_COLORS.length],
    source:'rsvp'
  }));
  _lastRsvpImportSummary={
    attend:next.filter(p=>!p.isGuest).length,
    late:counts.plan||0,
    guest:next.filter(p=>p.isGuest).length,
    partner:_partners.length,
    ts:Date.now()
  };
  teamAssignment=null;
  captains={blue:{leader:'',sub:''},white:{leader:'',sub:''}};
  temporaryOperators=[];
  renderDirectPlayerList();
  syncDirectToPaste();
  updateTeamModeBadge();
  switchNav('main');
  scheduleSave();
  _autoFlowSetSection('sec-players',true,true);
  const playersCard=document.getElementById('sec-players');
  if(playersCard){
    setTimeout(()=>playersCard.scrollIntoView({behavior:'smooth',block:'start'}),30);
  }
  renderAutoFlowDashboard();
}
async function rsvpStopLink(){
  if(!_rsvpId)return;
  if(!confirm('팀전 링크를 종료할까요?\n이미 보낸 링크에서는 더 이상 본인 확인과 실중계 연결을 사용할 수 없습니다.'))return;
  await _rsvpClearActiveLinkData();
  rsvpRender();
  renderAutoFlowDashboard();
}

/* ═══ ROSTER MANAGEMENT ═══ */
const ROSTER_KEY='badminton_rosters_v1';
let rosters={clubs:[]};
let _editingClubId=null;
let _editingMemberIdx=null;
let _collapsedClubs=new Set();
let _memberGrade='D';
let _memberGender='남';
let _memberAge='40대';
let _importClubIdx=0;
let _rosterSort='reg'; // 'reg' | 'name' | 'level' | 'gender'
let _rosterQuery='';

function setRosterSort(mode){
  _rosterSort=mode;
  ['reg','name','level','gender'].forEach(m=>{
    const btn=document.getElementById('rsb-'+m);
    if(btn) btn.classList.toggle('active', m===mode);
  });
  renderClubList();
}
function setRosterQuery(q){
  _rosterQuery=String(q||'').trim();
  renderClubList();
}
function _rosterInitials(text){
  const CHO=['ㄱ','ㄲ','ㄴ','ㄷ','ㄸ','ㄹ','ㅁ','ㅂ','ㅃ','ㅅ','ㅆ','ㅇ','ㅈ','ㅉ','ㅊ','ㅋ','ㅌ','ㅍ','ㅎ'];
  return String(text||'').split('').map(ch=>{
    const code=ch.charCodeAt(0)-0xAC00;
    return code>=0&&code<=11171?CHO[Math.floor(code/588)]:ch;
  }).join('');
}

function loadRosters(){
  try{
    const raw=localStorage.getItem(ROSTER_KEY);
    if(raw){
      rosters=JSON.parse(raw);
      if(!rosters.clubs) rosters.clubs=[];
      // 명부 레벨 마이그레이션
      if((rosters._lvVersion||1)<LV_VERSION){
        rosters.clubs=rosters.clubs.map(club=>({
          ...club,
          members:(club.members||[]).map(migratePlayerLevel)
        }));
        rosters._lvVersion=LV_VERSION;
        saveRosters(); // 마이그레이션 결과 즉시 저장
      }
    } else {
      rosters={clubs:[]};
    }
  }
  catch(e){rosters={clubs:[]};}
}
function saveRosters(){
  try{localStorage.setItem(ROSTER_KEY,JSON.stringify({...rosters,_lvVersion:LV_VERSION}));}catch(e){}
  _rsvpSyncImportedPlayersFromRoster();
  rsvpSyncRosterChange();
}

function addClub(){
  if(rosters.clubs.length>=10){alert('클럽은 최대 10개까지 등록할 수 있습니다.');return;}
  const id='club_'+Date.now();
  rosters.clubs.push({id,name:'클럽 '+(rosters.clubs.length+1),members:[]});
  saveRosters();renderClubList();
}
function deleteClub(id){
  const club=rosters.clubs.find(c=>c.id===id);
  if(!confirm((club?club.name:'이 클럽')+' 클럽을 삭제하시겠습니까?'))return;
  rosters.clubs=rosters.clubs.filter(c=>c.id!==id);
  saveRosters();renderClubList();
}
function updateClubName(id,name){
  const c=rosters.clubs.find(c=>c.id===id);
  if(c){c.name=name.trim()||'클럽';saveRosters();}
}

function refreshRosterAfterCapture(data){
  rosters=data;
  renderClubList();
}

function renderClubList(){
  const el=document.getElementById('clubListEl');
  const empty=document.getElementById('rosterEmpty');
  const countEl=document.getElementById('clubCount');
  const btnAdd=document.getElementById('btnAddClub');
  const sortBar=document.getElementById('rosterSortBar');
  if(!el)return;
  const n=rosters.clubs.length;
  document.querySelectorAll('[data-roster-export]').forEach(button=>{button.hidden=!n;});
  if(countEl)countEl.textContent=n;
  if(btnAdd){btnAdd.disabled=n>=10;btnAdd.style.opacity=n>=10?'.4':'1';}
  if(!n){
    el.innerHTML='';
    if(empty)empty.style.display='';
    if(sortBar)sortBar.style.display='none';
    return;
  }
  if(empty)empty.style.display='none';
  if(sortBar)sortBar.style.display='flex';
  const GC={7:'lv6',6:'lv6',5:'lv5',4:'lv4',3:'lv3',2:'lv2',1:'lv1',0:'lv1'};
  const q=_rosterQuery.toLowerCase();
  const hasQuery=!!q;
  const genderRank=g=>String(g||'').startsWith('남')?0:String(g||'').startsWith('여')?1:2;
  const cards=rosters.clubs.map(club=>{
    const collapsed=_collapsedClubs.has(club.id)&&!hasQuery;

    // 정렬 적용 — 원본 인덱스 보존
    let indexed=club.members.map((m,mi)=>({...m,_origIdx:mi}));
    if(hasQuery){
      indexed=indexed.filter(m=>{
        const hay=[m.name,_rosterInitials(m.name),m.grade,m.gender,m.ageGroup,m.membershipStatus==='withdrawn'?'탈퇴':m.isClubOfficial?'클럽 임원':''].join(' ').toLowerCase();
        return hay.includes(q);
      });
      if(!indexed.length)return '';
    }
    if(_rosterSort==='name'){
      indexed.sort((a,b)=>a.name.localeCompare(b.name,'ko'));
    } else if(_rosterSort==='level'){
      indexed.sort((a,b)=>effLevel(b)-effLevel(a) || a.name.localeCompare(b.name,'ko'));
    } else if(_rosterSort==='gender'){
      indexed.sort((a,b)=>genderRank(a.gender)-genderRank(b.gender) || a.name.localeCompare(b.name,'ko'));
    }
    const withdrawn=club.members.filter(m=>m.membershipStatus==='withdrawn').length;
    const countText=hasQuery?`${indexed.length}/${club.members.length}명`:withdrawn?`활동 ${club.members.length-withdrawn}명 · 탈퇴 ${withdrawn}명`:`${club.members.length}명`;

    const mrows=indexed.map((m)=>`<div class="club-member-row">
        <span class="cmr-name">${esc(m.name)}${m.membershipStatus==='withdrawn'?'<span class="club-member-withdrawn">탈퇴</span>':m.isClubOfficial?'<span class="club-official-badge">임원</span>':''}</span>
        <span class="cmr-meta"><span class="lv-badge ${GC[m.level]||'lv3'}">${m.grade}</span> ${m.gender} · ${m.ageGroup||'40대'}${Number.isFinite(m.skillRating)?' · 실력 '+(m.skillRating+5).toFixed(2):''}</span>
        <button class="cmr-edit" onclick="editMember('${club.id}',${m._origIdx})" title="수정">✏</button>
        <button class="cmr-del" onclick="deleteMember('${club.id}',${m._origIdx})" title="삭제">✕</button>
      </div>`).join('');
    return `<div class="club-card">
      <div class="club-card-head" style="cursor:pointer;" onclick="toggleClubCollapse('${club.id}',event)">
        <button class="collapse-btn${collapsed?' collapsed':''}" title="${collapsed?'펼치기':'접기'}">▾</button>
        <input class="club-name-input" value="${esc(club.name)}"
          onchange="updateClubName('${club.id}',this.value)"
          onblur="updateClubName('${club.id}',this.value)"
          onclick="event.stopPropagation()">
        <span style="font-size:.65rem;color:var(--dim);flex-shrink:0;">${countText}</span>
        <button class="btn btn-ghost btn-sm roster-use-btn"
          onclick="event.stopPropagation();openImportFromClub('${club.id}')">대진에 넣기</button>
        <button class="btn btn-ghost btn-sm"
          style="font-size:.65rem;padding:4px 7px;flex-shrink:0;"
          onclick="event.stopPropagation();deleteClub('${club.id}')">🗑</button>
      </div>
      <div class="club-card-body${collapsed?' hidden':''}">
        ${mrows||'<div class="dir-empty" style="padding:10px;font-size:.74rem;">회원이 없습니다</div>'}
        <button class="club-add-btn" onclick="openAddMemberModal('${club.id}')">+ 회원 추가</button>
      </div>
    </div>`;
  }).filter(Boolean);
  el.innerHTML=cards.length?cards.join(''):`<div class="dir-empty" style="padding:18px;font-size:.78rem;">검색 결과가 없습니다.</div>`;
}

function openAddMemberModal(clubId){
  _editingClubId=clubId;
  _editingMemberIdx=null;
  const club=rosters.clubs.find(c=>c.id===clubId);
  const mt=document.getElementById('memberModalTitle');
  if(mt)mt.textContent='👤 '+(club?club.name:'')+'에 회원 추가';
  const sb=document.getElementById('memberSaveBtn');if(sb)sb.textContent='💾 저장';
  document.getElementById('memberName').value='';
  const errEl=document.getElementById('memberErrMsg');if(errEl)errEl.textContent='';
  _memberGrade='D';_memberGender='남';_memberAge='40대';
  selectMemberSkill(0);
  setMemberRatingDisplay(null);
  const official=document.getElementById('memberOfficial');if(official)official.checked=false;
  document.querySelectorAll('#memberGradeBtns .grade-sel-btn').forEach(b=>b.classList.toggle('sel',b.dataset.grade==='D'));
  document.querySelectorAll('#memberGenderBtns .gender-sel-btn').forEach(b=>{
    b.classList.remove('sel-m','sel-f');
    if(b.dataset.gender==='남')b.classList.add('sel-m');
  });
  document.getElementById('addMemberModal').classList.remove('hidden');
  setTimeout(()=>document.getElementById('memberName').focus(),120);
}
function closeMemberModal(){document.getElementById('addMemberModal').classList.add('hidden');}

function selectMemberAge(age){
  _memberAge=age;
  document.querySelectorAll('#memberAgeBtns .age-sel-btn').forEach(b=>
    b.classList.toggle('sel', b.dataset.age===age));
}
function selectMemberGrade(grade){
  _memberGrade=grade;
  document.querySelectorAll('#memberGradeBtns .grade-sel-btn').forEach(b=>b.classList.toggle('sel',b.dataset.grade===grade));
}
function selectMemberGender(g){
  _memberGender=g;
  document.querySelectorAll('#memberGenderBtns .gender-sel-btn').forEach(b=>{
    b.classList.remove('sel-m','sel-f');
    if(b.dataset.gender===g)b.classList.add(g==='남'?'sel-m':'sel-f');
  });
}

function saveMember(){
  const name=document.getElementById('memberName').value.trim();
  const errEl=document.getElementById('memberErrMsg');
  if(!name){document.getElementById('memberName').focus();return;}
  const club=rosters.clubs.find(c=>c.id===_editingClubId);
  if(!club)return;
  const skillStep=rosterSkillStep(document.getElementById('memberSkill')?.value);
  const level=rosterSkillLevel({...(_editingMemberIdx===null?{}:club.members[_editingMemberIdx]),grade:_memberGrade,gender:_memberGender,ageGroup:_memberAge,skillStep});
  const isClubOfficial=!!document.getElementById('memberOfficial')?.checked;
  if(_editingMemberIdx===null){
    // ── 신규 추가 (중복 방지) ──
    if(club.members.some(m=>m.name===name)){
      if(errEl)errEl.textContent='⚠ "'+name+'"은 이미 등록된 회원입니다.';
      document.getElementById('memberName').select();return;
    }
    if(errEl)errEl.textContent='';
    club.members.push({name,grade:_memberGrade,gender:_memberGender,level,skillStep,ageGroup:_memberAge,isClubOfficial});
    saveRosters();renderClubList();renderDirectPlayerList();
    document.getElementById('memberName').value='';
    selectMemberSkill(0);
    document.getElementById('memberName').focus();
  } else {
    // ── 기존 수정 (본인 제외 중복 방지) ──
    if(club.members.some((m,i)=>m.name===name&&i!==_editingMemberIdx)){
      if(errEl)errEl.textContent='⚠ "'+name+'"은 이미 등록된 회원입니다.';
      document.getElementById('memberName').select();return;
    }
    if(errEl)errEl.textContent='';
    club.members[_editingMemberIdx]={...club.members[_editingMemberIdx],name,grade:_memberGrade,gender:_memberGender,level,skillStep,ageGroup:_memberAge,isClubOfficial};
    saveRosters();renderClubList();renderDirectPlayerList();closeMemberModal();
  }
}

function deleteMember(clubId,idx){
  const club=rosters.clubs.find(c=>c.id===clubId);
  if(!club)return;
  const mname=club.members[idx]?.name||'이 회원';
  if(!confirm('"'+mname+'"을 삭제하시겠습니까?'))return;
  club.members.splice(idx,1);
  saveRosters();renderClubList();
}

/* ─── 대진표로 가져오기 ─── */
// Selection belongs to the named participant and source club throughout one visit.
const _importSelections=new Map();
let _teamImportDirectAdded=false;
function beginTeamImport(){
  _importSelections.clear();
  _teamImportDirectAdded=false;
  document.getElementById('teamImportQuery').value='';
  document.getElementById('teamDirectStatus').textContent='';
  document.getElementById('teamDirectAddBox').open=!rosters.clubs[_importClubIdx]?.members?.some(m=>m.membershipStatus!=='withdrawn');
  renderImportTabs();
  setImportSort('name');
  const dialog=document.getElementById('importModal');
  if(!dialog.open)dialog.showModal();
}
function openImportModal(){
  loadRosters();
  const preferred=_teamRosterBridge()?.preferredClubIndex?.(rosters.clubs,_directPlayers,{
    clubId:currentSettings?.rsvpClubId||localStorage.getItem(RSVP_CLUB_KEY)||''
  });
  _importClubIdx=Number.isInteger(preferred)&&preferred>=0?preferred:0;
  _importSort='name';
  beginTeamImport();
}
function openImportFromClub(clubId){
  loadRosters();
  const idx=rosters.clubs.findIndex(c=>c.id===clubId);
  _importClubIdx=idx>=0?idx:0;
  _importSort='name';
  switchNav('main');
  beginTeamImport();
}
function closeImportModal(){document.getElementById('importModal').close();}

function renderImportTabs(){
  const el=document.getElementById('importClubTabs');
  if(!el)return;
  el.innerHTML=rosters.clubs.length?`<div class="club-tabs-bar">${rosters.clubs.map((c,i)=>
    `<button class="ctab-btn${i===_importClubIdx?' active':''}" aria-pressed="${i===_importClubIdx}" onclick="selectImportClub(${i})">${esc(c.name)}</button>`
  ).join('')}</div>`:'';
}
function selectImportClub(idx){
  _importClubIdx=idx;
  document.getElementById('teamImportQuery').value='';
  document.getElementById('teamDirectAddBox').open=!rosters.clubs[idx]?.members?.some(m=>m.membershipStatus!=='withdrawn');
  _importSort='name';
  ['name','gender'].forEach(m=>{
    const btn=document.getElementById('isb-'+m);
    if(btn) btn.classList.toggle('active', m==='name');
  });
  renderImportTabs();
  renderImportMembers();
}

let _importSort='name'; // 'name' | 'gender'

function setImportSort(mode){
  _importSort=mode==='gender'?'gender':'name';
  ['name','gender'].forEach(m=>{
    const btn=document.getElementById('isb-'+m);
    if(btn) btn.classList.toggle('active', m===_importSort);
  });
  renderImportMembers();
}

function renderImportMembers(){
  const club=rosters.clubs[_importClubIdx],list=document.getElementById('importMemberList');
  const members=(club?.members||[]).filter(m=>m.membershipStatus!=='withdrawn');
  const hasMembers=!!members.length;
  document.getElementById('teamImportFilters').hidden=!hasMembers;
  list.hidden=!hasMembers;
  const query=document.getElementById('teamImportQuery').value.trim().toLocaleLowerCase();
  const alreadyIn=new Set(_directPlayers.map(p=>p.name));
  const indexed=members.filter(m=>!query||
    m.name.toLocaleLowerCase().includes(query)||_rosterInitials(m.name).includes(query));
  indexed.sort((a,b)=>Number(alreadyIn.has(a.name))-Number(alreadyIn.has(b.name))||
    (_importSort==='gender'&&a.gender!==b.gender?(a.gender==='남'?-1:1):0)||a.name.localeCompare(b.name,'ko'));
  list.innerHTML=indexed.map(m=>{
    const source=_importSelections.get(m.name);
    const reason=alreadyIn.has(m.name)?'등록됨':source&&source!==club.id?'다른 명부에서 선택됨':'';
    return `<label class="import-member-row${reason?' unavailable':''}">
      <input type="checkbox" class="import-chk" value="${esc(m.name)}" ${reason?'disabled':source?'checked':''}>
      <span class="team-import-name">${esc(m.name)}</span>
      <span class="team-import-info">${reason||esc([m.grade,m.gender].filter(Boolean).join(' · '))}</span>
    </label>`;
  }).join('')||(query?'<p class="dir-empty">검색 결과가 없습니다.</p>':'');
  updateTeamImportActions();
}
function updateTeamImportActions(){
  const choices=[...document.querySelectorAll('#importMemberList .import-chk:not(:disabled)')];
  const toggle=document.getElementById('teamImportToggle');
  const filtered=!!document.getElementById('teamImportQuery').value.trim();
  toggle.disabled=!choices.length;
  toggle.textContent=(filtered?'검색 결과 ':'전체 ')+(choices.length&&choices.every(c=>c.checked)?'해제':'선택');
  const submit=document.getElementById('teamImportSubmit'),count=_importSelections.size;
  submit.textContent=count?count+'명 등록':_teamImportDirectAdded?'완료':'선택한 선수 등록';
  submit.disabled=!count&&!_teamImportDirectAdded;
  document.getElementById('teamImportFooter').hidden=submit.disabled&&!rosters.clubs[_importClubIdx]?.members?.some(m=>m.membershipStatus!=='withdrawn');
}
function setTeamImportSelection(checkbox){
  const club=rosters.clubs[_importClubIdx];
  if(!club||checkbox.disabled||!checkbox.matches('.import-chk'))return;
  if(checkbox.checked)_importSelections.set(checkbox.value,club.id);
  else _importSelections.delete(checkbox.value);
  updateTeamImportActions();
}
function toggleSelectAll(){
  const club=rosters.clubs[_importClubIdx];
  if(!club)return;
  const choices=[...document.querySelectorAll('#importMemberList .import-chk:not(:disabled)')];
  const select=!choices.every(c=>c.checked);
  for(const c of choices){
    c.checked=select;
    if(select)_importSelections.set(c.value,club.id);else _importSelections.delete(c.value);
  }
  updateTeamImportActions();
}
function importSelected(){
  if(!_importSelections.size){
    if(_teamImportDirectAdded)closeImportModal();
    return;
  }
  // Resolve again at submission. A renamed or already registered player must
  // never be replaced by another member occupying their former list position.
  for(const [name,clubId] of _importSelections){
    const club=rosters.clubs.find(c=>c.id===clubId);
    const m=club?.members.find(member=>member.name===name&&member.membershipStatus!=='withdrawn');
    if(!m||_directPlayers.some(p=>p.name===name))continue;
    const clubName=club.name||m.club||'';
    _directPlayers.push({
      clubId:club.id,memberId:m.memberId||_rsvpMemberId({name,club:clubName}),name,grade:m.grade,
      ...(Number.isFinite(m.skillRating)?{skillRating:m.skillRating}:{}),level:m.level,
      gender:m.gender,ageGroup:m.ageGroup||'40대',club:clubName,isClubOfficial:!!m.isClubOfficial
    });
  }
  _importSelections.clear();
  closeImportModal();
  switchNav('main');
  renderDirectPlayerList();
  rsvpSyncRosterChange();
}

/* ── 회원 편집 ── */
function editMember(clubId,idx){
  _editingClubId=clubId;
  _editingMemberIdx=idx;
  const club=rosters.clubs.find(c=>c.id===clubId);
  if(!club||idx<0||idx>=club.members.length)return;
  const m=club.members[idx];
  const mt=document.getElementById('memberModalTitle');
  if(mt)mt.textContent='✏️ '+club.name+' 회원 수정';
  const sb=document.getElementById('memberSaveBtn');if(sb)sb.textContent='✏️ 수정 저장';
  document.getElementById('memberName').value=m.name;
  const errEl=document.getElementById('memberErrMsg');if(errEl)errEl.textContent='';
  _memberGrade=m.grade||'D';_memberGender=m.gender||'남';_memberAge=m.ageGroup||'40대';
  selectMemberSkill(m.skillStep);
  setMemberRatingDisplay(m);
  const official=document.getElementById('memberOfficial');if(official)official.checked=!!m.isClubOfficial;
  document.querySelectorAll('#memberGradeBtns .grade-sel-btn').forEach(b=>b.classList.toggle('sel',b.dataset.grade===_memberGrade));
  document.querySelectorAll('#memberGenderBtns .gender-sel-btn').forEach(b=>{
    b.classList.remove('sel-m','sel-f');
    if(b.dataset.gender===_memberGender)b.classList.add(_memberGender==='남'?'sel-m':'sel-f');
  });
  document.querySelectorAll('#memberAgeBtns .age-sel-btn').forEach(b=>b.classList.toggle('sel',b.dataset.age===_memberAge));
  document.getElementById('addMemberModal').classList.remove('hidden');
  setTimeout(()=>document.getElementById('memberName').focus(),120);
}

/* ── 클럽 접기/펼치기 ── */
function toggleClubCollapse(id,e){
  // 이름 입력란 클릭은 무시 (다른 버튼은 stopPropagation으로 처리)
  if(e&&e.target&&e.target.tagName==='INPUT')return;
  if(_collapsedClubs.has(id))_collapsedClubs.delete(id);
  else _collapsedClubs.add(id);
  renderClubList();
}

/* ── 명부 내보내기/불러오기 (JSON 파일) ── */
function exportRosters(){
  if(!rosters.clubs.length){alert('내보낼 클럽이 없습니다.');return;}
  const json=JSON.stringify(rosters,null,2);
  const blob=new Blob([json],{type:'application/json'});
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');
  const now=new Date();
  const stamp=now.getFullYear()+''+String(now.getMonth()+1).padStart(2,'0')+String(now.getDate()).padStart(2,'0');
  a.href=url;a.download='배드민턴_명부_'+stamp+'.json';
  document.body.appendChild(a);a.click();document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
function importRosters(evt){
  return window.importRosterTransfer(evt);
}

/* ── 구글 시트 CSV 내보내기 (외부 라이브러리 불필요) ── */
function exportRostersXLSX(){
  if(!rosters.clubs.length){alert('내보낼 클럽이 없습니다.');return;}
  const rows=[['클럽명','이름','급수','성별','클럽임원','실력보정','회원상태','밴드 이름']];
  rosters.clubs.forEach(club=>{
    if(!club.members.length){
      rows.push([club.name,'','','','']);
    } else {
      club.members.forEach(m=>rows.push([club.name,m.name,m.grade,m.gender,m.isClubOfficial?'Y':'',rosterSkillStep(m.skillStep),m.membershipStatus==='withdrawn'?'탈퇴':'활동',m.bandName||'']));
    }
  });
  // RFC 4180 CSV + UTF-8 BOM (구글시트/엑셀 한글 깨짐 방지)
  const csv='\uFEFF'+rows.map(r=>
    r.map(v=>'"'+String(v==null?'':v).replace(/"/g,'""')+'"').join(',')
  ).join('\r\n');
  const blob=new Blob([csv],{type:'text/csv;charset=utf-8'});
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');
  const now=new Date();
  const stamp=now.getFullYear()+''+String(now.getMonth()+1).padStart(2,'0')+String(now.getDate()).padStart(2,'0');
  a.href=url;a.download='배드민턴_명부_'+stamp+'.csv';
  document.body.appendChild(a);a.click();
  document.body.removeChild(a);URL.revokeObjectURL(url);
}

/* ── 구글 시트 CSV 불러오기 (외부 라이브러리 불필요) ── */
function importRostersXLSX(evt){
  const file=evt.target.files[0];if(!file)return;
  const reader=new FileReader();
  reader.onload=function(e){
    try{
      // BOM 제거
      let text=e.target.result;
      if(text.charCodeAt(0)===0xFEFF)text=text.slice(1);
      // CSV 파싱 (RFC 4180 — 쌍따옴표 필드 지원)
      const rows=_parseCSV(text).filter(r=>r.some(v=>v.trim()!==''));
      if(!rows.length){alert('파일에 데이터가 없습니다.');evt.target.value='';return;}
      // 헤더 행 자동 감지 (첫 5행 중 '클럽명' 또는 '이름' 포함 행)
      let startRow=0;
      for(let i=0;i<Math.min(5,rows.length);i++){
        const r=rows[i].map(v=>v.trim());
        if(r.some(v=>v==='클럽명'||v==='이름'||v==='club'||v==='name')){startRow=i+1;break;}
      }
      // 컬럼 인덱스 (헤더 기반 또는 기본 순서)
      const hdr=(rows[startRow-1]||[]).map(v=>v.trim().toLowerCase());
      const ci={
        club:_findCol(hdr,['클럽명','club','클럽']),
        name:_findCol(hdr,['이름','name','성명']),
        grade:_findCol(hdr,['급수','grade','등급']),
        gender:_findCol(hdr,['성별','gender','sex']),
        official:_findCol(hdr,['클럽임원','임원','official','clubofficial']),
        skill:_findCol(hdr,['실력보정','skillstep']),
        membership:_findCol(hdr,['회원상태','membershipstatus']),
        bandName:_findCol(hdr,['밴드 이름','bandname'])
      };
      if(ci.club<0)ci.club=0;if(ci.name<0)ci.name=1;
      if(ci.grade<0)ci.grade=2;if(ci.gender<0)ci.gender=3;

      const imported={};
      for(let i=startRow;i<rows.length;i++){
        const row=rows[i];
        const clubName=(row[ci.club]||'').trim();
        const name=(row[ci.name]||'').trim();
        if(!clubName||!name)continue;
        const grade=((row[ci.grade]||'').trim().toUpperCase())||'D';
        const genderRaw=(row[ci.gender]||'').trim();
        const validGrade=/^[SABCDE]$/.test(grade)?grade:'D';
        // 성별 정규화: 여/여자/여성/F/f/female/w → '여', 그 외 → '남'
        const gN=genderRaw.toLowerCase();
        const validGender=(gN.startsWith('여')||gN==='f'||gN.startsWith('fe')||gN==='w'||gN==='woman'||gN==='women')?'여':'남';
        const skillStep=rosterSkillStep(ci.skill>=0?row[ci.skill]:0);
        const level=rosterSkillLevel({grade:validGrade,gender:validGender,skillStep});
        const officialRaw=ci.official>=0?String(row[ci.official]||'').trim().toLowerCase():'';
        const isClubOfficial=['y','yes','1','true','임원','운영임원'].includes(officialRaw);
        if(!imported[clubName])imported[clubName]=[];
        if(!imported[clubName].some(m=>m.name===name))
          imported[clubName].push({name,grade:validGrade,gender:validGender,level,skillStep,isClubOfficial,
            ...(['탈퇴','withdrawn'].includes((row[ci.membership]||'').trim())?{membershipStatus:'withdrawn'}:{}),
            ...((row[ci.bandName]||'').trim()?{bandName:row[ci.bandName].trim()}:{})});
      }
      const clubNames=Object.keys(imported);
      if(!clubNames.length){
        alert('불러올 데이터가 없습니다.\n\n열 순서 확인: 클럽명 / 이름 / 급수 / 성별');
        evt.target.value='';return;
      }
      const hasExisting=rosters.clubs.length>0;
      if(hasExisting){
        const ans=confirm(
          '기존 명부를 불러온 데이터로 교체하시겠습니까?\n\n'+
          '확인 → 기존 명부를 지우고 교체\n취소 → 가져오기 취소 (아무 변경 없음)'
        );
        if(!ans){evt.target.value='';return;}
      }
      // 교체: 기존 명부를 지우고 새 데이터로 채우기
      rosters={clubs:[]};
      clubNames.forEach(cn=>{
        if(rosters.clubs.length>=10)return;
        rosters.clubs.push({id:'club_'+Date.now()+'_'+Math.random().toString(36).slice(2),name:cn,members:imported[cn]});
      });
      saveRosters();renderClubList();
      const total=rosters.clubs.reduce((s,c)=>s+c.members.length,0);
      alert('시트 불러오기 완료!\n클럽 '+rosters.clubs.length+'개 / 회원 '+total+'명');
    }catch(err){
      alert('파일 읽기 오류: '+err.message+'\n\n파일 형식: CSV (.csv)\n열 순서: 클럽명 / 이름 / 급수 / 성별');
    }
    evt.target.value='';
  };
  reader.readAsText(file,'utf-8');
}

/* RFC 4180 CSV 파서 (쌍따옴표 이스케이프 지원) */
function _parseCSV(text){
  const rows=[];let row=[],field='',inQ=false;
  for(let i=0;i<text.length;i++){
    const ch=text[i],nx=text[i+1];
    if(inQ){
      if(ch==='"'&&nx==='"'){field+='"';i++;}
      else if(ch==='"'){inQ=false;}
      else field+=ch;
    } else {
      if(ch==='"'){inQ=true;}
      else if(ch===','){row.push(field);field='';}
      else if(ch==='\r'&&nx==='\n'){row.push(field);rows.push(row);row=[];field='';i++;}
      else if(ch==='\n'||ch==='\r'){row.push(field);rows.push(row);row=[];field='';}

      else field+=ch;
    }
  }
  row.push(field);
  if(row.some(v=>v!==''))rows.push(row);
  return rows;
}

function _findCol(header,keys){
  for(const k of keys){const i=header.indexOf(k);if(i>=0)return i;}
  return -1;
}

/* ── 스케줄 컴팩션: 빈 코트에 이후 라운드 게임 당겨넣기 (반복 수렴) ── */
function compactSchedule(matches,settings){
  const maxIter=200;
  let iter=0,changed=true;
  while(changed&&iter++<maxIter){
    changed=false;
    matches.sort((a,b)=>a.round-b.round||a.court-b.court);
    for(let i=0;i<matches.length;i++){
      const m=matches[i];
      if(m.round===1)continue;
      const mp=new Set([m.team1A.name,m.team1B.name,m.team2C.name,m.team2D.name]);
      // 가장 이른 라운드부터 빈 코트 탐색
      for(let r=1;r<m.round;r++){
        const rm=matches.filter(x=>x.round===r);
        const usedC=new Set(rm.map(x=>x.court));
        // 가장 낮은 번호의 빈 코트 찾기
        let fc=0;
        for(let c=1;c<=settings.courts;c++){if(!usedC.has(c)){fc=c;break;}}
        if(!fc)continue;
        const usedP=new Set(rm.flatMap(x=>[x.team1A.name,x.team1B.name,x.team2C.name,x.team2D.name]));
        if([...mp].some(p=>usedP.has(p)))continue;
        m.round=r;m.court=fc;changed=true;break;
      }
    }
  }
  // 라운드 번호 재정렬 (빈 라운드 제거)
  const usedR=[...new Set(matches.map(m=>m.round))].sort((a,b)=>a-b);
  const rmap={};usedR.forEach((r,i)=>rmap[r]=i+1);
  matches.forEach(m=>m.round=rmap[m.round]);
  // 라운드 내 코트번호도 1부터 재정렬 (갭 제거)
  const byRound={};
  matches.forEach(m=>{(byRound[m.round]=byRound[m.round]||[]).push(m);});
  Object.values(byRound).forEach(rms=>{
    rms.sort((a,b)=>a.court-b.court);
    rms.forEach((m,i)=>m.court=i+1);
  });
}

/* ── 후반부 라운드 최적화: 경기 구성은 유지하고 미래 라운드 위치만 교환 ── */
function _lastCompletedRoundPlayers(completedMatches){
  if(!completedMatches.length)return new Set();
  const lastRound=Math.max(...completedMatches.map(m=>m.round));
  return new Set(completedMatches.filter(m=>m.round===lastRound)
    .flatMap(m=>[m.team1A.name,m.team1B.name,m.team2C.name,m.team2D.name]));
}

function _optimizeFutureRounds(matches,settings,previousRoundNames=new Set()){
  if(matches.length<2)return;
  const rounds=[...new Set(matches.map(m=>m.round))].sort((a,b)=>a-b);
  if(rounds.length<2)return;
  const players=m=>[m.team1A.name,m.team1B.name,m.team2C.name,m.team2D.name];
  const validRound=(round)=>{
    const names=matches.filter(m=>m.round===round).flatMap(players);
    return new Set(names).size===names.length;
  };
  const measure=()=>{
    let consecutive=0,lateSpike=0;
    let prev=new Set(previousRoundNames);
    rounds.forEach((round,idx)=>{
      const rms=matches.filter(m=>m.round===round);
      const names=rms.flatMap(players);
      names.forEach(name=>{if(prev.has(name))consecutive++;});
      // 큰 실력차 경기는 같은 조건이면 마지막 라운드보다 앞쪽에 분산한다.
      const lateWeight=(idx+1)/rounds.length;
      rms.forEach(m=>lateSpike+=Math.max(0,Math.abs(m.levelDiff||0)-2)*lateWeight);
      prev=new Set(names);
    });
    const sets=rounds.map(r=>new Set(matches.filter(m=>m.round===r).flatMap(players)));
    if(previousRoundNames.size)sets.unshift(new Set(previousRoundNames));
    const rest=_restRunStats(sets);
    const slots=Math.max(1,matches.length*4-(previousRoundNames.size?0:matches.filter(m=>m.round===rounds[0]).length*4));
    return {consecutive,lateSpike,rest,energy:Math.max(0,rest.worstExcess-1)*1000000+(rest.penalty+consecutive*50/slots)*1000+lateSpike};
  };
  const original=matches.map(m=>({round:m.round,court:m.court}));
  let globalBest=measure();
  let globalSlots=matches.map(m=>({round:m.round,court:m.court}));
  const better=(a,b)=>a.energy<b.energy;
  // Reorder whole rounds too: swapping single games cannot escape some full-court schedules.
  if(rounds.length<=8){
    const movable=rounds.slice(0,-1),last=rounds[rounds.length-1];
    const visit=(order,left)=>{
      if(left.length){for(const r of left)visit([...order,r],left.filter(x=>x!==r));return;}
      const source=[...order,last];
      matches.forEach((m,i)=>{m.round=rounds[source.indexOf(original[i].round)];m.court=original[i].court;});
      const next=measure();if(better(next,globalBest)){globalBest=next;globalSlots=matches.map(m=>({round:m.round,court:m.court}));}
    };
    visit([],movable);
  }
  const restarts=5,steps=8000;

  for(let restart=0;restart<restarts;restart++){
    matches.forEach((m,i)=>{m.round=original[i].round;m.court=original[i].court;});
    let current=measure();
    for(let step=0;step<steps;step++){
      const i=Math.floor(Math.random()*matches.length);
      const j=Math.floor(Math.random()*matches.length);
      if(i===j||matches[i].round===matches[j].round)continue;
      const a=matches[i],b=matches[j];
      const ar=a.round,ac=a.court,br=b.round,bc=b.court;
      a.round=br;a.court=bc;b.round=ar;b.court=ac;
      if(!validRound(ar)||!validRound(br)){
        a.round=ar;a.court=ac;b.round=br;b.court=bc;continue;
      }
      const next=measure();
      const progress=step/steps;
      const temperature=Math.max(20,1200*(1-progress));
      const accept=next.energy<=current.energy
        ||Math.random()<Math.exp((current.energy-next.energy)/temperature);
      if(accept){
        current=next;
        if(better(next,globalBest)){
          globalBest=next;
          globalSlots=matches.map(m=>({round:m.round,court:m.court}));
        }
      }else{
        a.round=ar;a.court=ac;b.round=br;b.court=bc;
      }
    }
  }
  matches.forEach((m,i)=>{m.round=globalSlots[i].round;m.court=globalSlots[i].court;});
}

/* ── 빈 코트 감지 및 경고 데이터 생성 ── */
function checkEmptyCourts(matches,settings,participants){
  const rounds=[...new Set(matches.map(m=>m.round))].sort((a,b)=>a-b);
  const lastR=Math.max(...rounds);
  const warns=[];
  rounds.forEach(r=>{
    if(r===lastR)return; // 마지막 라운드는 제외
    const rm=matches.filter(m=>m.round===r);
    const usedC=new Set(rm.map(m=>m.court));
    const fc=[];for(let c=1;c<=settings.courts;c++){if(!usedC.has(c))fc.push(c);}
    if(fc.length) warns.push({round:r,emptyCourts:fc});
  });
  return warns;
}

/* ════════════════════════════════
   모바일 탭 = 스크롤 이동 (화면 전환 X)
════════════════════════════════ */
let _mobileTab = 'dashboard';

function isMobile(){ return window.innerWidth <= 768; }

function switchMobileTab(tab){
  _mobileTab = tab;
  if(tab==='dashboard'){teamGoHome();return;}

  // 하단 탭 버튼 활성화
  document.querySelectorAll('.bnav-btn').forEach(b => b.classList.remove('active'));
  const btn = document.getElementById('bnav-' + tab);
  if(btn) btn.classList.add('active');

  // 명부 탭은 페이지 전환
  if(tab === 'roster'){
    switchNav('roster');
    window.scrollTo({top:0,behavior:'auto'});
    return;
  }

  // 메인 페이지로 복귀 (명부에서 돌아올 때)
  switchNav('main');
  if(tab === 'dashboard'){
    const el=document.getElementById(_liveOn?'teamMonitorTools':'autoFlowCard');
    if(el)el.scrollIntoView({behavior:'smooth',block:'start'});
    else window.scrollTo({top:0,behavior:'smooth'});
    return;
  }
  if(tab==='players'&&!_directPlayers.length&&!currentMatches.length){openImportModal();return;}
  if(tab === 'bracket' && typeof showTab==='function')showTab('bracket');
  if(tab === 'players')_teamForceOpenSection('sec-players');
  if(tab === 'players')document.getElementById('pageMain')?.classList.add('team-management-open');
  if(tab === 'result'){
    teamLiveOpenScoreboard();
    return;
  }

  // 모바일: 해당 섹션 앵커로 스크롤
  if(isMobile()){
    const targetMap = {
      players: 'sec-players',
      bracket: 'sec-bracket',
    };
    const targetId = targetMap[tab];
    const el = document.getElementById(targetId);
    // 단계별로 감춘 구역은 top 이 0 이라 제자리 스크롤이 된다 — 상황판으로 보낸다
    if(!el||el.offsetParent===null){
      syncBottomNav('dashboard');
      window.scrollTo({top:0,behavior:'smooth'});
      return;
    }
    if(el){
      if(el.tagName==='DETAILS')el.open=true;
      const offset = 8; // 약간의 여백
      const top = el.getBoundingClientRect().top + window.scrollY - offset;
      window.scrollTo({top, behavior:'smooth'});
    }
  }
}

function syncBottomNav(page){
  document.querySelectorAll('.bnav-btn').forEach(b => b.classList.remove('active'));
  const btn = document.getElementById('bnav-' + page);
  if(btn) btn.classList.add('active');
}

// 스크롤 위치에 따라 하단 탭 자동 활성화
function updateActiveBnavByScroll(){
  if(!isMobile()) return;
  if(!document.getElementById('pageMain')?.classList.contains('active'))return;
  const sections = [
    {id:'scoreboardSec', tab:'result'},
    {id:'sec-bracket',   tab:'bracket'},
    {id:'sec-players',   tab:'players'},
    {id:'autoFlowCard',  tab:'dashboard'},
  ];
  const scrollY = window.scrollY + 120;
  const active=sections
    .map(s=>({s,el:document.getElementById(s.id)}))
    .filter(x=>x.el&&x.el.offsetParent!==null)
    .map(x=>({tab:x.s.tab,top:x.el.getBoundingClientRect().top+window.scrollY}))
    .filter(x=>x.top<=scrollY)
    .sort((a,b)=>b.top-a.top)[0];
  if(!active)return;
  document.querySelectorAll('.bnav-btn').forEach(b => b.classList.remove('active'));
  const btn = document.getElementById('bnav-' + active.tab);
  if(btn) btn.classList.add('active');
}

let _scrollTimer;
// Ctrl+Z 되돌리기 단축키
window.addEventListener('keydown',(e)=>{
  if((e.ctrlKey||e.metaKey)&&e.key==='z'&&!e.shiftKey){
    const active=document.activeElement;
    // 입력 필드 안에서는 동작 안 함
    if(active&&(active.tagName==='INPUT'||active.tagName==='TEXTAREA')) return;
    e.preventDefault();
    undoAction();
  }
});

window.addEventListener('scroll', ()=>{
  clearTimeout(_scrollTimer);
  _scrollTimer = setTimeout(updateActiveBnavByScroll, 80);
}, {passive:true});

// mob-hide 전부 해제 (이제 모든 섹션 항상 표시)
window.addEventListener('resize', () => {
  document.querySelectorAll('.mob-hide').forEach(el => el.classList.remove('mob-hide'));
});

function _teamSamplePlayers(){
  const names=[
    ['연습01','A','남','40대'],['연습02','B','남','40대'],['연습03','A','여','40대'],['연습04','A','여','40대'],
    ['연습05','C','남','40대'],['연습06','C','남','40대'],['연습07','C','남','50대'],['연습08','C','남','40대'],
    ['연습09','B','남','40대'],['연습10','C','남','50대'],['연습11','B','남','40대'],['연습12','C','남','40대'],
    ['연습13','A','여','40대'],['연습14','A','여','40대'],['연습15','A','여','40대'],['연습16','B','남','40대'],
    ['연습17','B','남','40대'],['연습18','B','여','40대'],['연습19','B','남','40대'],['연습20','B','여','40대'],
    ['연습21','C','남','40대'],['연습22','C','남','50대'],['연습23','C','남','40대'],['연습24','C','여','40대'],
    ['연습25','C','남','40대'],['연습26','D','여','30대'],['연습27','D','남','40대'],['연습28','D','여','40대'],
    ['연습29','D','남','30대'],['연습30','D','여','30대']
  ];
  return names.map(([name,grade,gender,ageGroup])=>({
    name, grade, gender, level:gradeToLevel(grade,gender)||4,
    ageGroup:ageGroup||'40대', isGuest:false
  }));
}
function _teamSampleRoster(){
  return {
    id:TEAM_SAMPLE_CLUB_ID,
    name:'연습클럽',
    members:_teamSamplePlayers().map(({name,grade,gender,ageGroup})=>({name,grade,gender,ageGroup}))
  };
}
function _teamSampleResponses(){
  const out={};
  _rsvpSessionMembers().forEach((m,i)=>{
    const guests=i===2?[
      {name:'현장게스트A',gender:'남',grade:'C',ageGroup:'40대'},
      {name:'현장게스트A2',gender:'여',grade:'D',ageGroup:'40대'}
    ]:i===15?[{name:'현장게스트B',gender:'여',grade:'C',ageGroup:'40대'}]:[];
    out[m.id]={
      memberId:m.id, memberName:m.name, name:m.name, club:m.club||'연습클럽',
      grade:m.grade||'C', gender:m.gender||'남', ageGroup:m.ageGroup||'40대',
      status:i%6===0?'late':'none',
      guest:guests[0]||null,
      guests,
      party:i%7===0,
      updatedAt:Date.now()-i*60000,
      source:'sample-rsvp'
    };
  });
  return out;
}
function applyTeamSampleData(){
  _fbDb=null;
  _fbReady=false;
  const sampleRoster=_teamSampleRoster();
  rosters={clubs:[sampleRoster],_lvVersion:LV_VERSION};
  localStorage.setItem(RSVP_CLUB_KEY,TEAM_SAMPLE_CLUB_ID);
  _rsvpId='TFAKE201';
  _rsvpCreatedAt=Date.now()-3600000;
  const titleEl=document.getElementById('rsvpTitle');
  if(titleEl)titleEl.value='연습클럽 팀전 06.18';
  _directPlayers=_teamSamplePlayers();
  _teamWanted=true;
  _teamModeOverride=null;
  captains={blue:{leader:'연습01',sub:'연습09'},white:{leader:'연습13',sub:'연습17'}};
  teamAssignment=null;
  currentMatches=[];
  currentParticipants=[];
  currentSettings={};
  Object.keys(winOverride).forEach(k=>delete winOverride[k]);
  _resetScoreboard();
  document.getElementById('courts').value=4;
  document.getElementById('gamesPerPlayer').value=4;
  _rsvpResponses=_teamSampleResponses();
  renderDirectPlayerList();
  renderClubList();
  rsvpRenderClubSelect();
  rsvpRender();
  doTeamAssign();
  generate();
  setTimeout(()=>{
    _rsvpResponses=_teamSampleResponses();
    rsvpRender();
    renderDirectPlayerList();
    renderAutoFlowDashboard();
    showTab('bracket');
    const badge=document.getElementById('autoFlowBadge');
    if(badge)badge.textContent='샘플';
    setSaveStatus('','샘플 모드 · 저장 안 함');
  },280);
}

// 페이지 로드
window.addEventListener('DOMContentLoaded', () => {
  if(!isTeamSampleMode())checkSavedState();
  loadRosters();
  renderClubList();
  if(isTeamSampleMode()){
    applyTeamSampleData();
  } else {
    rsvpLoad();
    rsvpRender();
    updateTeamModeBadge(); // 팀전 기본 상태 반영
    updateSettingsMiniSummary();
    teamApplyParticipantHandoff();
  }
  // 버전 표시 반영
  const vEl=document.getElementById('appVersion');
  if(vEl) vEl.textContent='v'+APP_VERSION;
  // mob-hide 잔여 제거
  document.querySelectorAll('.mob-hide').forEach(el => el.classList.remove('mob-hide'));
  // 하단 탭 초기 활성화
  const btn = document.getElementById('bnav-dashboard');
  if(btn) btn.classList.add('active');
});

/* ═══ 서비스워커 등록 + 자동 업데이트 ═══
   network-first sw.js와 함께 동작. 새 버전 감지 시 자동으로 적용·새로고침하여
   PWA(홈 화면 설치본)도 항상 최신 코드를 받도록 한다. */
if('serviceWorker' in navigator){
  let _refreshing=false;
  // 새 서비스워커가 활성화되면 페이지 한 번 새로고침 (무한루프 방지 가드)
  navigator.serviceWorker.addEventListener('controllerchange', ()=>{
    if(_refreshing) return;
    _refreshing=true;
    location.reload();
  });
  window.addEventListener('load', ()=>{
    navigator.serviceWorker.register('sw.js').then(reg=>{
      // 즉시 업데이트 확인
      reg.update();
      // 새 버전이 설치 대기 중이면 즉시 활성화 요청
      reg.addEventListener('updatefound', ()=>{
        const nw=reg.installing;
        if(!nw) return;
        nw.addEventListener('statechange', ()=>{
          if(nw.state==='installed' && navigator.serviceWorker.controller){
            // 새 버전 설치 완료 → 대기 건너뛰고 활성화 (controllerchange가 reload 트리거)
            nw.postMessage && nw.postMessage('skipWaiting');
          }
        });
      });
    }).catch(()=>{});
    // 앱을 다시 포커스할 때마다 업데이트 확인 (백그라운드 복귀 시 최신화)
    document.addEventListener('visibilitychange', ()=>{
      if(document.visibilityState==='visible'){
        navigator.serviceWorker.getRegistration().then(r=>r&&r.update()).catch(()=>{});
      }
    });
  });
}
