'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const api=require('../js/court-result');
const parse=require('../js/team-desk').parse;
const src=fs.readFileSync('js/court-result.js','utf8');
const browser=source=>vm.runInNewContext(source+';window.CourtResult',{window:{}});
const one={num:3,round:2,court:1,t1:['김하늘','정우진'],t2:['임새봄','송연수']};
const two={num:4,round:2,court:2,t1:['박가람','최영진'],t2:['오연주','김은서'],startAt:1000};
const three={num:5,round:2,court:3,t1:['한아름','이진희'],t2:['유민주','배종욱'],win:'t1'};
const waiting={...one,num:6,court:3,round:3,startAt:2000};
const invalid={...two,num:7,court:4,voided:true};
const names=[one,two,three].flatMap(m=>[...m.t1,...m.t2]).concat('이민수','홍승희');
const ctx={matches:[one,two,three,waiting,invalid],currentRound:2,names};
const snapshot=JSON.stringify(ctx);
function exercise({resolve}){
 const convert=(text,extra)=>resolve(text,{...ctx,...extra});
 const denied=(text,extra)=>assert.throws(()=>convert(text,extra),e=>e.name==='Error'&&/[가-힣]/.test(e.message),text);
 denied('3코트 청승');
 denied('4코트 홍승');
 denied('1코트 청승',{matches:[{...one,waiting:true}]});
 for(const text of ['1코트 청승','1번 코트 청팀이 이겼어','김하늘 승','하늘이가 이겼어','하늘이네 팀이 이겼어','김하늘 쪽 승','하늘이네 승리했어','1코트 청팀이 승리했습니다','김하늘 정우진 조 승리','김하늘 정우진 승리',
    '김하늘이랑 정우진이 이겼어','1코트 하늘이 이김','3번 경기 김하늘 승','하늘 · 우진 승리!','1 코트에서 정우진 선수가 이겼어요.']){
    assert.equal(convert(text),'3번 청팀 승',text);
    assert.deepEqual(parse(convert(text)),{kind:'win',num:3,win:'t1',fix:false});
 }
 for(const text of ['1번 코트 홍팀이 이겼어','임새봄 승','임새봄 님 팀 승리','송연수팀 이겼어','연수와 새봄 승리','3번 경기 송연수가 이겼다','1코트 홍팀 승으로 입력해줘']){
    assert.equal(convert(text),'3번 홍팀 승',text);
 }
 assert.equal(convert('2코트 오연주 이겼음'),'4번 홍팀 승');
 for(const text of ['1코트 김하늘 대신 이민수 교체','1번 코트에서 하늘이 대신 민수 넣어줘','1코트 하늘이를 민수로 교체','1코트 김하늘을 이민수로 바꿔줘']){
   const line=convert(text);
   assert.equal(line,'3번 김하늘 대신 이민수 교체',text);
   assert.deepEqual(parse(line),{kind:'sub',num:3,out:'김하늘',in:'이민수'});
 }
 for(const text of ['3번 청팀 승','2번 경기는 홍팀이 이겼어. 결과를 넣어 줘.','3번 청팀 승 정정','십삼 번 경기 청팀이 이겼어요!','스물한 번 홍팀 승리로 정정해줘','3번 홍팀 승으로 정정해줘','3번경기 홍승','김하늘 지각','홍승희 휴식','김하늘 도착',
   '3번 김하늘 대신 이민수 교체','김하늘 대신 이민수 넣어줘','전원 3게임 맞추기','김하늘 이민수 예약','추가 대진','출전 수 맞추기'])assert.equal(convert(text),'',text);
 for(const text of ['9코트 청팀이 이겼어','5번 경기 한아름 승','6번 경기 김하늘 승','한아름 승',
   '1코트 박가람 승','김하늘 임새봄 승리','김하늘 박가람 승','김하늘 김하늘 이김','김하늘 이겼어?','홍팀 승','1코트 승',
   '김하늘 승 정정','1코트 홍승 정정','김하늘 승 아님','김하늘 이기지 않았어','1코트 홍승 처리하지 마','김하늘이 안 이겼어',
   '1코트 청승 2코트 홍승','1코트 홍승 그리고 김하늘 지각','김하늘 승, 송연수 불참','1코트 하늘이 대신 민수 넣지마',
   '1코트 민수 대신 하늘 교체','1코트 하늘 대신 가람 교체','1코트 하늘 민수 교체','3코트 김하늘 대신 이민수 교체'])denied(text);
 denied('1코트 청승',{currentRound:0});
 denied('1코트 청승',{matches:[one,{...two,court:1}]});
 denied('김하늘 승',{matches:[one,{...one,num:8,court:4}]});
 denied('1코트 청승',{matches:[{...one,status:'waiting'}]});
 denied('1코트 청승',{matches:[{...one,win:'t2'},waiting]});
 denied('김하늘 승',{names:[...names,'김하늘']});
 denied('하늘 승',{names:[...names,'정하늘']});
 denied('하늘이 이김',{names:[...names,'하늘이']});
 denied('1코트 하늘 대신 민수 교체',{names:[...names,'임민수']});
 assert.equal(JSON.stringify(ctx),snapshot);
}
exercise(api);
exercise(browser(src));
for(const clause of ['Number(m.round)===Number(currentRound)&&','!m.voided&&','!m.win&&','!m.waiting&&']){
 assert(src.includes(clause));assert.throws(()=>exercise(browser(src.replace(clause,''))),assert.AssertionError,clause);
}
console.log('Court results · current round, team and player identity, replacements, unchanged commands, 4 mutations passed');
