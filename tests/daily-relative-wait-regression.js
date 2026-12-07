'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {applyOfficialRequest, issueOfficialGrant} = require('../functions/daily-official-engine');
const {preparedPairing, replenishPrepared} = require('../functions/daily-server-matchmaker');
const {notice, relativePlayers} = require('../functions/daily-wait-priority');

const minute = 60_000;
const now = 1_820_000_000_000;
const startedAt = now - 50 * minute;

function player(id, skillRating, waitMinutes, games = 2, gap = 0){
  return {id, name:'선수-' + id, gender:'M', status:'wait', skillRating, games,
    partnerCount:{}, opponentCount:{}, fairExpected:games + gap, joinedAt:startedAt, waitFrom:now - waitMinutes * minute};
}

function session(players, options = {}){
  const courts = options.courts ?? 1;
  return {players, matchStartedAt:startedAt, reservations:options.reservations || [],
    completedLog:options.completed || [], event:{courts, operationStarted:true, operationStartedAt:startedAt,
      active:options.active || [], next:options.next || [], queuePolicy:{official:courts, auto:true}}};
}

function draw(s){
  const {generated} = replenishPrepared(s, {now, requestId:'relative-test', preserveFirst:true});
  assert.ok(generated.length, '새 대기 대진이 만들어져야 한다');
  return generated[0];
}

function display(s){
  return notice({players:s.players, completed:s.completedLog, active:s.event.active,
    next:s.event.next, reservations:s.reservations, startedAt, now});
}

// The first player has no legal partner. The second can play, although four peers have
// better balance together. Each fixture uses an ordinary feasible match with the existing limits.
function unbalancedPool(){
  return [
    player('isolated', 9, 23, 1, 2),
    player('missed', 2.2, 20, 1, 1.25),
    ...Array.from({length:5}, (_,i)=>player('peer'+i, 3.5, 7, 2, -0.4))
  ];
}

test('첫 후보 편성이 불가능해도 다음 출전 부족 선수를 25분 전에 배정한다', ()=>{
  const s = session(unbalancedPool());
  assert.ok(preparedPairing(s, ['missed','peer0'], ['peer1','peer2'], {now}));
  const ids = draw(s).playerIds;
  assert.ok(ids.includes('missed'));
  assert.ok(!ids.includes('isolated'));
});

test('여러 선수가 같은 분에 장기 대기여도 출전 부족 선수가 점수 경쟁으로 빠지지 않는다', ()=>{
  const players = unbalancedPool();
  for(const p of players)p.waitFrom = now - 25.5 * minute;
  const s = session(players);
  assert.ok(draw(s).playerIds.includes('missed'));
});

test('다른 급수대의 균등한 25분 대기가 개별 출전 부족의 가능한 조합을 밀어내지 않는다', ()=>{
  const s = session([
    player('missed', 2, 20, 1, 1.25),
    ...Array.from({length:3}, (_,i)=>player('low'+i, 2, 7)),
    ...Array.from({length:4}, (_,i)=>player('high'+i, 8, 26))
  ]);
  assert.ok(preparedPairing(s,['high0','high1'],['high2','high3'],{now}));
  assert.ok(preparedPairing(s,['missed','low0'],['low1','low2'],{now}));
  assert.ok(draw(s).playerIds.includes('missed'));
});

function rotationSession(){
  const waiting = unbalancedPool().filter(p=>p.id !== 'isolated');
  // Lifetime expected games alone do not detect the recent missed rotation.
  waiting[0].fairExpected = waiting[0].games + 0.25;
  const playing = Array.from({length:4}, (_,i)=>({
    ...player('court'+i, 3.5, 0), status:'playing',currentMatchId:'m2'
  }));
  const names = playing.map(p=>p.name), ids = playing.map(p=>p.id);
  return session([...waiting,...playing], {
    completed:[{seq:1, court:1, startAt:now-19*minute, endAt:now-10*minute,
      t1:names.slice(0,2), t2:names.slice(2)}],
    active:[{id:'m2', seq:2, court:1, startedAt:now-8*minute,
      playerIds:ids, t1Ids:ids.slice(0,2), t2Ids:ids.slice(2)}]
  });
}

