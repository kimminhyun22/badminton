'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '../checkin.html'), 'utf8');
const menu = html.match(/<nav\b[^>]*id="officialQuickMenu"[^>]*>([\s\S]*?)<\/nav>/);
assert.ok(menu, '현장 운영자가 선수 이름이나 통계 숫자를 누르지 않고도 메뉴를 발견할 수 있어야 합니다.');
assert.match(menu[0].split('>')[0], /\bhidden\b/, '신원 확인 전에는 메뉴를 감춥니다.');
const buttons = {};
for (const [tool, label] of Object.entries({
  replace:'선수 교체', reserve:'대진 예약', order:'대진 순서 변경', status:'선수 상태'
})) {
  const tag = [...menu[1].matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)]
    .find(match => match[1].includes('data-official-tool="' + tool + '"'));
  assert.ok(tag?.[2].includes(label), label + ' 이름이 화면에 보여야 합니다.');
  assert.equal(tag[1].match(/onclick="([^"]+)"/)?.[1], "openOfficialTask('" + tool + "')");
  const description = {textContent:tag[2].match(/<small>(.*?)<\/small>/)[1], dataset:{}};
  buttons[tool] = {dataset:{officialTool:tool}, querySelector:() => description};
}
const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
  .map(match => match[1]).find(source => source.includes('function renderEvent('));
assert.ok(script?.includes('\nboot();'));

// Evaluate the real link page up to startup. No Firebase listener, timer or network is started.
const menuElement = {hidden:true, querySelectorAll:()=>Object.values(buttons)};
const taskDialog = {
  open:false, dataset:{},
  showModal(){ this.open=true; },
  close(){ this.open=false; }
};
let listWrites = 0;
const taskList = {
  markup:'', contains:()=>false,
  set innerHTML(value) { this.markup=value; listWrites++; },
  get innerHTML() { return this.markup; }
};
const nodes = {
  officialQuickMenu:menuElement, officialTaskDialog:taskDialog, officialTaskList:taskList, officialTaskTitle:{},
  officialStatusControls:{hidden:true}, officialStatusSearch:{value:''}, officialStatusFilter:{value:'all'},
  officialStatusCount:{}, officialStatusNotice:{hidden:true}
};
const app = vm.createContext({
  document: {body: {}, getElementById: id => nodes[id] || null},
  navigator: {userAgent: ''},
  MutationObserver: class { observe() {} },
  URLSearchParams,
  location: {search: ''},
  requestAnimationFrame: () => {},
  setTimeout: () => {},
  localStorage: {getItem: key => key.startsWith('kokmatch_checkin_last_') ? JSON.stringify({playerId:'p1'}) : null}
});
const run = expression => vm.runInContext(expression, app);
run(script.slice(0, script.lastIndexOf('\nboot();')));

const players = Array.from({length:16}, (_, i) => ({
  id: 'p' + (i + 1), name: '가명' + (i + 1), status: i < 4 ? 'playing' : 'wait',
  isClubOfficial: i === 0, games: 0
}));
function match(number, four) {
  const ids = four.map(i => players[i-1].id);
  const names = four.map(i => players[i-1].name);
  return {court:number, t1:names.slice(0,2), t2:names.slice(2), t1Ids:ids.slice(0,2), t2Ids:ids.slice(2), playerIds:ids};
}
app.fixture = {
  players, capabilities: {officialOpsV1:true, officialQueueCardOpsV1:true, officialPartnerOpsV1:true},
  event: {
    operationStarted:true, courts:3,
    active:[{id:'m1', ...match(1,[1,2,3,4])}],
    next:[
      {id:'q1', ...match(1,[5,6,7,8])}, // Older publications have only id.
      {queueId:'q2', ...match(2,[9,10,11,12]), reservationId:'reserved'}
    ]
  }
};
run('session = fixture');
app.calls = [];
app.compose = app.openOfficialQueueCompose;
run(`
  openOfficialQueueCompose = (...args) => calls.push(['reserve', ...args]);
  openOfficialActiveReplace = (...args) => calls.push(['match', ...args]);
  openOfficialQueueReplace = (...args) => calls.push(['queue', ...args]);
  sendOfficialQueueMove = (...args) => calls.push(['move', ...args]);
  render = () => {};
  toast = () => {};
`);

function refresh() { run('renderOfficialQuickMenu()'); }
function open(tool) { run("openOfficialTask('" + tool + "')"); }
const actor = players[0];
for (const role of ['member', 'helper', 'official']) {
  actor.isClubOfficial = role === 'official';
  actor.isTemporaryOfficial = role === 'helper';
  refresh();
  assert.equal(menuElement.hidden, role === 'member', role + '에 맞게 운영 메뉴를 표시합니다.');
}
actor.registrationCancelled = true;
refresh();
assert.equal(menuElement.hidden, true);
actor.registrationCancelled = false;
app.fixture.event.operationStarted = false;
refresh();
assert.equal(menuElement.hidden, true, '운영 시작 전에는 현장 변경을 열지 않습니다.');
app.fixture.event.operationStarted = true;
refresh();
assert.equal(menuElement.hidden, false);

