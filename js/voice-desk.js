// A recognition session can only propose text. Only the desk can approve a change.
(function(root){
'use strict';
const fallback='입력칸을 누르고 키보드 마이크로 말하거나 직접 입력하세요.';
function failure(code){
  const cause={'not-allowed':'마이크 권한을 확인하세요.','service-not-allowed':'이 브라우저에서 음성 인식을 허용하지 않습니다.',
    'audio-capture':'마이크를 사용할 수 없습니다.',network:'음성 인식 연결이 끊겼습니다.',
    'no-speech':'말소리가 들리지 않았습니다.','language-not-supported':'한국어 음성 인식을 지원하지 않습니다.',
    aborted:'듣기를 멈췄습니다.'};
  return (cause[code]||'음성을 인식하지 못했습니다.')+' '+fallback;
}
function listen(env,{valid,heard,notice,finished,timing}){
  const Engine=env.SpeechRecognition||env.webkitSpeechRecognition;
  let rec,ended=false,timer,words='',alts=[];
  const finish=(message='',deliver=false)=>{
    if(ended)return;
    ended=true;
    clearTimeout(timer);
    if(rec)try{rec.abort();}catch(_){}
    finished();
    if(!valid())return;
    if(message)notice(message);
    else if(deliver){
      if(words.trim())heard(words.trim(),alts);
      else notice(failure('no-speech'));
    }
  };
  const cancel=()=>finish();
  if(!valid()){cancel();return cancel;}
  if(!Engine){finish(fallback);return cancel;}
  try{
    rec=new Engine();
    rec.lang='ko-KR';
    rec.continuous=false;
    rec.interimResults=true;
    try{rec.maxAlternatives=3;}catch{}
    rec.onstart=()=>{if(!ended&&valid())notice('듣고 있어요. 한 가지씩 말씀하세요.');};
    if(timing){
      rec.onspeechstart=()=>{if(!ended&&valid())timing('speechStart');};
      rec.onspeechend=()=>{if(!ended&&valid())timing('speechEnd');};
    }
    rec.onresult=e=>{
      if(ended)return;
      if(!valid())return cancel();
      const finals=[],partial=[],variants=[];
      for(let i=0;i<e.results.length;i++){
        const r=e.results[i],s=(r[0]?.transcript||'').trim();
        if(s&&r.isFinal){
          for(let k=1;k<Math.min(3,r.length||1);k++){
            const v=r[k]?.transcript?.trim();
            if(v&&v!==s&&variants.length<6)variants.push([finals.length,v]);
          }
        }
        if(s)(r.isFinal?finals:partial).push(s);
      }
      words=finals.join(' ');
      if(partial.length)words='';
      alts=variants.map(([pos,v])=>finals.map((x,j)=>j===pos?v:x).join(' '));
      notice([...finals,...partial].join(' ')||'듣고 있어요…');
    };
    rec.onerror=e=>finish(failure(e.error));
    rec.onnomatch=()=>finish(failure('no-speech'));
    rec.onend=()=>{if(!ended&&valid())timing?.('recognitionEnd');finish('',true);};
    timer=setTimeout(()=>finish('듣는 시간이 끝났습니다. 다시 눌러 말씀하세요.'),20000);
    rec.start();
  }catch(e){finish(failure(e.name==='NotAllowedError'?'not-allowed':'audio-capture'));}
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
  if(a===b||a.length!==b.length||!/^([가-힣]){3,4}$/.test(a)||!/^[가-힣]+$/.test(b))return false;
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
  return choices.size>(primary?1:0)?Array.from(choices,([line,sentence])=>({line,sentence})):[];
}
function mount({dialog,input,mode,scope,names,reset,review,cloud,validate,onWriting,timing}){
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
  let active=null,pending=null,picking=null;
  function dismissChoices(){
    picking=null;
    if(picker?.replaceChildren){picker.replaceChildren();picker.hidden=true;}
  }
  let refused='',spoken=null;
  const tell=msg=>{info.textContent=msg;};
  const paint=on=>{
    btn.setAttribute('aria-pressed',String(on));
    label.textContent=on?'듣기 취소':idle;
  };
  const cancel=()=>{
    dismissChoices();refused='';spoken=null;pending=null;
    const old=active;
    active=null;
    old?.stop?.();
    paint(false);
    tell('');
  };
  const available=()=>dialog.open&&!document.hidden&&scope();
  function translate(text){
    const res=decode(text,mode,names());
    tell((res.suggested?'AI 제안 · ':'')+'“'+text+'”');
    return res.line;
  }
  function decline(message){
    dismissChoices();pending=null;spoken=null;refused=input.value;
    tell(message);
    if(available())setWriting(true);
  }
  function ask(text){
    if(!cloud||!validate||active||pending||picking||refused||spoken||!canAsk(text,mode,names()))return false;
    const token=available();
    if(!token)return false;
    const ticket={token,value:input.value};
    pending=ticket;
    const valid=()=>pending===ticket&&available()===token&&input.value===ticket.value;
    tell('GPT 확인 중 · “'+text+'”');
    const stale='경기 상태가 바뀌었습니다. 다시 말씀하세요.';
    (async()=>{
      let reply;
      try{reply=await cloud(text,valid);}
      catch(e){
        if(pending===ticket)decline(valid()?unavailable(e):stale);
        return;
      }
      if(pending!==ticket)return;
      if(!valid())return decline(stale);
      pending=null;
      if(reply?.ok!==true||!reply.line)return decline(reply?.message||'가능한 지시를 한 번에 한 가지씩 말씀하세요.');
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
        tell('GPT 제안 · “'+text+'”'+(reply.message?' · '+reply.message:''));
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
  function hear(text,alts,token,chosen=false){
    input.value=text;
    const roster=names();
    let options=chosen?[]:voiceOptions(text,alts,mode,roster);
    if(!chosen&&!options.length&&canAsk(text,mode,roster)){
      let local;
      try{local=decode(text,mode,roster);}catch{}
      if(!local)options=uncertain(text,roster);
      if(!options){decline('비슷한 이름이 여러 명입니다. 입력칸에서 이름을 확인해 주세요.');return;}
    }
    if(options.length){
      if(!picker?.replaceChildren||options.length>5){decline('이름과 지시를 다시 말씀하거나 직접 입력하세요.');return;}
      const task={token,text};
      picking=task;
      tell('들은 말 · “'+text+'”\n맞는 내용을 선택하세요.');
      picker.hidden=false;
      for(const {line,sentence,target} of options){
        const choice=document.createElement('button');
        choice.type='button';choice.textContent=line;
        choice.onclick=()=>{
          if(picking!==task)return;
          if(available()!==token||input.value!==text){decline('경기 상태가 바뀌었습니다. 다시 말씀하세요.');return;}
          dismissChoices();
          if(target){hear(sentence,[],token,true);return;}
          try{
            if(decode(sentence,mode,names()).line!==line)throw Error('이름을 다시 확인하세요.');
            input.value=line;spoken={token,line};
            tell('들은 말 · “'+text+'”\n선택한 내용과 선수를 확인하세요.');
            review();
          }catch(e){decline(e.message);}
        };
        picker.append(choice);
      }
      return;
    }
    try{input.value=translate(text);}
    catch(e){if(!ask(text)){decline(e.message);input.focus();}return;}
    spoken={token,line:input.value};
    if(!info.textContent.startsWith('AI 제안'))tell('들은 말 · “'+text+'”');
    try{review();}catch(e){decline(e.message);}
  }
  function start(){
    if(active){cancel();return;}
    const token=available();
    if(!token){tell('현재 경기와 임원 권한, 인터넷 연결을 확인하세요.');return;}
    cancel();setWriting(false);reset();input.value='';
    if(!root.SpeechRecognition&&!root.webkitSpeechRecognition){
      tell(fallback);setWriting(true,true);return;
    }
    input.blur();
    const session={token};
    active=session;paint(true);tell('마이크 연결 중…');
    timing?.('start');
    session.stop=listen(root,{timing,
      valid:()=>available()===token,
      notice(message){
        tell(message);
        // A recognition error is reported after finished(), never while dictating.
        if(!active)setWriting(true);
      },
      finished(){if(active===session){active=null;paint(false);}},
      heard(text,alts){
        if(text.length>Math.min(input.maxLength>0?input.maxLength:180,180)){
          decline('지시가 너무 깁니다. 한 가지씩 말씀하세요.');return;
        }
        hear(text,alts,token);
      }
    });
  }
  btn.addEventListener('click',start);
  write?.addEventListener('click',()=>{
    if(active)cancel();
    const opening=editor.hidden;
    if(opening&&(pending||picking))decline('이름과 지시를 직접 확인하고 고쳐 주세요.');
    // Changing visibility alone must not release a rejected or stale proposal.
    setWriting(opening,true);
  });
  input.addEventListener('input',cancel);
  dialog.addEventListener('close',()=>{if(!dialog.open)cancel();});
  dialog.addEventListener('cancel',cancel);
  dialog.addEventListener('click',e=>{if(active&&!btn.contains(e.target))cancel();},true);
  function hide(){
    if(active)cancel();
    if(picking||pending||spoken?.draft){decline('화면이 전환됐습니다. 다시 말씀하세요.');reset();}
  }
  document.addEventListener('visibilitychange',()=>{if(document.hidden)hide();});
  root.addEventListener('pagehide',hide);
  return {start,cancel,setWriting,translate,ask,draft:()=>spoken?.draft,checkInput(){
    if(picking)throw Error('먼저 인식된 내용을 선택하세요.');
    if(pending)throw Error('GPT가 요청을 확인하고 있습니다.');
    if(spoken&&(input.value!==spoken.line||available()!==spoken.token))throw Error('대진 또는 선수 상태가 바뀌었습니다. 다시 말씀하세요.');
    if(refused&&refused===input.value)throw Error('이름과 요청을 고치거나 다시 말씀하세요.');
  },check(){
    if(active&&available()!==active.token){cancel();tell('경기 상태가 바뀌었습니다. 다시 말씀하세요.');}
    if(picking&&available()!==picking.token)decline('경기 상태가 바뀌었습니다. 다시 말씀하세요.');
    if(pending&&available()!==pending.token)decline('경기 상태가 바뀌었습니다. 다시 말씀하세요.');
  },listening:()=>!!(active||pending)};
}
const api={listen,mount,decode,failure,voiceOptions};
if(typeof module==='object'&&module.exports)module.exports=api;else root.VoiceDesk=api;
})(typeof globalThis==='object'?globalThis:this);
