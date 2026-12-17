'use strict';

const assert=require('node:assert/strict');
const {test}=require('node:test');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
const source=read('js/club-staff.js');
const html=read('checkin.html');
const search=html.match(/const CHO=\[.*?\];/)[0]+
  html.slice(html.indexOf('function normalizeText('),html.indexOf('function memberIdentityPlayers('));
const copy=value=>JSON.parse(JSON.stringify(value));
const gameId='C'+'1'.repeat(32),scope='2'.repeat(32),token='3'.repeat(64),proof='4'.repeat(64);
const members=['가명가','테스트나','가명다'].map((name,i)=>({name,key:String(i+5).repeat(64),official:i===1}));
const keys=members.map(m=>m.key);
const names=members.slice(0,2).map(({key,name})=>({key,name}));
const listed={members,selected:[keys[1]],token:''};
const initial={...listed,selected:[keys[1],keys[0]],token};
const preview={names,clubName:'테스트 모임',gameDate:'2027-01-09'};
const addr='https://example.test/base/checkin.html?id='+gameId;
const defer=()=>{
  let resolve;
  const promise=new Promise(res=>{resolve=res;});
  return {promise,resolve};
};
class Element{
  constructor(tag){this.tag=tag;this.children=[];this.attrs={};this.value='';this.text='';this.disabled=false;}
  append(el){el.parent=this;this.children.push(el);}
  remove(){if(this.parent)this.parent.children=this.parent.children.filter(el=>el!==this);this.parent=null;}
  replaceChildren(){this.children.forEach(el=>el.parent=null);this.children=[];this.text='';}
  set textContent(value){this.replaceChildren();this.text=String(value);}
  get textContent(){return this.text+this.children.map(el=>el.textContent).join('');}
  get isConnected(){return this.tag==='body'||!!this.parent?.isConnected;}
  setAttribute(k,v){this.attrs[k]=v;}
  showModal(){assert(!this.open);this.open=true;}
  close(){this.open=false;this.onclose?.();}
  all(tag){return [...(this.tag===tag?[this]:[]),...this.children.flatMap(el=>el.all(tag))];}
}
function page(script=source){
  const document={body:new Element('body'),head:new Element('head'),createElement:tag=>new Element(tag)};
  const saves=[],calls=[],copies=[],shares=[],prompts=[],finishes=[];
  const navigator={clipboard:{writeText:async url=>copies.push(url)},share:async item=>shares.push(copy(item))};
  const location=new URL(addr+'&round=stale&secret=private#desk=hidden');
  const ctx=vm.createContext({document,navigator,location,URL,window:{prompt:(...args)=>prompts.push(args)}});
  vm.runInContext(search,ctx);
  vm.runInContext(script,ctx);
  const body=document.body,ui=ctx.clubStaffUI;
  let allowed=true;
  const valid=()=>allowed;
  const live=value=>{allowed=value;};
  const manage=(handler=()=>listed)=>ui.manage({gameId,scope,valid,
    send:async req=>{saves.push(copy(req));return handler(req);}});
  const join=(handler=()=>preview,link=token)=>ui.join({gameId,token:link,valid,
    call:async req=>{calls.push(copy(req));return handler(req);},finish:pass=>finishes.push(copy(pass))});
  const button=name=>body.all('button').find(el=>el.textContent===name);
  const click=name=>{
    const el=button(name);
    assert(el&&el.isConnected&&!el.disabled,name);
    return el.onclick();
  };
  const check=(name,value)=>{
    const row=body.all('label').find(el=>el.textContent===name);
    assert(row&&!row.hidden,name);
    const box=row.all('input')[0];
    box.checked=value;
    box.onchange();
  };
  const filter=needle=>{
    const search=body.all('input').find(el=>el.type==='search');
    search.value=needle;
    search.oninput();
    return body.all('label').filter(el=>!el.hidden).map(el=>el.textContent);
  };
  return {ui,body,navigator,saves,calls,copies,shares,prompts,finishes,live,manage,join,button,click,check,filter};
}
test('선택된 임원과 검색 후 선택한 사람만 전송하고, 임원방 링크에서 다른 주소 정보는 모두 뺀다',async()=>{
  const p=page();
  await p.manage(req=>req.action==='staffList'?listed:initial);
  assert.deepEqual(p.saves,[{action:'staffList',gameId,scope}]);
  assert.match(p.body.textContent,/1명 · 테스트나/);
  p.check('테스트나',false);
  assert(p.button('임원 링크 만들기').disabled);
  p.check('테스트나',true);
  assert.deepEqual(p.filter('ㄱㅁ'),['가명가','가명다']);
  p.check('가명가',true);
  assert.deepEqual(p.filter('테스트'),['테스트나']);
  assert.deepEqual(p.filter('없음'),[]);
  assert.match(p.body.textContent,/2명 · 가명가 · 테스트나/);
  await p.click('임원 링크 만들기');
  assert.deepEqual(p.saves[1],{action:'staffSave',gameId,scope,keys:initial.selected,version:''});
  assert.equal(p.copies.length+p.shares.length,0);
  assert.match(p.body.textContent,/임원방에만/);
  assert(!p.body.textContent.includes(token));
  await p.click('임원 링크 복사');
  await p.click('임원방에 공유');
  const url=addr+'#staff='+token;
  assert.deepEqual(p.copies,[url]);
  assert.equal(p.shares[0].url,url);
  assert.doesNotMatch(JSON.stringify(p.shares),/가명|테스트나|round|private|hidden/);
  delete p.navigator.clipboard;
  await p.click('임원 링크 복사');
  assert.equal(p.prompts[0][1],url);
  p.click('닫기');
  assert.equal(p.body.all('dialog').length,0);
});
test('임원 변경, 재발급, 회수는 확인 후 저장한다. 취소한 화면과 중복 클릭은 무효다',async()=>{
  const p=page();
  const tokens=[token,'8'.repeat(64),'9'.repeat(64),''];
  let i=0;
  await p.manage(req=>req.action==='staffList'?initial:{...listed,selected:req.keys,token:tokens[++i]});
  p.click('임원 변경');
  assert(p.button('변경 후 재발급').disabled);
  p.check('가명가',false);
  p.click('변경 후 재발급');
  assert.match(p.body.textContent,/운영 권한이 종료/);
  await p.click('재발급 확정');
  assert.deepEqual(p.saves[1],{action:'staffSave',gameId,scope,keys:[keys[1]],version:tokens[0]});
  p.click('재발급');
  const old=p.button('재발급 확정');
  p.click('취소');
  await old.onclick();
  assert.equal(p.saves.length,2);
  p.click('재발급');
  const submit=p.button('재발급 확정');
  await Promise.all([submit.onclick(),submit.onclick()]);
  assert.equal(p.saves.length,3);
  assert.deepEqual(p.saves[2],{action:'staffSave',gameId,scope,keys:[keys[1]],version:tokens[1]});
  await p.click('임원 링크 복사');
  assert.equal(p.copies[0],addr+'#staff='+tokens[2]);
  p.click('전원 회수');
  const revoke=p.button('회수 확정');
  p.click('취소');
  await revoke.onclick();
  assert.equal(p.saves.length,3);
  p.click('전원 회수');
  await p.click('회수 확정');
  assert.deepEqual(p.saves[3],{action:'staffSave',gameId,scope,keys:[],version:tokens[2]});
  assert(!p.button('임원 링크 복사'));
  assert(p.button('임원 링크 만들기').disabled);
  assert.match(p.body.textContent,/회수했습니다/);
});
test('저장 응답이 끊기면 목록만 다시 읽어 발급 결과를 찾는다',async()=>{
  const p=page();
  let saved=false;
  delete p.navigator.share;
  await p.manage(req=>{
    if(req.action==='staffList')return saved?initial:listed;
    saved=true;
    throw Error('network failure');
  });
  p.check('가명가',true);
  await p.click('임원 링크 만들기');
  assert(!p.button('임원 링크 복사'));
  await p.click('최신 목록 불러오기');
  assert.deepEqual(p.saves.map(req=>req.action),['staffList','staffSave','staffList']);
  assert(!p.button('임원방에 공유'));
  await p.click('임원 링크 복사');
  assert.equal(p.copies.length,1);
});
test('임원 링크에서는 이름 하나만 선택한다. 확인이 끝난 뒤 열었던 명단은 닫는다',async()=>{
  const p=page();
  const staffPass={key:keys[1],proof};
  await p.join(req=>req.action==='staffNames'?preview:{staffPass});
  assert.deepEqual(p.calls,[{action:'staffNames',gameId,token}]);
  assert.equal(p.finishes.length,0);
  assert.deepEqual(p.body.all('button').map(el=>el.textContent),['닫기','가명가','테스트나']);
  assert.match(p.body.textContent,/테스트 모임 · 2027-01-09/);
  const first=p.button('가명가'),second=p.button('테스트나');
  await Promise.all([second.onclick(),first.onclick()]);
  assert.deepEqual(p.calls[1],{action:'staffJoin',gameId,token,key:keys[1]});
  assert.equal(p.calls.length,2);
  assert.deepEqual(p.finishes,[staffPass]);
  assert.equal(p.body.textContent,'');
});
test('접속 오류와 회수, 지연 응답, 계정 변경 시 이전 권한과 명단을 사용하지 않는다',async()=>{
  const p=page();
  await p.join(undefined,'invalid');
  assert.equal(p.calls.length,0);
  const invalid=()=>{throw Object.assign(Error('private data'),{code:'functions/permission-denied'});};
  await p.join(req=>req.action==='staffNames'?preview:invalid());
  await p.click('가명가');
  assert.match(p.body.textContent,/만료/);
  assert.doesNotMatch(p.body.textContent,/가명가|private data/);
  await p.join(req=>req.action==='staffNames'?preview:{staffPass:{key:keys[1],proof}});
  await p.click('가명가');
  assert(p.button('다시 확인'));
  const deferred=defer();
  await p.join(req=>req.action==='staffNames'?preview:deferred.promise);
  const joining=p.click('가명가');
  p.ui.clear();
  await p.manage(()=>initial);
  deferred.resolve({staffPass:{key:keys[0],proof}});
  await joining;
  assert.equal(p.finishes.length,0);
  assert(p.button('임원 링크 복사'));
  p.live(false);
  await p.click('임원 링크 복사');
  assert.equal(p.copies.length,0);
  assert.equal(p.body.textContent,'');
  p.live(true);
  const delayed=defer();
  const opening=p.manage(()=>delayed.promise);
  p.live(false);
  delayed.resolve(initial);
  await opening;
  assert.equal(p.body.all('dialog').length,0);
  p.live(true);
  const failedCopy=defer();
  p.navigator.clipboard.writeText=()=>failedCopy.promise.then(()=>{throw Error('offline');});
  await p.manage(()=>initial);
  const copying=p.click('임원 링크 복사');
  p.ui.clear();
  failedCopy.resolve();
  await copying;
  assert.equal(p.prompts.length,0);
  assert.doesNotMatch(source,/innerHTML|localStorage|sessionStorage/);
});
