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
    const names=m.t1.join('. ')+'.  '+m.t2.join('. ')+'.';
    const again=court?court+'코트':place;
    const close=court?' 해당 코트로 입장해 주세요.':' 출전 준비해 주세요.';
    return '다음 경기, '+place+', '+names+'  '+again+', '+names+close;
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
    const current=active.filter(m=>m.callReady&&!m.restPass&&complete(m));
    const order=items=>items.sort((a,b)=>a.m.court-b.m.court);
    // A round handoff remains callable even after a long wait for a missing player.
    if(!practice&&!active.some(m=>m.done)&&(b.roundOpenedAt||b.round===1||!rows.length)&&
       active.some(m=>typeof m.callReady==='boolean')){
      return order(current.map(m=>({m,phrase:line(m)})));
    }
    const choices=rows.flatMap((m,i)=>ready(m)&&complete(m)?[{m,phrase:line(m,i+1)}]:[]);
    if(!choices[0]?.m.round)return choices;
    const opening=choices[0].m.round;
    const eligible=choices.filter(c=>c.m.round===opening&&c.m.court);
    const finished=active.filter(m=>m.done&&m.winAt);
    if(!practice&&finished.length)return order(eligible.filter(c=>finished.some(p=>p.court===c.m.court)));
    return order(eligible);
  }
  function batch(rows){
    const first=rows[0];
    if(!first?.m?.round||!first.m.court||rows.length===1)return first;
    const series=rows.filter(c=>c.m?.round===first.m.round&&c.m.court);
    const phrases=series.map((c,i)=>{
      const s=i?c.phrase.replace(/^다음 경기, (?:[0-9]+라운드 )?/,''):c.phrase;
      return i===series.length-1?s:s.replace(/ 해당 코트로 입장해 주세요\.$/,'');
    });
    return {series,phrase:phrases.join('  ')};
  }
  // A private pack contains mono PCM clips. Decode as samples, never as URLs.
  function pcm(s){
    if(typeof s!=='string'||s.length>150000)throw Error('clip');
    const text=atob(s);
    const bytes=Uint8Array.from(text,c=>c.charCodeAt(0));
    const view=new DataView(bytes.buffer);
    if(text.slice(0,4)!=='RIFF'||text.slice(8,16)!=='WAVEfmt '||text.slice(36,40)!=='data'||
       view.getUint32(16,true)!==16||view.getUint16(20,true)!==1||view.getUint16(22,true)!==1||
       view.getUint32(24,true)!==14700||view.getUint16(34,true)!==16||
       view.getUint32(40,true)!==bytes.length-44||bytes.length%2||bytes.length<3000)throw Error('format');
    return bytes;
  }
  function parsePack(data){
    if(data?.voice!=='F2'||data.version!==1||!data.players||!data.courts)throw Error('pack');
    const people=new Map(Object.entries(data.players).map(([n,s])=>[n.normalize('NFC'),pcm(s)]));
    if(!people.size||people.size>500)throw Error('size');
    const courts=new Map(Object.entries(data.courts).map(([n,s])=>[n,pcm(s)]));
    if(!courts.has('end'))throw Error('end');
    return {people,courts};
  }
  function mix(pack,m){
    if(!pack||!m)return;
    const rows=Array.isArray(m)?m:[m];
    const gap=seconds=>new Uint8Array(Math.round(14700*seconds)*2);
    const chunks=[];
    let court;
    for(const row of rows){
      if(!complete(row))return;
      court=pack.courts.get(String(row.court||(row.cueState==='free'&&row.targetCourt)));
      const names=[...row.t1,...row.t2].map(n=>pack.people.get(n.trim().normalize('NFC')));
      if(!court||!names.every(Boolean))return;
      const group=[court,gap(.60),names[0],gap(.38),names[1],gap(.75),names[2],gap(.38),names[3]];
      if(chunks.length)chunks.push(gap(1.25));
      chunks.push(...group,gap(1.1),...group);
    }
    if(!court)return;
    chunks.push(gap(.68),pack.courts.get('end'),gap(.22));
    for(let i=0;i<chunks.length;i++)if(chunks[i][0]===82)chunks[i]=chunks[i].subarray(44);
    const header=court.slice(0,44),view=new DataView(header.buffer);
    const size=chunks.reduce((n,s)=>n+s.length,0);
    view.setUint32(4,size+36,true);view.setUint32(40,size,true);
    return new Blob([header,...chunks],{type:'audio/wav'});
  }
  // Optional local background music stays on the device. Gain is independent of
  // the speaker's master volume, so the underlying track keeps its position.
  function background(button,status){
    const AudioCtx=window.AudioContext||window.webkitAudioContext;
    if(!AudioCtx||!button.parentElement||!window.Audio)return null;
    const host=button.closest('dialog');
    if(!host)return null;
    let graph,track,gain,url,ducked=false;
    const bar=document.createElement('footer');
    const file=document.createElement('input');
    file.type='file';file.accept='audio/*';file.hidden=true;
    const control=document.createElement('button'),clear=document.createElement('button');
    control.type=clear.type='button';
    control.textContent='♫ 배경음악';
    control.title='기기에 있는 음악 파일을 선택합니다';
    clear.textContent='음악 닫기';clear.hidden=true;
    bar.style.cssText='display:flex;gap:8px;align-items:center;margin:14px 0 4px';
    for(const b of [control,clear])b.style.cssText='font-size:14px;min-height:44px;padding:8px 13px;border:1px solid #56565e;background:#26262b;color:#ddd;border-radius:12px';
    const packFile=document.createElement('input'),load=document.createElement('button');
    let pack=null;
    packFile.type='file';packFile.accept='.json,application/json';packFile.hidden=true;
    load.type='button';load.style.cssText=control.style.cssText;
    const resetPack=()=>{pack=null;load.textContent='호명 파일';packFile.value='';};
    resetPack();
    load.onclick=()=>{if(pack)resetPack();else packFile.click();};
    packFile.onchange=async()=>{
      const next=packFile.files?.[0];if(!next)return;
      load.disabled=true;
      try{
        if(next.size>20000000)throw Error('size');
        const candidate=parsePack(JSON.parse(await next.text()));
        if(!host.open||packFile.files?.[0]!==next)return;
        pack=candidate;
        load.textContent='3번 성우 · '+pack.people.size+'명 ×';
      }catch{resetPack();load.textContent='호명 파일 다시 선택';}
      finally{load.disabled=false;}
    };
    bar.style.flexWrap='wrap';
    bar.append(control,clear,file,load,packFile);host.append(bar);
    function setDuck(value){
      ducked=value;
      if(!gain)return;
      const t=graph.currentTime;
      gain.gain.cancelScheduledValues(t);
      gain.gain.setTargetAtTime(value ? 0.20 : 1,t,value ? .055 : .16);
    }
    function close(){
      if(track){track.onended=track.onerror=track.onpause=track.onplaying=null;track.pause();track.removeAttribute('src');track.load();}
      if(url)URL.revokeObjectURL(url);
      graph?.close().catch(()=>{});
      graph=track=gain=url=null;file.value='';clear.hidden=true;
      control.textContent='♫ 배경음악';
    }
    function error(){close();status.textContent='음악 파일 재생을 확인해 주세요';}
    function play(){
      const owner=track;
      Promise.all([graph.resume(),track.play()]).catch(()=>{if(track===owner)error();});
    }
    file.onchange=()=>{
      const f=file.files?.[0];if(!f)return;
      close();
      try{
        graph=new AudioCtx();
        track=new window.Audio();track.loop=true;
        gain=graph.createGain();gain.gain.value=ducked ? 0.20 : 1;
        graph.createMediaElementSource(track).connect(gain);gain.connect(graph.destination);
        track.onpause=()=>{control.textContent='♫ 음악 재생';};
        track.onplaying=()=>{control.textContent='Ⅱ 음악 일시정지';};
        track.onerror=error;
        url=URL.createObjectURL(f);track.src=url;
        clear.hidden=false;play();
      }catch{error();}
    };
    control.onclick=()=>{if(!track)file.click();else if(track.paused)play();else track.pause();};
    clear.onclick=close;host.addEventListener('close',close);
    window.addEventListener('pagehide',()=>{close();resetPack();});
    return {setDuck,clip:m=>mix(pack,m),loaded:()=>!!pack};
  }
  function create(button,status){
    const music=background(button,status);
    let active=null,preferred='',first='';
    const announced=new Set();
    // IDs disambiguate two consecutive games with identical names and court.
    const key=c=>c.series?JSON.stringify(c.series.map(key)):JSON.stringify([c.m?.num,c.m?.id,c.m?.queueId,c.m?.startedAt,c.phrase]);
    const again=phrase=>phrase.replace(/다음 경기, (?:[0-9]+라운드 )?/g,'');
    let caption=button.textContent||'다음 호명';
    function stop(item=active,cancel=true){
      if(!item||item!==active)return;
      active=null;
      if(item.timer)clearTimeout(item.timer);
      if(item.pending)clearTimeout(item.pending);
      if(item.notice){item.notice.onended=item.notice.onerror=null;item.notice.pause();}
      if(item.player){item.player.onended=item.player.onerror=null;item.player.pause();URL.revokeObjectURL(item.url);}
      music?.setDuck(false);
      if(!cancel)preferred='';
      if(cancel&&item.speaking&&!item.player)try{window.speechSynthesis?.cancel();}catch{}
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
      const clip=music?.clip(choice.series?.map(c=>c.m)||choice.m);
      if(!phrase||(!clip&&(!synth||!window.SpeechSynthesisUtterance)))return fail();
      const item={phrase,id,children:choice.series?.map(key)};
      try{
        const voice=clip?{}:new window.SpeechSynthesisUtterance(replay?again(phrase):phrase);
        voice.lang='ko-KR';voice.rate=.76;
        if(!clip&&synth.getVoices){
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
        item.children?.forEach(k=>announced.add(k));
        button.textContent='■ 중지';
        button.className='court-call calling';
        button.setAttribute('aria-pressed','true');
        music?.setDuck(true);
        // Request mixing for other apps. External ducking is decided by the OS.
        try{
          const session=navigator.audioSession;
          if(session&&['auto','ambient','playback'].includes(session.type)){
            item.before=session.type;
            session.type='transient';
            if(session.type==='transient'){item.mode=session.type;item.session=session;}
          }
        }catch{}
        if(!clip&&music?.loaded())status.textContent='파일에 없는 이름이나 코트 · 기기 음성 사용';
        voice.onend=()=>stop(item,false);
        voice.onerror=()=>{if(item===active){if(!replay)announced.delete(id);stop(item,false);fail();}};
        if(window.setTimeout)item.timer=window.setTimeout(()=>stop(item),Math.max(35000,phrase.length*500));
        const speak=withNotice=>{
          if(active!==item||item.speaking)return;
          item.speaking=true;
          if(item.pending)clearTimeout(item.pending);
          if(item.notice){item.notice.onended=item.notice.onerror=null;item.notice.pause();}
          // The recorded intro already says “다음 경기를 안내해 드리겠습니다”.
          if(clip){
            try{
              item.url=URL.createObjectURL(clip);
              const player=item.player=new window.Audio(item.url);
              player.onended=voice.onend;player.onerror=voice.onerror;
              player.play()?.catch(voice.onerror);
            }catch{voice.onerror();}
            return;
          }
          if(withNotice)voice.text=phrase.replace(/^다음 경기, /,'');
          try{synth.speak(voice);}catch{voice.onerror();}
        };
        if(!replay&&window.Audio){
          try{
            const audio=item.notice=new window.Audio('./audio/court-notice.wav');
            audio.onended=()=>speak(true);
            audio.onerror=()=>speak(false);
            item.pending=window.setTimeout(()=>speak(audio.currentTime>2),6500);
            audio.play()?.catch(()=>speak(false));
          }catch{speak(false);}
        }else speak(false);
      }catch{if(!replay)announced.delete(id);stop(item);fail();}
    }
    button.className='court-call';
    button.setAttribute('aria-pressed','false');
    try{window.speechSynthesis?.getVoices?.();}catch{}
    return {toggle,stop:()=>stop(),playing:()=>!!active,
      caption(s){caption=s;if(!active)button.textContent=s;},
      choose(choices,phrase){
        const lead=choices.length?key(choices[0]):'';
        if(first!==lead)preferred='';
        first=lead;
        return phrase?choices.find(c=>c.phrase===phrase):
          choices.find(c=>key(c)===preferred)||choices[0];
      },
      check(choices){
        const available=new Set(choices.map(key));
        if(active?.children){
          if(!active.children.every(id=>available.has(id)))stop();
        }else if(active&&!available.has(active.id))stop();
        if(!available.has(preferred))preferred='';
        if(announced.size>150)for(const id of announced)if(!available.has(id))announced.delete(id);
      }};
  }
  globalThis.CourtCall={create,daily,team,batch};
  if(typeof module==='object'&&module.exports)module.exports={mix,parsePack,team,batch};
})();
