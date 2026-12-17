// Snapshot only confirmed ratings. Neither a draft survey nor a remote roster
// is a reason to replace the device's membership, grades or officer records.
(function(root){
  'use strict';
  const label=v=>String(v||'').normalize('NFC').trim();
  const sex=v=>({M:'남',F:'여'}[v]||v);
  function one(rows,match){
    const hits=rows.filter(match);
    return hits.length===1?hits[0]:null;
  }
  function member(club,p){
    if(!club||!p.name||!Array.isArray(club.members))return null;
    const rows=club.members,id=p.memberId;
    const named=one(rows,m=>label(m.name)===label(p.name));
    if(!named||named.membershipStatus==='withdrawn')return null;
    if(id&&named.memberId){
      return named.memberId===id&&one(rows,m=>m.memberId===id)?named:null;
    }
    // Legacy imports have no stable ID. Require a unique name in the same
    // roster, a compatible profile and, if supplied, its derived RSVP ID.
    if(id&&(typeof _rsvpMemberId!=='function'||id!==_rsvpMemberId({name:named.name,club:club.name})))return null;
    if(!p.gender||sex(named.gender)!==sex(p.gender))return null;
    return named;
  }
  function confirmed(club,m){
    if(!m)return null;
    const review=club.skillReview,record=root.KokSkillBatch?.currentSource(club,m);
    const latest=review?.latest;
    const at=record?.appliedAt||(Array.isArray(latest?.entries)&&latest.entries.some(e=>e.after?.name===m.name&&e.after.skillRating===m.skillRating)?latest.at:0);
    return Number.isFinite(m.skillRating)||record?{rating:m.skillRating,at:at||0}:null;
  }
  function remoteFor(local,remote){
    if(!local.id||!remote)return null;
    const binding=remote.bindings?.[local.id];
    if(!Array.isArray(remote.docs))return null;
    const doc=one(remote.docs,d=>{
      if(!d.club||label(d.club.name)!==label(local.name))return false;
      if(binding)return !binding.conflict&&binding.id===d.id&&(!binding.remoteId||binding.remoteId===d.club.id)&&d.revision>=binding.revision;
      return d.club.id===local.id||(d.owner===remote.uid&&Array.isArray(d.club.skillRosterAliases)&&d.club.skillRosterAliases.includes(local.id));
    });
    return doc?.club;
  }
  function resolve(rows,clubs,remote){
    const sources=new Map();
    return rows.map(p=>{
      if(!p||p.isGuest||(!p.clubId&&!p.club))return {...p};
      const local=one(clubs,c=>p.clubId?c.id===p.clubId:label(c.name)===label(p.club));
      const m=member(local,p);
      if(!m)return {...p};
      if(!sources.has(local))sources.set(local,remoteFor(local,remote));
      const other=sources.get(local);
      const here=confirmed(local,m),there=confirmed(other,member(other,{...p,memberId:m.memberId||p.memberId}));
      const best=there&&(!here||there.at>here.at)?there:here;
      if(!best)return {...p};
      // A newer undo may explicitly restore the base score. Zero and negative
      // values are real, unshifted learned ratings, never missing sentinels.
      const next={...p,skillRating:Number.isFinite(best.rating)?best.rating:null};
      next.level=rosterSkillLevel({...next,gender:sex(next.gender),skillStep:m.skillStep||0});
      return next;
    });
  }

  let provider=null;
  function players(rows,clubs){
    if(typeof isTeamSampleMode==='function'&&isTeamSampleMode())return rows.map(p=>({...p}));
    return resolve(rows,clubs||[],provider?.snapshot());
  }
  function whenReady(fn){
    const waiting=provider?.ready();
    return waiting?waiting.then(fn):fn();
  }
  root.KokAutoSkill=Object.freeze({players,whenReady,connect(source){provider=source;},
    get status(){return provider?.status?.()||'local';}});
})(window);
