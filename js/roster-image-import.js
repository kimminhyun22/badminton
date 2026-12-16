(function(root){
  'use strict';
  const KEY='badminton_rosters_v1',grades=['S','A','B','C','D','E'],ages=['20대','30대','40대','50대','60대+'];
  const text=v=>String(v??'').trim();
  const nameKey=v=>text(v).replace(/\s+/g,'').normalize('NFC');
  function explicitGender(source){
    const tokens=text(source).split(/[\s/|,·.()_-]+/).filter(Boolean);
    const male=tokens.some(v=>['남','남성','남자','M'].includes(v));
    const female=tokens.some(v=>['여','여성','여자','F'].includes(v));
    return male===female?'':male?'남':'여';
  }
  function ageFromYear(value,year=new Date().getFullYear()){
    const s=text(value);if(!/^\d{2}$|^\d{4}$/.test(s))return '';
    let birth=Number(s);if(s.length===2)birth+=(birth<=year%100?2000:1900);
    const age=year-birth;if(age<20||age>110)return '';
    return age>=60?'60대+':Math.floor(age/10)*10+'대';
  }
  function bandRows(value){
    const lines=value.trim().split(/\r?\n/).filter(x=>x.trim());
    if(!lines.length||lines.length>500)throw Error('한 줄에 한 사람씩 1~500명을 입력하세요.');
    const members=lines.map((line,i)=>{
      const m=line.trim().match(/^([가-힣]{2,8})(?:\s*[/,|\s]\s*|(?=[SABCDE(0-9]))?(.*)$/);
      const bad=()=>{throw Error((i+1)+'번째 줄을 확인하세요. 예) 김하늘/79/B 또는 김하늘');};
      if(!m||/01\d[- .]?\d{3,4}[- .]?\d{4}/.test(line))bad();
      if(m[2].trim()==='탈퇴')return {name:m[1],membershipStatus:'withdrawn',sourceText:line.trim()};
      if(m[2].includes('탈퇴'))bad();
      const tokens=m[2].split(/[\s/|,()]+/).filter(Boolean);
      let grade='',gender='',birthYear='';
      for(const t of tokens){
        if(/^[SABCDE]급?$/i.test(t)&&!grade)grade=t[0].toUpperCase();
        else if(/^(남|여)$/.test(t)&&!gender)gender=t;
        else if(/^(?:19|20)?\d{2}$/.test(t)&&!birthYear)birthYear=t;
        else if(!/^(?:[가-힣]+클럽|초심|미상|-)$/.test(t)&&!((grade||birthYear)&&/^[가-힣]{2,8}$/.test(t))&&!(/^[가-힣]{2,5}$/.test(t)&&tokens.some(v=>/^[SABCDE]$/.test(v))))bad();
      }
      return {name:m[1],grade,gender,birthYear,sourceText:line.trim()};
    });
    if(new Set(members.map(m=>m.name)).size!==members.length)throw Error('같은 이름이 있습니다. 동명이인을 확인하고 구분해 주세요.');
    return {members};
  }
  function merge(previous,raw,year=new Date().getFullYear()){
    if(!Array.isArray(raw?.members)||raw.members.length>500)throw Error('명부 분석 결과를 확인해 주세요.');
    const list=previous.map(r=>({...r,sources:[...r.sources],conflicts:[...r.conflicts]}));
    const memberName=item=>text(item?.name).replace(/\((?:회장|부회장|총무|재무|경기이사|임원|고문|감사)\)/g,'').trim().slice(0,80);
    const evidenceSeen=new Set(list.flatMap(r=>r.evidenceKeys||[]));
    for(const item of raw.members){
      const name=memberName(item);
      if(!name)continue;
      const row={name,birthYear:text(item.birthYear),gender:['남','여'].includes(item.gender)?item.gender:'',grade:grades.includes(text(item.grade).toUpperCase())?text(item.grade).toUpperCase():'',selected:true,conflicts:[]};
      row.ageGroup=ageFromYear(row.birthYear,year);
      row.sources=[text(item.sourceText).replace(/01\d[-~ .]?\d{3,4}[-~ .]?\d{4}/g,'').slice(0,160)];
      if(item.membershipStatus==='withdrawn'){row.membershipStatus='withdrawn';row.selected=false;}
      if(item.membershipStatusUnclear===true){row.conflicts.push('membershipStatus');row.selected=false;}
      if(explicitGender(row.sources[0])!==row.gender)row.gender='';
      const evidence=JSON.stringify([nameKey(name),row.sources[0].normalize('NFC'),row.birthYear,row.grade,row.gender,row.membershipStatus||'',!!item.membershipStatusUnclear]);
      // Only identical evidence is an automatic overlap. Different rows may be namesakes.
      if(row.sources[0]&&evidenceSeen.has(evidence))continue;
      evidenceSeen.add(evidence);row.evidenceKeys=[evidence];list.push(row);
    }
    if(list.length>500)throw Error('한 명부는 500명 이내로 나누어 등록해 주세요.');
    return list;
  }
  function combineRows(first,second){
    const row={...first,sources:[...new Set([...first.sources,...second.sources])],
      evidenceKeys:[...new Set([...(first.evidenceKeys||[]),...(second.evidenceKeys||[])])],
      conflicts:[...new Set([...first.conflicts,...second.conflicts])]};
    if(first.membershipStatus!==second.membershipStatus&&!row.conflicts.includes('membershipStatus'))row.conflicts.push('membershipStatus');
    if(row.conflicts.includes('membershipStatus'))row.selected=false;
    for(const key of ['birthYear','gender','grade','ageGroup']){
      if(row[key]&&second[key]&&row[key]!==second[key]&&!row.conflicts.includes(key))row.conflicts.push(key);
      row[key]=row.conflicts.includes(key)?'':row[key]||second[key];
    }
    return row;
  }
  function fieldError(message,field,row){
    return Object.assign(Error(message),{field,row});
  }
  function build(current,clubId,clubName,rows,level,uuid){
    const clubs=(current.clubs||[]).map(c=>({...c,members:[...(c.members||[])]}));
    let club=clubs.find(c=>c.id===clubId);
    if(clubId&&!club)throw Error('선택한 명부가 없어졌습니다. 다시 확인해 주세요.');
    if(!club){
      if(!text(clubName)||text(clubName).length>80)throw fieldError('클럽 이름을 입력해 주세요.','clubName');
      if(clubs.length>=10)throw Error('명부는 최대 10개까지 보관할 수 있습니다.');
      if(clubs.some(c=>nameKey(c.name)===nameKey(clubName)))throw fieldError('같은 이름의 명부가 있습니다. 기존 명부를 선택하거나 이름을 바꿔 주세요.','clubName');
      club={id:'club_'+uuid(),name:text(clubName),members:[]};clubs.push(club);
    }
    let added=0,skipped=0;const seen=new Set(club.members.map(m=>nameKey(m.name))),captured=new Set();
    for(const row of rows.filter(r=>r.selected&&r.membershipStatus!=='withdrawn'&&!r.conflicts.includes('membershipStatus'))){
      if(!text(row.name))throw fieldError('회원 이름을 입력해 주세요.','name',row);
      const key=nameKey(row.name);
      if(captured.has(key))throw fieldError('같은 이름이 여러 줄입니다. 원본과 대조해 겹친 줄을 삭제하거나 이름을 구분해 주세요.','name',row);
      captured.add(key);
      if(seen.has(key)){skipped++;continue;}
      let field=row.conflicts[0];
      if(field==='birthYear')field='ageGroup';
      if(!field){
        if(!['남','여'].includes(row.gender))field='gender';
        else if(!grades.includes(row.grade))field='grade';
        else if(!ages.includes(row.ageGroup))field='ageGroup';
      }
      if(field)throw fieldError(row.name+' 님의 '+({gender:'성별',grade:'급수',ageGroup:'연령'}[field])+' 항목을 확인해 주세요.',field,row);
      const value=level({grade:row.grade,gender:row.gender,skillStep:0});
      if(!Number.isFinite(value))throw Error('실력 기준을 불러오지 못했습니다.');
      club.members.push({memberId:'member_'+uuid(),name:text(row.name),grade:row.grade,gender:row.gender,ageGroup:row.ageGroup,level:value,skillStep:0,isClubOfficial:false});
      seen.add(nameKey(row.name));added++;
    }
    if(!added)throw Error('새로 등록할 회원이 없습니다. 기존 회원은 변경하지 않습니다.');
    if(club.members.length>500)throw Error('한 명부는 500명 이내로 나누어 등록해 주세요.');
    return {data:{...current,_lvVersion:2,clubs},added,skipped};
  }
  if(typeof module==='object'&&module.exports){module.exports={ageFromYear,merge,build,bandRows};return;}
  const el=(tag,value,parent)=>{const n=document.createElement(tag);if(value)n.textContent=value;if(parent)parent.append(n);return n;};
  const button=(value,fn,parent)=>{const n=el('button',value,parent);n.type='button';n.onclick=fn;return n;};
  const profileFields=[['gender','성별',['남','여']],['grade','급수',grades],['ageGroup','연령',ages]];
  const fieldLabels={grade:'급수',gender:'성별',ageGroup:'연령',bandName:'밴드 이름'};
  function option(parent,value,label){
    const node=el('option',label,parent);node.value=value;return node;
  }
  function profileInputs(parent,row,label,changed){
    const fields=el('div','',parent);fields.className='roster-image-fields';
    for(const [key,title,choices] of profileFields){
      const select=el('select','',fields);select.name=key;select.setAttribute('aria-label',label+' '+title);
      option(select,'',title+' 선택');
      choices.forEach(v=>option(select,v,v));
      select.value=row[key];
      select.onchange=()=>{
        row[key]=select.value;
        row.conflicts=row.conflicts.filter(f=>f!==key&&(key!=='ageGroup'||f!=='birthYear'));
        changed(key);
      };
    }
  }
  function showSources(parent,row){
    el('small',row.sources.filter(Boolean).join(' / '),parent);
    if(row.birthYear)el('small','출생년도 '+row.birthYear,parent);
  }
  root.openRosterImageImport=function(){
    let expected=localStorage.getItem(KEY),current;
    try{current=JSON.parse(expected||'{"clubs":[]}');}catch{return alert('명부를 읽지 못했습니다. 먼저 백업을 확인해 주세요.');}
    const d=el('dialog','',document.body);d.className='roster-image-dialog';d.setAttribute('aria-labelledby','rosterImageTitle');
    const heading=el('h2','캡처로 명부 관리',d);heading.className='roster-image-heading';heading.id='rosterImageTitle';
    const body=el('div','',d);body.className='roster-image-body';
    let files=[],rows=[],busy=false,declared=0,manualTotal=0,complete=false,warnings=[],invalidControl=null;
    let links={},selected=new Map(),plan=null,openDetails=new Set(),stale=false;
    let clubConfirmed=false,excludedCapture=false,unreadableName=false;
    const totals=new Set(),captureClubs=new Set();
    const targetLabel=el('label','저장할 명부',body),target=el('select','',targetLabel);target.setAttribute('aria-label','저장할 명부');
    function targets(value){
      target.replaceChildren();option(target,'','새 명부 만들기');
      (current.clubs||[]).forEach(c=>option(target,c.id,c.name));target.value=value;
    }
    const preferred=document.getElementById('rsvpClubSelect')?.value;
    const activeClub=(current.clubs||[]).find(c=>c.id===preferred);
    targets(activeClub?.id||((current.clubs||[]).length===1?current.clubs[0].id:''));
    const clubLabel=el('label','새 클럽 이름',body),clubName=el('input','',clubLabel);clubName.setAttribute('aria-label','클럽 이름');clubName.maxLength=80;
    const uploadLabel=el('label','밴드 멤버 캡처',body);uploadLabel.className='roster-image-upload';
    const upload=el('input','',uploadLabel);upload.type='file';upload.multiple=true;upload.accept='image/*';upload.setAttribute('aria-label','캡처 이미지 여러 장');
    el('p','최대 8장씩 AI로 읽습니다. 화면에 적힌 회원 정보만 사용합니다.',body);
    const pasteBox=el('details','',body);
    el('summary','밴드 명부 글로 비교 · GPT / 피클',pasteBox);
    el('p','한 줄에 한 명씩 이름/출생연도/급수/성별 순으로 입력하세요. 모르는 항목은 생략하세요. 연락처는 넣지 마세요. 탈퇴가 확인된 경우에만 이름/탈퇴로 입력하세요.',pasteBox);
    const paste=el('textarea','',pasteBox);paste.rows=5;paste.placeholder='김하늘/79/B/여';paste.style.cssText='width:100%;box-sizing:border-box;font-size:16px';paste.setAttribute('aria-label','밴드 회원 목록');
    button('입력 명단 비교',()=>{
      if(busy)return;
      try{
        rows=merge(rows,bandRows(paste.value));
        paste.value='';pasteBox.open=false;resetDepartures();clubConfirmed=false;render();
        notice.textContent='입력 명단을 합쳤습니다. 급수와 신규 회원을 확인하세요.';
      }catch(e){notice.textContent=e.message;}
    },pasteBox);
    const fileList=el('div','',body),notice=el('p','',body);fileList.className='roster-image-files';notice.setAttribute('role','status');
    const issue=el('p','',body);issue.className='roster-image-issue';issue.id='rosterImageIssue';issue.hidden=true;
    function clearIssue(){
      if(invalidControl){invalidControl.removeAttribute('aria-invalid');invalidControl.removeAttribute('aria-describedby');invalidControl=null;}
      issue.hidden=true;
    }
    d.addEventListener('input',e=>{if(e.target===invalidControl)clearIssue();});
    const analyzeBtn=button('명부 읽기',async()=>{
      if(busy||!files.length)return;
      busy=true;controls();notice.textContent='명부를 읽고 있습니다…';
      try{
        const raw=await root.analyzeRosterScreenshots(files);
        rows=merge(rows,raw);
        if(raw.members.some(member=>!text(member?.name)))unreadableName=true;
        const count=Number(raw.declaredMemberCount);
        if(Number.isInteger(count)&&count>0){totals.add(count);declared=count;}
        if(text(raw.clubName))captureClubs.add(text(raw.clubName));
        clubConfirmed=false;
        warnings=[...new Set([...warnings,...(Array.isArray(raw.warnings)?raw.warnings:[]).map(v=>text(v).slice(0,200)).filter(Boolean)])];
        if(!clubName.value)clubName.value=text(raw.clubName).slice(0,80);
        resetDepartures();files=[];renderFiles();render();
        notice.textContent=rows.length?'':'읽은 회원이 없습니다. 이름이 보이는 캡처를 다시 선택해 주세요.';
        if(rows.length){summary.focus({preventScroll:true});summary.scrollIntoView({block:'start'});}
      }catch(e){notice.textContent='읽지 못했습니다. '+(e.message||'다시 시도해 주세요.');}
      finally{busy=false;controls();}
    },body);
    const summary=el('p','',body);summary.className='capture-summary';summary.tabIndex=-1;
    const list=el('div','',body);list.className='roster-image-list';
    const actions=el('div','',d);actions.className='roster-image-actions';
    const close=button('닫기',()=>{
      if(!busy&&((!rows.length&&!files.length)||confirm('저장하지 않은 명부 초안을 닫을까요?')))d.close();
    },actions);
    const save=button('명부 저장',saveRoster,actions);save.className='primary';
    function choices(){
      return plan?plan.items.filter(item=>selectable(item)&&chosen(item)).map(item=>item.key):[];
    }
    function selectable(item){
      return ['new','update','return','departure'].includes(item.kind)&&!item.missing.length;
    }
    function chosen(item){
      const saved=selected.get(item.key);
      if(saved&&saved.kind===item.kind)return saved.checked;
      if(item.kind==='update')return !item.identityCheck;
      if(item.kind!=='new')return false;
      return !plan.hasUnmatchedActive;

    }
    function resetDepartures(){
      complete=false;
      for(const [key,entry] of selected)if(entry.kind==='departure'||entry.kind==='return')selected.delete(key);
    }
    function resetReview(){
      resetDepartures();clubConfirmed=false;links={};selected.clear();openDetails.clear();
    }
    function requiresClubConfirmation(){
      const club=(current.clubs||[]).find(c=>c.id===target.value);
      return club&&!clubConfirmed&&[...captureClubs].some(name=>nameKey(name)!==nameKey(club.name));
    }
    function controls(){
      const checked=choices();
      save.textContent=target.value?'선택한 '+checked.length+'명 반영':'명부 저장';
      analyzeBtn.disabled=busy||!files.length;upload.disabled=busy;close.disabled=busy;target.disabled=busy;
      clubName.disabled=busy;list.inert=busy;
      const hasSelection=target.value?checked.length>0:rows.some(row=>row.selected);
      save.disabled=!!(busy||stale||!hasSelection||requiresClubConfirmation());
    }
    function refreshIfStale(){
      const latest=localStorage.getItem(KEY);
      if(latest===expected)return false;
      let next;
      try{next=JSON.parse(latest||'{"clubs":[]}');}catch{throw Error('최신 명부를 읽지 못했습니다. 백업을 확인해 주세요.');}
      const id=target.value;
      current=next;expected=latest;resetReview();targets(id);
      stale=!!id&&target.value!==id;
      if(stale){target.disabled=false;target.selectedIndex=-1;}
      render();
      notice.textContent=stale?'선택했던 명부가 없어졌습니다. 저장할 명부를 다시 선택하세요.':'다른 화면에서 명부가 바뀌었습니다. 최신 명부와 다시 비교했으니 선택을 확인해 주세요.';
      if(stale)target.disabled=false;
      notice.scrollIntoView({block:'center'});return true;
    }
    function saveRoster(){
      if(busy)return;
      if(files.length){notice.textContent='추가한 캡처를 먼저 읽거나 목록에서 제외해 주세요.';analyzeBtn.focus();analyzeBtn.scrollIntoView({block:'center'});return;}
      try{
        if(refreshIfStale()||stale||requiresClubConfirmation())return;
        const id=target.value, keys=choices();
        let next,message;
        if(id){
          if(!plan||!keys.length)return;
          next=root.KokRosterCaptureReview.apply(current,plan,keys,rosterSkillLevel,()=>crypto.randomUUID());
          const counts=[['신규',next.added],['정보 변경',next.updated],['재가입',next.returned],['탈퇴',next.departed]];
          const names=plan.items.filter(item=>item.kind==='departure'&&keys.includes(item.key)).map(item=>item.name);
          message=current.clubs.find(c=>c.id===id).name+' 명부에 반영할까요?\n'+counts.filter(([,n])=>n).map(([label,n])=>label+' '+n+'명').join(' · ');
          if(names.length)message+='\n탈퇴 처리할 회원: '+names.join(', ');
        }else{
          next=build(current,'',clubName.value,rows,rosterSkillLevel,()=>crypto.randomUUID());
          message=clubName.value+' 명부를 만들고 '+next.added+'명을 등록할까요?';
        }
        if(!confirm(message)||refreshIfStale())return;
        if(expected)localStorage.setItem(KEY+'_before_capture',expected);
        const serialized=JSON.stringify(next.data);
        localStorage.setItem(KEY,serialized);
        if(localStorage.getItem(KEY)!==serialized)throw Error('명부 저장을 확인하지 못했습니다.');
        refreshRosterAfterCapture(next.data);rows=[];d.close();
      }catch(e){
        clearIssue();
        const control=e.field==='clubName'?clubName:e.row?list.querySelector('[data-row="'+rows.indexOf(e.row)+'"] [name="'+e.field+'"]'):null;
        if(!control){notice.textContent=e.message;notice.scrollIntoView({block:'center'});return;}
        notice.textContent='';invalidControl=control;
        control.setAttribute('aria-invalid','true');control.setAttribute('aria-describedby',issue.id);
        control.closest('fieldset,label').append(issue);issue.textContent=e.message;issue.hidden=false;
        control.focus({preventScroll:true});control.scrollIntoView({block:'center'});
      }
    }
    function renderFiles(){
      fileList.replaceChildren();files.forEach((f,i)=>{const r=el('div','',fileList);el('span',f.name,r);button('제외',()=>{if(busy)return;files.splice(i,1);renderFiles();controls();},r);});
    }
    upload.onchange=()=>{
      const incoming=[...upload.files];upload.value='';
      if(incoming.some(f=>!f.type.startsWith('image/'))){notice.textContent='이미지 파일만 선택해 주세요.';return;}
      const next=[...files];incoming.forEach(f=>{if(!next.some(x=>x.name===f.name&&x.size===f.size&&x.lastModified===f.lastModified))next.push(f);});
      if(next.length>8||next.some(f=>f.size>20*1024*1024)){notice.textContent='한 번에 8장, 한 장당 20MB 이하로 선택해 주세요. 기존 선택은 유지됩니다.';return;}
      files=next;renderFiles();controls();
    };
    function renderNew(){
      rows.forEach((row,i)=>{
        const box=el('fieldset','',list);box.dataset.row=i;box.setAttribute('aria-label',(i+1)+'번 회원');
        const head=el('div','',box);head.className='roster-image-member-head';
        const name=el('input','',head);name.name='name';name.value=row.name;name.maxLength=80;name.setAttribute('aria-label',(i+1)+'번 이름');name.oninput=()=>{row.name=name.value.trim();};
        const remove=button('삭제',()=>{
          if(busy||!confirm((row.name||'이 회원')+' 님을 등록 목록에서 삭제할까요? 저장된 명부는 변경되지 않습니다.'))return;
          rows.splice(i,1);notice.textContent='등록 목록에서 삭제했습니다.';render(true);
        },head);remove.className='roster-image-remove';remove.setAttribute('aria-label',(i+1)+'번 회원 삭제');
        if(!row.selected){
          el('p',row.conflicts.includes('membershipStatus')?'회원 상태를 확인할 수 없어 신규 등록에서 제외합니다.':'탈퇴 표시가 있어 신규 등록에서 제외합니다.',box);
          showSources(box,row);resolveStatus(box,row,render);return;
        }
        if(row.conflicts.length)el('p','겹친 캡처의 정보가 다릅니다. 원본을 확인해 주세요.',box);
        profileInputs(box,row,(i+1)+'번',()=>{notice.textContent='';});
        const source=el('details','',box);el('summary','원본 확인',source);showSources(source,row);
        duplicateControls(box,row);
      });
    }
    function duplicateControls(parent,row){
      const peers=rows.filter(other=>other!==row&&nameKey(other.name)===nameKey(row.name));
      if(!peers.length)return;
      el('small','같은 이름이 여러 줄입니다. 서로 다른 회원이면 이름이나 연결할 회원을 구분해 주세요.',parent);
      let peer=peers[0];
      if(peers.length>1){
        const label=el('label','같은 회원으로 합칠 줄',parent),select=el('select','',label);
        peers.forEach((r,i)=>option(select,String(i),r.sources.filter(Boolean).join(' / ')||r.name));
        select.onchange=()=>{peer=peers[Number(select.value)];};
      }
      button('같은 회원으로 합치기',()=>{
        if(!rows.includes(peer)||nameKey(peer.name)!==nameKey(row.name))return;
        const sources=[...row.sources,...peer.sources].filter(Boolean).join('\n');
        if(!confirm(row.name+' 님 한 사람의 정보가 맞나요?\n'+sources))return;
        const merged=combineRows(row,peer);
        rows[rows.indexOf(row)]=merged;rows.splice(rows.indexOf(peer),1);resetReview();
        openDetails.add('row:'+rows.indexOf(merged));render();summary.focus();
      },parent);
    }
    function details(parent,key,title){
      const node=el('details','',parent);el('summary',title,node);node.open=openDetails.has(key);
      node.ontoggle=()=>{if(node.isConnected){if(node.open)openDetails.add(key);else openDetails.delete(key);}};
      return node;
    }
    function coverageWarning(){
      if(unreadableName)return '이름을 읽지 못한 줄이 있습니다. 이름이 보이는 전체 명단으로 다시 읽어 주세요.';
      if(excludedCapture)return '직접 제외한 줄이 있습니다. 전체 명단으로 다시 읽어 주세요.';
      if(totals.size>1)return '캡처마다 전체 회원 수가 다릅니다. 같은 시점의 전체 명단으로 다시 확인해 주세요.';
      if(captureClubs.size>1)return '서로 다른 클럽 이름이 읽혔습니다. 같은 클럽의 전체 명단으로 다시 확인해 주세요.';
      return warnings.some(w=>/누락|잘[렸린려]|이름.*(?:가려|흐[릿려]|불[분명]|불확실)|일부만|식별.*(?:불가|어[려렵])|판독.*(?:불가|어[려렵])|중복|탈퇴 표기를 확인할 수 없|총원.*(?:다[름르]|불일치)/.test(w))?'일부 회원이 누락됐을 수 있습니다. 원본을 확인해 주세요.':'';
    }
    function recompare(item,field){
      openDetails.add(item.key);
      selected.delete(item.key);resetDepartures();render();
      const row=list.querySelector('[data-key="'+item.key+'"]');
      const focus=row?.querySelector('[name="'+field+'"]')||row?.querySelector('summary');
      if(focus){focus.focus({preventScroll:true});focus.scrollIntoView({block:'nearest'});}
    }
    function resolveStatus(parent,row,done){
      if(!row.conflicts.includes('membershipStatus'))return;
      button('활동 회원으로 확인',()=>{
        if(!confirm(row.name+' 님이 현재 활동 회원임을 밴드에서 확인했나요?'))return;
        delete row.membershipStatus;row.conflicts=row.conflicts.filter(f=>f!=='membershipStatus');row.selected=true;
        done();
      },parent);
    }
    function reviewDetail(parent,item,club){
      const row=rows[item.rowIndex];
      const detail=details(parent,item.key,item.kind==='review'||item.missing.length?'원본 확인 및 보완':item.kind==='new'?'기존 회원과 연결 · 원본 확인':'원본 및 회원 연결');
      detail.className='capture-detail';
      // Create the editable controls on demand, even for a full 500-person list.
      function populate(){
        if(!detail.open||detail.childElementCount>1)return;
        if(item.kind==='same'&&parent.closest('details'))openDetails.add('same');
        showSources(detail,row);
        duplicateControls(detail,row);
        const label=el('label','캡처에서 읽은 이름',detail),name=el('input','',label);
        name.name='name';name.value=row.name;name.maxLength=80;
        name.onchange=()=>{row.name=name.value.trim();delete links[item.rowIndex];recompare(item,'name');};
        profileInputs(detail,row,row.name,key=>recompare(item,key));
        resolveStatus(detail,row,()=>recompare(item,'name'));
        const linkLabel=el('label','기존 회원 연결',detail),link=el('select','',linkLabel);
        link.name='link';link.dataset.link='';link.setAttribute('aria-label',row.name+' 기존 회원 연결');
        option(link,'','이름으로 대조');
        club.members.forEach((m,i)=>{
          const labels=[m.name,m.grade,m.gender,m.ageGroup,root.KokRosterCaptureReview.isActive(m)?'':'탈퇴'].filter(Boolean);
          option(link,String(i),labels.join(' · '));
        });
        link.value=Number.isInteger(links[item.rowIndex])?String(links[item.rowIndex]):'';
        link.onchange=()=>{
          if(link.value==='')delete links[item.rowIndex];else links[item.rowIndex]=Number(link.value);
          recompare(item,'link');
        };
        if(item.kind==='review')button('이 줄 제외',()=>{
          if(!confirm(row.name+' 님을 이번 비교에서 제외할까요?'))return;
          rows.splice(item.rowIndex,1);excludedCapture=true;resetReview();render();summary.focus();
        },detail);
      }
      detail.addEventListener('toggle',populate);populate();
    }
    function diff(box,label,before,after){
      const line=el('p','',box);line.className='capture-diff';
      el('span',label,line);el('del',before||'미등록',line);el('span','→',line);el('strong',after,line);
    }
    function renderItem(parent,item,club){
      const box=el('div','',parent);box.className='capture-row';box.dataset.reviewKind=item.kind;box.dataset.name=item.name;box.dataset.key=item.key;
      const can=selectable(item);
      const label=el(can?'label':'div','',box);label.className='capture-choose';
      if(can){
        const input=el('input','',label);input.type='checkbox';input.dataset.reviewSelect=item.key;input.checked=chosen(item);
        input.setAttribute('aria-label',item.name+' '+({new:'신규 등록',update:'정보 변경',return:'재가입',departure:'탈퇴 처리'}[item.kind])+' 선택');
        input.onchange=()=>{selected.set(item.key,{kind:item.kind,checked:input.checked});controls();};
      }
      const member=club.members[item.memberIndex];
      el('span',member?.name||item.name||'이름 확인',label).className='capture-row-name';
      if(member&&member.name!==item.name)el('small','밴드 '+item.name,label);
      if(item.kind==='departure'){
        diff(box,'회원 상태','활동','탈퇴');
        el('small',item.rowIndex===null?'전체 캡처에서 찾지 못했습니다. 탈퇴를 확인한 회원만 선택하세요.':'캡처에 탈퇴가 표시된 회원입니다.',box);
      }else if(item.kind==='return')diff(box,'회원 상태','탈퇴','활동');
      if(item.kind==='new'){
        const info=Object.values(item.profile||{}).filter(Boolean).join(' · ');
        if(info)el('small',info,box);
      }
      item.changes.forEach(change=>diff(box,fieldLabels[change.field]||change.field,change.before,change.after));
      if(item.reason)el('small',item.reason,box);
      else if(item.identityCheck)el('small','원본에서 같은 회원인지 확인한 뒤 선택하세요.',box);
      if(item.missing.length)el('small',item.missing.map(key=>fieldLabels[key]||key).join('·')+' 확인 후 등록할 수 있습니다.',box);
      if(item.rowIndex!==null)reviewDetail(box,item,club);
    }
    function renderReview(club){
      const review=root.KokRosterCaptureReview;
      if(!review){notice.textContent='비교 기능을 불러오지 못했습니다. 새로고침해 주세요.';return;}
      plan=review.compare(club,rows,{declared:declared||manualTotal,complete,links,coverageWarning:coverageWarning()});
      if(!plan.canReviewDepartures)complete=false;
      const labels={update:'정보 변경',new:'신규 회원',return:'재가입 확인',review:'확인 필요',departure:'탈퇴 확인',same:'변경 없음'};
      const order=['update','new','return','review','departure','same'];
      const counts=Object.fromEntries(order.map(kind=>[kind,plan.items.filter(item=>item.kind===kind)]));
      const groups=order.filter(kind=>counts[kind].length);
      summary.textContent='읽은 회원 '+rows.length+'명 · '+groups.map(kind=>labels[kind]+' '+counts[kind].length+'명').join(' · ');
      const different=[...captureClubs].filter(name=>nameKey(name)!==nameKey(club.name));
      if(different.length){
        const warning=el('div','',list);warning.className='capture-club-warning';
        el('p','캡처에는 ‘'+different.join('’, ‘')+'’로 표시되어 있습니다.',warning);
        const label=el('label','',warning),agree=el('input','',label);label.className='capture-choose';
        agree.type='checkbox';agree.dataset.confirmClub='';agree.checked=clubConfirmed;
        label.append(document.createTextNode('‘'+club.name+'’ 명부에 반영할 자료임을 확인했습니다'));
        agree.onchange=()=>{clubConfirmed=agree.checked;controls();};
      }
      const scope=details(list,'scope','전체 명단으로 탈퇴 후보 찾기');scope.className='capture-scope';
      const totalLabel=el('label','밴드에 표시된 전체 회원 수',scope);
      const total=el('input','',totalLabel);total.name='declared';total.type='number';total.min='1';total.max='500';
      total.value=declared||manualTotal||'';total.readOnly=!!declared;
      total.onchange=()=>{manualTotal=Number(total.value);openDetails.add('scope');resetDepartures();render();list.querySelector('[name="declared"]').focus();};
      const label=el('label','',scope),check=el('input','',label);
      check.type='checkbox';check.dataset.complete='';check.checked=complete;check.disabled=!plan.canReviewDepartures;
      label.append(document.createTextNode('전체 명단을 빠짐없이 캡처했습니다'));
      el('small',plan.coverageReason||'빠진 이름을 보여줍니다. 탈퇴 여부는 한 명씩 확인해 주세요.',scope);
      check.onchange=()=>{resetDepartures();complete=check.checked;openDetails.add('scope');render();list.querySelector('[data-complete]').focus();};
      groups.forEach(kind=>{
        const items=counts[kind];
        const group=kind==='same'?details(list,'same','변경 없음 '+items.length+'명'):el('section','',list);
        group.className='capture-group';
        if(kind!=='same')el('h3',labels[kind]+' '+items.length+'명',group);
        if(kind==='new'&&plan.hasUnmatchedActive)el('small','신규 회원만 선택하세요. 밴드 이름을 바꾼 회원은 기존 회원과 연결할 수 있습니다.',group);
        items.forEach(item=>renderItem(group,item,club));
      });
    }
    function render(excluded=false){
      if(excluded===true){excludedCapture=true;resetReview();}
      clearIssue();plan=null;list.replaceChildren();summary.textContent='';
      const club=(current.clubs||[]).find(c=>c.id===target.value);
      clubLabel.hidden=!!club;d.classList.toggle('is-review',!!club);list.classList.toggle('capture-review',!!club);
      if(rows.length){
        warnings.forEach(w=>el('small',w,list));
        if(club)renderReview(club);
        else{
          const excluded=rows.filter(row=>!row.selected).length;
          summary.textContent='읽은 회원 '+rows.length+'명'+(declared?' / 화면 총원 '+declared+'명':'')+(excluded?' · 등록 제외 '+excluded+'명':'');
          renderNew();
        }
      }
      controls();
    }
    target.onchange=()=>{stale=false;resetReview();notice.textContent='';render();};
    d.oncancel=e=>{e.preventDefault();close.click();};d.onclose=()=>d.remove();render();d.showModal();
  };
})(typeof window==='object'?window:globalThis);
