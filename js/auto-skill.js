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
  // Merge only scores into a verified counterpart. Never copy membership,
  // profile, role, raw answers or the source device's undo batch.
  function mergeRatings(local,doc,uid,publish=false){
    const B=root.KokSkillBatch;
    if(!B?.sourceKey||!uid||doc?.owner!==uid||
       remoteFor(local,{uid,docs:[doc]})!==doc.club||!doc.club)return null;
    const source=publish?local:doc.club,target=publish?doc.club:local;
    let next=null;
    for(const [i,person] of local.members.entries()){
      if(person.isGuest||member(local,person)!==person)continue;
      const remote=member(doc.club,person);
      if(!remote||remote.isGuest||sex(remote.gender)!==sex(person.gender))continue;
      const src=publish?person:remote,dest=publish?remote:person;
      const a=confirmed(source,src),b=confirmed(target,dest),record=B.currentSource(source,src);
      if(!a||b&&a.at<=b.at||!Number.isFinite(a.rating)&&!record?.undone)continue;
      // An export or a local manual edit is not an approved assessment.
      if(publish&&(!record?.reviewId||!record.batchId||!(record.appliedAt>0)))continue;
      if(!next)next=JSON.parse(JSON.stringify(target));
      const m=next.members[publish?target.members.indexOf(remote):i];
      if(Number.isFinite(a.rating))m.skillRating=a.rating;
      else delete m.skillRating;
      if(record)m.skillStep=src.skillStep||0;
      m.level=rosterSkillLevel(m);
      if(record){
        next.skillReview??={};
        next.skillReview.sources??={};
        next.skillReview.sources[B.sourceKey(m)]={...record};
      }
    }
    return next;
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
  root.KokAutoSkill=Object.freeze({players,mergeRatings,whenReady,connect(source){provider=source;},
    get status(){return provider?.status?.()||'local';}});
})(window);
