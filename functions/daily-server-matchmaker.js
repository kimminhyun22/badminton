'use strict';

const crypto = require('crypto');
const waitPriority = require('./daily-wait-priority');
const lineupHistory = require('./daily-lineup-history');

const PARTNER_GAP_OK = 1.25;
const PARTNER_GAP_CAUTION = 2.25;
const PARTNER_GAP_HARD = 3;
const PARTNER_GAP_CORRECTION_LIMIT = 4.5;
const PARTNER_GAP_SYMMETRY_LIMIT = 1.5;
const TEAM_DIFF_TARGET = 1.5;
const TEAM_DIFF_LIMIT = 2;
const PARTNER_GAP_WEIGHT = 0.35;
const RECENT_SOFT_MIN = 6;
const RECENT_RECOVERY_MIN = 12;
const LATE_GRACE_MIN = 5;
const LATE_PRIORITY_GAMES = 2;
const FAIR_PRIORITY_GAP = 0.75;
const FAIR_FORCE_GAP = 1;
const FAIR_CORRECTION_GAP = 1.5;
const MAX_CANDIDATES = 22;
const AGE_BONUS = Object.freeze({'20대':0,'30대':-0.2,'40대':-0.5,'50대':-1.2,'60대+':-2});

function number(value, fallback = 0){
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function text(value){
  return String(value == null ? '' : value);
}

function status(value){
  if(value === 'lesson')return 'rest';
  if(value === 'last' || value === 'leaving')return 'done';
  return ['invited','planned','wait','playing','rest','done'].includes(value) ? value : 'wait';
}

function playerId(player){
  return text(player?.id);
}

function playerById(session, id){
  return (session.players || []).find(player=>playerId(player) === text(id)) || null;
}

function queueIds(item){
  if(Array.isArray(item?.playerIds) && item.playerIds.length)return item.playerIds.map(text).filter(Boolean);
  return [...(item?.t1Ids || item?.team1 || []), ...(item?.t2Ids || item?.team2 || [])].map(text).filter(Boolean);
}

function activeIds(match){
  if(Array.isArray(match?.playerIds) && match.playerIds.length)return match.playerIds.map(text).filter(Boolean);
  return [...(match?.t1Ids || match?.team1 || []), ...(match?.t2Ids || match?.team2 || [])].map(text).filter(Boolean);
}

function team1Ids(item){
  return (item?.t1Ids || item?.team1 || []).map(text).filter(Boolean);
}

function team2Ids(item){
  return (item?.t2Ids || item?.team2 || []).map(text).filter(Boolean);
}

function profileLineupKey(item){
  const a = team1Ids(item), b = team2Ids(item);
  return a.length === 2 && b.length === 2 && new Set([...a,...b]).size === 4
    ? JSON.stringify([a,b]) : '';
}

function hasProfileKeptLineup(item){
  return !!item?.profileKeptLineup && item.profileKeptLineup === profileLineupKey(item);
}

function effectiveLevel(player){
    if(Number.isFinite(player?.skillRating))return player.skillRating;
  const level = number(player?.level, 4);
  const female = player?.gender === 'F' || player?.gender === '여';
  return Math.round((level - (female ? 0.5 : 0) + (AGE_BONUS[player?.ageGroup] || 0)) * 10) / 10;
}

function teamLevel(team){
  return team.reduce((sum, player)=>sum + effectiveLevel(player), 0);
}

function teamDiff(team1, team2){
  return Math.round(Math.abs(teamLevel(team1) - teamLevel(team2)) * 10) / 10;
}

function teamDiffPenalty(diff){
  const value = Math.max(0, number(diff));
  let penalty = value * 360;
  if(value > TEAM_DIFF_TARGET)penalty += (value - TEAM_DIFF_TARGET) * 1600;
  if(value > TEAM_DIFF_LIMIT)penalty += 50000 + (value - TEAM_DIFF_LIMIT) * 12000;
  return penalty;
}
// 배정용 보정값이며 승률 모델이 아니다. 브라우저 dailyPairBalance와 회귀로 대조한다.
function pairBalance(team1, team2){
  const raw = teamLevel(team1) - teamLevel(team2);
  const asymmetry = partnerGap(team1) - partnerGap(team2);
  const adjusted = raw - PARTNER_GAP_WEIGHT * asymmetry;
  const compoundDisadvantage = Math.abs(asymmetry) > PARTNER_GAP_SYMMETRY_LIMIT + 1e-9 && raw * asymmetry < -1e-9;
  const limit = compoundDisadvantage ? TEAM_DIFF_TARGET : TEAM_DIFF_LIMIT;
  return {rawDiff:Math.round(Math.abs(raw)*100)/100, adjustedDiff:Math.round(Math.abs(adjusted)*100)/100,
    compoundDisadvantage, allowed:Math.abs(raw)<=TEAM_DIFF_LIMIT+1e-9 && Math.abs(adjusted)<=limit+1e-9};
}

function partnerGap(team){
  return team.length === 2 ? Math.abs(effectiveLevel(team[0]) - effectiveLevel(team[1])) : Infinity;
}

function partnerGapPenalty(team){
  const gap = partnerGap(team);
  if(gap <= PARTNER_GAP_OK)return 0;
  let penalty = (gap - PARTNER_GAP_OK) * 900;
  if(gap > PARTNER_GAP_CAUTION)penalty += 1200 + (gap - PARTNER_GAP_CAUTION) * 2200;
  if(gap >= PARTNER_GAP_HARD)penalty += 4200 + (gap - PARTNER_GAP_HARD) * 3200;
  return penalty;
}

function partnerGapAllowed(team, fairnessCorrection){
  const gap = partnerGap(team);
  return fairnessCorrection
    ? gap <= PARTNER_GAP_CORRECTION_LIMIT
    : gap < PARTNER_GAP_HARD;
}

function partnerGapSymmetry(team1, team2){
  return Math.abs(partnerGap(team1) - partnerGap(team2));
}

function partnerGapSymmetryAllowed(team1, team2, options = {}){
  if(options.fairnessCorrection || options.reservation)return true;
  if([...team1, ...team2].some(player=>fairGap(player) >= FAIR_FORCE_GAP))return true;
  return partnerGapSymmetry(team1, team2) <= PARTNER_GAP_SYMMETRY_LIMIT + 1e-9;
}

// js/match-quality.js 와 같은 값을 씁니다(서버·클라이언트 동일 판단).
// 예전 값은 "경기 수 1경기 차이"(170점)보다 싸서 같은 사람끼리 계속 붙는
// 편이 점수상 이득이었습니다.
function partnerRepeatPenalty(count){
  const value = Math.max(0, Math.floor(number(count)));
  return value === 0 ? 0 : value === 1 ? 240 : value === 2 ? 1400 : 1e9;
}

function opponentRepeatPenalty(count){
  const value = Math.max(0, Math.floor(number(count)));
  // 4번째 맞대결(이미 3회 반복)은 혼복 문턱(3,200)에 근접한 값으로 —
  // "상대 3회 반복도 그냥 혼복 만들어서 투입해"(운영자 2026-08-15).
  // 예전 760은 문턱의 1/4이라 같은 얼굴 맞대결이 그대로 반복됐다.
  const base = value === 0 ? 0 : value === 1 ? 8 : value === 2 ? 50 : value === 3 ? 600 : 1e9;
  return base * 4;
}

function exactRepeatPenalty(count){
  const value = Math.max(0, Math.floor(number(count)));
  return value === 0 ? 0 : value === 1 ? 5000 : value === 2 ? 50000 : 1e9;
}

function gender(player){
  return player?.gender === 'F' || player?.gender === '여' ? 'F' : 'M';
}

function teamShape(team){
  const female = team.filter(player=>gender(player) === 'F').length;
  return female === 0 ? '남복' : female === 2 ? '여복' : '혼복';
}

function strictMatchType(team1, team2){
  const first = teamShape(team1);
  return first === teamShape(team2) ? first : '';
}

function teamSide(player){
  return text(player?.team);
}

function validTeamModePairing(team1, team2, teamMode){
  if(!teamMode)return true;
  const side1 = teamSide(team1[0]);
  const side2 = teamSide(team2[0]);
  return !!side1 && !!side2 && side1 !== side2 &&
    team1.every(player=>teamSide(player) === side1) &&
    team2.every(player=>teamSide(player) === side2);
}

function countByName(player, key, name){
  const map = player?.[key];
  return map && typeof map === 'object' && !Array.isArray(map) ? number(map[name]) : 0;
}

// 반복 카운터(partnerCount·opponentCount)는 **경기가 끝나야** 오릅니다. 그래서
// 코트에서 뛰는 중이거나 대기표에 이미 잡힌 조합은 다음 대진을 짤 때 보이지
// 않습니다. 4코트면 진행 4 + 대기 4 = 32석이 완료 전에 잡히므로, 한 라운드를
// 자기 자신에 대해 눈감고 짜게 됩니다 — 2026-08-13 실측에서 파트너 중복이
// 무작위의 4~5배로 나온 주된 이유입니다.
// 자동 편성(replenishPrepared) 동안만 이 '아직 안 끝난 조합'을 함께 셉니다.
let PENDING_PAIRS = null;
function buildPendingPairs(session){
  const partner = new Map(), opponent = new Map();
  const bump = (map, a, b)=>{
    const k = [text(a), text(b)].sort().join('|');
    if(k.includes('|'))map.set(k, number(map.get(k)) + 1);
  };
  const collect = item=>{
    const t1 = team1Ids(item), t2 = team2Ids(item);
    if(t1.length === 2)bump(partner, t1[0], t1[1]);
    if(t2.length === 2)bump(partner, t2[0], t2[1]);
    t1.forEach(a=>t2.forEach(b=>bump(opponent, a, b)));
  };
  (session.event?.active || []).forEach(collect);
  (session.event?.next || []).forEach(collect);
  return {partner, opponent};
}
function pendingCount(kind, first, second){
  if(!PENDING_PAIRS)return 0;
  const k = [text(playerId(first)), text(playerId(second))].sort().join('|');
  return number(PENDING_PAIRS[kind]?.get(k));
}

function countAgainst(player, key, other){
  const byId = player?.[`${key}ById`];
  if(byId && typeof byId === 'object' && !Array.isArray(byId)){
    const value = byId[playerId(other)];
    if(value != null)return number(value);
  }
  return countByName(player, key, other?.name);
}

function minutesSince(timestamp, now){
  if(!number(timestamp))return 0;
  return Math.max(0, Math.floor((now - number(timestamp)) / 60000));
}

function recoveryPoolStrength(session, reference){
  const count = reference.length;
  const courts = Math.max(1, number(session.event?.courts, 1));
  if(count >= courts * 6)return 'plenty';
  if(count >= courts * 4)return 'normal';
  return 'tight';
}

function recentRecoveryMinutes(player, now){
  if(!number(player?.lastPlayedSeq))return Infinity;
  const from = number(player?.waitFrom || player?.lastStatusAt);
  return from ? minutesSince(from, now) : 0;
}

function recentRecoveryPenalty(session, player, reference, now){
  if(!number(player?.lastPlayedSeq))return 0;
  const currentSeq = Math.max(
    number(session.serverRuntime?.nextSeq),
    ...(session.event?.active || []).map(match=>number(match?.seq) + 1),
    number(session.event?.completed) + 1
  );
  const seqGap = Math.max(0, currentSeq - number(player.lastPlayedSeq));
  const elapsed = recentRecoveryMinutes(player, now);
  const strength = recoveryPoolStrength(session, reference);
  if(strength === 'tight'){
    return seqGap <= 1 && elapsed < RECENT_SOFT_MIN
      ? 70 + Math.max(0, RECENT_SOFT_MIN - elapsed) * 18
      : 0;
  }
  let penalty = 0;
  if(seqGap <= 1)penalty += strength === 'plenty' ? 520 : 320;
  else if(seqGap === 2)penalty += strength === 'plenty' ? 180 : 80;
  if(elapsed < RECENT_SOFT_MIN)penalty += (RECENT_SOFT_MIN - elapsed) * (strength === 'plenty' ? 85 : 50);
  if(strength === 'plenty' && elapsed < RECENT_RECOVERY_MIN)penalty += (RECENT_RECOVERY_MIN - elapsed) * 18;
  return penalty;
}

function latePriorityBonus(session, player, now){
  const startedAt = number(session.matchStartedAt);
  const joinedAt = number(player?.joinedAt);
  const lateMinutes = startedAt && joinedAt > startedAt ? Math.floor((joinedAt - startedAt) / 60000) : 0;
  const games = number(player?.games);
  const remaining = Math.max(0, LATE_PRIORITY_GAMES - games);
  if(lateMinutes < LATE_GRACE_MIN || !remaining)return 0;
  if(games > 0 && recentRecoveryMinutes(player, now) < RECENT_RECOVERY_MIN)return 0;
  const raw = (games === 0 ? 180 : 90) + Math.min(lateMinutes, 30) * 2;
  return Math.min(raw, games === 0 ? 240 : 150);
}

function fairActual(player){
  return number(player?.games) + ((status(player?.status) === 'playing' || player?.currentMatchId) ? 1 : 0);
}

function fairExpected(player){
  const expected = Number(player?.fairExpected);
  return Number.isFinite(expected) ? Math.max(0, expected) : fairActual(player);
}

function fairGap(player){
  return fairExpected(player) - fairActual(player);
}

function fairPriorityBonus(player){
  const gap = Math.max(0, fairGap(player));
  if(gap < FAIR_PRIORITY_GAP)return 0;
  return Math.min(2800, Math.round((gap - 0.5) * 700));
}

function priorityScore(session, player, now){
  const wait = minutesSince(player?.waitFrom || player?.joinedAt, now);
  return number(player?.games) * 170
    - Math.min(wait, 60) * 4
    - latePriorityBonus(session, player, now)
    - fairPriorityBonus(player);
}

// ── 종목 선호: 남복·여복 우선 ────────────────────────────────────────
// 운영자 방침(2026-08-02): 회원들이 동성복식을 선호합니다.
// 혼복은 "동성복식으로 짜면 문제가 생길 때"만 나오면 됩니다.
//  - 같은 파트너가 또 걸릴 때 / 같은 얼굴만 계속 만날 때
//  - 실력 균형이 안 맞을 때
//  - 출전 차례가 밀린 사람을 넣어야 할 때
//
// 그래서 시계(마무리·후반 판정)를 쓰지 않습니다. 대신 혼복에 고정 감점을 두고,
// 동성복식 최선안이 그만큼 나쁘면 혼복이 자동으로 이깁니다.
// 즉 이 값은 "얼마나 문제여야 혼복으로 넘어가는가"의 문턱입니다.
//
// 값은 같은 점수판 위의 다른 감점에 맞춰 잡았습니다.
//   파트너 2회 반복 1,400 · 같은 상대 4번째 760 · 팀 실력차 1.8 약 1,130
// 문턱 3,200 = "이런 문제가 두세 개 겹치면 혼복으로 푼다".
//
// 더 낮추고 싶었지만(1,200이면 파트너 반복 한 번만으로 혼복) 안 됩니다.
// 혼복이 늘면 **혼복에 낄 수 없는 최상급 선수**의 출전 기회가 깎입니다.
// S급(유효 6.5)은 파트너 실력차 3.0 제한 때문에 짝이 될 수 있는 여성이
// 사실상 없어서, 혼복 코트가 늘수록 설 자리가 줄어듭니다.
// 실측: 1,200~3,000 전부 `daily-36p-150m-regression`(늦게 온 S급도 2경기)
// 실패, 3,200에서만 통과.
const MIXED_PENALTY = 3200;

function fourKeyFromIds(ids){
  return ids.map(text).filter(Boolean).sort((a,b)=>a.localeCompare(b, 'ko')).join('|');
}

function exactKeyFromTeams(first, second){
  const key = ids=>ids.map(text).filter(Boolean).sort((a,b)=>a.localeCompare(b, 'ko')).join('|');
  return [key(first), key(second)].sort((a,b)=>a.localeCompare(b, 'ko')).join(' VS ');
}

function pairingKey(pairing){
  return exactKeyFromTeams(pairing.team1.map(playerId), pairing.team2.map(playerId));
}

function levelSpreadPenalty(players){
  const levels = players.map(effectiveLevel);
  const spread = Math.max(...levels) - Math.min(...levels);
  return Math.max(0, spread - 3) * 120 + Math.max(0, spread - 4) * 360;
}

function scorePairing(session, pairing, reference, now, strict, reservation){
  const all = [...pairing.team1, ...pairing.team2];
  const minGames = reference.length ? Math.min(...reference.map(player=>number(player.games))) : 0;
  const maxGames = reference.length ? Math.max(...reference.map(player=>number(player.games))) : 0;
  let score = teamDiffPenalty(Math.max(pairing.levelDiff, pairBalance(pairing.team1, pairing.team2).adjustedDiff));
  let lateTotal = 0;
  let fairTotal = 0;
  all.forEach(player=>{
    score += (number(player.games) - minGames) * 170;
    score -= Math.min(minutesSince(player.waitFrom || player.joinedAt, now), 60) * 4;
    score += recentRecoveryPenalty(session, player, reference, now);
    lateTotal += latePriorityBonus(session, player, now);
    fairTotal += fairPriorityBonus(player);
  });
  score -= Math.min(360, lateTotal);
  score -= Math.min(5600, fairTotal);
  // 출전이 밀린 사람이 끼어 있을수록 문턱을 낮춥니다. 한 경기 이상 밀렸으면 0.
  // "출전 차례가 밀린 것"도 혼복으로 풀어야 할 문제 중 하나입니다.
  // (경기 수 균등은 항상 종목 선호보다 먼저입니다.)
  if(pairing.type === '혼복'){
    const behind = Math.max(0, ...all.map(player=>fairGap(player)));
    score += MIXED_PENALTY * (1 - Math.min(1, behind / FAIR_FORCE_GAP));
  }
  [pairing.team1, pairing.team2].forEach(team=>{
    score += partnerRepeatPenalty(countAgainst(team[0], 'partnerCount', team[1])
      + pendingCount('partner', team[0], team[1]));
    score += partnerGapPenalty(team);
  });
  score += levelSpreadPenalty(all);
  pairing.team1.forEach(first=>pairing.team2.forEach(second=>{
    score += opponentRepeatPenalty(countAgainst(first, 'opponentCount', second)
      + pendingCount('opponent', first, second));
  }));
  const runtime = session.serverRuntime || {};
  score += number(runtime.fourCounts?.[fourKeyFromIds(all.map(playerId))]) * 1600;
  score += exactRepeatPenalty(number(runtime.exactCounts?.[pairingKey(pairing)]));
  if(maxGames - minGames >= 2)score -= all.filter(player=>number(player.games) === minGames).length * 90;
  if(!strict)score += 260;
  if(reservation)score -= 1200;
  return score;
}

function pairingFor(session, team1, team2, reference, now, strict, reservation, fairnessCorrection = false){
  const teamMode = !!session.event?.teamMode;
  if(!validTeamModePairing(team1, team2, teamMode))return null;
  // A redraw excludes this exact team split, not everyone who was in the game.
  if(PENDING_PAIRS?.avoidLineup && exactKeyFromTeams(team1.map(playerId),team2.map(playerId)) === PENDING_PAIRS.avoidLineup)return null;
  const type = strict ? strictMatchType(team1, team2) : '예외';
  if(strict && !type)return null;
  const diff = teamDiff(team1, team2);
  if(
    !pairBalance(team1, team2).allowed ||
    !partnerGapAllowed(team1, fairnessCorrection) ||
    !partnerGapAllowed(team2, fairnessCorrection) ||
    !partnerGapSymmetryAllowed(team1, team2, {fairnessCorrection, reservation})
  )return null;
  let first = team1;
  let second = team2;
  if(teamMode && teamSide(first[0]) === '홍팀' && teamSide(second[0]) === '청팀'){
    first = team2;
    second = team1;
  }
  const pairing = {
    team1:first,
    team2:second,
    type,
    levelDiff:diff,
    adjustedLevelDiff:pairBalance(first, second).adjustedDiff,
    team1Level:Math.round(teamLevel(first) * 10) / 10,
    team2Level:Math.round(teamLevel(second) * 10) / 10,
    flexible:!strict,
    fairnessCorrection:!!fairnessCorrection,
    correctionReason:fairnessCorrection ? 'fairness-partner-gap' : '',
    teamMode
  };
  pairing.score = scorePairing(session, pairing, reference, now, strict, reservation);
  return pairing;
}

function bestPairingForFour(session, four, reference, now, strict, reservation, fairnessCorrection = false){
  const layouts = [[0,1,2,3],[0,2,1,3],[0,3,1,2]];
  let best = null;
  layouts.forEach(layout=>{
    const pairing = pairingFor(
      session,
      [four[layout[0]], four[layout[1]]],
      [four[layout[2]], four[layout[3]]],
      reference,
      now,
      strict,
      reservation,
      fairnessCorrection
    );
    if(!pairing)return;
    const key = pairingKey(pairing);
    if(!best || pairing.score < best.score || (pairing.score === best.score && key < pairingKey(best)))best = pairing;
  });
  return best;
}

function eligiblePlayers(session){
  const teamMode = !!session.event?.teamMode;
  return (session.players || []).filter(player=>
    status(player?.status) === 'wait' &&
    !player?.currentMatchId && !player?.registrationCancelled &&
    (!teamMode || !!teamSide(player))
  );
}

function preparedPairing(session, team1Ids, team2Ids, options = {}){
  const team1 = (team1Ids || []).map(id=>playerById(session, id)).filter(Boolean);
  const team2 = (team2Ids || []).map(id=>playerById(session, id)).filter(Boolean);
  if(team1.length !== 2 || team2.length !== 2 || new Set([...team1, ...team2].map(playerId)).size !== 4)return null;
  if([...team1, ...team2].some(player=>status(player?.status) !== 'wait' || player?.currentMatchId))return null;
  const reference = eligiblePlayers(session);
  const now = number(options.now, Date.now());
  const fairnessCorrection = !!options.fairnessCorrection;
  const reservation = options.reservation || (options.reservationId ? {id:text(options.reservationId)} : null);
  const strict = !!strictMatchType(team1, team2);
  if(strict)return pairingFor(session, team1, team2, reference, now, true, reservation, fairnessCorrection);
  if(options.allowFlexible === false)return null;
  return pairingFor(session, team1, team2, reference, now, false, reservation, fairnessCorrection);
}

function forEachFour(players, callback){
  for(let a=0;a<players.length-3;a++){
    for(let b=a+1;b<players.length-2;b++){
      for(let c=b+1;c<players.length-1;c++){
        for(let d=c+1;d<players.length;d++)callback([players[a],players[b],players[c],players[d]]);
      }
    }
  }
}

function attachedReservationIds(session){
  const attached = new Set();
  ['next','expected','serverStandby'].forEach(key=>{
    (session.event?.[key] || []).forEach(item=>{
      if(item?.reservationId)attached.add(text(item.reservationId));
      if(item?.partnerReservationId)attached.add(text(item.partnerReservationId));
    });
  });
  return attached;
}

function reservationPlayerIds(reservation){
  return [...(reservation?.team1 || []), ...(reservation?.team2 || [])].map(text).filter(Boolean);
}

function relativePlayers(session, candidates, now, next=session.event.next){
  return waitPriority.relativePlayers(candidates, {
    players:session.players, completed:session.completedLog, active:session.event.active, next,
    startedAt:session.event.operationStartedAt || session.matchStartedAt, now
  }, fairGap);
}

function bestReservationPairing(session, reservation, available, reference, now, attached, twoFree){
  const requested = (reservation.team1 || []).map(id=>playerById(session, id)).filter(Boolean);
  if(requested.length !== 2 || playerId(requested[0]) === playerId(requested[1]) || requested.some(player=>!available.some(row=>playerId(row) === playerId(player))))return null;
  if(partnerGap(requested) >= PARTNER_GAP_HARD)return null;
  if(reservation.mode === 'match'){
    const opponents = (reservation.team2 || []).map(id=>playerById(session, id)).filter(Boolean);
    if(opponents.length !== 2 || new Set([...requested, ...opponents].map(playerId)).size !== 4)return null;
    if(opponents.some(player=>!available.some(row=>playerId(row) === playerId(player))))return null;
    return pairingFor(session, requested, opponents, reference, now, true, reservation);
  }
  const reservedElsewhere = new Set();
  (session.reservations || []).forEach(other=>{
    if(text(other?.id) === text(reservation.id))return;
    reservationPlayerIds(other).forEach(id=>reservedElsewhere.add(id));
  });
  const candidates = available
    .filter(player=>!requested.some(row=>playerId(row) === playerId(player)) && !reservedElsewhere.has(playerId(player)))
    .sort((a,b)=>number(a.games)-number(b.games) || number(a.waitFrom)-number(b.waitFrom) || playerId(a).localeCompare(playerId(b), 'ko'));
  // The requested pair is fixed. Its two open opponent seats can still serve the rotation.
  const relative = relativePlayers(session, candidates, now);
  const overdue = waitPriority.overduePlayers(candidates, session.event.operationStartedAt || session.matchStartedAt, now, fairGap);
  for(const owed of new Set([...relative,...overdue])){
    let bestForOwed = null;
    for(const other of candidates){
      if(other === owed)continue;
      const pairing = pairingFor(session, requested, [owed, other], reference, now, true, reservation);
      if(pairing && (!bestForOwed || pairing.score < bestForOwed.score ||
        (pairing.score === bestForOwed.score && pairingKey(pairing) < pairingKey(bestForOwed))))bestForOwed = pairing;
    }
    if(bestForOwed)return bestForOwed;
  }
  let best = null;
  // Keep the priority window. If it yields nothing, try pairs that include a later opponent.
  for(let start=0;start<candidates.length;start+=20){
    const end = Math.min(start+20,candidates.length);
    for(let first=0;first<end-1;first++){
      for(let second=Math.max(first+1,start);second<end;second++){
        const pairing = pairingFor(session, requested, [candidates[first], candidates[second]], reference, now, true, reservation);
        if(!pairing)continue;
        if(!best || pairing.score < best.score || (pairing.score === best.score && pairingKey(pairing) < pairingKey(best)))best = pairing;
      }
    }
    if(best)break;
  }
  // Never split a second request. If there are no unreserved opponents, try
  // an entire compatible pair and carry both IDs through entry and undo.
  if(!best){
    let others = (session.reservations || []).slice().sort((a,b)=>number(a.createdAt)-number(b.createdAt));
    if(twoFree && available.length===8 && !candidates.length){
      const byId = new Map(available.map(p=>[playerId(p),p]));
      const ready = others.filter(r=>r!==reservation && r.id && !attached.has(text(r.id)) && r.mode==='pair' &&
        Array.isArray(r.team1) && r.team1.length===2 && !r.team2?.length && r.team1.every(id=>byId.has(text(id))));
      const team = r=>r.team1.map(id=>byId.get(text(id)));
      if(ready.length===3 && reservation.mode==='pair' && !reservation.team2?.length)others=waitPriority.partnerOrder([reservation,...ready],
        (a,b)=>pairingFor(session,team(a),team(b),reference,now,true,a));
    }
    for(const other of others){
      if(!other.id || text(other.id) === text(reservation.id) || attached.has(text(other.id)) || other.mode === 'match')continue;
      const ids = reservationPlayerIds(other);
      if(ids.length !== 2 || new Set([...ids, ...requested.map(playerId)]).size !== 4)continue;
      const opponents = ids.map(id=>available.find(p=>playerId(p) === id));
      if(!opponents.every(Boolean))continue;
      const paired = pairingFor(session, requested, opponents, reference, now, true, reservation);
      if(paired)return {...paired,partnerReservationId:other.id,partnerReservationLabel:other.label || ''};
    }
  }
  return best;
}

function bestUrgentGeneratedPairing(session, urgent, available, reference, now, companion, retained = []){
  if(!urgent)return null;
  const maxGap = fairGap(urgent) >= FAIR_CORRECTION_GAP ? PARTNER_GAP_CORRECTION_LIMIT : PARTNER_GAP_HARD;
  const peers = waitPriority.possiblePeers(urgent, available, effectiveLevel, p=>session.event.teamMode ? teamSide(p) : '', maxGap, TEAM_DIFF_LIMIT);
  if(!peers.length)return null;
  const required = companion ? [companion] : retained;
  if(required.length > 3 || required.some(player=>!peers.includes(player)))return null;
  const orderedPeers = required.length ? [...required, ...peers.filter(player=>!required.includes(player))] : peers;
  const passes = available.length >= 8 ? [true, false] : [false];
  let correctionFallback = null;
  for(const avoidFourRepeat of passes){
    let strictBest = null;
    let flexibleBest = null;
    // Fixed players occupy the first positions, so only legal completions of that prefix are visited.
    const firstLimit = required.length >= 1 ? 1 : orderedPeers.length-2;
    const secondLimit = required.length >= 2 ? 2 : orderedPeers.length-1;
    const thirdLimit = required.length >= 3 ? 3 : orderedPeers.length;
    for(let a=0;a<firstLimit;a++){
      for(let b=a+1;b<secondLimit;b++){
        for(let c=b+1;c<thirdLimit;c++){
          const four = [urgent, orderedPeers[a], orderedPeers[b], orderedPeers[c]];
          const fourCount = number(session.serverRuntime?.fourCounts?.[fourKeyFromIds(four.map(playerId))]);
          if(avoidFourRepeat && fourCount > 0)continue;
          const strict = bestPairingForFour(session, four, reference, now, true, null);
          if(strict && (!strictBest || strict.score < strictBest.score || (strict.score === strictBest.score && pairingKey(strict) < pairingKey(strictBest))))strictBest = strict;
          if(!strict && !companion){
            const flexible = bestPairingForFour(session, four, reference, now, false, null);
            if(flexible && (!flexibleBest || flexible.score < flexibleBest.score || (flexible.score === flexibleBest.score && pairingKey(flexible) < pairingKey(flexibleBest))))flexibleBest = flexible;
            if(fairGap(urgent) >= FAIR_CORRECTION_GAP){
              const correction = bestPairingForFour(session, four, reference, now, true, null, true);
              if(
                correction &&
                (
                  !correctionFallback ||
                  correction.score < correctionFallback.score ||
                  (correction.score === correctionFallback.score && pairingKey(correction) < pairingKey(correctionFallback))
                )
              )correctionFallback = correction;
            }
          }
        }
      }
    }
    const best = strictBest || flexibleBest;
    if(best)return best;
  }
  return correctionFallback;
}

function bestGeneratedPairing(session, available, reference, now, relative, overdue){
  if(session.event.teamMode){
    const blue = available.filter(p=>teamSide(p) === '청팀').length;
    if(blue < 2 || available.length-blue < 2)return null;
  }
  const ordinary = normalPairing(session, available, reference, now);
  if(!relative.length && !overdue.length)return ordinary;
  const startedAt = session.event.operationStartedAt || session.matchStartedAt;
  const ordinaryPlayers = ordinary ? [...ordinary.team1,...ordinary.team2] : [];
  const ordinaryWait = Math.max(0,...ordinaryPlayers.map(p=>waitPriority.waitMinutes(p, startedAt, now)));
  // Keep a late arrival's first opportunity when a normal-quality quartet can include both.
  const newcomer = ordinaryPlayers.filter(p=>!number(p.games) && latePriorityBonus(session,p,now)>0)
    .sort((a,b)=>priorityScore(session,a,now)-priorityScore(session,b,now) || playerId(a).localeCompare(playerId(b),'ko'))[0];
  const owed = new Set(relative);
  for(const player of [...relative, ...overdue.filter(p=>!owed.has(p))]){
    // Equal wall-clock wait can share a normal quartet. A skipped turn needs that particular player.
    if(ordinaryPlayers.includes(player) ||
      (!owed.has(player) && ordinaryWait >= waitPriority.waitMinutes(player, startedAt, now)))return ordinary;
    if(newcomer){
      const together = bestUrgentGeneratedPairing(session, player, available, reference, now, newcomer);
      if(together)return together;
    }
    const match = bestUrgentGeneratedPairing(session, player, available, reference, now);
    if(match)return match;
  }
  return ordinary;
}

function normalPairing(session, available, reference, now){
  const urgent = available
    .filter(player=>fairGap(player) >= FAIR_FORCE_GAP)
    .sort((a,b)=>fairGap(b)-fairGap(a) ||
      priorityScore(session, a, now)-priorityScore(session, b, now) ||
      number(a.waitFrom)-number(b.waitFrom) ||
      playerId(a).localeCompare(playerId(b), 'ko'))[0];
  const urgentBest = bestUrgentGeneratedPairing(session, urgent, available, reference, now);
  if(urgentBest)return urgentBest;
  const ordered = available
    .slice()
    .sort((a,b)=>priorityScore(session, a, now)-priorityScore(session, b, now) ||
      number(a.waitFrom)-number(b.waitFrom) ||
      playerId(a).localeCompare(playerId(b), 'ko'));
  const ranked = ordered.slice(0, MAX_CANDIDATES);
  const first = bestInPool(session, ranked, reference, now);
  if(first || ordered.length === ranked.length)return first;
  // A minority side or format may fall entirely below the global priority window.
  const rescue = representativePool(ordered, !!session.event?.teamMode);
  return rescue.some(player=>!ranked.includes(player)) ? bestInPool(session, rescue, reference, now) : null;
}

function representativePool(ordered, teamMode){
  if(ordered.length <= MAX_CANDIDATES+2)return ordered;
  const seen = new Map();
  const rows = ordered.map((player,index)=>{
    const group = (teamMode ? teamSide(player) : '') + gender(player);
    const depth = seen.get(group) || 0;
    seen.set(group, depth + 1);
    return {player,index,depth};
  });
  return rows.sort((a,b)=>a.depth-b.depth || a.index-b.index).slice(0,MAX_CANDIDATES)
    .sort((a,b)=>a.index-b.index).map(row=>row.player);
}

function bestInPool(session, ranked, reference, now){
  const passes = ranked.length >= 8 ? [true, false] : [false];
  for(const avoidFourRepeat of passes){
    let strictBest = null;
    let flexibleBest = null;
    forEachFour(ranked, four=>{
      const fourCount = number(session.serverRuntime?.fourCounts?.[fourKeyFromIds(four.map(playerId))]);
      if(avoidFourRepeat && fourCount > 0)return;
      const strict = bestPairingForFour(session, four, reference, now, true, null);
      if(strict && (!strictBest || strict.score < strictBest.score || (strict.score === strictBest.score && pairingKey(strict) < pairingKey(strictBest))))strictBest = strict;
      if(!strict){
        const flexible = bestPairingForFour(session, four, reference, now, false, null);
        if(flexible && (!flexibleBest || flexible.score < flexibleBest.score || (flexible.score === flexibleBest.score && pairingKey(flexible) < pairingKey(flexibleBest))))flexibleBest = flexible;
      }
    });
    const normalBest = strictBest || flexibleBest;
    if(normalBest)return normalBest;
  }
  return null;
}

function queueId(requestId, pairing, index){
  const seed = `${text(requestId)}|${index}|${pairingKey(pairing)}`;
  return `sq_${crypto.createHash('sha256').update(seed).digest('hex').slice(0, 18)}`;
}

function queueItem(session, pairing, now, requestId, index, reservation){
  const firstIds = pairing.team1.map(playerId);
  const secondIds = pairing.team2.map(playerId);
  const id = queueId(requestId, pairing, index);
  return {
    id,
    queueId:id,
    createdAt:now,
    serverGenerated:true,
    serverGeneratedAt:now,
    serverGeneratedBy:text(requestId),
    type:pairing.type,
    teamMode:pairing.teamMode,
    labelA:pairing.teamMode ? (session.event?.teamBlue || '청팀') : 'A팀',
    labelB:pairing.teamMode ? (session.event?.teamWhite || '홍팀') : 'B팀',
    t1:pairing.team1.map(player=>player.name || '선수'),
    t2:pairing.team2.map(player=>player.name || '선수'),
    t1Ids:firstIds,
    t2Ids:secondIds,
    team1:firstIds,
    team2:secondIds,
    playerIds:[...firstIds, ...secondIds],
    team1Level:pairing.team1Level,
    team2Level:pairing.team2Level,
    levelDiff:pairing.levelDiff,
    adjustedLevelDiff:pairing.adjustedLevelDiff,
    balancePolicy:'partner-gap-v1',
    flexible:pairing.flexible,
    strict:!pairing.flexible,
    fairnessCorrection:!!pairing.fairnessCorrection,
    correctionReason:pairing.correctionReason || '',
    partnerGapLimit:pairing.fairnessCorrection ? PARTNER_GAP_CORRECTION_LIMIT : PARTNER_GAP_HARD,
    score:Math.round(pairing.score),
    reservationId:reservation?.id || null,
    reservationLabel:reservation?.label || null,
    reservationMode:reservation?.mode || null,
    ...(pairing.partnerReservationId ? {
      partnerReservationId:pairing.partnerReservationId,
      partnerReservationLabel:pairing.partnerReservationLabel
    } : {}),
    restPass:false,
    restPassText:''
  };
}

function desiredNextTarget(session, waitingCount, freeCourts = 0){
  const event = session.event || {};
  const courts = Math.max(1, number(event.courts, 1));
  const official = Math.max(0, Math.min(courts, number(event.queuePolicy?.official, courts)));
  if(!official)return 0;
  // 대기표가 대기 인원을 전부 삼키면 다음 대진을 짤 때 고를 사람이 없습니다.
  // 32명·4코트면 진행 16 + 대기 16 = 전원이 묶여, 방금 같이 끝난 4명이 그대로
  // 다시 묶이는 일이 반복됐습니다(2026-08-13 실측). 최소 한 경기분(4명)은
  // 풀에 남겨 선택지를 만듭니다 — 코트가 빌 때 쓸 대진은 그대로 유지합니다.
  const raw = Math.floor(waitingCount / 4);
  // 대기표가 대기 인원을 통째로 삼키면 다음 대진을 짤 때 고를 사람이 남지
  // 않습니다. 32명·4코트면 진행 16 + 대기 16 = 전원이 묶여, 방금 같이 끝난
  // 넷이 그대로 다시 묶였습니다(2026-08-13 실측 파트너 반복 53%).
  // 그런 포화 상태에서만 한 경기분을 남깁니다 — 실측상 반복 7%, 빈 코트 0회.
  // 접수된 게임신청이 있으면 건드리지 않습니다(신청한 짝의 자리를 뺏지 않도록).
  const hasReservation = (session.reservations || []).length > 0;
  const saturated = raw <= official && raw >= 2 && !hasReservation;
  // Reserve a spare quartet for rotation only after all currently empty
  // courts can start. Otherwise the last two starts cannot be planned together.
  const maxGames = saturated ? Math.max(raw - 1, Math.min(raw, freeCourts)) : raw;
  const target = Math.min(official, maxGames);
  event.nextTarget = target;
  event.queuePolicy = event.queuePolicy && typeof event.queuePolicy === 'object' ? event.queuePolicy : {};
  event.queuePolicy.official = official;
  event.queuePolicy.extra = 0;
  return target;
}

function dropProjectedConflicts(session, ids){
  const conflicts = new Set(ids);
  ['expected','serverStandby'].forEach(key=>{
    session.event[key] = (session.event[key] || []).filter(item=>!queueIds(item).some(id=>conflicts.has(id)));
  });
}

// Retry the newest tentative draw before opening a court. All its players
// keep a seat. If the final four still have no legal game, two new tentative
// draws plus those four may be split together. Never reconsider published rows.
// Each search uses at most 12 players, 495 quartets and 5,775 partitions.
function splitForFreeCourts(session, prior, candidates, reference, now){
  const selected = prior.flatMap(queueIds).map(id=>playerById(session,id));
  if(selected.length !== prior.length*4 || !selected.every(Boolean) || candidates.length < 4)return null;
  const startedAt = session.event.operationStartedAt || session.matchStartedAt;
  const all = [...selected,...candidates];
  const ahead = session.event.next.slice(0,-prior.length);
  const priority = [...new Set([...relativePlayers(session,all,now,ahead),
    ...waitPriority.overduePlayers(all,startedAt,now,fairGap)])];
  const ranked = candidates.slice().sort((a,b)=>priorityScore(session,a,now)-priorityScore(session,b,now)
    || number(a.waitFrom)-number(b.waitFrom) || playerId(a).localeCompare(playerId(b),'ko'));
  const extra = [...new Set([...priority.filter(p=>!selected.includes(p)),...ranked])].slice(0,12-selected.length);
  const bits = new Map([...selected,...extra].map((p,i)=>[p,1<<i]));
  const cache = new Map();
  function partition(pool){
    const key = pool.reduce((mask,p)=>mask | bits.get(p),0);
    if(cache.has(key))return cache.get(key);
    let best = null;
    if(pool.length === 4){
      const game = bestPairingForFour(session,pool,reference,now,true,null)
        || bestPairingForFour(session,pool,reference,now,false,null);
      if(game)best = {games:[game],exceptions:Number(game.flexible),score:game.score};
    }else{
      // Fix one priority player for this court; every partition has exactly
      // one quartet containing them. No ordering of the courts is repeated.
      const anchor = priority.find(p=>pool.includes(p)) || pool[0];
      const peers = pool.filter(p=>p!==anchor);
      for(let a=0;a<peers.length-2;a++)for(let b=a+1;b<peers.length-1;b++)for(let c=b+1;c<peers.length;c++){
        const four = [anchor,peers[a],peers[b],peers[c]];
        const one = partition(four);
        if(!one)continue;
        const rest = partition(pool.filter(p=>!four.includes(p)));
        if(!rest)continue;
        const exceptions = one.exceptions + rest.exceptions;
        const score = one.score + rest.score;
        if(!best || exceptions < best.exceptions || (exceptions === best.exceptions && score < best.score)){
          best = {games:[...one.games,...rest.games],exceptions,score};
        }
      }
    }
    cache.set(key,best);
    return best;
  }
  let best = null;
  forEachFour(extra, chosen=>{
    const rank = extra.reduce((mask,p)=>mask*2+Number(priority.includes(p) && chosen.includes(p)),0);
    if(best && rank < best.rank)return;
    const proposal = partition([...selected,...chosen]);
    if(proposal && (!best || rank > best.rank || (rank === best.rank &&
      (proposal.exceptions < best.exceptions || (proposal.exceptions === best.exceptions && proposal.score < best.score))))){
      best = {...proposal,rank};
    }
  });
  return best?.games;
}

function replenishPrepared(session, options = {}){
  const now = number(options.now, Date.now());
  const requestId = text(options.requestId || `server_${now}`);
  if(
    session.event?.finishMode ||
    session.event?.operationStarted === false ||
    session.event?.queuePolicy?.auto === false
  )return {generated:[]};
  const reference = eligiblePlayers(session);
  const active = session.event.active || [];
  const occupied = new Set(active.map(m=>number(m.court)));
  const freeCourts = session.event.operatingCourtIds?.length
    ? session.event.operatingCourtIds.filter(court=>!occupied.has(number(court))).length
    : Math.max(0,number(session.event.courts,1)-active.length);
  const eligibleIds = new Set(reference.map(playerId));
  const heldGames = session.event.next.filter(item=>item.restPass ||
    (item.manualComposed && queueIds(item).some(id=>!eligibleIds.has(id))));
  const heldPlayers = new Set(heldGames.flatMap(queueIds));
  // One remaining free court can use the ordinary handoff sequence. Do not
  // preempt an existing queue's entry or its just-completed court identity.
  const ready = session.event.next.length - heldGames.length;
  const planningFloor = freeCourts - ready >= 2 ? freeCourts : Math.min(ready,freeCourts);
  const target = desiredNextTarget(session, reference.filter(p=>!heldPlayers.has(playerId(p))).length, planningFloor)
    + heldGames.length;
  // 아직 끝나지 않은 조합(진행 중·대기표)도 반복으로 셉니다. 이 블록 안에서만
  // 켜고 finally 로 반드시 끕니다 — 세션에 남기면 저장 페이로드가 오염됩니다.
  PENDING_PAIRS = buildPendingPairs(session);
  try{
  if(options.avoidLineup)PENDING_PAIRS.avoidLineup = exactKeyFromTeams(team1Ids(options.avoidLineup),team2Ids(options.avoidLineup));
  const used = new Set();
  (session.event?.active || []).forEach(match=>activeIds(match).forEach(id=>used.add(id)));
  (session.event?.next || []).forEach(item=>queueIds(item).forEach(id=>used.add(id)));
  (options.excludeIds || []).map(text).filter(Boolean).forEach(id=>used.add(id));
  const generated = [];
  const tentative = new Set();
  const attached = attachedReservationIds(session);
  let guard = 0;
  while(session.event.next.length < target && guard++ < target + 4){
    let redrawn=null;
    const available = reference.filter(player=>!used.has(playerId(player)));
    if(available.length < 4)break;
    let pairing = null;
    let reservation = null;
    for(const row of (session.reservations || []).slice().sort((a,b)=>number(a?.createdAt)-number(b?.createdAt))){
      if(attached.has(text(row?.id)))continue;
      if(reservationPlayerIds(row).some(id=>used.has(id)))continue;
      pairing = bestReservationPairing(session, row, available, reference, now, attached,
        session.event.next.length+2 <= Math.min(target,freeCourts+heldGames.length));
      if(pairing){
        reservation = row;
        break;
      }
    }
    if(!pairing){
      const held = new Set();
      (session.reservations || []).forEach(row=>{
        if(attached.has(text(row?.id)))return;
        reservationPlayerIds(row).forEach(id=>held.add(id));
      });
      const candidates = available.filter(player=>!held.has(playerId(player)));
      const overdue = waitPriority.overduePlayers(candidates, session.event.operationStartedAt || session.matchStartedAt, now, fairGap);
      const relative = relativePlayers(session, candidates, now);
      pairing = bestGeneratedPairing(session, candidates, reference, now, relative, overdue);
      // Refine only the final two open courts drawn together, with all
      // original players and no outstanding rotation priority.
      const prior = generated[generated.length-1];
      if(pairing && !options.avoidLineup && !pairing.fairnessCorrection &&
        !relative.length && !overdue.length && tentative.has(prior) && session.event.next[session.event.next.length-1]===prior &&
        session.event.next.length-heldGames.length+1===freeCourts){
        const team = ids=>ids.map(id=>playerById(session,id));
        const left = team(prior.t1Ids), right = team(prior.t2Ids);
        const metric = (first,second,value)=>({...pairBalance(first,second),score:value.score,flexible:value.flexible,value});
        const before = [metric(left,right,prior),metric(pairing.team1,pairing.team2,pairing)];
        const eight = [...left,...right,...pairing.team1,...pairing.team2];
        const ahead = session.event.next.slice(0,-1);
        const started = session.event.operationStartedAt || session.matchStartedAt;
        const split = !relativePlayers(session,eight,now,ahead).length &&
          !waitPriority.overduePlayers(eight,started,now,fairGap).length &&
          waitPriority.closerCourts(eight,before,(a,b)=>{
            const candidate=pairingFor(session,a,b,reference,now,!!strictMatchType(a,b),null);
            return candidate && metric(a,b,candidate);
          });
        if(split){
          const index=generated.length-1;
          const first=queueItem(session,split[0],now,requestId,index,null);
          session.event.next[session.event.next.length-1]=generated[index]=first;
          queueIds(first).forEach(id=>used.add(id));
          dropProjectedConflicts(session,queueIds(first));
          pairing=split[1];
        }
      }
      // 출전이 밀린 선수가 현재 풀에서 짝을 못 찾으면 자동 대기 경기 한 개만 풀어 재탐색한다.
      // 진행 경기·수동 편성·신청 파트너는 유지하며, 대안이 실제 성립할 때만 대기표를 바꾼다.
      // 입장 순서인 1순위 대진은 고정하고, 공정 보정은 뒤쪽 대진에서만 합니다.
      const assigned = pairing ? [...pairing.team1, ...pairing.team2] : [];
      for(const urgent of options.avoidLineup ? [] : relative){
        if(assigned.includes(urgent))break;
        const firstEditable = options.preserveFirst ? 1 : 0;
        for(let index=session.event.next.length-1;index>=firstEditable;index--){
          const item=session.event.next[index];
          if(!item.serverGenerated || item.manualComposed || hasProfileKeptLineup(item) || item.reservationId ||
            item.notifiedAt || item.restPass || item.yieldedAt || generated.some(row=>row.id===item.id))continue;
          const released=new Set(queueIds(item));
          const expanded=reference.filter(player=>(!used.has(playerId(player))||released.has(playerId(player)))&&!held.has(playerId(player)));
          const order=relativePlayers(session,expanded,now,session.event.next.filter(row=>row!==item));
          const rank=order.indexOf(urgent);
          if(rank<0)continue;
          const retained=order.slice(0,rank).filter(p=>released.has(playerId(p)));
          const rescued=bestUrgentGeneratedPairing(session,urgent,expanded,reference,now,null,retained);
          if(!rescued)continue;
          if(item.serverGeneratedBy!==requestId)redrawn={item,index};
          session.event.next.splice(index,1);
          released.forEach(id=>used.delete(id));
          PENDING_PAIRS=buildPendingPairs(session);
          pairing=rescued;
          break;
        }
        if(pairing && [...pairing.team1,...pairing.team2].includes(urgent))break;
      }
      if(!pairing && !options.avoidLineup && session.event.next.length-heldGames.length < freeCourts){
        // First try the last tentative game alone. Expand to two only when
        // exactly four candidates remain and no two-game split worked.
        const limit = candidates.length === 4 ? 2 : 1;
        for(let count=1;count<=limit && count<=generated.length;count++){
          const prior = generated.slice(-count);
          const offset = session.event.next.length-count;
          if(prior.some((row,i)=>!tentative.has(row) || row !== session.event.next[offset+i]))break;
          const split = splitForFreeCourts(session,prior,candidates,reference,now);
          if(!split)continue;
          for(let i=0;i<count;i++){
            const index = generated.length-count+i;
            const replacement = queueItem(session,split[i],now,requestId,index,null);
            session.event.next[offset+i] = generated[index] = replacement;
            queueIds(replacement).forEach(id=>used.add(id));
            dropProjectedConflicts(session,queueIds(replacement));
          }
          pairing = split[count];
          break;
        }
      }
    }
    if(!pairing)break;
    const item = queueItem(session, pairing, now, requestId, generated.length, reservation);
    session.event.next.push(item);
    if(redrawn){
      const rows=lineupHistory.appendRedraw(session.event.lineupChanges,now,redrawn.item,redrawn.index+1,item,session.event.next.length,
        'priority',id=>playerById(session,id));
      if(rows?.length)session.event.lineupChanges=rows;
    }
    queueIds(item).forEach(id=>used.add(id));
    dropProjectedConflicts(session, queueIds(item));
    if(reservation)attached.add(text(reservation.id));
    if(item.partnerReservationId)attached.add(text(item.partnerReservationId));
    if(!reservation && !redrawn && !pairing.fairnessCorrection)tentative.add(item);
    generated.push(item);
  }
  return {generated};
  }finally{
    PENDING_PAIRS = null;
  }
}

function recordCompletedMatchHistory(session, match, now = 0){
  session.serverRuntime = session.serverRuntime && typeof session.serverRuntime === 'object' ? session.serverRuntime : {};
  session.serverRuntime.fourCounts = session.serverRuntime.fourCounts && typeof session.serverRuntime.fourCounts === 'object'
    ? session.serverRuntime.fourCounts
    : {};
  session.serverRuntime.exactCounts = session.serverRuntime.exactCounts && typeof session.serverRuntime.exactCounts === 'object'
    ? session.serverRuntime.exactCounts
    : {};
  const ids = activeIds(match);
  const first = team1Ids(match);
  const second = team2Ids(match);
  if(ids.length === 4){
    const key = fourKeyFromIds(ids);
    session.serverRuntime.fourCounts[key] = number(session.serverRuntime.fourCounts[key]) + 1;
  }
  if(first.length === 2 && second.length === 2){
    const key = exactKeyFromTeams(first, second);
    session.serverRuntime.exactCounts[key] = number(session.serverRuntime.exactCounts[key]) + 1;
  }
  // 완료 대진 로그 — 임원·관리자 화면의 「완료 N경기 + 대진 목록」 표시용
  // (운영자 2026-08-16 "게임 게시 후부터 완료게임수 표시와 대진도 볼 수 있으면").
  // 이름 스냅샷으로 저장한다 — 개명·이탈 뒤에도 기록이 읽혀야 한다. 최근 80개 유지.
  session.completedLog = Array.isArray(session.completedLog) ? session.completedLog : [];
  const nameOf = id => text(playerById(session, id)?.name);
  session.completedLog.push({
    seq: number(match.seq),
    court: number(match.court),
    type: text(match.type),
    playerIds: ids,
    t1: first.map(nameOf).filter(Boolean),
    t2: second.map(nameOf).filter(Boolean),
    // 시작 시각도 남긴다 — 실전의 실제 게임 소요시간(21점제 검증)은 여기서만 잴 수 있다
    startAt: number(match.startedAt) || 0,
    endAt: number(now) || 0
  });
  if(session.completedLog.length > 80)session.completedLog.splice(0, session.completedLog.length - 80);
}

module.exports = {
  FAIR_FORCE_GAP,
  FAIR_CORRECTION_GAP,
  PARTNER_GAP_HARD,
  PARTNER_GAP_CORRECTION_LIMIT,
  PARTNER_GAP_SYMMETRY_LIMIT,
  TEAM_DIFF_LIMIT,
  effectiveLevel,
  profileLineupKey,
  hasProfileKeptLineup,
  pairBalance,
  PARTNER_GAP_WEIGHT,
  partnerGapSymmetry,
  partnerGapSymmetryAllowed,
  fourKeyFromIds,
  exactKeyFromTeams,
  queueIds,
  preparedPairing,
  replenishPrepared,
  recordCompletedMatchHistory
};
