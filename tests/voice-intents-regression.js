'use strict';
const assert=require('node:assert/strict');
const {interpret}=require('../js/voice-intents');
const parse={team:require('../js/team-desk').parse,daily:require('../js/field-desk').parse};
const names=['청마루','청가람','홍하늘','홍나래','이봄','나래','연습01','연습02','강지각'];
const team=[
 ['3번 경기 청마루 대타로 청가람 넣어줘','3번 청마루 대신 청가람 교체'],
 ['3번 청마루 대신 청가람 대타로 뛰게 해줘','3번 청마루 대신 청가람 교체'],
 ['3번 홍팀 승이야','3번 홍팀 승'],
 ['다들 세 겜씩 맞춰 줘','전원 3게임 맞추기'],
 ['다음 라운드 3번 경기에서 청마루 대신 청가람이 뛰게 해 줘.','3번 청마루 대신 청가람 교체'],
 ['홍하늘이 늦는대. 도착할 때까지 지각 처리해 줘.','홍하늘 지각'],
 ['홍하늘 지금 왔어. 다시 뛸 수 있게 해 줘.','홍하늘 도착'],
 ['청신입이 현장에 추가로 왔어. 남자 C조고 청팀으로 넣어 줘.','청신입 청팀 남 C 추가'],
 ['새로 온 사람까지 모두 최소 세 게임씩 뛰게 남은 대진 다시 맞춰 줘. 이미 바꾼 경기하고 승패는 유지해 줘.','전원 3게임 맞추기'],
 ['청 마루 님이 늦는다고 하니까 일단 제외해줘.','청마루 지각'],
 ['청마루 도착했어요','청마루 도착'],
 ['청마루 선수가 지각이야','청마루 지각'],
 ['청마루 휴식','청마루 휴식'],
 ['청마루 참가 취소해 줘','청마루 당일 취소'],
 ['청마루 조퇴 처리해 줘','청마루 조퇴'],
 ['강지각이 복귀해줘','강지각 복귀'],
 ['십삼 번 경기 청팀이 이겼어요!','13번 청팀 승'],
 ['스물한 번 홍팀 승리로 정정해줘','21번 홍팀 승 정정'],
 ['7번 청팀 승','7번 청팀 승'],
 ['3번 경기 청마루를 청가람으로 바꿔줘','3번 청마루 대신 청가람 교체'],
 ['3번 청마루 대신 청가람 교체 예약','3번 청마루 대신 청가람 교체'],
 ['다온 남자 삼십대 에이조 청팀에 추가해 줘','다온 청팀 남 30대 A 추가'],
 ['하루 여 40대 초심 등록','하루 여 40대 초심 추가'],
 ['별하늘을 여자 비조로 홍팀에 추가해줘','별하늘 홍팀 여 B 추가'],
 ['소망이 여 B 추가','소망이 여 B 추가'],
 ['하늘남 남자 C조 등록','하늘남 남 C 추가'],
 ['하늘남 청팀 남자 C조 등록','하늘남 청팀 남 C 추가'],
 ['전원 네 게임 맞춰줘','전원 4게임 맞추기'],
 ['새로 온 사람까지 모두 3게임씩 뛰도록 대진 다시 맞춰줘','전원 3게임 맞추기'],
 ['출전 횟수 맞춰 주세요','출전 수 맞추기'],
 ['대진 재조정해 주세요','출전 수 맞추기']
];
const practice=require('node:fs').readFileSync(require.resolve('../docs/minton-live/team-desk-practice.html'),'utf8');
const cases=JSON.parse(practice.match(/const cases=(\[.*\]);/)[1]);
assert.equal(cases.length,5);
for(const {request,line} of cases){
  const available=['청마루','청가람','청바다','홍하늘'];
  if(line.includes('맞추기'))available.push('청신입');
  assert.equal(interpret(request,'team',available),line,request);
}
const daily=[
 ['청마루 청가람 한조','청마루 청가람 예약'],
 ['청마루랑 청가람 페어로 한 겜 잡아줘','청마루 청가람 예약'],
 ['청마루 청가람 같은 편 좀 잡아줘','청마루 청가람 예약'],
 ['청마루 청가람 대 홍하늘 홍나래 한 판 잡아줘','청마루 청가람 대 홍하늘 홍나래 예약'],
 ['대기 2번 청마루 대타로 청가람 좀 넣어줘','2순위 청마루 대신 청가람 교체'],
 ['청가람 휴식 해제해줘','청가람 복귀'],
 ['홍하늘 지각 등록','홍하늘 지각 등록'],
 ['나래가 도착했어','나래 도착'],
 ['홍나래 선수가 잠시 쉬게 해 줘','홍나래 휴식'],
 ['청마루 복귀해 줘','청마루 복귀'],
 ['청마루하고 청가람을 같은 편으로 예약해줘','청마루 청가람 예약'],
 ['연습01 연습02 예약','연습01 연습02 예약'],
 ['청마루랑 청가람 대 홍하늘이랑 홍나래 예약','청마루 청가람 대 홍하늘 홍나래 예약'],
 ['청마루, 청가람 vs 홍하늘, 홍나래로 대진 편성해 줘','청마루 청가람 대 홍하늘 홍나래 예약'],
 ['이 번 코트에서 청마루 대신 이봄으로 교체해줘','2코트 청마루 대신 이봄 교체'],
 ['일 순위 청마루를 이봄으로 바꿔줘','1순위 청마루 대신 이봄 교체'],
 ['2코트 청마루 빼고 청가람 넣어줘','2코트 청마루 대신 청가람 교체']
];
for(const [mode,rows] of Object.entries({team,daily})){
  for(const [spoken,want] of rows){
    let line;
    assert.doesNotThrow(()=>{line=interpret(spoken,mode,names);},spoken);
    assert.equal(line,want,spoken);
    const cmd=parse[mode](line);
    if(cmd.names)assert(cmd.names.every(n=>names.includes(n)));
    if(cmd.goal)assert.equal(cmd.goal,Number(line.split(' ')[1][0]));
  }
  for(const phrase of ['','홍하늘 지각\n홍나래 도착','청마루 도착해 줘. 홍하늘 도착해 줘','청마루 도착하지 마','청마루 오면 등록해 줘','청마루 지각 그리고 이봄 휴식','홍하늘 아직 안 왔어요','누군가 도착','청마루 지각 취소','@ 도착','청마루;도착','청마루 휴식?','청마루 대신 홍하늘 교체','9번 경기 청마루 대신 청마루 교체','0번 홍팀 승','청마루랑 아무개 예약','임의 선수 등록','https://example.test/','가'.repeat(260)])assert.throws(()=>interpret(phrase,mode,names),Error,phrase);
  assert.throws(()=>interpret('이봄 복귀',mode,[...names,'이봄']),/동명이인/);
  assert.throws(()=>interpret('이봄이 도착',mode,[...names,'이봄이']),/동명이인/);
}
for(const phrase of ['청마루 지각','청마루가 늦는대','홍하늘 도착하면 지각 등록','다음 라운드 3번 청마루 대신 이봄 교체','청마루 이봄 홍하늘 홍나래 예약','청마루 이봄 대신아님 홍하늘 홍나래 예약','2코트 청마루 청가람 교체','1번 홍팀 승','출전 수 맞추기'])assert.throws(()=>interpret(phrase,'daily',names),Error,phrase);
for(const phrase of ['2코트 청마루 대신 이봄으로 교체','홍하늘 남자 C조 추가','청신입 남자 등록','청신입 청팀 C 추가','청신입 여 남 C 추가','청신입 여 B C 추가','청신입 청팀 홍팀 남 C 추가','아무개 이봄 예약','홍하늘 휴식하고 청마루 지각','네 게임 말고 세 게임 맞춰줘','청팀 승','청마루를 3번 교체해줘','1번 청팀 승 2번 홍팀 승'])assert.throws(()=>interpret(phrase,'team',names),Error,phrase);
assert.throws(()=>interpret('2코트 청마루 대신 이봄 교체','team',names),/코트 번호 대신 경기 번호/);
assert.throws(()=>interpret('다온 오면 남자 C조 추가','team',names),/지금/);
assert.throws(()=>interpret('청마루 지금 체육관에 들어왔어','team',names),e=>e.code==='unsupported');
console.log('voice-intents regression: team '+team.length+', daily '+daily.length+' and rejection checks passed');

for(const t of ['3번 코트 청마루 대타로 청가람 넣어줘','3번 청마루 대타로 청가람 넣지 마','청마루 청가람 한조'])assert.throws(()=>interpret(t,'team',names));
for(const t of ['청마루 청가람 페어로 묶지 마','청마루 청가람 한 판','청마루 청가람 한조로 두 게임 잡아줘','3번 경기 청마루 대타로 청가람 넣어줘','홍하늘 대타로 청가람'])assert.throws(()=>interpret(t,'daily',names));

const {lateCover}=require('../js/voice-intents');
for(const t of ['청마루가 늦는대. 청가람으로 대신 넣어줘','청마루 지각 처리하고 청가람 투입해줘'])assert.deepEqual(lateCover(t,names),{out:'청마루',incoming:'청가람'},t);
for(const t of ['청마루 늦는대. 청가람 대신 넣지 마','청마루 늦으면 청가람 넣어줘','청마루 늦는대. 3번 청가람 넣어줘','청마루 늦는대 청마루 넣어줘','청마루 지각','청마루 늦는대 아무개 대신 넣어줘'])assert.equal(lateCover(t,names),null,t);
