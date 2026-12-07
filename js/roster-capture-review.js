// Compare one club's Band capture with its saved roster. Applying a review never edits the input.
(function(root){
  'use strict';
  const fields=['grade','gender','ageGroup'];
  const allowed={
    grade:['S','A','B','C','D','E'],
    gender:['남','여'],
    ageGroup:['20대','30대','40대','50대','60대+']
  };
  const text=value=>String(value??'').trim();
  const nameKey=value=>text(value).normalize('NFC').replace(/\s+/g,'');
  const isActive=member=>!!member&&member.membershipStatus!=='withdrawn';

  function profileValue(field,value){
    const input=text(value);
    if(field==='gender')return ({M:'남',F:'여','남성':'남','여성':'여'})[input]||input;
    if(field==='ageGroup'&&input==='60대')return '60대+';
    return field==='grade'?input.toUpperCase():input;
  }
  function indexed(map,key,index){
    if(key==null||key==='')return;
    if(!map.has(key))map.set(key,[]);
    map.get(key).push(index);
  }
  function withdrawalEvidence(row){
    if(row.membershipStatus!=='withdrawn')return false;
    // Keep this name and label check aligned with the capture callable.
    const words=s=>s.normalize('NFC').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
    const name=words(text(row.name));
    if(!name)return false;
    return (row.sources||[row.sourceText]).some(value=>{
      const source=text(value);
      if(/[\r\n\u2028\u2029]|예정|취소|보류|신청|요청|문의|철회|희망|안내|여부|아님|아니|하지\s*않|안\s*함|[?？]/u.test(source))return false;
      if(!(' '+words(source)+' ').includes(' '+name+' '))return false;
      return /(?:^|[^\p{L}\p{N}])(?:회원\s*탈퇴|탈퇴(?:\s*회원|\s*완료|함)?)\s*(?=$|[^\p{L}\p{N}\s])/u.test(source);
    });
  }
  function compare(club,rows,options={}){
    if(!club?.id||!Array.isArray(club.members)||!Array.isArray(rows)||rows.length>500)
      throw Error('비교할 명부와 캡처를 확인해 주세요.');
    const byName=new Map(),byId=new Map(),rowNames=new Map();
    club.members.forEach((member,i)=>{
      for(const key of new Set([nameKey(member.name),nameKey(member.bandName)]))indexed(byName,key,i);
      indexed(byId,member.memberId,i);
    });
    rows.forEach((row,i)=>indexed(rowNames,nameKey(row.name),i));
    const matched=new Map();
    const items=rows.map((row,rowIndex)=>{
      const name=text(row.name),key=nameKey(name);
      const item={key:'row:'+rowIndex,kind:'review',name,rowIndex,memberIndex:null,changes:[],missing:[],reason:''};
      function unresolved(message){item.reason=message;return item;}
      if(!key||name.length>80||/[\u0000-\u001f\u007f\u2028\u2029]/u.test(name))return unresolved('회원 이름을 확인해 주세요.');
      const candidates=byName.get(key)||[];
      const link=options.links?.[rowIndex];
      const linked=Number.isInteger(link);
      const duplicate=(rowNames.get(key)||[]).length>1;
      if(!linked&&(duplicate||candidates.length>1))return unresolved('같은 이름의 회원을 구분해 주세요.');
      if(linked&&!club.members[link])return unresolved('연결할 회원을 다시 선택해 주세요.');
      if(row.membershipStatusUnclear||row.conflicts?.includes('membershipStatus'))
        return unresolved('회원 상태를 원본에서 확인해 주세요.');
      if(row.conflicts?.length)return unresolved('겹친 캡처의 정보가 다릅니다. 원본을 확인해 주세요.');
      const memberIndex=linked?link:(candidates[0]??null);
      const member=club.members[memberIndex];
      const explicitDeparture=row.membershipStatus==='withdrawn';
      if(explicitDeparture&&!withdrawalEvidence(row))return unresolved('탈퇴 표시를 원본에서 확인해 주세요.');
      if(member){
        item.memberIndex=memberIndex;
        indexed(matched,memberIndex,rowIndex);
        if(member.memberId&&byId.get(member.memberId).length!==1)
          return unresolved('명부에 같은 회원 식별자가 있습니다. 연결을 확인해 주세요.');
        if(linked&&key!==nameKey(member.name)&&key!==nameKey(member.bandName)){
          item.changes.push({field:'bandName',before:member.bandName||member.name,after:name});
          item.identityCheck=true;
        }
        if(linked&&(duplicate||candidates.some(i=>i!==link))){
          item.identityCheck=true;
          item.reason='같은 이름을 쓰는 회원이 있습니다. 연결한 이름이 겹치면 다음 캡처에서도 회원을 직접 선택합니다.';
        }
      }
      if(explicitDeparture){
        if(!member)return unresolved('탈퇴 표시가 있는 회원을 기존 명부에서 확인해 주세요.');
        item.kind=isActive(member)?'departure':(item.changes.length?'update':'same');
        return item;
      }
      const profile={};
      for(const field of fields){
        const incoming=profileValue(field,row[field]);
        if(!allowed[field].includes(incoming)){
          if(!member)item.missing.push(field);
          continue;
        }
        profile[field]=incoming;
        if(member&&profileValue(field,member[field])!==incoming){
          item.changes.push({field,before:member[field]??'',after:incoming});
          if(field==='gender'||field==='ageGroup')item.identityCheck=true;
        }
      }
      if(!member){
        item.kind='new';item.profile=profile;
        return item;
      }
      if(!isActive(member)){
        item.kind='return';
        if(member.isClubOfficial)item.reason=[item.reason,'일반 회원으로 재가입합니다. 임원 권한은 명부에서 다시 지정할 수 있습니다.'].filter(Boolean).join(' ');
      }
      else item.kind=item.changes.length?'update':'same';
      return item;
    });
    for(const indices of matched.values()){
      if(indices.length<2)continue;
      for(const i of indices){
        items[i].kind='review';
        items[i].reason='여러 캡처 이름이 한 회원에 연결됐습니다. 겹친 줄을 확인해 주세요.';
      }
    }
    const declared=Number(options.declared);
    let coverageReason='';
    if(!Number.isInteger(declared)||declared<1||declared>500)coverageReason='밴드에 표시된 전체 회원 수를 확인해 주세요.';
    else if(declared!==rows.length)coverageReason='읽은 인원이 밴드 전체 회원 수와 다릅니다.';
    else if(options.coverageWarning)coverageReason=typeof options.coverageWarning==='string'?options.coverageWarning:'캡처의 누락·총원을 확인해 주세요.';
    else if(items.some(item=>item.kind==='review'))coverageReason='이름이나 연결이 불확실한 회원을 먼저 확인해 주세요.';
    else if(items.some(item=>item.kind==='new'&&item.missing.length))coverageReason='새로 읽힌 회원의 이름과 빠진 정보를 먼저 확인해 주세요.';
    else if(club.members.length&&!matched.size)coverageReason='기존 회원과 일치하는 이름이 없습니다. 클럽과 밴드 이름 연결을 확인해 주세요.';
    const canReviewDepartures=!coverageReason;
    if(options.complete===true&&canReviewDepartures){
      club.members.forEach((member,i)=>{
        if(isActive(member)&&!matched.has(i))
          items.push({key:'member:'+i,kind:'departure',name:member.name,rowIndex:null,memberIndex:i,changes:[],missing:[],reason:''});
      });
    }
    const hasUnmatchedActive=club.members.some((member,i)=>isActive(member)&&!matched.has(i));
    return {clubId:club.id,snapshot:JSON.stringify(club),items,hasUnmatchedActive,canReviewDepartures,coverageReason};
  }

  function apply(current,plan,selectedKeys,level,uuid,selectedFields={}){
    const club=current?.clubs?.find(c=>c.id===plan?.clubId);
    if(!club||JSON.stringify(club)!==plan.snapshot)throw Error('명부가 변경됐습니다. 최신 명부로 다시 확인해 주세요.');
    const members=club.members.slice(),selected=new Set(selectedKeys);
    const memberIds=new Set(members.map(m=>m.memberId).filter(Boolean));
    const result={data:current,added:0,updated:0,returned:0,departed:0};
    for(const item of plan.items){
      if(!selected.delete(item.key))continue;
      if(item.kind==='review')throw Error(item.name+' 님의 연결을 먼저 확인해 주세요.');
      if(item.kind==='same')continue;
      if(item.kind==='new'){
        if(item.missing.length)throw Error(item.name+' 님의 급수·성별·연령을 확인해 주세요.');
        const memberId='member_'+uuid();
        if(memberIds.has(memberId))throw Error('같은 회원 식별자가 있습니다. 다시 저장해 주세요.');
        memberIds.add(memberId);
        const member={memberId,name:item.name,...item.profile,skillStep:0,isClubOfficial:false};
        member.level=level(member);
        if(!Number.isFinite(member.level))throw Error('실력 기준을 확인해 주세요.');
        members.push(member);
        result.added++;
        continue;
      }
      const member={...members[item.memberIndex]};
      const selection=selectedFields[item.key];
      const changes=item.changes.filter(change=>!selection||selection.includes(change.field));
      for(const change of changes)member[change.field]=change.after;
      if(item.kind==='departure'){
        member.membershipStatus='withdrawn';
        result.departed++;
      }else{
        if(!changes.length&&item.kind!=='return')continue;
        if(changes.some(change=>fields.includes(change.field))){
          member.level=level(member);
          if(!Number.isFinite(member.level))throw Error('실력 기준을 확인해 주세요.');
        }
        if(item.kind==='return'){
          delete member.membershipStatus;
          if(member.isClubOfficial)member.isClubOfficial=false;
          result.returned++;
        }
        else result.updated++;
      }
      members[item.memberIndex]=member;
    }
    if(selected.size)throw Error('저장할 변경사항을 다시 선택해 주세요.');
    if(members.length>500)throw Error('한 명부는 500명 이내로 나누어 등록해 주세요.');
    if(result.added||result.updated||result.returned||result.departed)
      result.data={...current,clubs:current.clubs.map(c=>c===club?{...club,members}:c)};
    return result;
  }

  const api={compare,apply,isActive};
  root.KokRosterCaptureReview=api;
  if(typeof module==='object'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
