'use strict';

// Allocate one billable attempt *before* the API call. A timeout might already
// have been billed, so a reservation is never refunded or replayed.
// A 3,500 input + 180 output token estimate at Fast $2/$10 per million
// costs $0.0088 per call. The separate key budget may stop calls earlier.
const {createHash}=require('node:crypto');
const hash=parts=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const dayMs=86400000,windowMs=10000;
const count=n=>Number.isSafeInteger(n)&&n>0;
const stamp=n=>Number.isSafeInteger(n)&&n>=0;
const record=v=>v&&typeof v==='object'&&!Array.isArray(v);
function refuse(message='GPT 사용량을 확인하지 못했습니다. 직접 입력으로 진행해 주세요.'){
  throw Object.assign(Error(message),{code:'resource-exhausted'});
}
async function reserve(db,context,utterance,now=Date.now()){
  const {key,actor,revision}=context||{};
  if(!stamp(now)||now>8640000000000000-9*3600000||
     ![key,actor,revision,utterance].every(x=>typeof x==='string'&&x.trim()))refuse();
  const day=new Date(now+9*3600000).toISOString().slice(0,10);
  const game=hash([key]),who=hash([game,actor]);
  const normalized=utterance.normalize('NFC').toLowerCase().replace(/[\s.,!?。！？，·]+/g,'');
  if(!normalized)refuse();
  const id=hash([game,revision,normalized]);
  let saved,reason;
  try{
    // Outside live/. Guests and game participants cannot read, create or
    // reset counters. All organizers and devices compete on this one root.
    saved=await db.ref('voiceQuotaV1').transaction(old=>{
      reason=undefined;
      // Fail closed on malformed data. Null is normal on the initial cold read;
      // Firebase will rerun the callback if the server has a different value.
      if(old!==null&&(!record(old)||!/^\d{4}-\d{2}-\d{2}$/.test(old.day)||day<old.day||
         !count(old.today)||!count(old.month)||old.month<old.today||!record(old.games)||!record(old.recent)))return;
      const today=old?.day===day?old.today:0;
      const month=old?.day.slice(0,7)===day.slice(0,7)?old.month:0;
      const games={},recent={};
      // A standing D link can stay open for 30 days. Midnight resets the
      // daily budget, never the tally for a game spanning two dates.
      for(const [k,v] of Object.entries(old?.games||{})){
        if(!/^[0-9a-f]{64}$/.test(k)||!count(v?.count)||!stamp(v.at))return;
        if(now-v.at<=31*dayMs)games[k]=v;
      }
      let burst=0;
      for(const [k,v] of Object.entries(old?.recent||{})){
        if(![k,v?.game,v?.who].every(x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x))||!stamp(v.at))return;
        if(now-v.at>=windowMs)continue;
        recent[k]=v;
        if(v.game===game)burst++;
      }
      const used=games[game]?.count||0;
      if(recent[id])reason='같은 지시를 처리 중입니다. 먼저 결과를 확인하세요.';
      else if(used>=60)reason='이 경기의 GPT 사용 한도에 도달했습니다.';
      else if(month>=1000)reason='이번 달 GPT 사용 한도에 도달했습니다.';
      else if(today>=100)reason='오늘의 GPT 사용 한도에 도달했습니다.';
      else if(burst>=6||Object.values(recent).some(v=>v.who===who&&now-v.at<1000))
        reason='지시가 연달아 들어왔습니다. 잠시 후 다시 말씀하세요.';
      if(reason)return;
      games[game]={count:used+1,at:Math.max(games[game]?.at||0,now)};
      recent[id]={game,who,at:now};
      return {day,today:today+1,month:month+1,games,recent};
    },undefined,false);
  }catch{refuse();}
  if(saved?.committed!==true)refuse(reason);
}
module.exports={reserve};