test('완료 경기의 이름과 진행 경기의 ID로 20분 안에 반복 출전을 찾아 실제 편성에 반영한다', ()=>{
  const s = rotationSession();
  const view = display(s);
  assert.match(view?.title || '', /우선 편성/);
  assert.match(view.detail, /선수-missed/);
  assert.ok(draw(s).playerIds.includes('missed'));
  assert.equal(display(s), null, '이미 다음 경기에 배정된 선수를 계속 경고하면 안 된다');
});

test('휴식 후 돌아온 선수에게 복귀 전 입장을 누락으로 세지 않는다', ()=>{
  const s = rotationSession();
  s.players[0].waitFrom = now - 12 * minute;
  assert.equal(display(s), null);
});

test('코트 부족으로 동일 조건에서 함께 기다리는 선수들을 개인 누락으로 표시하지 않는다', ()=>{
  const players = Array.from({length:24}, (_,i)=>player('crowd'+i, 4, 26, 0));
  const view = display(session(players));
  assert.match(view?.title || '', /함께 대기/);
  assert.ok(!view.title.includes('우선 편성'));
});

test('두 명이 신청한 짝은 고정하고 나머지 두 자리는 출전 부족 선수를 검토한다', ()=>{
  const reservation = {id:'r1', mode:'pair', team1:['peer1','peer2'], createdAt:now-minute};
  const s = session(unbalancedPool(), {reservations:[reservation]});
  assert.ok(preparedPairing(s, reservation.team1, ['missed','peer0'], {now, reservation}));
  const game = draw(s);
  assert.equal(game.reservationId, reservation.id);
  assert.deepEqual(game.t1Ids, reservation.team1);
  assert.ok(game.t2Ids.includes('missed'));
});

test('네 명이 신청한 경기와 먼저 안내한 대진은 그대로 입장할 수 있다', ()=>{
  const players = unbalancedPool();
  const front = {id:'front', t1Ids:['front0','front1'], t2Ids:['front2','front3'],
    serverGenerated:true, notifiedAt:now-minute};
  for(const id of [...front.t1Ids,...front.t2Ids])players.push(player(id, 3.5, 5));
  const reservation = {id:'r2', mode:'match', team1:['peer0','peer1'], team2:['peer2','peer3'],
    createdAt:now-minute};
  const s = session(players, {courts:2, reservations:[reservation], next:[structuredClone(front)]});
  const game = draw(s);
  assert.deepEqual(s.event.next[0], front);
  assert.deepEqual(game.t1Ids, reservation.team1);
  assert.deepEqual(game.t2Ids, reservation.team2);
});

test('실제 임원 상태 변경 명령 뒤 대기 보충도 같은 차례를 보장한다', ()=>{
  const s = rotationSession();
  const sid = 'DTEST814', secret = 'relative-wait-local-fixture';
  s.serverSessionId = sid;
  s.commandProtocol = 2;
  s.expiresAt = now + minute;
  s.capabilities = {officialOpsServerV2:true};
  const actor = s.players.find(p=>p.id === 'peer4');
  actor.isClubOfficial = true;
  const token = issueOfficialGrant({v:1, sid, cid:'local', pid:actor.id, iat:now-1000, exp:now+minute}, secret);
  const result = applyOfficialRequest(s, {
    type:'official-player-status', actorPlayerId:actor.id, playerId:actor.id, status:'rest',
    expectedStatus:'wait', expectedLastStatusAt:0, createdAt:now, expiresAt:now+minute,
    operationId:'relative-status', officialGrantToken:token
  }, {now, checkinId:sid, grantSecret:secret});
  assert.equal(result.status, 'applied', result.reason);
  assert.deepEqual(result.session.event.active.map(m=>m.id), ['m2']);
  assert.ok(result.session.event.next[0].playerIds.includes('missed'));
});

const browserScripts = ['functions/daily-wait-priority.js','js/match-quality.js','js/daily.js']
  .map(file=>new vm.Script(fs.readFileSync(path.join(__dirname, '..', file),'utf8'), {filename:file}));

