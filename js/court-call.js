// Officer controls use the output of the device that was tapped.
// Dedicated read-only boards retain their separate legacy receiver protocol.
(function(){
  'use strict';
  function complete(m){
    return m&&!m.done&&!m.completed&&m.t1?.length===2&&m.t2?.length===2&&
      [...m.t1,...m.t2].every(n=>typeof n==='string'&&n.trim());
  }
  function line(m,rank,court=m.court){
    if(!complete(m))return '';
    const place=court?court+'코트':rank+'번 대진 준비';
    return place+', '+m.t1.join('. ')+'.  '+m.t2.join('. ')+'.';
  }
  function recent(at){const age=Date.now()-Number(at);return age>=0&&age<120000;}
  function daily(state,available,all=false){
    // An automatic handoff is already in the active list, no longer at queue[0].
    const handoffs=state.active.filter(m=>!m.restPass&&complete(m)&&m.court&&m.autoHandoffSourceMatchId&&recent(m.autoHandoffAt))
      .sort((a,b)=>b.autoHandoffAt-a.autoHandoffAt);
    const choices=handoffs.map(m=>({m,phrase:line(m)}));
    const queued=[];
    state.next.forEach((m,i)=>{
      if(m.restPass||!complete(m)||!available(m))return;
      const court=m.cueState==='free'&&Number(m.targetCourt);
      if(court&&state.active.some(p=>Number(p.court)===court))return;
      (court?choices:queued).push({m,rank:i+1,place:court||0,phrase:line(m,i+1,court||0)});
    });
    if(all)for(const m of state.active){
      if(!m.restPass&&m.court&&complete(m)&&!handoffs.includes(m))queued.push({m,phrase:line(m)});
    }
    return choices.concat(queued);
  }
  // Opening is based on the shared score history, never on when a phone
  // joined. Predicted courts and an unassigned queue are not playing slots.
  function dailyOpening(board,choices){
    if(!board?.operationStarted||board.round||board.paused||board.ended||board.finishMode||
       Number(board.completed??0)!==0||board.active?.some(m=>m.autoHandoffSourceMatchId))return;
    const ids=board.operatingCourtIds?.length?board.operatingCourtIds.map(Number):
      Array.from({length:Math.min(12,Number(board.courts)||0)},(_,i)=>i+1);
    const courts=new Map();
    for(const c of choices){
      const n=whichCourt(c);
      if(!ids.includes(n)||c.m.round||c.m.restPass||!complete(c.m)||c.m.callReady===false||
         board.drainingCourtIds?.map(Number).includes(n))continue;
      if(c.place!==undefined&&(c.m.cueState!=='free'||!c.place))continue;
      if(!board.active?.includes(c.m)&&c.place===undefined&&(!c.m.ready||!c.m.court))continue;
      if(courts.has(n))return;
      courts.set(n,c);
    }
    const series=[...courts.values()].sort((a,b)=>whichCourt(a)-whichCourt(b));
    if(series.length<2)return;
    return {series,opening:series.length===ids.length&&ids.length===Number(board.courts)?'full':'partial',
      phrase:series.map(c=>c.phrase).join('  ')};
  }
  function team(b,ready,practice){
    const rows=b.next||[],active=b.active||[];
    const current=active.filter(m=>m.callReady&&!m.restPass&&complete(m));
    const order=items=>items.sort((a,b)=>a.m.court-b.m.court);
    // A round is current even when all previous courts were voided, so
    // there need not be a win timestamp. Never jump over an unplayed round.
    if(!practice&&!active.some(m=>m.done)&&(b.round>0||b.roundOpenedAt||!rows.length)&&
       active.some(m=>typeof m.callReady==='boolean')){
      return order(current.map(m=>({m,phrase:line(m)})));
    }
    const choices=rows.flatMap((m,i)=>ready(m)&&complete(m)?[{m,rank:m.court?0:i+1,phrase:line(m,i+1)}]:[]);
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
    return {series,phrase:series.map(c=>c.phrase).join('  ')};
  }
  // A private pack contains mono PCM clips. Decode as samples, never as URLs.
  function pcm(s,limit=150000){
    if(typeof s!=='string'||s.length>limit)throw Error('clip');
    const text=atob(s);
    const bytes=Uint8Array.from(text,c=>c.charCodeAt(0));
    const view=new DataView(bytes.buffer);
    if(text.slice(0,4)!=='RIFF'||text.slice(8,16)!=='WAVEfmt '||text.slice(36,40)!=='data'||
       view.getUint32(16,true)!==16||view.getUint16(20,true)!==1||view.getUint16(22,true)!==1||
       view.getUint32(24,true)!==14700||view.getUint16(34,true)!==16||
       view.getUint32(40,true)!==bytes.length-44||bytes.length%2||bytes.length<3000)throw Error('format');
    return bytes;
  }
  const placeOf=m=>Number(m.court||(m.cueState==='free'&&m.targetCourt))||0;
  const spoken=(m,rank,place=placeOf(m))=>({...m,court:place,rank:place?0:rank||0});
  const speechRows=choice=>(choice.series||[choice]).map(({m,rank,place})=>spoken(m,rank,place));
  const phraseKey=m=>JSON.stringify([placeOf(m)||'q'+m.rank,
    ...[...m.t1,...m.t2].map(n=>n.trim().normalize())]);
  const quartetKey=m=>JSON.stringify([[...m.t1,...m.t2].map(n=>n.trim().normalize()),
    ...(m.t1Ids?.length===2&&m.t2Ids?.length===2?[...m.t1Ids,...m.t2Ids]:m.playerIds||[])]);
  // Only use a verified, ordered four-person take. Never cut speech by
  // timing or construct arbitrary pairs from individual player recordings.
  function joinCourt(prefix,names){
    const wav=new Uint8Array(prefix.length+8820+names.length);
    wav.set(prefix);wav.set(names,prefix.length+8820);
    const header=new DataView(wav.buffer);
    header.setUint32(4,wav.length-8,true);header.setUint32(40,wav.length-44,true);
    return wav;
  }
  function parsePack(data){
    if(data?.voice!=='F2'||data.version!==1||!data.players||!data.courts)throw Error('pack');
    const people=new Map(Object.entries(data.players).map(([n,s])=>[n.normalize('NFC'),pcm(s)]));
    if(!people.size||people.size>500)throw Error('size');
    const courts=new Map(Object.entries(data.courts).map(([n,s])=>[n,pcm(s)]));
    if(!courts.has('end'))throw Error('end');
    const phrases=new Map();
    if(Array.isArray(data.phrases))for(const row of data.phrases.slice(0,16)){
      if(complete(row)&&row.court)phrases.set(phraseKey(row),pcm(row.clip,480000));
    }
    return {people,courts,phrases};
  }
  function mix(pack,m,ctx){
    if(!pack||!m)return;
    const rows=Array.isArray(m)?m:[m];
    const gap=seconds=>new Uint8Array(Math.round(14700*seconds)*2);
    const chunks=[];
    let court;
    for(const row of rows){
      if(!complete(row))return;
      court=pack.courts.get(String(row.court||(row.cueState==='free'&&row.targetCourt)));
      const names=[...row.t1,...row.t2].map(n=>pack.people.get(n.trim().normalize('NFC')));

      // Use the complete take only while all four names, order and court match.
      const line=pack.phrases?.get(phraseKey(row));
      if(!line&&(!court||!names.every(Boolean)))return;
      court=line||court;
      // Exactly one pass per court. Only a new tap may replay it.
      if(chunks.length)chunks.push(gap(1.25));
      const pcm=wav=>wav.subarray(44);
      if(line)chunks.push(pcm(line));
      else chunks.push(pcm(court),gap(.60),pcm(names[0]),gap(.38),pcm(names[1]),
        gap(.75),pcm(names[2]),gap(.38),pcm(names[3]));
    }
    if(!court)return;
    chunks.push(gap(.30));
    const size=chunks.reduce((n,s)=>n+s.length,0);
    // Keep prepared takes at their native rate. A five-court round then
    // occupies about 5 MB instead of a decoded 48 kHz copy per device.
    if(ctx){
      const buffer=ctx.createBuffer(1,size/2,14700),out=buffer.getChannelData(0);
      let offset=0;
      for(const chunk of chunks){
        const view=new DataView(chunk.buffer,chunk.byteOffset,chunk.byteLength);
        for(let i=0;i<chunk.byteLength;i+=2)out[offset++]=view.getInt16(i,true)/32768;
      }
      return buffer;
    }
    const header=court.slice(0,44),view=new DataView(header.buffer);
    view.setUint32(4,size+36,true);view.setUint32(40,size,true);
    return new Blob([header,...chunks],{type:'audio/wav'});
  }
  function nextRoundRows(b){
    if(!b?.round)return [];
    return (b.next||[]).filter(m=>m.round>b.round&&m.court&&complete(m)&&!m.restPass)
      .map(m=>spoken(m)).sort((a,b)=>a.court-b.court);
  }
  // Board queue ranks are absolute. Never present a predicted court as free.
  function boardRows(b){
    const active=(b?.active||[]).map(m=>spoken(m));
    const next=(b?.next||[]).map((m,i)=>spoken(m,i+1));
    const rows=(b?.round||active.some(m=>m.round))?[...active,...next]:[...next,...active];
    const relevant=rows.filter(m=>complete(m)&&!m.restPass&&(m.court||m.rank));
    return [...new Map(relevant.map(m=>[phraseKey(m),m])).values()];
  }
  // An active substitution must not wait for the newly shuffled queue.
  // A separate request returns the usable court before any later take.
  function batches(board,rows){
    // Each court can go on air as soon as its own take arrives. Never
    // hold a playable court behind a second synthesis in the same reply.
    if(board.round&&board.preload)return rows.map(m=>[m]);
    const active=new Set((board.active||[]).filter(complete).map(m=>phraseKey(spoken(m))));
    const current=rows.filter(m=>active.has(phraseKey(m)));
    const upcoming=rows.filter(m=>!active.has(phraseKey(m)));
    // Never tie an immediately callable daily court to another take. One
    // slow queued name would hold back the entire two-clip HTTP response.
    const free=new Set((board.next||[]).filter(m=>!m.round&&m.ready&&placeOf(m)&&complete(m))
      .map(m=>phraseKey(spoken(m))));
    const first=upcoming.filter(m=>free.has(phraseKey(m)));
    const groups=[current,...first.map(m=>[m]),upcoming.filter(m=>!free.has(phraseKey(m)))];
    const result=[];
    for(const group of groups)for(let i=0;i<group.length;i+=2)result.push(group.slice(i,i+2));
    return result;
  }
  async function references(rows){
    return Promise.all(rows.map(async m=>({court:m.court,rank:m.rank,hash:await identity(m)})));
  }
  function extend(pack,reply,expected){
    if(reply?.voice!=='F2'||!reply.courts||!Array.isArray(reply.phrases)||
       reply.phrases.length!==expected.length)throw Error('voice');
    const quartets=new Map();
    const lines=reply.phrases.map((row,i)=>{
      if(!complete(row)||row.court!==expected[i].court||row.rank!==expected[i].rank||
         phraseKey(row)!==phraseKey(expected[i]))throw Error('lineup');
      const wav=pcm(row.clip,720000);
      if(!expected[i].round&&Number.isSafeInteger(row.namesAt)&&row.namesAt>4410&&
         44+row.namesAt*2+58800<=wav.length){
        quartets.set(quartetKey(expected[i]),wav.subarray(44+row.namesAt*2));
      }
      return [phraseKey(row),wav];
    });
    const end=pcm(reply.courts.end),ready=pcm(reply.courts.ready);
    pack=pack||{people:new Map(),courts:new Map(),phrases:new Map()};
    pack.courts.set('end',end);pack.courts.set('ready',ready);
    for(const [key,clip] of lines)pack.phrases.set(key,clip);
    if(quartets.size){
      pack.quartets??=new Map();
      for(const [key,clip] of quartets)pack.quartets.set(key,clip);
    }
    return pack;
  }
  // Start warming the opening courts after a successful publish. Only the
  // verified session and opaque selectors go on the wire. The board can
  // recover independently if its creator goes offline or closes the page.
  const warming=new Map();
  async function warm({gameId,viewer},board){
    if(!/^(?:[A-Z0-9]{6}|D[A-Z2-9]{7}|C[a-f0-9]{32})$/.test(gameId)||!viewer&&!/^C.{32}$/.test(gameId))return false;
    const rows=boardRows(board).filter(m=>!m.round||m.round===(board.round||board.active?.[0]?.round)).slice(0,8);
    if(!rows.length)return false;
    const tag=board.fixture||JSON.stringify(rows.map(phraseKey));
    const prev=warming.get(gameId);
    if(prev?.tag===tag&&prev.until>Date.now())return prev.task;
    const entry={tag,until:Date.now()+300000};
    if(warming.size>=12)warming.delete(warming.keys().next().value);
    warming.set(gameId,entry);
    const post=async(method,data)=>{
      const response=await fetch('https://us-central1-kokmatch-23b31.cloudfunctions.net/'+method,{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({data}),
        keepalive:data.action==='prepare',signal:AbortSignal.timeout(105000),credentials:'omit',referrerPolicy:'no-referrer'});
      if(!response.ok)throw Error('warm');
      return (await response.json()).result;
    };
    const auth={gameId,...(viewer?{viewer}:{})};
    entry.task=(async()=>{
      // Acknowledge only the private job. The server reads the committed
      // lineup itself, even if this tab closes immediately after dispatch.
      if(viewer&&Number.isSafeInteger(board.published)){
        try{
          const reply=await post('courtBroadcast',{...auth,action:'prepare',start:board.published});
          if(reply?.queued===true)return true;
        }catch{} // Keep direct preparation available during outages.
      }
      // Legacy libraries contain spoken suffixes. Warm only the current
      // versioned renderer, including games published before this update.
      const missing=rows;
      for(const batch of batches(board,missing)){
        if(warming.get(gameId)!==entry)return false;
        extend(null,await post('courtVoiceLine',{...auth,rows:await references(batch)}),batch);
      }
      return true;
    })().catch(()=>{entry.until=Date.now()+10000;return false;});
    return entry.task;
  }
  // Optional local background music stays on the device. Gain is independent of
  // the speaker's master volume, so the underlying track keeps its position.
  function background(button,status,changed){
    const AudioCtx=window.AudioContext||window.webkitAudioContext;
    if(!AudioCtx||!button.parentElement||!window.Audio)return null;
    const host=button.closest('dialog');
    if(!host)return null;
    const underVoice=.01; // -40 dB on this file only, never the speaker volume
    let graph,track,gain,url,ducked=false;
    const bar=document.createElement('footer');
    const file=document.createElement('input');
    file.type='file';file.accept='audio/*';file.hidden=true;
    const control=document.createElement('button'),clear=document.createElement('button');
    control.type=clear.type='button';
    control.textContent='♫ 배경음악';
    control.title='기기에 있는 음악 파일을 선택합니다';
    clear.textContent='음악 닫기';clear.hidden=true;
    const hideClear=hide=>{clear.hidden=hide;clear.style.display=hide?'none':'';};
    bar.style.cssText='display:flex;gap:8px;align-items:center;margin:14px 0 4px';
    for(const b of [control,clear])b.style.cssText='font-size:14px;min-height:44px;padding:8px 13px;border:1px solid #56565e;background:#26262b;color:#ddd;border-radius:12px';
    hideClear(true);
    const packFile=document.createElement('input'),load=document.createElement('button');
    let priority=null,previousActive=new Set(),local=false,flights=new Map(),liveKeys,liveBoard;
    const visible=()=>host.open||local;
    const mixes=new Map();
    let numbers,fetchingNumbers;
    function prepareNumbers(){
      if(numbers||fetchingNumbers||typeof fetch!=='function')return;
      fetchingNumbers=fetch('./audio/court-numbers-v1.json',{cache:'force-cache',credentials:'omit'})
        .then(r=>r.ok?r.json():null).then(data=>{
          if(!data)return;
          const clips=new Map();
          for(let n=1;n<=12;n++)clips.set(n,pcm(data[n],65000));
          numbers=clips;
          if(reuseDaily())changed();
        }).catch(()=>{}).finally(()=>{fetchingNumbers=null;});
    }
    function reuseDaily(){
      if(!pack?.quartets||!liveBoard||liveBoard.round||manual)return false;
      const rows=boardRows(liveBoard),present=new Set(rows.map(quartetKey));
      for(const k of pack.quartets.keys())if(!present.has(k))pack.quartets.delete(k);
      if(!numbers)return false;
      let updated=false;
      for(const row of rows){
        const key=phraseKey(row),prefix=numbers.get(row.court);
        if(!prefix||pack.phrases.has(key))continue;
        const names=pack.quartets.get(quartetKey(row));
        if(names){pack.phrases.set(key,joinCourt(prefix,names));updated=true;}
      }
      return updated;
    }
    // Keep one native-rate buffer per scheduled round, rather than a
    // decoded copy for every player. Reuse exact takes across handoffs.
    function assemble(board){
      if(!local||!board?.round||typeof AudioBuffer!=='function')return;
      const groups=new Map();
      for(const row of [...board.active,...board.next,...(board.preload||[])]){
        if(!complete(row)||row.restPass||!row.court)continue;
        if(!groups.has(row.round))groups.set(row.round,[]);
        groups.get(row.round).push(spoken(row));
      }
      const needed=new Set();
      for(const rows of groups.values()){
        if(rows.every(m=>pack?.phrases.has(phraseKey(m))))needed.add(audioKey(rows));
      }
      for(const k of mixes.keys())if(!needed.has(k))mixes.delete(k);
      let remaining=14700*600;
      for(const rows of groups.values()){
        const k=audioKey(rows);
        if(!needed.has(k))continue;
        if(remaining<14700){mixes.delete(k);continue;}
        try{
          const b=mixes.get(k)||mix(pack,rows,{createBuffer:(numberOfChannels,length,sampleRate)=>
            new AudioBuffer({numberOfChannels,length,sampleRate})});
          if(b&&b.length<=remaining){mixes.set(k,b);remaining-=b.length;}
          else mixes.delete(k);
        }catch{} // The original PCM is still usable on a tap.
      }
    }
    let pack=null,scope='',lineup='',manual=false,revision=0,attempts=0,retryAt=0,loading;
    // A late download must never replace a selected file or a different match.
    function forget(){
      ++revision;priority=null;previousActive.clear();mixes.clear();flights=new Map();liveKeys=liveBoard=null;local=false;scope=lineup='';manual=false;attempts=retryAt=0;loading=null;
      resetPack();load.disabled=false;
    }
    function prepare(state){
      const route=state?.broadcast;
      const key=route?.voices||route?.lines?JSON.stringify([route.key,state.game]):'';
      if(key!==scope){forget();scope=key;}
      local=!!route?.local;
      if(!key||manual||!visible()||document.hidden||local&&speechMode())return;
      if(!state.ready||state.ended){
        if(lineup||loading){forget();local=!!route?.local;}
        return;
      }
      const board=state.board;
      const scheduled=local&&board.round&&Array.isArray(board.preload);
      const rows=boardRows(scheduled?{...board,next:[...board.next,...board.preload]}:board);
      const names=new Set(rows.flatMap(m=>[...m.t1,...m.t2]).map(n=>n.trim().normalize()));
      const wanted=new Set(rows.map(phraseKey));
      liveKeys=wanted;liveBoard=board;
      if(!board.round&&route.lines&&board.operationStarted)prepareNumbers();
      const upcoming=nextRoundRows(state.board);
      const next=JSON.stringify([board.round||0,scheduled?rows.map(m=>[m.round,phraseKey(m)]):[...wanted].sort()]);
      if(!names.size){if(lineup){forget();local=!!route?.local;}return;}
      if(next===lineup&&(loading||!retryAt||Date.now()<retryAt||attempts>=3))return;
      if(next!==lineup){attempts=0;lineup=next;}
      const activeKeys=new Set((state.board.active||[]).filter(complete).map(m=>phraseKey(spoken(m))));
      const wasReady=pack&&activeKeys.size&&[...activeKeys].every(k=>previousActive.has(k)&&pack.phrases.has(k));
      previousActive=activeKeys;
      const token=++revision;
      attempts++;retryAt=0;
      const current=()=>revision===token&&visible()&&!manual;
      const exact=m=>pack?.phrases.has(phraseKey(m));
      const covers=m=>exact(m)||!!(pack?.courts.has(String(m.court))&&
        [...m.t1,...m.t2].every(n=>pack.people.has(n.trim().normalize())));
      const trim=p=>{
        if(!p)return;
        for(const name of p.people.keys())if(!names.has(name))p.people.delete(name);
        for(const k of p.phrases.keys())if(!wanted.has(k))p.phrases.delete(k);
      };
      trim(pack);
      reuseDaily();
      assemble(board);
      const display=()=>{
        if(scheduled){
          load.textContent=rows.every(exact)?'3번 성우 · 전 경기 준비 완료':
            '호명 준비 '+rows.filter(exact).length+'/'+rows.length+' · 미완료';
          return;
        }
        if(upcoming.length&&rows.every(exact)){
          load.textContent='3번 성우 · '+upcoming[0].round+'라운드 준비 완료';
          return;
        }
        load.textContent=rows.every(covers)?'3번 성우 · 자동':
          rows.some(covers)?'3번 성우 · 일부 기기 음성':'기기 음성';
      };
      if(rows.every(exact)){loading=null;display();return;}
      const progress=()=>{
        if(scheduled){
          const r=rows.find(m=>!exact(m))?.round;
          load.textContent=(r===board.round?'':'현재 호명 가능 · ')+r+'라운드 준비 중';
          return;
        }
        if(!activeKeys.size||![...activeKeys].every(k=>pack?.phrases.has(k))){
          load.textContent='3번 성우 준비 중…';
        }else if(upcoming.length){
          load.textContent='현재 호명 가능 · '+upcoming[0].round+'라운드 준비 중';
        }else load.textContent='3번 성우 · 현재 코트 준비됨';
      };
      progress();
      loading=Promise.resolve().then(async()=>{
        if(!current())return;
        // Published games use a current full take even if an earlier
        // recording was bound to the same four names. Practice is offline.
        if(route.voices&&!route.lines){
          const response=await route.voices();
          if(!current())return;
          if(response?.pack){
            const candidate=parsePack(response.pack);
            trim(candidate);pack=candidate;
          }else resetPack();
        }
        if(route.lines){
          const missing=rows.filter(m=>!exact(m));
          // Results, substitutions and opening the board can all update the
          // projection while a batch is being rendered. Share unchanged work
          // by exact ordered court signature within this one officer session.
          const fill=async group=>{
            if(local){
              const pending=group.filter(m=>flights.has(phraseKey(m)));
              if(pending.length){
                const newRows=group.filter(m=>!flights.has(phraseKey(m)));
                const joined=pending.map(m=>flights.get(phraseKey(m)));
                if(newRows.length)await fill(newRows);
                await Promise.allSettled(joined);
                if(!current())return;
                const missing=pending.filter(m=>!exact(m));
                if(missing.length)await fill(missing);
                return;
              }
              const pool=flights;
              const task=(async()=>{
                const refs=await references(group);
                if(pool!==flights||manual||!visible()||document.hidden)return;
                const reply=await route.lines(refs);
                if(pool!==flights||manual||!visible())return;
                const verified=extend(null,reply,group);
                if(verified.quartets&&liveBoard&&!liveBoard.round){
                  if(!pack)pack={people:new Map(),courts:verified.courts,phrases:new Map()};
                  pack.quartets??=new Map();
                  for(const [k,clip] of verified.quartets)pack.quartets.set(k,clip);
                  reuseDaily();
                }
                for(const [k,clip] of verified.phrases){
                  if(!liveKeys.has(k))continue;
                  if(!pack)pack={people:new Map(),courts:verified.courts,phrases:new Map()};
                  pack.phrases.set(k,clip);
                }
                assemble(liveBoard);changed();
              })().finally(()=>{for(const m of group)pool.delete(phraseKey(m));});
              for(const m of group)pool.set(phraseKey(m),task);
              try{await task;}catch(e){
                if(!current())return;
                if(group.length===2&&String(e?.code||'').includes('permission-denied')){
                  for(const m of group)if(current())await fill([m]);
                }else retryAt=Date.now()+5000;
              }
              return;
            }
            try{
              const refs=await references(group);
              if(!current())return;
              const reply=await route.lines(refs);
              if(current()){pack=extend(pack,reply,group);changed();}
            }catch(e){
              if(!current())return;
              // Isolate an ineligible name instead of losing another court.
              if(group.length===2&&String(e?.code||'').includes('permission-denied')){
                for(const m of group)await fill([m]);
              }else retryAt=Date.now()+5000;
            }
          };
          // Guest registration often triggers a transient queue immediately
          // before the substitution. Coalesce it without delaying a new court.
          const groups=batches(state.board,missing);
          // Prefer the callable courts over those still waiting for players.
          if(scheduled){
            const due=new Set(team(board,m=>m.ready&&!m.restPass).map(c=>phraseKey(spoken(c.m))));
            groups.sort(([a],[b])=>Number(due.has(phraseKey(b)))-Number(due.has(phraseKey(a))));
          }
          // On first open, a free daily court is the next call. Prepare it
          // ahead of replays. A later active substitution retains priority.
          const nextCall=!state.board.round&&missing.find(m=>m.ready&&m.court&&!activeKeys.has(phraseKey(m)));
          if(nextCall&&(!pack||wasReady)){
            const i=groups.findIndex(g=>g.includes(nextCall));
            if(i>0)groups.unshift(...groups.splice(i,1));
          }
          if(!board.round&&local){
            // Don't wait on synthesis for a different court. Prime the front
            // of the queue before background replays in a running game.
            const opening=!Number(board.completed??0);
            const weight=m=>m.court?(opening||m.ready||m.autoHandoffSourceMatchId?0:3):m.rank===1?2:4;
            groups.splice(0,groups.length,...missing.sort((a,b)=>weight(a)-weight(b)||
              (a.court||a.rank)-(b.court||b.rank)).map(m=>[m]));
          }else if(wasReady&&!state.board.round&&missing.length&&!nextCall)await new Promise(resolve=>setTimeout(resolve,1800));
          while(groups.length){
            if(!current())return;
            if(local&&priority){
              const i=groups.findIndex(([m])=>phraseKey(m)===priority);
              if(i>0)groups.unshift(...groups.splice(i,1));
            }
            const group=groups.shift();
            if(local&&document.hidden){retryAt=Date.now()+5000;return;}
            const remaining=group.filter(m=>!exact(m));
            if(remaining.length)await fill(remaining);
            if(current()&&rows.every(covers))display();
            else if(current())progress();
          }
        }
        if(current())display();
      }).catch(()=>{
        if(!current())return;
        retryAt=Date.now()+5000;
        display();
      }).finally(()=>{if(current())loading=null;});
    }
    packFile.type='file';packFile.accept='.json,application/json';packFile.hidden=true;
    load.type='button';load.style.cssText=control.style.cssText;
    const resetPack=()=>{pack=null;load.textContent='호명 파일';packFile.value='';};
    resetPack();
    load.title='이 경기의 호명 음성을 자동으로 준비합니다. 직접 파일을 선택할 수도 있습니다.';
    load.onclick=()=>{if(manual){forget();changed();}else packFile.click();};
    packFile.onchange=async()=>{
      const next=packFile.files?.[0];if(!next)return;
      const token=++revision;manual=true;loading=null;load.disabled=true;changed();
      try{
        if(next.size>20000000)throw Error('size');
        const candidate=parsePack(JSON.parse(await next.text()));
        if(revision!==token||!host.open||packFile.files?.[0]!==next)return;
        pack=candidate;
        load.textContent='3번 성우 · '+pack.people.size+'명 ×';
      }catch{if(token===revision){forget();load.textContent='호명 파일 다시 선택';}}
      finally{if(token===revision)load.disabled=false;}
    };
    bar.style.flexWrap='wrap';
    bar.append(control,clear,file,load,packFile);host.append(bar);
    function setDuck(value){
      ducked=value;
      if(!gain)return;
      const t=graph.currentTime;
      const level=gain.gain;
      if(level.cancelAndHoldAtTime)level.cancelAndHoldAtTime(t);
      else{
        const current=level.value;
        level.cancelScheduledValues(t);
        level.setValueAtTime(current,t);
      }
      level.linearRampToValueAtTime(value ? underVoice : 1,t+(value ? .035 : .38));
    }
    function close(){
      if(track){track.onended=track.onerror=track.onpause=track.onplaying=null;track.pause();track.removeAttribute('src');track.load();}
      if(url)URL.revokeObjectURL(url);
      graph?.close().catch(()=>{});
      graph=track=gain=url=null;file.value='';hideClear(true);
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
        gain=graph.createGain();gain.gain.value=ducked ? underVoice : 1;
        graph.createMediaElementSource(track).connect(gain);gain.connect(graph.destination);
        track.onpause=()=>{control.textContent='♫ 음악 재생';};
        track.onplaying=()=>{control.textContent='Ⅱ 음악 일시정지';};
        track.onerror=error;
        url=URL.createObjectURL(f);track.src=url;
        hideClear(false);play();
      }catch{error();}
    };
    control.onclick=()=>{if(!track)file.click();else if(track.paused)play();else track.pause();};
    clear.onclick=close;host.addEventListener('close',close);
    host.addEventListener('close',()=>{if(!host.open&&!local)forget();});
    window.addEventListener('pagehide',()=>{close();forget();});
    // A queued take may be behind unrelated courts. A remote cue is already
    // warmed by the sender, so fetch just its missing takes from the same cache.
    async function pullCue(choice,route,valid){
      const token=revision,rows=speechRows(choice).filter(m=>!pack?.phrases.has(phraseKey(m)));
      const matches=()=>valid()&&token===revision&&!manual&&host.open;
      if(!rows.length||!route?.lines||!matches())return;
      const groups=[];
      for(let i=0;i<rows.length;i+=2)groups.push(rows.slice(i,i+2));
      await Promise.all(groups.map(async group=>{
        const refs=await references(group);
        if(!matches())return;
        const reply=await route.lines(refs);
        if(matches()){pack=extend(pack,reply,group);changed();}
      }));
    }
    return {bar,setDuck,prepare,pullCue,forget,local:()=>local,
      prefer:choice=>{priority=choice?phraseKey(speechRows(choice)[0]):null;},
      buffer:rows=>!manual&&mixes.get(audioKey(rows)),
      missing:choice=>!manual&&
        !speechRows(choice).every(m=>pack?.phrases.has(phraseKey(m))),ready:choice=>loading&&
        !speechRows(choice).every(m=>pack?.phrases.has(phraseKey(m)))?loading:null,remote(on){
        if(on)close();
        for(const b of [control,load]){b.hidden=on;b.style.display=on?'none':'';}
      },clip:(m,ctx)=>mix(pack,m,ctx),loaded:()=>!!pack,
      exact:m=>!manual&&!!pack?.phrases.has(phraseKey(m)),
      closing(on){
        if(on)track?.pause();
        control.disabled=on;
      }};
  }
  // Only the device explicitly armed by a user may follow the final result.
  // Decode in the unlocked context. The voice and music are one continuous track.
  function sessionPA(bar,play,stop,isLocal){
    const host=bar.closest('dialog');
    const start=document.createElement('button'),finish=document.createElement('button');
    const note=document.createElement('output');
    note.style.cssText='font:600 14px/1.4 system-ui;color:#ffb577;overflow-wrap:anywhere';
    for(const b of [start,finish]){
      b.type='button';
      b.style.cssText='font:650 15px/1.3 system-ui;min-height:44px;padding:8px 12px;background:#29292e;color:#ffb475;border:1px solid #cf7d40;border-radius:12px';
    }
    bar.prepend(start,finish);
    bar.append(note);
    let armed=null,ended=false,ready=false,paused=false,seen=false,playing='',game='',timer,linkedArm=false;
    let route;
    const closeCtx=job=>{if(!job.shared)job.ctx?.close().catch(()=>{});};
    function render(message=''){
      start.hidden=ended;start.style.display=ended?'none':'';
      start.disabled=!ready&&!playing;
      start.textContent=playing==='warmup'?'■ 예고 중지':'▶ 시작 예고';
      finish.disabled=!ready&&!armed&&!playing;
      finish.textContent=playing==='closing'?'■ 종료 방송 중지':armed||linkedArm?
        (timer?'자동 방송 취소':'종료 방송 예약 취소'):ended?'▶ 종료 방송':'종료 방송 예약';
      finish.setAttribute('aria-pressed',String(!!armed||linkedArm||playing==='closing'));
      finish.style.backgroundColor=armed||linkedArm?'#633716':'#29292e';
      note.textContent=message||(timer?'잠시 후 정리 방송':armed&&ended&&paused?'일시 정지 중 · 종료 방송 대기':armed?
        '마지막 경기 후 이 기기에서 종료 방송을 재생합니다.':'');
      note.hidden=!note.textContent;
    }
    function cancel(message=''){
      if(timer)clearTimeout(timer);
      timer=null;
      const prior=armed;armed=null;
      if(prior){
        clearTimeout(prior.timeout);
        prior.abort.abort();
        closeCtx(prior);
      }
      render(message);
    }
    function arm(shared){
      let job;
      try{
        if(!shared&&isLocal()&&padAudio){
          armed={pad:true,abort:new AbortController()};
          render();schedule();return;
        }
        if(!shared&&isLocal()&&speechMode()){
          prepareSpeech();
          armed={system:true,abort:new AbortController()};
          render();schedule();return;
        }
        // Reservation is silent and can last hours. Web Audio defaults to
        // ambient here. Only request a route at the scheduled start.
        const ctx=shared||new (window.AudioContext||window.webkitAudioContext)();
        job=armed={ctx,shared:!!shared,abort:new AbortController()};
        job.timeout=setTimeout(()=>{
          if(armed===job)cancel('예약 실패 · 연결을 확인하고 다시 눌러 주세요');
        },15000);
        const decoded=fetch('./audio/closing.mp3',{signal:job.abort.signal})
          .then(res=>{if(!res.ok)throw Error('audio');return res.arrayBuffer();})
          .then(data=>ctx.decodeAudioData(data));
        render('종료 방송 준비 중');
        return Promise.all([ctx.resume(),decoded]).then(([,buffer])=>{
          if(armed!==job)return;
          clearTimeout(job.timeout);
          job.buffer=buffer;render();schedule();
        }).catch(()=>{if(armed===job)cancel('예약 실패 · 경기 종료 후 직접 재생해 주세요');});
      }catch{cancel('종료 후 직접 재생해 주세요');}
    }
    function schedule(){
      if(!(armed?.buffer||armed?.system||armed?.pad)||timer||!ended||!ready||paused||!seen)return;
      timer=setTimeout(()=>{
        timer=null;
        if(!armed||!ready||!ended||paused||(!host.open&&!isLocal())||document.hidden)return cancel();
        const job=armed;armed=null;
        if(!job.pad&&!job.system&&job.ctx.state!=='running'){
          closeCtx(job);
          return render('종료 방송을 눌러 주세요');
        }
        play('closing',job);
      },3000);
      render();
    }
    start.onclick=()=>{
      if(playing==='warmup')return route?route('stop'):stop();
      if(ready&&!ended){
        if(route)return route('warmup');
        play('warmup');
      }
    };
    const finishLocal=()=>{
      if(playing==='closing')return stop();
      if(armed)return cancel();
      if(!ready)return;
      if(ended)play('closing');
      else return arm();
    };
    finish.onclick=()=>route?route(playing==='closing'?'stop':'finishButton'):finishLocal();
    function reset(){
      stop();seen=ready=ended=paused=false;game='';cancel();
    }
    host.addEventListener('close',()=>{if(!isLocal())reset();});
    window.addEventListener('pagehide',reset);
    render();
    return {
      start,finish,finishLocal,cancel,reset,armed:()=>!!(armed?.buffer||armed?.system||armed?.pad),
      remoteArm:ctx=>armed?Promise.resolve():arm(ctx),
      bind:fn=>{route=fn;},
      setRemote(value){if(linkedArm!==value){linkedArm=value;render();}},
      set(kind,message){playing=kind;render(message);},
      update(state){
        if(!state)return;
        if(state.game!==game){reset();game=state.game;}
        const changed=ready!==!!state.ready||paused!==!!state.paused;
        ready=!!state.ready;paused=!!state.paused;
        if(!ready){
          if(document.hidden&&playing)stop();
          if(timer){clearTimeout(timer);timer=null;}
          return render('연결 확인 중');
        }
        const wasEnded=ended;
        ended=!!state.ended;
        // A manual closing can start just before the last result arrives.
        if(ended!==wasEnded&&playing&&!(ended&&playing==='closing'))stop();
        if(!ended&&wasEnded)cancel();
        if(!ended&&state.inPlay)seen=true;
        if(armed&&ended&&!seen)cancel();
        if(ended&&paused){
          if(timer){clearTimeout(timer);timer=null;}
        }else schedule();
        if(ended!==wasEnded||changed)render();
      }
    };
  }
  const hex=bytes=>Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
  const nonce=()=>hex(crypto.getRandomValues(new Uint8Array(32)));
  // Bind a readiness hint to this one speaker session, exact court/queue
  // position and four ordered names. It grants no right to play the cue.
  const clipId=async(session,key)=>hex(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode(JSON.stringify([session,key]))));
  const audioKey=rows=>JSON.stringify(rows.map(phraseKey));
  async function identity(m){
    const raw=JSON.stringify([...m.t1,...m.t2].map(n=>n.trim().normalize()));
    return hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw)));
  }
  async function selectors(choice){
    return Promise.all((choice.series||[choice]).map(async({m,rank,place})=>({
      round:+m.round||0,court:Number(place??m.court)||0,rank:rank||0,hash:await identity(m)
    })));
  }
  // Recover the announcement only from the current board. Never accept a
  // phrase or media URL from the wire. Drop it if a lineup changed in transit.
  function matchCue(board,refs){
    if(!board?.operationStarted||board.ended||board.paused||!refs?.length)return;
    const found=[];
    for(const r of refs){
      const test=m=>Number(m.round||0)===r.round&&Number(m.court)===r.court;
      const m=r.rank?board.next?.[r.rank-1]:board.active?.find(test)||board.next?.find(test);
      if(!complete(m)||m.restPass||board.next?.includes(m)&&m.ready!==true||
         r.rank&&r.court&&(m.court&&+m.court!==r.court||board.active?.some(p=>+p.court===r.court)))return;
      const row={...m,court:r.court};
      found.push({m:row,rank:r.rank,place:r.court,phrase:line(row,r.rank,r.court)});
    }
    return found;
  }
  function broadcastPanel(bar,button,pa,controls){
    const dialog=bar.closest('dialog');
    const tool=(title,fn)=>{
      const b=document.createElement('button');
      b.type='button';b.style.cssText=pa.start.style.cssText;b.textContent=title;b.onclick=fn;
      return b;
    };
    const show=(el,visible)=>{el.hidden=!visible;el.style.display=visible?'':'none';};
    const menu=tool('안내방송 ▾',()=>open(panel.hidden));
    const panel=document.createElement('section');
    panel.style.cssText='display:grid;gap:6px;background:#19191c;border:1px solid #58585e;border-radius:18px;padding:10px;position:fixed;bottom:max(20px,env(safe-area-inset-bottom));left:50%;transform:translateX(-50%);z-index:5000;width:min(370px,94vw);max-height:84dvh;overflow:auto;box-shadow:0 12px 80px #000b;box-sizing:border-box';
    const open=value=>{
      show(panel,value);if(value)panel.style.display='grid';
      menu.setAttribute('aria-expanded',String(value));
      if(value)panel.querySelector('button:not([disabled])')?.focus();
    };
    const done=tool('메뉴 닫기',()=>open(false));
    done.style.color='#ccc';done.style.borderColor='#444';
    const extras=[['notice','전체 공지 · 중앙으로'],['closing','종료 방송 · 지금 재생']].map(([kind,label])=>
      tool(label,()=>{open(false);command(kind);}));
    const title=document.createElement('strong');
    title.textContent='안내방송';
    title.style.cssText='font:650 15px/1.4 system-ui;color:#f5f5f7;padding:5px 4px 7px;text-align:center';
    const license=document.createElement('a');
    license.href='./audio/voice-license.txt';license.target='_blank';license.rel='noopener noreferrer';
    license.textContent='3번 성우 · AI 합성음 이용 조건';
    license.style.cssText='color:#c2c2ca;font-size:13px;text-align:center;padding:6px';
    panel.append(title,pa.start,...extras,pa.finish,done,license);
    bar.prepend(menu);bar.append(panel);open(false);
    dialog.addEventListener('click',e=>{if(!panel.hidden&&e.target!==menu&&!panel.contains(e.target))open(false);});
    dialog.addEventListener('cancel',e=>{if(!panel.hidden){e.preventDefault();open(false);}});
    const link=tool('스피커 연결',pair),off=tool('■ 중지',()=>command('stop'));
    off.setAttribute('aria-label','방송 중지');
    const status=document.createElement('output');
    status.style.cssText='font:650 14px/1.3 system-ui;color:#ffb478;overflow-wrap:anywhere';
    status.setAttribute('aria-live','polite');
    const hint=message=>{status.textContent=message;show(status,!!message);};
    const form=document.createElement('section'),code=document.createElement('input');
    code.type='text';code.inputMode='numeric';code.autocomplete='off';code.maxLength=6;
    code.placeholder='임원 폰의 6자리';code.setAttribute('aria-label','스피커 연결 번호');
    code.style.cssText='width:150px;color:white;border:1px solid #777;background:#202024;font:600 16px system-ui;min-height:44px;border-radius:10px;text-align:center';
    const connect=tool('연결',join);
    form.append(code,connect);
    code.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();join();}};
    // Keep setup visible before the first court, including on short screens.
    const dock=document.createElement('section');
    const self=tool('이 기기로 방송',activate);
    self.className='pa-self';
    const help=document.createElement('small');
    dock.className='pa-picker';
    dock.style.cssText='display:flex;gap:6px 12px;align-items:center;flex-wrap:wrap;margin:8px 0 4px';
    help.style.cssText='font:500 14px/1.4 system-ui;color:#c9c9cf;flex:1 1 145px';
    self.style.cssText+=';background:#ff9b51;color:#19191d;font-weight:750;border-color:#ffad71';
    form.style.cssText='display:flex;align-items:center;gap:6px;flex-wrap:wrap';
    form.setAttribute('aria-label','스피커 연결');
    dock.append(self,help,form);
    show(dock,false);
    if(typeof button.parentElement?.after==='function')button.parentElement.after(dock);
    else bar.prepend(dock);
    bar.append(link);button.after(off,status);
    status.style.cssText+=';max-width:93%;position:fixed;bottom:max(102px,env(safe-area-inset-bottom));right:14px;z-index:4;background:#222226f5;border:1px solid #ff923d70;border-radius:12px;padding:8px 12px;pointer-events:none';
    off.style.fontSize='14px';
    const fit=document.createElement('style');
    fit.textContent='@media(max-width:599px){body #fieldBoard header:has(.pa-stop:not([hidden])),body #clubPublicBoard:has(.cb-voice) header:has(.pa-stop:not([hidden])){grid-template-columns:minmax(0,1fr) auto auto auto;gap:3px}body :is(#clubPublicBoard,#fieldBoard) header:has(.pa-stop:not([hidden])) button:not(.cb-voice,#fieldBoardMic){font-size:14px!important;padding:6px!important}}';
    off.className='pa-stop';bar.append(fit);
    for(const el of [off,status,link,form])show(el,false);
    let current,route,unit,generation=0,checking,pending,linkCode,linked=false;
    let schedule,timeout,lastTip,setting=false,paired=false,opening;
    function picker(){
      if(route?.local){show(dock,false);show(link,false);return;}
      const direct=!!(route?.operatorGame&&route?.send),viewer=!!route?.receive&&!direct;
      show(dock,direct||viewer);
      if(!direct&&!viewer)return;
      self.disabled=!!opening||!current?.ready||(!unit&&direct&&linked);
      self.textContent=unit?'방송 해제':opening?'연결 중…':direct&&linked?'스피커 연결됨':
        viewer&&!form.hidden?'입력 닫기':'이 기기로 방송';
      self.setAttribute('aria-pressed',String(!!unit));
      self.style.opacity=self.disabled&&!linked?'.65':'1';
      help.textContent=unit?'이 기기로 방송 중 · 화면을 켜 두세요':direct?
        (linked?'이 화면에서 코트를 눌러 호명하세요':'스피커를 연결한 기기에서만 누르세요'):
        (form.hidden?'임원 폰의 6자리 번호로 연결':'폰 대진판의 스피커 연결 번호를 입력하세요');
      if(direct){
        show(link,!unit&&!linked&&!opening);
        link.textContent=linkCode?'연결 취소':'조회용 패드 연결 번호';
      }else show(link,false);
    }
    const messages={busy:'방송 중 · 먼저 중지하세요',duplicate:'중복 호명 생략',playing:'스피커 재생 중',
      error:'재생 실패 · 대진과 음성 확인',ended:'방송 완료',stopped:'방송 중지됨',
      superseded:'이전 요청 취소됨',unconfirmed:'재생 미확인 · 연결 확인',offline:'스피커 연결 확인',pairing:'아이패드에서 연결하세요'};
    const tip=text=>{
      clearTimeout(lastTip);hint(text);
      lastTip=setTimeout(()=>hint(''),4000);
    };
    const local=(kind,choice,unlocked)=>{
      if(kind==='call')controls.toggle(choice,null,unlocked);
      else if(kind==='stop')controls.stop();
      else if(kind==='finishButton')pa.finishLocal();
      else controls.pa(kind);
    };
    function refresh(s){
      if(!route?.send)return;
      if(unit?.direct){
        if(s.state!=='connected'||s.session!==unit.session)disconnect('방송 연결이 끝났습니다');
        else picker();
        return;
      }
      const was=linked;
      linked=s.state==='connected';
      show(off,linked);
      link.textContent=linked?'스피커 연결됨':s.state==='pairing'&&linkCode?'연결 취소':'스피커 연결';
      pa.setRemote(linked&&s.armed);
      if(linked){
        linkCode='';
        paired=true;
        if(!was){pa.cancel();controls.stop();controls.remote(true);tip('스피커 연결됨');}
      }else if(s.state==='pairing'&&linkCode)hint('아이패드에 입력 · '+linkCode);
      else if(was)hint('스피커 연결 끊김 · 다시 연결하세요');
      else if(linkCode){linkCode='';hint('연결 번호 만료');}
      picker();
    }
    async function statusCheck(){
      if(!route?.send||checking||setting||pending||unit||opening||document.hidden||!dialog.open)return;
      const g=generation,task=checking=route.send({action:'status'});
      try{const info=await task;if(checking===task&&g===generation&&!setting&&!pending)refresh(info);}
      catch{if(checking===task&&g===generation&&linked)hint('스피커 연결 확인 중');}
      finally{if(checking===task)checking=null;}
    }
    async function command(kind,choice){
      open(false);
      if(opening)return;
      if(route?.local)return controls.device(kind,choice);
      if(unit&&!unit.direct){
        if(kind==='stop'){controls.stop();if(current.ended)pa.cancel();}
        else tip('임원 폰에서 방송해 주세요');
        return;
      }
      if(!route?.send&&(!choice||!route?.lines))return local(kind,choice);
      if(pending&&kind==='call'&&!controls.active()){
        pending=null;return tip('호명 준비 취소');
      }
      if(setting||(pending&&kind!=='stop'))return;
      if(kind==='stop'&&controls.active())return controls.stop();
      const g=generation,id=nonce();pending=id;
      const valid=()=>pending===id&&generation===g&&dialog.open&&!document.hidden;
      let unlocked;
      try{
        if(choice&&!linked&&!controls.active()&&route.lines){
          // On iOS, unlock during the user's tap, before the first network await.
          try{
            unlocked=openBroadcastContext();
            unlocked.resume().catch(()=>{});
          }catch{}
        }
        if(choice&&route.lines&&!controls.active()){
          hint('3번 성우 준비 중 · 다시 누르면 취소');
          const ready=await controls.wait(choice,valid,90000);
          if(!valid())return;
          if(!controls.available(choice))return tip('대진이 바뀌었습니다');
          if(!ready)return tip('성우 준비가 지연됩니다 · 다시 눌러 주세요');
        }
        if(!route?.send){
          hint('');return local(kind,choice,unlocked);
        }
        clearTimeout(lastTip);hint('방송 확인 중…');
        const [s,rows]=await Promise.all([route.send({action:'status'}),choice?selectors(choice):[]]);
        if(!valid())return;
        const receiving=unit;
        refresh(s);
        if(receiving&&receiving!==unit)return;
        if(s.state==='local'&&!paired){
          if(choice&&!route.lines){await controls.wait(choice,valid,1300);if(!valid())return;}
          hint('');
          if(choice&&!controls.available(choice))return tip('대진이 바뀌었습니다');
          return local(kind,choice,unlocked);
        }
        if(!linked)return tip(messages[s.state]||'스피커를 다시 연결하세요');
        if(kind==='finishButton')kind=s.armed?'disarm':current.ended?'closing':'arm';
        const result=await route.send({action:'send',kind,id,session:s.session,after:s.seq,rows});
        if(!valid())return;
        if('armed' in result)pa.setRemote(result.armed);
        tip(result.state==='ended'&&kind==='arm'?'종료 방송 예약됨':result.state==='ended'&&kind==='disarm'?
          '예약 취소됨':messages[result.state]||'재생 확인 필요');
      }catch{if(valid())tip('임원 권한과 스피커 연결을 확인하세요');}
      finally{
        if(unlocked&&!controls.owns(unlocked))try{unlocked.close().catch(()=>{});}catch{}
        if(pending===id)pending=null;
      }
    }
    // An officer may also be the receiver. Only a tap unlocks iOS audio.
    // Do not expose a pairing number or promote an ordinary spectator.
    const validOpen=(u,g)=>opening===u&&g===generation&&dialog.open&&!document.hidden&&current?.ready;
    function release(u){
      if(u.gameId)request(u,'release').catch(()=>{});
      u.ctx?.close().catch(()=>{});
    }
    async function activate(){
      if(unit||!route?.operatorGame)return pair();
      if(!route.send||setting||pending||opening||linked||!current?.ready||document.hidden||!dialog.open)return;
      const g=generation,u={device:nonce(),seq:0,direct:true,gameId:route.operatorGame,send:route.send};
      clearTimeout(lastTip);checking=null;opening=u;picker();hint('');
      try{
        u.ctx=openBroadcastContext();
        await u.ctx.resume();
        if(!validOpen(u,g)||u.ctx.state!=='running')throw Error('audio');
        const result=await u.send({action:'activate',device:u.device});
        if(result?.activated)u.session=result.session;
        if(!validOpen(u,g))return;
        if(!result?.activated){
          if(result?.state==='connected'){
            refresh(result);tip('다른 기기에서 방송 중입니다');return;
          }
          throw Error('receiver');
        }
        if(result.state!=='connected'||!result.session||u.ctx.state!=='running')throw Error('audio');
        u.seq=result.seq||0;
        controls.stop();pa.cancel();controls.remote(false);
        unit=u;linked=paired=true;linkCode='';show(link,false);show(off,true);
        tip('이 기기로 방송 중');poll(u);prepare();
      }catch{
        if(validOpen(u,g))hint('방송을 연결하지 못했습니다. 운영 권한과 소리 설정을 확인하세요.');
      }finally{
        if(unit!==u)release(u);
        if(opening===u){opening=null;picker();}
      }
    }
    async function pair(){
      clearTimeout(lastTip);
      if(unit)return disconnect();
      if(!route?.send){
        show(form,form.hidden);picker();if(!form.hidden)code.focus();
        return;
      }
      if(setting||pending||opening)return;
      // A status read started before linking can arrive after the new code.
      checking=null;
      setting=true;const g=generation;
      try{
        const s=await route.send({action:linkCode?'local':'link'});
        if(g!==generation)return;
        linkCode=s.code||'';refresh(s);
        hint(s.code?'아이패드에 입력 · '+linkCode:linked?'연결 해제는 아이패드에서 하세요':'연결 취소됨');
        if(linkCode)link.textContent='연결 취소';
      }catch{if(g===generation)hint('임원 권한과 연결을 확인하세요');}
      finally{if(g===generation)setting=false;}
    }
    async function request(u,action,data={}){
      // Keep the receiver tied to the same private game and authority even
      // if the dialog closes or changes route while a request is in flight.
      const vault=/^[PN][a-f0-9]{32}$/.test(u.gameId);
      if(u.direct){
        data={...data,operatorReceiver:true,session:u.session};
        if(action!=='release')return u.send({action,device:u.device,...data});
        // Only revoke this receiver. Closing a dialog drops its sender grant.
        if(!u.gameId)return;
      }else if(vault){
        if(typeof u.request!=='function')throw Error('receiver');
        return u.request({action,...data,gameId:u.gameId,device:u.device});
      }
      const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),14000);
      try{
        const res=await fetch('https://us-central1-kokmatch-23b31.cloudfunctions.net/'+(vault?'vaultBroadcast':'courtBroadcast'),{
          method:'POST',headers:{'Content-Type':'application/json'},credentials:'omit',referrerPolicy:'no-referrer',
          keepalive:action==='release',signal:controller.signal,body:JSON.stringify({data:{action,...data,gameId:u.gameId,device:u.device}})});
        const body=await res.json();
        if(!res.ok||!body.result)throw Error('receiver');
        return body.result;
      }finally{clearTimeout(timer);}
    }
    // Prime exactly one elected speaker. No audio is played during setup.
    // A readiness report must never block a poll, renew the lease, or send a cue.
    function prepare(){
      const u=unit;
      if(!u?.session||!route?.lines||!dialog.open||document.hidden)return;
      const running=current?.ready&&!current.ended&&u.ctx.state==='running';
      const rows=running?boardRows(current.board).filter(controls.exact).slice(0,64):[];
      const keys=rows.map(phraseKey);
      const wanted=current.board?.round?team(current.board,m=>m.ready&&!m.restPass):[];
      const all=wanted.length>1?speechRows(batch(wanted)):[];
      const upcoming=nextRoundRows(current.board);
      const stamp=JSON.stringify([keys,audioKey(all),audioKey(upcoming)]);
      if(u.stamp===stamp)return;
      u.stamp=stamp;
      const revision=u.revision=(u.revision||0)+1;
      const valid=()=>u===unit&&u.revision===revision&&dialog.open&&!document.hidden;
      if(!u.chime&&running)u.chime=controls.chime(u.ctx).catch(()=>{u.chime=null;return null;});
      const cache=new Map(),old=u.buffers;
      let space=14700*420; // bound decoded samples, even for a very large queue
      const preload=items=>{
        const k=audioKey(items);
        if(!items.length||cache.has(k)||space<=0)return;
        try{
          const buf=old?.get(k)||controls.clip(items,u.ctx);
          if(buf&&buf.length<=space){cache.set(k,buf);space-=buf.length;}
        }catch{} // Validated WAV is still available for the ordinary decode path.
      };
      if(running&&all.length&&all.every(controls.exact))preload(all);
      // Mix the next entire round ahead of the handoff, including courts
      // whose players are still busy. Playback still requires live eligibility.
      if(running&&upcoming.length>1&&upcoming.every(controls.exact))preload(upcoming);
      for(const m of rows)preload([m]);
      u.buffers=cache;
      const report=async()=>{
        const clips=await Promise.all(keys.map(k=>clipId(u.session,k)));
        if(clips.length&&u.chime)await u.chime;
        if(!valid())return;
        const result=await request(u,'prepared',{session:u.session,revision,clips});
        if(!result?.ok)throw Error('speaker');
      };
      report().catch(()=>{
        if(!valid())return;
        // The next board refresh can retry a transient failure, at a bounded rate.
        setTimeout(()=>{if(valid())u.stamp=null;},4500);
      });
    }
    function disconnect(reason='스피커 연결 해제'){
      const old=unit;unit=null;clearTimeout(timeout);
      if(!old)return;
      controls.stop();pa.cancel();release(old);
      if(old.direct){
        paired=linked=false;checking=null;pending=null;pa.setRemote(false);show(off,false);
      }
      link.textContent='이 기기로 방송';picker();hint(reason);
      button.disabled=!current?.ready;
    }
    async function join(){
      if(connect.disabled||unit||!route?.receive||!current?.ready)return;
      if(!/^\d{6}$/.test(code.value))return hint('연결 번호 6자리를 입력하세요');
      const g=generation,u={device:nonce(),seq:0,request:route.request};
      connect.disabled=true;opening=u;picker();
      try{
        u.ctx=openBroadcastContext();
        const [gameId]=await Promise.all([route.receive(),u.ctx.resume()]);
        if(!validOpen(u,g)||u.ctx.state!=='running')throw Error('closed');
        u.gameId=gameId;
        const joined=await request(u,'join',{code:code.value});u.session=joined.session;
        if(!validOpen(u,g)){
          request(u,'release').catch(()=>{});throw Error('closed');
        }
        controls.stop();pa.cancel();unit=u;
        link.textContent='스피커 해제';code.value='';show(form,false);
        tip('스피커 연결됨');poll(u);prepare();
      }catch{
        u.ctx?.close().catch(()=>{});
        if(g===generation)hint('번호·경기를 확인하고 다시 연결하세요');
      }finally{if(opening===u){opening=null;connect.disabled=false;picker();}}
    }
    const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    async function poll(u){
      let failed=0;
      while(u===unit){
        clearTimeout(timeout);
        timeout=setTimeout(()=>{if(unit===u)disconnect('연결 지연 · 다시 연결하세요');},19000);
        try{
          const msg=await request(u,'poll',{seq:u.seq});
          if(u!==unit)return;
          failed=0;
          if(!(msg.seq>u.seq))continue;
          u.seq=msg.seq;
          if(msg.idle)continue;
          receive(u,msg).catch(()=>{if(unit===u&&msg.seq===u.seq)ack(u,msg.seq,'error');});
        }catch{
          if(u!==unit)return;
          if(++failed>=2||document.hidden)return disconnect('연결 끊김 · 다시 연결하세요');
          controls.stop();hint('방송 연결 재확인 중');await delay(700);
        }
      }
    }
    function ack(u,seq,phase){
      if(unit!==u||seq!==u.seq)return;
      if(phase==='playing')hint('스피커 재생 중');
      else tip(phase==='error'?'재생 실패 · 대진과 음성 확인':'스피커 연결됨');
      u.sentArmed=pa.armed();
      request(u,'ack',{seq,phase,armed:u.sentArmed}).catch(()=>{
        if(u===unit&&seq===u.seq)hint('재생 상태 전송 실패');
      });
    }
    async function receive(u,msg){
      const seq=msg.seq,valid=()=>unit===u&&u.seq===seq&&dialog.open&&!document.hidden;
      const signal=p=>ack(u,seq,p);
      if(msg.kind==='stop'){
        // Stopping a player call must not silently throw away the closing reservation.
        controls.stop();
        if(current.ended)pa.cancel();
        return signal('stopped');
      }
      const until=Date.now()+Math.min(msg.ttl,4500);
      if(!valid()||!current.ready||!(msg.ttl>0)||u.ctx.state!=='running')return signal('error');
      if(msg.kind==='closing'&&(!current.ended||pa.armed()))return signal('error');
      if(msg.kind==='disarm'){pa.cancel();return signal('ended');}
      if(msg.kind==='arm'){
        if(current.ended)return signal('error');
        await pa.remoteArm(u.ctx);
        if(valid())signal(pa.armed()?'ended':'error');
        return;
      }
      if(controls.active())return signal('error');
      let choice,signature;
      if(msg.kind==='call'){
        let items;
        for(let i=0;i<10;i++){
          if(!valid())return;
          items=matchCue(current.board,msg.rows);
          if(items&&(await Promise.all(items.map(c=>identity(c.m)))).every((h,j)=>h===msg.rows[j].hash))break;
          items=null;
          if(!i)route.refresh?.();
          await delay(180);
        }
        if(!items)return signal('error');
        signature=JSON.stringify(items.map(c=>c.phrase));
        choice=batch(items);
      }
      if(choice&&route?.lines){
        const validCue=()=>valid()&&Date.now()<until&&current.ready&&
          JSON.stringify(matchCue(current.board,msg.rows)?.map(c=>c.phrase))===signature;
        controls.pullCue(choice,route,validCue).catch(()=>{});
        if(!await controls.wait(choice,validCue,Math.max(0,until-Date.now()-180),true))return signal('error');
      }
      const fresh=()=>valid()&&current.ready&&(!signature||
        JSON.stringify(matchCue(current.board,msg.rows)?.map(c=>c.phrase))===signature);
      if(!fresh()||Date.now()>=until)return signal('error');
      const remote={ctx:u.ctx,signal,fresh,until,
        chime:u.chime,buffer:choice&&u.buffers?.get(audioKey(speechRows(choice)))};
      if(choice)controls.toggle(choice,remote);
      else await controls.notice(msg.kind,remote);
    }
    function reset(){
      generation++;opening=null;connect.disabled=false;disconnect();clearInterval(schedule);clearTimeout(lastTip);schedule=null;
      show(dock,false);
      if(paired)controls.remote(false);
      route=checking=pending=null;linkCode='';setting=paired=linked=false;show(form,false);code.value='';
      pa.setRemote(false);open(false);show(off,false);show(link,false);hint('');
    }
    dialog.addEventListener('close',reset);
    window.addEventListener('pagehide',reset);
    document.addEventListener('visibilitychange',()=>{
      if(document.hidden&&opening){opening=null;connect.disabled=false;picker();}
      if(document.hidden&&unit)disconnect('화면이 닫혀 연결 해제');
      if(!document.hidden)statusCheck();
    });
    return {command,prepare,update(state){
      current=state;
      if(route?.key!==state.broadcast?.key){
        reset();
        route=state.broadcast;
        if(route){
          show(link,!!(route.send||route.receive));link.textContent=route.send?'스피커 연결':'이 기기로 방송';
          if(route.send){
            statusCheck();
            schedule=setInterval(statusCheck,9000);
          }
        }
      }else route=state.broadcast;
      picker();
      if(unit&&!state.ready)controls.stop();
      if(unit?.sentArmed&&!pa.armed()&&unit.seq){
        unit.sentArmed=false;
        request(unit,'ack',{seq:unit.seq,phase:'ended',armed:false}).catch(()=>{});
      }
      for(const b of extras)b.disabled=!state.ready;
      // Paired receivers keep their existing server-side end-of-game rule.
      show(extras[1],!state.ended&&!route?.send&&!route?.receive);
      if(unit&&!unit.direct&&!controls.active())button.disabled=true;
    },receiver:()=>!!unit,passive:()=>!!unit&&!unit.direct};
  }
  // The browser owns audio focus. Never pause, unmute or start another app.
  // Store a preference for this browser, independent of game and officer.
  // The installed app previously defaulted to mixing. Start it in priority
  // once, independently of Safari/Kakao, and remember any subsequent choice.
  // Only the iPad player supplies this handler. No game credentials, URLs or
  // roster data cross the bridge. Each play carries a single verified take.
  const pad=globalThis.window?.webkit?.messageHandlers?.mintonAudioV1;
  const padAudio=typeof pad?.postMessage==='function';
  const musicPreferenceKey=installedApple()?'km.broadcast.installed.v2':'km.broadcast.music.v1';
  const audioOptions=[
    ['playback','방송 우선','다른 앱의 음악을 멈춥니다. 방송 후 필요하면 제어센터에서 다시 재생하세요.'],
    ['transient-solo','잠시 멈춤','음악이 자동으로 재개되지 않을 수 있어요.'],
    ['transient','함께 재생','무음 모드를 끄세요. 멈춘 음악은 한 번 다시 켜세요. 종료 방송은 안내만 나와요.'],
    ['system','기기 음성','기기에 따라 음악이 멈출 수 있어요. 이때는 함께 재생을 선택한 뒤 음악을 다시 켜세요.']
  ];
  let savedAudio,routeUnavailable=false;
  function audioSession(){
    try{
      const session=globalThis.navigator?.audioSession;
      if(typeof session?.type==='string')return session;
    }catch{}
  }
  // iPadOS home-screen apps cannot tell the interrupted music app to resume.
  function installedApple(){
    const nav=globalThis.navigator;
    return nav?.standalone===true||!!(globalThis.window?.matchMedia?.('(display-mode: standalone)')?.matches&&
      (/iPad|iPhone|iPod/.test(nav?.userAgent)||(/Macintosh/.test(nav?.userAgent)&&nav?.maxTouchPoints>1)));
  }
  // On some iPadOS versions speech has its own mixable audio session.
  // Keep this opt-in. It cannot force an interrupted music player to resume.
  function supportsSpeech(){
    return installedApple()&&typeof window.speechSynthesis?.speak==='function'&&
      typeof window.speechSynthesis.getVoices==='function'&&typeof window.SpeechSynthesisUtterance==='function';
  }
  function koreanVoice(synth){
    const score=v=>(/유나|yuna/i.test(v.name)?4:0)+(/premium|고품질|enhanced|향상/i.test(v.name)?2:0)+(v.default?1:0);
    return synth.getVoices().filter(v=>/^ko([-_]KR)?$/i.test(v.lang)&&v.localService)
      .sort((a,b)=>score(b)-score(a))[0];
  }
  const speechMode=()=>!padAudio&&audioMode()[0]==='system';
  const spokenMessages={
    testVoice:'안내 방송 시험 중. 방송이 끝나면, 음악이 들리는지 확인해 주세요.',
    warmup:'잠시 후, 경기를 시작합니다. 난타와 연습 경기를 마무리해 주시기 바랍니다.',
    finish:'진행 중인 경기를 마무리해 주시기 바랍니다.',
    notice:'잠시 안내 말씀 드립니다. 회원 여러분은 중앙으로 모여 주시기 바랍니다.',
    closing:'오늘 경기를 모두 마쳤습니다. 함께해 주신 여러분, 수고 많으셨습니다. 사용한 셔틀콕을 모아 주시고, 코트와 주변을 깨끗이 정리해 주시기 바랍니다.'
  };
  let speechStarted=false,nextSpeechAt=0;
  function cancelSpeech(){
    // A late WebKit cancellation can also end a new utterance submitted
    // in the same turn. Delay only a restart inside this short window.
    nextSpeechAt=Date.now()+180;
    window.speechSynthesis?.cancel();
  }
  function prepareSpeech(){
    // WebKit requires a gesture on the first speak. An automatic call has
    // to wait for the server. Unlock once, with no names or audible media.
    try{
      const synth=window.speechSynthesis;
      if(speechStarted||synth.speaking||synth.pending)return;
      const voice=koreanVoice(synth);
      if(!voice)return;
      const silent=new window.SpeechSynthesisUtterance('');
      silent.voice=voice;silent.volume=0;
      synth.speak(silent);cancelSpeech();
      speechStarted=true;
    }catch{}
  }
  function audioMode(){
    let value=savedAudio;
    try{value??=localStorage.getItem(musicPreferenceKey);}catch{}
    if(value==='system'&&!supportsSpeech())value='playback';
    if(installedApple()&&value!=='transient'&&value!=='system')value='playback';
    return audioOptions.find(([mode])=>mode===value)||audioOptions[0];
  }
  function musicSettings(grid,refresh){
    const row=document.createElement('label'),title=document.createElement('span');
    const select=document.createElement('select'),hint=document.createElement('small');
    row.className='pa-music';title.textContent='외부 음악';
    select.setAttribute('aria-label','방송 중 외부 음악');
    for(const [mode,name] of audioOptions){
      if(installedApple()&&mode==='transient-solo')continue;
      if(mode==='system'&&!supportsSpeech())continue;
      const option=document.createElement('option');
      option.value=mode;option.textContent=name;select.append(option);
    }
    const render=()=>{
      const [mode,,help]=audioMode();
      select.value=mode;
      hint.textContent=routeUnavailable?'이 브라우저에서 음악 설정을 적용하지 못했어요.':help;
    };
    select.onchange=()=>{
      savedAudio=select.value;routeUnavailable=false;
      try{localStorage.setItem(musicPreferenceKey,savedAudio);savedAudio=undefined;}catch{}
      render();refresh();
    };
    render();row.append(title,select,hint);grid.append(row);
  }
  function requestAudio(item){
    const session=audioSession();
    if(!session)return;
    const [mode]=audioMode();
    if(mode==='system')return;
    try{
      const before=session.type;
      if(before===mode){routeUnavailable=false;return;}
      if(!['auto','ambient','transient'].includes(before)){routeUnavailable=true;return;}
      if(mode==='playback')session.type='playback';
      else session.type=mode;
      routeUnavailable=session.type!==mode;
      if(!routeUnavailable)Object.assign(item,{session,mode,before});
    }catch{routeUnavailable=true;}
  }
  function releaseAudio(item){
    if(item.group){
      const group=item.group;item.group=null;
      if(--group.count>0)return;
      if(mixing===group)mixing=null;
      item=group;
    }
    try{if(item.session&&item.session.type===item.mode)item.session.type=item.before;}catch{}
  }
  // A closing reservation or the next court can already be preparing while
  // a call plays. Don't restore a former route until every user is done.
  let mixing;
  function acquireMix(holder){
    if(!audioSession())return;
    if(!mixing){
      mixing={count:0};
      requestAudio(mixing);
    }
    holder.group=mixing;
    mixing.count++;
  }
  function openBroadcastContext(){
    const Ctx=window.AudioContext||window.webkitAudioContext;
    if(audioMode()[0]!=='transient')return new Ctx();
    const holder={};
    acquireMix(holder);
    let ctx;
    try{ctx=new Ctx();}
    catch(e){releaseAudio(holder);throw e;}
    if(!holder.group||!ctx.addEventListener){releaseAudio(holder);return ctx;}
    function closed(){
      if(ctx.state!=='closed')return;
      ctx.removeEventListener('statechange',closed);
      releaseAudio(holder);
    }
    ctx.addEventListener('statechange',closed);
    return ctx;
  }
  // Raise quieter syllables by up to 5 dB, with a smooth knee on peaks.
  // Work on a copy so replay never amplifies a previously processed take.
  function clearVoice(ctx,buffer,seconds=buffer.duration,keepTail=false){
    const length=Math.min(buffer.length,Math.ceil(seconds*buffer.sampleRate));
    const out=ctx.createBuffer(buffer.numberOfChannels,keepTail?buffer.length:length,buffer.sampleRate);
    for(let c=0;c<buffer.numberOfChannels;c++){
      const src=buffer.getChannelData(c),dst=out.getChannelData(c);
      if(keepTail&&length<buffer.length)dst.set(src.subarray(length),length);
      for(let i=0;i<length;i++){
        const x=src[i]*1.78,a=Math.abs(x);
        dst[i]=a<=.55?x:Math.sign(x)*(.55+.35*Math.tanh((a-.55)/.35));
      }
    }
    return out;
  }
  const kakaoPlayer=/KAKAOTALK/i.test(globalThis.navigator?.userAgent||'');
  const soundHint='소리가 안 나면 미디어 음량 확인 · 카톡 ⋯ → 기본 브라우저로 열기';
  // Only the tab which submitted the finish can create a ticket. A snapshot,
  // reconnect or a second phone observing the same match never starts audio.
  function handoffQueue({idle,play,played,cancelCurrent,report,changed}){
    let state,enabled=true,scope,scheduled=false;
    const jobs=new Set();
    const allowed=()=>enabled&&state?.autoScope&&state.ready&&!state.ended&&!state.sample&&
      state.board?.operationStarted&&!state.board.paused&&!document.hidden;
    function drop(j){
      if(!jobs.delete(j))return;
      changed?.();
      clearTimeout(j.timeout);
      if(j.ctx&&j.ctx.state!=='closed')try{j.ctx.close().catch(()=>{});}catch{}
    }
    function clear(){for(const j of jobs)drop(j);}
    function wake(){
      if(!scheduled&&jobs.size){
        scheduled=true;
        queueMicrotask(()=>{scheduled=false;pump();});
      }
    }
    function set(value){
      enabled=value;
      if(!enabled){clear();cancelCurrent();}
    }
    function update(c){
      if(scope!==c.autoScope){
        clear();scope=c.autoScope;
        if(scope){
          let on=true;
          try{on=localStorage.getItem(scope)!=='off';}catch{}
          enabled=on;
        }
      }
      if(c.key!==state?.key)clear();
      state=c;
      if(!allowed())clear();else wake();
    }
    function switchMode(){
      set(!enabled);
      try{if(scope)localStorage.setItem(scope,enabled?'on':'off');}catch{}
      return enabled;
    }
    const same=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===2&&b.length===2&&a.every((x,i)=>x===b[i]);
    function pump(){
      if(!allowed())return clear();
      for(const j of jobs){
        if(!j.target)continue;
        const target=j.target;
        const m=state.board.active.find(r=>+r.court===j.court);
        // The legacy link can receive its acknowledgement before the new board.
        if(!m||m.id===j.old)continue;
        const choice=state.courts.find(c=>c.m.id===m.id&&whichCourt(c)===j.court);
        if(!choice||m.id!==target.matchId||m.startedAt!==target.startedAt||
           m.autoHandoffSourceMatchId!==j.old||m.autoHandoffSource!=='official-complete'||
           !complete(m)||m.restPass||!same(m.t1Ids,target.team1Ids)||!same(m.t2Ids,target.team2Ids)||
           state.board.drainingCourtIds?.map(Number).includes(j.court)||played(choice)){
          drop(j);continue;
        }
        if(!idle()||!j.unlocked)return;
        jobs.delete(j);clearTimeout(j.timeout);changed?.();
        if(!padAudio&&(j.system!==speechMode()||!j.system&&j.ctx?.state!=='running')){
          try{j.ctx?.close().catch(()=>{});}catch{}
          report(j.court);continue;
        }
        play(choice,j.ctx);
        return;
      }
    }
    function begin(old,id){
      if(!allowed()||!old?.id||!id||!old.court||!state.board.active.some(m=>m.id===old.id&&+m.court===+old.court))return;
      if([...jobs].some(j=>j.old===old.id))return;
      const j={old:old.id,court:+old.court,system:speechMode()};
      jobs.add(j);changed?.();
      j.timeout=setTimeout(()=>{drop(j);wake();},18000);
      // Unlock inside the officer's gesture. Don't play before the receipt.
      if(padAudio)j.unlocked=true;
      else if(j.system){prepareSpeech();j.unlocked=true;}
      else try{
        j.ctx=openBroadcastContext();
        const done=()=>{j.unlocked=true;wake();};
        Promise.resolve(j.ctx.resume()).then(done,done);
      }catch{j.unlocked=true;}
      return receipt=>{
        if(!jobs.has(j)||j.target)return;
        const r=receipt?.serverResult;
        const item=receipt?.status==='applied'&&receipt.requestId===id&&r?.completedMatchId===j.old&&
          [r.autoEnter,...(r.autoEntries||[])].find(x=>x?.sourceMatchId===j.old&&+x.court===j.court&&x.matchId);
        if(!item){drop(j);wake();return;}
        j.target=item;
        clearTimeout(j.timeout);
        j.timeout=setTimeout(()=>{drop(j);wake();report(j.court);},30000);
        if(!j.unlocked)setTimeout(()=>{if(jobs.has(j)&&!j.unlocked){drop(j);wake();report(j.court);}},2500);
        wake();
      };
    }
    function manual(choice){
      for(const row of choice?.series||[choice])if(row)for(const j of jobs)if(whichCourt(row)===j.court)drop(j);
    }
    return {begin,manual,clear,wake,update,switchMode,enabled:()=>enabled,pending:()=>jobs.size>0};
  }
  // iPadOS may report a desktop user agent. A wide screen alone is not an iPad.
  function isIPad(){
    const nav=globalThis.navigator,ua=nav?.userAgent||'';
    if(/iPhone|iPod|Android/i.test(ua))return false;
    return /iPad/i.test(ua)||!!(nav?.maxTouchPoints>1&&(nav.platform==='MacIntel'||/Macintosh/i.test(ua)));
  }
  function create(button,status){
    if(!isIPad()){
      if(button){button.hidden=true;if(button.style)button.style.display='none';}
      return;
    }
    let remotePanel,available=new Set(),active=null,preferred='',first='';
    let listener,waiting,localKey;
    const changed=()=>{remotePanel?.prepare();listener?.();};
    const music=background(button,status,changed);
    const announced=new Set();
    const automatic=handoffQueue({
      changed:()=>listener?.(),
      idle:()=>!active&&!waiting,played:choice=>announced.has(key(choice)),
      play:(choice,ctx)=>devicePlay('automatic',choice,ctx),
      cancelCurrent:()=>{if(active?.automatic||waiting?.automatic)stopDevice();},
      report:n=>{if(!document.hidden)globalThis.toast?.(n+'코트는 방송에서 직접 호명하세요.');}
    });
    // IDs disambiguate two consecutive games with identical names and court.
    const key=c=>c.series?JSON.stringify(c.series.map(key)):JSON.stringify([c.m?.round,c.m?.num,c.m?.id,c.m?.queueId,c.m?.startedAt,c.phrase]);
    let caption=button.textContent||'호명 대기',canCall=false;
    const pa=music&&sessionPA(music.bar,playPA,()=>stop(),music.local);
    function stop(item=active,cancel=true){
      if(!item||item!==active)return;
      active=null;music?.prefer(null);automatic.wake();
      if(item.timer)clearTimeout(item.timer);
      if(item.pending)clearTimeout(item.pending);
      if(item.startup)clearTimeout(item.startup);
      item.download?.abort();
      if(item.padId){
        // Detach before stopping so an old completion cannot affect a replay.
        window.removeEventListener('mintonAudioStarted',item.onPadStart);
        if(cancel)try{Promise.resolve(pad.postMessage({id:item.padId,kind:'stop'})).catch(()=>{});}catch{}
        item.padId=null;
      }
      if(item.source){item.source.onended=null;if(cancel||item.error)try{item.source.stop();}catch{}}
      if(item.ctx)item.ctx.close().catch(()=>{});
      if(item.notice){item.notice.onended=item.notice.onerror=null;item.notice.pause();}
      if(item.player){
        const player=item.player;
        player.onended=player.onerror=player.onplaying=player.ontimeupdate=player.onpause=player.onvolumechange=null;
        player.pause();
        // Release the media resource before WebKit goes back to auto.
        if(item.session&&item.mode!=='playback'){
          try{player.removeAttribute('src');player.load();}catch{}
        }
        if(item.url)URL.revokeObjectURL(item.url);
      }
      if(item.pa){
        music.closing(false);pa.set('',item.error);
        button.disabled=!canCall;
      }
      music?.setDuck(false);
      if(!cancel&&!item.pa)preferred='';
      if(cancel&&item.speaking&&!item.player)try{cancelSpeech();}catch{}
      releaseAudio(item);
      button.textContent=caption;
      button.setAttribute('aria-pressed','false');
      button.className='court-call';
      item.remote?.signal(item.error?'error':cancel?'stopped':'ended');
      listener?.(item.error?(item.pa||item.system||item.pad?item.error:'재생 실패 · 소리 설정을 확인하세요'):'');
    }
    function begin(item){
      active=item;listener?.();
      button.textContent='■ 중지';
      button.className='court-call calling';
      button.disabled=false;
      button.setAttribute('aria-pressed','true');
      music?.setDuck(true);
      if(item.system||item.pad)return;
      item.mix=audioMode()[0]==='transient';
      if(item.mix)acquireMix(item);else requestAudio(item);
      // Use the same speech enhancement on the installed app's exclusive
      // route. Keep the media fallback if WebKit declines the category.
      item.enhance=item.mix||!!(installedApple()&&item.mode==='playback');
    }
    // Use speech alone. Even a short Web Audio chime can take music focus.
    function speakHere(kind,choice){
      const synth=window.speechSynthesis;
      const rows=choice?(choice.series||[choice]):[];
      const children=rows.map(key);
      if(document.hidden||!music.local()||!children.every(k=>available.has(k)))return;
      const item={system:true,starting:true,automatic:kind==='automatic',
        pa:choice?null:kind,children:choice?children:null};
      begin(item);
      const fail=()=>{
        if(active!==item)return;
        speechStarted=false;
        item.error='기기 음성을 재생하지 못했어요. 한국어 음성을 확인하거나 방송 우선을 선택하세요.';
        stop(item);
      };
      try{
        const voice=koreanVoice(synth);
        if(!voice)return fail();
        const passes=choice?rows.map(c=>c.phrase):[spokenMessages[kind]];
        const say=index=>{
          if(active!==item)return;
          if(document.hidden||!music.local()||!children.every(k=>available.has(k)))return stop(item);
          if(!passes[index])return fail();
          const u=new window.SpeechSynthesisUtterance(passes[index]);
          u.lang='ko-KR';u.voice=voice;u.rate=.76;
          item.starting=true;
          item.speaking=true;
          const failed=()=>fail();
          item.startup=setTimeout(failed,6000);
          u.onstart=()=>{
            if(active!==item)return;
            clearTimeout(item.startup);
            item.starting=false;speechStarted=true;
            if(choice){
              item.court=whichCourt(rows[index]);
              announced.add(children[index]);
            }else pa.set(kind,'');
            listener?.();
          };
          u.onerror=failed;
          u.onend=()=>{
            if(active!==item)return;
            if(item.starting)return fail();
            u.onstart=u.onend=u.onerror=null;
            item.speaking=false;
            if(index+1===passes.length)return stop(item,false);
            item.pending=setTimeout(()=>{try{say(index+1);}catch{fail();}},1250);
          };
          synth.speak(u);
        };
        item.timer=setTimeout(fail,30000*Math.max(1,passes.length));
        const gap=Math.min(180,nextSpeechAt-Date.now());
        if(gap>0)item.pending=setTimeout(()=>{try{say(0);}catch{fail();}},gap);
        else say(0);
      }catch{fail();}
    }
    // The iPad player owns all audio during a call, including the chime.
    // Don't wake Web Audio during the gesture, preparation or closing timer.
    function playOnPad(kind,choice){
      const rows=choice?(choice.series||[choice]):[],children=rows.map(key);
      const item={pad:true,starting:true,pa:choice?null:kind,automatic:kind==='automatic',
        children:choice?children:null};
      const fresh=()=>active===item&&!document.hidden&&music.local()&&children.every(k=>available.has(k));
      const fail=()=>{
        if(active!==item)return;
        item.error=(item.court?item.court+'코트 ':'')+'방송이 중단됐어요. 출력을 확인한 뒤 다시 눌러 주세요.';
        stop(item);
      };
      const playOne=async index=>{
        if(!fresh())return stop(item);
        const row=rows[index];
        item.starting=true;item.court=row?whichCourt(row):0;listener?.();
        const msg={kind:row?'court':kind,id:nonce(),chime:false};
        if(row){
          music.prefer(row);
          if(!await wait(row,fresh,12000,true)||!fresh())return fail();
          const clip=music.clip(speechRows(row));
          if(!clip||clip.size>529244)return fail();
          const bytes=new Uint8Array(await clip.arrayBuffer());
          if(!fresh())return stop(item);
          let raw='';
          for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192));
          msg.wav=btoa(raw);msg.chime=index===0&&!announced.has(key(choice));
        }
        item.padId=msg.id;
        item.onPadStart=event=>{
          if(!fresh()||event.detail!==item.padId||!item.starting)return;
          item.starting=false;
          if(row){announced.add(children[index]);if(index===0)announced.add(key(choice));}
          else pa.set(kind,'');
          listener?.();
        };
        window.addEventListener('mintonAudioStarted',item.onPadStart);
        item.timer=setTimeout(fail,24000);
        const result=await pad.postMessage(msg);
        if(active!==item||item.padId!==msg.id)return;
        clearTimeout(item.timer);
        window.removeEventListener('mintonAudioStarted',item.onPadStart);
        item.padId=null;
        if(result==='stopped')return stop(item);
        if(result!=='ended'||item.starting)return fail();
        if(!fresh()||index+1>=rows.length)return stop(item,false);
        item.pending=setTimeout(()=>playOne(index+1).catch(fail),1250);
      };
      begin(item);
      playOne(0).catch(fail);
    }
    function playPA(kind,job){
      // A manual play consumes this device's pending reservation, including
      // the final three-second delay. It never sends a game command.
      if(kind==='closing'){automatic.clear();if(!job)pa.cancel();}
      stop();
      if(padAudio&&music.local()&&!job?.remote&&!job?.shared)return playOnPad(kind);
      if(music.local()&&!job?.remote&&!job?.shared&&(job?.system||speechMode())){
        job?.ctx?.close().catch(()=>{});
        return speakHere(kind);
      }
      if(kind==='testVoice'||job?.system)return;
      const item={pa:kind,starting:!job,ctx:job?.shared?null:job?.ctx,remote:job?.remote},closing=kind==='closing';
      begin(item);
      pa.set(kind,item.starting?'방송 준비 중…':'');
      const done=()=>item.starting?fail():stop(item,false);
      const fail=()=>{
        if(active!==item)return;
        item.error='방송이 재생되지 않았어요. 미디어 음량과 출력 기기를 확인하세요.';stop(item);
      };
      try{
        // Each asset contains one chime and one spoken pass. Stop always
        // cancels the entire announcement, including the single music tail.
        item.timer=window.setTimeout(fail,closing?90000:30000);
        const playBuffer=(ctx,buffer)=>{
          if(active!==item)return;
          if(ctx.state!=='running'||document.hidden)return fail();
          const src=item.source=ctx.createBufferSource();
          // The current closing file ends with 40.2 s of instrumental music
          // after a 1.04 s pause. Don't layer a second song over a playlist.
          const speech=closing&&Math.abs(buffer.duration-55.104)<.15?14.4:buffer.duration;
          src.buffer=item.enhance?clearVoice(ctx,buffer,speech,!item.mix):buffer;
          src.connect(ctx.destination);src.onended=done;
          src.start();
          if(closing)music.closing(true);
          if(item.starting){
            const start=ctx.currentTime;
            const check=()=>{
              if(active!==item)return;
              if(ctx.state!=='running')return fail();
              if(ctx.currentTime<=start){item.pending=setTimeout(check,100);return;}
              clearTimeout(item.startup);
              item.starting=false;pa.set(kind,'');listener?.();
              let position=ctx.currentTime;
              const watch=()=>{
                if(active!==item)return;
                if(ctx.state!=='running'||ctx.currentTime<=position)return fail();
                position=ctx.currentTime;
                item.pending=setTimeout(watch,6000);
              };
              item.pending=setTimeout(watch,6000);
            };
            item.pending=setTimeout(check,100);
          }
          item.remote?.signal('playing');
        };
        if(job){
          playBuffer(job.ctx,job.buffer);
        }else if(item.enhance){
          // Request focus before starting Web Audio. Do not retry a failed
          // announcement through a second audio path.
          const ctx=item.ctx=openBroadcastContext();
          item.download=new AbortController();
          item.startup=setTimeout(fail,6000);
          Promise.all([ctx.resume(),readAudio(kind+'.mp3',item.download.signal)])
            .then(([,bytes])=>active===item?ctx.decodeAudioData(bytes):null)
            .then(buffer=>{if(active===item)playBuffer(ctx,buffer);}).catch(fail);
        }else{
          const player=item.player=new window.Audio('./audio/'+kind+'.mp3');
          // A webview can resolve play() before playback actually starts.
          // Require both playing and a moving media clock. Never auto-replay.
          let playing=false,position=0;
          const watch=()=>{
            clearTimeout(item.pending);
            item.pending=window.setTimeout(fail,6000);
          };
          const silent=()=>player.muted||player.volume===0;
          const progress=()=>{
            if(active!==item||!playing)return;
            if(silent())return fail();
            if(player.paused||!(player.currentTime>position))return;
            position=player.currentTime;watch();
            if(!item.starting)return;
            item.starting=false;
            if(closing)music.closing(true);
            pa.set(kind,kakaoPlayer?soundHint:'');listener?.();
          };
          player.onplaying=()=>{playing=true;progress();};
          player.ontimeupdate=progress;
          player.onvolumechange=()=>{if(silent())fail();};
          player.onpause=()=>{if(!player.ended)fail();};
          player.onended=()=>item.starting?fail():done();
          player.onerror=fail;
          watch();
          player.play()?.catch(fail);
        }
      }catch{fail();}
    }
    // Start fetching the fixed chime as soon as a live board is visible.
    // iOS still unlocks the playback context on the speaker selection tap.
    let introBytes;
    async function readAudio(url,signal){
      const response=await fetch('./audio/'+url,{cache:'no-cache',signal});
      if(!response.ok)throw Error('audio');
      return response.arrayBuffer();
    }
    async function decode(ctx,url){
      const cached=url==='court-chime.wav'&&await introBytes;
      return ctx.decodeAudioData(cached?cached.slice(0):await readAudio(url));
    }
    async function notice(kind,remote){
      if(!['warmup','notice','finish','closing'].includes(kind))throw Error('notice');
      const buffer=await decode(remote.ctx,kind+'.mp3');
      if(!remote.fresh()||Date.now()>=remote.until||active)return remote.signal('error');
      playPA(kind,{buffer,ctx:remote.ctx,shared:true,remote});
    }
    const wait=async(choice,valid,ms,remote=false)=>{
      const deadline=Date.now()+ms;
      while((remote?music?.missing(choice):music?.ready(choice))&&valid()){
        if(Date.now()>=deadline||!(choice.series||[choice]).every(c=>available.has(key(c)))&&!remotePanel?.receiver())return false;
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      return valid();
    };
    function toggle(choice,remote,unlocked,sequential=false,coldCourt=false,automatic=false){
      const phrase=choice.phrase;
      const id=key(choice),replay=announced.has(id);
      if(active)return stop();
      const synth=window.speechSynthesis;
      const fail=()=>{status.textContent='음성 미지원 · 직접 호명해 주세요';remote?.signal('error');};
      const firstTake=sequential?choice.series[0]:choice;
      const native=remote?.buffer||(unlocked&&music?.local()&&
        (music.buffer(speechRows(firstTake))||music.clip(speechRows(firstTake),unlocked)));
      if(sequential&&!native)return fail();
      const clip=native||music?.clip(speechRows(choice));
      if(!phrase||(!coldCourt&&!clip&&(!synth||!window.SpeechSynthesisUtterance)))return fail();
      const item={phrase,id,remote,automatic,children:choice.series?.map(key)};
      try{
        const fallback=!clip&&!coldCourt;
        const passes=fallback?(choice.series||[choice]).map(c=>c.phrase):[];
        const voice=fallback?new window.SpeechSynthesisUtterance(passes[0]):{};
        voice.lang='ko-KR';voice.rate=.76;
        if(fallback&&synth.getVoices){
          voice.voice=koreanVoice(synth)||null;
          if(!voice.voice){
            remote?.signal('error');
            status.textContent='기기 한국어 음성을 확인하고 다시 눌러 주세요';
            return;
          }
        }
        if(sequential||coldCourt||automatic)item.court=whichCourt(firstTake);
        begin(item);
        preferred=id;
        announced.add(id);
        if(!sequential)item.children?.forEach(k=>announced.add(k));
        if(fallback&&music?.loaded())status.textContent='파일에 없는 이름이나 코트 · 기기 음성 사용';
        voice.onend=()=>stop(item,false);
        voice.onerror=()=>{if(item===active){if(!replay)announced.delete(id);item.error=true;stop(item,false);if(!remote)fail();}};
        // System speech is a fallback. End the session only after the
        // last court, and never resume a stopped announcement.
        const speakPass=(index=0)=>{
          if(active!==item)return;
          if(remote&&!remote.fresh())return stop(item);
          const part=index?new window.SpeechSynthesisUtterance(passes[index]):voice;
          if(index){
            part.lang=voice.lang;part.voice=voice.voice||null;
            part.rate=voice.rate;
            part.onerror=voice.onerror;
          }
          part.onend=()=>{
            if(active!==item)return;
            if(index+1===passes.length)return stop(item,false);
            item.pending=setTimeout(()=>speakPass(index+1),1250);
          };
          item.speaking=true;
          try{synth.speak(part);}catch{voice.onerror();}
        };
        if(remote||clip||coldCourt||item.mix){
          // Resume on the tap and use one context for the chime and speech.
          // A paired speaker keeps its own context across different officers.
          const ctx=remote?.ctx||(item.ctx=unlocked||openBroadcastContext());
          const resumed=remote?Promise.resolve():ctx.resume();
          item.timer=setTimeout(()=>stop(item),Math.max(35000,phrase.length*600));
          const playBuffer=(buffer,done,when=0)=>{
            const source=item.source=ctx.createBufferSource();
            source.buffer=item.enhance?clearVoice(ctx,buffer):buffer;source.connect(ctx.destination);source.onended=done;source.start(when);
          };
          // A cold round uses one unlocked context and one chime. Each
          // single-court buffer includes one take and a .30s tail.
          const fresh=()=>active===item&&!document.hidden&&music.local()&&
            item.children.every(id=>available.has(id));
          const playCourt=async(i,buffer,when=0)=>{
            if(!fresh())return stop(item);
            const row=choice.series[i],next=choice.series[i+1];
            item.court=whichCourt(row);item.pendingCourt=false;
            announced.add(key(row));listener?.();
            music.prefer(next);
            clearTimeout(item.timer);
            item.timer=setTimeout(voice.onerror,Math.ceil(buffer.duration*1000)+10000);
            playBuffer(buffer,async()=>{
              if(!fresh())return stop(item);
              if(!next)return voice.onend();
              const at=ctx.currentTime+.95;
              try{
                clearTimeout(item.timer);
                if(music.missing(next)){
                  item.court=whichCourt(next);item.pendingCourt=true;listener?.();
                  const ok=await wait(next,fresh,15000,true);
                  if(!fresh())return stop(item);
                  if(!ok)throw Error('late');
                }
                const buf=music.clip(speechRows(next),ctx);
                if(!buf||ctx.state!=='running')throw Error('court');
                await playCourt(i+1,buf,at);
              }catch{
                if(active!==item)return;
                stop(item);
                const text=whichCourt(next)+'코트부터 호명이 멈췄어요. 코트별로 눌러 주세요.';
                status.textContent=text;listener?.(text);
              }
            },when);
          };
          const finishCold=async()=>{
            const valid=()=>active===item&&!document.hidden&&music.local()&&available.has(id);
            try{
              item.pendingCourt=true;item.court=whichCourt(choice);listener?.();
              if(!await wait(choice,valid,12000,true)||!valid())throw Error('changed');
              const buffer=music.clip(speechRows(choice),ctx);
              if(!buffer||ctx.state!=='running')throw Error('missing');
              item.pendingCourt=false;listener?.();playBuffer(buffer,voice.onend);
            }catch{
              if(active!==item)return;
              announced.delete(id);stop(item);
              listener?.('호명 준비가 늦어 중단했어요. 현재 코트를 확인하고 다시 눌러 주세요.');
            }
          };
          const play=async()=>{
            const [intro,main]=await Promise.all([replay?null:remote?.chime?
              remote.chime.then(b=>b||decode(ctx,'court-chime.wav')):decode(ctx,'court-chime.wav'),
              native||(clip?clip.arrayBuffer().then(data=>ctx.decodeAudioData(data)):null),resumed]);
            if(active!==item)return;
            if(ctx.state!=='running'||(remote&&(!remote.fresh()||Date.now()>=remote.until)))return voice.onerror();
            const body=()=>{
              if(active!==item||(remote&&!remote.fresh()))return stop(item);
              if(coldCourt)void finishCold();
              else if(sequential)playCourt(0,main).catch(voice.onerror);
              else if(main)playBuffer(main,voice.onend);
              else{
                if(!intro)voice.onstart=()=>{if(active===item)remote.signal('playing');};
                speakPass();
              }
            };
            if(intro)playBuffer(intro,body);else body();
            if(intro||main)remote?.signal('playing');
          };
          play().catch(voice.onerror);
          return;
        }
        if(window.setTimeout)item.timer=window.setTimeout(()=>stop(item),Math.max(35000,phrase.length*500));
        const speak=()=>{
          if(active!==item||item.speaking)return;
          item.speaking=true;
          if(item.pending)clearTimeout(item.pending);
          if(item.notice){item.notice.onended=item.notice.onerror=null;item.notice.pause();}
          speakPass();
        };
        if(!replay&&window.Audio){
          try{
            const audio=item.notice=new window.Audio('./audio/court-chime.wav');
            audio.onended=speak;
            audio.onerror=speak;
            item.pending=window.setTimeout(speak,3000);
            audio.play()?.catch(speak);
          }catch{speak();}
        }else speak();
      }catch{if(!replay)announced.delete(id);stop(item);fail();}
    }
    function stopDevice(){
      automatic.clear();
      if(waiting){
        const job=waiting;waiting=null;music?.prefer(null);
        job.ctx.close().catch(()=>{});
        button.textContent=caption;button.className='court-call';listener?.();
      }
      stop();
    }
    async function devicePlay(kind,choice,unlocked){
      if(kind!=='automatic'){
        if(kind==='closing')automatic.clear();
        else automatic.manual(choice);
      }
      if(kind==='stop'||waiting)return stopDevice();
      if(kind==='finishButton'||kind==='arm'||kind==='disarm')return pa.finishLocal();
      if(active)return stop();
      if(!choice)return playPA(kind);
      if(!music.local())return;
      if(padAudio)return playOnPad(kind,choice);
      if(speechMode())return speakHere(kind,choice);
      const lead=choice.series?.[0]||choice;
      const job={choice,lead,automatic:kind==='automatic'};
      music.prefer(lead);
      try{
        // Audio must be unlocked synchronously by the gesture, even when
        // the first court is still downloading. Never self-start on login.
        job.ctx=unlocked||openBroadcastContext();
        waiting=job;
        const resumed=unlocked?Promise.resolve():job.ctx.resume();
        button.textContent='■ 중지';button.disabled=false;listener?.();
        await resumed;
        // A last-minute substitution may still be rendering. Start the
        // existing chime while waiting, then recheck the current four.
        const coldCourt=!choice.series&&!lead.m.round&&whichCourt(lead)>0&&music.missing(lead);
        const ok=coldCourt||await wait(lead,()=>waiting===job&&!document.hidden,90000,true);
        if(waiting!==job)return;
        if(!ok||!(choice.series||[choice]).every(c=>available.has(key(c)))||job.ctx.state!=='running')
          throw Error('changed');
        waiting=null;
        if(!coldCourt)music.prefer(null);
        toggle(choice,null,job.ctx,!!choice.series&&music.missing(choice),coldCourt,job.automatic);
        if(active?.ctx!==job.ctx)throw Error('audio');
      }catch{
        if(waiting===job)stopDevice();
        else if(job.ctx?.state==='closed')return;
        else if(job.ctx&&job.ctx!==active?.ctx)job.ctx.close().catch(()=>{});
        const message='호명을 확인하지 못했어요. 다시 눌러 주세요.';
        status.textContent=message;listener?.(message);
      }
    }
    const device=pa&&{
      play:devicePlay,stop:stopDevice,armed:pa.armed,automatic,
      listen:fn=>{listener=fn;},
      autoPlaying:()=>!!(active?.automatic||waiting?.automatic),
      status:()=>waiting?(whichCourt(waiting.lead)?whichCourt(waiting.lead)+'코트 준비 중…':'호명 준비 중…'):
        active?.starting?'방송 준비 중…':active?.court?active.court+'코트 '+(active.pendingCourt?'준비 중…':'호명 중'):active?'이 기기에서 재생 중':'',
      ready:choice=>!!choice&&(speechMode()||speechRows(choice).every(music.exact)),
      clear(){listener=null;localKey=null;stopDevice();pa.reset();music.forget();announced.clear();},
      update(c){
        if(localKey!==c.key){stopDevice();pa.reset();music.forget();announced.clear();localKey=c.key;}
        automatic.update(c);
        if(!c.ready||document.hidden||(c.board?.paused&&device.autoPlaying()))stopDevice();
        if(!c.ready){pa.reset();music.forget();return;}
        const choices=[...(c.choice?.series||[c.choice]),...c.courts].filter(Boolean);
        controls.check(choices,{board:c.board,ready:c.ready&&!document.hidden,game:c.key,
          inPlay:!!c.board?.operationStarted,paused:!!c.board?.paused,ended:!!c.ended,
          broadcast:{key:c.key,local:true,lines:c.lines}});
      }
    };
    button.className='court-call';
    button.setAttribute('aria-pressed','false');
    try{window.speechSynthesis?.getVoices?.();}catch{}
    if(pa&&button.after){
      remotePanel=broadcastPanel(music.bar,button,pa,{toggle,wait,device:devicePlay,pullCue:music.pullCue,notice,pa:playPA,
        exact:music.exact,clip:music.clip,chime:ctx=>decode(ctx,'court-chime.wav'),remote:music.remote,active:()=>!!active,owns:ctx=>ctx===active?.ctx,stop:()=>stop(),
        available:c=>(c.series||[c]).every(item=>available.has(key(item)))});
      pa.bind(remotePanel.command);
    }
    const controls={device,toggle:c=>remotePanel?remotePanel.command('call',c):toggle(c),
      receiving:()=>remotePanel?.passive(),stop:stopDevice,playing:()=>!!active||!!waiting,
      caption(s){caption=s;if(!active&&!waiting)button.textContent=s;},
      choose(choices,phrase){
        const lead=choices.length?key(choices[0]):'';
        if(first!==lead)preferred='';
        first=lead;
        return phrase?choices.find(c=>c.phrase===phrase):
          choices.find(c=>key(c)===preferred)||choices[0];
      },
      check(choices,state){
        if(state?.broadcast?.local)state={...state,game:state.broadcast.key};
        canCall=!!choices.length;
        pa?.update(state);
        available=new Set(choices.map(key));
        if(state)remotePanel?.update(state);
        if(state){
          if(music&&!(state.broadcast?.local&&(padAudio||speechMode()))&&state.ready&&!state.ended&&state.broadcast?.lines&&!document.hidden&&!introBytes&&typeof fetch==='function')
            introBytes=readAudio('court-chime.wav').catch(()=>{introBytes=null;return null;});
          music?.prepare(state);remotePanel?.prepare();
        }
        if(waiting&&(!state?.ready||!(waiting.choice.series||[waiting.choice]).every(c=>available.has(key(c)))))stopDevice();
        if(active?.remote){
          if(!active.remote.fresh())stop();
        }else if(active?.children){
          if(!active.children.every(id=>available.has(id)))stop();
        }else if(active&&!active.pa&&!available.has(active.id))stop();
        if(!available.has(preferred))preferred='';
        if(announced.size>150&&!remotePanel?.receiver())for(const id of announced)if(!available.has(id))announced.delete(id);
      }};
    return controls;
  }
  // The phone sends selectors only. Audio, playback and acknowledgements stay on the paired board.
  const sameTarget=(a,b)=>!!a&&!!b&&a.session===b.session&&a.seq===b.seq;
  const onAir=(s,ended)=>s?.state==='connected'&&
    (s.phase==='playing'||s.phase==='pending'||(ended&&s.armed));
  const whichCourt=c=>Number(c.place??c.m.court)||0;
  const cueKey=c=>c&&JSON.stringify((c.series||[c]).map(x=>
    [x.m.round,whichCourt(x),x.rank,x.m.id,x.m.queueId,x.m.startedAt,quartetKey(x.m)]));
  // Use the same dispatch list for the visible scope and the actual call.
  function callScope(choice,board){
    const rows=choice?.series||(choice?[choice]:[]);
    if(!rows.length)return {label:'호명 대기'};
    const round=Number(rows[0].m.round);
    const prefix=round?round+'라운드 ':'';
    const ids=rows.map(whichCourt);
    if(!ids[0])return {label:'대기 '+rows[0].rank+'번 호명'};
    const courts=ids.join('·')+'코트';
    const scheduled=[...(board?.active||[]),...(board?.next||[])].filter(m=>Number(m.round)===round);
    if(choice.opening){
      const full=choice.opening==='full';
      return {full,courts,label:full?'첫 경기 전체 호명':'첫 경기 '+courts+' 호명'};
    }
    const full=!!round&&ids.length>1&&ids.length===Number(board?.courts)&&
      new Set(ids).size===ids.length&&scheduled.length===ids.length&&
      scheduled.every(m=>ids.includes(Number(m.court))&&!m.done&&!m.completed);
    return {full,courts,label:prefix+(full?'전체':courts)+' 호명'};
  }
  // On an officer's tablet the main screen is also the courtside display.
  // A denied screen lock must never prevent scoring, AI or announcements.
  function operatorScreen(){
    const wide=window.matchMedia?.('(min-width: 768px)');
    let lock,asking=false,wanted=false,leaving=false,lastTry=0;
    const release=h=>{try{h?.release()?.catch?.(()=>{});}catch{}};
    const active=()=>wanted&&!leaving&&!document.hidden&&wide?.matches;
    async function update(){
      if(!active()){
        release(lock);lock=null;lastTry=0;
        return;
      }
      if(lock||asking||!globalThis.navigator?.wakeLock?.request||Date.now()-lastTry<30000)return;
      asking=true;lastTry=Date.now();
      try{
        const h=await navigator.wakeLock.request('screen');
        if(!active())return release(h);
        lock=h;
        h.addEventListener('release',()=>{if(lock===h)lock=null;},{once:true});
      }catch{}finally{asking=false;}
    }
    wide?.addEventListener?.('change',update);
    window.addEventListener('pagehide',()=>{leaving=true;wanted=false;update();});
    window.addEventListener('pageshow',()=>{leaving=false;update();});
    document.addEventListener('visibilitychange',update);
    return c=>{
      document.body.classList?.toggle?.('km-pad-operator',!!c);
      wanted=!!(c?.ready&&!c.sample&&!c.ended&&c.board?.operationStarted&&!c.board.paused);
      update();
    };
  }
  function mainSender(read){
    if(typeof HTMLDialogElement==='undefined'||!document.body?.append)return;
    const screen=operatorScreen();
    if(!isIPad())return ()=>screen(read());
    const dock=document.createElement('div'),sheet=document.createElement('dialog');
    dock.className='pa-main';dock.hidden=true;
    const symbol=path=>'<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="'+path+'"/></svg>';
    const sound=symbol('M3 9h4l5-5v16l-5-5H3z M16 8q4 4 0 8 M19 5q7 7 0 14');
    dock.innerHTML='<button type="button" class="pa-main-open" aria-haspopup="dialog">'+sound+'호명</button>'+
      '<button type="button" class="pa-main-announce" aria-haspopup="dialog">'+
      symbol('M2 9v6h5l12 5V4L7 9H2 M7 9v6 M4 15l2 6h3l-2-6 M22 10v4')+'안내방송</button>'+
      '<button type="button" class="pa-main-stop" disabled>'+symbol('M5 5h14v14H5z')+'중지</button>'+
      '<div class="pa-main-now" hidden>'+symbol('M3 10v4 M8 5v14 M13 2v20 M18 7v10 M22 11v2')+
      '<div role="status"><strong></strong><small></small></div></div>';
    sheet.className='pa-main-sheet';
    sheet.innerHTML='<header><div><strong>호명</strong><small role="status"></small></div>'+
      '<button type="button" aria-label="닫기" data-pa="close">×</button></header>'+
      '<div class="pa-choices"></div><p role="alert"></p>';
    document.body.append(dock,sheet);
    const open=dock.firstElementChild,now=dock.lastElementChild;
    const announce=dock.querySelector('.pa-main-announce'),stop=dock.querySelector('.pa-main-stop');
    const status=sheet.querySelector('small'),note=sheet.querySelector('p'),grid=sheet.querySelector('.pa-choices');
    let key,menuKey,target,job,timer,epoch=0,checking=false,sending=false,stopWanted=false;
    let device,localTitle='',retryTimer,mode='call';
    // One controller per page. Board and main share the same audio store,
    // so opening the board does not introduce a second request or player.
    function deviceState(message){
      const c=current();
      if(!c?.local||c.local!==device)return;
      const playing=device.status(),pending=!playing&&device.automatic?.pending?.();
      if(playing||pending){
        if(sheet.open)sheet.close();
        bar(pending||device.autoPlaying?.()?'자동 호명':localTitle||'방송',playing||'새 경기 확인 중…');
      }else{
        localTitle='';bar();
        if(message){
          note.textContent=message;
          if(!document.hidden&&!document.querySelector('dialog[open]'))sheet.showModal();
        }
        if(sheet.open)menu(c);
      }
    }
    async function playHere(kind,title,choice){
      const c=current();
      if(!sheet.open||!c?.ready||c.local!==device||document.hidden||
        (sending&&!(sending==='arm'&&kind==='closing')))return;
      if(choice&&!(kind==='court'?c.courts:[kind==='opening'?c.opening:c.choice]).some(x=>cueKey(x)===cueKey(choice)&&x?.opening===choice.opening)){
        note.textContent='대진이 바뀌었습니다. 다시 선택하세요.';return menu(c);
      }
      if(!choice&&(kind==='call'||kind==='court'))return;
      const reserve=kind==='arm'||kind==='disarm';
      if(reserve&&(c.ended&&kind==='arm'||device.armed()!==(kind==='disarm')))return menu(c);
      localTitle=title;note.textContent='';sending=kind;
      const audio=device;
      const id=++epoch;
      try{
        if(reserve)note.textContent='예약 확인 중…';
        else sheet.close();
        await audio.play(kind,choice);
        if(id!==epoch||audio!==device)return;
        if(reserve)note.textContent=audio.armed()?'이 기기에서 종료 방송을 예약했습니다.':
          kind==='disarm'?'예약을 취소했습니다.':'종료 안내를 다시 눌러 주세요.';
      }finally{
        if(id===epoch){sending=false;deviceState();}
      }
    }
    // The broadcast lease is short. Wait for the same F2 cache as the receiver
    // before dispatch, never extend the server deadline or replay a late cue.
    const prepared=new Map();
    // Compare the clips on the pad with this phone's live choices. Never
    // transfer a player's audio to the phone for an already prepared call.
    async function inspect(s,c){
      if(s?.state!=='connected'||!Array.isArray(s.clips))return;
      const keys=new Set([c.choice,...c.courts].filter(Boolean).flatMap(x=>speechRows(x).map(phraseKey)));
      // A phone may keep the menu open while the last result arrives.
      // Prepare only identifiers here. Never add future matches to the menu.
      for(const m of nextRoundRows(c.board))keys.add(phraseKey(m));
      const have=new Set(s.clips),ready=new Set();
      await Promise.all([...keys].map(async k=>{
        if(have.has(await clipId(s.session,k)))ready.add(k);
      }));
      s.readyKeys=ready;
    }
    const instant=(s,choice)=>!!choice&&!!s?.readyKeys&&
      speechRows(choice).every(m=>s.readyKeys.has(phraseKey(m)));
    function progress(s,c){
      if(!c.choice||!s?.readyKeys)return '';
      const keys=speechRows(c.choice).map(phraseKey);
      const count=keys.filter(k=>s.readyKeys.has(k)).length;
      return count===keys.length?'호명 준비 완료':'호명 준비 중'+(keys.length>1?' '+count+'/'+keys.length:'…');
    }
    async function prime(c,choice,valid){
      const items=speechRows(choice),missing=items.filter(m=>!(prepared.get(phraseKey(m))>Date.now()));
      const groups=[];
      for(let i=0;i<missing.length;i+=2)groups.push(missing.slice(i,i+2));
      await Promise.all(groups.map(async group=>{
        const refs=await references(group);
        if(!valid())return;
        const answer=await c.lines(refs);
        if(!valid())return;
        extend(null,answer,group);
        if(prepared.size>64)prepared.clear();
        for(const m of group)prepared.set(phraseKey(m),Date.now()+120000);
      }));
    }
    const active=()=>sheet.open||!!job;
    const current=()=>{const c=read();return c&&c.key===key?c:null;};
    function invalidate(){
      clearTimeout(timer);epoch++;checking=sending=stopWanted=false;
    }
    function bar(label,detail){
      const show=!!label;
      dock.classList.toggle('active',show);now.hidden=!show;
      open.disabled=announce.disabled=show;
      now.querySelector('strong').textContent=label||'';
      now.querySelector('small').textContent=detail||'';
      stop.disabled=!show||stopWanted||!!job?.stopping;
    }
    function menu(c){
      const linked=!!(c.local||target?.state==='connected')&&c.ready;
      const here=c.local,armed=here?here.armed():target?.armed;
      const calls=mode==='call',opening=calls&&here&&c.opening,primary=calls&&(opening||c.choice);
      const ready=here?.ready(primary);
      const lead=primary?.series?.[0];
      const partial=lead&&here?(whichCourt(lead)+'코트'+(here.ready(lead)?'부터 바로 호명':' 준비 중')):'호명 준비 중';
      status.textContent=c.sample?'연습 화면 · 실제 방송 꺼짐':!c.ready?'임원 연결을 확인하세요':
        here&&padAudio?'3번 성우 · 방송 중 음악 낮춤':here&&speechMode()?'기기 음성 · 알림음 없이 한 번씩':here?('이 기기에서 재생'+(!primary?'':ready?' · 호명 준비 완료':' · '+partial)):
        !target?'스피커 확인 중…':linked?((calls&&progress(target,c))||'아이패드 스피커'):
        target.state==='error'?'연결 확인 중…':'아이패드 대진판에서 ‘이 기기로 방송’을 눌러 주세요';
      const scope=callScope(primary,c.board);
      const showMusic=!!(!padAudio&&here&&linked&&!c.sample&&(audioSession()||installedApple()));
      const stamp=JSON.stringify([mode,showMusic&&audioMode()[0],routeUnavailable,!!linked,!!armed,!!c.ended,scope.label,cueKey(opening),cueKey(c.choice),c.courts.map(x=>[cueKey(x),recent(x.m.autoHandoffAt)])]);
      if(stamp===menuKey)return;
      menuKey=stamp;
      const label=calls?'호명':'안내방송';
      sheet.dataset.menu=mode;sheet.setAttribute('aria-label',label);
      sheet.querySelector('header strong').textContent=label;
      grid.replaceChildren();
      const add=(parent,kind,title,icon,sub,choice,display=title)=>{
        const b=document.createElement('button'),text=document.createElement('span');
        b.type='button';b.dataset.pa=kind;b.disabled=!linked;
        b.innerHTML=icon;text.textContent=display;
        if(display!==title)b.setAttribute('aria-label',sub&&!title.includes(sub)?title+' · '+sub:title);
        if(sub){const s=document.createElement('small');s.textContent=sub;text.append(s);}
        b.append(text);parent.append(b);
        b.onclick=()=>{
          if(stamp!==menuKey||!sheet.open||b.disabled)return;
          return here?playHere(kind,title,choice):send(kind,title,choice);
        };
        return b;
      };
      if(calls){
        if(c.ended){
          const info=document.createElement('small');info.textContent='종료된 경기입니다';grid.append(info);return;
        }
        const rows=primary?.series||(primary?[primary]:[]);
        const single=rows.length===1&&rows[0];
        const groupKind=opening?'opening':'call';
        if(scope.full)add(grid,groupKind,scope.label,sound,scope.courts,primary).className='pa-all';
        // A single assigned match has one numbered button, never a second default action.
        const byCourt=new Map(c.courts.map(row=>[whichCourt(row),row]));
        if(single&&whichCourt(single))byCourt.set(whichCourt(single),single);
        byCourt.delete(0);
        if(byCourt.size){
          const label=document.createElement('h3');label.textContent='코트별 호명';grid.append(label);
          const courts=document.createElement('div');courts.className='pa-courts';
          for(const [id,row] of [...byCourt].sort(([a],[b])=>a-b)){
            const detail=row.m.round?row.m.round+'라운드':row.place?'입장 대기':
              row.m.autoHandoffSourceMatchId&&recent(row.m.autoHandoffAt)?'새 경기':'';
            const selected=row===single;
            add(courts,selected?'call':'court',callScope(row).label,'',detail,selected?c.choice:row,id+'코트');
          }
          grid.append(courts);
        }
        if(rows.length>1&&!scope.full){
          add(grid,groupKind,scope.label,sound,'',primary).className='pa-specific';
        }
        if(c.choice&&!c.choice.series&&!whichCourt(c.choice)){
          const names=[c.choice.m.t1,c.choice.m.t2].map(side=>side.join(' · ')).join(' / ');
          add(grid,'call',callScope(c.choice).label,sound,names,c.choice).className='pa-specific';
        }else if(!rows.length&&!byCourt.size){
          const info=document.createElement('small');info.textContent='호명할 경기가 없습니다';grid.append(info);
        }
        return;
      }
      const items=document.createElement('div');items.className='pa-notices';grid.append(items);
      if(!c.ended)add(items,'warmup','시작 예고',symbol('M2 17h20 M5 21h14 M7 17a5 5 0 0 1 10 0 M12 3v4 M4 7l2 2 M20 7l-2 2 M1 13h2 M21 13h2'),'연습 마무리');
      add(items,'notice','전체 공지',symbol('M11 5a4 4 0 1 0 .1 7.9A4 4 0 0 0 11 5 M2 21q0-7 8-7t8 7 M17 5q6 3 1 7 M20 15q3 2 3 6'),'중앙으로 모이기');
      if(here||(c.ended&&!armed)){
        add(items,'closing','종료 방송',symbol('M5 22V4q4-3 8-1t7 0v11q-4 2-8 0t-7 1'),'지금 재생');
      }
      if(!c.ended||armed){
        add(items,armed?'disarm':'arm',armed?'예약 취소':'종료 예약',
          symbol('M12 2a10 10 0 1 0 .1 0 M12 6v6l4 2'),armed?'종료 방송':'마지막 경기 후');
      }
      if(showMusic){
        musicSettings(grid,()=>{if(sheet.open)sync();});
        if(speechMode())add(grid,'testVoice','음악과 함께 시험','',null).className='pa-specific';
      }
      if(here&&linked&&kakaoPlayer){
        const hint=document.createElement('small');hint.textContent=soundHint;grid.append(hint);
      }
    }
    function show(noteText=''){
      const c=current();if(!c||document.hidden)return;
      job=null;bar();note.textContent=noteText;menu(c);
      if(!sheet.open)sheet.showModal();
    }
    function schedule(ms){
      clearTimeout(timer);
      if(active()&&!document.hidden&&!sending)timer=setTimeout(check,ms);
    }
    function update(s,c){
      target=s;
      if(onAir(s,c.ended)){
        if(!sameTarget(s,job)){
          job={...s,title:c.ended&&s.armed?'종료 방송':'안내방송'};
          stopWanted=false;
        }
        job.stopping=false;
        if(sheet.open)sheet.close();
        bar(job.title,s.phase==='playing'?'스피커 재생 중':'스피커 확인 중…');
        if(stopWanted&&s.phase==='playing')return halt();
      }else if(job){
        job=null;stopWanted=false;bar();
        if(s.state!=='connected'||s.phase==='error')show('스피커에서 재생을 확인하지 못했습니다.');
      }else if(sheet.open)menu(c);
      schedule(job?1450:s.readyKeys&&c.choice&&!instant(s,c.choice)?1100:4000);
    }
    async function check(){
      const c=current();
      if(!c||!active()||checking||sending||document.hidden)return;
      if(!c.ready){target=null;if(sheet.open)menu(c);if(!c.sample)schedule(2200);return;}
      const e=epoch;checking=true;
      let s;
      try{s=await c.send({action:'status'});await inspect(s,c);}catch{s={state:'error'};}
      if(e!==epoch)return;
      checking=false;
      const fresh=current();
      if(!fresh||!fresh.ready||document.hidden||!active())return;
      if(job&&s.state==='error'){bar(job.title,'연결 확인 중…');return schedule(2000);}
      update(s,fresh);
    }
    async function send(kind,title,choice){
      const c=current(),s=target;
      if(!sheet.open||!c?.ready||document.hidden||sending||s?.state!=='connected')return;
      const reserve=kind==='arm'||kind==='disarm';
      invalidate();sending=true;
      const e=epoch,valid=()=>e===epoch&&current()?.ready&&!document.hidden;
      note.textContent='';
      if(!reserve){
        job={title,session:s.session,seq:s.seq+1,preparing:!!choice};
        sheet.close();bar(title,choice&&!instant(s,choice)?'호명 준비 중…':'스피커 요청 중…');
      }else note.textContent='예약 확인 중…';
      let result;
      const matches=()=>valid()&&(!choice||(kind==='court'?current().courts:[current().choice]).some(x=>cueKey(choice)===cueKey(x)));
      try{
        const rows=choice?await selectors(choice):[];
        if(choice&&matches()&&c.lines&&!instant(s,choice)){
          if(!s.readyKeys)await prime(c,choice,matches); // older speaker
          else{
            // An early tap remains cancellable. Dispatch exactly once, only
            // for the original receiver, sequence and unchanged lineup.
            const deadline=Date.now()+90000;
            while(matches()){
              await new Promise(resolve=>setTimeout(resolve,700));
              if(!matches())break;
              const next=await c.send({action:'status'});
              if(next.state!=='connected'||!sameTarget(next,s)||onAir(next,c.ended))throw Error('changed');
              await inspect(next,current()||c);
              if(Date.now()>=deadline)throw Error('timeout');
              if(instant(next,choice))break;
            }
          }
        }
        if(!valid())return sync();
        const fresh=current();
        if(!matches()){
          sending=false;stopWanted=false;show('대진이 바뀌었습니다. 다시 선택하세요.');return check();
        }
        if(choice){job.preparing=false;bar(title,'스피커 요청 중…');}
        result=await fresh.send({action:'send',kind:choice?'call':kind,id:nonce(),session:s.session,after:s.seq,rows});
      }catch{result={state:e===epoch&&job?.preparing?'unavailable':'unconfirmed'};}
      if(!valid())return sync();
      sending=false;
      if(result.state==='playing'&&job){
        update({...job,state:'connected',phase:'playing',armed:result.armed},current());return;
      }
      const messages={unavailable:'호명을 준비하지 못했습니다. 대진과 연결을 확인하세요.',busy:'다른 임원이 방송을 변경했습니다.',error:'재생 실패 · 대진과 스피커를 확인하세요.',
        duplicate:'중복 방송을 건너뛰었습니다.',unconfirmed:'재생 여부를 확인 중입니다.',offline:'스피커 연결을 확인하세요.'};
      job=null;stopWanted=false;bar();target=null;
      if(sheet.open||messages[result.state]){
        if(!reserve||sheet.open)show(messages[result.state]||(result.state==='ended'?
          (result.armed?'종료 방송을 예약했습니다.':'예약을 취소했습니다.'):'연결을 다시 확인하세요.'));
        check();
      }
    }
    async function halt(){
      if(!job||job.stopping)return;
      if(job.preparing)return reset();
      if(sending){stopWanted=true;bar(job.title,'중지 요청 중…');return;}
      const c=current();
      if(!c?.ready||document.hidden){bar(job.title,'연결 후 중지해 주세요');return;}
      // Never issue a delayed stop against a different receiver or a newer sequence.
      invalidate();sending=true;job.stopping=true;bar(job.title,'중지 요청 중…');
      const e=epoch;
      let r;
      try{r=await c.send({action:'send',kind:'stop',id:nonce(),session:job.session,after:job.seq,rows:[]});}
      catch{r={state:'unconfirmed'};}
      if(e!==epoch)return;
      sending=false;job.stopping=false;
      if(r.state==='stopped'||r.state==='ended'){job=null;target=null;bar();return;}
      bar(job.title,'중지 여부 확인 중…');check();
    }
    function reset(){
      invalidate();job=target=menuKey=null;bar();if(sheet.open)sheet.close();
    }
    function sync(){
      const c=read();screen(c);
      if(key!==c?.key||device!==c?.local){
        if(retryTimer)clearInterval(retryTimer);
        retryTimer=null;
        device?.clear();device=c?.local;reset();prepared.clear();key=c?.key;
        if(device){
          device.listen(deviceState);
          retryTimer=setInterval(()=>{if(!document.hidden)sync();},5000);
        }
      }
      dock.hidden=!c;
      if(!c)return;
      if(device){
        device.update(c);deviceState();return;
      }
      if(!c.ready&&job?.preparing)reset();
      if(!c.ready&&(target||sending||checking)){invalidate();target=null;if(job){job.stopping=false;bar(job.title,'연결 확인 중…');}}
      const before=menuKey;
      if(sheet.open)menu(c);
      const changed=sheet.open&&before!==menuKey&&target?.readyKeys&&c.choice&&!instant(target,c.choice);
      if(active()&&(!target||changed)&&!checking&&!sending)schedule(0);
    }
    function openMenu(next){
      if(dock.hidden||open.disabled||job||sending)return;
      mode=next;reset();show();if(device)sync();else check();
    }
    open.onclick=()=>openMenu('call');
    announce.onclick=()=>openMenu('announce');
    stop.onclick=()=>{
      if(stop.disabled)return;
      if(!device)return halt();
      invalidate();device.stop();deviceState();
    };
    sheet.querySelector('[data-pa=close]').onclick=()=>sheet.close();
    sheet.onclose=()=>{if(device)return;if(!job&&!sheet.open&&!sending)invalidate();};
    window.addEventListener('pagehide',()=>{
      if(retryTimer)clearInterval(retryTimer);
      screen(null);device?.clear();device=key=undefined;reset();
    });
    document.addEventListener('visibilitychange',()=>{
      if(device){if(document.hidden){invalidate();device.stop();}else sync();return;}
      if(document.hidden){if(job?.preparing)return reset();invalidate();target=null;if(job)job.stopping=false;}
      else{sync();check();}
    });
    return sync;
  }
  globalThis.CourtCall={create,daily,dailyOpening,team,batch,warm,mainSender,callScope,isIPad};
  if(typeof module==='object'&&module.exports)module.exports={mainSender,mix,parsePack,team,batch,extend,boardRows,batches,warm};
})();
