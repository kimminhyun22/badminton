// Turn one Korean utterance into a desk draft. The desk still checks identity,
// permission, current game state and feasibility before an operator approves.
(function(root){
'use strict';
const fail=message=>{throw new Error(message);};
const single='한 번에 한 가지 지시만 입력해 주세요.';
const identity='명단의 선수 이름을 정확히 입력해 주세요. 동명이인은 직접 선택하세요.';
const numbers=new Map();
const digits='영일이삼사오육칠팔구';
const small=['','한','두','세','네','다섯','여섯','일곱','여덟','아홉'];
for(let n=1;n<=999;n++){
  const h=Math.floor(n/100),t=Math.floor(n/10)%10,u=n%10;
  const spell=(v,unit)=>v?(v===1?'':digits[v])+unit:'';
  numbers.set(spell(h,'백')+spell(t,'십')+(u?digits[u]:''),n);
  if(n<100)numbers.set(['','열','스물','서른','마흔','쉰','예순','일흔','여든','아흔'][t]+small[u],n);
}
function number(token,max){
  const n=/^[1-9]\d{0,2}$/.test(token)?Number(token):numbers.get(token);
  if(!n||n>max)fail('번호를 숫자로 확인해 주세요.');
  return n;
}
const plain=x=>x.normalize('NFC').replace(/\s/g,'').toLowerCase();
const tag='(?:님|선수|선수님)?(?:이|가|은|는|을|를|한테|께서)?';
const suffix='(?:해|해줘|해주세요|해주라|해주실래요|부탁해|부탁해요|해줄래|해줄래요|시켜|시켜줘|시켜주세요)?';
const target='([0-9일이삼사오육칠팔구십백한두세네다섯여일곱덟아홉열스물서른마흔쉰예순일흔든아흔]{1,6}?)';
const teamLocation='(?:다음라운드|이번라운드)?(?:제)?'+target+'번(?:째)?(?:경기|게임)?(?:에서|에|의|는|은)?';
const dailyLocation='(?:대기)?'+target+'(?:번)?(코트|순위)(?:에서|에|의|는|은)?';
// Match only complete badminton phrases. Never strip an extra condition
// or turn a court into a match number. This runs after extracting names.
function courtTerms(line){
  return line.replace(/^(대기)([0-9일이삼사오육칠팔구십한두세네다섯여섯]{1,3})번(?=에서|에|@)/,'$2순위')
    .replace(/(@(?:님|선수)?(?:이|가|은|는|을|를)?)대타(?:로|는)?@(?:을|를)?(?:좀)?(?:넣어|투입|부탁|세워)?(?:해)?(?:줘|주세요|줄래)?$/,'$1대신@교체')
    .replace(/(대신|자리에)(?:에)?(?:대타로?)?@(?:을|를|이|가)?(?:좀)?대타(?:로)?(?:좀)?(?:넣어|세워|뛰게|투입|부탁|해)?(?:해)?(?:줘|주세요|줄래)?$/,'$1@교체');
}
function expansion(s){
  if(/^(?:출전(?:횟수|수)(?:를)?맞추기|추가대진|대진재조정)$/.test(s))return '출전 수 맞추기';
  // Only accept promises that the scheduler itself guarantees.
  const line=s.replace(/([0-9일이삼사오육칠팔구십한두세네다섯여섯])겜(?=씩|뛰|하게|맞|채|다시|$)/,'$1게임').replace(/(?:이미)?(?:바꾼|교체한)경기(?:하고|와|랑)승패는유지해(?:줘|주세요)$/,'');
  const parsed=line.match(new RegExp('^(?:(?:새로온사람|새로온선수|신규참가자|추가인원|신입)(?:까지|포함해서|도))?'+
    '(?:모두|전원|다같이|다들|다|모든선수|모든사람|모두가|전부)?(?:가|이)?(?:최소)?'+
    '(?:'+target+'(?:게임|경기|판)(?:씩)?(?:을|를)?(?:뛸수있게|뛰게|뛰도록|할수있게|하게|채우게|치게|하도록)?)?'+
    '(?:남은)?(?:다시)?(?:대진표?|출전횟수|출전수|경기수|게임수)?(?:를|을)?(?:다시)?(?:맞추기|맞춰|재조정|재편성|조정|짜|편성)'+suffix+'(?:줘|주세요)?$'));
  if(!parsed||(!parsed[1]&&!/(?:출전수|출전횟수|경기수|게임수|대진)/.test(line)))return '';
  return parsed[1]?'전원 '+number(parsed[1],99)+'게임 맞추기':'출전 수 맞추기';
}
function winner(s){
  const win=s.match(new RegExp('^'+teamLocation+'(청|홍)(?:팀)?(?:이|가)?(?:승리|승|이겼어|이겼어요|이김|승이에요|승이야|승으로|승처리)(?:로|으로)?(?:결과를?)?(정정|수정|바꿔|변경|등록|기록|입력|처리|넣어)?'+suffix+'(?:줘|주세요)?$'));
  if(!win)return '';
  const fix=/^(정정|수정|바꿔|변경)$/.test(win[3]);
  return number(win[1],999)+'번 '+win[2]+'팀 승'+(fix?' 정정':'');
}
const grades={에스:'S',에이:'A',비:'B',씨:'C',시:'C',디:'D',이:'E',초심:'초심'};
// Recognize an explicit new registration, separate from a known player's
// attendance, a substitution, a question or a conditional future request.
function unnamed(n){
  return /^(?:이분|그분|그사람|그친구|한사람|아는분|한분더|아무나|코치|임원|손님|새?회원|신입|게스트|한명더?|두명|남자|여자|선수|방문자|추가인원|참가인원|지각자|새사람|현장|다음사람|친구한명|지인|친구|객원)(?:을|를|도)?$/.test(n);
}
function joinRequest(text,roster=[]){
  if(typeof text!=='string'||text.length>110||/[\r\n#@?？]|https?:/i.test(text))return null;
  const raw=text.normalize('NFC').trim().replace(/[!。.]$/,'').trim();
  if(!/^[가-힣a-z0-9\s,，·/+.]+$/i.test(raw))return null;
  let s=plain(raw).replace(/[,，·/]/g,'');
  if(!/추가|등록|합류|참가신청/.test(s)||/취소|복귀|휴식|지각|대신|코트|교체|마무리|말고|아니|금지|안왔|하지|말아|지않|오면|나중|내일|이따|도착하면|해주고|한뒤|한후|그리고|알려|누구|언제|확인|예약|누가|가능|출전|경기|게임|대진|순위|선착순|승리|정정/.test(s))return null;
  if(/(?:참가|도착|상태|결과|점수|승패)등록(?:해)?(?:줘|주세요)?$/.test(s)&&!/^참가자등록/.test(s))return null;
  if(/^(?:선수|참가자|인원)?추가(?:할까|되|될까|했|해도|해줄수|좀해|되었|하지|요청)/.test(s))return null;
  const guest=s.includes('게스트');
  const prefix=/^(?:(?:신규|신입|새로온|새)?(?:선수|참가자|회원|인원|게스트))?(?:추가(?:등록)?|등록|합류)(?:하기|해줘|해주세요|해|좀)?/;
  const ending=/(?:으로|로)?(?:명단에|팀전에|오늘명단에)?(?:신규|신입|새)?(?:선수|참가자|회원|인원|게스트)?(?:추가(?:등록)?|등록|합류|참가신청)(?:좀)?(?:해|시켜)?(?:줘|주세요|해주라|해줄래|줄래|부탁해|했어|했어요|하기)?$/;
  const leading=s.match(prefix);
  if(!leading&&!ending.test(s))return null;
  const spec={name:'',gender:'',grade:'',ageGroup:'',team:'',guest};
  if(leading)s=s.slice(leading[0].length);
  s=s.replace(ending,'').replace(/^(?:신규참가자|신규선수|새로온선수|새참가자|신입선수|게스트|참가자|선수|신규)/,'');
  if(!s||/^(?:명부|명부에서|클럽명부|새사람|손님|방문자|회원|팀원|한명|한사람|명단|새로온사람)$/.test(s))return {...spec,incomplete:true};
  if(/^또\s+/.test(raw))s=s.slice(1);
  s=s.replace(/^(여자|남자|여성|남성)(?:선수)?(?:한명|1명)$/,'$1');
  // Preserve a separated name even when its last syllable is 남 or 여.
  const given=raw.split(/[\s,/，·]+/).find(w=>/^[가-힣]{2,4}$/.test(w)&&s.startsWith(w)&&!/^(?:남자|여자|남성|여성|초심|청팀|홍팀)$/.test(w));
  const attr=/^(?:청팀|홍팀|남|여|[2-6]0|[이삼사오육]십대|에스|에이|비조|씨조|시조|디조|이조|[sabcde]|초심)/;
  if(given&&(!s.slice(given.length)||attr.test(s.slice(given.length))))spec.name=given;
  else if(!/^(?:청팀|홍팀|남자|남성|여성|여자|남[2-6a-e]|여[2-6a-e]|[0-9])/.test(s)){
    let i=2;
    while(i<s.length&&!attr.test(s.slice(i)))i++;
    spec.name=s.slice(0,i);
  }
  let rest=s.slice(spec.name.length);
  // Prefer exact names (including 가을 and 다은) to a possible grammatical ending.
  const known=n=>roster.some(x=>x===n||n.length===2&&x?.length===3&&x.slice(1)===n);
  if(unnamed(spec.name)&&!known(spec.name))spec.name='';
  if(!known(spec.name)){
    spec.name=spec.name.replace(/(?:선수님|님|씨|쌤|선수)(?:이|가|은|는|을|를|도)?$/,'');
    if(!known(spec.name)&&/[이가은는을를도]$/.test(spec.name)){
      const stem=spec.name.slice(0,-1);
      if(known(stem))spec.name=stem;
      // With no roster match, don't guess whether a four-syllable name ends
      // in a particle. Keep the spelling editable until the operator verifies it.
      else if(spec.name.length===4&&raw.includes(spec.name))spec.incomplete=true;
    }
  }
  if(unnamed(spec.name)&&!known(spec.name))
    spec.name='';
  if(spec.name.length===4&&!raw.includes(spec.name))return null;
  if(spec.name&&(!/^[가-힣]{2,4}$/.test(spec.name)||/선수|신규|추가|등록|합류|지금|오늘|게스트|명단|명부|부탁|초심|^신입$|도착|방금|제외|모두|다시|한명|두명|누군가|아무개|없어|안돼|하면|갑자기|빼고|선택|인원|참가자|말자|하지|없는|했니|했나|보여|도와/.test(spec.name)))return null;
  while(rest){
    const m=rest.match(/^(청팀|홍팀|남자|남성|남|여자|여성|여|[2-6]0대?[+]?|[이삼사오육]십대|에스|에이|비|씨|시|디|이|[sabcde]|초심)(?:조|급)?(?:이고|고|으로|로|에(?!이|스))?/);
    if(!m)return null;
    const x=m[1];rest=rest.slice(m[0].length);
    if(/^[청홍]/.test(x)&&!spec.team)spec.team=x[0]==='청'?'blue':'red';
    else if(/^[남여]/.test(x)&&!spec.gender)spec.gender=x[0]==='남'?'M':'F';
    else if(/^(?:\d|[이삼사오육]십)/.test(x)&&!spec.ageGroup){
      const age=number(x.replace(/대?\+?$/,''),60);
      if(x.endsWith('+')&&age!==60)return null;
      spec.ageGroup=age===60?'60대+':age+'대';
    }else if(!spec.grade&&(grades[x]||/^[sabcde]$/.test(x)))spec.grade=x==='초심'?'E':grades[x]||x.toUpperCase();
    else return null;
  }
  return !spec.name||!spec.gender||!spec.grade?{...spec,incomplete:true}:spec;
}
function newcomer(s,lookup,spoken){
  // Unlike a substitution, a new person need not exist in the roster.
  // Some speakers give the grade after the action, e.g. “추가해 줘. 남자 C조야.”
  s=s.replace(/(?:으로|로)?추가해(?:줘|주세요)((?:남자|남성|여자|여성)(?:(?:[2-6]0|[이삼사오육]십)대)?(?:[sabcde]|에스|에이|비|씨|시|디|이|초심)(?:조|급)?)(?:야|이야|예요|입니다)?$/,'$1추가');
  const ending=/(?:으로|로)?(?:명단에)?(?:추가(?:등록)?|등록|넣어|넣기|참가신청)(?:해)?(?:줘|주세요|해주라)?$/;
  if(!ending.test(s)||/(?:지각|복귀|도착|경기|승|승리)등록(?:해)?(?:줘|주세요)?$/.test(s))return '';
  const line=s.replace(/^(?:신규참가자|추가참가자|신규선수|새참가자|게스트|신규)/,'').replace(ending,'');
  // Split before the first explicit attribute; never guess a name by stripping
  // the last syllable of an unfamiliar name as if it were a particle.
  const first=/^(?:청팀|홍팀|남|여|[2-6]0대|[이삼사오육]십대|에스|에이|비조|씨조|시조|디조|이조|[sabcde]|초심)/;
  const explicit=spoken.normalize('NFC').trim().toLowerCase().match(/^([가-힣]{2,4})[\s,·，]+(.+)$/);
  let i=explicit&&line.startsWith(explicit[1])&&first.test(line.slice(explicit[1].length))?explicit[1].length:2;
  while(i<line.length&&!first.test(line.slice(i)))i++;
  if(i===line.length)return '';
  const name=line.slice(0,i).replace(/(?:이|가|은|는)?(?:현장에)?(?:추가로)?(?:왔어|왔어요|도착했어)$/,'')
    .replace(/(?:선수님|님|선수)(?:이|가|은|는|을|를)?$/,'').replace(/(?:을|를|는)$/,'');
  if(unnamed(name)||name.length>=4&&!spoken.normalize('NFC').toLowerCase().includes(name))fail('한 분의 이름과 성별, 급수를 확인해 주세요.');
  let rest=line.slice(i),gender,age,team,grade;
  while(rest){
    const word=rest.match(/^(청팀|홍팀|남자|남성|남|여자|여성|여|[2-6]0대|[이삼사오육]십대|에스|에이|비|씨|시|디|이|[sabcde]|초심)(?:조|급|자)?(?:이고|고|로|으로|에(?!이|스))?/);
    if(!word)fail('추가는 이름, 성별, 급수를 차례로 입력해 주세요.');
    const part=word[1];
    rest=rest.slice(word[0].length);
    if(/^[남여]/.test(part)&&!gender)gender=part[0];
    else if(/^[청홍]/.test(part)&&!team)team=part;
    else if(part.endsWith('대')&&!age)age=number(part.slice(0,-1),60)+'대';
    else if((grades[part]||/^[sabcde]$/.test(part))&&!grade)grade=grades[part]||part.toUpperCase();
    else fail('성별, 급수, 팀을 각각 한 번씩 입력해 주세요.');
  }
  if(!gender||!grade)fail('추가할 이름과 성별, 급수를 입력해 주세요.');
  if(lookup.has(name)||(/[이가은]$/.test(name)&&lookup.has(name.slice(0,-1))))fail('이미 명단에 있는 선수입니다. 복귀할 때는 이름과 도착을 입력해 주세요.');
  if(!/^[가-힣a-z]{2,4}$/.test(name)||/대신|추가|등록|말고|지각|선수|신규|게스트|도착|현장|예약|교체|취소|제외|휴식|복귀|^신입$|[와과]$/.test(name))fail('추가할 한 분의 이름과 성별, 급수를 입력해 주세요.');
  return [name,team,gender,age,grade,'추가'].filter(Boolean).join(' ');
}
function status(s,mode){
  const body=s.replace(new RegExp('^@'+tag),'');
  if(body===s)return '';
  const is=pattern=>new RegExp('^(?:지금|방금|이제|오늘|일단)?(?:'+pattern+')'+suffix+'$').test(body);
  if(is('(?:지금)?(?:도착(?:했어|했어요|했대|했습니다|확인|처리|등록)?|왔어|왔어요|왔습니다)(?:다시(?:뛸수있게|뛰게|넣어|복귀))?'))return '도착';
  if(is('(?:다시)?(?:복귀|출전|복귀처리|복귀등록|참가가능|휴식해제|휴식끝내고복귀)'))return '복귀';
  if(is('(?:잠깐|잠시)?(?:휴식|휴식처리|쉬게|쉴게|쉬는걸로)'))return '휴식';
  if(mode==='daily'){
    if(is('지각(?:자)?등록'))return '지각 등록';
    if(is('참가등록|참석등록'))return '참가 등록';
    if(/늦|지각/.test(body))fail('자유운동에서는 실제로 도착한 뒤 이름과 도착을 입력해 주세요.');
    return '';
  }
  if(is('(?:늦는대|늦어서|늦어요)?(?:도착할때까지|올때까지)(?:일단)?빼(?:줘|주세요)'))return '지각';
  if(is('(?:(?:좀)?(?:늦는대|늦어|늦어요|늦는다고|늦는다고하니까|늦게와|늦게온대)(?:서|니까)?)?(?:일단)?(?:도착할때까지|올때까지)?(?:지각(?:처리|이야|이래|등록)?|일시제외|빼놔|빼둬|제외)')||is('늦는대|늦어|늦어요|늦게온대'))return '지각';
  if(is('불참|불참처리|참가취소|취소|당일취소|못와|못온대'))return '당일 취소';
  if(is('조퇴|조퇴처리|먼저갔어'))return '조퇴';
  return '';
}
function interpret(text,mode,names){
  if(!['team','daily'].includes(mode)||!Array.isArray(names))fail('현재 경기 명단을 확인해 주세요.');
  if(typeof text!=='string'||text.length>240||/[\n\r@#]|https?:/i.test(text))fail(single);
  const s=plain(text).replace(/[.,。!，·]/g,'').replace(/^(?:저기요|저기|잠깐만|부탁해요)/,'');
  if(!s||!/^[a-z가-힣0-9]+$/.test(s))fail('지시를 한 문장으로 입력해 주세요.');
  if(/하지마|하지말|말고|아니|취소하지|안돼|안해|안하게|그리고|한뒤|한후|해주고|다음에/.test(s))fail(single);
  if(/오면|도착하면|오거든|나중에|이따가|내일|하지않|말아|말자|지말|아닌|지않|못해|안왔|뛰지|모레/.test(s))fail('지금 처리할 내용만 입력해 주세요.');
  const team=mode==='team';
  const lookup=new Map();
  for(const name of names){
    if(typeof name!=='string'||!name.trim())continue;
    const key=plain(name);
    if(/^[a-z가-힣0-9]{2,20}$/.test(key))lookup.set(key,lookup.has(key)?null:name);
  }
  if(team){
    const simple=winner(s)||expansion(s);
    if(simple)return simple;
    if(/코트/.test(s))fail('청홍전에서는 코트 번호 대신 경기 번호를 입력해 주세요.');
    const add=newcomer(s,lookup,text);
    if(add)return add;
  }
  const found=[];
  let line=s;
  const keys=[...lookup.keys()].filter(k=>s.includes(k)).sort((a,b)=>b.length-a.length);
  if(keys.length){
    line=s.replace(new RegExp(keys.join('|'),'g'),k=>{
      const name=lookup.get(k);
      if(keys.some(other=>other!==k&&k.startsWith(other)&&/^(이|가|은|는|을|를|님|선수)$/.test(k.slice(other.length))))fail(identity);
      if(!name||!(/^[가-힣a-zA-Z0-9]{2,20}$/).test(name))fail(identity);
      found.push(name);
      return '@';
    });
  }
  if(new Set(found).size!==found.length)fail('서로 다른 선수를 지정해 주세요.');
  if(found.length===1){
    if(team&&/^@(?:님)?(?:도|까지)(?:들어왔으니|왔으니|포함해서|넣어서|추가됐으니)/.test(line)){
      const requested=expansion(line.replace(/^@(?:님)?(?:도|까지)(?:들어왔으니|왔으니|포함해서|넣어서|추가됐으니)/,''));
      if(requested)return requested;
    }
    const action=status(line,mode);
    if(action)return found[0]+' '+action;
  }
  const pair='@(?:님|선수)?(?:와|과|이랑|랑|하고)?@'+tag;
  line=courtTerms(line);
  if(found.length===2){
    // 'A를 B로 교체' conveys the direction, 'A B 교체' does not.
    const directed=line.replace(/@(?:을|를)@(?:으로|로)(?=교체|변경|바꿔)/,'@대신@');
    const sub=directed.match(new RegExp('^'+(team?teamLocation:dailyLocation)+'@'+tag+'(?:대신에?|빼고|빼고대신|자리에|에서)@'+tag+'(?:으로|로)?(?:교체(?:예약)?|변경|바꿔|바꿔줘|넣어|넣어줘|뛰게|출전|투입|예약)'+suffix+'(?:줘|주세요)?$'));
    if(sub)return number(sub[1],team?999:99)+(team?'번':sub[2])+' '+found[0]+' 대신 '+found[1]+' 교체';
    if(!team){
      const side='(?:같은편|한편|같은팀|한팀|파트너|한조|같은조|한페어|페어|복식파트너|같은쪽)';
      const action='(?:잡아|해|짜|묶어|예약|부탁|넣어|편성|붙여|맺어|세워)';
      const end='(?:좀)?(?:해)?(?:줘|주라|주세요|해줘|해줄래|줄래|해|요)?';
      if(new RegExp('^'+pair+'(?:둘이|두사람)?(?:좀)?'+side+'(?:으로|로)?(?:좀)?(?:한게임|한겜|한판)?(?:좀)?'+action+end+'$').test(line)||
         new RegExp('^'+pair+'(?:둘이|두사람)?'+side+'(?:으로|로)?$').test(line))return found.join(' ')+' 예약';
    }
    if(!team&&new RegExp('^'+pair+'(?:둘이|두사람)?(?:같은편|같은팀|한팀|파트너|한편|같이)?(?:으로|로)?(?:예약|묶어|맞춰|붙여|같이뛰게)'+suffix+'(?:줘|주세요)?$').test(line))return found.join(' ')+' 예약';
  }
  if(!team&&found.length===4&&new RegExp('^'+pair+'(?:대결|대|vs|브이에스|버서스|상대는|상대로)'+pair+'(?:으로|로)?(?:한겜|한판|한게임|경기|대진)?(?:좀)?(?:예약|편성|잡아|짜|붙여)'+suffix+'(?:줘|주세요)?$').test(line))
    return found[0]+' '+found[1]+' 대 '+found[2]+' '+found[3]+' 예약';
  if(!found.length||(/교체|대신|예약/.test(line)&&found.length<2))fail(identity);
  if(/해줘.+|해주세요.+|부탁해.+|(?:지각|도착|휴식|복귀|교체|등록|예약)하고(?!싶)|(?:지각|도착|휴식|복귀|교체|등록|예약).*(?:지각|도착|휴식|복귀|교체|예약)/.test(line))fail(single);
  if(team&&/예약/.test(s))fail('같은 편 두 명 또는 청팀 두 명 대 홍팀 두 명을 지정하세요.');
  const err=new Error(team?'경기 번호와 이름을 확인해 주세요. 예시처럼 한 가지씩 입력해 주세요.':'이름과 요청을 확인해 주세요. 예약할 두 사람 또는 네 사람을 차례로 입력해 주세요.');
  err.code='unsupported';throw err;
}
// A delay followed by a request for a replacement is reviewed in two steps.
// Keep the incoming player, never a pre-approved match or a write operation.
function lateCover(text,names){
  if(typeof text!=='string'||text.length>180)return null;
  const s=plain(text).replace(/[.!。]$/,'');
  const m=s.match(/^([가-힣]{2,4}?)(?:님)?(?:이|가|은|는)?(?:오늘)?(?:좀)?(?:늦는대|늦는다고|늦어서|늦어|늦어요|늦을거래|지각이야|지각인데|지각한대|지각처리하고|지각)[.,!，。]*(?:그사람|그선수|그분)?(?:대신|대타로|자리에)?([가-힣]{2,4}?)(?:님)?(?:으로|로|을|를|이|가)?(?:대신|대타로)?(?:좀)?(?:넣어|바꿔|교체해|출전시켜|투입해|뛰게해)(?:줘|주세요|줄래|줄래요)[?？]?$/);
  if(!m)return null;
  const resolve=key=>names.filter(n=>typeof n==='string'&&plain(n)===key);
  const out=resolve(m[1]),incoming=resolve(m[2]);
  if(out.length!==1||incoming.length!==1||out[0]===incoming[0])return null;
  if(names.some(n=>n&&[m[1],m[2]].some(q=>['이','가','은','는','을','를','로','님'].some(end=>plain(n)===q+end&&s.includes(q+end)))))return null;
  return {out:out[0],incoming:incoming[0]};
}
// Resolve complete names before removing spoken particles. If two parses fit
// (e.g. a short name and a longer name ending in 이), neither is safe.
function nameAliases(roster){
  const aliases=new Map();
  for(const name of roster){
    if(typeof name!=='string')continue;
    const k=plain(name);
    if(!/^[가-힣a-z0-9]{2,20}$/.test(k))continue;
    for(const a of /^[가-힣]{3}$/.test(k)?[k,k.slice(1)]:[k]){
      aliases.set(a,aliases.has(a)?null:name);
    }
  }
  return aliases;
}
function finishNames(subject,roster){
  const aliases=nameAliases(roster);
  const results=[];
  const suffix=/^(?:선수님|선수|님)?(?:이네|네|이)?(?:팀|조|쪽)?(?:이|가|은|는|의|께서)?(?:지금|현재)?(?:(?:경기|게임|운동)?(?:진행중인?|진행하는|진행하고있는|중인|하는|하고있는|뛰는|뛰고있는|치는|치고있는|있는|들어간|참여중인|참가한|포함된))?(?:코트|대진|경기|게임)?(?:중인|중)?(?:에서|의|는|은)?$/;
  function read(rest,chosen){
    if(chosen.length===4)return;
    for(let i=2;i<=Math.min(rest.length,20);i++){
      const token=rest.slice(0,i);
      if(!aliases.has(token))continue;
      const tail=rest.slice(i),row=chosen.concat(aliases.get(token));
      if(suffix.test(tail))results.push(row);
      if(results.length>1)fail(identity);
      const joint=tail.match(/^(?:님|선수님|선수)?(?:이랑|하고|랑|와|과|,|，|·|\/|대|vs)/);
      if(joint)read(tail.slice(joint[0].length),row);
      if(tail.length>=2)read(tail,row);
    }
  }
  read(subject,[]);
  if(!results.length)fail('진행 중인 선수 이름이나 코트 번호를 확인하세요.');
  const hits=results[0];
  if(hits.includes(null)||new Set(hits).size!==hits.length)fail(identity);
  return hits;
}
// A name identifies a game, never the winning side. Recheck both the printed
// names and (for free play) the actual player IDs when confirming a change.
function finishMatch(matches,names,court,players){
  let chosen;
  for(const n of names){
    const key=plain(n);
    const found=matches.filter(m=>[...(m.t1||[]),...(m.t2||[])].some(x=>typeof x==='string'&&plain(x)===key));
    if(!found.length)fail(n+' 님은 현재 진행 중인 경기에 없습니다.');
    if(found.length!==1)fail('진행 경기가 겹칩니다. 코트 번호로 확인하세요.');
    const m=found[0],slots=[...(m.t1||[]),...(m.t2||[])];
    if(chosen&&chosen!==m)fail('서로 다른 코트의 선수입니다. 한 경기만 입력하세요.');
    if(!Number.isSafeInteger(Number(m.court))||Number(m.court)<1||court&&Number(m.court)!==court)
      fail('선수와 코트가 일치하지 않습니다. 진행 경기를 확인하세요.');
    if(slots.length!==4||slots.some(x=>typeof x!=='string'||!plain(x))||new Set(slots.map(plain)).size!==4)fail(identity);
    if(players){
      const ids=[...(m.t1Ids||[]),...(m.t2Ids||[])];
      const rows=players.filter(p=>p.name===n),id=rows[0]?.id;
      if(!id||rows.length!==1||rows[0].status!=='playing'||rows[0].currentMatchId&&rows[0].currentMatchId!==m.id||
         ids.length!==4||ids[slots.map(plain).indexOf(key)]!==id||!m.playerIds?.includes(id)||
         matches.filter(g=>g.playerIds?.includes(id)).length!==1)fail('현재 출전 선수와 코트 배정을 다시 확인하세요.');
    }
    chosen=m;
  }
  if(!chosen||matches.filter(m=>Number(m.court)===Number(chosen.court)).length!==1)
    fail('코트 배정이 겹칩니다. 현재 대진을 확인하세요.');
  return chosen;
}
// A player can be named before a court or without a number. Do not
// consume a queue rank, a future round, or only part of a longer request.
// Only consume a complete, unconditional same-side request. A time, court,
// opponent or other condition belongs to the full sentence interpreter.
function partnerRequest(text,roster,mode='daily'){
  if(typeof text!=='string'||text.length>180||/[\r\n#@:]/.test(text))return null;
  const s=plain(text).replace(/[.!。]+$/,'').replace(/^(?:저기요|부탁인데|지금|자,)/,'');
  if(!/예약|파트너|페어|같은팀|같은편|한팀|한조|같이/.test(s))return null;
  const aliases=nameAliases(roster);
  const keys=[...aliases.keys()].filter(k=>s.includes(k)).sort((a,b)=>b.length-a.length);
  if(!keys.length)return null;
  const names=[];
  const line=s.replace(new RegExp(keys.join('|'),'g'),k=>{
    const ambiguous=keys.some(a=>a!==k&&k.startsWith(a)&&/^(이|가|을|를|은|는|님|선수|로)$/.test(k.slice(a.length)));
    names.push(ambiguous?null:aliases.get(k));
    return '@';
  });
  if(names.length!==2)return null;
  const pair='@'+tag+'(?:이랑|랑|와|과|하고|,|，|/|·|&|[+])?@'+tag+'(?:둘이|두명|두사람이?)?(?:좀)?';
  const side='(?:같은편|같은팀|파트너|페어|한팀|한조)(?:으로|로)?';
  const verb='(?:예약(?:잡아)?|묶어|잡아|넣어|배정|신청|접수|편성|만들어|해)';
  const end='(?:좀)?(?:해줘|해주세요|해주라|해줄래|부탁해|부탁해요|줘|주세요|요|해)?';
  const action='(?:예약(?:잡아)?|'+side+'(?:(?:한게임|한판)?'+verb+')?|같이(?:뛰게|치게|예약))';
  const conversational=mode==='team'&&new RegExp('^'+pair+'(?:같이|같은편으로|같은팀으로|한팀으로)(?:한번|한게임|한판)?(?:뛸|칠|운동할)수있게(?:한번)?(?:붙여|잡아|해|예약해|편성해)(?:줘|주세요|줄래|줄수있어|줄수있어요)$').test(line);
  if(!conversational&&!new RegExp('^(?:'+pair+action+end+'|(?:파트너)?예약'+pair+')$').test(line))return null;
  if(names.some(n=>!n)||names[0]===names[1])fail('서로 다른 두 선수의 성과 이름을 확인하세요.');
  return {action:'partner',names};
}
function playerOperation(s,roster,place){
  if(!/교체|바꾸|바꿔|변경|대신|대타|빼고|자리에|투입|상태|휴식|쉬|쉴|대기|출전|복귀|조퇴|운동|퇴장|귀가|오늘|종료|먼저|맞교환|교환|뛰게|참가중|참가가능|→|->|↔|빠지고/.test(s)||
     /예약|대진재|순위|라운드|다음경기|다음게임|나중|하지마|말고|아니|그리고|지금말고/.test(s)||
     /취소/.test(s)&&!/(?:휴식|쉬는거)취소(?:해줘|해주세요)?$/.test(s))return null;
  const aliases=nameAliases(roster);
  const keys=[...aliases.keys()].filter(k=>s.includes(k)).sort((a,b)=>b.length-a.length);
  if(!keys.length)return null;
  const found=[];
  let line=s.replace(new RegExp(keys.join('|'),'g'),k=>{
    found.push(keys.some(a=>a!==k&&k.startsWith(a)&&/^(이|가|을|를|은|는|님|선수|로)$/.test(k.slice(a.length)))?null:aliases.get(k));
    return '@';
  });
  if(!found.length||found.length>2)return null;
  const live='(?:진행중(?:인)?|진행하고있는|뛰고있는|치는|치고있는|하고있는|뛰는|있는|들어간)';
  const game='(?:경기|게임|겜|시합|코트|대진)';
  const where='(?:(?:지금|현재|이번)?(?:'+live+game+'|'+game+live+'|'+live+'|'+game+')(?:중인데|인데|중인|중|에서|에|의|는|은)?(?:선수)?)';
  line=line.replace(/^(?:현재|지금)?(?:선수)?(?=@)/,'').replace(new RegExp('^'+where+'(?=@|'+place+')'),'');
  const courtToken=line.match(new RegExp('^'+place+'|^@'+tag+place));
  let court=0;
  if(courtToken){
    court=number(courtToken[1]||courtToken[2],99);
    line=(courtToken[0].startsWith('@')?'@':'')+line.slice(courtToken[0].length);
  }
  line=line.replace(new RegExp('^'+where+'(?=@)'),'').replace(/^선수(?=@)/,'');
  const explicit=!!court||/진행중|진행하고|경기중|게임중|경기에서|게임에서|코트|뛰는|뛰고|치고|치는|들어간/.test(s);
  const request=(action,extra={})=>{
    if(found.some(n=>!n||!/^[가-힣a-zA-Z0-9]{2,20}$/.test(n))||new Set(found).size!==found.length)fail(identity);
    return {action,names:found,court,explicit,...extra};
  };
  const ask='(?:좀)?(?:해|해줘|해주세요|해주라|해줄래|해줄래요|시켜|시켜줘|시켜주세요|부탁해|부탁해요|줘|주세요|요)?';
  const lead='@(?:님|선수님|선수)?(?:이가|이를|이는|이(?!번)|가|은|는|을|를|한테|께서)?(?:좀)?';
  const change='(?:선수)?(?:교체|맞교환|교환|변경|바꿔|바꾸기|바꿔주기|대타|대체|투입|넣어|입장|뛰게|출전|들어가게|들어가|들어와)';
  const sub=courtTerms(line).replace(new RegExp('^('+lead+')'+where+'(?=대신|자리에|빼고|교체|선수교체|바꿔|@)'),'$1');
  if(found.length===2){
    const directed='(?:교체(?:해줘|해주세요)?[,，]?|대신에?|빼고(?:대신)?|빠지고|자리에|대타(?:로)?|에서|→|->)';
    const both='(?:이랑|랑|와|과|하고|,|，|/|↔|·)?';
    const next='@'+tag+'(?:으로|로)?(?:좀)?';
    if(new RegExp('^'+lead+directed+next+'(?:'+change+')?'+ask+'$').test(sub)||
       new RegExp('^'+lead+'@'+tag+'(?:으로|로)(?:'+change+')?'+ask+'$').test(sub))
      return request('swap');
    if(new RegExp('^(?:선수)?(?:교체|맞교환|교환)?'+lead+both+next+'(?:서로)?(?:자리)?'+change+ask+'$').test(sub)||
       new RegExp('^(?:선수)?(?:교체|맞교환|교환)'+lead+both+next+'$').test(sub)||
       new RegExp('^'+lead+'↔'+next+'$').test(sub))
      return request('swap',{mutual:true});
    return null;
  }
  if(new RegExp('^(?:'+lead+'(?:선수)?(?:교체|바꿔|대타|교체하기)|(?:선수)?교체'+lead+')'+ask+'$').test(sub))
    return request('swap');
  const after='(?:이번|지금|현재|진행중인)?(?:경기|게임|겜|판|시합)?(?:가|이)?(?:끝나고|끝나면|끝난후에?|마치고|종료후에?|후에?)';
  const body=line.replace(new RegExp('^'+lead),'');
  if(body===line)return null;
  const delayed=body.match(new RegExp('^'+after));
  const rest=delayed?body.slice(delayed[0].length):body.replace(new RegExp('^'+where+'(?=상태|휴식|잠깐|쉬게|조퇴|복귀|운동종료)'),'');
  const stem=rest.replace(/^(?:지금|이제|일단)?(?:선수)?(?:상태(?:를|는|변경)?)?(?:잠깐|잠시|좀)?/,'');
  const is=word=>new RegExp('^(?:'+word+')(?:상태)?(?:으로|로)?(?:좀)?(?:변경|바꿔|바꾸기|처리|전환|설정|돌려|넣어|보내|등록)?'+ask+'$').test(stem);
  if(is('휴식(?:중)?|쉬는중|쉬게|쉴게|쉴래|쉰대|쉬는걸로|쉬도록|쉬어|쉬기|쉬어야해|쉬고싶대|휴식하고싶대|쉬고싶어'))return request('status',{state:'rest',after:!!delayed});
  if(is('(?:다시)?(?:대기(?:중)?|복귀|출전가능|대기복귀|운동복귀|경기복귀|뛰게|참가중|참가가능)|휴식(?:해제|취소|끝|종료|풀어)|쉬는거취소|대기명단'))return request('status',{state:'wait',after:!!delayed});
  if(is('조퇴|귀가|퇴장|먼저(?:갈게|갔어|간대)|(?:오늘)?운동(?:을|이|은)?(?:종료|끝(?:났어|났어요|났습니다)?|마감)|오늘(?:은)?(?:여기까지|종료|끝)')||
    (delayed||rest.includes('상태')||/^종료로(?:변경|바꿔|전환)/.test(stem))&&is('종료|끝'))return request('status',{state:'done',after:!!delayed});
  if(/^(?:선수)?상태$/.test(rest)||new RegExp('^(?:선수)?상태(?:를)?(?:좀)?(?:바꿔|변경|바꾸기|전환|설정)'+ask+'$').test(rest))
    return request('status',{state:''});
  return null;
}
// Bind mutual wording only when a single direction is clear. Never silently
// reverse a directed instruction or pick between two different games.
function playerTarget(active,request,players){
  let [out,incoming]=request.names;
  const present=n=>active.some(m=>[...m.t1,...m.t2].includes(n));
  if(request.mutual&&incoming&&!present(out)&&present(incoming))[out,incoming]=[incoming,out];
  const match=request.explicit||request.after||present(out)?finishMatch(active,[out],request.court,players):null;
  return {out,incoming,match};
}
function playerReply(text,request,items,roster){
  if(!text||/[?？\r\n@#]|말고|아니/.test(text)||/취소/.test(text)&&!/^휴식취소$/.test(plain(text)))return -1;
  const line=plain(text).replace(/[.!。]+$/,'');
  if(request.action==='status'){
    if([...nameAliases(roster).keys()].some(n=>line.includes(n)))return -1;
    const action=operation(request.names[0]+' 상태를 '+line,'daily',roster);
    if(action?.action==='status'&&action.state){
      const i=items.findIndex(row=>row.state===action.state);
      if(i<0)fail('현재 선택할 수 없는 상태입니다. 선수 상태를 확인하세요.');
      return i;
    }
  }else if(request.action==='swap'){
    if(items.some(row=>row.matchNum)){
      const match=line.match(/^([1-9]\d{0,2})번(?:경기|게임)?(?:으로|로|에서)?(?:해줘|해주세요)?$/);
      if(match){
        const i=items.findIndex(row=>row.matchNum===Number(match[1]));
        if(i<0)fail('표시된 경기 번호를 선택하세요.');
        return i;
      }
    }
    const rank=line.match(/^([1-9]\d?)순위(?:로|에서)?$/);
    if(rank&&items.some(row=>row.type==='queueSwap')){
      const i=items.findIndex(row=>row.rank===Number(rank[1]));
      if(i<0)fail('선택할 수 있는 대기 순위를 확인하세요.');
      return i;
    }
    const keys=nameAliases(roster);
    const aliases=[...keys.keys()].filter(k=>line.startsWith(k)&&/^(?:님|선수)?(?:으로|로)?(?:교체|넣어)?(?:해줘|줘|해주세요)?$/.test(line.slice(k.length)));
    if(aliases.length>1)fail(identity);
    const alias=aliases[0];
    if(keys.has(alias)){
      const name=keys.get(alias);
      if(!name)fail(identity);
      if(items.filter(row=>row.incoming===name).length>1)fail('교체할 경기를 번호로 골라 주세요.');
      const i=items.findIndex(row=>row.incoming===name);
      if(i<0)fail('현재 교체할 수 없는 선수입니다. 출전 상태를 확인하세요.');
      return i;
    }
  }
  return choiceIndex(text,items.map(()=>({names:[]})));
}
// Shared by both desks. Resolve words only. The caller must still bind the
// target to the visible game, check authority and get explicit confirmation.
function operation(text,mode,names=[]){
  if(typeof text!=='string'||text.length>180||/[\r\n#@:]/.test(text))return null;
  const s=plain(text).replace(/[.!。]+$/,'').replace(/^(?:저기요|부탁인데|지금|자,)/,'')
    .replace(/^(?:방금|아까|기존에)?예약(?:해둔|했던|한|해놓은)(?:거|것|걸|내용|게임|대진)(?:를|을)?(?=좀?취소)/,'예약')
    .replace(/^첫번째코트/,'1코트').replace(/^두번째코트/,'2코트')
    .replace(/^(?:일|한|첫)번(째)?코트/,'1코트')
    .replace(/^(?:코트)([1-9]\d?)(?:번)?(?=경기|게임|종료|완료|끝)/,'$1코트');
  if(!s)return null;
  if(/(?:어떻게|언제|누가|누구|뭐야|알려|어느|가능(?!으로|상태)|확인해)|[?？]|(?:됐|했|끝났|맞)(?:니|나|나요|어봐|는지|냐|을까)$/.test(s))return null;
  const finish='(?:경기|게임|겜|시합)?(?:을|를)?(?:좀)?(?:종료(?:처리|됐어|됐어요)?|완료(?:처리)?|마무리|끝(?:났(?:어|어요|습니다|다|음)|내|내줘|내주세요)?)(?:해|해줘|해주세요|해주라|해줄래|해줄래요|시켜줘|부탁해|부탁해요|요)?';
  const place='(?:제)?'+target+'(?:번(?:째)?)?코트(?:의|에서|는|은|에)?';
  if(mode==='team'){
    const won=s.match(new RegExp('^'+place+'(?:경기|게임)?(?:종료[,，]?)?(청|홍)(?:팀)?(?:이|가)?(?:승리?|이겼어|이겼어요|이김)(?:으로|로)?(?:종료|끝|처리)?(?:해줘|해주세요)?$'));
    if(won)return {action:'winner',court:number(won[1],99),team:won[2]};
  }
  const handoff='(하고다음(?:대진|경기|게임)(?:을|를)?(?:바로)?(?:입장|시작|투입|넣어)(?:해)?(?:줘|주세요)?)?';
  const end=s.match(new RegExp('^(?:지금|현재|진행중인)?(?:'+place+')?'+finish+handoff+'$'));
  if(end&&!end[1]&&!/^(?:현재|진행중인)?(?:경기|게임|겜|시합)/.test(s))fail('종료할 코트를 알려 주세요. 예) 2코트 종료');
  if(end)return {action:'finish',court:end[1]?number(end[1],99):0,handoff:!!end[2]};
  const pair=partnerRequest(text,names,mode);
  if(pair)return pair;
  if(mode==='team'){
    // A printed match number is not a court number or a list position.
    const slot=s.match(/^(?:([1-9]\d{0,2})번(?:경기|게임)?|다음(?:라운드|경기|게임|대진))(?:에서|에)?(.+)$/);
    if(slot){
      const swap=playerOperation(slot[2],names,place);
      if(swap?.action==='swap'&&!swap.explicit)
        return {...swap,matchNum:Number(slot[1]||0),nextRound:!slot[1]};
    }
  }
  if(mode==='daily'){
    const queued=s.match(/^(?:([1-9]\d?)순위(?:대기)?|대기(?:중인)?(?:대진|게임|경기))(?:에서|에)?(.+)$/);
    if(queued){
      const swap=playerOperation(queued[2],names,place);
      if(swap?.action==='swap'&&swap.names.length===2&&!swap.explicit)
        return {...swap,queueOnly:true,rank:Number(queued[1]||0)};
    }
  }
  const player=playerOperation(s,names,place);
  if(player)return player;
  const named=s.match(new RegExp('^(?:지금|현재)?(?:진행중인?(?:경기|게임|코트|겜)?(?:에서|중)?(?:선수)?)?(?:'+place+')?(.+?)'+finish+handoff+'$'));
  if(named&&!/휴식|대기|예약|보류|지각|등록|교체|승리|이겼|입장대기|마감|일시정지/.test(named[2])){
    const subject=named[2];
    if(/말고|아니|취소|빼고|제외|하지|다음|나중|전체|전부|모든/.test(subject))fail(single);
    const who=finishNames(subject,names);
    return {action:'finish',names:who,court:named[1]?number(named[1],99):0,handoff:!!named[3]};
  }
  const cancel=s.match(/^(.*?)(?:예약(?:한대진|건|신청)?|파트너접수|파트너신청)(?:을|를|좀)?(?:좀)?(?:취소|해제|삭제|풀어|지워)(?:해|해줘|해주세요|해줄래|해줄래요|부탁해|부탁해요|줘|주세요|요)?$/);
  if(cancel){
    let what=cancel[1].replace(/^(?:기존에?잡(?:아둔|은|아놓은)|기존의?|기존에한|아까잡(?:은|아둔)|아까한|아까|지금있는|앞서한|방금한|방금|그|이)(?=$)/,'');
    const rank=what.match(new RegExp('^(?:대기)?'+target+'(순위|번)(?:대진|경기|게임)?$'));
    if(rank){
      if(mode==='team'&&rank[2]!=='번'||mode==='daily'&&rank[2]!=='순위')fail(mode==='team'?'예약한 경기 번호를 입력하세요.':'대기 순위를 입력하세요. 예) 2순위 예약 취소');
      return {action:'unbook',rank:number(rank[1],999),names:[]};
    }
    if(!what)return {action:'unbook',names:[]};
    if(/전부|모두|전체|한꺼번|취소|말고|하지|아니|다음|제외|빼고|만$|그리고/.test(what))fail('취소할 예약 한 건을 지정하세요. “예약 취소”를 입력하면 선택할 수 있어요.');
    // Only exact, unique members can narrow a destructive selection.
    const found=[],aliases=new Map();
    for(const name of names){
      const full=plain(name);
      if(!/^[가-힣a-z0-9]{2,20}$/.test(full))continue;
      for(const key of /^[가-힣]{3}$/.test(full)?[full,full.slice(1)]:[full]){
        if(what.includes(key))aliases.set(key,aliases.has(key)?null:name);
      }
    }
    const keys=[...aliases.keys()].sort((a,b)=>b.length-a.length);
    if(keys.length)what=what.replace(new RegExp(keys.join('|'),'g'),k=>{
      if(!aliases.get(k))fail(identity);
      found.push(aliases.get(k));
      return '@';
    });
    if(found.length&&new Set(found).size===found.length&&/^@(?:님|선수)?(?:(?:이랑|랑|와|과|하고|대|vs|,|·)?@(?:님|선수)?){0,3}(?:의|둘|같은편|파트너)?$/.test(what))return {action:'unbook',names:found};
    fail('예약한 선수의 이름을 확인하세요. “예약 취소”로 목록에서 고를 수 있어요.');
  }
  if(mode==='daily'){
    const move=s.match(new RegExp('^(?:대기)?'+target+'순위(?:대진|경기|게임)?(?:를|을)?(?:한칸)?(앞으로|뒤로|위로|아래로|올려|내려|보류|일시정지|잠깐멈춰|재개|재시작|입장|투입)(?:옮겨|보내|이동)?(?:해)?(?:줘|주세요)?$'));
    if(move)return {action:/앞|위|올려/.test(move[2])?'up':/뒤|아래|내려/.test(move[2])?'down':/재/.test(move[2])?'resume':/입장|투입/.test(move[2])?'enter':'hold',rank:number(move[1],99)};
  }
  // No partial execution of a compound, negative or deferred request.
  if(/(?:예약|파트너접수).*(?:취소|해제|삭제|풀어|지워)|취소.*예약|코트.*(?:종료|끝내|끝났|마무리)|코트(?:경기|게임)?취소/.test(s))
    fail('경기를 끝내려면 “2코트 종료”, 예약을 취소하려면 “예약 취소”처럼 한 가지씩 입력하세요. 변경된 내용은 없습니다.');
  return null;
}
// A follow-up may select only one of the choices we just displayed.
// It is never itself a confirmation and its index is not a court or match ID.
function choiceIndex(text,rows){
  if(!text||/[\r\n?？]/.test(text))return -1;
  const s=plain(text).replace(/[.!。]+$/,'');
  // Team bookings have both a row and a match number. Never silently
  // interpret a bare number as the other booking when both are valid.
  if(rows.length && rows.every(row=>Number.isSafeInteger(row.matchNum))){
    const named=s.match(new RegExp('^'+target+'번(경기|게임)?(?:을|를|으로|로)?(?:예약)?(?:취소|선택)?$'));
    if(named){
      const n=number(named[1],999),i=rows.findIndex(row=>row.matchNum===n);
      if(!named[2]&&!s.includes('예약')&&i>=0&&n<=rows.length&&n-1!==i)
        fail('번호가 겹칩니다. “'+n+'번 경기 예약 취소” 또는 “목록 '+n+'번”으로 구분해 주세요.');
      if(i>=0)return i;
      if(named[2])fail('선택한 예약에 해당 경기 번호가 없습니다.');
    }
  }
  const index=s.replace(/^첫번째/,'1번째').match(new RegExp('^(?:목록)?'+target+'(?:번|번째|번째꺼|번째거|번째걸)(?:으로|로|선택|취소)?$'));
  if(index){
    const i=number(index[1],99)-1;
    if(i>=rows.length)fail('목록 번호를 다시 확인하세요.');
    return i;
  }
  if(!/^[가-힣a-z0-9]{2,20}(?:님)?(?:거|꺼|걸|선수|쪽|팀)?$/.test(s))return -1;
  const hits=[];
  rows.forEach(({names},i)=>{
    if(names.some(n=>[plain(n),...(/^[가-힣]{3}$/.test(n)?[n.slice(1)]:[])].some(alias=>
      ['','님','거','꺼','걸','님거','선수','쪽','팀'].some(t=>alias+t===s))))hits.push(i);
  });
  if(hits.length>1)fail('해당 선수가 속한 예약이 여러 건입니다. 목록 번호로 골라 주세요.');
  return hits[0]??-1;
}
const api={joinRequest,interpret,number,lateCover,partnerRequest,dailyPair:partnerRequest,operation,choiceIndex,finishMatch,playerTarget,playerReply};
if(typeof module==='object'&&module.exports)module.exports=api;
else root.VoiceIntents=api;
})(typeof window==='undefined'?globalThis:window);
