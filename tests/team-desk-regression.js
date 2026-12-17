'use strict';
const a=require('node:assert/strict');
const fs=require('node:fs');
const {invitation,readDraft,parse,plan}=require('../js/team-desk');
const origin='https://example.test/badminton/view.html?id=ABC234&viewer=Tester&member=M1#private';
const start=1777788888999;
const msg=invitation(origin,'ABC234',start);
a(!/Tester|private|M1|viewer=|member=|grantToken/.test(msg));
const url=msg.split('\n').pop()+encodeURIComponent('1번 청팀 승');
a.deepEqual(readDraft(url),{start,rev:0,line:'1번 청팀 승'});
const gpt=url.replace('#','&utm_source=chatgpt.com#');
a.deepEqual(readDraft(gpt),{start,rev:0,line:'1번 청팀 승'});
for(const bad of [gpt.replace('chatgpt.com','other.test'),gpt.replace('#','&viewer=Tester#'),gpt.replace('#','&utm_source=chatgpt.com#')])a.throws(()=>readDraft(bad));
for(const bad of [url+'&desk=2',url+'&actor=admin',url.replace('#','&member=1#'),url.replace(String(start),'')])a.throws(()=>readDraft(bad));
for(const bad of ['1번 청팀 승\n2번 홍팀 승','5코트 청팀 승','예약','새별 추가','이름 변경','팀전 종료','{"type":"team-official-result"}'])a.throws(()=>parse(bad));
const m={num:1,round:1,court:2,t1:['가람','나래'],t2:['다온','라온']};
const ctx={people:[...m.t1,...m.t2,'마루','새로'].map((n,i)=>({n,id:'p'+i})),
  matches:[m,{...m,num:2,round:2},{...m,num:3,round:3}],rounds:[1,2],late:()=>false,
  options:()=>['마루','새로'].map(name=>({name,ratingsKnown:true,allowed:true,rawBalance:0,adjustedBalance:0})),
  started:()=>false,label:t=>t==='blue'?'청팀':'홍팀'};
const run=(s,c)=>plan(s,{...ctx,...c});
a.deepEqual(run('1번 청팀 승').command,{type:'team-official-result',matchNum:1,expectedWin:'',win:'t1'});
a.throws(()=>run('2번 홍팀 승'));
a.throws(()=>run('1번 홍팀 승 정정'));
const played={matches:[{...m,win:'t1'}]};
a.throws(()=>run('1번 홍팀 승',played));
a.throws(()=>run('1번 청팀 승 정정',played));
a.equal(run('1번 홍팀 승 정정',played).command.expectedWin,'t1');
const sub='1번 가람 대신 마루 교체';
const result=run(sub);
a.deepEqual(result.command.expectedT1,m.t1);
a.deepEqual(result.command.expectedT2,m.t2);
a.equal(result.command.inName,'마루');
a.equal(run('1번 가람 대신 새로 교체').command.inName,'새로');
a.equal(run('2번 가람 대신 마루로 교체 예약').command.matchNum,2);
a.throws(()=>run('3번 가람 대신 마루 교체'));
a.throws(()=>run(sub,played));
a.throws(()=>run(sub,{options:()=>[]}));
a.throws(()=>run(sub,{late:()=>true}));
a.throws(()=>run(sub,{people:ctx.people.concat({n:'마루'})}));
a(run(sub,{started:()=>true}).warning);
a(run(sub,{options:()=>[{name:'마루',crossTeam:true}]}).warning);
a.equal(run('나래 지각').command.late,true);
a.equal(run('나래 도착',{late:()=>true}).command.late,false);
a.throws(()=>run('나래 복귀'));
a.throws(()=>run('나래 홍팀 여 B 추가'));
a.deepEqual(run('별빛 홍팀 여 B 추가').command,{type:'team-official-roster',action:'add',playerName:'별빛',team:'red',gender:'F',grade:'B',level:4});
a.equal(run('새빛 청팀 남 초심 추가').command.level,2);
const view=fs.readFileSync('view.html','utf8');
a(view.includes('id="teamDeskApply" hidden'));
a(view.indexOf('js/team-desk.js')>view.indexOf('js/live-view.js'));
a(fs.readFileSync('js/live-view.js','utf8').includes('_teamGrantName!==viewer.n||!stillValid()'));
console.log('team operator drafts, scope, preview guards and field actions passed');
const {changes}=require('../js/team-desk');
const unavailable=n=>n==='가람';
const affected={matches:[...ctx.matches,{...m,num:4,round:4,win:'t1'},{...m,num:5,round:5,voided:true}]};
for(const action of ['당일 취소','불참','조퇴','참가 취소']){
  const choice=run('가람 '+action,affected);
  a.deepEqual(choice.command,{type:'team-official-late',playerName:'가람',late:true});
  a.match(choice.note,/1번 · 2번 · 3번/);
  a.doesNotMatch(choice.note,/4번|5번/);
}
a.deepEqual(changes(ctx.people,affected.matches,unavailable)[0].games.map(m=>m.num),[1,2,3]);
a.deepEqual(changes(ctx.people,affected.matches,()=>false),[]);
const vacancy='3번 가람 대신 마루 교체';
a.throws(()=>run(vacancy));
a.equal(run(vacancy,{late:unavailable}).command.matchNum,3);
a.throws(()=>run(vacancy,{late:()=>true}));
a.notDeepEqual(run(sub,{late:unavailable}),run(sub),'return must invalidate a vacancy draft even in the current round');
a.throws(()=>run('4번 가람 대신 마루 교체',{...affected,late:unavailable}));
a.throws(()=>run('5번 가람 대신 마루 교체',{...affected,late:unavailable}));
a.throws(()=>run('가람 모든 경기 삭제'));
console.log('same-day absence, return, remaining seats and historical results passed');
// A badly transcribed player can only be selected from a known match.
const {askLineup}=require('../js/team-desk');
const garbled='1번 경기 기만을 대신 마루 넣어줘.';
const choices=askLineup(garbled,ctx);
a.deepEqual(choices.map(x=>x.sentence),[...m.t1,...m.t2].map(n=>'1번 '+n+' 대신 마루 교체'));
a(choices.every(x=>x.target&&x.question.includes('빠질 선수')));
for(const text of ['1코트 기만을 대신 마루 넣어줘','1번 경기 기만을 대신 없는이 넣어줘',
  '1번 경기 가람 대신 마루 넣어줘','1번 경기 새로 대신 마루 넣어줘','1번 경기 기만을 대신 마루 넣어주지 마',
  '1번 경기 기만을 대신 마루 넣어줘 내일','1번 경기 기만을 대신 마루 넣어줘?','1번 경기 지각 대신 마루 넣어줘'])
  a.deepEqual(askLineup(text,ctx),[],text);
a.deepEqual(askLineup(garbled,{...ctx,...played}),[]);
a.deepEqual(askLineup(garbled,{...ctx,people:[...ctx.people,{n:'마루'}]}),[]);
a.throws(()=>askLineup(garbled,{...ctx,options:()=>[]}),/교체할 수 있는/);
a.throws(()=>askLineup(garbled,{...ctx,late:n=>n==='마루'}),/교체할 수 있는/);
