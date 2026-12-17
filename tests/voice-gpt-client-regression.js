'use strict';
// Run typed instructions, edits and interruption against delayed, synthetic replies.
const a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const read=f=>fs.readFileSync('js/'+f+'.js','utf8');
const source=read('voice-desk');
const parse={team:require('../js/team-desk').parse,daily:require('../js/field-desk').parse};
const tick=()=>new Promise(r=>setImmediate(r));
const names=['청마루','청가람','홍하늘','홍나래'];
const ask='청마루하고 청가람 두 사람이 같이 뛸 수 있게 한 번 붙여 줄 수 있어';
const line='청마루 청가람 예약';
function setup({mode='daily',people=names,code=source}={}){
  class Element{
    constructor(){this.handlers={};this.value='';this.open=true;}
    addEventListener(k,f){this.handlers[k]=f;}
    dispatch(k){this.handlers[k]?.();}
    querySelector(k){return k==='[data-voice-status]'?notice:null;}
    setAttribute(){}focus(){}blur(){}
    contains(x){return this===x;}
  }
  const doc=new Element(),input=new Element(),dialog=new Element(),notice=new Element(),win=new Element();
  let session='one',time=10;
  const calls=[],reviewed=[];
  const timers=new Map();
  const ctx=vm.createContext({Date:{now:()=>time},document:doc,setTimeout(fn,ms){timers.set(ms,fn);return ms;},clearTimeout(id){timers.delete(id);},
    addEventListener:(k,f)=>win.addEventListener(k,f)});
  for(const s of [read('voice-intents'),read('voice-model'),code])vm.runInContext(s,ctx);
  const desk=ctx.VoiceDesk.mount({mode,dialog,input,scope:()=>session,names:()=>people,reset(){},
    cloud:(text,valid,prior)=>new Promise((resolve,reject)=>calls.push({valid,resolve,reject,text,prior})),
    validate({line}){
      const p=parse[mode](line);
      return p.names||[p.person,p.out,p.in].filter(Boolean);
    },
    review:()=>reviewed.push(input.value)});
  function send(text){
    type(text);
    desk.checkInput();
    if(desk.offerText())return;
    try{reviewed.push(desk.translate(text));}
    catch{desk.ask(text);}
  }
  function type(text){input.value=text;input.dispatch('input');}
  function done(extra={},i=0){calls[i].resolve({ok:true,line,...extra});return tick();}
  return {desk,doc,win,dialog,input,notice,calls,reviewed,send,type,done,scope:s=>session=s,advance:ms=>time+=ms,timers};
}
async function changed(code){
  const f=setup({code});
  f.send(ask);f.scope('two');await f.done();
  a.equal(f.reviewed.length,0);
}
async function edited(code){
  const f=setup({code});
  f.send(ask);f.input.value='홍나래 복귀';await f.done();
  a.equal(f.input.value,'홍나래 복귀');a.equal(f.reviewed.length,0);
}
async function wrongPerson(code){
  const f=setup({code});f.send(ask);
  await f.done({line:'청마루 홍하늘 예약'});a.equal(f.reviewed.length,0);
}
// Text is complete only after Send. No keystroke, paste, refocus or
// repeated button press should result in a new paid request.
function doubleTap(code){
  const f=setup({code});
  for(const ch of ask)f.type(f.input.value+ch);
  a.equal(f.input.value,ask);
  a.equal(f.calls.length+f.reviewed.length,0);
  a(f.desk.ask(ask));
  a(!f.desk.ask(ask));a.throws(()=>f.desk.checkInput());
  f.desk.setWriting(true,true);
  f.input.dispatch('input');
  a(f.calls[0].valid());a.equal(f.calls.length,1);
  return f;
}
async function recovery(){
  const late=setup();late.type(ask);a(late.desk.ask(ask));late.timers.get(20000)();
  a(!late.desk.listening());a(!late.calls[0].valid());a.match(late.notice.textContent,/시간/);
  a(late.desk.ask(ask));await late.done();a.equal(late.reviewed.length,0);
  await late.done({},1);a.deepEqual(late.reviewed,[line]);
  const f=doubleTap(source);
  await f.done({usage:{tier:'fast'}});a.deepEqual(f.reviewed,[line]);a.match(f.notice.textContent,/GPT 제안 · Fast/);
  // Keep editable text on network failure. Only an explicit resubmission may
  // retry, never a delayed or duplicate input event.
  for(const code of ['unavailable','deadline-exceeded']){
    const x=setup({mode:'team'});
    const phrase='청마루가 3번 경기는 힘들겠대. 청가람이 대신 출전할 수 있게 좀 바꿔 줄래';
    x.send(phrase);
    a.equal(x.calls.length,1);
    x.calls[0].reject({code:'functions/'+code});
    await tick();
    a.equal(x.input.value,phrase);a.equal(x.reviewed.length,0);a(!x.desk.listening());
    x.input.dispatch('input');a.equal(x.calls.length,1);
    a(x.desk.ask(phrase));a.equal(x.calls.length,2);
    await x.done({line:'3번 청마루 대신 청가람 교체',usage:{tier:'default'}},1);
    a.match(x.notice.textContent,/표준/);a.deepEqual(x.reviewed,['3번 청마루 대신 청가람 교체']);
  }
  const u=setup();u.send(ask.normalize('NFD').replace(/ /g,'\u00a0')+'…');a.equal(u.calls[0].text,ask+'.');
  const local=setup();local.send('청마루 휴식');a.match(local.notice.textContent,/기기 해석/);a.equal(local.calls.length,0);
  for(const phrase of ['청마루 휴식 하지 마',ask.repeat(8)]){
    const x=setup();x.send(phrase);
    a.equal(x.calls.length+x.reviewed.length,0);
  }
  for(const [clause,replacement] of [
    ['pending||picking||refused','picking||refused'],
    ["if(preservesInput())return;",""],
    ["if(pending)throw Error(","if(false)throw Error("]
  ]){
    a(source.includes(clause));a.throws(()=>doubleTap(source.replace(clause,replacement)),a.AssertionError);
  }
}
async function check(){
  for(const expected of [0,1,3]){
    const h=setup();
    for(const name of names.slice(1))h.desk.remember('late',[name]);
    h.advance(20000);
    h.desk.remember('pair',names.slice(0,2));
    h.desk.remember('pair',names.slice(0,2));
    h.advance([60000,40000,0,39999][expected]);
    h.send(ask);
    a.equal(h.calls[0].prior.length,expected);
    if(expected)a.deepEqual([...h.calls[0].prior.at(-1).names],names.slice(0,2));
    h.scope('other');h.desk.check();await h.done();a.equal(h.reviewed.length,0);
    h.scope('one');a.throws(()=>h.desk.checkInput());h.type('');h.send(ask);a.equal(h.calls[1].prior.length,0);
  }
  await recovery();
  const f=setup();f.send('청마루랑 청가람 같은 편으로 예약해 줘');a.deepEqual(f.reviewed,[line]);a(!f.calls.length);
  f.send(ask);a.equal(f.calls.length,1);a(f.calls[0].valid());a(f.desk.listening());
  a(!f.desk.ask(ask));a.throws(()=>f.desk.checkInput());a.equal(f.reviewed.length,1);
  f.type(ask);a(f.desk.listening());a(f.calls[0].valid());
  await f.done();f.type(line);a(f.desk.preservesInput());a.equal(f.calls.length,1);a.deepEqual(f.reviewed,[line,line]);a.match(f.notice.textContent,/GPT 제안/);
  f.desk.checkInput();f.scope('two');a.throws(()=>f.desk.checkInput(),/바뀌/);
  for(const t of ['https://example.test/?desk=청마루','청마루 010 0000 0000','청마루 휴식하지 마','청마루 도착하면 투입 부탁','청마루 @example.test','청마루 인증번호 확인','아무개 휴식']){
    const stop=setup();stop.send(t);a.equal(stop.calls.length,0,t);
  }
  const four=setup();
  four.send('청마루랑 청가람은 한 팀으로 해 주고 홍하늘이랑 홍나래는 상대편으로 짜 줘');
  await four.done({line:'청마루 청가람 대 홍하늘 홍나래 예약',followGoal:null});
  a.deepEqual(four.reviewed,['청마루 청가람 대 홍하늘 홍나래 예약']);
  const ambiguous=setup({people:[...names,'청마루']});ambiguous.send(ask);a.equal(ambiguous.calls.length,0);
  for(const cancel of [
    b=>{b.dialog.open=false;b.dialog.dispatch('close');b.dialog.open=true;},
    b=>{b.doc.hidden=true;b.doc.dispatch('visibilitychange');b.doc.hidden=false;},
    b=>b.win.dispatch('pagehide'),
    b=>{b.scope(false);b.desk.check();b.scope('one');},
    b=>b.send('홍하늘 휴식')
  ]){
    const b=setup();b.send(ask);cancel(b);a(!b.calls[0].valid());
    await b.done();a(!b.reviewed.includes(line));
  }
  for(const invalid of [{ok:false},{line:'',message:'시간 지정은 지원하지 않습니다.'},{line:'청마루 휴식\n홍하늘 복귀'},{locks:[-1]},{followGoal:13}]){
    const b=setup();b.type(ask);a(b.desk.ask(ask));await b.done(invalid);a(!b.reviewed.length);
    a.throws(()=>b.desk.checkInput());a(!b.desk.ask(ask));a.equal(b.calls.length,1);
  }
  const failed=setup();failed.send(ask);failed.calls[0].reject({code:'functions/resource-exhausted',message:'secret'});await tick();
  a.match(failed.notice.textContent,/한도/);a(!failed.notice.textContent.includes('secret'));a(!failed.reviewed.length);
  const t=setup({mode:'team'});t.send('청신입 남자 C조로 추가하고 4번 경기는 고정해서 전원 세 게임씩 맞춰 줘');
  await t.done({line:'청신입 남 C 추가',locks:[4],followGoal:3});
  a.equal(t.desk.draft().followGoal,3);a.equal(t.desk.draft().locks[0],4);
  a.deepEqual(t.reviewed,['청신입 남 C 추가']);t.win.dispatch('pagehide');a.throws(()=>t.desk.checkInput());
  for(const [test,clause] of [[changed,'available()===token&&input.value===ticket.value'],[edited,'pending===ticket&&available()===token&&input.value===ticket.value'],[wrongPerson,'affected.some(n=>!compact(text).includes(compact(n)))']]){
    await test(source);a(source.includes(clause));
    const mutation=source.replace(clause,test===wrongPerson?'false':'true');
    await a.rejects(test(mutation),a.AssertionError);
  }
  for(const file of ['club-checkin','team-desk','field-desk'])a(read(file).includes("'interpretVoiceDesk'"));
  console.log('GPT client proposed only after valid response, rejected stale or sensitive input, prevented replays and caught 6 mutations including repeated submissions and interrupted typing');
}
check().catch(e=>{console.error(e);process.exitCode=1;});
