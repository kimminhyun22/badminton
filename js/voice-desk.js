// A recognition session can only propose text. Only the desk can approve a change.
(function(root){
'use strict';
const fallback='키보드 마이크로 말하거나 직접 입력하세요.';
const cleanSpeech=s=>s.normalize('NFC').replace(/[\u00a0\u2000-\u200a\u202f\u3000]/g,' ').replace(/…/g,'.').trim();
function failure(code){
  const cause={'not-allowed':'마이크 권한을 확인하세요.','service-not-allowed':'이 브라우저에서 음성 인식을 허용하지 않습니다.',
    'audio-capture':'마이크를 사용할 수 없습니다.',network:'음성 인식 연결이 끊겼습니다.',
    'no-speech':'말소리가 들리지 않았습니다.','language-not-supported':'한국어 음성 인식을 지원하지 않습니다.',
    aborted:'듣기를 멈췄습니다.'};
  return (cause[code]||'음성을 인식하지 못했습니다.')+' '+fallback;
}
function listen(env,{valid,heard,notice,finished,timing,recover,repeat=false}){
  const Engine=env.SpeechRecognition||env.webkitSpeechRecognition;
  let rec,ended=false,timer,grace,silence,retryTimer,words='',latest='',alts=[];
  let spoken=false,retried=false;
  function waitForSpeech(){
    clearTimeout(silence);
    if(!spoken&&!latest)silence=setTimeout(()=>finish(failure('no-speech'),false,true),7000);
  }
  // A missing end event never grants permission to send an unfinished sentence.
  function awaitEnd(){
    clearTimeout(grace);
    grace=setTimeout(()=>finish('인식 종료가 늦어지고 있어요.',false,true),3000);
  }
  const finish=(message='',deliver=false,interrupted=false)=>{
    if(ended)return;
    ended=true;
    clearTimeout(timer);clearTimeout(grace);clearTimeout(silence);
    clearTimeout(retryTimer);
    if(rec)try{rec.abort();}catch(_){}
    finished();
    if(!valid())return;
    if(latest&&recover&&(interrupted||deliver&&!words)){
      recover(latest,message||'인식이 중간에 멈췄어요.',words?alts:[]);
    }else if(message)notice(message);
    else if(deliver){
      if(words.trim())heard(words.trim(),alts);
      else notice(failure('no-speech'));
    }
  };
  const cancel=()=>finish();
  if(!valid()){cancel();return cancel;}
  if(!Engine){finish(fallback);return cancel;}
  // Only recover a failed startup on a fresh tap. Never reopen after speech,
  // an explicit stop, permission denial or a change of operator.
  function retry(){
    if(!repeat||retried||ended||spoken||latest||!valid())return false;
    retried=true;
    rec=null;
    clearTimeout(silence);clearTimeout(grace);grace=null;
    notice('마이크를 다시 연결하고 있어요.');
    retryTimer=setTimeout(()=>{if(!ended){if(valid())begin();else cancel();}},350);
    return true;
  }
  function begin(){
   const started=Date.now();
   try{
    const current=new Engine();
    rec=current;
    const active=()=>!ended&&rec===current;
    rec.lang='ko-KR';
    rec.continuous=false;
    rec.interimResults=true;
    try{rec.maxAlternatives=3;}catch{}
    rec.onstart=()=>{if(active()&&valid()){
      waitForSpeech();notice('듣고 있어요. 한 가지씩 말씀하세요.');
    }};
    rec.onspeechstart=()=>{if(active()&&valid()){
      spoken=true;clearTimeout(silence);
      clearTimeout(grace);grace=null;
      timing?.('speechStart');
    }};
    rec.onspeechend=()=>{if(active()&&valid()){
      if(timing)timing('speechEnd');
      awaitEnd();
    }};
    rec.onaudioend=()=>{if(active()&&!grace&&valid())awaitEnd();};
    rec.onresult=e=>{
      if(!active())return;
      if(!valid())return cancel();
      const finals=[],partial=[],variants=[];
      for(let i=0;i<e.results.length;i++){
        const r=e.results[i],s=cleanSpeech(r[0]?.transcript||'');
        if(s&&r.isFinal){
          for(let k=1;k<Math.min(3,r.length||1);k++){
            const v=cleanSpeech(r[k]?.transcript||'');
            if(v&&v!==s&&variants.length<6)variants.push([finals.length,v]);
          }
        }
        if(s)(r.isFinal?finals:partial).push(s);
      }
      words=finals.join(' ');
      if(partial.length)words='';
      alts=variants.map(([pos,v])=>finals.map((x,j)=>j===pos?v:x).join(' '));
      const next=[...finals,...partial].join(' ');
      if(next){
        clearTimeout(silence);
        // Some engines stop at an interim result without speechend or end.
        if(next!==latest||!grace)awaitEnd();
        latest=next;
      }
      notice(latest||'듣고 있어요…',latest,words?alts:[]);
    };
    rec.onerror=e=>{
      if(!active())return;
      rec=null;
      if(['aborted','audio-capture','no-speech'].includes(e.error)&&Date.now()-started<1000&&retry())return;
      finish(failure(e.error),false,['network','no-speech','aborted','audio-capture'].includes(e.error));
    };
    rec.onnomatch=()=>{if(active())finish(failure('no-speech'),false,true);};
    rec.onend=()=>{
      if(!active())return;
      rec=null;
      if(Date.now()-started<1000&&retry())return;
      if(valid())timing?.('recognitionEnd');
      finish('',true);
    };
    waitForSpeech();
    rec.start();
   }catch(e){
     rec=null;
     if(e.name==='InvalidStateError'&&retry())return;
     finish(failure(e.name==='NotAllowedError'?'not-allowed':'audio-capture'));
   }
  }
  timer=setTimeout(()=>finish('듣는 시간이 끝났습니다. 다시 눌러 말씀하세요.',false,true),20000);
  begin();
  return cancel;
}
function decode(text,mode,names){
  try{return {line:root.VoiceIntents.interpret(text,mode,names),suggested:false};}
  catch(err){
    if(err.code==='unsupported'){
      const line=root.VoiceModel?.suggest(text,mode,names);
      if(line)return {line,suggested:true};
    }
    throw err;
  }
}
// Only an officer's fresh plain-language request may leave the desk.
// Do not forward another app's URL, pass, pasted JSON or a sensitive identifier.
const compact=s=>s.normalize('NFC').replace(/\s+/g,'').toLowerCase();
function canAsk(text,mode,names){
  if(typeof text!=='string'||text.length>180||!/^[가-힣a-zA-Z0-9 .,!，。·?？~]+$/.test(text))return false;
  const s=compact(text);
  if(!s||/(?:https?|www\.|\.[a-z]{2,}|[0-9]{6}|[a-z0-9]{14,}|전화번호|비밀번호|주민번호|계좌|인증번호|토큰|병원|수술|부상|진단|질환|하지마|하지말|안왔|금지|취소하지|도착하면|오거든|오면|내일|모레)/.test(s))return false;
  if(mode==='team'&&/코트/.test(s)&&!/(?:대진|경기수|게임수|게임씩|고정|유지|이벤트)/.test(s))return false;
  if(mode==='daily'&&/늦|지각/.test(s)&&!/등록|도착했|왔어/.test(s))return false;
  const mentioned=new Set();
  for(const name of names){
    if(!name)continue;
    const k=compact(name);
    if(!k||!s.includes(k))continue;
    if(mentioned.has(k))return false;
    for(const other of mentioned){
      const [short,long]=k.length<other.length?[k,other]:[other,k];
      if(long.startsWith(short)&&/^(이|가|은|는|을|를|님|선수)$/.test(long.slice(short.length)))return false;
    }
    mentioned.add(k);
  }
  if(!mentioned.size&&!(mode==='team'&&/추가|등록|신규|게임|경기|대진|출전|승|이겼/.test(s)))return false;
  if(/(?:그리고|한뒤|한후|해주고)/.test(s)){
    const replan=mode==='team'&&/추가|등록|고정|유지|이벤트/.test(s)&&/맞춰|재편성|재조정|다시짜/.test(s);
    const pair=mode==='daily'&&mentioned.size===4&&!/교체|도착|등록|휴식|지각|복귀|취소/.test(s);
    if(!replan&&!pair)return false;
  }
  return true;
}
function unavailable(error){
  switch((error?.code||'').split('/').pop()){
    case 'resource-exhausted':return 'GPT 사용 한도에 도달했습니다. 글로 짧게 입력해 주세요.';
    case 'permission-denied':case 'unauthenticated':return '임원 권한을 다시 확인하세요.';
    case 'aborted':return '경기 상태가 바뀌었습니다. 다시 말씀하세요.';
    case 'deadline-exceeded':return 'GPT 응답 시간이 지났습니다. 변경한 내용은 없습니다.';
    default:return 'GPT에 연결할 수 없습니다. 글로 짧게 입력해 주세요.';
  }
}
// A single Korean sound can turn one participant into another. Only offer
// explicit choices. Never substitute a similar name or approve a command here.
function nearName(a,b){
  return /^[가-힣]{3,4}$/.test(a)&&oneSound(a,b);
}
function oneSound(a,b){
  if(a===b||a.length!==b.length||!/^[가-힣]+$/.test(a)||!/^[가-힣]+$/.test(b))return false;
  let distance=0;
  for(let i=0;i<a.length;i++){
    const x=a.charCodeAt(i)-44032,y=b.charCodeAt(i)-44032;
    distance+=(Math.floor(x/588)!==Math.floor(y/588))+(Math.floor(x/28)%21!==Math.floor(y/28)%21)+(x%28!==y%28);
  }
  return distance===1;
}
function voiceOptions(text,alternatives,mode,roster){
  const choices=new Map(),names=[...new Set(roster.filter(n=>typeof n==='string'&&n))];
  const raw=compact(text);
  if(/하지|말고|아니|금지|못|않|취소하지|오면|나중|거든|아직|안왔|내일|빼지|말아|말자|취소해|제외하지|[?？]/.test(raw))return [];
  function option(t){
    try{
      const line=decode(t,mode,roster).line;
      if(line&&!choices.has(line))choices.set(line,t);
    }catch{}
  }
  option(text);
  const primary=choices.size>0;
  // Offer only a roster-backed spelling correction for unknown names.
  // Never infer an action from unrelated background conversation.
  const hasName=names.some(n=>raw.includes(compact(n)));
  for(const v of alternatives){
    if(v.length>180||!canAsk(v,mode,roster))continue;
    if(primary||hasName&&names.some(n=>raw.includes(compact(n))&&compact(v).includes(compact(n))))option(v);
  }
  // Check every name position, including the second player in a swap.
  // A correction is usable only if the whole sentence can be parsed again.
  const original=text.normalize('NFC');
  const tokens=original.matchAll(/(?=([가-힣](?:\s*[가-힣]){2,3}))/g);
  const byName=new Set(names);
  for(const token of tokens){
    const spelling=compact(token[1]);
    for(const n of names){
      if(!/^[가-힣]{3,4}$/.test(n)||raw.includes(n))continue;
      const heard=spelling.slice(0,n.length);
      if(!nearName(heard,n)||primary&&!byName.has(heard))continue;
      const part=token[1].match(new RegExp('^'+heard.split('').join('\\s*')))[0];
      const changed=original.slice(0,token.index)+n+original.slice(token.index+part.length);
      option(changed);
    }
  }
  // Similar syllables for "게임씩" can split across word boundaries. Keep
  // both the explicit count and the request to balance everyone's games.
  if(mode==='team'&&!primary&&!choices.size&&!hasName){
    const count=raw.match(/^전원([1-9]|한|두|세|네|다섯|여섯|일곱|여덟|아홉)[게계개][임음][씩식]맞춰(?:줘|주세요)?[.!。]?$/);
    if(count)option('전원 '+count[1]+'게임씩 맞춰 줘');
  }
  // A single mistyped sound in the action can also block a correct pair.
  // Offer the complete parsed command, preserving all names and parameters.
  if(!primary&&!choices.size&&hasName&&raw.length<=180){
    const tail=raw.match(/([가-힣]{2})(?=(?:해|해줘|해주라|해주세요|줘|주세요)?[.!。]*$)/);
    if(tail)for(const verb of ['예약','교체','바꿔','넣어','지각','휴식','도착','복귀']){
      if(!oneSound(tail[1],verb))continue;
      const changed=raw.slice(0,tail.index)+verb+raw.slice(tail.index+2);
      if(names.every(n=>raw.includes(compact(n))===changed.includes(compact(n))))option(changed);
    }
  }
  return choices.size>(primary?1:0)?Array.from(choices,([line,sentence])=>({line,sentence})):[];
}
// Colloquial swaps and pair requests often need GPT for the action. Resolve
// one misheard name first, without replacing a valid player or changing intent.
function missingName(text,alts,mode,roster){
  const raw=compact(text);
  if(/신규|게스트|추가|등록|하지|아니|말고|취소|빼지|말아|금지|오면|나중|아직|내일|않/.test(raw))return [];
  if(/[?？]/.test(raw)&&!/(?:줄래|줄래요|줄수있어|줄수있어요)[?？]$/.test(raw))return [];
  if(!/대신|교체|바꿔|같은편|같은팀|파트너|같이뛸|같이치|예약/.test(raw))return [];
  const known=[...new Set(roster.filter(n=>typeof n==='string'&&n).map(compact))];
  const present=known.filter(n=>raw.includes(n));
  if(present.length!==1)return [];
  const candidates=new Map();
  const names=known.filter(n=>/^[가-힣]{3,4}$/.test(n)&&n!==present[0]);
  const heardAlts=new Set(alts.map(compact));
  let position;
  for(const m of text.matchAll(/(?=([가-힣](?:\s*[가-힣]){2,3}))/g)){
    const spelling=compact(m[1]);
    for(const n of names){
      const heard=spelling.slice(0,n.length);
      if(!nearName(heard,n))continue;
      const part=m[1].match(new RegExp('^'+heard.split('').join('\\s*')))[0];
      const left=text.slice(0,m.index),right=text.slice(m.index+part.length);
      const sentence=left+n+right;
      if(!(compact(left).includes(present[0])||compact(right).includes(present[0])))continue;
      if(!canAsk(sentence,mode,roster))continue;
      // With only one transcript, require boundaries of a spoken player slot.
      const slot=(!left||/[\s.,，。]$|대신$|하고$|이랑$|번경기$/.test(left))&&
        /^(?:님|선수|이|가|은|는|을|를|랑|하고|와|과|대신|으로|로|[\s,.]|$)/.test(right);
      if(!slot&&!heardAlts.has(compact(sentence)))continue;
      if(position!==undefined&&position!==m.index)return null;
      position=m.index;
      candidates.set(n,{line:n,sentence,target:heard});
    }
  }
  return [...candidates.values()];
}
// Expand Korean given names only in player positions. A full roster name
// takes priority. Every expansion stays in the ordinary approval flow.
function informalNames(text,roster){
  const src=text.normalize('NFC');
  if(src.length>180||!(/^[가-힣a-zA-Z0-9 .,!，。·?？~]+$/.test(src))||
      /신규|추가|게스트|아무개|누군가|하지|않|금지|취소하지|안왔|안돼|내일|모레|나중|오면|빼지|말아/.test(compact(src)))return;
  const mapping=new Map();
  for(const name of roster){
    if(!/^[가-힣]{2,4}$/.test(name))continue;
    for(const key of [name,...(name.length===3?[name.slice(1)]:[])]){
      if(!mapping.has(key))mapping.set(key,[]);
      mapping.get(key).push(name);
    }
  }
  const names=[...mapping.keys()].sort((a,b)=>b.length-a.length);
  if(!names.length)return;
  const re=new RegExp('('+names.join('|')+')(?=$|[ ,，.。!·?？~]|님|선수|이랑|랑|하고|을|를|은|는|이|가|와|과|대신|자리에|대타|같은|한팀|한조|페어|한편|파트너|예약|예악|휴식|도착|교체|지각|으로|로)','g');
  const edits=[];
  for(const m of src.matchAll(re)){
    const left=src.slice(0,m.index);
    if(left&&!/(?:[ ,，·]|이랑|랑|하고|와|과|대신|자리에|말고|코트|순위|번|번경기|대|vs)$/.test(left))continue;
    if(roster.includes(m[0])||/^(?:같은|대신|지각|휴식|교체|도착|선수|경기|예약|대기|이제|오늘|지금|방금|그분|추가|복귀|잠시|청팀|홍팀|다음|일단|먼저|상대|그냥|우리|한팀|대진|같이)$/.test(m[0]))continue;
    const options=mapping.get(m[0]);
    if(new Set(options).size!==options.length)return {error:'동명이인이 있어요. 명단에서 선수를 확인해 주세요.'};
    edits.push({at:m.index,short:m[0],options});
  }
  if(!edits.length||edits.length>4)return;
  const multiple=edits.find(e=>e.options.length>1);
  if(multiple)return {choices:multiple.options.map(n=>({line:n,target:n,question:multiple.short+' 님은 어느 선수인가요?',
    expandName:true,sentence:src.slice(0,multiple.at)+n+src.slice(multiple.at+multiple.short.length)}))};
  let sentence=src;
  for(const e of edits.reverse())sentence=sentence.slice(0,e.at)+e.options[0]+sentence.slice(e.at+e.short.length);
  return {sentence};
}
// Resolve a short reference locally. Only an explicitly selected, complete
// sentence goes back through the normal interpreter and approval checks.
function continuation(text,prior,roster){
  const prev=prior.at(-1);
  const raw=compact(text).replace(/[.!。]$/,'').replace(/(줄래|줄래요|줄수있어|줄수있어요|해줘|넣어줘|바꿔줘|주세요)[?？]$/,'$1');
  if(!prev||!raw||raw.length>180||!/^[가-힣0-9a-z,.]+$/.test(raw)||
     /내일|모레|아직|나중|아닌|하지|말아|취소|금지|빼지|오면|안왔|거든|않|말자|안돼|그리고/.test(raw))return '';
  const s=raw.replace(/^(?:아니야|아니|그럼|그러면|아까|방금)[,.]?/,'');
  const {kind,names,number}=prev;
  const swap=['swap','court','queue'].includes(kind);
  const rebuild=list=>{
    if(new Set(list).size!==list.length)return '';
    if(kind==='pair')return list.join(' ')+' 예약';
    if(kind==='doubles')return list.slice(0,2).join(' ')+' 대 '+list.slice(2).join(' ')+' 예약';
    if(swap)return number+({swap:'번',court:'코트',queue:'순위'})[kind]+' '+list[0]+' 대신 '+list[1]+' 교체';
    return '';
  };
  const resolve=name=>{
    const hits=roster.filter(n=>compact(n)===name);
    return hits.length===1?hits[0]:'';
  };
  if(/^(?:처음|첫번째|맨처음|그전|이전)(?:제안|안|조합|대로|걸로)(?:으로|로)?(?:돌려|해|바꿔)?(?:줘|주세요)?$/.test(s)){
    const other=/^(처음|첫번째|맨처음)/.test(s)?prior[0]:prior.at(-2);
    if(!other||other.kind!==kind||other.number!==number)return '';
    return rebuild(other.names);
  }
  // A specific name overrides exactly one member of the last lineup.
  const replace=s.match(/^(?:그중에?|거기서)?([가-힣a-z0-9]{2,20}?)(?:님)?(?:말고|빼고|대신)([가-힣a-z0-9]{2,20}?)(?:님)?(?:으로|로)?(?:바꿔|변경|교체|넣어|예약|해)?(?:해)?(?:줘|주세요)?$/);
  if(replace&&names.length>=2&&(!swap||s.includes('말고'))){
    const old=resolve(replace[1]),next=resolve(replace[2]);
    if(old&&next&&old!==next&&names.includes(old))return rebuild(names.map(n=>n===old?next:n));
  }
  if(swap&&kind!=='swap'){
    const next=s.match(/^([가-힣a-z0-9]{2,20}?)(?:님)?(?:으로|로)(?:바꿔|변경|교체|넣어)?(?:해)?(?:줘|주세요)?$/);
    if(next&&resolve(next[1]))return rebuild([names[0],resolve(next[1])]);
  }
  if(names.length===1){
    const pronoun=s.match(/^(?:((?:[1-9][0-9]{0,2}|[일이삼사오육칠팔구십백한두세네다섯여일곱덟아홉열스물서른마흔쉰예순일흔든아흔]{1,6})번(?:경기|게임)?(?:에서|에|는)?))?(?:그사람|그분|그선수|그친구|같은사람|같은선수|방금지각한(?:사람|선수))(.+)$/);
    if(pronoun&&/지각|휴식|도착|복귀|대신|교체|바꿔|예약|같은편|같은팀|출전|쉬게|늦|파트너|대타|대체|자리|왔어|왔어요|뛰게|넣어/.test(pronoun[2])){
      return (pronoun[1]?pronoun[1]+' ':'')+names[0]+' '+pronoun[2];
    }
    if(/^대신[가-힣a-z0-9]+(?:넣어|교체|투입|바꿔)(?:해)?(?:줘|주세요)?$/.test(s))return names[0]+' '+s;
  }
  if(kind==='pair'){
    const opponents=s.match(/^(?:상대(?:편|팀)?(?:은|는|으로)?|그둘상대로|그두사람상대로)([가-힣a-z0-9]{2,20}?)(?:와|과|이랑|랑|하고)([가-힣a-z0-9]{2,20}?)(?:으로|로)?(?:예약|잡아|넣어|해)?(?:해)?(?:줘|주세요)?$/);
    if(opponents){
      const pair=opponents.slice(1).map(resolve);
      if(pair.every(Boolean)&&new Set([...names,...pair]).size===4)return names.join(' ')+' 대 '+pair.join(' ')+' 예약';
    }
  }
  if(kind==='swap'&&/^(?:그경기|그게임|같은경기|같은게임)(?:에|에서|는)?/.test(s)&&/대신|교체|바꿔|넣어/.test(s)){
    const rest=s.replace(/^(?:그경기|그게임|같은경기|같은게임)(?:에서|에|는)?/,'');
    if(!/[0-9]|번|코트|라운드/.test(rest))return number+'번 경기 '+rest;
  }
  return '';
}
function mount({dialog,input,mode,scope,names,reset,review,cloud,validate,onWriting,timing,context}){
  const btn=dialog.querySelector('[data-voice-mic]'),info=dialog.querySelector('[data-voice-status]');
  const label=btn.querySelector('span');
  const idle=label.textContent;
  const picker=dialog.querySelector('[data-voice-choices]');
  const editor=input.closest?.('[data-voice-editor]');
  const write=editor&&dialog.querySelector('[data-voice-write]');
  function setWriting(open,focus=false){
    if(editor&&write){
      editor.hidden=!open;
      write.setAttribute('aria-expanded',String(open));
      write.textContent=open?'입력창 접기':'글로 입력';
    }
    if(open&&focus)input.focus();
    onWriting?.(open);
  }
  const confirmText=mode==='team'?'내용 확인':'대상 확인';
  const nextStep=' 입력 후 ‘'+confirmText+'’을 누르세요.';
  const stage=msg=>timing?.('stage',msg);
  let active=null,pending=null,picking=null,unfinished=null,lastMicEnd=null;
  function dismissChoices(){
    picking=null;
    if(picker?.replaceChildren){picker.replaceChildren();picker.hidden=true;}
  }
  let refused='',spoken=null;
  const tell=msg=>{info.textContent=msg;};
  const reveal=()=>info.scrollIntoView?.({block:'nearest'});
  const preservesInput=()=>!!(active&&input.value===''&&(!editor||editor.hidden))||input.value===(pending?.value??spoken?.line??unfinished?.text??picking?.text??(refused||undefined));
  const paint=on=>{
    if(write&&editor.hidden)write.textContent='글로 입력';
    btn.setAttribute('aria-pressed',String(on));
    label.textContent=on?'듣기 취소':idle;
  };
  const cancel=()=>{
    if(active||unfinished||picking)stage('듣기 취소 · GPT 미전송');
    else if(pending)stage('요청 중단 · 응답 무시');
    clearTimeout(pending?.timer);
    dismissChoices();refused='';spoken=null;pending=null;unfinished=null;
    const old=active;
    active=null;
    old?.stop?.();
    paint(false);
    tell('');
  };
  const available=()=>dialog.open&&!document.hidden&&scope();
  let history=[],slots=null;
  function forget(){history=[];slots=null;}
  function recent(token){
    const now=Date.now();
    if(slots&&(slots.token!==token||now<slots.time||now-slots.time>=60000))slots=null;
    history=history.filter(h=>token&&h.token===token&&now>=h.time&&now-h.time<60000);
    return history.map(h=>h.item);
  }
  function remember(kind,list=[],number=0){
    slots=null;
    const token=available();
    const roster=names();
    if(!token||!kind||list.length>4||list.some(n=>!n||roster.filter(r=>r===n).length!==1))return forget();
    const item={kind,names:[...list],number};
    const prev=recent(token).at(-1);
    if(JSON.stringify(prev)===JSON.stringify(item))return;
    history=[...history.slice(-2),{item,token,time:Date.now()}];
  }
  function translate(text){
    const res=decode(text,mode,names());
    stage('기기 해석 · GPT 미사용');
    tell((res.suggested?'기기 AI 제안':'기기 해석')+' · “'+text+'”');
    return res.line;
  }
  function decline(message,retry=false){
    clearTimeout(pending?.timer);
    dismissChoices();pending=null;spoken=null;unfinished=null;refused=retry?'':input.value;
    tell(message);
    if(available()){setWriting(true);reveal();}
  }
  function tooLong(text){
    if(text.length<=Math.min(input.maxLength>0?input.maxLength:180,180))return false;
    decline('지시가 너무 깁니다. 한 가지씩 말씀하세요.');
    stage('길이 초과 · GPT 미전송');
    return true;
  }
  // Keep an interrupted transcript strictly inside the original open desk.
  // On confirmation run the same name checks and preview as a fresh utterance.
  function recover(text,token,reason,alts){
    if(!text||available()!==token||tooLong(text))return;
    if(/하지마|하지말|말아|말고|취소하지|빼지/.test(compact(text))){
      tell('부정 표현이 들려 중단했어요. 원하는 지시만 다시 말해 주세요.');
      stage('부정 표현 · GPT 미전송');
      setWriting(true);return;
    }
    unfinished={text,token,alts};
    input.value=text;
    setWriting(true);
    stage('인식 문장 확인 대기 · GPT 미전송');
    tell(reason.split(fallback)[0].trim()+' 문장을 확인하고 ‘'+confirmText+'’을 누르세요.');
  }
  function reviewRecovered(){
    if(!unfinished)return false;
    const {text,token,alts}=unfinished;
    if(input.value!==text||available()!==token){
      input.value='';
      stage('경기 또는 권한 변경 · GPT 미전송');
      decline('경기 상태가 바뀌었습니다. 다시 말씀하세요.');return true;
    }
    unfinished=null;
    hear(text,alts,token);
    return true;
  }
  function ask(text){
    if(!cloud||!validate||active||pending||picking||refused||spoken||unfinished)return false;
    if(typeof text!=='string'||/[\r\n]/.test(text))return false;
    text=cleanSpeech(text);
    if(!canAsk(text,mode,names())){stage('지시 확인 필요 · GPT 미전송');return false;}
    const token=available();
    if(!token)return false;
    const ticket={token,value:input.value,previous:text!==input.value?recent(token).at(-1):null};
    pending=ticket;
    input.blur();
    // Include grant lookup in the deadline. Ignore any subsequent reply.
    ticket.timer=setTimeout(()=>{
      if(pending===ticket){
        stage('GPT 응답 시간 초과');
        decline(unavailable({code:'deadline-exceeded'}),true);
      }
    },20000);
    ticket.timer?.unref?.();
    const valid=()=>pending===ticket&&available()===token&&input.value===ticket.value;
    stage('GPT 요청 준비');
    tell('GPT 확인 중 · “'+text+'”');reveal();
    const stale='경기 상태가 바뀌었습니다. 다시 말씀하세요.';
    (async()=>{
      let reply;
      try{reply=await cloud(text,valid,recent(token).filter(p=>p.kind!=='attendance'));}
      catch(e){
        if(pending===ticket){stage('GPT 응답 실패');decline(valid()?unavailable(e):stale,valid()&&/deadline-exceeded|unavailable/.test(e?.code||''));}
        return;
      }
      if(pending!==ticket)return;
      clearTimeout(ticket.timer);
      if(!valid()||ticket.previous&&ticket.previous!==recent(token).at(-1))return decline(stale);
      pending=null;
      const tier=reply?.usage?.tier;
      const route=tier==='fast'?'GPT Fast':tier==='default'?'GPT 표준':'GPT';
      if(reply?.ok===true&&reply.selectSlot&&!reply.line&&context){
        try{
          const {out,incoming}=reply.selectSlot;
          const known=names();
          if(out===incoming||[out,incoming].some(n=>typeof n!=='string'||!n||known.filter(p=>p===n).length!==1||!compact(text).includes(compact(n))))
            throw Error('교체할 두 선수의 이름을 다시 확인하세요.');
          const recentDrafts=recent(token);
          const options=context(out+' 대신 '+incoming+' 교체',token,recentDrafts);
          if(!options?.length)throw Error('지금 교체 가능한 경기를 찾지 못했습니다.');
          timing?.('response',tier);
          offerChoices(options,ticket.value,token,recentDrafts,true,route);
        }catch(e){decline(e.message);}
        return;
      }
      if(reply?.ok!==true||!reply.line){
        stage(reply?.usage?route+' · 지시 재확인':reply?.blocked?'GPT 미전송':'지시 확인 필요');
        return decline(reply?.message||'경기 연결과 임원 권한을 확인하세요.');
      }
      const {line,locks=[]}=reply,followGoal=reply.followGoal??0;
      try{
        if(typeof line!=='string'||line.length>120||!/^[가-힣a-zA-Z0-9 +]+$/.test(line)||
          !Array.isArray(locks)||locks.some(n=>!Number.isSafeInteger(n)||n<1||n>512)||
          !Number.isInteger(followGoal)||followGoal<0||followGoal>12)throw Error('제안 내용을 확인할 수 없습니다.');
        const affected=validate({line,locks,followGoal});
        if(affected.some(n=>!compact(text).includes(compact(n))))throw Error('말씀하신 선수와 이름이 다릅니다. 이름을 확인하세요.');
        input.value=line;
        spoken={token,line,draft:{locks,followGoal}};
        timing?.('response',reply.usage?.tier);
        stage(route+' · 제안 수신');
        tell('GPT 제안'+(tier==='fast'?' · Fast':tier==='default'?' · 표준':'')+' · “'+text+'”'+(reply.message?' · '+reply.message:''));
        review();
      }catch(e){input.value=ticket.value;decline(e.message);}
    })();
    return true;
  }
  // For a cloud interpretation, ask about confusable roster names before
  // sending the sentence. Keep the complete instruction, including any locks.
  function uncertain(text,roster){
    const found=[];
    const unique=[...new Set(roster.filter(n=>typeof n==='string'&&/^[가-힣]{3,4}$/.test(n)))];
    for(const name of unique){
      const rx=new RegExp(name.split('').join('\\s*'));
      if(!rx.test(text))continue;
      const peers=unique.filter(n=>nearName(n,name)&&!compact(text).includes(n));
      if(!peers.length)continue;
      if(found.length)return null;
      for(const n of [name,...peers])found.push({line:n,sentence:text.replace(rx,n),target:name});
    }
    return found;
  }
  function offerText(){
    const token=available(),text=input.value;
    if(!token||!text||active||pending||picking||spoken||refused||unfinished||
       text.length>180||/[\r\n#@/:]/.test(text))return false;
    return offer(text,[],token,false,true);
  }
  // The number refers to a displayed match or court, never the button index.
  function selectSpokenSlot(text,token,prior,typed){
    const short=compact(text).match(/^(?:그럼|그러면|응)?([1-9][0-9]{0,2}|[일이삼사오육칠팔구십백한두세네다섯여일곱덟아홉열스물서른마흔쉰예순일흔든아흔]{1,6})(번경기|번게임|번|코트|순위)?(?:으로|로|이야|이요|요)?(?:해줘|해주세요|부탁해)?[.!。]?$/);
    if(!short){slots=null;return false;}
    let num;
    try{num=root.VoiceIntents.number(short[1],999);}catch{}
    const suffix=short[2]?.replace(/번경기|번게임/,'번')||(mode==='team'?'번':'');
    const hit=slots.options.filter(o=>o.sentence.startsWith(num+suffix+' '));
    if(!num||hit.length!==1){
      const list=slots;
      offerChoices(list.options,text,token,prior,typed,list.route);
      tell('표시된 경기 번호나 코트·순위를 확인해 주세요.');return true;
    }
    const choice=hit[0],route=slots.route;
    slots=null;
    hear(choice.sentence,[],token,true,typed);
    if(route&&spoken){stage(route+' · 경기 선택 완료');tell(route+' · '+choice.line);}
    return true;
  }
  function offer(text,alts,token,chosen,typed){
    const roster=names();
    const prior=recent(token);
    if(!chosen&&slots){
      if(slots.previous!==prior.at(-1)){slots=null;decline('이전 지시가 만료됐어요. 선수 이름을 다시 말씀하세요.');return true;}
      if(selectSpokenSlot(text,token,prior,typed))return true;
    }
    const expanded=!chosen&&informalNames(text,roster);
    if(expanded){
      if(expanded.error){decline(expanded.error);return true;}
      if(expanded.choices)return offerChoices(expanded.choices,text,token,prior,typed);
      if(expanded.sentence!==text){
        hear(expanded.sentence,[],token,false,typed);
        return true;
      }
    }
    if(!chosen&&mode==='team'&&context){
      const both=root.VoiceIntents?.lateCover?.(text,roster);
      if(both){
        const {out,incoming}=both;
        const line=out+' 지각';
        input.value=line;spoken={token,line,draft:{locks:[],cover:incoming}};
        stage('지각과 교체 · 기기 해석');
        tell('들은 요청 · '+out+' 지각 후 '+incoming+' 대체 출전');
        try{review();}catch(e){decline(e.message);}
        return true;
      }
    }
    const follow=!chosen&&continuation(text,prior,roster);
    if(!chosen&&!follow&&/^(?:아니야|아니|그럼|그러면|아까|방금)?[,.]?(?:(?:[1-9][0-9]{0,2}|[일이삼사오육칠팔구십백한두세네다섯여일곱덟아홉열스물서른마흔쉰예순일흔든아흔]{1,6})번(?:경기|게임)?(?:에서|에|는)?)?(?:그사람|그분|그선수|그친구|같은사람|같은선수|그경기|그게임|같은경기|같은게임)/.test(compact(text))){
      decline('어느 선수나 경기인지 이름이나 번호를 넣어 다시 알려주세요.');return true;
    }
    let options=[];
    if(follow&&follow.length<=180&&canAsk(follow,mode,roster)){
      try{
        options=context?.(follow,token,prior)||[];
        if(!options.length){
          let line;
          try{line=decode(follow,mode,roster).line;}catch{}
          if(!line){
            const similar=typed?[]:uncertain(follow,roster);
            const missing=missingName(follow,[],mode,roster);
            if(!similar||!missing||(similar.length&&missing.length)){decline('선수 이름을 확인해 주세요.');return true;}
            if(similar.length||missing.length)return offerChoices(similar.length?similar:missing,text,token,prior,typed);
            if(ask(follow))return true;
          }
          options=[{line:line||follow,sentence:follow,target:true,question:'앞서 확인한 내용과 이어서 볼까요?'}];
        }
      }catch(e){decline(e.message);return true;}
    }else if(!chosen)options=voiceOptions(text,alts,mode,roster);
    // Typed names with an exact command are intentional. Do not introduce
    // alternatives merely because two correctly spelled players sound alike.
    if(typed&&!follow&&options.length){
      try{decode(text,mode,roster);return false;}catch{}
    }
    if(!chosen&&!options.length&&canAsk(text,mode,roster)){
      let local;
      try{local=decode(text,mode,roster);}catch{}
      if(!local){
        const peers=typed?[]:uncertain(text,roster);
        const missing=missingName(text,alts,mode,roster);
        if(!peers||!missing||(peers.length&&missing.length))options=null;
        else options=peers.length?peers:missing;
      }
      if(!options){decline('비슷한 이름이 여러 명입니다. 입력칸에서 이름을 확인해 주세요.');return true;}
    }
    if(!options.length&&context&&(canAsk(text,mode,roster)||/^(?:아니|그럼|그러면)?[1-9][0-9]{0,2}번(?:경기)?(?:으로|로)/.test(compact(text)))){
      try{options=context(text,token,prior)||[];}catch(e){decline(e.message);return true;}
    }
    if(!options.length)return false;
    return offerChoices(options,text,token,prior,typed);
  }
  function offerChoices(options,text,token,prior,typed,route=''){
      input.blur();
      const numbered=options.every(o=>o.target===true&&/^[1-9][0-9]{0,2}(?:번|코트|순위) [^ ]+ 대신 [^ ]+ 교체$/.test(o.sentence));
      if(!picker?.replaceChildren||options.length>5&&!numbered){decline('이름과 경기 번호를 넣어 다시 말씀하거나 직접 입력하세요.');return true;}
      const task={token,text,previous:prior.at(-1)};
      picking=task;
      if(numbered){
        slots={...task,options,route,time:slots?.options===options?slots.time:Date.now()};
        label.textContent=mode==='team'?'경기 번호 말하기':'코트·순위 말하기';
      }else slots=null;
      const {target,question}=options[0];
      stage((question?'제안':target?'선수':'지시')+' 선택 대기 · '+(route||'GPT 미전송'));
      tell((route||(typed?'입력':'들은 말'))+' · “'+text+'”\n'+(question||(target?'‘'+target+'’에 해당하는 선수를 선택하세요.':'맞는 내용을 선택하세요.')));
      picker.hidden=false;
      for(const {line,sentence,target,expandName} of options){
        const choice=document.createElement('button');
        choice.type='button';choice.textContent=line;
        choice.onclick=()=>{
          if(picking!==task)return;
          if(available()!==token||input.value!==text||task.previous!==recent(token).at(-1)){decline('경기 상태가 바뀌었습니다. 다시 말씀하세요.');return;}
          if(numbered&&slots?.options!==options){decline('이전 선택이 만료됐어요. 다시 말씀하세요.');return;}
          slots=null;paint(false);dismissChoices();
          if(expandName){hear(sentence,[],token,false,true);return;}
          if(target){
            hear(sentence,[],token,true,typed);
            if(route&&spoken){
              stage(route+' · 경기 선택 완료');
              tell(route+' · '+line);
            }
            return;
          }
          try{
            if(decode(sentence,mode,names()).line!==line)throw Error('이름을 다시 확인하세요.');
            input.value=line;spoken={token,line};
            stage('기기 해석 · GPT 미사용');
            tell('기기 해석 · “'+text+'”\n선택한 내용과 선수를 확인하세요.');
            review();
          }catch(e){decline(e.message);}
        };
        picker.append(choice);
      }
      picker.scrollIntoView?.({block:options.length>3?'start':'nearest'});
      return true;
  }
  function hear(text,alts,token,chosen=false,typed=false){
    input.value=text;
    if(offer(text,alts,token,chosen,typed))return;
    try{input.value=translate(text);}
    catch(e){if(!ask(text)){decline(e.message);input.focus();}return;}
    spoken={token,line:input.value};
    try{review();}catch(e){decline(e.message);}
  }
  function start(){
    if(active){cancel();stage('듣기 취소 · GPT 미전송');return;}
    const token=available();
    if(!token){stage('임원 권한과 연결 확인');tell('현재 경기와 임원 권한, 인터넷 연결을 확인하세요.');return;}
    cancel();input.blur();setWriting(false);reset();input.value='';
    timing?.('start');
    if(!root.SpeechRecognition&&!root.webkitSpeechRecognition){
      stage('브라우저 음성 인식 미지원');
      tell('자동 듣기를 지원하지 않아요. '+fallback+nextStep);setWriting(true,true);return;
    }
    const session={token};
    active=session;paint(true);tell('마이크 연결 중…');
    stage('마이크 연결 중');
    btn.scrollIntoView?.({block:'nearest'});
    session.stop=listen(root,{timing,repeat:lastMicEnd!==null&&Date.now()-lastMicEnd<60000,
      valid:()=>{
        const ok=available()===token;
        if(!ok&&dialog.open&&!document.hidden){
          stage('경기 또는 권한 변경 · GPT 미전송');
          tell('경기 상태가 바뀌었습니다. 다시 말씀하세요.');
        }
        return ok;
      },
      notice(message,text,alts){
        if(active===session){
          if(text){session.last=text;session.alts=alts;if(write)write.textContent='들은 문장 확인·수정';}
          stage(text?'음성 인식 중':message.includes('다시 연결')?'마이크 재연결 중':'듣는 중');
          tell(message);
        }else{
          stage(message.split(fallback)[0].trim());
          tell(message+nextStep);
        }
        if(!active)setWriting(true);
      },
      recover:(text,reason,alts)=>recover(text,token,reason,alts),
      finished(){lastMicEnd=Date.now();if(active===session){active=null;paint(false);}},
      heard(text,alts){
        if(tooLong(text))return;
        hear(text,alts,token);
      }
    });
  }
  btn.addEventListener('click',start);
  write?.addEventListener('click',()=>{
    const session=active;
    if(active)cancel();
    const opening=editor.hidden;
    if(opening&&session?.last)recover(session.last,session.token,'듣기를 멈췄어요.',session.alts);
    else if(opening&&session)stage('글로 입력 · GPT 미전송');
    // Opening the editor is not an edit. Only an actual change invalidates a request.
    // Changing visibility alone must not release a rejected or stale proposal.
    setWriting(opening,true);
  });
  input.addEventListener('input',()=>{if(!preservesInput())cancel();});
  dialog.addEventListener('close',()=>{if(!dialog.open){forget();cancel();}});
  dialog.addEventListener('cancel',cancel);
  // Tapping the transcript or surrounding text must not cancel recognition.
  dialog.addEventListener('click',e=>{
    if(active&&!btn.contains(e.target)&&!write?.contains(e.target)&&
       e.target.closest?.('button,input,select,a,textarea'))cancel();
  },true);
  function hide(){
    forget();
    if(active){cancel();tell('화면이 전환돼 듣기를 멈췄어요. 다시 말씀하세요.');stage('화면 전환 · 듣기 취소');}
    if(unfinished){unfinished=null;input.value='';stage('화면 전환 · GPT 미전송');tell('화면이 전환됐습니다. 다시 말씀하세요.');}
    if(picking||pending||spoken?.draft){decline('화면이 전환됐습니다. 다시 말씀하세요.');reset();}
  }
  document.addEventListener('visibilitychange',()=>{if(document.hidden)hide();});
  root.addEventListener('pagehide',hide);
  function nextCommand(){
    input.blur();setWriting(false);dialog.scrollTop=0;
    label.textContent='다음 지시 말하기';
    const who=recent(available()).at(-1);
    if(who?.kind==='attendance'){
      tell(who.names[0]+' 님 처리 완료 · 1분 안에 “그 사람”으로 이어서 말씀하세요.');
      return who.names[0];
    }
  }
  return {start,cancel,forget,remember,nextCommand,setWriting,translate,ask,reviewRecovered,offerText,preservesInput,reveal,draft:()=>spoken?.draft,checkInput(){
    if(unfinished)throw Error('먼저 인식된 문장을 확인하세요.');
    if(picking)throw Error('먼저 인식된 내용을 선택하세요.');
    if(pending)throw Error('GPT가 요청을 확인하고 있습니다.');
    if(spoken&&(input.value!==spoken.line||available()!==spoken.token))throw Error('대진 또는 선수 상태가 바뀌었습니다. 다시 말씀하세요.');
    if(refused&&refused===input.value)throw Error('이름과 요청을 고치거나 다시 말씀하세요.');
  },check(){
    if(history.length||slots)recent(available());
    if(unfinished&&available()!==unfinished.token){
      stage('경기 또는 권한 변경 · GPT 미전송');
      input.value='';decline('경기 상태가 바뀌었습니다. 다시 말씀하세요.');
    }
    if(active&&available()!==active.token){cancel();stage('경기 또는 권한 변경 · GPT 미전송');tell('경기 상태가 바뀌었습니다. 다시 말씀하세요.');}
    if(picking&&available()!==picking.token)decline('경기 상태가 바뀌었습니다. 다시 말씀하세요.');
    if(pending&&available()!==pending.token)decline('경기 상태가 바뀌었습니다. 다시 말씀하세요.');
  },listening:()=>!!(active||pending)};
}
const api={listen,mount,decode,failure,voiceOptions,continuation,informalNames};
if(typeof module==='object'&&module.exports)module.exports=api;else root.VoiceDesk=api;
})(typeof globalThis==='object'?globalThis:this);