function browserContext(s){
  const byName = new Map(s.players.map(p=>[p.name, p.id]));
  const matches = s.completedLog.map(m=>({
    seq:m.seq, court:m.court, startedAt:m.startAt, completedAt:m.endAt,
    team1:m.t1.map(name=>byName.get(name)), team2:m.t2.map(name=>byName.get(name))
  })).concat(s.event.active.map(m=>({...m, team1:m.t1Ids, team2:m.t2Ids})));
  const storage = {getItem:()=>null, setItem(){}};
  const queue = s.event.next.map(q=>({...q, team1:q.t1Ids, team2:q.t2Ids}));
  const context = vm.createContext({players:s.players, reservations:s.reservations, matches, queue, startedAt, now,
    localStorage:storage, sessionStorage:storage, navigator:{}, window:{addEventListener(){}},
    document:{getElementById:id=>id === 'dailyCourts' ? {value:String(s.event.courts)} : null, addEventListener(){}}
  });
  for(const script of browserScripts)script.runInContext(context);
  vm.runInContext(`
    _dailyPlayers = players; _dailyReservations = reservations; _dailyMatches = matches; _dailyQueue = queue;
    _dailyNow = ()=>now; _dailyOperationStartedAt = startedAt; _dailyOperationStarted = true;
  `, context);
  return context;
}

function browserDraw(s){
  const item = vm.runInContext('_dailyBuildQueueItem(new Set(queue.flatMap(_dailyQueueIds)))', browserContext(s));
  return [...item.team1, ...item.team2];
}

test('관리자 자체 편성도 불가능한 선수를 건너뛰고 상대적으로 밀린 선수를 배정한다', ()=>{
  assert.ok(browserDraw(session(unbalancedPool())).includes('missed'));
  assert.ok(browserDraw(rotationSession()).includes('missed'));
});

test('같은 시각의 중복 기록·취소 경기·동명이인·본인의 재입장을 다른 두 사람의 반복 출전으로 세지 않는다', ()=>{
  const s = rotationSession();
  const m = s.completedLog[0], active = s.event.active[0];
  const names = new Map(s.players.map(p=>[p.id, p.name]));
  m.t1 = [names.get('court0'), names.get('court1')];
  m.t2 = [names.get('missed'), names.get('peer0')];
  s.players.push({...s.players.find(p=>p.id==='court1'), id:'same-name', status:'rest', currentMatchId:''});
  s.completedLog.push({...m, seq:9, startAt:active.startedAt, t1:active.t1Ids.map(id=>names.get(id)),
    t2:active.t2Ids.map(id=>names.get(id))});
  s.completedLog.push({...s.completedLog[1], seq:10, startAt:now - 12 * minute, cancelledAt:now-minute});
  // A corrupt repeat of the same ID in an old roster also counts as one person.
  s.completedLog.push({...m, seq:11, startAt:now - 11 * minute, playerIds:['court0','court0','missed','missed']});
  assert.equal(display(s), null);
});

function pendingReturnSession(){
  const waiting = Array.from({length:7}, (_,i)=>player('peer'+i, 3.5, 7));
  const first = Array.from({length:4}, (_,i)=>player('front'+i, 3.5, 7));
  const missed = player('missed', 2.2, 20, 1, 0.25);
  const front = {id:'front', t1Ids:first.slice(0,2).map(p=>p.id), t2Ids:first.slice(2).map(p=>p.id),
    manualComposed:true, notifiedAt:now-minute};
  return session([missed,...waiting,...first], {courts:2, next:[front], completed:[
    {court:1, seq:1, startAt:now-19*minute, endAt:now-8*minute,
      t1:first.slice(0,2).map(p=>p.name), t2:waiting.slice(0,2).map(p=>p.name)}
  ]});
}

test('두 선수가 확정된 다음 경기에서 두 번째로 뛸 때 새 대진에서 먼저 구제하고 실제 입장 경고는 띄우지 않는다', ()=>{
  const s = pendingReturnSession();
  assert.equal(display(s), null);
  const front = structuredClone(s.event.next[0]);
  assert.ok(browserDraw(s).includes('missed'), '관리자의 다음 대진');
  assert.ok(draw(s).playerIds.includes('missed'), '서버의 다음 대진');
  assert.deepEqual(s.event.next[0], front);
});