open('replace');
assert.equal(taskDialog.open, true);
assert.match(taskList.innerHTML, /data-match-id="m1"/);
assert.match(taskList.innerHTML, /data-queue-id="q1"/);
assert.doesNotMatch(taskList.innerHTML, /data-queue-id="q2"[^>]*data-out-id|data-out-id[^>]*data-queue-id="q2"/,
  '신청으로 확정된 대진의 선수 교체는 열리지 않습니다.');
const writesOnOpen = listWrites;
refresh();
assert.equal(listWrites, writesOnOpen, '같은 코트·대기 선수면 타이머가 누르고 있는 버튼을 교체하면 안 됩니다.');
actor.isClubOfficial = false;
refresh();
assert.equal(taskDialog.open, false, '열어 둔 선택창도 권한 회수 즉시 닫습니다.');

// Exercise the displayed buttons using the identifiers actually rendered for each match / neighbor.
function listedButton(identifiers) {
  for (const [tag] of taskList.innerHTML.matchAll(/<button\b[^>]*>/g)) {
    const dataset = Object.fromEntries([...tag.matchAll(/data-([\w-]+)="([^"]*)"/g)].map(([,key,value]) => [
      key.replace(/-([a-z])/g, (_,letter) => letter.toUpperCase()),
      value.replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&')
    ]));
    if (Object.entries(identifiers).every(([key,value]) => dataset[key] === value))
      return {dataset, disabled:/\sdisabled\b/.test(tag)};
  }
  assert.fail('대기표에 해당 버튼이 없습니다. ' + JSON.stringify(identifiers));
}
function click(button) {
  app.targetEvent = {target:{closest:() => button}};
  return run('chooseOfficialTaskTarget(targetEvent)');
}
function expectCall(...expected) {
  assert.deepEqual(app.calls.splice(0).map(call => Array.from(call)), [expected]);
}

