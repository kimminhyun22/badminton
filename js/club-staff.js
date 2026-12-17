// Name-based operators on a single club game. Only the host sees the roster
// picker and the private link. The public board never calls this module.
(function(){
  'use strict';
  if(globalThis.clubStaffUI)return;
  const game=id=>typeof id==='string'&&/^C[0-9a-f]{32}$/.test(id);
  const key=s=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s);
  function make(parent,tag,text,cls){
    const el=document.createElement(tag);
    if(text!=null)el.textContent=text;
    if(cls)el.className=cls;
    parent.append(el);
    return el;
  }
  make(document.head,'style').textContent=`
    .cs-dialog{margin:auto;width:min(480px,95vw);max-width:none;max-height:92vh;max-height:92dvh;
      padding:clamp(14px,4vw,22px);overflow:auto;overscroll-behavior:contain;border-radius:18px;border:1px solid #cdded7;
      color:#183931;background:white;font:16px/1.5 system-ui,sans-serif;text-align:left;word-break:keep-all;overflow-wrap:anywhere}
    .cs-dialog,.cs-dialog *{box-sizing:border-box;min-width:0}
    .cs-dialog [hidden]{display:none!important}
    .cs-dialog::backdrop{background:#112e2b70}
    .cs-dialog h2,.cs-dialog p{margin:0}
    .cs-dialog h2{font-size:21px;line-height:1.3;font-weight:800}
    .cs-dialog p{color:#436157;font-size:15px}
    .cs-dialog .cs-header,.cs-dialog .cs-actions{display:flex;align-items:center;justify-content:space-between;gap:8px}
    .cs-dialog .cs-actions{flex-wrap:wrap}
    .cs-dialog .cs-actions button{flex:1 1 auto}
    .cs-dialog .cs-stack{display:grid;gap:12px;margin-top:10px;grid-template-columns:minmax(0,1fr)}
    .cs-dialog .cs-save{position:sticky;bottom:0;background:white;box-shadow:0 8px 0 8px white}
    .cs-dialog button,.cs-dialog input[type=search],.cs-dialog label{
      border:1px solid #bad5ca;background:white;color:#174f41;border-radius:11px;min-height:46px;padding:10px;
      font:700 16px/1.35 system-ui,sans-serif;cursor:pointer;touch-action:manipulation}
    .cs-dialog button:disabled{opacity:.5;cursor:default}
    .cs-dialog button.cs-go{background:#195c4d;color:white;border-color:#195c4d}
    .cs-dialog button.cs-share{background:#fee96b;color:#322c17;border-color:#f1db65}
    .cs-dialog button.cs-danger{color:#a12e26;border-color:#efccc5}
    .cs-dialog .cs-header button{border:0;padding-inline:8px;font-size:15px;flex-shrink:0}
    .cs-dialog .cs-note,.cs-dialog .cs-warn{margin-top:10px;padding:10px 12px;border-radius:10px;background:#edf8f2;color:#17583f}
    .cs-dialog .cs-warn{background:#fff5df;color:#774e0f;margin:0}
    .cs-dialog .cs-error{background:#fff2e7;color:#923617}
    .cs-dialog .cs-members{display:grid;gap:8px;grid-template-columns:repeat(auto-fit,minmax(min(122px,100%),1fr));
      overflow:auto;overscroll-behavior:contain;max-height:38vh;max-height:38dvh;padding:3px}
    .cs-dialog label{display:flex;align-items:center;gap:7px;color:#234e42;font-weight:600}
    .cs-dialog label:has(:checked){background:#e6f6ed;border-color:#45957c}
    .cs-dialog input[type=checkbox]{width:20px;height:20px;margin:0;accent-color:#195c4d;flex-shrink:0}
    .cs-dialog input[type=search]{cursor:text;font-weight:500;width:100%}
    .cs-dialog .cs-picked{font-weight:700;color:#185b48;max-height:18vh;overflow:auto}
    .cs-dialog :focus-visible{outline:3px solid #3a8982;outline-offset:1px}
  `;
  let active;
  function clear(){
    const dialog=active;
    if(!dialog)return;
    active=null;
    dialog.onclose=null;
    dialog.replaceChildren();
    if(dialog.open)dialog.close();
    dialog.remove();
  }
  function open(title,valid){
    clear();
    const dialog=active=make(document.body,'dialog',null,'cs-dialog');
    dialog.setAttribute('aria-label',title);
    const head=make(dialog,'div',null,'cs-header');
    make(head,'h2',title);
    const close=make(head,'button','닫기');
    close.type='button';
    close.onclick=dialog.onclose=()=>{if(dialog===active)clear();};
    const status=make(dialog,'p');
    status.setAttribute('role','status');
    const body=make(dialog,'div',null,'cs-stack');
    function live(){
      if(active!==dialog||!dialog.open)return false;
      if(valid())return true;
      clear();
      return false;
    }
    function note(text='',error=false){
      status.textContent=text;
      status.className=error?'cs-note cs-error':'cs-note';
      status.hidden=!text;
    }
    function reset(text,error){
      body.replaceChildren();
      dialog.scrollTop=0;
      note(text,error);
    }
    function button(parent,label,fn,cls){
      const el=make(parent,'button',label,cls);
      el.type='button';
      el.onclick=()=>{if(live()&&el.isConnected&&!el.disabled)return fn();};
      return el;
    }
    dialog.showModal();
    return {live,note,body,reset,button};
  }
  const invalid=e=>/^(?:functions\/)?(?:permission-denied|unauthenticated|not-found|invalid-argument)$/.test(e?.code);
  function validNames(rows){
    return Array.isArray(rows)&&rows.every(r=>key(r?.key)&&typeof r.name==='string'&&r.name.trim())&&
      rows.length===new Set(rows.map(r=>r.key)).size;
  }
  async function manage({gameId,scope,send,valid}){
    if(!game(gameId)||!scope||!valid())return;
    const {live,body,button,reset,note}=open('오늘 운영할 임원',valid);
    let members,selected,token;
    const names=keys=>members.filter(m=>keys.includes(m.key)).map(m=>m.name).join(' · ');
    async function load(keys){
      if(!live())return;
      const saving=Array.isArray(keys);
      reset(saving?'임원 지정을 저장하고 있습니다.':'명부를 불러오고 있습니다.');
      try{
        const data=await send(saving?{action:'staffSave',gameId,scope,keys,version:token}:{action:'staffList',gameId,scope});
        if(!live())return;
        if(!validNames(data.members)||!Array.isArray(data.selected)||
          !data.selected.every(k=>data.members.some(m=>m.key===k))||
          !(data.token===''||key(data.token)&&data.selected.length))throw Error();
        ({members,selected,token}=data);
        if(token)show();
        else edit(saving?'임원 링크를 회수했습니다. 기존 대진은 유지됩니다.':'');
      }catch(e){
        if(!live())return;
        // A lost response may have already rotated the link. Only read on retry.
        reset(invalid(e)?'오늘 게임과 운영 권한을 다시 확인해 주세요.':
          saving?'저장 결과를 확인하려면 최신 목록을 불러오세요.':'명부를 불러오지 못했습니다. 연결을 확인해 주세요.',true);
        button(body,'최신 목록 불러오기',()=>load());
      }
    }
    function confirmChange(keys){
      const revoke=!keys.length;
      reset();
      make(body,'strong',revoke?'모든 임원의 운영을 중단할까요?':'임원 링크를 새로 만들까요?');
      if(!revoke)make(body,'p',names(keys),'cs-picked');
      make(body,'p',revoke?'기존 임원 링크와 연결된 임원들의 권한이 종료됩니다. 대진은 유지됩니다.':
        '열려 있는 임원 화면과 이전 링크의 운영 권한이 종료됩니다. 계속 운영할 임원에게 새 링크를 보내세요.');
      const actions=make(body,'div',null,'cs-actions');
      button(actions,'취소',show);
      button(actions,revoke?'회수 확정':'재발급 확정',()=>load(keys),revoke?'cs-danger':'cs-go');
    }
    function edit(message=''){
      reset(message);
      if(!members.length){
        make(body,'p','선택할 수 있는 활동 회원이 없습니다.');
        return;
      }
      make(body,'p','오늘 함께 운영할 사람을 고르세요. 여러 명을 선택할 수 있습니다.');
      const search=make(body,'input');
      search.type='search';search.autocomplete='off';search.placeholder='이름 또는 초성 검색';
      search.setAttribute('aria-label',search.placeholder);
      const group=make(body,'div',null,'cs-members');
      const empty=make(body,'p','검색 결과가 없습니다.');
      empty.hidden=true;
      const summary=make(body,'p',null,'cs-picked');
      summary.setAttribute('aria-live','polite');
      const picked=new Set(selected);
      const actions=make(body,'div',null,'cs-actions cs-save');
      if(token)button(actions,'취소',show);
      const save=button(actions,token?'변경 후 재발급':'임원 링크 만들기',()=>{
        if(token)confirmChange([...picked]);
        else return load([...picked]);
      },'cs-go');
      const refresh=()=>{
        summary.textContent=picked.size?picked.size+'명 · '+names([...picked]):'선택한 임원이 없습니다.';
        save.disabled=!picked.size||!!token&&picked.size===selected.length&&selected.every(k=>picked.has(k));
      };
      const rows=members.map(member=>{
        const row=make(group,'label');
        const box=make(row,'input');
        box.type='checkbox';
        box.checked=picked.has(member.key);
        make(row,'span',member.name);
        box.onchange=()=>{
          if(!live()||!row.isConnected)return;
          if(box.checked)picked.add(member.key);
          else picked.delete(member.key);
          refresh();
        };
        return row;
      });
      search.oninput=()=>{
        if(!live()||!search.isConnected)return;
        rows.forEach((row,i)=>{row.hidden=!playerMatchesQuery(members[i],search.value);});
        empty.hidden=rows.some(row=>!row.hidden);
      };
      refresh();
    }
    function show(){
      reset();
      make(body,'p',selected.length+'명 · '+names(selected),'cs-picked');
      make(body,'p','임원방에만 보내세요. 링크를 받은 사람은 이름을 골라 오늘 경기를 운영할 수 있습니다.','cs-warn');
      const url=new URL('checkin.html',location.href);
      url.searchParams.set('id',gameId);
      url.hash='staff='+token;
      const tools=make(body,'div',null,'cs-actions');
      if(navigator.share)button(tools,'임원방에 공유',async()=>{
        try{
          await navigator.share({title:'민턴LIVE · 오늘 임원용',text:'본인 이름을 눌러 오늘 경기를 진행하세요. 임원 외에는 전달하지 마세요.',url:url.href});
          if(!live()||!tools.isConnected)return;
          note('회원과 공용 패드에는 회원용 대진 링크를 보내세요.');
        }catch(e){
          if(live()&&tools.isConnected&&e?.name!=='AbortError')note('공유 창이 열리지 않으면 임원 링크를 복사하세요.',true);
        }
      },'cs-share');
      button(tools,'임원 링크 복사',async()=>{
        try{
          await navigator.clipboard.writeText(url.href);
          if(live()&&tools.isConnected)note('복사했습니다. 임원방에만 보내세요.');
        }catch{
          if(live()&&tools.isConnected)window.prompt('임원방에만 보낼 링크를 복사하세요.',url.href);
        }
      },'cs-go');
      const options=make(body,'div',null,'cs-actions');
      button(options,'임원 변경',()=>edit());
      button(options,'재발급',()=>confirmChange(selected));
      button(options,'전원 회수',()=>confirmChange([]),'cs-danger');
    }
    return load();
  }

  async function join({gameId,token,call,finish,valid}){
    if(!game(gameId)||!valid())return;
    const {live,body,button,reset}=open('내 이름 선택',valid);
    async function enter(person){
      if(!live())return;
      if(!key(token))return reset('임원방에서 받은 링크를 다시 열어 주세요.',true);
      reset(person?'운영 화면을 여는 중입니다.':'임원 명단을 확인하고 있습니다.');
      try{
        if(person){
          const data=await call({action:'staffJoin',gameId,token,key:person.key});
          if(!live())return;
          if(data?.staffPass?.key!==person.key||!key(data.staffPass.proof))throw Error();
          await finish(data.staffPass);
          if(live())clear();
          return;
        }
        const data=await call({action:'staffNames',gameId,token});
        if(!live())return;
        if(!validNames(data?.names)||!data.names.length||!data.clubName||!data.gameDate)throw Error();
        reset();
        make(body,'p',data.clubName+' · '+data.gameDate);
        make(body,'strong','본인 이름을 누르면 바로 운영할 수 있습니다.');
        const list=make(body,'div',null,'cs-members');
        for(const p of data.names)button(list,p.name,()=>enter(p),'cs-go');
      }catch(e){
        if(!live())return;
        if(invalid(e))return reset('임원 링크가 만료되었거나 변경됐습니다. 오늘 임원 링크를 다시 받아 주세요.',true);
        reset('임원 화면을 열지 못했습니다. 인터넷 연결을 확인해 주세요.',true);
        button(body,'다시 확인',()=>enter());
      }
    }
    return enter();
  }
  globalThis.clubStaffUI={manage,join,clear};
})();
