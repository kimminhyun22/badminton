'use strict';
const a=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {boardData}=require('../js/team-desk');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const one=(num,round,court,first)=>({num,round,court,t1:[first,'가'+num],t2:['나'+num,'다'+num]});
const data={title:'가상 모임',courts:2,pointSystem:21,gamesPerPlayer:3,
  members:{secret:'must not leak'},officialClaims:{secret:'must not leak'},matches:[
    one(6,4,1,'대기'),one(4,3,2,'경기중'),one(3,3,1,'출전'),
    one(1,1,1,'경기중'),{...one(2,1,2,'출전'),win:'t1'}]};
const before=JSON.stringify(data);
const view=boardData(data,1,()=>false);
a.deepEqual(view.board.active.map(m=>m.num),[1,2]);
a.deepEqual(view.board.next.map(m=>[m.num,m.ready]),[[3,true],[4,false]]);
a.equal(boardData(data,1,n=>n==='출전').board.next[0].ready,false);
a(!JSON.stringify(view).includes('secret'));
a.equal(JSON.stringify(data),before);
const html=read('view.html');
a(html.includes('js/club-board.js?')&&html.indexOf('js/club-board.js?')<html.indexOf('js/team-desk.js?'));
a(!read('js/board-app.js').includes('onVoice'));
class Node{
  constructor(tag){this.tag=tag;this.children=[];}
  append(n){n.remove();n.parent=this;this.children.push(n);}
  remove(){if(this.parent)this.parent.children=this.parent.children.filter(n=>n!==this);this.parent=null;}
  replaceChildren(){this.children=[];}
  setAttribute(){}
  showModal(){this.open=true;}
  close(){this.open=false;this.onclose();}
}
const body=new Node('body'),events=[];
const ctx={document:{head:new Node('head'),body,createElement:t=>new Node(t),addEventListener(){}},
  navigator:{onLine:true},window:{addEventListener(){},SpeechSynthesisUtterance:class{constructor(text){this.text=text;}},
    speechSynthesis:{speak(v){events.push(v.text);},cancel(){events.push('cancel');}}},
  setInterval(){},clearInterval(){}};
vm.runInNewContext(read('js/club-board.js'),ctx);
const display=ctx.clubBoardView;
const voice=()=>events.push('mic');
display.show(view,{});
const dialog=body.children[0],head=dialog.children[0];
const button=()=>head.children.find(n=>n.className==='cb-voice');
a(!button());
display.show(view,{onVoice:voice,connected:true});
a.equal(button().textContent,'AI 지시');
head.children.find(n=>n.textContent==='다음 호명').onclick();
a.match(events[0],/3라운드 1코트, 출전/);
a(!events[0].includes('경기중'));
const oldClick=button().onclick;
oldClick();
a.deepEqual(events.slice(1),['cancel','mic']);
display.show(view,{onVoice:voice,connected:false});
a(button().disabled);
button().onclick();
display.show(view,{});
a(!button());
oldClick();
a.equal(events.length,3,'stale or disconnected callback must not start recognition');
display.clear();
console.log('PASS team operator board: round projection, late/active hold, separate voice capability, immediate stop and reconnect safety');
