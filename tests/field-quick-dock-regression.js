'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('js/live-view.js','utf8');
function cut(from,to){
  const start=source.indexOf('function '+from+'('),end=source.indexOf('function '+to+'(',start+1);
  assert(start>=0&&end>start,from);
  return source.slice(start,end);
}
const testCode=[
  cut('_officialJumpHtml','_officialLogTime'),cut('_teamQuickActive','_substituteHintHtml'),
  cut('_swappableRounds','_bracketSideHtml'),cut('_matchByNum','_bookedInRound')
].join('\n');
function verify(code){
  const game=(num,round,court,extra={})=>({num,round,court,t1:['E2E청가','E2E청나'],t2:['E2E홍가','E2E홍나'],...extra});
  const data={id:'E2E',currentRound:2,matchMode:'team',createdAt:Date.now()-1000,
    matches:[game(9,5,1),game(1,1,1,{win:'t1'}),game(4,3,1,{voided:true}),game(5,4,1),game(3,2,2),game(2,2,1)]};
  let actor={n:'E2E임원',id:'test'},called=[],picker=null;
  class Node {
    constructor(){this.children=[];this.dataset={};}
    setAttribute(k,v){this[k]=v;}
    append(n){this.children.push(n);}
    querySelector(k){return this[k]??=new Node();}
    showModal(){this.open=true;}
    close(){this.open=false;this.onclose();}
    remove(){picker=null;}
  }
  const ui={_canFixResult:()=>!!actor,_canSubstitute:()=>!!actor,_viewerInfo:()=>actor,
    _lastOfficialAction:()=>null,esc:String,_usesFixedTeams:d=>d.matchMode==='team',
    _liveFinished:d=>!!d.finishedAt,_settled:m=>m.win||m.voided,_lateOn:()=>false,
    window:{_lastLiveData:data},document:{createElement:()=>new Node(),body:{appendChild:n=>{picker=n;}},
      getElementById:id=>id==='teamSwapPicker'?picker:null},
    openTeamSubstitutePanel:(...args)=>called.push(args)};
  vm.runInNewContext(code,ui);
  const menu=()=>[...ui._officialJumpHtml(data).matchAll(/data-team-tool="([^"]+)"/g)].map(m=>m[1]);
  assert.deepEqual(menu(),['replace','add','roster','bracket']);
  assert.deepEqual(Array.from(ui._teamSwapMatches(data),m=>m.num),[2,3,5]);
  const pick=()=>{
    ui.openTeamSwapPicker();
    const games=picker.querySelector('.swap-games').children;
    assert.equal(games.length,3);
    return games[2].children[2].children[1].onclick;
  };
  pick()();assert.deepEqual(called,[[5,'E2E홍나']]);
  for(const [key,value] of [['t1',['E2E청다','E2E청라']],['win','t2'],['court',4]]){
    const row=data.matches[3],old=row[key],click=pick();row[key]=value;
    click();assert.equal(called.length,1,'ignore changed '+key);row[key]=old;
  }
  pick();ui._syncTeamSwapPicker(data);assert(picker.open);
  actor=null;ui._syncTeamSwapPicker(data);assert(!picker);assert.deepEqual(menu(),[]);
  actor={n:'E2E임원'};data.finishedAt=1;
  assert.deepEqual(menu(),['roster','bracket']);
  delete data.finishedAt;data.expiresAt=Date.now()-1;
  assert.deepEqual(menu(),['roster','bracket']);
  delete data.expiresAt;data.matchMode='free';assert.deepEqual(menu(),['roster','bracket']);
}
verify(testCode);
const mutations=[
  ['!_liveFinished(d)&&',''],['Date.now()<end','true'],['if(!_canFixResult(d))','if(false)'],
  ['_replaceableInMatch(d,m))','true)'],['if(!current||picker.dataset.key','if(false&&picker.dataset.key'],
  ['m.court,m.t1,m.t2','m.t1,m.t2'],['if(picker?.open&&','if(false&&']
];
for(const [from,to] of mutations){
  assert(testCode.includes(from),from);
  assert.throws(()=>verify(testCode.replace(from,to)),assert.AssertionError,from);
}
const css=fs.readFileSync('css/voice-composer.css','utf8');
for(const selector of ['#teamDeskEntry #teamDeskOpen','#officialQuickMenu #fieldCommand','#fieldBoard #fieldBoardMic','#clubPublicBoard .cb-voice']){
  assert(css.split('}').some(block=>block.includes(selector)&&block.includes('position:fixed')&&block.includes('var(--dock-base)')),selector);
}
assert(css.includes('env(safe-area-inset-bottom')&&css.includes('padding-bottom:var(--dock-space)'));
assert(css.includes('body:has(#liveScrollTop.show) #teamDeskEntry #teamDeskOpen'));
assert(css.includes('#teamDesk[open],#fieldDialog[open]'));
console.log('PASS courtside quick actions, stale selections, authority, four dock placements and '+mutations.length+' mutations');
