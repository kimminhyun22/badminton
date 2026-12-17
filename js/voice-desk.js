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
function listen(env,{valid,heard,notice,finished}){
  const Engine=env.SpeechRecognition||env.webkitSpeechRecognition;
  let rec,ended=false,timer,words='';
  const finish=(message='',deliver=false)=>{
    if(ended)return;
    ended=true;
    clearTimeout(timer);
    if(rec)try{rec.abort();}catch(_){}
    finished();
    if(!valid())return;
    if(message)notice(message);
    else if(deliver){
      if(words.trim())heard(words.trim());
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
    rec.maxAlternatives=1;
    rec.onstart=()=>{if(!ended&&valid())notice('듣고 있어요. 한 가지씩 말씀하세요.');};
    rec.onresult=e=>{
      if(ended)return;
      if(!valid())return cancel();
      const finals=[],partial=[];
      for(let i=0;i<e.results.length;i++){
        const r=e.results[i],s=(r[0]?.transcript||'').trim();
        if(s)(r.isFinal?finals:partial).push(s);
      }
      words=finals.join(' ');
      if(partial.length)words='';
      notice([...finals,...partial].join(' ')||'듣고 있어요…');
    };
    rec.onerror=e=>finish(failure(e.error));
    rec.onnomatch=()=>finish(failure('no-speech'));
    rec.onend=()=>finish('',true);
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
    case 'resource-exhausted':return 'GPT 사용 한도에 도달했습니다. 간편 지시를 이용하세요.';
    case 'permission-denied':case 'unauthenticated':return '임원 권한을 다시 확인하세요.';
    case 'aborted':return '경기 상태가 바뀌었습니다. 다시 말씀하세요.';
    case 'deadline-exceeded':return 'GPT 응답 시간이 지났습니다. 변경한 내용은 없습니다.';
    default:return 'GPT에 연결할 수 없습니다. 간편 지시를 이용하세요.';
  }
}
function mount({dialog,input,mode,scope,names,reset,review,cloud,validate}){
  const btn=dialog.querySelector('[data-voice-mic]'),info=dialog.querySelector('[data-voice-status]');
  const label=btn.querySelector('span');
  let active=null,pending=null;
  let refused='',spoken=null;
  const tell=msg=>{info.textContent=msg;};
  const paint=on=>{
    btn.setAttribute('aria-pressed',String(on));
    label.textContent=on?'듣기 취소':'말로 지시';
  };
  const cancel=()=>{
    refused='';spoken=null;pending=null;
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
    pending=null;spoken=null;refused=input.value;
    tell(message);
  }
  function ask(text){
    if(!cloud||!validate||active||pending||refused||spoken||!canAsk(text,mode,names()))return false;
    const token=available();
    if(!token)return false;
    const ticket={token,value:input.value};
    pending=ticket;
    const valid=()=>pending===ticket&&available()===token&&input.value===ticket.value;
    tell('GPT가 요청을 확인하고 있습니다…');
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
        tell('GPT 제안 · “'+text+'”'+(reply.message?' · '+reply.message:''));
        review();
      }catch(e){input.value=ticket.value;decline(e.message);}
    })();
    return true;
  }
  function start(){
    if(active){cancel();return;}
    const token=available();
    if(!token){tell('현재 경기와 임원 권한, 인터넷 연결을 확인하세요.');return;}
    cancel();reset();input.value='';
    if(!root.SpeechRecognition&&!root.webkitSpeechRecognition){
      tell(fallback);input.focus();return;
    }
    input.blur();
    const session={token};
    active=session;paint(true);tell('마이크 연결 중…');
    session.stop=listen(root,{
      valid:()=>available()===token,
      notice:tell,
      finished(){if(active===session){active=null;paint(false);}},
      heard(text){
        if(text.length>Math.min(input.maxLength>0?input.maxLength:180,180)){
          tell('지시가 너무 깁니다. 한 가지씩 말씀하세요.');return;
        }
        input.value=text;
        try{input.value=translate(text);}
        catch(e){if(!ask(text)){decline(e.message);input.focus();}return;}
        spoken={token,line:input.value};
        try{review();}catch(e){decline(e.message);input.focus();}
      }
    });
  }
  btn.addEventListener('click',start);
  input.addEventListener('input',cancel);
  dialog.addEventListener('close',()=>{if(!dialog.open)cancel();});
  dialog.addEventListener('cancel',cancel);
  dialog.addEventListener('click',e=>{if(active&&!btn.contains(e.target))cancel();},true);
  function hide(){
    if(active)cancel();
    if(pending||spoken?.draft){decline('화면이 전환됐습니다. 다시 말씀하세요.');reset();}
  }
  document.addEventListener('visibilitychange',()=>{if(document.hidden)hide();});
  root.addEventListener('pagehide',hide);
  return {start,cancel,translate,ask,draft:()=>spoken?.draft,checkInput(){
    if(pending)throw Error('GPT가 요청을 확인하고 있습니다.');
    if(spoken&&(input.value!==spoken.line||available()!==spoken.token))throw Error('대진 또는 선수 상태가 바뀌었습니다. 다시 말씀하세요.');
    if(refused&&refused===input.value)throw Error('이름과 요청을 고치거나 다시 말씀하세요.');
  },check(){
    if(active&&available()!==active.token){cancel();tell('경기 상태가 바뀌었습니다. 다시 말씀하세요.');}
    if(pending&&available()!==pending.token)decline('경기 상태가 바뀌었습니다. 다시 말씀하세요.');
  },listening:()=>!!(active||pending)};
}
const api={listen,mount,decode,failure};
if(typeof module==='object'&&module.exports)module.exports=api;else root.VoiceDesk=api;
})(typeof globalThis==='object'?globalThis:this);
