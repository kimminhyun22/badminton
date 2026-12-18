// Court locks belong to a bracket. Only the legacy restore path infers them.
(function(root){
  'use strict';
  const pinsApi=typeof module==='object'&&module.exports?require('./team-pins'):root.TeamPins;
  const keys=['team1A','team1B','team2C','team2D'];
  const legacy=['isLocked','fixed','pinned','event','isEvent'];
  const fixed=m=>!!m&&m.locked!==false&&(m.locked===true||legacy.some(k=>m[k]));
  const collect=matches=>Array.isArray(matches)?matches.filter(fixed):[];
  const slot=m=>m.round+'/'+m.court;
  const valid=m=>Number.isSafeInteger(m?.round)&&m.round>0&&Number.isSafeInteger(m.court)&&m.court>0&&
    keys.every(k=>typeof m[k]?.name==='string'&&m[k].name.trim())&&new Set(keys.map(k=>m[k].name)).size===4;
  const same=(a,b)=>a.name===b.name&&['memberId','clubId','team'].every(k=>!a[k]||!b[k]||a[k]===b[k]);
  const samePair=(a,b,x,y)=>same(a,x)&&same(b,y)||same(a,y)&&same(b,x);
  const equal=(a,b)=>valid(a)&&valid(b)&&
    samePair(a.team1A,a.team1B,b.team1A,b.team1B)&&samePair(a.team2C,a.team2D,b.team2C,b.team2D);

  function migrate(matches,settings){
    if(!settings?.teamMode||!Array.isArray(matches)||!Number.isSafeInteger(settings.gamesPerPlayer)||
      settings.gamesPerPlayer<3)return 0;
    const coach=p=>(p.grade||p._grade)==='S';
    const rows=matches.filter(m=>valid(m)&&keys.some(k=>coach(m[k])));
    if(rows.length!==settings.gamesPerPlayer||new Set(rows.map(m=>m.round)).size!==rows.length)return 0;
    const coaches=m=>[ [m.team1A,m.team1B].filter(coach),[m.team2C,m.team2D].filter(coach) ];
    const [blue,red]=coaches(rows[0]);
    if(blue.length!==1||red.length!==1)return 0;
    for(const m of rows){
      const [a,b]=coaches(m);
      if(m.court!==rows[0].court||a.length!==1||b.length!==1||
          !same(a[0],blue[0])||!same(b[0],red[0]))return 0;
    }
    let changed=0;
    for(const m of rows)if(m.locked==null){m.locked=true;changed++;}
    return changed;
  }

  function holds(matches,pins){
    if(!Array.isArray(matches)||!Array.isArray(pins))return false;
    if(!pins.length)return true;
    const index=new Map(),rounds=new Map();
    for(const row of matches){
      if(!valid(row)||index.has(slot(row)))return false;
      index.set(slot(row),row);
      if(!rounds.has(row.round))rounds.set(row.round,new Set());
      const seen=rounds.get(row.round);
      for(const k of keys){
        const n=row[k].name;
        if(seen.has(n))return false;
        seen.add(n);
      }
    }
    const claimed=new Set();
    for(const pin of pins){
      if(!valid(pin)||claimed.has(slot(pin))||!equal(pin,index.get(slot(pin))))return false;
      claimed.add(slot(pin));
    }
    return true;
  }

  function mark(matches,pins){
    if(!holds(matches,pins))return false;
    const locked=new Set(pins.map(slot));
    for(const m of matches)if(locked.has(slot(m)))m.locked=true;
    return true;
  }

  function repair(candidate,pins,settings){
    if(!Array.isArray(pins)||!Array.isArray(candidate?.matches))return null;
    if(!pins.length)return candidate;
    const matches=candidate.matches.map(m=>{
      if(m?.locked!==false)return m;
      const copy={...m};
      for(const k of legacy)delete copy[k];
      return copy;
    });
    const result=pinsApi?.repair({...candidate,matches},pins,settings);
    if(!result||!mark(result.matches,pins))return null;
    const female=p=>Number(p.gender==='F'||p.gender==='여');
    for(const m of result.matches){
      if(!keys.every(k=>['M','F','남','여'].includes(m[k].gender)))return null;
      const l=female(m.team1A)+female(m.team1B),r=female(m.team2C)+female(m.team2D);
      m.type=l===r?['남복','혼복','여복'][l]:'보정';
      if(l!==r)m.isAdjustment=true;
      else delete m.isAdjustment;
    }
    return result;
  }

  function repairTail(original,completedMatches,newMatches,participants,settings){
    const pins=collect(original);
    if(!pins.length||!settings?.teamMode)return newMatches;
    const done=new Set(completedMatches.map(slot)),pending=pins.filter(m=>!done.has(slot(m)));
    const tail=pending.length?repair({matches:newMatches,participants},pending,settings)?.matches:newMatches;
    if(!tail||!holds([...completedMatches,...tail],pins))return null;
    return tail.slice().sort((a,b)=>a.round-b.round||a.court-b.court);
  }

  const api={fixed,collect,migrate,holds,mark,repair,repairTail};
  if(typeof module==='object'&&module.exports)module.exports=api;
  root.TeamConstraints=api;
})(globalThis);
