// Convert an unambiguous reference into a draft. The desk still validates
// permissions, the lineup and the explicit confirmation before submission.
(function(root){
'use strict';
const fail=message=>{throw Error(message);};
const key=s=>typeof s==='string'?s.normalize('NFC').replace(/\s/g,'').toLowerCase():'';
const positive=n=>/^[1-9][0-9]{0,2}$/.test(String(n));
const ambiguous='선수 이름이 겹칩니다. 성을 포함한 이름이나 코트 번호와 승리 팀을 입력하세요.';
const missing='현재 라운드에서 진행 중인 경기를 찾지 못했습니다. 코트와 선수 이름을 확인하세요.';
const clarify='한 경기의 결과만 입력하세요. 예) 1코트 청팀 승';
const location=/^(?:제)?([1-9]\d{0,2})(번코트|코트|번경기|번게임|번)(?:에서의|에서|의|에)?/;
const victory=/(?:승리(?:했(?:어(?:요)?|다|습니다|음|네(?:요)?))?|승|이김|이겼어(?:요)?|이겼다|이겼습니다|이겼네(?:요)?|이겼음)(?:이야|이요|이에요|입니다|으로|로)?(?:처리|등록|입력|기록)?(?:해줘|해주세요|줘|주세요)?$/;
const team=/^(청|홍)(?:팀)?(?:이|가|은|는)?$/;
const playerTag=/^(?:선수님|선수|님)?(?:(?:이네|네)?(?:팀|쪽|조)|이네|네)?(?:이가|이|가|은|는|께서)?$/;
function dictionary(names){
  const map=new Map();
  for(const name of names){
    const k=key(name);
    if(!/^[가-힣a-z][가-힣a-z0-9]{1,19}$/.test(k))continue;
    for(const alias of [k,...(/^[가-힣]{3}$/.test(k)?[k.slice(1)]:[])]){
      if(!map.has(alias))map.set(alias,[]);
      map.get(alias).push(name);
    }
  }
  // Consider every possible boundary. A particle may also end a real name.
  return (s,tag=playerTag)=>{
    const found=[];
    for(let i=2;i<=Math.min(20,s.length);i++){
      if(!tag.test(s.slice(i)))continue;
      const hits=map.get(s.slice(0,i));
      if(hits)found.push(...hits);
    }
    return found;
  };
}
function players(subject,find){
  const options=find(subject).map(name=>[name]);
  for(let i=2;i<=subject.length-2;i++){
    const first=find(subject.slice(0,i),/^(?:님|선수|선수님)?$/);
    if(!first.length)continue;
    const rest=subject.slice(i);
    const joint=rest.match(/^(이랑|하고|랑|와|과|·|,|，|\/)/);
    for(const tail of joint?[rest,rest.slice(joint[0].length)]:[rest]){
      const second=find(tail);
      if(!second.length)continue;
      if(first.length!==1||second.length!==1)fail(ambiguous);
      options.push([first[0],second[0]]);
    }
  }
  if(!options.length)fail('승리한 선수의 이름을 확인하세요. 예) 김하늘 승');
  if(options.length!==1||new Set(options[0]).size!==options[0].length)fail(ambiguous);
  return options[0];
}
function replacePair(body,find){
  const action=body.match(/(?:교체|바꿔|넣어|투입|출전시켜)(?:해)?(?:줘|주세요|줄래)?$/);
  if(!action)fail('교체할 선수를 순서대로 입력하세요. 예) 1코트 김하늘 대신 이민수 교체');
  const pair=body.slice(0,action.index).match(/^(.+?)(대신에?|자리에|빼고|대타로|을|를|→)(.+)$/);
  if(!pair||(/^[을를]$/.test(pair[2])&&!/로$/.test(pair[3])))fail('빠질 선수와 대신 뛸 선수를 확인하세요.');
  const out=find(pair[1],/^(?:님|선수|선수님)?(?:이|이를|을|를)?$/);
  const incoming=find(pair[3],/^(?:님|선수|선수님)?(?:이|이를|을|를|으로|로)?$/);
  if(!out.length||!incoming.length)fail('빠질 선수와 대신 뛸 선수의 이름을 확인하세요.');
  if(out.length!==1||incoming.length!==1||out[0]===incoming[0])fail(ambiguous);
  return [out[0],incoming[0]];
}
function sides(m){return [...m.t1,...m.t2].map(key);}
function resolve(text,{matches=[],currentRound,names=[]}={}){
  const s=key(text).replace(/[.!。]$/,'');
  const loc=s.match(location),court=loc?.[2].endsWith('코트');
  const body=s.slice(loc?.[0].length||0);
  // Existing numbered team wins and their explicit corrections stay on the
  // original route, including corrections of already completed matches.
  const numbered=s.match(/^(?:다음라운드|이번라운드)?(?:제)?(?:[1-9]\d{0,2}|[일이삼사오육칠팔구십백한두세네다섯여일곱덟아홉열스물서른마흔쉰예순일흔든아흔]{1,6})번(?:째)?(?:경기|게임)?(?:에서|에|의|는|은)?(.+)$/);
  if(!court&&numbered&&/^[청홍](?:팀)?(?:이|가)?(?:승리?|이겼어요?|이김)(?:이야|이에요|으로|로)?(?:결과를?)?(?:정정|수정|바꿔|변경|등록|기록|입력|처리|넣어)?(?:해)?(?:줘|주세요|주라|줄래요?)?$/.test(numbered[1].replace(/[.,，。!]/g,'')))return '';
  const swap=court&&/교체|대신|대타로|자리에|바꿔|넣어|투입|→/.test(body);
  const end=body.match(victory);
  // Do not treat a name such as 홍승희 as a result in an attendance request.
  const mentionsResult=/(?:이겼|이기지|이긴게|이긴거|이긴건|이김(?:정정|수정|취소|아니|아님|[?？])|승(?:리)?(?:으로|로)?(?:정정|수정|취소|말고|아니|아님|안|하지|맞아|그리고|처리|입력|기록|해줘|[,.，。!？?]))/.test(body);
  if(!swap&&!end&&!mentionsResult&&!/(?:승리?|이김)\s+(?:\d+|그리고|하고|[,.，。!？?])/.test(text))return '';
  if(s.length>180||/[\r\n?？]/.test(text)||/말고|하지마|하지말|아니|아닌|아님|그리고|지않|금지|취소|말아|못이겼|안이겼|승리?하고/.test(body))fail(clarify);
  if(/정정|수정/.test(body))fail('결과 정정은 경기 번호와 팀을 입력하세요. 예) 3번 청팀 승 정정');
  if(!positive(currentRound)||!Array.isArray(matches)||!Array.isArray(names))fail(missing);
  const open=matches.filter(m=>m&&Number(m.round)===Number(currentRound)&&!m.win&&!m.voided&&!m.waiting&&
    !['waiting','queued','pending','finished','void','대기','종료'].includes(m.status));
  let candidates=open;
  if(loc)candidates=open.filter(m=>Number(court?m.court:m.num)===Number(loc[1]));
  if(!candidates.length)fail(missing);
  if(loc&&candidates.length!==1)fail('한 코트에 진행 중인 경기가 여러 개입니다. 경기 번호를 입력하세요.');
  for(const m of candidates)if(!Array.isArray(m.t1)||!Array.isArray(m.t2))fail(missing);
  const find=dictionary(names);
  let side,pair;
  if(swap){
    pair=replacePair(body,find);
    if(!sides(candidates[0]).includes(key(pair[0])))fail('해당 코트에서 빠질 선수를 다시 확인하세요.');
    if(open.some(m=>Array.isArray(m.t1)&&Array.isArray(m.t2)&&sides(m).includes(key(pair[1]))))fail('대신 뛸 선수가 이미 이번 라운드에 배정됐습니다.');
  }else{
    if(!end)fail(clarify);
    const subject=body.slice(0,end.index),color=subject.match(team);
    if(color){
      if(!loc)fail('어느 코트인지 함께 입력하세요. 예) 1코트 청팀 승');
      if(find(subject).length)fail(ambiguous);
      side=color[1];
    }else{
      const people=players(subject,find).map(key);
      const games=people.map(n=>candidates.filter(m=>sides(m).includes(n)));
      if(games.some(rows=>!rows.length))fail(missing);
      if(games.some(rows=>rows.length!==1))fail('여러 경기에서 같은 선수가 확인됩니다. 경기 번호와 팀을 입력하세요.');
      const m=games[0][0];
      if(games.some(rows=>rows[0]!==m))fail('서로 다른 경기의 선수입니다. 한 경기만 입력하세요.');
      const blue=m.t1.map(key),red=m.t2.map(key);
      if(people.every(n=>blue.includes(n)))side='청';
      else if(people.every(n=>red.includes(n)))side='홍';
      else fail('서로 다른 팀의 선수입니다. 승리한 팀의 선수만 입력하세요.');
      candidates=[m];
    }
  }
  const m=candidates[0],lineup=sides(m);
  if(!positive(m.num)||matches.filter(row=>Number(row?.num)===Number(m.num)).length!==1||
     m.t1.length!==2||m.t2.length!==2||new Set(lineup).size!==4||lineup.some(n=>!n))fail('해당 경기의 번호와 네 선수를 확인하세요.');
  if(lineup.some(n=>names.filter(v=>key(v)===n).length!==1))fail(ambiguous);
  return m.num+'번 '+(pair?pair[0]+' 대신 '+pair[1]+' 교체':side+'팀 승');
}
if(typeof module==='object'&&module.exports)module.exports={resolve};
else root.CourtResult={resolve};
})(typeof window!=='undefined'?window:globalThis);
