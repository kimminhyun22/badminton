'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const test=require('node:test');
const read=id=>fs.readFileSync('js/'+id+'.js','utf8');
const code=read('voice-desk');
const people=['박지영','박지연','김하늘','이민수'];
function setup(script=code,mode='daily',extra={}){
  class Dom{
    constructor(){this.handlers={};this.value='';this.open=true;this.children=[];}
    addEventListener(k,f){this.handlers[k]=f;}
    querySelector(k){return k==='span'?label:k==='[data-voice-mic]'?mic:k==='[data-voice-choices]'?choices:info;}
    append(v){this.children.push(v);}
    replaceChildren(){this.children=[];}
    setAttribute(){}focus(){}blur(){}
  }
  const doc=new Dom(),dialog=new Dom(),input=new Dom(),choices=new Dom(),label=new Dom(),mic=new Dom(),info=new Dom();
  doc.createElement=()=>new Dom();
  let scope='round1',rec;
  const requests=[],drafts=[];
  const ctx=vm.createContext({document:doc,addEventListener(){},setTimeout,clearTimeout,SpeechRecognition:class{
    constructor(){rec=this;} start(){this.onstart();} abort(){}
  }});
  for(const src of [read('voice-intents'),read('voice-model'),script])vm.runInContext(src,ctx);
  const desk=ctx.VoiceDesk.mount({dialog,input,mode,scope:()=>scope,names:()=>people,reset(){},
    review:()=>drafts.push(input.value),cloud:text=>new Promise(()=>requests.push(text)),validate:()=>[],...extra});
  function say(...words){
    desk.start();
    const result=words.map(transcript=>({transcript}));result.isFinal=true;
    rec.onresult({results:[result]});rec.onend();
    return rec;
  }
  return {desk,requests,drafts,input,choices,info,say,doc,mic:()=>rec,stale:()=>{scope='round2';}};
}
const phrase='박지연하고 김하늘 같은 편으로 예약해 줘';
function ambiguity(script){
  const f=setup(script);
  f.say(phrase);
  assert.deepEqual(f.drafts,[]);
  assert.deepEqual(f.requests,[]);
  assert.throws(()=>f.desk.checkInput(),/선택/);
  assert.equal(f.desk.ask(phrase),false);
  assert.deepEqual(f.choices.children.map(x=>x.textContent),['박지연 김하늘 예약','박지영 김하늘 예약']);
  const button=f.choices.children[1];
  assert.equal(button.type,'button');
  button.onclick();button.onclick();
  assert.deepEqual(f.drafts,['박지영 김하늘 예약']);
  assert.match(f.info.textContent,/박지연하고/);
  assert(f.choices.hidden);f.desk.checkInput();
}
test('two real-sounding names require a choice before review, including second position',()=>{
  ambiguity(code);
  const f=setup(code,'team');
  f.say('3번경기김하늘대신박지영넣어줘');
  assert.equal(f.choices.children.length,2);
  assert.equal(f.drafts.length,0);
});
test('optional alternate, unknown spelling and negation',()=>{
  const f=setup();
  const rec=f.say('이민숙 잠깐 휴식해 줘');
  assert.equal(rec.maxAlternatives,3);
  assert.equal(f.choices.children[0].textContent,'이민수 휴식');
  f.say('이민수 다시 복구해 줘','이민수 다시 복귀해 줘');
  assert.equal(f.choices.children[0].textContent,'이민수 복귀');
  f.say('이민수 휴식하지 마','이민수 휴식');
  assert.equal(f.choices.children.length+f.requests.length+f.drafts.length,0);
});
function stale(script){
  const f=setup(script);
  f.say(phrase);const old=f.choices.children[0];f.stale();old.onclick();
  assert.equal(f.drafts.length,0);
  assert.throws(()=>f.desk.checkInput());
}
test('stale, hidden and edited choices cannot be replayed',()=>{
  stale(code);
  for(const cancel of [f=>{f.doc.hidden=true;f.doc.handlers.visibilitychange();f.doc.hidden=false;},
     f=>{f.input.value='이민수 휴식';f.input.handlers.input();},f=>{f.stale();f.desk.check();}]){
    const f=setup();f.say(phrase);const old=f.choices.children[0];cancel(f);old.onclick();
    assert.equal(f.choices.children.length+f.requests.length+f.drafts.length,0);
  }
});
test('complex speech chooses between similar names before a single GPT call',()=>{
  const f=setup();
  f.say('박지영하고 김하늘 두 사람이 같이 뛸 수 있게 한 번 붙여 줄 수 있어');
  assert.equal(f.requests.length,0);
  const b=f.choices.children.find(x=>x.textContent==='박지연');assert(b);b.onclick();b.onclick();
  assert.equal(f.requests.length,1);assert.match(f.requests[0],/^박지연하고/);
  assert.throws(()=>f.desk.checkInput());
});
test('interruption preserves alternatives from a complete recognition result',()=>{
  const f=setup(code,'team');
  f.desk.start();
  const results=[{transcript:'3번 경기 김하늘 대신 이민수 넣어 줘'},{transcript:'3번 경기 김하늘 대신 박지영 넣어 줘'}];
  results.isFinal=true;
  f.mic().onresult({results:[results]});
  f.mic().onerror({error:'network'});f.mic().onend();
  assert.equal(f.choices.children.length,0);assert(f.desk.reviewRecovered());
  assert.equal(f.choices.children.length,2);assert.equal(f.requests.length+f.drafts.length,0);
  assert.throws(()=>f.desk.checkInput(),/선택/);
});
test('mutations remove required name or session check',()=>{
  for(const [from,to,run] of [['return distance===1;','return false;',ambiguity],['available()!==token||input.value!==text','false',stale]]){
    assert(code.includes(from));assert.throws(()=>run(code.replace(from,to)),assert.AssertionError);
  }
});

