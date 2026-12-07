(function(){
  'use strict';
  const C=window.KokClubSkill,$=id=>document.getElementById(id),KEY='kokmatch_club_skill_links_v1';
  const read=(key,fallback)=>{try{return JSON.parse(localStorage.getItem(key))??fallback;}catch(_){return fallback;}};
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const write=(key,data)=>localStorage.setItem(key,JSON.stringify(data));
  let links=read(KEY,[]),active=null,session=null,batch=[],answers={},at=0,busy=false,flipped=false,evaluatingAsOwner=false;
  let adaptiveMode=false,autoCheckpointPending=false,visitCount=0;
  const eventRequested=new URLSearchParams(location.search).get('event')||'';
  let eventDraftNotice='';
  const from=new URLSearchParams(location.search).get('from')==='team'?'team.html':'index.html';
  const quick=new URLSearchParams(location.search).get('quick')==='1';
  $('back').href=from;
  const clubs=read('badminton_rosters_v1',{}).clubs||[];
  const nonce=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
  const message=s=>$('status').textContent=s||eventDraftNotice;
  const label=step=>step===0?'기본':`${step>0?'+':''}${(step*.2).toFixed(1)}점`;
  const ownerLink=()=>links.find(l=>l.id===active?.id);
  const eventMode=()=>!!(eventRequested||session?.event||ownerLink()?.eventId);
  const eventContext=()=>window.KokTeamEventSkill?.readContext(session?.event?.id||eventRequested||ownerLink()?.eventId);
  function eventHeading(){
    if(!eventMode())return;
    $('reviewTitle').textContent='팀전 신청자 밸런스게임';document.title='팀전 신청자 밸런스게임 · 민턴라이브';
    const context=eventContext();$('back').href=context&&(eventRequested||ownerLink())?'team.html?skillEvent='+encodeURIComponent(context.id):'team.html';
  }
  function reconcileEventDraft(result,credential){
    if(!result?.event)return;
    const key='kokmatch_skill_draft_'+result.id+'_'+credential,revisionKey=key+'_eventRevision';
    const previous=read(revisionKey,null),revision=result.event.revision;
    if(previous!==null&&previous>revision)return;
    const valid=new Set((result.questions||[]).map(q=>q.id));
    const draft=read(key,{}),removed=Object.entries(draft).filter(([id])=>!valid.has(id));
    if(removed.length){
      write(key+'_eventArchived',[...read(key+'_eventArchived',[]),{revision:previous,answers:Object.fromEntries(removed)}]);
      write(key,Object.fromEntries(Object.entries(draft).filter(([id])=>valid.has(id))));
      eventDraftNotice='신청자 변경으로 제외된 비교의 임시 답안은 따로 보관했습니다. 현재 신청자 비교를 이어갑니다.';
    }
    if(previous!==null&&previous!==revision){
      ['_plan','_planVersion','_adaptiveRequest','_adaptiveRun','_last'].forEach(suffix=>localStorage.removeItem(key+suffix));
      if(!eventDraftNotice)eventDraftNotice='신청자 변경을 반영했습니다. 저장된 유효 답안은 유지하고 질문을 다시 준비합니다.';
    }
    write(revisionKey,revision);
  }
  async function api(data){
    const own=links.find(l=>l.id===data.id&&l.key===data.key);
    if(data.action==='read'&&own&&!own.eventId&&!eventMode()&&window.KokSkillBatch){
      const club=read('badminton_rosters_v1',{}).clubs?.find(c=>c.id===own.clubId);
      data={...data,clubId:own.clubId,baselines:window.KokSkillBatch.reviewBaselines(own,club)};
    }
    if(session?.event&&data.id===session.id&&['answer','assess','batch'].includes(data.action))data={...data,expectedRevision:session.event.revision};
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),25000);
    let response,json;
    try{
      response=await fetch('https://us-central1-kokmatch-23b31.cloudfunctions.net/clubSkillCalibration',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({data}),signal:controller.signal});
      json=await response.json();
    }catch(_){
      const error=Error('연결을 확인하고 다시 시도해 주세요.');
      error.name='ConnectionError';throw error;
    }finally{clearTimeout(timer);}
    if(!response.ok||json.error)throw Error(json.error?.message||'연결을 확인해 주세요.');
    const result=json.result;
    if(result&&!result.event&&!result.needsIdentity&&Array.isArray(result.questions)){
      const identity=data.action==='join'?{key:data.respondentKey,playerId:data.playerId}:read('kokmatch_skill_identity_'+result.id,null);
      if(identity&&identity.key===(data.respondentKey||data.key)&&identity.playerId){
        result.questions=result.questions.filter(q=>q.a!==identity.playerId&&q.b!==identity.playerId);
      }
    }
    if(result?.event&&!result.needsIdentity&&Array.isArray(result.questions)){
      const credential=data.action==='join'?data.respondentKey:data.key;
      reconcileEventDraft(result,credential);
    }
    return json.result;
  }
  function persist(entry){
    const fresh=read(KEY,[]),i=fresh.findIndex(l=>l.id===entry.id);
    if(i<0)fresh.push(entry);else fresh[i]=entry;
    write(KEY,fresh);links=fresh;
  }
  function panels(id){['setup','owner','identity','quiz','done','linkUnavailable'].forEach(s=>$(s).hidden=s!==id);}
  // Legacy roster screens and both match engines already use 40대 when absent.
  const reviewProfile=m=>({...m,ageGroup:m.ageGroup||'40대'});
  function eligible(club){
    const members=[],issues=[],names=new Map();
    const active=(club?.members||[]).filter(m=>m?.membershipStatus!=='withdrawn');
    for(const m of active){const name=String(m?.name||'').trim();names.set(name,(names.get(name)||0)+1);}
    for(const m of active){
      try{const p=C.player(reviewProfile(m));if(names.get(p.name)>1)throw Error('이름 중복');members.push(m);}
      catch(e){issues.push({name:m?.name||'이름 없음',reason:e.message});}
    }
    return {members,issues};
  }
  function checkRoster(){
    const {members,issues}=eligible(clubs[Number($('club').value)]);
    $('rosterCheck').innerHTML=issues.length?`<p>${members.length}명 비교 가능 · ${issues.length}명 정보 확인 필요</p><details><summary>확인할 회원 ${issues.length}명</summary>${issues.map(p=>`<p>${esc(p.name)} · ${esc(p.reason)}</p>`).join('')}</details>`:'';
    const legacy=members.filter(m=>!m.ageGroup).length;
    if(legacy)$('rosterCheck').innerHTML+=`<p class="muted">연령 미입력 ${legacy}명은 기존 명부와 같은 40대 기준입니다.</p>`;
    $('create').textContent=issues.length?'확인된 '+members.length+'명으로 준비':'밸런스게임 준비';
    $('create').disabled=members.length<2;
    return {members,issues};
  }
  function boundarySelection(){return [...document.querySelectorAll('.boundary-pick:checked')].map(e=>e.value);}
  function previewBoundaries(){
    if(!session||!C.measurementPairs)return;
    const selected=boundarySelection(),questions=C.measurementPairs(session.players,selected),old=new Set(session.storedQuestionIds||session.questions.map(q=>q.id));
    const cross=questions.filter(q=>q.kind==='cross-grade'),added=cross.filter(q=>!old.has(q.id));
    const name=id=>session.players.find(p=>p.id===id)?.name||id;
    $('boundaryPreview').innerHTML=`<p>기존 응답 ${session.count}건 보존 · 추가 교차 질문 ${added.length}개</p>`+cross.map(q=>`<p>${esc(name(q.a))} ↔ ${esc(name(q.b))}${old.has(q.id)?' · 기존 질문':''}</p>`).join('');
    const grades=[...new Set(session.players.map(p=>p.grade))],chosenGrades=new Set(session.players.filter(p=>selected.includes(p.id)).map(p=>p.grade));
    const missing=grades.filter(g=>!chosenGrades.has(g));
    if(grades.length>1&&missing.length)$('boundaryPreview').innerHTML+=`<p class="muted">${missing.map(esc).join('·')} 경계 선수를 선택해 주세요. 선수의 평가값은 자동 입력하지 않습니다.</p>`;
    $('configureMeasurement').disabled=session.closed||session.expiresAt<=Date.now()||(grades.length>1&&missing.length>0);
  }
  function namedOwnerReview(){
    return session.namedOwnerReview&&!Object.keys(session.ownerAnswers||{}).length&&!Object.keys(read(draftKey(),{})).length;
  }
  function assessmentPlan(){
    const own=ownerLink();if(!own)return null;
    if(own.recommendation?.sourceId===session.id)return own.recommendation;
    if(window.MintonRecommendedPlan?.sourceId===session.id)return window.MintonRecommendedPlan;
    return window.KokSkillPlan?.recommend(session)||null;
  }
  function renderRecommendations(){
    if(!$('recommendationSetup'))return;
    if(namedOwnerReview()){$('recommendationSetup').hidden=true;$('answerSelf').hidden=false;return;}
    const own=ownerLink(),plan=assessmentPlan();$('recommendationSetup').hidden=!plan;if(!plan)return;
    if(window.KokSkillPlan?.nextQuestions){
      const limit=session.adaptiveSupported?10:12,next=window.KokSkillPlan.nextQuestions(session,limit);own.recommendation=plan;persist(own);
      $('recommendedSummary').textContent=`기존 ${session.count}응답 재사용 · 다음 비교 최대 ${limit}문항 중 ${next.length}문항. 동급·인접 급수에서 근거 부족과 상충을 먼저 확인합니다. 본인이 이미 답한 쌍은 제외하며, 추가 데이터만으로 정확성이 보장되지는 않습니다.`;
      $('recommendedCandidates').innerHTML=next.map(q=>`<p>${esc(session.players.find(p=>p.id===q.a)?.name)} ↔ ${esc(session.players.find(p=>p.id===q.b)?.name)} · ${esc(q.reason)}</p>`).join('')||'<p class="muted">우선 확인할 미응답 비교가 없습니다. 다른 판단자의 독립 확인이 필요할 수 있습니다.</p>';
      $('recommendedQuestions').innerHTML=next.map(q=>`<p>${esc(q.boundary)} · ${q.kind==='same-grade'?'동급':'인접 급수'} · ${esc(q.reason)}</p>`).join('');
      $('startRecommended').textContent=`추가 비교 ${next.length}문항 시작`;$('startRecommended').disabled=!next.length||session.closed||session.expiresAt<=Date.now();$('startSupplement').hidden=true;$('answerSelf').hidden=false;return;
    }
    own.recommendation=plan;persist(own);$('answerSelf').hidden=true;
    const name=id=>session.players.find(p=>p.id===id)?.name||id;
    $('recommendedSummary').textContent=`기존 ${plan.sourceCount}응답 보존 · 예비 ${plan.pilot.length}문항 → 첫 묶음 ${plan.initial.length}문항 · 문항마다 서로 다른 임원 3명 권장, 총 ${plan.initialResponses}응답. 상대 수 부족 보충 ${plan.supplement.length}문항까지 총 ${plan.fullResponses}응답 목표입니다. 정확도를 보장하는 수치는 아닙니다.`;
    $('recommendedCandidates').innerHTML=plan.candidates.map(p=>`<p><strong>${esc(name(p.id))} · ${esc(p.grade)}</strong> — ${esc(p.reason)}${p.exploratory?' · 탐색 후보':''}<br><small>유효 상대 ${p.resolved}명 · 판단자 묶음 ${p.experts}개 · 기존 연결 집단 ${p.componentSize}명</small></p>`).join('');
    $('recommendedQuestions').innerHTML=[['먼저 볼 예비 질문',plan.pilot],['첫 묶음의 나머지 질문',plan.confirm],['상대 수가 부족한 회원의 보충 질문',plan.supplement]].map(([title,list])=>`<h3>${title} ${list.length}개</h3>`+list.map(q=>`<p>${esc(q.boundary)} · ${esc(name(q.a))} ↔ ${esc(name(q.b))}</p>`).join('')).join('');
    const done=list=>list.every(q=>Object.hasOwn(session.ownerAnswers||{},q.id));
    $('startRecommended').textContent=done(plan.pilot)?done(plan.confirm)?'첫 묶음 답안 확인':`나머지 ${plan.confirm.length}문항 시작`:`예비 ${plan.pilot.length}문항 시작`;
    $('startRecommended').disabled=session.closed||session.expiresAt<=Date.now();
    $('startSupplement').textContent=`보충 ${plan.supplement.length}문항 준비`;$('startSupplement').disabled=!done(plan.initial)||session.closed||session.expiresAt<=Date.now();
  }
  async function beginRecommended(supplement=false){
    if(session?.event)return;
    if(namedOwnerReview())return openShared(ownerLink());
    if(window.KokSkillPlan?.nextQuestions){
      if(busy)return;const own=ownerLink();if(!own)return;busy=true;
      try{
        session=await api({action:'read',...active});const pending=read('kokmatch_skill_draft_'+own.id+'_'+own.key,{});const selected=Object.keys(pending).length&&own.adaptiveQuestions?.length?own.adaptiveQuestions:window.KokSkillPlan.nextQuestions(session,session.adaptiveSupported?10:12);if(!selected.length){busy=false;renderOwner();return;}
        const cross=selected.filter(q=>q.kind==='cross-grade'),missing=cross.filter(q=>!session.questions.some(v=>v.id===q.id));
        if(session.assessmentVersion!==2||missing.length){session=await api({action:'measurement',...active,boundaryIds:[...new Set(cross.flatMap(q=>[q.a,q.b]))],...(cross.length?{questionIds:cross.map(q=>q.id)}:{})});}
        own.adaptiveQuestions=selected;own.reviewPhase='adaptive';persist(own);evaluatingAsOwner=true;session={...session,answers:session.ownerAnswers||{},respondentName:'관리자 개인 평가'};busy=false;startBatch();
      }catch(e){busy=false;message(e.message);}return;
    }
    if(busy)return;const own=ownerLink(),plan=assessmentPlan();if(!own||!plan)return;busy=true;
    try{
      const questions=supplement?plan.initial.concat(plan.supplement):plan.initial;
      if(questions.some(q=>!session.questions.some(v=>v.id===q.id))||session.assessmentVersion!==2){
        const boundaryIds=[...new Set(questions.flatMap(q=>[q.a,q.b]))];
        session=await api({action:'measurement',...active,boundaryIds,questionIds:questions.map(q=>q.id)});
      }
      session=await api({action:'read',...active});
      own.recommendation=plan;own.reviewPhase=supplement?'coverage':plan.pilot.every(q=>Object.hasOwn(session.ownerAnswers||{},q.id))?'confirm':'pilot';persist(own);
      evaluatingAsOwner=true;session={...session,answers:session.ownerAnswers||{},respondentName:'관리자 예비 평가'};busy=false;startBatch();
    }catch(e){message(e.message);}finally{busy=false;}
  }
  if($('startRecommended'))$('startRecommended').onclick=()=>beginRecommended(false);
  if($('startSupplement'))$('startSupplement').onclick=()=>beginRecommended(true);
  if($('referenceExisting'))$('referenceExisting').onclick=async()=>{
    if(session?.event)return;
    if(busy||!session.referenceAvailable)return;busy=true;
    try{session=await api({action:'reference',...active,expectedRevision:session.referenceRevision});renderOwner();message('기존 답안과 최초 기준을 보존하고 연결했습니다. 명부 점수는 아직 저장하지 않았습니다.');}
    catch(e){message(e.message);}finally{busy=false;}
  };
  function renderMeasurementSetup(){
    if(!$('boundaryPlayers'))return;
    const selected=new Set(session.boundaryIds||[]);
    $('boundaryPlayers').innerHTML=session.players.map(p=>`<label class="boundary-row"><input type="checkbox" class="boundary-pick" value="${esc(p.id)}" ${selected.has(p.id)?'checked':''}><span><strong>${esc(p.name)}</strong> · ${esc(p.grade)}<br><small>점수 ${(5+p.base).toFixed(1)} · 실력 점수 ${(5+(p.skillRating??(p.base+p.skillStep*.2))).toFixed(2)}</small></span></label>`).join('');
    $('measurementSetup').open=!window.KokSkillPlan&&session.assessmentVersion!==2;
    $('measurementInfo').textContent=session.namedOwnerReview&&session.questions.some(q=>q.kind==='cross-grade')?'인접 급수 비교가 이미 준비됐습니다. 직접 추가할 때만 경계 선수를 선택하세요.':session.assessmentVersion===2?'기존 평가를 보존한 개인 실력 측정입니다. 나이·성별은 기존 점수에 포함되며 다시 보정하지 않습니다.':'기존 동급 평가를 살리고 경계 선수 교차 비교로 연결합니다. 이전 질문·응답은 삭제하지 않습니다.';
    $('answerSelf').textContent=namedOwnerReview()?'내 이름으로 참여하기':session.assessmentVersion===2?'관리자 개인 평가 시작':'나도 참여하기';
    previewBoundaries();
  }
  $('boundaryPlayers').onchange=previewBoundaries;
  $('configureMeasurement').onclick=async()=>{
    if(session?.event)return;
    if(busy)return;busy=true;$('configureMeasurement').disabled=true;
    try{session=await api({action:'measurement',...active,boundaryIds:boundarySelection()});
      if(session.assessmentVersion!==2)throw Error('새 측정 서버가 아직 반영되지 않았습니다. 기존 자료는 유지합니다.');
      session=await api({action:'read',...active});message('기존 응답을 보존하고 교차 비교를 준비했습니다.');renderOwner();
    }catch(e){message(e.message);}finally{busy=false;previewBoundaries();}
  };
  function setup(){
    panels('setup');
    $('club').innerHTML=clubs.map((c,i)=>`<option value="${i}">${esc(c.name)}</option>`).join('');
    const requested=new URLSearchParams(location.search).get('club');
    const selected=clubs.findIndex(c=>String(c.id)===requested);
    if(selected>=0)$('club').value=String(selected);
    checkRoster();
    if(!clubs.length)message('명부에 클럽과 회원을 먼저 등록해 주세요.');
    const clubLinks=links.filter(l=>!l.eventId);
    $('historyLabel').hidden=!clubLinks.length;
    $('history').innerHTML='<option value="">선택</option>'+clubLinks.slice().reverse().map(l=>`<option value="${l.id}">${esc(l.clubName)} · ${new Date(l.createdAt).toLocaleDateString('ko-KR')}</option>`).join('');
  }
  function showLinkError(reason,canRetry){
    panels('linkUnavailable');message('');
    $('linkHelp').textContent=reason;
    $('retryOpen').hidden=!canRetry;
  }
  $('retryOpen').onclick=()=>{if(active)open(active);};
  async function open(link){
    if(busy)return;
    const refreshingOwner=!$('owner').hidden&&active?.id===link.id&&active?.key===link.key&&ownerLink()?.key===link.key;
    busy=true;active=link;$('retryOpen').disabled=true;message('불러오는 중');
    try{
      const saved=read('kokmatch_skill_identity_'+link.id,null);
      session=await api({action:'read',...link});
      if(session.needsIdentity&&saved?.key&&saved.playerId){
        try{const joined=await api({action:'read',id:link.id,key:saved.key});session=joined;active={id:link.id,key:saved.key};}
        catch(e){if(e.name==='ConnectionError')throw e; /* A rejected credential can be selected again. */}
      }
      eventHeading();message('');if(ownerLink()?.key===active.key)renderOwner();else if(session.needsIdentity)renderIdentity();else startBatch();
    }
    catch(e){
      if(e.name==='ConnectionError'){
        if(refreshingOwner)message('연결할 수 없어 이전 결과를 표시합니다. 연결되면 결과를 새로고침해 주세요.');
        else showLinkError('연결을 확인하고 다시 열어 주세요.',true);
      }else if(e.message==='링크를 확인해 주세요.'){
        showLinkError('공유받은 평가 링크 전체를 다시 열어 주세요.',false);
      }else if(e.message==='만료된 링크입니다.'){
        showLinkError('만료된 평가입니다. 운영자에게 새 링크를 요청해 주세요.',false);
      }else showLinkError(e.message,true);
    }finally{busy=false;$('retryOpen').disabled=false;}
  }
  function resultState(p,original,current){
    if(p.supersededBy)return {key:'archived',title:'통합된 이전 평가',reason:'이 답안은 최신 평가에 포함됐습니다. 이 점수는 다시 적용하지 않습니다.'};
    if(p.assessment&&!p.reviewed)return {key:'pending',title:'평가 부족 · 미반영',reason:p.assessment.reason};
    if(p.model?.startsWith('comparison-v')){
      const same=window.KokSkillBatch.same;
      if(!same(original,current))return {key:'changed',title:'명부 변경됨',reason:'명부가 변경됐습니다. 새로고침해 주세요.'};
      if(!p.opponents)return {key:'unreviewed',title:'초기 추정',reason:'비교 응답이 없어 초기 추정을 유지합니다.'};
      const note=p.assessment?'급수 간 연결과 상대 3명 이상의 유효 비교를 확인했습니다.':p.connected?'누적 비교 전체로 추정했습니다.':'비교 집단 간 연결이 부족합니다. 다른 집단과 비교하면 전체 점수가 더 정확해집니다.';
      return p.ready?{key:'ready',title:'저장 가능',reason:note}:{key:'applied',title:'반영 완료',reason:note};
    }
    const fields=['name','grade','gender','ageGroup'];
    const profileValue=(m,k)=>k==='ageGroup'?(m[k]||'40대'):k==='gender'?(['F','여'].includes(m[k])?'여':['M','남'].includes(m[k])?'남':m[k]):m[k];
    const sameProfile=original&&current&&fields.every(k=>String(profileValue(current,k)??'')===String(profileValue(original,k)??''));
    const step=Number(current?.skillStep||0),before=Number(original?.skillStep||0);
    const sameLevel=String(current?.level??'')===String(original?.level??'');
    const expected=Math.round((Number(original?.level)+(p.step-before)*.2)*10)/10;
    const applied=sameProfile&&p.step!==p.current&&step===p.step&&Number.isFinite(expected)&&Math.abs(Number(current.level)-expected)<.001;
    if(applied)return {key:'applied',title:'반영 완료',reason:'현재 명부가 이 보정안과 일치합니다.'};
    if(!sameProfile||step!==before||!sameLevel)return {key:'changed',title:'명부 변경됨',reason:'현재 명부와 달라 이 제안은 적용할 수 없습니다. 새 점검이 필요합니다.'};
    if(!p.opponents)return {key:'unreviewed',title:'비교 전',reason:'아직 비교 응답이 없습니다.'};
    if(p.ready)return {key:'ready',title:'적용 가능 · 미반영',reason:'비교 근거를 확인한 뒤 명부에 저장해 주세요.'};
    if(p.reviewed&&p.step===p.current)return {key:'same',title:'현재 값 유지',reason:'전체 비교 관계에서 현재 보정값을 유지하는 안입니다.'};
    return {key:'pending',title:'추가 확인 · 미반영',reason:p.opponents<3?`서로 다른 상대 ${3-p.opponents}명 이상과 추가 비교가 필요합니다.`:
      p.conflicts?`${p.conflicts}개 비교에서 판단이 나뉘었습니다. 해당 비교를 추가 확인해 주세요.`:'전체 비교 관계가 충분히 맞지 않아 추가 확인이 필요합니다.'};
  }
  function comparisonCoverage(players,questions,evidence={}){
    const byId=new Map(players.map(p=>[p.id,p])),crossMembers=new Set();
    let same=0,cross=0;
    for(const q of questions){
      const n=evidence[q.id]?.count||0,a=byId.get(q.a),b=byId.get(q.b);
      if(!n||!a?.grade||!b?.grade)continue;
      if(a.grade===b.grade)same+=n;
      else{cross+=n;crossMembers.add(a.id);crossMembers.add(b.id);}
    }
    const multiGrade=new Set(players.map(p=>p.grade).filter(Boolean)).size>1;
    return {same,cross,multiGrade,missing:multiGrade?players.filter(p=>!crossMembers.has(p.id)).length:0};
  }
  function reviewProgress(players,questions,proposals){
    const rows=players.map(player=>{
      const p=proposals.find(p=>p.id===player.id),complete=(p?.opponents||0)>0;
      return {name:player.name,complete,missing:complete?0:1,reason:complete?'비교 반영 가능':'아직 비교 응답 없음'};
    });
    const done=rows.filter(r=>r.complete).length,percent=players.length?Math.floor(done/players.length*100):null;
    return {total:players.length,done,percent,remaining:percent===null?null:100-percent,minimumQuestions:Math.ceil((players.length-done)/2),pending:rows.filter(r=>!r.complete),excluded:[]};
  }

  function proposalRow(proposal,own,club){
    const original=own.snapshots[Number(proposal.id.slice(1))];
    const current=window.KokSkillBatch.reviewedMember(club,original);
    if(current&&window.KokSkillBatch?.sourceConflict?.(club,current,own.id,{createdAt:own.createdAt}))return {p:proposal,current,original,state:{key:'changed',title:'다른 평가로 갱신됨',reason:'이 평가 이후 저장한 실력점수를 보호합니다. 최신 평가를 사용하거나 새 평가에서 확인해 주세요.'}};
    const baseline=window.KokSkillBatch?.baseline(club,own.id,proposal.id,current);
    if(proposal.basis){
      const matchesBasis=window.KokSkillBatch?.same(current,proposal.basis);
      const sameIdentity=window.KokSkillBatch?.sameIdentity(original,current);
      if(!matchesBasis||!sameIdentity)return {p:proposal,current,original,state:{key:'changed',title:'명부 확인 필요',reason:'회원 정보가 변경됐습니다. 결과를 새로고침해 주세요. 회원 이름과 현재 값을 확인합니다.'}};
      const p={...proposal,current:Number(current.skillStep||0)};
      let state=resultState(p,current,current);
      if(!p.model?.startsWith('comparison-v')&&!(p.assessment&&!p.reviewed)&&baseline&&p.step===p.current)state={key:'applied',title:'반영 완료',reason:'현재 명부가 이 보정안과 일치합니다.'};
      return {p,state,original:current,current};
    }
    const p=baseline?{...proposal,current:baseline.skillStep,ready:!!proposal.reviewed&&proposal.step!==baseline.skillStep}:{...proposal};
    let state=resultState(p,baseline||original,current);
    if(baseline&&!(proposal.assessment&&!proposal.reviewed)&&proposal.step===baseline.skillStep)state={key:'applied',title:'반영 완료',reason:'현재 명부가 이 보정안과 일치합니다.'};
    return {p,state,original:baseline||original,current};
  }
  function evidenceStrength(p){
    const e=p.evidenceStrength;
    if(!Number.isInteger(e?.respondentSlots)||!Number.isInteger(e.confirmedPairs))return '';
    if(!e.respondentSlots)return '<p class="muted">유효한 응답 기록을 기다리고 있습니다.</p>';
    const source=e.respondentSlots===1?'한 응답 기록에 의존':`서로 다른 응답 기록 ${e.respondentSlots}개`;
    return `<p class="muted">${source} · 기명 응답으로 재확인한 비교 ${e.confirmedPairs}쌍</p>`;
  }
  function scoreLine(current,proposed){
    if(!Number.isFinite(current))return '';
    if(!Number.isFinite(proposed))return `${current.toFixed(3)} <small>현재 점수 유지</small>`;
    const delta=proposed-current;
    return `${current.toFixed(3)} <span>→</span> ${proposed.toFixed(3)} <b>${delta>0?'+':''}${delta.toFixed(3)}</b>`;
  }
  function renderOwner(){
    if(session?.event){renderEventOwner();return;}
    evaluatingAsOwner=false;renderMeasurementSetup();renderRecommendations();
    panels('owner');const own=ownerLink();
    $('ownerResults').hidden=!session.count;
    $('clubTitle').textContent=session.clubName+' · 클럽 내 실력 평가';
    const progress=reviewProgress(session.players,session.questions,session.proposals);
    const coverage=comparisonCoverage(session.players,session.questions,session.evidence);
    const coverageNote=coverage.multiGrade
      ?(coverage.missing?`${coverage.missing}명은 다른 급수와 직접 비교한 자료가 없습니다.`:'')
      :'이 명부에는 다른 급수 회원이 없어 급수 간 실력 차이를 확인할 수 없습니다.';
    const pending=progress.pending.length?`<details><summary>비교 전 ${progress.pending.length}명</summary>${progress.pending.map(r=>`<p>${esc(r.name)}</p>`).join('')}</details>`:'';
    const coverageHtml=`<details><summary>비교 자료 · ${progress.done}/${progress.total}명</summary><p>같은 급수 비교 ${coverage.same}건 · 다른 급수 비교 ${coverage.cross}건</p>${coverageNote?`<p class="muted">${coverageNote}</p>`:''}${pending}</details>`;
    let readiness='';
    if(session.assessmentVersion===2){
      const total=window.KokSkillReadiness.overall(session.players,session.proposals);
      readiness=`<div class="readiness overall-readiness"><div class="readiness-heading"><h2>전체 초기 점수 준비율</h2><strong>${total.percent}%</strong></div><progress value="${total.percent}" max="100" aria-label="전체 회원 초기 점수 조건 충족률"></progress><p>${total.total}명 중 ${total.ready}명 조건 충족 · ${total.remaining}명 초기 근거 보완 필요</p><p class="muted">유효 상대 3명과 급수 간 연결을 갖춘 비율입니다.</p></div>`;
    }
    $('collectionProgress').innerHTML=readiness+coverageHtml;
    if($('referenceExisting')){$('referenceExisting').hidden=!session.referenceAvailable;$('referenceExisting').textContent=`기존 ${session.referenceAvailable?.sourceCount||0}답안 연결`;}
    if($('referenceInfo')){$('referenceInfo').hidden=!session.referenceInfo;$('referenceInfo').textContent=session.referenceInfo?`기존 ${session.referenceInfo.sourceCount}개 + 새 ${session.referenceInfo.targetCount}개 · 중복 ${session.referenceInfo.deduplicated}개 정리 · 통합 ${session.referenceInfo.total}개 · 최초 기준으로 재계산 · 명부 점수는 별도 저장합니다. 판단자 수는 응답 묶음 수이며 독립 인원이 확인된 수는 아닙니다.`:'';}
    const currentClub=read('badminton_rosters_v1',{}).clubs?.find(c=>c.id===own.clubId);
    if(session.clubId&&session.clubId!==own.clubId)throw Error('평가와 명부의 클럽이 다릅니다.');
    const rows=session.proposals.map(p=>proposalRow(p,own,currentClub));
    const count=key=>rows.filter(r=>r.state.key===key).length;
    const ready=rows.filter(r=>r.state.key==='ready');
    own.readyCount=ready.length;own.closed=session.closed;own.reviewedAt=session.reviewedAt||own.reviewedAt||0;persist(own);
    $('applyAll').hidden=!ready.length;$('applyAll').textContent=`보정안 ${ready.length}명 일괄 저장`;
    $('undoBatch').hidden=!currentClub?.skillReview?.latest;
    $('notice').textContent=`${session.count}개 응답 저장됨 · ${rows.filter(r=>r.p.opponents).length}/${rows.length}명 비교`;
    $('notice').className=ready.length?'ready-notice':'muted';
    $('resultSummary').innerHTML=[['applied','반영 완료'],['ready','적용 가능'],['pending','평가 부족'],['same','변경 없음']].map(([key,title])=>`<div><strong>${count(key)}명</strong><span>${title}</span></div>`).join('');
    $('resultHelp').textContent=count('applied')?`${count('applied')}명 보정값 명부 반영 완료. 이 기기의 명부로 새 대진을 생성하면 적용됩니다. 이미 생성한 대진은 그대로 유지됩니다.`:ready.length?'보정안을 명부에 저장하면 새 대진에 적용됩니다.':'현재 명부 값을 유지합니다.';
    if(ready.length)$('resultHelp').textContent+=` 추가 저장 가능 ${ready.length}명.`;
    if(count('pending'))$('resultHelp').textContent+=` 추가 확인 ${count('pending')}명은 현재 값을 유지하며, 추가 비교 후 조정할 수 있습니다.`;
    if(count('unreviewed'))$('resultHelp').textContent+=` 아직 비교하지 않은 회원 ${count('unreviewed')}명.`;
    if(session.supersededBy){
      $('undoBatch').hidden=true;$('referenceExisting').hidden=true;$('measurementSetup').hidden=true;$('recommendationSetup').hidden=true;
      $('resultSummary').innerHTML='<p style="grid-column:1/-1">통합된 이전 평가 · 원본 보존</p>';$('resultHelp').textContent='기존 답안은 최신 평가에 포함됐습니다. 이전 점수는 다시 적용하지 않습니다.';
      const latest=links.find(l=>l.id===session.supersededBy&&l.clubId===own.clubId);
      if(latest){const a=document.createElement('a');a.href='skill-review.html?from='+(from==='team.html'?'team':'daily')+'&review='+encodeURIComponent(latest.id);a.textContent='통합 평가 열기';$('resultHelp').append(' ',a);}
    }
    if(session.legacyCount)$('resultHelp').textContent+=` 기존 개별 링크 응답 ${session.legacyCount}개도 포함됩니다. 이미 참여한 분은 중복 참여하지 말고 기존 링크에서 수정해 주세요.`;
    const order={ready:0,pending:1,applied:2,changed:3,same:4};
    $('proposals').innerHTML=rows.filter(r=>r.p.opponents||r.p.assessment).sort((a,b)=>order[a.state.key]-order[b.state.key]).map(({p,state,current})=>{
      const player=session.players.find(v=>v.id===p.id),before=5+(p.currentRating??(player.base+p.current*.2)),after=5+(p.skillRating??(player.base+p.step*.2)),delta=after-before;
      const change=delta>0?'+'+delta.toFixed(3):delta.toFixed(3);
      const evidence=(p.comparisons||[]).map(c=>`<li>${esc(c.name)}${c.grade?` (${esc(c.grade)} · ${c.kind==='cross-grade'?'교차':'동급'})`:''} 대비 ${!c.agree?'의견 나뉨':c.outcome==='tie'?'비슷함':c.outcome==='higher'?'개인 실력 우세':'개인 실력 열세'} · 응답 ${c.votes}건</li>`).join('');
      const propose=state.key==='ready',retained=Number.isFinite(current?.skillRating)?5+current.skillRating:before;
      const score=state.key==='archived'||state.key==='changed'?'':scoreLine(propose?before:retained,propose?after:null);
      const readiness=window.KokSkillReadiness.player(p);
      const readinessHtml=readiness?`<div class="readiness"><div class="readiness-heading"><span>초기 점수 준비율</span><strong>${readiness.percent}%</strong></div><progress value="${readiness.percent}" max="100" aria-label="${esc(p.name)} 초기 점수 조건 진행률"></progress><p>유효 상대 ${readiness.resolved}명 / 최소 3명 · 급수 연결 ${readiness.linkedGrades}/${readiness.requiredGrades}개</p><p class="muted">${esc(readiness.reason)}</p></div>`:'';
      return `<article class="result-row"><div class="result-heading"><strong>${esc(p.name)}</strong><span class="result-status ${state.key}">${state.title}</span></div>${readinessHtml}<p class="score-change">${score}</p>${evidenceStrength(p)}${propose?`<p>${Number.isFinite(p.baseRating)?`기본 표시 ${(p.baseRating+5).toFixed(3)} ${p.adjustment>=0?'+':'−'} 개인 보정 ${Math.abs(p.adjustment).toFixed(3)} = 추정 표시 ${(p.skillRating+5).toFixed(3)}`:'해당 클럽 비교로 추정한 최종 실력'} · 성별·연령 추가 보정 없음</p>`:''}<p class="muted">${esc(state.reason)}</p><details><summary>비교 근거 · 상대 ${p.opponents}명</summary><p>응답 기록 ${p.experts}개 · 유효 비교 ${p.resolved??'확인 중'}개</p>${p.assessment?`<p>동급 상대 ${p.assessment.sameGradeOpponents}명 · 교차 상대 ${p.assessment.crossGradeOpponents}명 · 연결 급수 ${p.assessment.linkedGrades.map(esc).join('·')}</p>`:''}<ul>${evidence||'<li>결과를 새로고침하면 근거를 확인할 수 있습니다.</li>'}</ul><p class="muted">음수 표시를 피하려고 기본·추정 점수에 각각 5점을 한 번 더합니다. 보정값에는 더하지 않습니다. 저장·대진 계산은 내부 점수를 사용하며, 표시점수는 승률·실력 배수·10점 만점이 아닙니다.</p></details>${state.key==='ready'?`<button class="primary" data-apply="${p.id}">명부에서 ${change} 적용 확인</button>`:''}</article>`;
    }).join('')||'<p class="muted">첫 비교를 기다리고 있습니다.</p>';
    $('answerSelf').textContent=namedOwnerReview()?'내 이름으로 참여하기':session.assessmentVersion===2?'관리자 개인 평가 시작':'나도 참여하기';
    $('expiry').textContent=`${new Date(session.expiresAt).toLocaleDateString('ko-KR')}까지 · ${session.closed?'마감됨':'응답 가능'}`;
    $('close').disabled=session.closed;$('answerSelf').disabled=session.closed||session.expiresAt<=Date.now();
    $('share').disabled=true;$('retryShare').hidden=true;
    if($('answerSelf').disabled)$('ownerState').textContent='응답 마감';
    else prepareOwnerShare(own);
  }
  function eventScopeMatches(context,own){
    const bridge=window.KokTeamEventSkill;
    if(!context||!own||!session?.event||context.id!==session.event.id)return false;
    const expected=bridge.signature(context);
    return own.scopeSignature===expected&&bridge.signature({players:session.players,evaluators:session.evaluators||[]})===expected;
  }
  function eventReady(proposal,context){
    const player=session.players.find(p=>p.id===proposal.id),applied=context?.applied?.[player?.memberKey];
    return !!proposal.ready&&proposal.reviewed!==false&&Number.isFinite(proposal.skillRating)&&(!applied||Math.abs(applied.skillRating-proposal.skillRating)>.000001);
  }
  function renderEventOwner(){
    evaluatingAsOwner=false;eventHeading();panels('owner');
    const own=ownerLink();if(!own||own.eventId!==session.event.id)throw Error('이 팀전의 관리자 평가 정보를 확인해 주세요.');
    const context=eventContext(),same=eventScopeMatches(context,own),players=session.players;
    ['recommendationSetup','measurementSetup','referenceExisting','referenceInfo','undoBatch','scoreFormula'].forEach(id=>$(id).hidden=true);
    $('eventInfo').hidden=false;$('eventInfo').textContent='기존 클럽 실력점수에서 출발해 신청자의 새 비교 의견을 더합니다. 확인한 보정안을 명부에 저장하고 팀전에 적용합니다. 명부에 등록되지 않은 참가자는 이번 팀전에만 반영합니다.';
    $('clubTitle').textContent=(session.event.title||context?.title||'팀전')+' · 신청자 '+players.length+'명';
    $('eventScopeInfo').hidden=same;
    $('eventScopeInfo').textContent=!context?'이 기기의 팀전 신청자 정보를 찾지 못했습니다. 팀전 관리자 화면에서 다시 열어 주세요.':same?'':`현재 신청자 ${context.players.length}명과 평가 대상이 다릅니다. 최신 신청자를 반영한 뒤 결과를 적용하세요.`;
    $('eventSync').hidden=same||!context;$('eventSync').disabled=!context||context.players.length<2||session.closed||session.expiresAt<=Date.now();
    $('ownerResults').hidden=!session.count;
    const ready=session.proposals.filter(p=>eventReady(p,context));
    const applied=session.proposals.filter(p=>{const key=players.find(v=>v.id===p.id)?.memberKey;return p.reviewed&&context?.applied?.[key]&&Math.abs(context.applied[key].skillRating-p.skillRating)<=.000001;});
    const progress=window.KokSkillReadiness.overall(players,session.proposals);
    $('collectionProgress').innerHTML=`<div class="readiness overall-readiness"><div class="readiness-heading"><h2>신청자 평가 준비율</h2><strong>${progress.percent}%</strong></div><progress value="${progress.percent}" max="100" aria-label="신청자 평가 조건 충족률"></progress><p>${players.length}명 중 ${progress.ready}명 조건 충족 · ${progress.remaining}명 근거 보완 필요</p><p class="muted">준비율은 저장에 필요한 근거를 갖춘 신청자의 비율입니다. 추가 신청자는 근거가 모일 때까지 기존 점수를 사용합니다.</p></div>`;
    $('notice').textContent=`이번 팀전의 유효 응답 ${session.count}건${session.archivedCount?` · 제외된 신청자 관련 ${session.archivedCount}건 보관`:''}`;
    $('notice').className=ready.length?'ready-notice':'muted';
    $('resultSummary').innerHTML=`<div><strong>${ready.length}명</strong><span>저장·적용 가능</span></div><div><strong>${applied.length}명</strong><span>반영 완료</span></div><div><strong>${players.length-progress.ready}명</strong><span>기존 점수 유지</span></div>`;
    $('resultHelp').textContent='명부와 신원이 일치한 회원의 보정안을 저장하고 신청자 점수에 반영합니다. 이미 만든 대진은 그대로 유지됩니다.';
    $('applyScopeHelp').textContent='기명 재확인은 선수 본인을 제외한 두 명 이상이 같은 선수를 고르고 그 의견이 기명 응답의 과반인 경우입니다. 이번 평가의 보정안을 저장하면 팀 편성에 사용할 수 있습니다.';
    $('applyAll').hidden=false;$('applyAll').textContent='명부에 저장하고 팀전에 적용';$('applyAll').disabled=!same||players.length<4||!ready.length;
    if(players.length<4)$('resultHelp').textContent+=' 결과 적용은 신청자 4명 이상일 때 가능합니다.';
    $('proposals').innerHTML=session.proposals.map(p=>{
      const player=players.find(v=>v.id===p.id),prior=p.currentRating??player.skillRating??(player.base+(player.skillStep||0)*.2),value=Number.isFinite(p.skillRating)?p.skillRating:prior;
      const already=context?.applied?.[player.memberKey],canApply=eventReady(p,context),current=Number.isFinite(already?.skillRating)?already.skillRating:prior;
      const title=p.reviewed&&already&&Math.abs(already.skillRating-value)<=.000001?'반영 완료':canApply?'명부 저장·팀전 적용 가능':'기존 점수 유지';
      const readiness=window.KokSkillReadiness.player(p);
      return `<article class="result-row"><div class="result-heading"><strong>${esc(p.name)}</strong><span class="result-status ${canApply?'ready':title==='반영 완료'?'applied':'pending'}">${title}</span></div><p class="score-change">${scoreLine(current+5,canApply?value+5:null)}</p>${evidenceStrength(p)}<p class="muted">${esc(p.assessment?.reason||'이번 팀전의 새 비교 의견을 반영한 제안입니다.')}</p>${readiness?`<div class="readiness"><progress value="${readiness.percent}" max="100" aria-label="${esc(p.name)} 평가 조건 진행률"></progress><p>유효 상대 ${readiness.resolved}명 / 최소 3명 · 급수 연결 ${readiness.linkedGrades}/${readiness.requiredGrades}개</p></div>`:''}</article>`;
    }).join('');
    $('answerSelf').hidden=false;$('answerSelf').textContent='내 이름으로 참여하기';$('answerSelf').disabled=session.closed||session.expiresAt<=Date.now();
    $('close').disabled=session.closed;$('expiry').textContent=`${new Date(session.expiresAt).toLocaleDateString('ko-KR')}까지 · ${session.closed?'마감됨':'응답 가능'}`;
    $('share').disabled=true;$('retryShare').hidden=true;
    if($('answerSelf').disabled)$('ownerState').textContent='응답 마감';else prepareOwnerShare(own);
  }
  function requireEventContext(minimum=4){
    const context=eventContext();
    if(!context||context.id!==(session?.event?.id||eventRequested))throw Error('팀전 신청자 정보를 찾지 못했습니다. 팀전 관리자 화면에서 다시 열어 주세요.');
    if(context.players.length<minimum)throw Error(`신청자 ${minimum}명 이상일 때 진행할 수 있습니다.`);
    if(!context.evaluators?.length)throw Error('평가에 참여할 임원 명단을 확인해 주세요.');
    context.players.forEach(p=>{if(!p.memberKey)throw Error('신청자 식별 정보를 확인해 주세요.');C.player(reviewProfile(p));});
    return context;
  }
  async function prepareEvent(){
    if(busy)return;busy=true;$('create').disabled=true;eventHeading();
    try{
      const context=requireEventContext(2),bridge=window.KokTeamEventSkill;
      let entry=links.find(l=>l.id===context.assessment?.id&&l.eventId===context.id);
      if(!entry&&context.assessment?.id&&context.assessment?.key){entry={...context.assessment,eventId:context.id,clubId:context.clubId,clubName:context.clubName,createdAt:context.assessment.createdAt||Date.now(),scopeSignature:context.assessment.scopeSignature||'',snapshots:context.players};persist(entry);}
      if(entry&&!entry.pending){busy=false;await open({id:entry.id,key:entry.key});return;}
      if(context.players.length<4)throw Error('신청자 4명 이상일 때 새 평가를 준비할 수 있습니다.');
      if(!entry){entry={id:nonce(),key:nonce(),invites:[nonce(),nonce(),nonce()],eventId:context.id,clubId:context.clubId,clubName:context.clubName||context.title,createdAt:Date.now(),snapshots:JSON.parse(JSON.stringify(context.players)),scopeSignature:bridge.signature(context),pending:true};persist(entry);bridge.updateAssessment(context.id,entry);}
      active={id:entry.id,key:entry.key};message('신청자 평가를 준비하는 중');
      session=await api({action:'create',id:entry.id,key:entry.key,invites:entry.invites,assessmentVersion:2,clubId:context.clubId,clubName:context.clubName||context.title,event:{id:context.id,title:context.title},players:context.players.map(reviewProfile),evaluators:context.evaluators});
      if(session.event?.id!==context.id)throw Error('팀전 전용 평가 서버를 확인해 주세요.');
      entry.pending=false;entry.scopeSignature=bridge.signature(context);entry.snapshots=JSON.parse(JSON.stringify(context.players));persist(entry);bridge.updateAssessment(context.id,entry);message('');renderOwner();
    }catch(e){message(e.message);}finally{busy=false;$('create').disabled=false;}
  }
  function setupEvent(){
    panels('setup');eventHeading();$('clubChoice').hidden=true;$('eventSetupInfo').hidden=false;
    const context=eventContext();$('eventSetupInfo').textContent=context?`${context.title} · 신청자 ${context.players.length}명. 기존 클럽점수에서 추가 평가한 보정안을 확인하고 명부·팀전에 반영합니다.`:'팀전 관리자 화면에서 신청자를 준비한 뒤 다시 열어 주세요.';
    $('setupPrivacy').textContent='공유받은 임원에게 신청자 이름·급수·연령·성별이 보입니다. 임원은 본인 이름을 선택해 참여합니다.';
    $('historyLabel').hidden=true;$('create').textContent='신청자 평가 준비';$('create').disabled=!context||context.players.length<4;$('create').onclick=prepareEvent;
  }
  $('eventSync').onclick=async()=>{
    if(busy||!session?.event||!ownerLink())return;busy=true;
    try{
      const context=requireEventContext(2),own=ownerLink(),signature=window.KokTeamEventSkill.signature(context);
      session=await api({action:'eventSync',...active,expectedRevision:session.event.revision,event:{id:context.id,title:context.title},players:context.players.map(reviewProfile),evaluators:context.evaluators});
      own.scopeSignature=signature;own.snapshots=JSON.parse(JSON.stringify(context.players));persist(own);window.KokTeamEventSkill.updateAssessment(context.id,own);renderOwner();message('최신 신청자를 반영했습니다. 유지된 선수의 기존 기준점수와 답안은 보존했습니다.');
    }catch(e){message(e.message);}finally{busy=false;}
  };
  async function applyEventResults(){
    if(busy||!session?.event||!ownerLink())return;busy=true;
    try{
      session=await api({action:'read',...active});const context=requireEventContext(),own=ownerLink();
      if(!eventScopeMatches(context,own))throw Error('신청자가 변경됐습니다. 최신 신청자를 먼저 반영해 주세요.');
      if(!session.proposals.some(p=>eventReady(p,context))){renderOwner();message('추가로 적용할 점수가 없습니다.');return;}
      location.href=await window.KokTeamEventSkill.stageResults(context.id,session);
    }catch(e){message(e.message);}finally{busy=false;}
  }
  $('create').onclick=async()=>{
    if(busy)return;
    const club=clubs[Number($('club').value)];if(!club)return;
    try{
      const {members,issues}=checkRoster();
      if(issues.length&&!confirm(`${issues.length}명은 정보를 확인해야 합니다. 명부는 그대로 두고 확인된 ${members.length}명으로 비교할까요?`))return;
      const players=C.players(members.map(reviewProfile));
      if(!C.pairs(players).length)throw Error('비교할 회원이 부족합니다.');
      const reusable=links.slice().reverse().find(l=>!l.eventId&&l.clubId===club.id&&!l.pending&&!l.closed&&Date.now()-l.createdAt<30*86400000&&l.snapshots?.length===members.length&&l.snapshots.every((m,i)=>window.KokSkillBatch.sameIdentity(m,members[i])));
      if(reusable){await open({id:reusable.id,key:reusable.key});return;}
      let entry=links.find(l=>!l.eventId&&l.clubId===club.id&&l.pending&&l.snapshots?.length===members.length&&l.snapshots.every((m,i)=>window.KokSkillBatch.sameIdentity(m,members[i])));
      if(!entry){entry={id:nonce(),key:nonce(),invites:[nonce(),nonce(),nonce()],clubId:club.id,clubName:club.name,createdAt:Date.now(),snapshots:JSON.parse(JSON.stringify(members)),players,pending:true};persist(entry);}
      busy=true;$('create').disabled=true;message('퀴즈를 만드는 중');
      session=await api({action:'create',id:entry.id,key:entry.key,invites:entry.invites,assessmentVersion:2,clubId:entry.clubId,clubName:entry.clubName,players:entry.players});
      entry.pending=false;persist(entry);active={id:entry.id,key:entry.key};message('');
      renderOwner();
    }catch(e){message(e.message);}finally{busy=false;$('create').disabled=false;}
  };
  $('club').onchange=checkRoster;
  $('history').onchange=()=>{const l=links.find(l=>l.id===$('history').value);if(l)open({id:l.id,key:l.key});};
  async function sharedLink(own){
    if(!own.sharedKey){own.sharedKey=nonce();persist(own);}
    if(!own.sharedReady){await api({action:'share',id:own.id,key:own.key,sharedKey:own.sharedKey});own.sharedReady=true;persist(own);}
    return {id:own.id,key:own.sharedKey};
  }
  async function prepareOwnerShare(own){
    $('ownerState').textContent='공유 링크 준비 중';$('retryShare').hidden=true;$('share').disabled=true;
    try{
      await sharedLink(own);
      if(active?.key!==own.key||$('owner').hidden||session.closed||session.expiresAt<=Date.now())return;
      $('share').disabled=false;
      $('ownerState').textContent=session.count?'응답 수집 중':`준비 완료 · ${session.players.length}명`;
    }catch(e){
      if(active?.key!==own.key||$('owner').hidden||session.closed||session.expiresAt<=Date.now())return;
      $('ownerState').textContent='공유 준비를 완료하지 못했습니다.';$('retryShare').hidden=false;message(e.message);
    }
  }
  $('retryShare').onclick=()=>{const own=ownerLink();if(own)prepareOwnerShare(own);};
  async function openShared(own){
    if(busy||!own)return;busy=true;
    try{const link=await sharedLink(own);busy=false;await open(link);}catch(e){message(e.message);}finally{busy=false;}
  }
  $('share').onclick=async()=>{
    const own=ownerLink();if(!own||busy)return;busy=true;
    try{
      const link=own.sharedReady?{id:own.id,key:own.sharedKey}:await sharedLink(own),url=new URL('skill-review.html',location.href);
      url.search='';url.searchParams.set('v',document.querySelector('meta[name="app-version"]').content);url.hash=link.id+'.'+link.key;
      try{if(navigator.share)await navigator.share({title:session.event?'민턴라이브 · 팀전 신청자 밸런스게임':'민턴라이브 · 우리 클럽 밸런스게임',text:session.event?'이번 팀전 신청자의 현재 개인 실력을 비교해 주세요.':'현재 개인 실력을 비교해 주세요.',url:url.href});else{await navigator.clipboard.writeText(url.href);message('단톡방에 보낼 링크를 복사했습니다.');}}
      catch(e){if(e.name!=='AbortError')prompt('단톡방 공유 링크',url.href);}
    }catch(e){message(e.message);}finally{busy=false;}
  };
  $('answerSelf').onclick=()=>{
    if(session.event||namedOwnerReview()){openShared(ownerLink());return;}
    if(session.assessmentVersion===2){evaluatingAsOwner=true;session={...session,answers:session.ownerAnswers||{},respondentName:'관리자 직접 평가'};startBatch();}
    else openShared(ownerLink());
  };
  function renderIdentity(){
    eventHeading();panels('identity');
    $('respondent').innerHTML='<option value="">이름 선택</option>'+(session.event?(session.evaluators||[]):session.players).slice().sort((a,b)=>a.name.localeCompare(b.name,'ko')).map(p=>`<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
    const saved=read('kokmatch_skill_identity_'+active.id,null);
    if(saved?.playerId)$('respondent').value=saved.playerId;
    $('join').disabled=session.closed||session.expiresAt<=Date.now();
    if($('join').disabled)message('마감되었거나 만료된 퀴즈입니다.');
  }
  $('join').onclick=async()=>{
    if(busy)return;
    const player=(session.event?(session.evaluators||[]):session.players).find(p=>p.id===$('respondent').value);if(!player){message('본인 이름을 선택해 주세요.');return;}
    const storageKey='kokmatch_skill_identity_'+active.id,saved=read(storageKey,null);
    if(saved?.playerId!==player.id&&!confirm(`${player.name} 님으로 참여할까요?`))return;
    busy=true;$('join').disabled=true;
    try{
      const credential=saved?.key||nonce();
      if(!saved?.key)write(storageKey,{key:credential,playerId:player.id});
      session=await api({action:'join',...active,playerId:player.id,respondentKey:credential});
      if(saved?.key&&saved.playerId!==player.id)write(storageKey,{key:credential,playerId:player.id});
      active={id:active.id,key:credential};message('');startBatch();
    }catch(e){message(e.message);}finally{busy=false;$('join').disabled=false;}
  };
  function reviewQuestions(questions,previous,limit=20,evidence={},players=[]){
    const counts={},parent={},crossCounts={};
    const grades=new Map(players.map(p=>[p.id,({S:7,A:6,B:5,C:4,D:3,E:2})[p.grade]]));
    const gap=q=>Math.abs(grades.get(q.a)-grades.get(q.b));
    const cross=q=>Number.isFinite(gap(q))&&gap(q)>0;
    const nearest={};
    for(const q of questions)if(cross(q))for(const id of [q.a,q.b])nearest[id]=Math.min(nearest[id]??Infinity,gap(q));
    const recordCross=q=>{if(cross(q)){crossCounts[q.a]=(crossCounts[q.a]||0)+1;crossCounts[q.b]=(crossCounts[q.b]||0)+1;}};
    const find=x=>parent[x]===undefined?(parent[x]=x):parent[x]===x?x:(parent[x]=find(parent[x]));
    const join=q=>{parent[find(q.a)]=find(q.b);};
    for(const q of questions)if(evidence[q.id]?.count||(previous[q.id]&&previous[q.id]!=='skip'))join(q);
    for(const q of questions)if(evidence[q.id]?.count||(previous[q.id]&&previous[q.id]!=='skip')){
      counts[q.a]=(counts[q.a]||0)+1;counts[q.b]=(counts[q.b]||0)+1;
      recordCross(q);
    }
    const remaining=questions.filter(q=>!Object.hasOwn(previous,q.id)),chosen=[];
    while(remaining.length&&chosen.length<limit){
      const need=q=>evidence[q.id]?.count?0:Number(!(counts[q.a]||0))+Number(!(counts[q.b]||0));
      const crossNeed=q=>!evidence[q.id]?.count&&cross(q)?Number(!crossCounts[q.a])+Number(!crossCounts[q.b]):0;
      const near=q=>crossNeed(q)?Number(gap(q)===nearest[q.a])+Number(gap(q)===nearest[q.b]):0;
      remaining.sort((a,b)=>Number(find(b.a)!==find(b.b))-Number(find(a.a)!==find(a.b))||crossNeed(b)-crossNeed(a)||near(b)-near(a)||need(b)-need(a)||Number(!!evidence[b.id]?.needsReview)-Number(!!evidence[a.id]?.needsReview)||
        (evidence[a.id]?.count||0)-(evidence[b.id]?.count||0)||Math.max(counts[a.a]||0,counts[a.b]||0)-Math.max(counts[b.a]||0,counts[b.b]||0)||
        ((counts[a.a]||0)+(counts[a.b]||0))-((counts[b.a]||0)+(counts[b.b]||0))||a.id.localeCompare(b.id));
      const q=remaining.shift();chosen.push(q);join(q);if(!evidence[q.id]?.count){counts[q.a]=(counts[q.a]||0)+1;counts[q.b]=(counts[q.b]||0)+1;recordCross(q);}
    }
    return chosen;
  }
  function reviewPlan(questions,previous,pending,saved,version,evidence,players){
    const savedQuestions=saved.map(id=>questions.find(q=>q.id===id)).filter(Boolean);
    if(savedQuestions.length&&version==='cross-grade-v1')return savedQuestions;
    // Migrate only unanswered old questions; keep every local answer and saved
    // answer in the current batch, including partially submitted retry chunks.
    const answered=q=>Object.hasOwn(pending,q.id)||Object.hasOwn(previous,q.id);
    const fixed=savedQuestions.filter(answered);
    for(const q of questions)if(Object.hasOwn(pending,q.id)&&!fixed.some(p=>p.id===q.id))fixed.push(q);
    return fixed.concat(reviewQuestions(questions,{...previous,...pending},Math.max(0,20-fixed.length),evidence,players));
  }
  function ownerMeasurementQuestions(){
    const own=ownerLink(),plan=own?.recommendation;
    if(evaluatingAsOwner&&own?.reviewPhase==='adaptive'&&own.adaptiveQuestions?.length){const ids=new Set(own.adaptiveQuestions.map(q=>q.id));return session.questions.filter(q=>ids.has(q.id));}
    if(evaluatingAsOwner&&plan?.sourceId===session.id){
      if(own.reviewPhase!=='coverage'&&own.reviewPhase!=='confirm'&&plan.pilot.every(q=>Object.hasOwn(session.answers||{},q.id))){own.reviewPhase='confirm';persist(own);}
      const phase=own.reviewPhase==='coverage'?plan.supplement:own.reviewPhase==='confirm'?plan.confirm:plan.pilot;
      const ids=new Set(phase.map(q=>q.id)),pending=read(draftKey(),{});
      for(const id of Object.keys(pending))ids.add(id);
      const selected=phase.map(q=>session.questions.find(v=>v.id===q.id)).filter(Boolean);
      return selected.concat(session.questions.filter(q=>ids.has(q.id)&&!selected.some(v=>v.id===q.id)));
    }
    // A recommended set is a starting batch, never a participant's lifetime limit.
    if(!evaluatingAsOwner||session.assessmentVersion!==2)return session.questions;
    return session.questions.filter(q=>!session.evidence[q.id]?.count||session.evidence[q.id]?.needsReview);
  }
  const draftKey=()=> 'kokmatch_skill_draft_'+active.id+'_'+active.key;
  function allowedDraft(){
    const key=draftKey(),draft=read(key,{}),allowed=new Set(session.questions.map(q=>q.id));
    const pending={},excluded={};
    for(const [id,value] of Object.entries(draft)){
      if(allowed.has(id)&&['a','b','tie','skip'].includes(value))pending[id]=value;
      else excluded[id]=value;
    }
    if(Object.keys(excluded).length){
      write(key+'_excludedAnswers',{...read(key+'_excludedAnswers',{}),...excluded});
      write(key,pending);
    }
    return pending;
  }
  function visitFinished(run){
    // Each server batch contains up to ten questions. Stop after two batches,
    // even if a shorter first batch made the total smaller than twenty.
    return run.count>=20||run.ids?.length>=2;
  }
  function cumulativeProgress(){
    const known=new Set(session.questions.map(q=>q.id)),merged={...(session.answers||{}),...answers};
    const count=Object.entries(merged).filter(([id,v])=>known.has(id)&&['a','b','tie'].includes(v)).length;
    return {count};
  }
  function renderCumulative(){
    const p=cumulativeProgress();
    $('cumulativeQuiz').textContent=`누적 비교 ${p.count}건`;
    $('cumulativeDone').innerHTML=`<p>누적 비교 <strong>${p.count}건</strong> · ‘잘 모르겠어요’ 제외</p>`;
  }
  function hasMoreComparisons(){
    if(session.closed||session.expiresAt<=Date.now())return false;
    if(evaluatingAsOwner&&window.KokSkillPlan?.nextQuestions)return window.KokSkillPlan.nextQuestions({...session,ownerAnswers:session.answers||{}},12).length>0;
    return session.questions.some(q=>!Object.hasOwn(session.answers||{},q.id));
  }
  function renderQuizProgress(){
    renderCumulative();
    const count=batch.filter(q=>Object.hasOwn(answers,q.id)||Object.hasOwn(session.answers,q.id)).length;
    const saved=adaptiveMode?visitCount:0;
    const total=adaptiveMode&&!saved?batch.length+10:saved+batch.length;
    const upperBound=adaptiveMode&&!saved?'최대 ':'';
    $('progress').textContent=`${saved+Math.min(at+1,batch.length)} / ${upperBound}${total}문항`;
    $('quizProgress').max=total||1;$('quizProgress').value=saved+count;
  }
  function contributionText(){
    const compared=batch.filter(q=>{const v=Object.hasOwn(answers,q.id)?answers[q.id]:session.answers[q.id];return v&&v!=='skip';});
    const members=new Set(compared.flatMap(q=>[q.a,q.b])).size;
    return `${members}명의 실력을 ${compared.length}번 비교했어요.`;
  }
  function startBatch(){
    const saved=read(draftKey()+'_plan',[]),pending=allowedDraft();
    // Finish old partially answered drafts without dropping or relabelling them.
    if(session.adaptiveSupported&&(!saved.length||read(draftKey()+'_planVersion',null)==='adaptive-v1'||!Object.keys(pending).length)){
      adaptiveMode=true;visitCount=0;
      if(!read(draftKey()+'_adaptiveRequest',null)&&visitFinished(read(draftKey()+'_adaptiveRun',{count:0})))write(draftKey()+'_adaptiveRun',{count:0,ids:[]});
      Promise.resolve().then(()=>startAdaptiveBatch()).catch(e=>message(e.message));return;
    }
    adaptiveMode=false;
    startLegacyBatch();
  }
  async function startAdaptiveBatch(){
    if(busy)return;busy=true;message('비교 근거를 분석해 질문을 고르는 중');
    try{
      const requestKey=draftKey()+'_adaptiveRequest',requestId=read(requestKey,null)||nonce();write(requestKey,requestId);
      session=await api({action:'batch',...active,requestId});
      if(evaluatingAsOwner)session={...session,answers:session.ownerAnswers||{},respondentName:'관리자 개인 평가'};
      if(!session.adaptiveBatch)throw Error('새 평가 서버가 아직 준비되지 않았습니다. 잠시 후 다시 시도해 주세요.');
      write(requestKey,session.adaptiveBatch.requestId);
      // RTDB omits empty arrays. An exhausted server batch is a normal finish,
      // including replies from servers that omit its empty questions field.
      const allowed=new Map(session.questions.map(q=>[q.id,q]));batch=(session.adaptiveBatch.questions||[]).map(q=>allowed.get(q.id)).filter(Boolean);
      answers=allowedDraft();
      const run=read(draftKey()+'_adaptiveRun',{count:0,ids:[]});visitCount=run.count||0;
      at=batch.findIndex(q=>!Object.hasOwn(answers,q.id)&&!Object.hasOwn(session.answers||{},q.id));
      if(at<0&&batch.length){
        if(batch.some(q=>Object.hasOwn(answers,q.id))){at=batch.length;busy=false;finishReview();return;}
        const run=read(draftKey()+'_adaptiveRun',{count:0,ids:[]}),id=session.adaptiveBatch.requestId;
        if(!run.ids.includes(id)){run.ids.push(id);run.count+=batch.length;write(draftKey()+'_adaptiveRun',run);}
        localStorage.removeItem(requestKey);busy=false;
        if(visitFinished(run)){panels('done');$('doneText').textContent='이번 비교 의견은 저장됐습니다. 필요하면 추가 비교를 이어갈 수 있습니다.';renderCumulative();$('more').hidden=!hasMoreComparisons();showOwnerReturn();message('');return;}
        return startAdaptiveBatch();
      }
      if(!batch.length){
        // This lease completed. A future visit needs a fresh id to see new comparisons.
        localStorage.removeItem(requestKey);
        const remainingDraft=session.questions.filter(q=>Object.hasOwn(answers,q.id));
        if(remainingDraft.length){
          batch=remainingDraft;at=batch.length;adaptiveMode=false;autoCheckpointPending=false;
          panels('quiz');finishReview();return;
        }
        panels('done');$('doneText').textContent='현재 답할 추가 비교가 없습니다. 새 의견이 모이면 같은 링크에서 다시 확인할 수 있습니다.';
        renderCumulative();$('more').hidden=true;showOwnerReturn();message('');return;
      }
      write(draftKey()+'_plan',batch.map(q=>q.id));write(draftKey()+'_planVersion','adaptive-v1');
      $('respondentLabel').textContent=[session.clubName,session.respondentName,'묶음별 자동 저장'].filter(Boolean).join(' · ');
      panels('quiz');$('retry').hidden=true;renderQuestion();message('');
    }catch(e){message(e.message);panels('quiz');$('choices').hidden=true;$('retry').hidden=false;}
    finally{busy=false;}
  }
  function startLegacyBatch(){
    $('respondentLabel').textContent=[session.clubName,session.respondentName].filter(Boolean).join(' · ');
    if(session.closed||session.expiresAt<=Date.now()){panels('done');$('doneText').textContent='마감되었거나 만료된 퀴즈입니다.';$('more').hidden=true;showOwnerReturn();return;}
    answers=allowedDraft();
    const saved=read(draftKey()+'_plan',[]);
    batch=reviewPlan(ownerMeasurementQuestions(),session.answers,answers,saved,read(draftKey()+'_planVersion',null),session.evidence,session.players);
    at=batch.findIndex(q=>!Object.hasOwn(answers,q.id)&&!Object.hasOwn(session.answers,q.id));
    if(at<0&&batch.length){at=batch.length;panels('quiz');finishReview();return;}
    if(!batch.length){panels('done');$('doneText').textContent='현재 답할 추가 비교가 없습니다.';renderCumulative();$('more').hidden=true;showOwnerReturn();return;}
    write(draftKey()+'_plan',batch.map(q=>q.id));
    write(draftKey()+'_planVersion','cross-grade-v1');
    panels('quiz');$('retry').hidden=true;renderQuestion();
  }
  function renderQuestion(){
    const q=batch[at];if(!q)return;
    $('finishReview').hidden=true;$('retry').hidden=true;$('questionTitle').hidden=false;
    $('questionTitle').textContent='현재 개인 실력은 누가 더 강한가요?';
    $('previousQuestion').disabled=at===0;
    flipped=(parseInt(active.key.slice(-2),16)+at)%2===1;
    const a=session.players.find(p=>p.id===(flipped?q.b:q.a)),b=session.players.find(p=>p.id===(flipped?q.a:q.b));
    renderQuizProgress();
    $('sides').innerHTML=[a,b].map((p,i)=>`${i?'<span class="versus" aria-hidden="true">VS</span>':''}<button class="side" id="${i?'rightChoice':'leftChoice'}" data-vote="${i?'b':'a'}"><strong>${esc(p.name)}</strong><span>${esc(p.grade)} · ${esc(p.gender)}</span><span>${esc(p.ageGroup)}</span></button>`).join('');
    $('choices').hidden=false;
    if(!window.matchMedia('(prefers-reduced-motion: reduce)').matches)$('sides').animate?.([{opacity:.65,transform:'translateY(6px)'},{opacity:1,transform:'translateY(0)'}],{duration:180,easing:'ease-out'});
    const chosen=Object.hasOwn(answers,q.id)?answers[q.id]:session.answers[q.id];
    const visible=flipped&&['a','b'].includes(chosen)?(chosen==='a'?'b':'a'):chosen;
    $('choices').querySelectorAll('[data-vote]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.vote===visible)));
    $('nextQuestion').hidden=!chosen;message('');
  }
  function finishReview(){
    if(adaptiveMode){autoCheckpointPending=true;submit(true);return;}
    $('choices').hidden=true;$('questionTitle').hidden=true;$('retry').hidden=true;
    renderQuizProgress();$('contribution').textContent=contributionText();
    $('finishReview').hidden=false;$('previousQuestion').disabled=!batch.length;$('nextQuestion').hidden=true;message('');
  }
  $('previousQuestion').onclick=()=>{if(busy||at<=0)return;at--;renderQuestion();};
  $('nextQuestion').onclick=()=>{if(busy)return;const q=batch[at];if(!q||(!Object.hasOwn(answers,q.id)&&!Object.hasOwn(session.answers,q.id)))return;at++;if(at===batch.length)finishReview();else renderQuestion();};
  $('choices').onclick=async event=>{
    let value=event.target.closest('[data-vote]')?.dataset.vote;if(!value||busy)return;
    if(flipped&&['a','b'].includes(value))value=value==='a'?'b':'a';
    answers[batch[at].id]=value;
    try{write('kokmatch_skill_draft_'+active.id+'_'+active.key,answers);}catch(_){message('기기 저장이 제한됩니다. 창을 닫지 말고 완료해 주세요.');}
    at++;if(at===batch.length)finishReview();else renderQuestion();
  };
  async function submit(autoContinue=false){
    autoContinue=autoContinue===true;
    if(busy)return;busy=true;$('saveAnswers').disabled=true;$('previousQuestion').disabled=true;$('choices').hidden=true;$('retry').hidden=true;message('의견을 저장하는 중');
    try{
      // The interface is uninterrupted; bounded server writes remain retry-safe.
      for(const chunk of Array.from({length:Math.ceil(Object.keys(answers).length/5)},(_,i)=>Object.entries(answers).slice(i*5,i*5+5))){
        session=await api({action:evaluatingAsOwner?'assess':'answer',...active,answers:Object.fromEntries(chunk)});
        if(evaluatingAsOwner)session={...session,answers:session.ownerAnswers||{},respondentName:'관리자 직접 평가'};
        chunk.forEach(([id])=>delete answers[id]);write(draftKey(),answers);
      }
      const own=ownerLink();if(own&&session.reviewedAt){own.reviewedAt=session.reviewedAt;persist(own);}
      write(draftKey()+'_last',batch.map(q=>q.id));
      localStorage.removeItem('kokmatch_skill_draft_'+active.id+'_'+active.key);
      localStorage.removeItem(draftKey()+'_plan');
      localStorage.removeItem(draftKey()+'_planVersion');
      answers={};panels('done');$('doneText').textContent=contributionText()+' 안목을 나눠주셔서 감사합니다. 명부에는 아직 자동 적용되지 않으며, 운영자가 결과에서 조정 폭과 비교 근거를 확인할 수 있습니다.';
      if(adaptiveMode){
        const key=draftKey()+'_adaptiveRun',run=read(key,{count:0,ids:[]}),id=read(draftKey()+'_adaptiveRequest',null);
        // Answer responses omit lease metadata; the persisted request is stable for retries.
        if(!run.ids.includes(id)){run.ids.push(id);run.count+=batch.length;write(key,run);}visitCount=run.count;
        localStorage.removeItem(draftKey()+'_adaptiveRequest');autoCheckpointPending=false;
        if(autoContinue&&!visitFinished(run)){busy=false;await startAdaptiveBatch();return;}
        $('doneText').textContent=`이번 참여에서 ${visitCount}문항의 응답을 자동 저장했습니다. 추가 비교는 선택입니다. 점수는 운영자가 확인한 뒤 명부에 반영합니다.`;
      }
      renderCumulative();$('more').hidden=!hasMoreComparisons();message('');showOwnerReturn();
    }catch(e){message(e.message);$('retry').hidden=false;}finally{busy=false;$('saveAnswers').disabled=false;$('previousQuestion').disabled=at<=0;}
  }
  function showOwnerReturn(){
    $('ownerReturn').hidden=!ownerLink();
    $('editAnswers').hidden=session.closed||session.expiresAt<=Date.now()||!read(draftKey()+'_last',[]).some(id=>session.questions.some(q=>q.id===id));
  }
  $('editAnswers').onclick=()=>{
    if(busy||session.closed||session.expiresAt<=Date.now())return;
    batch=read(draftKey()+'_last',[]).map(id=>session.questions.find(q=>q.id===id)).filter(Boolean);
    if(!batch.length)return;
    adaptiveMode=false;autoCheckpointPending=false;answers={};at=0;
    $('respondentLabel').textContent=[session.clubName,session.respondentName,'응답 수정'].filter(Boolean).join(' · ');
    write(draftKey()+'_plan',batch.map(q=>q.id));write(draftKey()+'_planVersion','cross-grade-v1');panels('quiz');renderQuestion();
  };
  $('saveAnswers').onclick=submit;
  async function continueReview(){
    if(busy)return;
    const ownerEvaluation=evaluatingAsOwner;busy=true;
    try{
      session=await api({action:'read',...active});
      write(draftKey()+'_adaptiveRun',{count:0,ids:[]});
      if(ownerEvaluation){session={...session,answers:session.ownerAnswers||{}};evaluatingAsOwner=true;}
      busy=false;startBatch();
    }catch(e){message(e.message);}finally{busy=false;}
  }
  $('retry').onclick=async()=>{
    if(session.event){
      if(busy)return;busy=true;
      try{const previous=session.event.revision;session=await api({action:'read',...active});if(session.event.revision!==previous){busy=false;startBatch();return;}}
      catch(e){message(e.message);return;}finally{busy=false;}
    }
    return adaptiveMode&&!autoCheckpointPending?startAdaptiveBatch():submit(autoCheckpointPending);
  };$('more').onclick=continueReview;
  $('ownerReturn').onclick=()=>{const l=ownerLink();open({id:l.id,key:l.key});};
  $('refresh').onclick=()=>open(active);
  $('close').onclick=async()=>{
    if(busy||!confirm('이 링크의 새 응답을 마감할까요? 보정안은 남습니다.'))return;
    busy=true;try{session=await api({action:'close',...active});renderOwner();}catch(e){message(e.message);}finally{busy=false;}
  };
  $('proposals').onclick=async event=>{
    if(session?.event)return;
    const id=event.target.dataset.apply;if(!id)return;
    try{session=await api({action:'read',...active});renderOwner();if(session.supersededBy)return;}catch(e){message(e.message);return;}
    const proposal=session.proposals.find(p=>p.id===id),own=ownerLink();if(!proposal||!own)return;
    const club=read('badminton_rosters_v1',{}).clubs?.find(c=>c.id===own.clubId),row=proposalRow(proposal,own,club);
    if(row.state.key!=='ready')return;
    const p=row.p,original=row.current;
    try{write('kokmatch_skill_apply_v1',{batch:true,reviewId:own.id,clubId:own.clubId,batchId:nonce(),items:[{clubId:own.clubId,id:p.id,original,step:p.step,skillRating:p.skillRating}],createdAt:Date.now()});location.href=from+'?skillReviewApply=1';}catch(e){message('보정안을 저장하지 못했습니다. 저장 공간을 확인해 주세요.');}
  };
  $('applyAll').onclick=async()=>{
    if(session?.event)return applyEventResults();
    if(busy)return;busy=true;
    try{
      session=await api({action:'read',...active});renderOwner();
      const own=ownerLink(),club=read('badminton_rosters_v1',{}).clubs?.find(c=>c.id===own.clubId);
      const rows=session.proposals.map(p=>proposalRow(p,own,club)).filter(r=>r.state.key==='ready');
      if(!rows.length){message('현재 적용 가능한 보정안이 없습니다.');return;}
      if(!confirm(`${rows.length}명의 보정안을 명부에 일괄 저장할까요?\n현재 명부 값을 기준으로 계산했습니다. 이미 생성한 대진은 재배정하지 않습니다.`))return;
      write('kokmatch_skill_apply_v1',{batch:true,reviewId:own.id,clubId:own.clubId,batchId:nonce(),items:rows.map(r=>({clubId:own.clubId,id:r.p.id,original:r.current,step:r.p.step,skillRating:r.p.skillRating})),createdAt:Date.now()});
      location.href=from+'?skillReviewApply=1';
    }catch(e){message(e.message);}finally{busy=false;}
  };
  $('undoBatch').onclick=()=>{
    if(session?.event)return;
    const own=ownerLink(),batch=read('badminton_rosters_v1',{}).clubs?.find(c=>c.id===own.clubId)?.skillReview?.latest;
    if(!batch||busy||!confirm('최근 일괄 저장을 되돌릴까요? 이후 수동 수정된 회원은 그대로 둡니다.'))return;
    try{write('kokmatch_skill_apply_v1',{batch:true,undo:true,reviewId:own.id,clubId:own.clubId,batchId:batch.id,createdAt:Date.now()});location.href=from+'?skillReviewApply=1';}catch(e){message(e.message);}
  };
  setInterval(()=>{if(!document.hidden&&!$('owner').hidden&&!busy)open(active);},60000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!$('owner').hidden&&!busy)open(active);});
  const parts=location.hash.slice(1).split('.');
  if(parts.length===2&&parts.every(s=>/^[a-f0-9]{32}$/.test(s)))open({id:parts[0],key:parts[1]});
  else if(location.hash){showLinkError('공유받은 평가 링크 전체를 다시 열어 주세요.',false);}
  else if(eventRequested){setupEvent();prepareEvent();}
  else{
    const wanted=new URLSearchParams(location.search).get('review'),entry=links.find(l=>l.id===wanted);
    if(entry)open({id:entry.id,key:entry.key});else{
      setup();
      const requested=new URLSearchParams(location.search).get('club');
      if(quick&&clubs.some(c=>String(c.id)===requested))$('create').onclick();
    }
  }
})();
