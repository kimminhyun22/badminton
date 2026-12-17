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
function mount({dialog,input,mode,scope,names,reset,review}){
  const btn=dialog.querySelector('[data-voice-mic]'),info=dialog.querySelector('[data-voice-status]');
  const label=btn.querySelector('span');
  let active=null;
  let refused='',spoken=null;
  const tell=msg=>{info.textContent=msg;};
  const paint=on=>{
    btn.setAttribute('aria-pressed',String(on));
    label.textContent=on?'듣기 취소':'말로 지시';
  };
  const cancel=()=>{
    refused='';spoken=null;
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
        try{
          input.value=translate(text);
          spoken={token,line:input.value};
          review();
        }catch(e){refused=input.value;tell(e.message);input.focus();}
      }
    });
  }
  btn.addEventListener('click',start);
  input.addEventListener('input',cancel);
  dialog.addEventListener('close',()=>{if(!dialog.open)cancel();});
  dialog.addEventListener('cancel',cancel);
  dialog.addEventListener('click',e=>{if(active&&!btn.contains(e.target))cancel();},true);
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&active)cancel();});
  root.addEventListener('pagehide',()=>{if(active)cancel();});
  return {start,cancel,translate,checkInput(){
    if(spoken&&(input.value!==spoken.line||available()!==spoken.token))throw Error('대진 또는 선수 상태가 바뀌었습니다. 다시 말씀하세요.');
    if(refused&&refused===input.value)throw Error('이름과 요청을 고치거나 다시 말씀하세요.');
  },check(){
    if(active&&available()!==active.token){cancel();tell('경기 상태가 바뀌었습니다. 다시 말씀하세요.');}
  },listening:()=>!!active};
}
const api={listen,mount,decode,failure};
if(typeof module==='object'&&module.exports)module.exports=api;else root.VoiceDesk=api;
})(typeof globalThis==='object'?globalThis:this);
