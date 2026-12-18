// Read-only adapter for the standalone display. Local viewers never use an
// operator account, even if this browser also has a signed-in roster owner.
(function(){
  'use strict';
  const storage='minton_display_links_v1';
  const validKey=k=>typeof k==='string'&&/^[0-9a-f]{40}$/.test(k);
  const kind=id=>typeof id!=='string'?'':/^C[0-9a-f]{32}$/.test(id)?'club':
    /^D[A-Z2-9]{7}$/.test(id)?'daily':/^[A-Z0-9]{6}$/.test(id)?'team':/^T[A-Z2-9]{7}$/.test(id)?'rsvp':'';
  const validName=s=>typeof s==='string'&&s.trim()&&s.length<=80&&!/[\x00-\x1f<>@#?=&/]|[0-9a-f]{32}/i.test(s);
  const date=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s);
  const invalid=()=>Error('회원용 경기 링크나 경기 코드를 확인하세요. 임원용·위임용 링크는 사용할 수 없습니다.');
  const connection=()=>Error('대진판에 연결할 수 없습니다. 인터넷 연결 후 다시 시도하세요.');
  const unavailable=()=>Error('아직 게임이 없거나 경기 링크가 만료됐습니다. 오늘의 회원용 링크를 확인하세요.');
  const different=()=>Object.assign(Error('Google 계정과 클럽 권한을 확인하세요. 클럽 목록을 다시 불러오세요.'),{unavailableAccount:true});
  const normalize=id=>/^c[0-9a-f]{32}$/i.test(id)?'C'+id.slice(1).toLowerCase():id.toUpperCase();
  function parse(value,liveOnly=false){
    if(typeof value!=='string')throw invalid();
    const text=value.trim();
    if(!text||text.length>2048||/[#\\\x00-\x1f]/.test(text))throw invalid();
    if(!liveOnly&&/^[a-z0-9]+$/i.test(text)&&kind(normalize(text)))return normalize(text);
    let u;
    try{u=new URL(text,location.href);}catch{throw invalid();}
    if(u.origin!==location.origin||!/^https?:$/.test(u.protocol)||u.username||u.password)throw invalid();
    const path=file=>u.pathname===new URL(file+'.html',location.href).pathname;
    const id=normalize(u.searchParams.get('id')||''),type=kind(id);
    if(!/^[a-z0-9]+$/i.test(u.searchParams.get('id')||'')||!type||
       (liveOnly&&type!=='team')||!path(type==='team'?'view':type==='rsvp'?'rsvp':'checkin'))throw invalid();
    // RSVP can append viewer/member when opening a team board. Neither is
    // evidence of identity. Never retain them, forward them or prefill a name.
    for(const [k,v] of u.searchParams){
      if(u.searchParams.getAll(k).length!==1)throw invalid();
      if(k==='id'||k==='v'&&/^\d+\.\d+\.\d+$/.test(v))continue;
      if(type==='team'&&(k==='viewer'&&validName(v)||k==='member'&&/^[a-z0-9_-]{1,80}$/i.test(v)))continue;
      throw invalid();
    }
    return id;
  }

  function bookmarks(){
    let list;
    try{list=JSON.parse(localStorage.getItem(storage)||'[]');}catch{return [];}
    if(!Array.isArray(list))return [];
    const entries=[];
    for(const row of list){
      const id=row?.id,type=kind(id);
      if(!type||type==='rsvp'||!validName(row.name)||!date(row.gameDate)||
         type!=='club'&&!validName(row.viewer)||entries.some(x=>x.id===id))continue;
      entries.push({id,name:row.name,gameDate:row.gameDate,...(type==='club'?{}:{viewer:row.viewer})});
    }
    return entries;
  }
  function save(entries){
    try{
      const text=JSON.stringify(entries);
      if(entries.length)localStorage.setItem(storage,text);
      else localStorage.removeItem(storage);
      if((localStorage.getItem(storage)||'[]')!==text)throw Error();
    }catch{throw Error('이 기기에 저장할 수 없습니다. Safari 또는 Chrome의 사이트 저장 공간을 확인하세요.');}
  }
  const item=row=>({key:'local:'+row.id,name:row.name,
    detail:(kind(row.id)==='team'?'팀전':'자유운동')+' · '+row.gameDate+' · 이 기기'});
  async function request(url,options,timeout=15000){
    const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),timeout);
    try{
      const response=await fetch(url,{...options,credentials:'omit',cache:'no-store',redirect:'error',
        referrerPolicy:'no-referrer',signal:ctrl.signal});
      const json=await response.json();
      if(!response.ok&&!json?.error)throw connection();
      return json;
    }catch{throw connection();}
    finally{clearTimeout(timer);}
  }
  async function resolve(id){
    if(kind(id)!=='rsvp')throw invalid();
    // Read just the published URL. Do not request a roster or RSVP responses.
    const base=window.KokMatchFirebaseConfig?.databaseURL;
    if(!base)throw connection();
    const value=await request(base+'/live/rsvp_'+id+'/session/liveUrl.json',{method:'GET'});
    if(!value)throw Error('아직 대진이 게시되지 않았습니다. 게시 후 다시 열어 주세요.');
    return parse(value,true);
  }
  function result(data){
    const b=data?.board;
    if(data?.operator!==false||data.session||data.scope||data.actor||!b||
       !Array.isArray(b.active)||!Array.isArray(b.next)||!date(data.gameDate)||!validName(data.clubName))throw invalid();
    return {operator:false,clubName:data.clubName,gameDate:data.gameDate,board:b};
  }
  async function preview(id,viewer){
    const data=kind(id)==='club'?{action:'view',gameId:id}:{action:'boardPreview',gameId:id,viewer};
    const body=await request('https://us-central1-kokmatch-23b31.cloudfunctions.net/dailyClubGame',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({data})});
    if(body?.error){
      if(body.error.status==='NOT_FOUND')throw unavailable();
      if(body.error.status==='PERMISSION_DENIED')throw Error(data.viewer?
        '참가자 명단의 본인 이름을 확인하고 경기 링크를 다시 등록하세요.':'회원용 경기 링크를 확인하세요.');
      if(body.error.status==='INVALID_ARGUMENT')throw invalid();
      throw connection();
    }
    return result(body?.result);
  }
  // Embedded browsers may reject native prompts, especially after resolving an RSVP.
  function askViewer(id){
    const dialog=window.document?.getElementById('boardIdentity');
    if(!dialog?.showModal)return window.prompt('참가자 명단에 있는 본인 이름을 입력하세요. 확인을 누르면 매번 입력하지 않도록 이 기기에만 이름과 경기 링크를 저장합니다. 공용 기기에서는 사용 후 목록에서 지우세요.');
    if(dialog.open)throw Error('이름 입력을 먼저 마쳐 주세요.');
    return new Promise(resolve=>{
      const field=dialog.querySelector('input'),form=dialog.querySelector('form');
      let value=null;
      const login=window.document.getElementById('boardTeamLogin');
      if(login){
        login.hidden=kind(id)!=='team';
        login.onclick=login.hidden?null:()=>location.assign('./view.html?id='+id+'&choose=1');
      }
      field.value='';
      form.onsubmit=e=>{
        e.preventDefault();
        if(!field.value.trim()){field.focus();return;}
        value=field.value;
        dialog.close();
      };
      dialog.querySelector('#cancelBoardViewer').onclick=()=>dialog.close();
      dialog.onclose=()=>{field.value='';resolve(value);};
      dialog.showModal();
    });
  }
  async function add(input){
    const inputId=parse(input);
    const id=kind(inputId)==='rsvp'?await resolve(inputId):inputId;
    let viewer;
    if(kind(id)!=='club'){
      const entered=await askViewer(id);
      if(entered==null)throw Error('등록을 취소했습니다.');
      viewer=entered.trim().normalize();
      if(!validName(viewer))throw Error('참가자 명단에 있는 본인 이름을 입력하세요.');
    }
    const {clubName:name,gameDate}=await preview(id,viewer);
    const entry={id,name,gameDate,...(viewer?{viewer}:{})};
    save([entry,...bookmarks().filter(x=>x.id!==id)]);
    return item(entry);
  }
  async function remove(key){
    const list=bookmarks();
    if(!list.some(entry=>item(entry).key===key))throw invalid();
    save(list.filter(entry=>item(entry).key!==key));
  }

  let sdk,loading;
  async function load(){
    const root='https://www.gstatic.com/firebasejs/10.12.0/';
    const [apps,api,f]=await Promise.all([import(root+'firebase-app.js'),import(root+'firebase-auth.js'),import(root+'firebase-functions.js')]);
    const app=apps.getApps().find(a=>a.name==='roster-cloud')||apps.initializeApp(window.KokMatchFirebaseConfig,'roster-cloud');
    const auth=api.getAuth(app);
    const call=f.httpsCallable(f.getFunctions(app,'us-central1'),'dailyClubGame',{timeout:15000});
    sdk={auth,api,call,
      broadcast:()=>f.httpsCallable(f.getFunctions(app,'us-central1'),'courtBroadcast',{timeout:15000}),
      lines:()=>f.httpsCallable(f.getFunctions(app,'us-central1'),'courtVoiceLine',{timeout:105000})};
    await auth.authStateReady();
    return sdk;
  }
  function account(){
    if(!loading)loading=load().catch(()=>{loading=sdk=null;throw connection();});
    return loading;
  }
  async function signIn(){
    // Account initialization starts in list(). Preserve the tap for Safari.
    const {api,auth}=sdk||await account();
    const provider=new api.GoogleAuthProvider();
    provider.setCustomParameters({prompt:'select_account'});
    try{await api.signInWithPopup(auth,provider);}
    catch(e){throw Error(e.code==='auth/popup-closed-by-user'?'로그인을 취소했습니다.':'Safari 또는 Chrome에서 팝업을 허용하고 다시 로그인하세요.');}
  }
  async function signOut(){
    const {api,auth}=await account();
    try{await api.signOut(auth);}catch{throw connection();}
  }
  async function ownerCall(client,input){
    const uid=client.auth.currentUser?.uid;
    if(!uid)throw different();
    let reply;
    try{reply=await client.call(input);}
    catch(e){
      if(e.code==='functions/not-found')throw unavailable();
      if(['functions/unauthenticated','functions/permission-denied'].includes(e.code))throw different();
      throw connection();
    }
    if(uid!==client.auth.currentUser?.uid)throw different();
    return reply.data;
  }
  async function list(){
    const local=bookmarks().map(item);
    let client;
    try{client=await account();}
    catch(e){if(local.length)return {signedIn:false,clubs:local};throw e;}
    if(!client.auth.currentUser)return {signedIn:false,clubs:local};
    try{
      const data=await ownerCall(client,{action:'boardList'});
      if(!Array.isArray(data?.clubs))throw connection();
      const clubs=data.clubs.filter(c=>validKey(c?.key)&&validName(c.name)&&typeof c.detail==='string')
        .map(({key,name,detail})=>({key,name,detail}));
      return {signedIn:true,clubs:[...clubs,...local]};
    }catch(e){
      // Keep device-only boards and sign-out usable with an unlicensed account.
      if(local.length||e.unavailableAccount)return {signedIn:!!client.auth.currentUser,clubs:local};
      throw e;
    }
  }
  async function view(key){
    if(validKey(key))return result(await ownerCall(await account(),{action:'boardGet',key}));
    const row=bookmarks().find(x=>item(x).key===key);
    if(!row)throw invalid();
    const data=await preview(row.id,row.viewer);
    const current=bookmarks().find(x=>x.id===row.id);
    if(!current||current.viewer!==row.viewer||row.gameDate!==current.gameDate)throw Error('기기에 저장한 링크가 변경됐습니다. 목록에서 다시 선택하세요.');
    if(kind(row.id)==='team'&&row.gameDate!==data.gameDate)throw unavailable();
    return data;
  }
  // A public link can signal a revision. Never stream a roster or render
  // event data. Fetch the same permission-checked, read-only preview again.
  function watch(key,changed){
    const row=bookmarks().find(x=>item(x).key===key);
    const type=kind(row?.id);
    const root=window.KokMatchFirebaseConfig?.databaseURL;
    if(!['team','daily'].includes(type)||!root||typeof EventSource!=='function')return null;
    const path=type==='team'?row.id+'/updatedAt':'checkin_'+row.id+'/session/serverRevision';
    const feed=new EventSource(root+'/live/'+path+'.json');
    let closed=false,last;
    function close(){closed=true;feed.close();}
    function signal(event){
      if(closed)return;
      let v;
      try{v=JSON.parse(event.data);}catch{return;}
      if(v?.path!=='/'||!(v.data===null||Number.isSafeInteger(v.data)))return;
      if(last===v.data)return;
      last=v.data;
      changed();
    }
    feed.addEventListener('put',signal);
    feed.addEventListener('patch',signal);
    feed.addEventListener('cancel',close);
    feed.addEventListener('auth_revoked',close);
    return close;
  }
  // Audio is optional, never included in the 10-second board poll or bookmarks.
  const voices=key=>audio(key,{action:'voices'});
  async function lines(key,rows){
    if(!Array.isArray(rows)||!rows.length||rows.length>2)throw invalid();
    return audio(key,{rows:rows.map(({court,rank,hash})=>({court,rank,hash}))});
  }
  async function audio(key,input){
    if(validKey(key)){
      const client=await account();
      return ownerCall({auth:client.auth,call:input.rows?client.lines():client.broadcast()},{...input,key});
    }
    const row=bookmarks().find(x=>item(x).key===key);
    if(!row)throw invalid();
    const data={...input,gameId:row.id,...(row.viewer?{viewer:row.viewer}:{})};
    const method=input.rows?'courtVoiceLine':'courtBroadcast';
    const body=await request('https://us-central1-kokmatch-23b31.cloudfunctions.net/'+method,{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({data})},input.rows?105000:15000);
    if(!body?.result||!bookmarks().some(x=>x.id===row.id&&x.viewer===row.viewer&&x.gameDate===row.gameDate))throw unavailable();
    return body.result;
  }
  async function openCode(code){
    if(!/^[A-Za-z0-9]+$/.test(code)||!kind(normalize(code)))throw invalid();
    const id=normalize(code);
    const entry=bookmarks().find(x=>x.id===id);
    return entry?item(entry):add(id);
  }
  // Only resolve the match when the viewer explicitly pairs a speaker.
  async function receiver(key){
    if(validKey(key)){
      const client=await account();
      const reply=await ownerCall({auth:client.auth,call:client.broadcast()},{action:'resolve',key});
      return reply.id;
    }
    const row=bookmarks().find(x=>item(x).key===key);
    if(!row)throw invalid();
    return row.id;
  }
  const practiceVoices=()=>request('./audio/voice-demo.json?v=1.10.851',{method:'GET'});
  globalThis.boardSource=Object.freeze({practiceVoices,list,view,watch,add,remove,signIn,signOut,receiver,voices,lines,openCode});
})();
