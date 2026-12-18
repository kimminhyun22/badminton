// Local court announcements. One gesture owns the entire two-pass utterance.
(function(){
  'use strict';
  function complete(m){
    return m&&!m.done&&!m.completed&&m.t1?.length===2&&m.t2?.length===2&&
      [...m.t1,...m.t2].every(n=>typeof n==='string'&&n.trim());
  }
  function line(m,rank,court=m.court){
    if(!complete(m))return '';
    const place=court?(m.round?m.round+'라운드 ':'')+court+'코트':rank+'번 대진';
    const names=m.t1.join(', ')+'. '+m.t2.join(', ')+'.';
    const again=court?court+'코트':place;
    return '다음 경기, '+place+', '+names+' '+again+', '+names;
  }
  function recent(at){const age=Date.now()-Number(at);return age>=0&&age<120000;}
  function daily(state,available){
    // An automatic handoff is already in the active list, no longer at queue[0].
    const handoffs=state.active.filter(m=>!m.restPass&&complete(m)&&m.court&&m.autoHandoffSourceMatchId&&recent(m.autoHandoffAt))
      .sort((a,b)=>b.autoHandoffAt-a.autoHandoffAt);
    const choices=handoffs.map(m=>({m,phrase:line(m)}));
    const queued=[];
    state.next.forEach((m,i)=>{
      if(m.restPass||!complete(m)||!available(m))return;
      const court=m.cueState==='free'&&Number(m.targetCourt);
      if(court&&state.active.some(p=>Number(p.court)===court))return;
      (court?choices:queued).push({m,phrase:line(m,i+1,court||0)});
    });
    return choices.concat(queued);
  }
  function team(b,ready,practice){
    const rows=b.next||[],active=b.active||[];
    const choices=rows.flatMap((m,i)=>ready(m)&&complete(m)?[{m,phrase:line(m,i+1)}]:[]);
    if(practice&&choices[0]?.m.round){
      const all=choices.filter(c=>c.m.round===choices[0].m.round);
      return [{phrase:all.map(c=>c.phrase).join(' ')}];
    }
    // On a round change, the new lineups have moved to the top of the board.
    if(recent(b.roundOpenedAt)&&!active.some(m=>m.done)){
      return active.filter(m=>m.callReady&&!m.restPass&&complete(m)).map(m=>({m,phrase:line(m)}));
    }
    const finished=active.filter(m=>m.done&&recent(m.winAt)).sort((a,b)=>b.winAt-a.winAt);
    if(finished.length){
      return finished.flatMap(p=>choices.filter(c=>c.m.court===p.court));
    }
    return choices;
  }
  function create(button,status){
    let active=null,preferred='',first='';
    const announced=new Set();
    // IDs disambiguate two consecutive games with identical names and court.
    const key=c=>JSON.stringify([c.m?.num,c.m?.id,c.m?.queueId,c.m?.startedAt,c.phrase]);
    const again=phrase=>phrase.replace(/다음 경기, (?:[0-9]+라운드 )?/g,'');
    const caption=button.textContent||'다음 호명';
    function stop(item=active,cancel=true){
      if(!item||item!==active)return;
      active=null;
      if(item.timer)clearTimeout(item.timer);
      if(!cancel)preferred='';
      if(cancel)try{window.speechSynthesis?.cancel();}catch{}
      try{if(item.session?.type===item.mode)item.session.type=item.before;}catch{}
      button.textContent=caption;
      button.setAttribute('aria-pressed','false');
      button.className='court-call';
    }
    function toggle(choice){
      const phrase=choice.phrase;
      const id=key(choice),replay=announced.has(id);
      if(active)return stop();
      const synth=window.speechSynthesis;
      const fail=()=>{status.textContent='음성 미지원 · 직접 호명해 주세요';};
      if(!phrase||!synth||!window.SpeechSynthesisUtterance)return fail();
      const item={phrase,id};
      try{
        const voice=new window.SpeechSynthesisUtterance(replay?again(phrase):phrase);
        voice.lang='ko-KR';voice.rate=.94;
        if(synth.getVoices){
          const local=synth.getVoices().filter(v=>/^ko([-_]KR)?$/i.test(v.lang)&&v.localService);
          if(!local.length){
            status.textContent='기기 한국어 음성을 확인하고 다시 눌러 주세요';
            return;
          }
          const score=v=>(/유나|yuna/i.test(v.name)?4:0)+(/premium|고품질|enhanced|향상/i.test(v.name)?2:0)+(v.default?1:0);
          voice.voice=local.sort((a,b)=>score(b)-score(a))[0];
        }
        active=item;
        preferred=id;
        announced.add(id);
        button.textContent='■ 중지';
        button.className='court-call calling';
        button.setAttribute('aria-pressed','true');
        // Ask the OS for temporary focus. We never change device or app volume.
        try{
          const session=navigator.audioSession;
          if(session&&['auto','ambient','playback'].includes(session.type)){
            item.before=session.type;
            session.type='transient-solo';
            if(session.type==='transient-solo'){item.mode=session.type;item.session=session;}
          }
        }catch{}
        voice.onend=()=>stop(item,false);
        voice.onerror=()=>{if(item===active){if(!replay)announced.delete(id);stop(item,false);fail();}};
        if(window.setTimeout)item.timer=window.setTimeout(()=>stop(item),Math.max(35000,phrase.length*500));
        synth.speak(voice);
      }catch{if(!replay)announced.delete(id);stop(item);fail();}
    }
    button.className='court-call';
    button.setAttribute('aria-pressed','false');
    try{window.speechSynthesis?.getVoices?.();}catch{}
    return {toggle,stop:()=>stop(),playing:()=>!!active,
      choose(choices,phrase){
        const lead=choices.length?key(choices[0]):'';
        if(first!==lead)preferred='';
        first=lead;
        return phrase?choices.find(c=>c.phrase===phrase):
          choices.find(c=>key(c)===preferred)||choices[0];
      },
      check(choices){
        const available=new Set(choices.map(key));
        if(active&&!available.has(active.id))stop();
        if(!available.has(preferred))preferred='';
        if(announced.size>150)for(const id of announced)if(!available.has(id))announced.delete(id);
      }};
  }
  globalThis.CourtCall={create,daily,team};
})();
