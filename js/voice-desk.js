// A text request only proposes a change. The desk still requires confirmation.
(function(root){
'use strict';
const cleanText=s=>s.normalize('NFC').replace(/[\u00a0\u2000-\u200a\u202f\u3000]/g,' ').replace(/…/g,'.').trim();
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
// Route questions before the local winner parser. A question can never
// become a command, including on timeout, rejection or a malformed response.
function taskFor(text,mode,roster){
  if(typeof text!=='string'||/^(?:https?:|#)/i.test(text.trim()))return '';
  const s=compact(text),polite=/(?:해줄래|해줄수있어|줘도될까|해주실래요|부탁해|해줘|해주세요|줄래|줄수있어)[?？]+$/.test(s);
  if(/누구|누가|어느|어디|몇|얼마|알려|보여|현황|상황|스코어|점수|전적|최다출전|최소출전|가장적게|제일적게|제일많이|가장많이|이기고있|어떻게됐|남았|남은사람|뛰었|뛴사람|뛰는사람|어때|궁금|확인해|(?:승리했|이겼|왔|졌|맞|끝났)(?:니|나요|나|냐|을까|는지)/.test(s)||
    !polite&&/[?？]/.test(s)||/^(?:지금|현재|다음|청홍|팀별)*(?:점수|승수|전적|순위|경기|대진|게임|지각자|코트|출전횟수)(?:은|는|요)?$/.test(s))return 'question';
  if(/재조정|재편성|재생성|다시(?:짜|편성|만들|배정|맞|조정|뽑)|출전수맞|추가대진|(?:게임|경기|겜|판)(?:씩)?(?:맞|채|보장)|(?:전원|다들|다같이|모두).*(?:게임|경기|겜|판)|(?:대기|순위|대진).*(?:새로|섞|재배정)/.test(s))return 'complex';
  if(mode==='daily'){
    try{if(root.VoiceIntents?.dailyPair?.(text,roster))return '';}catch{/* ambiguous name */}
  }
  const count=roster.filter(n=>n&&s.includes(compact(n))).length;
  if(count>=4||/예약|파트너|같은편|같은팀|한팀|상대편|한조|붙여|복식|조합|같이뛰|같이뛸/.test(s)){
    // A direct replacement or a simple free-play pair needs no cloud call.
    if(count===2&&/대신|교체/.test(s)&&!/(?:그리고|다음|연속|추가|유지|고정|[0-9]시)/.test(s))return '';
    if(mode==='daily'&&count===2&&!/코트|순위|그리고|다음|유지|상대|한번|같이뛸|붙여|[0-9]시/.test(s)){
      try{if(decode(text,mode,roster).line.endsWith(' 예약'))return '';}catch{}
    }
    return 'complex';
  }
  return '';
}
function canAsk(text,mode,names,task){
  if(typeof text!=='string'||text.length>180||!/^[가-힣a-zA-Z0-9 .,!，。·?？~]+$/.test(text))return false;
  const s=compact(text);
  const question=task==='question',complex=task==='complex';
  if(question)return !!s&&!/(?:https?|www\.|\.[a-z]{2,}|[0-9]{6}|[a-z0-9]{14,}|전화|비밀|주민|계좌|인증|토큰|병원|수술|부상|진단|질환|주소|이메일)/.test(s);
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
  if(!mentioned.size&&!complex&&!(mode==='team'&&/추가|등록|신규|게임|경기|대진|출전|승|이겼/.test(s)))return false;
  if(/(?:그리고|한뒤|한후|해주고)/.test(s)){
    const replan=mode==='team'&&/추가|등록|고정|유지|이벤트/.test(s)&&/맞춰|재편성|재조정|다시짜/.test(s);
    const pair=(mode==='daily'||complex)&&mentioned.size===4&&!/교체|도착|등록|휴식|지각|복귀|취소/.test(s);
    if(!replan&&!pair)return false;
  }
  return true;
}
function unavailable(error){
  switch((error?.code||'').split('/').pop()){
    case 'resource-exhausted':return 'GPT 사용 한도에 도달했습니다. 글로 짧게 입력해 주세요.';
    case 'permission-denied':case 'unauthenticated':return '임원 권한을 다시 확인하세요.';
    case 'aborted':return '경기 상태가 바뀌었습니다. 다시 입력하세요.';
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
    if(kind==='doubles'||kind==='reserve')return list.slice(0,2).join(' ')+' 대 '+list.slice(2).join(' ')+' 예약';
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
// Use the visible viewport on iOS, where the keyboard pans the layout viewport.
function composer(dialog,input,live){
  const scroll=dialog.querySelector('.desk-scroll');
  if(!scroll?.style||!dialog.style)return ()=>{};
  const help=dialog.querySelector('.desk-help'),info=dialog.querySelector('.desk-info');
  const panel=dialog.querySelector('.desk-live'),vp=root.visualViewport;
  let last='',frame=0;
  function layout(){
    if(!dialog.open)return;
    const h=vp?.height||root.innerHeight,top=vp?.offsetTop||0;
    const bottom=Math.max(0,root.innerHeight-h-top);
    for(const [name,value] of Object.entries({height:h,top,bottom}))
      dialog.style.setProperty('--desk-'+name,Math.round(value)+'px');
    dialog.style.setProperty('--live-room',Math.max(0,Math.floor(dialog.getBoundingClientRect().top-top-20))+'px');
  }
  function resize(){
    if(!dialog.open||frame)return;
    frame=root.requestAnimationFrame?.(()=>{frame=0;layout();})||0;
  }
  for(const target of [root,vp])target?.addEventListener('resize',resize);
  vp?.addEventListener('scroll',resize);
  if(root.ResizeObserver)new root.ResizeObserver(resize).observe(dialog);
  function toggle(show){
    info.hidden=!show;help.setAttribute('aria-expanded',String(show));scroll.scrollTop=0;resize();
  }
  if(help&&info)help.onclick=()=>toggle(info.hidden);
  dialog.addEventListener('close',()=>{if(!dialog.open&&info&&help)toggle(false);});
  return (start=false)=>{
    if(!dialog.open)return;
    if(start){scroll.scrollTop=0;if(help&&info)toggle(false);}
    if(panel&&live){
      const list=live().map(([label,m])=>[label,(m.t1||[]).join('·')+' 대 '+(m.t2||[]).join('·')]);
      const signature=JSON.stringify(list);
      if(last!==signature){
        panel.replaceChildren(...list.map(([label,names])=>{
          const row=document.createElement('div'),b=document.createElement('b'),span=document.createElement('span');
          b.textContent=label;span.textContent=names;row.append(b,span);return row;
        }));
        panel.hidden=!list.length;last=signature;
      }
      if(start)panel.scrollTop=0;
    }
    resize();
  };
}
function mount({dialog,input,mode,scope,names,reset,review,cloud,validate,onWriting,timing,context,live}){
  const info=dialog.querySelector('[data-voice-status]');
  const picker=dialog.querySelector('[data-voice-choices]');
  const editor=input.closest?.('[data-voice-editor]');
  const update=composer(dialog,input,live);
  function setWriting(open,focus=false){
    if(editor)editor.hidden=!open;
    onWriting?.(open);
    if(open)update(focus);
    if(open&&focus)input.focus({preventScroll:true});
  }
  const stage=msg=>timing?.('stage',msg);
  let pending=null,picking=null,edit=null;
  function dismissChoices(){
    picking=null;
    if(picker?.replaceChildren){picker.replaceChildren();picker.hidden=true;}
  }
  let refused='',spoken=null;
  const tell=msg=>{info.textContent=msg;};
  const reveal=()=>info.scrollIntoView?.({block:'nearest'});
  const preservesInput=()=>input.value===(pending?.value??spoken?.line??picking?.text??(refused||undefined));
  const cancel=()=>{
    if(pending)stage('요청 중단 · 응답 무시');
    clearTimeout(pending?.timer);
    dismissChoices();refused='';spoken=null;pending=null;
    tell('');
  };
  const available=()=>dialog.open&&!document.hidden&&scope();
  let history=[],slots=null;
  function forget(){history=[];slots=null;edit=null;}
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
    dismissChoices();pending=null;spoken=null;refused=retry?'':input.value;
    tell(message);
    if(available()){setWriting(true);reveal();}
  }
  // Retain a server-issued capability only until this operator edits the
  // returned draft. Never infer an edit from a selection, refresh or resend.
  function correction(line){
    if(!edit?.changed||edit.token!==available()||Date.now()-edit.time>120000||
       compact(line)===compact(edit.before)||compact(line)===compact(edit.source))return null;
    const {hash,tickets,players,site}=edit.value;
    const [a,b,c,d]=players;
    const forms={late:a+' 지각',rest:a+' 휴식',arrival:a+' 도착',resume:a+' 복귀',
      leave:a+' 조퇴',absent:a+' 당일 취소',pair:a+' '+b+' 예약',
      doubles:a+' '+b+' 대 '+c+' '+d+' 예약',swap:site+'번 '+a+' 대신 '+b+' 교체',
      court:site+'코트 '+a+' 대신 '+b+' 교체',queue:site+'순위 '+a+' 대신 '+b+' 교체'};
    const kind=Object.keys(forms).find(k=>forms[k]===line);
    return kind&&tickets[kind]?{hash,kind,ticket:tickets[kind]}:null;
  }
  function route(){
    if(pending||picking||spoken)return false;
    if(refused&&input.value===refused){reveal();return true;}
    const source=input.value,roster=names(),task=taskFor(source,mode,roster);
    if(!task)return false;
    if(task==='complex'&&/(?:^|[?&])sample(?:=|&|$)/.test(root.location?.search||''))return false;
    // Expand a unique short name before masking it. A follow-up must still
    // refer to the last proposal of this same official and the same board.
    const previous=recent(available()),short=informalNames(source,roster);
    if(short?.error||short?.choices){decline('같은 이름이 있어요. 성과 이름을 모두 입력하세요.');return true;}
    let text=short?.sentence||source;
    if(task==='complex'){
      const follow=continuation(text,previous,roster);
      if(follow)text=follow;
    }
    if(/^(?:그사람|그분|그선수|그친구|같은사람|같은선수)/.test(compact(text))){
      const last=previous.at(-1);
      if(last?.names.length!==1){decline('선수 이름을 넣어 다시 알려 주세요.');return true;}
      text=compact(text).replace(/^(?:그사람|그분|그선수|그친구|같은사람|같은선수)/,last.names[0]+' ');
    }
    if(text!==source)input.value=text;
    if(!ask(text,task))decline('이름과 조건을 다시 확인해 주세요. 경기 정보는 바뀌지 않았습니다.');
    return true;
  }
  function ask(text,task='command'){
    if(!cloud||!validate||pending||picking||refused||spoken)return false;
    if(typeof text!=='string'||/[\r\n]/.test(text))return false;
    text=cleanText(text);
    if(!canAsk(text,mode,names(),task)){stage('지시 확인 필요 · GPT 미전송');return false;}
    const token=available();
    if(!token)return false;
    const ticket={token,value:input.value,previous:task==='command'&&text!==input.value?recent(token).at(-1):null};
    edit=null;pending=ticket;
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
    const stale='경기 상태가 바뀌었습니다. 다시 입력하세요.';
    (async()=>{
      let reply;
      try{reply=await cloud(text,valid,task==='question'?[]:recent(token).filter(p=>p.kind!=='attendance'),task);}
      catch(e){
        if(pending===ticket){stage('GPT 응답 실패');decline(valid()?unavailable(e):stale,valid()&&/deadline-exceeded|unavailable/.test(e?.code||''));}
        return;
      }
      if(pending!==ticket)return;
      clearTimeout(ticket.timer);
      if(!valid()||ticket.previous&&ticket.previous!==recent(token).at(-1))return decline(stale);
      pending=null;
      if(task==='question'||reply?.answer!==undefined){
        if(task!=='question'||!reply?.ok||reply.line||reply.selectSlot||typeof reply.answer!=='string'||!reply.answer.trim()||reply.answer.length>600)
          return decline(reply?.message||'질문에 답할 수 없습니다. 경기나 선수 한 명을 지정해 보세요.');
        const tier=reply.usage?.tier,label=tier==='fast'?'GPT Fast':tier==='default'?'GPT 표준':'GPT';
        timing?.('response',tier);stage(label+' · 경기 조회');
        tell(label+' · 조회 시점 기준\n'+reply.answer);
        input.value='';reveal();
        return;
      }
      const proof=reply?.edit;
      if(!ticket.previous&&reply?.ok&&proof?.tickets&&Array.isArray(proof.players)&&
        proof.players.every(n=>names().filter(x=>x===n).length===1&&compact(text).includes(compact(n)))){
        edit={token,time:Date.now(),value:proof,source:text,before:reply.line||ticket.value,changed:false};
      }
      const tier=reply?.usage?.tier;
      const route=reply?.learned?'클럽 표현':tier==='fast'?'GPT Fast':tier==='default'?'GPT 표준':'GPT';
      if(reply?.ok===true&&reply.selectSlot&&!reply.line&&context){
        try{
          const {out,incoming}=reply.selectSlot;
          const known=names();
          if(out===incoming||[out,incoming].some(n=>typeof n!=='string'||!n||known.filter(p=>p===n).length!==1||!compact(text).includes(compact(n))))
            throw Error('교체할 두 선수의 이름을 다시 확인하세요.');
          const recentDrafts=recent(token);
          let options=context(out+' 대신 '+incoming+' 교체',token,recentDrafts);
          if(mode==='daily'&&options?.length){
            const original=compact(text),slot=original.match(/([1-9]\d?)(?:번)?(코트|순위)/);
            const place=slot?slot[1]+slot[2]:/순위|대기대진|대기경기/.test(original)?'순위':/코트|진행중/.test(original)?'코트':'';
            if(place)options=options.filter(o=>o.sentence.split(' ')[0]===place||
              (place==='순위'||place==='코트')&&o.sentence.split(' ')[0].endsWith(place));
          }
          if(!options?.length)throw Error('지금 교체 가능한 경기를 찾지 못했습니다.');
          timing?.('response',tier);
          if(mode==='daily'&&options.length===1&&options[0].target){
            input.value=options[0].sentence;
            spoken={token,line:input.value,draft:{locks:[],followGoal:0}};
            stage(route+' · 경기 확인');
            tell(route+' · '+options[0].line);
            review();
          }else offerChoices(options,ticket.value,token,recentDrafts,true,route);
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
        if(affected.some(n=>!compact(text).includes(compact(n))))throw Error('입력한 선수와 이름이 다릅니다. 이름을 확인하세요.');
        input.value=line;
        spoken={token,line,draft:{locks,followGoal}};
        timing?.('response',reply.usage?.tier);
        stage(route+' · 제안 수신');
        tell(reply.learned?'이전에 수정한 클럽 표현 · 이번 경기에서 확인하세요.':'GPT 제안'+(tier==='fast'?' · Fast':tier==='default'?' · 표준':'')+' · “'+text+'”'+(reply.message?' · '+reply.message:''));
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
  // A typed nickname or typo is a question, not permission to change a
  // participant. Only propose whole instructions that parse with a real name.
  function operation(roster,retry){
    const text=input.value;
    const parse=line=>root.VoiceIntents?.operation?.(line,mode,roster);
    let issue;
    try{const exact=parse(text);if(exact)return exact;}catch(e){issue=e;}
    const raw=compact(text);
    if(raw.length<=80&&!/[?？\r\n#@:]|하지|아니|말고|나중|다음|취소|지않|금지|말아|빼지|내일/.test(raw)&&
       (mode==='daily'||!/예약/.test(raw))&&
       /교체|대신|바꿔|빼고|자리에|종료|끝|휴식|쉬게|상태|대기|조퇴|복귀|마무리|예약|파트너|같은팀|한조/.test(raw)){
      const names=roster.filter(n=>/^[가-힣]{3,4}$/.test(n));
      const options=new Map();
      for(const token of raw.matchAll(/(?=([가-힣]{2,4}))/g)){
        const i=token.index;
        if(i&&!/(?:대신에?|에서|빼고|자리에|코트|경기|게임|중인|선수|랑|하고|와|과|를|을|교체|예약|·|,|[/])$/.test(raw.slice(0,i))&&
          !(mode==='daily'&&names.some(n=>[n,n.slice(1)].includes(raw.slice(0,i)))))continue;
        if(names.some(n=>raw.startsWith(n,i)))continue;
        for(const name of names){
          const part=token[1].slice(0,name.length);
          const short=name.length===3&&part.startsWith(name.slice(1))&&names.some(n=>n!==name&&n.slice(1)===name.slice(1));
          const heard=short?name.slice(1):part;
          if(roster.includes(heard)||!short&&!oneSound(heard,name)||roster.filter(n=>n===name).length!==1)continue;
          const sentence=raw.slice(0,i)+name+raw.slice(i+heard.length);
          try{
            const cmd=parse(sentence);
            if(!cmd?.names?.includes(name)||!['finish','status','swap','partner'].includes(cmd.action))continue;
            options.set(sentence,{line:heard+' → '+name,sentence,question:'선수 이름을 확인하세요.',resolvePlayer:true});
          }catch{/* Another name or action is still ambiguous. */}
        }
      }
      if(options.size){
        const token=available();
        if(!token||options.size>5)throw Error('성을 포함해 선수 이름을 다시 입력하세요.');
        const rows=[...options.values()].map(o=>({...o,resolvePlayer:retry}));
        offerChoices(rows,text,token,recent(token),true);
        return {action:'clarify'};
      }
    }
    if(issue)throw issue;
    // A missing player in a short command is not a reason to guess or to
    // submit it as a new registration. A near match always needs a tap.
    const short=mode==='daily'&&text.trim().match(/^([가-힣]{2,4})\s+([가-힣]{2,4})\s+(예약|교체)(?:해줘|해주세요)?[.!]?$/);
    if(short&&!/코트|순위|다음|기존|이번|취소|대진|선수|경기|게임|자리|파트너|같이|한팀|같은|대기|예약.*예약|교체.*교체/.test(raw)){
      const aliases=n=>[n,...(/^[가-힣]{3}$/.test(n)?[n.slice(1)]:[])];
      const missing=short.slice(1,3).filter(w=>!roster.some(n=>aliases(n).includes(w)));
      if(missing.length===1){
        const word=missing[0],rows=[];
        for(const name of roster){
          if(!aliases(name).some(n=>oneSound(word,n)))continue;
          const sentence=text.replace(word,name);
          try{
            if(parse(sentence)?.names?.includes(name))rows.push({line:word+' → '+name,sentence,question:'선수 이름을 확인하세요.',resolvePlayer:retry});
          }catch{/* Only show unambiguous candidates. */}
        }
        const token=available();
        if(token&&rows.length&&rows.length<=5){
          offerChoices(rows,text,token,recent(token),true);
          return {action:'clarify'};
        }
        throw Error('오늘 참가 명단에서 ‘'+word+'’ 님을 찾지 못했습니다. 이름이나 참가 등록을 확인하세요.');
      }
    }
    return null;
  }
  function offerText(){
    const token=available(),text=input.value;
    if(!token||!text||pending||picking||spoken||refused||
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
      if(slots.previous!==prior.at(-1)){slots=null;decline('이전 지시가 만료됐어요. 선수 이름을 다시 입력하세요.');return true;}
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
        tell('입력한 요청 · '+out+' 지각 후 '+incoming+' 대체 출전');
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
      if(!picker?.replaceChildren||options.length>5&&!numbered){decline('이름과 경기 번호를 넣어 다시 입력하세요.');return true;}
      const task={token,text,previous:prior.at(-1)};
      picking=task;
      if(numbered){
        slots={...task,options,route,time:slots?.options===options?slots.time:Date.now()};

      }else slots=null;
      const {target,question}=options[0];
      stage((question?'제안':target?'선수':'지시')+' 선택 대기 · '+(route||'GPT 미전송'));
      tell((route||(typed?'입력':'입력'))+' · “'+text+'”\n'+(question||(target?'‘'+target+'’에 해당하는 선수를 선택하세요.':'맞는 내용을 선택하세요.')));
      picker.hidden=false;
      for(const {line,sentence,target,expandName,resolvePlayer} of options){
        const choice=document.createElement('button');
        choice.type='button';choice.textContent=line;
        choice.onclick=()=>{
          if(picking!==task)return;
          if(available()!==token||input.value!==text||task.previous!==recent(token).at(-1)){decline('경기 상태가 바뀌었습니다. 다시 입력하세요.');return;}
          if(numbered&&slots?.options!==options){decline('이전 선택이 만료됐어요. 다시 입력하세요.');return;}
          slots=null;dismissChoices();
          if(resolvePlayer){
            cancel();input.value=sentence;
            return resolvePlayer();
          }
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
  input.addEventListener('input',()=>{
    if(preservesInput())return;
    if(edit&&available()===edit.token&&input.value!==edit.before)edit.changed=true;
    if(!input.value.trim()||input.value.length>180)edit=null;
    cancel();
  });
  dialog.addEventListener('close',()=>{if(!dialog.open){forget();cancel();}});
  dialog.addEventListener('cancel',()=>{forget();cancel();});
  function hide(){
    forget();
    if(picking||pending||spoken?.draft){decline('화면이 전환됐습니다. 다시 입력하세요.');reset();}
  }
  document.addEventListener('visibilitychange',()=>{if(document.hidden)hide();});
  root.addEventListener('pagehide',hide);
  function nextCommand(){
    setWriting(true);dialog.scrollTop=0;
    const who=recent(available()).at(-1);
    if(who?.kind==='attendance'){
      tell(who.names[0]+' 님 처리 완료 · 1분 안에 “그 사람”으로 이어서 입력하세요.');
      return who.names[0];
    }
  }
  return {cancel,forget,remember,correction,operation,nextCommand,setWriting,translate,ask,route,offerText,preservesInput,reveal,draft:()=>spoken?.draft,checkInput(){
    if(picking)throw Error('먼저 제안된 내용을 선택하세요.');
    if(pending)throw Error('GPT가 요청을 확인하고 있습니다.');
    if(spoken&&(input.value!==spoken.line||available()!==spoken.token))throw Error('대진 또는 선수 상태가 바뀌었습니다. 다시 입력하세요.');
    if(refused&&refused===input.value)throw Error('이름과 요청을 고치거나 다시 입력하세요.');
  },check(){
    if(history.length||slots)recent(available());
    if(edit&&edit.token!==available())edit=null;
    update();
    if(picking&&available()!==picking.token)decline('경기 상태가 바뀌었습니다. 다시 입력하세요.');
    if(pending&&available()!==pending.token)decline('경기 상태가 바뀌었습니다. 다시 입력하세요.');
  },listening:()=>!!pending};
}
const api={mount,decode,taskFor,voiceOptions,continuation,informalNames};
if(typeof module==='object'&&module.exports)module.exports=api;else root.VoiceDesk=api;
})(typeof globalThis==='object'?globalThis:this);