async function exercisePlayerStatus() {
  // A helper's roster-edit panel may be open in the background. The status sheet
  // must always offer player-state actions and must not expose delegation actions.
  run("officialOverviewFilter = 'total'; officialOverviewMode = 'helper'");
  const guest = players[13], finished = players[14], cancelled = players[15];
  const arriving = players[12];
  arriving.status = 'planned';
  guest.isGuest = true;
  guest.status = 'rest';
  finished.status = 'done';
  cancelled.registrationCancelled = true;
  open('status');
  assert.equal(taskDialog.open, true, '선수 상태는 운영 현황의 작은 명단 대신 별도의 대화상자를 엽니다.');
  assert.equal(taskDialog.dataset.tool, 'status');
  assert.equal(nodes.officialStatusControls.hidden, false);
  assert.match(taskList.innerHTML, /가명14/);
  assert.doesNotMatch(taskList.innerHTML, /가명16|sendOfficialTemporaryGrant|sendOfficialPlayerRemove/);
  assert.equal(listedButton({playerId:'p14', statusAction:'wait'}).disabled, false);
  assert.doesNotMatch(taskList.innerHTML, /data-status-action="unarrive"/,
    '당일 운영진에게 정식 임원 전용 도착 전 되돌리기 버튼을 보이지 않습니다.');
  actor.isClubOfficial = true;
  refresh();
  assert.equal(listedButton({playerId:'p6', statusAction:'unarrive'}).disabled, false);
  actor.isClubOfficial = false;
  refresh();

  const search = nodes.officialStatusSearch, filter = nodes.officialStatusFilter;
  function changeView(name, state) {
    search.value = name;
    filter.value = state;
    run('updateOfficialStatusView()');
  }
  changeView('', 'preArrival');
  assert.equal(listedButton({playerId:'p13', statusAction:'arrive'}).disabled, false);
  assert.doesNotMatch(taskList.innerHTML, /가명16/);
  changeView('ㄱㅁ14', 'all');
  assert.match(taskList.innerHTML, /가명14/);
  assert.doesNotMatch(taskList.innerHTML, /가명15/);
  changeView('가명14', 'all');
  assert.match(taskList.innerHTML, /가명14/);
  assert.doesNotMatch(taskList.innerHTML, /가명15/);
  const draws = listWrites;
  taskList.scrollTop = 93;
  refresh();
  assert.equal(listWrites, draws, '화면이 같은 동안 누르는 버튼과 스크롤을 보존합니다.');
  assert.equal(taskList.scrollTop, 93);
  assert.equal(search.value, '가명14');
  changeView('가명14', 'done');
  assert.doesNotMatch(taskList.innerHTML, /data-player-id=/, '이름과 상태 조건을 모두 적용합니다.');
  changeView('', 'done');
  assert.match(taskList.innerHTML, /가명15/);
  assert.doesNotMatch(taskList.innerHTML, /가명14/);
  changeView('', 'rest');

  const resume = listedButton({playerId:'p14', statusAction:'wait'});
  const statusRequests = [];
  const previousSend = app.pushOfficialRequest;
  app.pushOfficialRequest = request => { statusRequests.push(request); };
  await click(resume);
  assert.deepEqual(statusRequests.map(({type,playerId,status,expectedStatus}) => [type,playerId,status,expectedStatus]),
    [['official-player-status','p14','wait','rest']]);
  statusRequests.length = 0;
  assert.equal(taskDialog.open, true, '연속으로 여러 선수 상태를 처리할 수 있습니다.');

  run("sendingKey = 'status-p14'");
  refresh();
  assert.equal(listedButton({playerId:'p14', statusAction:'wait'}).disabled, true);
  await click(resume);
  assert.equal(statusRequests.length, 0, '처리 중인 요청을 연타해도 같은 명령이 전송되지 않습니다.');
  run("sendingKey = ''");
  refresh();

  run("officialRequests = [{type:'official-player-status', playerId:'p14'}]");
  refresh();
  assert.equal(listedButton({playerId:'p14', statusAction:'wait'}).disabled, true);
  await click(resume);
  assert.equal(statusRequests.length, 0);
  run("officialRequests = []");
  guest.lastStatusAt = 13; // Resting again after another status change on a second device.
  await click(resume);
  assert.equal(statusRequests.length, 0, '같은 휴식 상태로 돌아와도 이전 상태 변경을 잘못 덮지 않습니다.');
  const currentResume = listedButton({playerId:'p14', statusAction:'wait'});
  const acknowledgements = [];
  app.pushOfficialRequest = request => {
    statusRequests.push(request);
    return new Promise(resolve => { acknowledgements.push(resolve); });
  };
  const attempts = [click(currentResume), click(currentResume)];
  assert.equal(statusRequests.length, 1, '첫 전송 응답 전에 두 번째 탭이 중복 제출되지 않습니다.');
  acknowledgements.forEach(resolve => resolve(false));
  await Promise.all(attempts);
  statusRequests.length = 0;
  app.pushOfficialRequest = request => { statusRequests.push(request); };

  guest.status = 'playing'; // Another device started this athlete's match.
  await click(resume);
  assert.equal(statusRequests.length, 0, '경기중이 된 선수의 오래된 복귀 버튼은 전송되지 않습니다.');
  assert.doesNotMatch(taskList.innerHTML, /가명14/);
  changeView('', 'playing');
  const afterMatch = listedButton({playerId:'p14', statusAction:'rest'});
  const prompts = [];
  app.confirm = message => { prompts.push(message); return false; };
  await click(afterMatch);
  assert.equal(statusRequests.length, 0);
  assert.match(prompts[0], /경기가 끝난 뒤/);
  app.confirm = () => true;
  await click(afterMatch);
  assert.equal(statusRequests[0].status, 'rest');
  assert.equal(statusRequests[0].expectedStatus, 'playing');
  statusRequests.length = 0;

  actor.isTemporaryOfficial = false;
  await click(afterMatch);
  assert.equal(statusRequests.length, 0);
  assert.equal(taskDialog.open, false, '운영진 권한이 회수되면 열린 선수 상태 창을 닫습니다.');
  actor.isTemporaryOfficial = true;
  arriving.status = 'wait';
  guest.status = 'wait';
  delete guest.isGuest;
  delete guest.lastStatusAt;
  finished.status = 'wait';
  delete cancelled.registrationCancelled;
  app.pushOfficialRequest = previousSend;
}