const longSwap='김하늘이 3번 경기는 힘들겠대. 이민숙이 대신 출전할 수 있게 좀 바꿔 줄래';
function corrected(script){
  const f=setup(script,'team');
  f.say(longSwap,longSwap.replace('이민숙','이민수'));
  assert.equal(f.requests.length+f.drafts.length,0);
  assert.deepEqual(f.choices.children.map(x=>x.textContent),['이민수']);
  assert.match(f.info.textContent,/이민숙/);
  const b=f.choices.children[0];b.onclick();b.onclick();
  assert.deepEqual(f.requests,[longSwap.replace('이민숙','이민수')]);
  assert.equal(f.drafts.length,0);
}
test('long voice commands retain the original match and require an explicit name choice',()=>{
  corrected(code);
  const needle='const missing=missingName(text,alts,mode,roster);';
  assert(code.includes(needle));
  assert.throws(()=>corrected(code.replace(needle,'const missing=[];')),assert.AssertionError);
  for(const [mode,phrase,target] of [
    ['team',longSwap,'이민수'],
    ['team',longSwap+'?','이민수'],
    ['team',longSwap.replace('이민숙','이 민 숙'),'이민수'],
    ['team',longSwap.replace('이민숙','이민수').replace('김하늘','김하눌'),'김하늘'],
    ['daily','김하늘하고 이민숙 두 사람이 같이 뛸 수 있게 한 번 붙여 줄 수 있어','이민수']
  ]){
    const f=setup(code,mode);f.say(phrase);
    assert.deepEqual(f.choices.children.map(x=>x.textContent),[target],phrase);
    assert.equal(f.requests.length+f.drafts.length,0);
    const btn=f.choices.children[0];f.stale();btn.onclick();
    assert.equal(f.requests.length+f.drafts.length,0);
  }
});
test('a name alternative never changes another condition or a valid pair',()=>{
  const f=setup(code,'team');
  const exact=longSwap.replace('이민숙','이민수');
  f.say(exact,longSwap);
  assert.deepEqual(f.requests,[exact]);assert.equal(f.choices.children.length,0);
  const g=setup(code,'team');
  g.say(longSwap,exact.replace('3번','7번'));
  g.choices.children[0].onclick();assert.deepEqual(g.requests,[exact]);
  for(const phrase of [longSwap+' 하지 마',longSwap+' 말고',longSwap+' 내일',longSwap+' 부상',longSwap+' 신규 등록']){
    const h=setup(code,'team');h.say(phrase);
    assert.equal(h.choices.children.length+h.drafts.length,0);
    assert(!h.requests.some(x=>x.includes('이민수')));
  }
});
test('typed requests can resolve one sound in a name or verb without automatic execution',()=>{
  for(const [mode,phrase,target] of [
    ['team',longSwap,'이민수'],
    ['daily','김하늘 이민숙 예약','김하늘 이민수 예약'],
    ['daily','김하늘 이민수 예악해줘','김하늘 이민수 예약'],
    ['team','3번 김하늘 대신 이민수 교채해 줘','3번 김하늘 대신 이민수 교체']
  ]){
    const f=setup(code,mode);f.input.value=phrase;
    assert(f.desk.offerText(),phrase);f.input.handlers.input();
    assert(f.desk.preservesInput());
    assert.deepEqual(f.choices.children.map(x=>x.textContent),[target]);
    assert.equal(f.requests.length+f.drafts.length,0);
    f.input.value+=' 하지 마';f.input.handlers.input();
    assert(!f.desk.offerText());assert.equal(f.choices.children.length,0);
  }
  const f=setup();f.input.value=phrase;assert(!f.desk.offerText());
});
test('separated Korean syllables for games per player need a choice and an explicit count',()=>{
  function check(script){
    const f=setup(script,'team');f.say('전원 세계 음식 맞춰줘.');
    assert.equal(f.requests.length+f.drafts.length,0);
    assert.deepEqual(f.choices.children.map(x=>x.textContent),['전원 3게임 맞추기']);
    f.choices.children[0].onclick();assert.deepEqual(f.drafts,['전원 3게임 맞추기']);
  }
  check(code);
  const clause="if(count)option('전원 '+count[1]+'게임씩 맞춰 줘');";
  assert(code.includes(clause));assert.throws(()=>check(code.replace(clause,'')),assert.AssertionError);
  for(const s of ['저번 세계 음식 맞춰줘','전원 게임씩 맞춰줘','전원 세계 음식 맞춰줘?','전원 세계 음식 맞춰주지 마','전원 세계 음식 맞춰줘 2코트 고정']){
    const f=setup(code,'team');f.say(s);assert.equal(f.choices.children.length+f.drafts.length,0,s);
  }
});
test('follow-ups keep roles and require a separate proposal, only on this board',()=>{
  const {continuation}=require('../js/voice-desk');
  const swap={kind:'swap',names:['김하늘','이민수'],number:3};
  const pair={kind:'pair',names:['김하늘','이민수'],number:0};
  const another={...pair,names:['김하늘','박지영']};
  const next=(s,prev)=>continuation(s,prev,people);
  const prior=[{kind:'attendance',names:['김하늘'],number:0}];
  assert.equal(next('그 사람 대신 이민수 넣어줘?',prior),'김하늘 대신이민수넣어줘');
  assert.equal(next('삼 번 경기 그 사람 대신 이민수 넣어 줘',prior),'삼번경기 김하늘 대신이민수넣어줘');
  assert.equal(next('그 사람 대신 교체 가능해?',prior),'');
  assert.equal(next('이민수 말고 박지영으로 바꿔줘',[swap]),'3번 김하늘 대신 박지영 교체');
  assert.equal(next('김하늘 대신 박지영 넣어줘',[swap]),'');
  assert.equal(next('그럼 이민수 말고 박지영으로 바꿔 줘',[pair]),'김하늘 박지영 예약');
  assert.equal(next('상대는 박지영이랑 박지연으로 해줘',[pair]),'김하늘 이민수 대 박지영 박지연 예약');
  assert.equal(next('처음 제안으로 돌려줘',[pair,another]),'김하늘 이민수 예약');
  for(const s of ['박지영 말고 박지연으로','이민수 말고 김하늘로','이민수 말고 박지영으로 바꾸지 마',
    '그 사람 대신 박지영 넣어줘','이민수 말고 박지영으로 내일','이민수 말고 아무개로','상대는 박지영이랑 김하늘로'])
    assert.equal(next(s,[pair]),'',s);
  const run=script=>{
    const f=setup(script);f.desk.remember('pair',pair.names);
    f.say('그럼 이민수 말고 박지영으로 바꿔 줘');
    assert.equal(f.drafts.length+f.requests.length,0);
    assert.equal(f.choices.children[0]?.textContent,'김하늘 박지영 예약');
    const b=f.choices.children[0];f.stale();f.desk.check();b.onclick();
    assert.equal(f.requests.length+f.drafts.length,0);
  };
  run(code);
  assert.throws(()=>run(code.replace('const prior=recent(token);','const prior=[];')),assert.AssertionError);
  for(const hide of [f=>{f.doc.hidden=true;f.doc.handlers.visibilitychange();f.doc.hidden=false;},f=>f.desk.forget(),f=>f.stale()]){
    const f=setup();f.desk.remember('pair',pair.names);f.desk.remember('pair',another.names);hide(f);f.say('처음 제안으로 돌려줘');
    assert.equal(f.requests.length+f.drafts.length+f.choices.children.length,0);
  }
});

