'use strict';
/**
 * 진행 중 경기 선수 교체 (운영자 결정 2026-08-08).
 *
 *   1) 경기는 교체로 들어간 선수가 뛴 걸로 — 종료 시점 명단으로 셉니다
 *   2) 임원이 처리할 수 있습니다 (inPlayerId 지정 포함)
 *   3) 다른 코트 선수와 맞교환이 됩니다 (두 경기 원자적 교체)
 *
 * 코트에서 4명이 동의하고 바꾸는 일을 시스템이 막으면, 기록만 실제와 어긋납니다.
 * 대진 공정성 엔진의 전제가 "기록된 4명 = 실제 뛴 4명"입니다.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const {applyOfficialRequest, issueOfficialGrant} = require('../functions/daily-official-engine');

const root = path.join(__dirname, '..');
const daily = fs.readFileSync(path.join(root, 'js', 'daily.js'), 'utf8');
const checkin = fs.readFileSync(path.join(root, 'checkin.html'), 'utf8');

const NOW = 1_830_000_000_000;
const SESSION_ID = 'DREPL01';
const SECRET = 'active-replace-regression-secret-at-least-32-bytes';
const adminGrant = issueOfficialGrant({v:1, sid:SESSION_ID, cid:'admin', iat:NOW-1000, exp:NOW+3600_000}, SECRET);
const officialGrant = issueOfficialGrant({v:1, sid:SESSION_ID, cid:'off', pid:'p9', iat:NOW-1000, exp:NOW+3600_000}, SECRET);

function player(id, name, extra = {}){
  return {id, name, gender:'M', level:4, grade:'C', ageGroup:'40대',
    status:'wait', statusLabel:'wait', locked:false, currentMatchId:'', afterMatchStatus:'',
    games:0, fairExpected:0, mixedGames:0, typeTrackedGames:0, lastPlayedSeq:0,
    partnerCount:{}, opponentCount:{}, partnerCountById:{}, opponentCountById:{},
    joinedAt:NOW, waitFrom:NOW, lastStatusAt:NOW-1000, restPausedMs:0,
    preArrivalVisible:false, registrationCancelled:false,
    isClubOfficial:false, isTemporaryOfficial:false, isGuest:false, ...extra};
}
function activeMatch(id, court, ids){
  return {id, court, seq:court, type:'남복', startedAt:NOW-5*60_000, expectedMinutes:15,
    endAt:NOW+10*60_000, playerIds:[...ids], t1Ids:ids.slice(0,2), t2Ids:ids.slice(2,4),
    t1:['',''], t2:['','']};
}
function makeSession(){
  const players=[];
  for(let i=1;i<=9;i++)players.push(player('p'+i,'선수'+i,{isClubOfficial:i===9}));
  ['p1','p2','p3','p4','p5','p6','p7','p8'].forEach((id,i)=>{
    const p=players.find(x=>x.id===id);
    p.status='playing'; p.statusLabel='playing'; p.locked=true;
    p.currentMatchId=i<4?'m1':'m2';
  });
  const w=player('w1','대기선수');
  players.push(w);
  return {serverSessionId:SESSION_ID, serverRevision:0, commandProtocol:2,
    expiresAt:NOW+48*3600_000, capabilities:{officialOpsServerV2:true},
    players, reservations:[], arrivalCandidates:[],
    serverRuntime:{holds:{}, nextSeq:3, fourCounts:{}, exactCounts:{}},
    event:{courts:2, nextTarget:0, completed:0, finishMode:false, operationStarted:true,
      queuePolicy:{official:0, auto:true},
      active:[activeMatch('m1',1,['p1','p2','p3','p4']), activeMatch('m2',2,['p5','p6','p7','p8'])],
      next:[], expected:[], serverStandby:[]}};
}
function send(session, request, {admin=true, at=NOW+1000, serverOps}={}){
  return applyOfficialRequest(session, {
    operationId:'op_'+Math.random().toString(36).slice(2,9), commandProtocol:2,
    actorPlayerId:admin?'':'p9', actorPlayerName:admin?'관리자':'임원선수',
    officialGrantToken:admin?adminGrant:officialGrant,
    createdAt:at, expiresAt:at+30*60_000, ...request
  }, {now:at, grantSecret:SECRET, checkinId:SESSION_ID, adminClaim:admin, serverOps});
}
const base={type:'official-active-replace', matchId:'m1', court:1,
  expectedStartedAt:NOW-5*60_000, expectedPlayerIds:['p1','p2','p3','p4']};

// 1) 대기 선수 투입: 들어온 선수가 마저 뛰고, 종료하면 그 선수가 경기를 가져갑니다.
{
  const r=send(makeSession(), {...base, outPlayerId:'p1', inPlayerId:'w1'});
  assert.strictEqual(r.status,'applied',`교체가 적용되어야 합니다: ${r.reason||''}`);
  const m=r.session.event.active.find(x=>x.id==='m1');
  assert(m.playerIds.includes('w1')&&!m.playerIds.includes('p1'),'명단이 바뀌어야 합니다.');
  assert.strictEqual(m.startedAt,NOW-5*60_000,'타이머(시작 시각)는 그대로여야 합니다.');
  const w=r.session.players.find(p=>p.id==='w1');
  const out=r.session.players.find(p=>p.id==='p1');
  assert.strictEqual(w.status,'playing','들어온 선수는 경기중이어야 합니다.');
  assert.strictEqual(out.status,'wait','나간 선수는 대기로 전환됩니다.');
  assert.strictEqual(out.waitFrom,NOW+1000,'교체 시점부터 대기 시간을 계산합니다.');
  assert.strictEqual(out.locked,false);
  assert.strictEqual(out.currentMatchId,'');
  // 결정 1: 종료하면 끝까지 뛴 사람이 경기를 가져갑니다.
  const done=send(r.session, {type:'official-court-complete', matchId:'m1', court:1,
    expectedStartedAt:NOW-5*60_000, expectedPlayerIds:['w1','p2','p3','p4']});
  assert.strictEqual(done.status,'applied',`교체 후 종료가 되어야 합니다: ${done.reason||''}`);
  assert.strictEqual(done.session.players.find(p=>p.id==='w1').games,1,'교체 투입 선수가 경기 수를 가져갑니다.');
  assert.strictEqual(done.session.players.find(p=>p.id==='p1').games,0,'나간 선수는 경기 수가 오르지 않습니다.');
  assert.strictEqual(done.session.event.lineupChanges.length,1);
  const change=done.session.event.lineupChanges[0];
  const expectedChange={
    stage:'active',automatic:false,at:NOW+1000,matchId:'m1',seq:1,court:1,
    outId:'p1',outName:'선수1',inId:'w1',inName:'대기선수',
    before:['선수1','선수2','선수3','선수4'],after:['대기선수','선수2','선수3','선수4']
  };
  for(const key of Object.keys(expectedChange))assert.deepStrictEqual(change[key],expectedChange[key],key);
  console.log('  대기 선수 투입: 명단 교체 · 타이머 유지 · 종료 시 투입 선수 +1');
}

// When a deferred rest takes effect on completion the next lineup is repaired
// inside the same transaction. Undo must remove that repair and keep older ones.
for(const olderRecord of [false,true]){
  const session=makeSession(), token='history_undo';
  const previous=olderRecord?[{stage:'next',at:NOW-7000,queueId:'old',outId:'a',inId:'b'}]:[];
  if(olderRecord)session.event.lineupChanges=previous;
  session.players.find(p=>p.id==='p4').afterMatchStatus='rest';
  session.event.next=[{queueId:'q',manualComposed:true,t1Ids:['p1','p2'],t2Ids:['p3','p4'],playerIds:['p1','p2','p3','p4']}];
  const finished=send(session,{...base,type:'official-court-complete',token});
  assert.equal(finished.status,'applied',finished.reason);
  assert.equal(finished.session.event.lineupChanges.length,previous.length+1);
  assert.equal(finished.session.event.lineupChanges.at(-1).automatic,true);
  const undo=send(finished.session,{type:'official-court-complete-undo',token,matchId:'m1'},
    {at:NOW+2000,serverOps:finished.serverOps});
  assert.equal(undo.status,'applied',undo.reason);
  assert.deepStrictEqual(undo.session.event.lineupChanges||[],previous);
}

// Old matches have no entry ledger. A known original entrant gets only the
// wait before entry. New substitutes and cross-court swaps carry that duration.
{
  const min=60000;
  let session=makeSession();
  session.event.operationStartedAt=NOW-40*min;
  function p(id){return session.players.find(row=>row.id===id);}
  function m(id){return session.event.active.find(row=>row.id===id);}
  p('p1').waitFrom=NOW-31*min;
  p('p1').lastStatusAt=m('m1').startedAt;
  p('w1').waitFrom=NOW-20*min;
  p('p5').waitFrom=NOW-8*min;
  p('p5').lastStatusAt=m('m2').startedAt;
  function swap(matchId,outId,inId,at){
    const match=m(matchId);
    const reply=send(session,{type:'official-active-replace',matchId,court:match.court,
      expectedStartedAt:match.startedAt,expectedPlayerIds:[...match.playerIds],outPlayerId:outId,inPlayerId:inId},{at});
    assert.strictEqual(reply.status,'applied',reply.reason);
    session=JSON.parse(JSON.stringify(reply.session));
    return reply.result.activeReplace;
  }
  const first=swap('m1','p1','w1',NOW);
  assert.strictEqual(first.outWaitMs,26*min);
  assert.strictEqual(first.inWaitMs,20*min);
  assert.strictEqual(p('p1').waitFrom,NOW-26*min);
  assert.strictEqual(p('p1').lastStatusAt,NOW);
  assert.strictEqual(p('p1').games,0);
  swap('m1','w1','p5',NOW+2*min);
  assert.strictEqual(m('m2').entryWaitMsById.w1,20*min);
  assert.strictEqual(m('m1').entryWaitMsById.p5,3*min);
  const second=swap('m2','w1','p1',NOW+4*min);
  assert.strictEqual(second.inWaitMs,30*min);
  assert.strictEqual(second.outWaitMs,20*min);
  assert.strictEqual(p('w1').waitFrom,NOW+4*min-20*min);
  assert.strictEqual(p('w1').games,0);
  const active=m('m2');
  const finish=send(session,{type:'official-court-complete',matchId:active.id,court:active.court,
    token:'restore_wait',expectedStartedAt:active.startedAt,expectedPlayerIds:[...active.playerIds]},{at:NOW+8*min});
  assert.strictEqual(finish.status,'applied',finish.reason);
  const restored=send(finish.session,{type:'official-court-complete-undo',token:'restore_wait'},{at:NOW+8*min+1000,serverOps:finish.serverOps});
  assert.strictEqual(restored.status,'applied',restored.reason);
  session=restored.session;
  assert.strictEqual(m('m2').entryWaitMsById.p1,30*min);
  swap('m2','p1','w1',NOW+8*min+2000);
  assert.strictEqual(p('p1').waitFrom,NOW+8*min+2000-30*min);
  assert.strictEqual(p('p1').games,0);
  console.log('  legacy wait, no on-court credit, repeated substitutions, cross-court transfer and undo');
}

// A still-open v812 admin tab republishes the lastStatusAt as the wait start,
// and omits the active entry map. Its write cannot delete the sibling history.
{
  const min=60000, hist=require('../functions/daily-lineup-history');
  const priority=require('../functions/daily-wait-priority');
  const s=makeSession();
  s.event.operationStartedAt=NOW-40*min;
  const get=(session,id)=>session.players.find(p=>p.id===id);
  Object.assign(get(s,'p1'),{waitFrom:NOW-31*min,lastStatusAt:s.event.active[0].startedAt});
  get(s,'w1').waitFrom=NOW-20*min;
  const sub=send(s,{...base,outPlayerId:'p1',inPlayerId:'w1'},{at:NOW});
  assert.equal(sub.status,'applied',sub.reason);
  const root={};
  hist.commitSession(root,sub.session);
  const row=root.lineupHistory.rows.find(x=>x.outId==='p1');
  assert.deepStrictEqual([row.outWaitMs,row.inWaitMs],[26*min,20*min]);
  get(root.session,'p1').waitFrom=NOW;
  delete root.session.event.active[0].entryWaitMsById;
  assert(!root.session.event.lineupChanges);
  const loaded=hist.transactionSession(root);
  // A read-only official notice can use the narrow receipt before another command.
  const notice=priority.notice({players:loaded.players,active:loaded.event.active,next:[],now:NOW+4*min,
    startedAt:s.event.operationStartedAt,lineupChanges:loaded.event.lineupChanges});
  assert(notice?.detail.includes('선수1') && notice.detail.includes('30분'));
  assert.equal(get(loaded,'p1').waitFrom,NOW,'rendering may not mutate the session');
  const reply=send(loaded,{...base,expectedPlayerIds:loaded.event.active[0].playerIds,outPlayerId:'w1',inPlayerId:'p1'},{at:NOW+4*min});
  assert.equal(reply.status,'applied',reply.reason);
  assert.deepStrictEqual([reply.result.activeReplace.inWaitMs,reply.result.activeReplace.outWaitMs],[30*min,20*min]);
  // Later rest/return, new exercise day or a different match ID are independent.
  const eligible={id:'p1',status:'wait',waitFrom:NOW+1,lastStatusAt:NOW+1};
  const activePlayer={id:'w1',status:'playing',currentMatchId:'different'};
  const different={id:'different',startedAt:NOW+1,playerIds:['w1']};
  priority.restorePublishedWait([eligible,activePlayer],[different],[row],s.event.operationStartedAt);
  assert.equal(eligible.waitFrom,NOW+1);assert(!different.entryWaitMsById);
  Object.assign(eligible,{waitFrom:NOW,lastStatusAt:NOW});
  priority.restorePublishedWait([eligible],[],[row],NOW+1);
  assert.equal(eligible.waitFrom,NOW);
  eligible.status='rest';
  priority.restorePublishedWait([eligible],[],[row],s.event.operationStartedAt);
  assert.equal(eligible.waitFrom,NOW);
  console.log('  v812 republish, authoritative rehydration before next operation, exact status/day/match guard');
}

// A newly started match freezes the first lineup before later status changes.
{
  const min=60000;
  const s=makeSession();
  s.event.active=[];
  s.event.operationStartedAt=NOW-22*min;
  for(const p of s.players){
    p.status='wait';p.currentMatchId='';p.locked=false;p.waitFrom=NOW-40*min;
  }
  const started=send(s,{type:'official-manual-match',matchId:'fixed',court:1,
    team1Ids:['p1','p2'],team2Ids:['p3','p4']},{at:NOW});
  assert.strictEqual(started.status,'applied',started.reason);
  const imported=send(s,{type:'official-manual-match',matchId:'import',court:1,transition:true,
    team1Ids:['p1','p2'],team2Ids:['p3','p4']},{at:NOW});
  assert.strictEqual(imported.status,'applied',imported.reason);
  assert.strictEqual(imported.session.event.active[0].entryWaitMsById.p1,0,'unknown wait before an imported court');
  const match=started.session.event.active.find(x=>x.id==='fixed');
  assert.strictEqual(match.entryWaitMsById.p1,22*min,'pre-session waiting is excluded');
  const p=started.session.players.find(row=>row.id==='p1');
  // Subsequent after-game status choices may advance lastStatusAt.
  p.lastStatusAt=NOW+2*min;
  const sub=send(started.session,{...base,matchId:'fixed',outPlayerId:'p1',inPlayerId:'w1',
    expectedStartedAt:match.startedAt,expectedPlayerIds:match.playerIds},{at:NOW+5*min});
  assert.strictEqual(sub.status,'applied',sub.reason);
  assert.strictEqual(sub.result.activeReplace.outWaitMs,22*min);
}

// 2) 맞교환: 두 코트의 명단이 한 번에 바뀝니다.
{
  const r=send(makeSession(), {...base, outPlayerId:'p1', inPlayerId:'p5'});
  assert.strictEqual(r.status,'applied',`맞교환이 적용되어야 합니다: ${r.reason||''}`);
  const m1=r.session.event.active.find(x=>x.id==='m1');
  const m2=r.session.event.active.find(x=>x.id==='m2');
  assert(m1.playerIds.includes('p5')&&!m1.playerIds.includes('p1'),'1코트에 p5 가 들어와야 합니다.');
  assert(m2.playerIds.includes('p1')&&!m2.playerIds.includes('p5'),'2코트에 p1 이 가야 합니다.');
  assert.strictEqual(r.session.players.find(p=>p.id==='p1').currentMatchId,'m2');
  assert.strictEqual(r.session.players.find(p=>p.id==='p5').currentMatchId,'m1');
  assert.strictEqual(r.session.players.find(p=>p.id==='p1').status,'playing','맞교환은 둘 다 계속 경기중입니다.');
  assert.deepStrictEqual(r.session.event.lineupChanges.map(row=>[row.court,row.outId,row.inId]),[[1,'p1','p5'],[2,'p5','p1']]);
  assert.deepStrictEqual(r.session.event.lineupChanges[1].after,['선수1','선수6','선수7','선수8']);
  console.log('  코트 간 맞교환: 두 경기 동시 교체 · 둘 다 경기중 유지');
}

// 3) 임원도 지정 교체가 됩니다 (결정 2). 대기 경기의 지정 교체도 임원에게
//    열렸습니다(운영자 2026-08-10 "다음 대진도 동일하게" — 임원 자유 + 사후 균형).
{
  const r=send(makeSession(), {...base, outPlayerId:'p1', inPlayerId:'w1'}, {admin:false});
  assert.strictEqual(r.status,'applied',`임원 교체가 적용되어야 합니다: ${r.reason||''}`);
  console.log('  임원 지정 교체: applied');
  const s=makeSession();
  ['qa','qb','qc','qd'].forEach((id,i)=>s.players.push(player(id,'대기조'+(i+1))));
  s.event.next=[{queueId:'q1', idx:1, t1Ids:['qa','qb'], t2Ids:['qc','qd'],
    playerIds:['qa','qb','qc','qd'], t1:['대기조1','대기조2'], t2:['대기조3','대기조4']}];
  const q=send(s, {type:'official-queue-replace', queueId:'q1',
    outPlayerId:'qa', inPlayerId:'w1', expectedPlayerIds:['qa','qb','qc','qd']}, {admin:false});
  assert.strictEqual(q.status,'applied',`대기 경기 지정 교체(임원)가 적용되어야 합니다: ${q.reason||''}`);
  const item=q.session.event.next.find(x=>String(x.queueId||x.id)==='q1');
  assert(item.playerIds.map(String).includes('w1')&&!item.playerIds.map(String).includes('qa'),
    '지정한 선수로 바뀌어야 합니다.');
  // 일시정지 없이도 됩니다 — 지정 교체는 서버 지문이 경합을 거릅니다.
  assert(!item.restPass,'일시정지를 요구하면 안 됩니다.');
  console.log('  대기 경기 지정 교체(임원): applied (2026-08-10 개방)');
}

// 4) 전제가 깨지면 거절합니다.
[
  [{...base, outPlayerId:'p1', inPlayerId:'p2'}, '같은 경기 선수'],
  [{...base, outPlayerId:'p1', inPlayerId:'p1'}, '같은 선수'],
  [{...base, outPlayerId:'w1', inPlayerId:'p2'}, '경기에 없는 out'],
  [{...base, expectedPlayerIds:['p1','p2','p3','p9'], outPlayerId:'p1', inPlayerId:'w1'}, '지문 불일치']
].forEach(([req,label])=>{
  const r=send(makeSession(), req);
  assert.strictEqual(r.status,'rejected',`${label}은 거절되어야 합니다.`);
  console.log(`  ${label}: rejected (${r.reason})`);
});
{
  const s2=makeSession();
  s2.players.find(p=>p.id==='w1').status='rest';
  const r=send(s2, {...base, outPlayerId:'p1', inPlayerId:'w1'});
  assert.strictEqual(r.status,'rejected','휴식 선수는 참가로 바꾼 뒤 넣어야 합니다.');
  console.log(`  휴식 선수 투입: rejected (${r.reason})`);
}

// 5) 화면 배선 — 관리자·임원 양쪽, 그리고 관리자 원본의 재생·검증 (오늘 밤의 교훈).
assert(daily.includes("type:'official-active-replace'"),'관리자 화면이 교체 명령을 보내야 합니다.');
assert(daily.includes("req.type==='official-active-replace'"),'관리자 원본에 재생·검증 분기가 있어야 합니다.');
assert(daily.includes('function _dailyApplyActiveReplaceLocal'),'재생과 게시 전 경로가 같은 적용 함수를 써야 합니다.');
assert(checkin.includes('sendOfficialActiveReplace'),'임원 화면에 교체 전송이 있어야 합니다.');
assert(checkin.includes('선수 교체'),'임원 화면에 교체 진입점이 있어야 합니다.');
// 맞교환은 두 코트가 함께 바뀌므로 양쪽 화면 모두 경고 확인을 거쳐야 합니다.
['js/daily.js','checkin.html'].forEach(()=>{});
assert(daily.includes('두 경기의 대진이 함께 바뀝니다'),'관리자 맞교환에 경고 확인이 있어야 합니다.');
assert(checkin.includes('두 경기의 대진이 함께 바뀝니다'),'임원 맞교환에 경고 확인이 있어야 합니다.');
assert(/chosen\.swap&&!confirm/.test(daily),'관리자 경고는 맞교환일 때만 떠야 합니다.');
// 같은 이름의 옛 정의가 뒤에 남으면 새 코드를 조용히 덮습니다(2026-08-08 실측).
assert.strictEqual((daily.match(/^(?:async )?function dailyPickActiveReplacement\(/gm)||[]).length,1,
  'dailyPickActiveReplacement 가 두 번 정의되면 뒤의 옛 코드가 이깁니다.');
console.log('  관리자·임원 화면 배선 + 재생 경로 확인');

// 6) 이름 하나만 막으면 다음 중복은 또 통과합니다.
//    실제로 2026-08-08 의 교체 작업이 161줄(함수 6개)을 통째로 복사해 두고 갔고,
//    위의 단일 검사는 그것을 잡지 못했습니다. 파일 전체를 봅니다.
{
  const re=/^(?:async\s+)?function\s+([A-Za-z0-9_$]+)\s*\(/gm;
  const seen=new Map();
  let hit;
  while((hit=re.exec(daily))!==null)seen.set(hit[1],(seen.get(hit[1])||0)+1);
  const dup=[...seen.entries()].filter(([,n])=>n>1).map(([name,n])=>`${name}(${n}회)`);
  assert.strictEqual(dup.length,0,`js/daily.js 에 중복 정의된 함수가 있습니다 — 뒤의 것이 앞의 것을 덮습니다: ${dup.join(', ')}`);
  console.log(`  js/daily.js 최상위 함수 ${seen.size}개, 중복 정의 없음`);
}

// 7) "원하는 선수로 교환" — 대기 선수든 다른 코트 선수든 목록에서 닿아야 합니다.
//    (운영자 2026-08-09: "원하는 선수로 교환하려다보면 대기선수일 수도 있고
//     다른 코트 선수일 수도 있어 이 두 가지 경우에 대응할 수 있어야 해")
function extractFunction(src, name){
  const start=src.indexOf('function '+name+'(');
  assert(start>=0, `${name} 를 찾지 못했습니다.`);
  let depth=0, started=false;
  for(let i=src.indexOf('{', start); i<src.length; i++){
    if(src[i]==='{'){depth++; started=true;}
    else if(src[i]==='}'){depth--; if(started&&depth===0)return src.slice(start,i+1);}
  }
  throw new Error(`${name} 의 끝을 찾지 못했습니다.`);
}
{
  const candidateSrc=extractFunction(daily,'_dailyActiveReplacementCandidates');
  // 상한을 두면 지목한 선수가 목록 밖으로 밀려납니다.
  assert(!/_dailyActiveReplacementCandidates\([^)]*\)\s*\.slice\(/.test(daily),
    '교체 후보 목록을 잘라내면 안 됩니다 — 운영자가 지목한 선수가 빠질 수 있습니다.');
  // 다음 대진에 예약된 대기 선수는 지우지 말고 뒤로만 미룹니다.
  assert(!/_dailyQueue\.forEach\(q=>_dailyQueueIds\(q\)\.forEach\(id=>blocked\.add\(id\)\)\)/.test(candidateSrc),
    '다음 대진 예약 선수를 후보에서 지우면 그 선수로는 교체할 수 없습니다.');
  assert(/_dailyQueuedPlayerLocation/.test(candidateSrc),
    '예약된 대기 선수는 목록에서 빼지 말고 정렬로만 뒤에 두어야 합니다.');
  assert(daily.includes('대기(다음 대진 예정)'),'관리자 화면이 예약 상태를 표시해야 합니다.');
  assert(checkin.includes('다음 대진 예정'),'임원 화면이 예약 상태를 표시해야 합니다.');
  console.log('  후보 목록: 상한 없음 · 다음 대진 예약 선수도 후보(뒤로 정렬)');
}

// 서버 재생과 게시 전 교체가 모두 같은 대기 상태로 돌아가야 합니다.
{
  const vm=require('vm');
  const at=NOW+1000,min=60000;
  const priority=require('../functions/daily-wait-priority');
  for(const variant of [
    {credit:16*min,incoming:11*min+1000},
    {result:{mode:'sub',outWaitMs:19*min,inWaitMs:10*min},credit:19*min,incoming:10*min},
    {result:{mode:'sub'},credit:0,incoming:11*min+1000}
  ]){
    const players=[{id:'out',status:'playing',waitFrom:NOW-26*min,lastStatusAt:NOW-10*min,currentMatchId:'m'},
      {id:'in',status:'wait',waitFrom:NOW-11*min,currentMatchId:null}];
    const match={id:'m',startedAt:NOW-10*min,team1:['out','a'],team2:['b','c']};
    const box={_dailyNow:()=>NOW,_dailyActiveMatches:()=>[match],_dailyOperationStartedAt:NOW-30*min,
      _dailyPlayer:id=>players.find(p=>p.id===id),_dailyQueue:[],DailyWaitPriority:priority,
      _dailyCancelReservationsForPlayer:()=>{},_dailyMarkFourCacheDirty:()=>{}};
    vm.createContext(box);
    vm.runInContext(['_dailyFourKey','_dailyExactKey','_dailyApplyActiveReplaceLocal'].map(name=>extractFunction(daily,name)).join('\n'),box);
    box._dailyApplyActiveReplaceLocal(match,'out','in',at,variant.result);
    assert.strictEqual(players[0].status,'wait');
    assert.strictEqual(players[0].waitFrom,at-variant.credit);
    assert.strictEqual(players[0].lastStatusAt,at);
    assert.strictEqual(players[0].currentMatchId,null);
    assert.strictEqual(players[1].status,'playing');
    assert.strictEqual(match.entryWaitMsById.in,variant.incoming);
  }
  for(const fn of ['_dailyAdoptServerSnapshot','_dailyPublicEvent']){
    assert(extractFunction(daily,fn).includes('entryWaitMsById'),'adoption and republication retain the same entry credit');
  }
  assert(checkin.includes('님은 대기로 전환됩니다.'));
}

// 8) 관리자 화면은 목록이 길어 번호 대신 이름으로도 골라야 합니다.
{
  const load=(src,name)=>new Function(`${extractFunction(src,name)}\nreturn ${name};`)();
  const adminPick=load(daily,'_dailyPickFromCandidates');
  const rows=[{id:'a',name:'김가나'},{id:'b',name:'김나다'},{id:'c',name:'박다라'},{id:'d',name:'김가나'}];
  const cases=[
    ['2','b','번호로 고르기'],
    ['0',null,'0번은 없음'],
    ['5',null,'범위 밖 번호'],
    ['박다라','c','이름 정확히'],
    ['박','c','이름 일부가 한 명일 때'],
    ['김가나',null,'동명이인은 번호로 유도'],
    ['김',null,'여러 명에 걸리면 고르지 않음'],
    [' 박다라 ','c','앞뒤 공백 무시'],
    ['박 다 라','c','가운데 공백 무시'],
    ['',null,'빈 입력'],
    ['홍길동',null,'없는 이름']
  ];
  cases.forEach(([input,expectId,label])=>{
    const got=adminPick(rows,input);
    if(expectId===null){
      assert.strictEqual(typeof got,'string',`관리자: ${label} — 사유를 돌려줘야 합니다 (입력 ${JSON.stringify(input)})`);
      assert(got.length>0,`관리자: ${label} — 사유가 비어 있습니다.`);
    }else{
      assert(got&&got.id===expectId,`관리자: ${label} — ${expectId} 를 골라야 합니다 (입력 ${JSON.stringify(input)}).`);
    }
  });
  assert(daily.includes("search.placeholder='이름 검색'")&&daily.includes('dialog.showModal()'),'관리자 교체는 이름 검색·터치 선택창으로 진행합니다.');
  console.log(`  관리자 번호·이름 선택 ${cases.length}가지 확인`);
}

// 8b) 임원 화면은 prompt 를 폐지했습니다(운영자 요청 2026-08-09
//     "이름을 누르면 선수교체 창이 뜨고 골라 바꾸는 방식"). 카드의 선수 이름을
//     누르면 그 선수를 빼는 후보 시트가 뜨고, 후보를 눌러 고릅니다.
{
  // 이름 → 시트 배선: 진행 코트 이름이 버튼이고 시트 열기를 부릅니다.
  const lines=extractFunction(checkin,'teamLines');
  assert(/openOfficialActiveReplace\(/.test(lines),'진행 코트 선수 이름이 교체 시트를 열어야 합니다.');
  assert(/event-active-player replaceable/.test(lines),'이름 버튼은 일시정지 대진 교체와 같은 시각 언어여야 합니다.');
  assert(checkin.includes('id="replacePicker"'),'교체 후보 시트가 있어야 합니다.');
  assert(checkin.includes('pickOfficialReplaceCandidate'),'후보를 눌러 고르는 경로가 있어야 합니다.');
  // prompt 로 돌아가면 현장에서 번호를 세게 됩니다.
  ['openOfficialActiveReplace','sendOfficialActiveReplace','pickOfficialReplaceCandidate'].forEach(name=>{
    assert(!/\bprompt\(/.test(extractFunction(checkin,name)),`${name} 이 prompt 를 쓰면 안 됩니다.`);
  });
  // 옛 「선수 교체」 버튼이 남아 있으면 진입점이 둘이 됩니다.
  assert(!checkin.includes('event-official-complete replace'),'옛 선수 교체 버튼은 제거되어야 합니다.');
  // 후보 구분: 대기 선수와 맞교환(다른 코트)이 다르게 표시되어야 합니다.
  const cand=extractFunction(checkin,'officialActiveReplaceCandidates');
  assert(/다음 대진 예정/.test(cand)&&/맞교환/.test(cand),'후보에 예약 상태와 맞교환 표시가 있어야 합니다.');
  console.log('  임원 이름 탭 → 후보 시트: prompt 없음 · 옛 버튼 제거 · 후보 구분 표시');

  // 8c) 다음 대진도 같은 흐름입니다(운영자 2026-08-10 "다음 대진도 동일하게").
  const nextLine=extractFunction(checkin,'nextTeamLine');
  assert(/openOfficialQueueReplace\(/.test(nextLine),'다음 대진 선수 이름이 교체 시트를 열어야 합니다.');
  assert(!/restPass/.test(nextLine)||!/canReplace=.*restPass/.test(nextLine),
    '이름 탭이 일시정지를 요구하면 안 됩니다 — 경합은 서버 지문이 거릅니다.');
  assert(/reservationId/.test(nextLine),'게임신청으로 잡힌 대진은 이름을 버튼으로 만들면 안 됩니다.');
  ['openOfficialQueueReplace','sendOfficialQueueReplace'].forEach(name=>{
    assert(!/\bprompt\(/.test(extractFunction(checkin,name)),`${name} 이 prompt 를 쓰면 안 됩니다.`);
  });
  assert(extractFunction(checkin,'sendOfficialQueueReplace').includes('inPlayerId'),
    '임원 대기 경기 교체가 지정 선수를 실어야 합니다.');
  // 후보에 제한을 두지 않습니다(운영자 2026-08-10). 경기 중인 선수도 '경기중'
  // 딱지를 달고 후보에 서고, 휴식·종료·도착 전만 뺍니다(서버가 거절하는 상태).
  const pool=extractFunction(checkin,'officialQueueCandidatePool');
  assert(/'wait','playing'/.test(pool)||/wait.*playing/.test(pool),
    '후보 풀이 대기·경기중 선수를 모두 담아야 합니다.');
  assert(/경기중/.test(pool),'경기중 선수에게 딱지 메타가 붙어야 합니다.');
  assert(checkin.includes('replace-picker-row.playing'),'경기중 후보의 딱지 스타일이 있어야 합니다.');
  assert(checkin.includes('event-next-playing-note'),'대기 카드에 경기중 보류 딱지가 있어야 합니다.');
  console.log('  다음 대진 이름 탭 → 후보 시트: 지정 교체 · 제한 없음 · 경기중 딱지');
}

// 9) 서버가 적용한 교체를 관리자 원본이 다시 거절하면 안 됩니다.
//    소스에 분기가 있는지만 보면 부족합니다 — 실제로 호출해 빈 사유가 나와야 합니다.
//    2026-08-09 실측: 이 분기가 검증 함수가 아니라 적용 함수 안에 붙어 있어
//    닿지 않는 죽은 코드였고, 교체는 전부 '지원하지 않는 임원 운영 요청' 이었습니다.
{
  const vm = require('vm');
  const start = daily.indexOf('function _dailyOfficialRequestError');
  const end = daily.indexOf('\nfunction _dailyRecordOfficialArrival');
  assert(start >= 0 && end > start, '_dailyOfficialRequestError 를 잘라내지 못했습니다.');
  const src = daily.slice(start, end);
  const match = {id:'m1', team1:['p1','p2'], team2:['p3','p4'], completedAt:null, cancelledAt:null};
  const run = (req, actor) => {
    const sandbox = {
      _dailyPlayer: id => (actor && String(id) === actor.id) ? actor : null,
      _dailyNow: () => NOW, DAILY_OFFICIAL_OPERATION_TTL_MS: 30*60_000,
      _dailyPaused:false, _dailyFinishMode:false, _dailyFlowOperationType:()=>false,
      _dailyMatches:[match], _dailyQueue:[], console
    };
    vm.createContext(sandbox);
    vm.runInContext(`${src}\nthis.check=_dailyOfficialRequestError;`, sandbox);
    return sandbox.check(req);
  };
  const applied = {type:'official-active-replace', matchId:'m1', court:1,
    outPlayerId:'p1', inPlayerId:'w1', serverAppliedAt:NOW-1000, createdAt:NOW-2000};

  assert.strictEqual(run({...applied, actorPlayerId:''}, null), '',
    '관리자가 보내 서버가 적용한 교체를 관리자 원본이 받아야 합니다.');
  assert.strictEqual(run({...applied, actorPlayerId:'p9'}, {id:'p9', isClubOfficial:true}), '',
    '임원이 보내 서버가 적용한 교체를 관리자 원본이 받아야 합니다.');

  // 게시 전(서버 미적용) 경로의 전제 검사는 그대로 살아 있어야 합니다.
  const local = {type:'official-active-replace', matchId:'m1', court:1, createdAt:NOW,
    actorPlayerId:'p9'};
  const actor = {id:'p9', isClubOfficial:true};
  assert.strictEqual(run({...local, outPlayerId:'p1', inPlayerId:'w1'}, actor), '',
    '전제가 맞으면 통과해야 합니다.');
  assert(run({...local, outPlayerId:'w1', inPlayerId:'w2'}, actor).includes('찾지 못했습니다'),
    '경기에 없는 선수를 빼려 하면 막아야 합니다.');
  assert(run({...local, outPlayerId:'p1', inPlayerId:'p2'}, actor).includes('이미 이 경기'),
    '같은 경기 선수를 넣으려 하면 막아야 합니다.');
  console.log('  관리자 원본 검증: 서버 적용분 수용 · 게시 전 전제 검사 유지');
}

console.log('\ndaily active replace regression ok');