async function exerciseMenu() {
  actor.isTemporaryOfficial = true;
  refresh();
  for (const where of [{matchId:'m1', outId:'p1'}, {queueId:'q1', outId:'p5'}]) {
    open('replace');
    await click(listedButton(where));
    if (where.matchId) expectCall('match', 'p1', 'm1', 'p1');
    else expectCall('queue', 'p1', 'q1', 'p5');
  }
  open('reserve');
  expectCall('reserve', 'p1');
  await exercisePlayerStatus();

  open('order');
  assert.equal(nodes.officialStatusControls.hidden, true, '선수 전용 검색·필터가 다른 도구에 남지 않습니다.');
  assert.equal(listedButton({queueId:'q1', orderDelta:'-1'}).disabled, true);
  assert.equal(listedButton({queueId:'q2', orderDelta:'1'}).disabled, true);
  const down = listedButton({queueId:'q1', orderDelta:'1'});
  assert.equal(down.disabled, false);
  // The rank and direction still exist, but a different match now occupies the adjacent rank.
  app.fixture.event.next.splice(1, 0, {queueId:'q3', ...match(3,[13,14,15,16])});
  await click(down);
  assert.equal(app.calls.length, 0, '순위가 달라지면 방금 본 이웃을 넘어 이동할 수 없습니다.');
  await click(listedButton({queueId:'q1', orderDelta:'1'}));
  expectCall('move', 'p1', 'q1', 1);

  // The candidate sheet was opened while p13 was waiting. Another operator assigned them to court 2.
  run(`const activePick=officialActiveReplaceCandidates(session.event.active[0]).waiting.find(p=>p.id==='p13');
       const queuePick=officialQueueCandidatePool(session.event.next[0].playerIds).find(p=>p.id==='p13');`);
  app.fixture.event.active.push({id:'m2', ...match(2,[13,14,15,16])});
  players[12].status = 'playing';
  const prompts = [];
  app.confirm = message => { prompts.push(message); return true; };
  app.pushOfficialRequest = request => { app.calls.push([request.type,request.matchId||request.queueId,request.outPlayerId,request.inPlayerId]); };
  assert.equal(run("queueById('q1').id"), 'q1');
  await run("sendOfficialActiveReplace('p1','m1','p1',activePick)");
  await run("sendOfficialQueueReplace('p1','q1','p5',queuePick)");
  assert.deepEqual(app.calls, [], '대기 선수가 다른 코트에 들어가면 옛 후보를 탭해 교체를 진행할 수 없습니다.');
  assert.equal(prompts.length, 0);
  await run("sendOfficialActiveReplace('p1','m1','p1',officialActiveReplaceCandidates(session.event.active[0]).others.find(p=>p.id==='p13'))");
  expectCall('official-active-replace','m1','p1','p13');
  assert.match(prompts.pop(), /맞교환/);
  await run("sendOfficialQueueReplace('p1','q1','p5',officialQueueCandidatePool(queueById('q1').playerIds).find(p=>p.id==='p13'))");
  expectCall('official-queue-replace','q1','p5','p13');
  assert.match(prompts.pop(), /경기 종료 후/);
  app.fixture.event.active.pop();
  players[12].status = 'wait';

  nodes.replacePickerFoot = {classList:{add(){}, remove(){}}, innerHTML:''};
  nodes.replacePickerList = {contains:()=>false, innerHTML:''};
  app.fixture.players = players.slice(0,2);
  run("openOfficialQueueCompose = compose");
  open('reserve');
  assert.match(nodes.replacePickerList.innerHTML, /실력 차가 큰 두 명은 자동 매칭 예약이 안 됩니다/);
  await run("_officialComposeToggle('p1')");
  await run("_officialComposeToggle('p2')");
  assert.match(nodes.replacePickerFoot.innerHTML, /submitOfficialComposePair\(\)">두 명만 예약/);
  run("closeOfficialReplacePicker()");
  app.fixture.capabilities.officialPartnerOpsV1 = false;
  refresh();
  assert.match(buttons.reserve.querySelector('small').textContent, /4명/);
  open('reserve');
  assert.equal(run('_officialReplaceCtx'), null, '2인 예약을 지원하지 않는 이전 게시에서는 4명이 필요합니다.');
  app.fixture.players = players;
  open('reserve');
  assert.equal(run('_officialReplaceCtx.kind'), 'compose');
  assert.doesNotMatch(nodes.replacePickerList.innerHTML, /자동 매칭 예약이 안 됩니다/);
  assert.doesNotMatch(nodes.replacePickerFoot.innerHTML, /submitOfficialComposePair/);
  run("closeOfficialReplacePicker()");

  app.fixture.event.paused = true;
  refresh();
  assert.ok(Object.values(buttons).every(button => button.disabled));
  open('reserve');
  assert.equal(app.calls.length, 0, '일시정지 중 예약 폼을 열 수 없습니다.');
  app.fixture.event.paused = false;
  run("officialRequests = [{type:'official-queue-add'}]");
  refresh();
  assert.equal(buttons.reserve.disabled, true);
  run("officialRequests[0].appliedAt = 1");
  refresh();
  assert.equal(buttons.reserve.disabled, false);
  app.fixture.event.finishMode = true;
  refresh();
  assert.equal(buttons.reserve.disabled, true);
  app.fixture.event.next = [];
  app.fixture.event.active = [];
  refresh();
  assert.equal(menuElement.hidden, true, '운동 마무리 후 운영 메뉴를 감춥니다.');
}
exerciseMenu().then(() => console.log('PASS 현장 운영 메뉴 · 권한 · 교체/예약/순서/상태 · 동시 변경 보호'))
  .catch(error => { console.error(error); process.exitCode = 1; });