test('취소된 예상 대진이나 한 명만 재출전하는 대진으로 다음 차례를 만들어내지 않는다', ()=>{
  const s = pendingReturnSession();
  const front = s.event.next[0];
  const context = {players:s.players, completed:s.completedLog, startedAt, now};
  const priority = next=>relativePlayers([s.players[0]], {...context, next, expected:[front], serverStandby:[front]},
    p=>p.fairExpected - p.games).length;
  assert.equal(priority([front]), 1);
  assert.equal(priority([{...front, t1Ids:['front0','peer6']}]), 0);
  assert.equal(priority([]), 0);
});

test('1분 미만 오종료 가능 기록은 차례 추월 근거에서 제외하고 정확히 1분부터 센다', ()=>{
  const s = rotationSession();
  const first = s.completedLog[0];
  first.endAt = first.startAt + minute - 1;
  assert.equal(display(s), null);
  assert.equal(s.completedLog[0], first);
  first.endAt++;
  assert.match(display(s)?.title || '', /우선 편성/);
});

test('후보 목록의 22명 밖에만 짝이 있어도 출전 차례가 밀린 선수와 실제 가능한 넷을 편성한다', ()=>{
  const s = rotationSession();
  s.players = s.players.filter(p=>p.status === 'playing').concat(
    player('missed', 8, 20, 1, 0.25),
    Array.from({length:23}, (_,i)=>player('ordinary'+i, 2, 5, 1)),
    Array.from({length:3}, (_,i)=>player('compatible'+i, 8, 5, 3))
  );
  const expected = ['compatible0','compatible1','compatible2','missed'];
  assert.deepEqual(browserDraw(s).sort(), expected);
  assert.deepEqual(draw(s).playerIds.sort(), expected);
});

function rearSession(retainedCount){
  const front = Array.from({length:4}, (_,i)=>player('front'+i, 2, 6));
  // Choosing the cleanest quartet first drops r0, who has already partnered
  // each high-level player. A legal, slightly costlier quartet can keep them.
  const rear = Array.from({length:4}, (_,i)=>player('r'+i, 8, 16, 2, i<retainedCount ? 1.4 : 0));
  const missed = player('missed', 8, 20, 1, 1.25);
  for(const p of [...rear.slice(1),missed]){
    p.partnerCount[rear[0].name] = 2;
    rear[0].partnerCount[p.name] = 2;
  }
  const row = (id,ps)=>({id, t1Ids:ps.slice(0,2).map(p=>p.id), t2Ids:ps.slice(2).map(p=>p.id),
    serverGenerated:true, serverGeneratedBy:'earlier', type:'남복'});
  return session([...front,...rear,missed,...Array.from({length:7}, (_,i)=>player('low'+i, 2, 6))],
    {courts:3, next:[{...row('announced',front), notifiedAt:now-minute}, row('automatic',rear)]});
}

test('뒤 자동 대진에서 1~3명의 앞선 차례를 함께 보존해야 가능한 조합도 찾고, 네 자리 모두 앞서면 보호한다', ()=>{
  for(let retained=1;retained<=4;retained++){
    const s = rearSession(retained);
    const local = Array.from(vm.runInContext('dailyEnsureQueue(); _dailyQueue.map(_dailyQueueIds)', browserContext(s)),
      ids=>Array.from(ids));
    draw(s);
    const server = s.event.next.map(q=>q.playerIds || [...q.t1Ids,...q.t2Ids]);
    for(const [engine,queue] of [['관리자',local],['서버',server]]){
      assert.deepEqual(queue[0], ['front0','front1','front2','front3'], engine+'의 안내 대진 보존');
      if(retained === 4){
        assert.deepEqual(queue[1], ['r0','r1','r2','r3'], engine+'의 네 자리 모두 보존');
        assert.ok(!queue.flat().includes('missed'));
      }else{
        const item = queue.find(ids=>ids.includes('missed'));
        assert.ok(item, engine+'가 '+retained+'명 유지하며 재편성');
        for(let i=0;i<retained;i++)assert.ok(item.includes('r'+i), engine+' 보존 r'+i);
      }
    }
  }
});
