// A preview must never claim the pass. Only a click on the day of play binds it.
(function(){
  'use strict';
  const el=id=>document.getElementById(id);
  const match=/^#([a-f0-9]{40})\.([a-f0-9]{32})\.([a-f0-9]{64})$/.exec(location.hash);
  const note=(text,error=false)=>{
    el('notice').textContent=text;
    el('notice').className=error?'error':'';
  };
  if(!match){
    el('name').textContent='위임 링크를 확인해 주세요';
    note('개인톡에서 받은 링크 전체를 다시 열어 주세요.',true);
    return;
  }
  const [,clubId,passId,token]=match;
  const prefix='minton_day_v1_';
  const storeKey=prefix+passId;
  const validGame=id=>typeof id==='string'&&/^C[a-f0-9]{32}$/.test(id);
  const hex=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
  const deviceKey=()=>{
    const prev=localStorage.getItem(storeKey);
    if(hex(prev))return prev;
    const id=Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
    localStorage.setItem(storeKey,id);
    if(localStorage.getItem(storeKey)!==id)throw Error();
    return id;
  };
  let device,info,busy=false;
  for(let i=1;i<=12;i++)el('courts').add(new Option(i+'코트',String(i)));
  el('courts').value='4';
  window.addEventListener('hashchange',()=>location.reload());
  async function call(data){
    const control=new AbortController();
    const timer=setTimeout(()=>control.abort(),20000);
    try{
      const response=await fetch('https://us-central1-kokmatch-23b31.cloudfunctions.net/dailyClubGame',{
        method:'POST',headers:{'Content-Type':'application/json'},credentials:'omit',redirect:'error',
        referrerPolicy:'no-referrer',cache:'no-store',signal:control.signal,body:JSON.stringify({data:{clubId,...data}})
      });
      const body=await response.json();
      if(!response.ok||body.error)throw Object.assign(Error(),{status:body.error?.status});
      if(!body.result)throw Error();
      return body.result;
    }finally{clearTimeout(timer);}
  }
  function unavailable(e){
    const invalid=['NOT_FOUND','PERMISSION_DENIED','INVALID_ARGUMENT','UNAUTHENTICATED'].includes(e?.status);
    el('form').hidden=true;
    el('retry').hidden=invalid;
    if(invalid){
      el('name').textContent='사용할 수 없는 위임 링크입니다';
      el('when').textContent='';
      note('다른 브라우저에서 이미 수락했거나 위임이 끝났습니다. 처음 수락한 브라우저에서 열거나 관리자에게 재발급을 요청하세요.',true);
    }else{
      note(e?.status==='FAILED_PRECONDITION'?'기존 운동이 진행 중이거나 명부를 확인해야 합니다. 관리자에게 확인해 주세요.':'연결을 확인한 뒤 다시 눌러 주세요. 이미 만든 게임은 그대로 이어집니다.',true);
    }
  }
  function ready(value){
    if(!['ready','early','accepted'].includes(value?.state)||!value.name||!value.clubName||!/^\d{4}-\d\d-\d\d$/.test(value.date))throw Error();
    info=value;
    el('name').textContent=value.name+' 님, '+value.clubName+' 운동을 맡아 주세요';
    el('when').textContent=value.date+' · 한국 시간 기준';
    const early=value.state==='early',existing=validGame(value.gameId);
    el('retry').hidden=!early;
    el('form').hidden=early;
    el('courtLabel').hidden=existing;
    el('start').textContent=existing?'오늘 게임 열기':'오늘 게임 생성';
    el('help').textContent=value.state==='accepted'?'이 브라우저에서 오늘만 운영할 수 있습니다.':
      '아래 버튼을 누르면 이 브라우저에서만 진행할 수 있습니다. 실제 사용할 기기인지 확인하세요.';
    note(early?'운동 당일에 같은 링크를 다시 열어 주세요.':'');
  }
  async function run(submit){
    if(busy||location.hash!==match[0])return;
    busy=true;
    el('start').disabled=el('retry').disabled=true;
    const courts=Number(el('courts').value);
    el('courts').disabled=true;
    try{
      try{device=deviceKey();}
      catch{el('form').hidden=true;el('retry').hidden=false;note('저장 공간을 사용할 수 없습니다. Safari 또는 Chrome에서 다시 열어 주세요.',true);return;}
      if(!submit){
        note('링크를 확인하고 있습니다.');
        return ready(await call({action:'dayInfo',passId,token,device}));
      }
      if(!info||info.state==='early'||!Number.isInteger(courts)||courts<1||courts>12)return;
      note('오늘 게임을 확인하고 있습니다.');
      const result=await call({action:'dayAccept',passId,token,device});
      if(result.state!=='accepted'||result.date!==info.date||result.name!==info.name)throw Error();
      const dayPass={passId,device};
      const g=validGame(result.gameId)?{gameId:result.gameId,gameDate:result.date}:
        await call({action:'create',courts,dayPass});
      if(!validGame(g.gameId)||g.gameDate!==info.date||localStorage.getItem(storeKey)!==device||location.hash!==match[0])throw Error();
      // Never transfer the invitation token, device secret or the actor to a URL.
      localStorage.setItem(prefix+g.gameId,JSON.stringify({passId,date:info.date}));
      try{sessionStorage.setItem('minton_day_pick_'+g.gameId,'1');}catch{}
      location.replace(new URL('checkin.html?id='+g.gameId,location.href).href);
    }catch(e){unavailable(e);}
    finally{busy=false;el('start').disabled=el('retry').disabled=el('courts').disabled=false;}
  }
  el('retry').onclick=()=>run(false);
  el('start').onclick=()=>run(true);
  run(false);
})();