test('approved attendance is local, only a displayed game can be picked by speech or text',async()=>{
  for(const via of ['speech','text','stale','other','wrongName','edited']){
    const calls=[];
    const f=setup(code,'team',{
      cloud:async(text,valid,prior)=>{
        calls.push(text);assert.equal(prior.length,0);
        return {ok:true,selectSlot:{out:'김하늘',incoming:via==='wrongName'?'박지영':'이민수'},usage:{tier:'fast'}};
      },
      context:text=>text==='김하늘 대신 이민수 교체'?[3,7,11].map(i=>({
        line:i+'번 경기',sentence:i+'번 김하늘 대신 이민수 교체',target:true,question:'교체 경기'
      })):[]
    });
    f.desk.remember('attendance',['김하늘']);
    const ask='그 사람 자리에 이민수가 대신 출전할 수 있게 해 줘';
    if(via==='text'){f.input.value=ask;assert(f.desk.offerText());}else f.say(ask);
    await new Promise(r=>setImmediate(r));
    assert.equal(calls.length,1);assert.match(calls[0],/김하늘.*이민수/);assert.equal(f.drafts.length,0);
    if(via==='wrongName'){assert.equal(f.choices.children.length,0);continue;}
    assert.equal(f.choices.children.length,3);
    const old=f.choices.children[0];
    if(via==='stale'){f.stale();f.desk.check();old.onclick();assert.equal(f.drafts.length,0);continue;}
    if(via==='edited'){f.say('김하늘 도착');f.say('3번');assert(!f.drafts.some(s=>s.includes('대신')));continue;}
    if(via==='other'){f.say('2번');assert.equal(f.drafts.length,0);assert.equal(f.choices.children.length,3);}
    if(via==='text'){f.input.value='3번으로 해줘';f.input.handlers.input();assert(f.desk.offerText());}else f.say('삼 번 경기로 해줘.');
    old.onclick();assert.deepEqual(f.drafts,['3번 김하늘 대신 이민수 교체']);
    assert.equal(calls.length,1);
  }
});
test('given names, typo and ambiguity preserve confirmation for speech and typing',()=>{
  const run=script=>{
    for(const typed of [true,false]){
      const f=setup(script);
      const phrase='하늘이랑 민수 같은 편 좀 잡아줘';
      if(typed){f.input.value=phrase;f.input.handlers.input();assert(f.desk.offerText());}
      else f.say(phrase);
      assert.deepEqual(f.drafts,['김하늘 이민수 예약']);assert.equal(f.requests.length,0);
    }
    const h=setup(script,'daily',{names:()=>[...people,'최민수']});
    h.input.value='하늘 민수 예약';assert(h.desk.offerText());assert.equal(h.drafts.length,0);
    assert.deepEqual(h.choices.children.map(b=>b.textContent),['이민수','최민수']);
    h.choices.children[1].onclick();assert.deepEqual(h.drafts,['김하늘 최민수 예약']);
    const typo=setup(script);typo.input.value='하늘 민수 예악';assert(typo.desk.offerText());
    assert.equal(typo.drafts.length,0);assert.equal(typo.choices.children[0].textContent,'김하늘 이민수 예약');
    const stale=setup(script,'daily',{names:()=>[...people,'최민수']});stale.say('하늘 민수 예약');
    const old=stale.choices.children[0];stale.stale();old.onclick();assert.equal(stale.drafts.length,0);
    const bad=setup(script);bad.say('하늘 민수 예약하지 마');assert.equal(bad.drafts.length+bad.requests.length,0);
  };
  run(code);assert.throws(()=>run(code.replace('const expanded=!chosen&&informalNames(text,roster);','const expanded=null;')),assert.AssertionError);
});
