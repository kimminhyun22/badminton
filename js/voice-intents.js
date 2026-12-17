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
  if(team&&/예약/.test(s))fail('청홍전은 경기 번호와 교체할 두 선수 이름이 필요합니다.');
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
// Shared by both desks. Resolve words only. The caller must still bind the
// target to the visible game, check authority and get explicit confirmation.
function operation(text,mode,names=[]){
  if(typeof text!=='string'||text.length>180||/[\r\n#@/:]/.test(text))return null;
  const s=plain(text).replace(/[.!。]+$/,'').replace(/^(?:저기요|부탁인데|지금|자,)/,'')
    .replace(/^(?:방금|아까|기존에)?예약(?:해둔|했던|한|해놓은)(?:거|것|걸|내용|게임|대진)(?:를|을)?(?=좀?취소)/,'예약')
    .replace(/^첫번째코트/,'1코트').replace(/^두번째코트/,'2코트')
    .replace(/^(?:일|한|첫)번(째)?코트/,'1코트')
    .replace(/^(?:코트)([1-9]\d?)(?:번)?(?=경기|게임|종료|완료|끝)/,'$1코트');
  if(!s)return null;
  if(/(?:어떻게|언제|누가|누구|뭐야|알려|어느|가능|확인해)|[?？]|(?:됐|했|끝났|맞)(?:니|나|나요|어봐|는지|냐|을까)$/.test(s))return null;
  const finish='(?:경기|게임|겜|시합)?(?:을|를)?(?:좀)?(?:종료(?:처리|됐어|됐어요)?|완료(?:처리)?|마무리|끝(?:났(?:어|어요|습니다|다|음)|내|내줘|내주세요)?)(?:해|해줘|해주세요|해주라|해줄래|해줄래요|시켜줘|부탁해|부탁해요|요)?';
  const place='(?:제)?'+target+'(?:번(?:째)?)?코트(?:의|에서|는|은|에)?';
  if(mode==='team'){
    const won=s.match(new RegExp('^'+place+'(?:경기|게임)?(?:종료[,，]?)?(청|홍)(?:팀)?(?:이|가)?(?:승리?|이겼어|이겼어요|이김)(?:으로|로)?(?:종료|끝|처리)?(?:해줘|해주세요)?$'));
    if(won)return {action:'winner',court:number(won[1],99),team:won[2]};
  }
  const end=s.match(new RegExp('^(?:지금|현재|진행중인)?(?:'+place+')?'+finish+'(하고다음(?:대진|경기|게임)(?:을|를)?(?:바로)?(?:입장|시작|투입|넣어)(?:해)?(?:줘|주세요)?)?$'));
  if(end&&!end[1]&&!/^(?:현재|진행중인)?(?:경기|게임|겜|시합)/.test(s))fail('종료할 코트를 알려 주세요. 예) 2코트 종료');
  if(end)return {action:'finish',court:end[1]?number(end[1],99):0,handoff:!!end[2]};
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
const api={interpret,number,lateCover,operation,choiceIndex};
if(typeof module==='object'&&module.exports)module.exports=api;
else root.VoiceIntents=api;
})(typeof window==='undefined'?globalThis:window);
