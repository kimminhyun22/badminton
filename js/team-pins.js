// Preserve reserved doubles courts while rebuilding a team bracket. The caller
// recomputes format, skill totals and player history from the repaired rows.
(function(root){
  'use strict';
  const fields=['team1A','team1B','team2C','team2D'];
  const sides=['청팀','홍팀'];
  const positive=n=>Number.isSafeInteger(n)&&n>0;
  const immutable=m=>m.locked||m.isLocked||m.fixed||m.pinned||m.event||m.isEvent||
    m.win||m.startAt||m.winAt||m.voided;
  const slot=m=>m.round+'/'+m.court;

  // Each group can play at most once per round. Augmenting paths allow a
  // displaced player to trade rounds with a third player if no direct swap fits.
  function allocate(groups,rows,capacity,reserve){
    const assigned=rows.map(()=>new Set());
    groups=groups.map(g=>({...g}));
    for(const g of groups){
      g.order=rows.map((row,i)=>i).filter(i=>capacity[i]&&!g.fixed.has(rows[i].round))
        .sort((i,j)=>Number(g.original.has(rows[j].round))-Number(g.original.has(rows[i].round)));
      if(g.left<0||g.left>g.order.length)return false;
      for(const i of g.order){
        if(!g.left)break;
        if(g.original.has(rows[i].round)&&assigned[i].size<capacity[i]){
          assigned[i].add(g);g.left--;
        }
      }
    }
    function insert(start){
      const queue=[start],from=new Map([[start,null]]),seen=new Set();
      for(let n=0;n<queue.length;n++){
        const g=queue[n];
        for(const i of g.order){
          const bucket=assigned[i];
          if(seen.has(i)||bucket.has(g))continue;
          seen.add(i);
          if(bucket.size<capacity[i]){
            bucket.add(g);
            for(let h=g;h!==start;){
              const prev=from.get(h);
              assigned[prev.i].delete(h);assigned[prev.i].add(prev.g);
              h=prev.g;
            }
            return true;
          }
          for(const h of bucket)if(!h.spare&&!from.has(h)){from.set(h,{g,i});queue.push(h);}
        }
      }
      return false;
    }
    for(const g of groups)for(let n=0;n<g.left;n++)if(!insert(g))return false;
    // Fill every remaining free slot with a placeholder; an augmenting
    // path can still move a fixed-partner pair out of an oversubscribed row.
    if(reserve){
      const placeholders=rows.map((row,i)=>i).filter(i=>reserve.max[i]&&capacity[i]);
      for(let j=0;j<reserve.count;j++){
        const order=placeholders.filter(i=>reserve.max[i]>0).sort((a,b)=>reserve.max[b]-reserve.max[a]);
        const dummy={order,spare:true};
        if(!insert(dummy))return false;
        const target=order.find(i=>assigned[i].has(dummy));
        reserve.max[target]--;
      }
      for(const set of assigned)for(const g of set)if(g.spare)set.delete(g);
    }
    return assigned;
  }

  function arrange(rows,team,keys,people,partner,counts){
    const groups=[],byName=new Map();
    for(const p of people.values()){
      if(p.team!==team||byName.has(p.name))continue;
      const q=partner.get(p.name);
      if(q&&counts.get(q)!==counts.get(p.name))return false;
      const g={names:q?[p.name,q]:[p.name],original:new Set(),fixed:new Set(),left:counts.get(p.name)};
      for(const name of g.names)byName.set(name,g);
      groups.push(g);
    }
    for(const {round,games} of rows)for(const game of games){
      for(const k of keys)byName.get(game.old[k].name).original.add(round);
      if(!game.fixed)continue;
      const pair=keys.map(k=>game.out[k].name);
      for(const name of pair){
        if(partner.has(name)&&!pair.includes(partner.get(name)))return false;
        const g=byName.get(name);
        if(name===g.names[0]){
          if(g.fixed.has(round))return false;
          g.fixed.add(round);g.left--;
        }
      }
    }
    const free=rows.map(row=>row.games.filter(g=>!g.fixed));
    const doubles=groups.filter(g=>g.names.length===2),solo=groups.filter(g=>g.names.length===1);
    // Reserve single-player courts as units. After all pair pins have been
    // placed there may be too few available singles in a given round to fill
    // its remaining courts. Dummy groups enforce a minimum number of pairs.
    const spare=solo.reduce((n,g)=>n+g.left,0)/2;
    if(!Number.isSafeInteger(spare)||spare<0)return false;
    const max=rows.map(({round})=>Math.floor(solo.filter(g=>g.left&&!g.fixed.has(round)).length/2));
    let pairs,singles;
    function assign(list){
      const reserve=list.length?{count:spare,max:max.slice()}:null;
      pairs=allocate(list,rows,free.map(list=>list.length),reserve);
      if(!pairs)return false;
      singles=allocate(solo,rows,free.map((list,i)=>2*(list.length-pairs[i].size)));
      return !!singles;
    }
    // The original pair distribution can leave too few rounds for the
    // same single player. Try alternating around pins, then unrestricted.
    if(!assign(doubles)&&doubles.length){
      const alternate=doubles.map(g=>{
        const anchor=g.fixed.values().next().value;
        const parity=rows.filter(r=>r.round%2===anchor%2);
        return {...g,original:new Set(parity.map(r=>r.round))};
      });
      if(!assign(alternate))assign(doubles.map(g=>({...g,original:new Set()})));
    }
    if(!singles)return false;
    for(let i=0;i<rows.length;i++){
      const seats=free[i],open=new Set(seats);
      const pending=new Set([...singles[i]].map(g=>g.names[0]));
      const put=(game,g)=>{
        const pair=game.old[keys[1]].name===g.names[0]
          ?g.names.slice().reverse():g.names;
        keys.forEach((k,j)=>game.out[k]=people.get(pair[j]));
        open.delete(game);
      };
      const displaced=[];
      for(const g of pairs[i]){
        const home=seats.find(m=>open.has(m)&&keys.every(k=>g.names.includes(m.old[k].name)));
        if(home)put(home,g);else displaced.push(g);
      }
      // Place changed pairs on the least useful courts for the remaining singles.
      const retained=m=>keys.filter(k=>pending.has(m.old[k].name)).length;
      const order=[...open].sort((a,b)=>retained(a)-retained(b));
      displaced.forEach((g,j)=>put(order[j],g));
      const vacancies=[];
      for(const game of open)for(const k of keys){
        const name=game.old[k].name;
        if(pending.delete(name))game.out[k]=people.get(name);
        else vacancies.push({game,k});
      }
      if(pending.size!==vacancies.length)return false;
      let j=0;
      for(const name of pending){
        const {game,k}=vacancies[j++];
        game.out[k]=people.get(name);
      }
    }
    return true;
  }

  function repair(candidate,pins,settings){
    if(!settings?.teamMode||!positive(settings.courts)||!Array.isArray(pins)||
      !Array.isArray(candidate?.participants)||!candidate?.matches?.length||!Array.isArray(candidate.matches))return null;
    const people=new Map(),partner=new Map(),counts=new Map();
    for(const p of candidate.participants){
      if(typeof p?.name!=='string'||!p.name.trim()||people.has(p.name)||!sides.includes(p.team))return null;
      const copy={...p};
      for(const k of ['opponentCount','partnerCount'])if(p[k])copy[k]={...p[k]};
      people.set(p.name,copy);counts.set(p.name,0);
    }
    for(const p of people.values()){
      const q=p.partnerName;
      if(!q)continue;
      if(q===p.name||people.get(q)?.team!==p.team||(partner.has(q)&&partner.get(q)!==p.name)||
        (partner.has(p.name)&&partner.get(p.name)!==q))return null;
      partner.set(p.name,q);partner.set(q,p.name);
    }
    function valid(m){
      return positive(m?.round)&&positive(m.court)&&m.court<=settings.courts&&
        fields.every((k,i)=>{
          const p=m[k],q=people.get(p?.name);
          return q&&q.team===sides[i>>1]&&(!p.team||p.team===q.team)&&
            ['memberId','clubId'].every(key=>!p[key]||!q[key]||p[key]===q[key]);
        })&&new Set(fields.map(k=>m[k].name)).size===4;
    }
    const schedule=new Map(),slots=new Map(),locks=new Map();
    for(const pin of pins){
      if(!valid(pin)||locks.has(slot(pin)))return null;
      locks.set(slot(pin),pin);
    }
    const matches=[];
    for(const m of candidate.matches){
      if(!valid(m)||slots.has(slot(m)))return null;
      const game={old:m,out:{...m,team1Side:'청팀'},fixed:!!immutable(m)};
      if(!schedule.has(m.round))schedule.set(m.round,{round:m.round,games:[],seen:new Set()});
      const row=schedule.get(m.round);
      for(const k of fields){
        const name=m[k].name;
        if(row.seen.has(name))return null;
        row.seen.add(name);
        counts.set(name,counts.get(name)+1);
        game.out[k]=people.get(name);
      }
      slots.set(slot(m),game);row.games.push(game);matches.push(game.out);
    }
    for(const [key,pin] of locks){
      // A short final round may have a hole at the requested court.
      const game=slots.get(key)||schedule.get(pin.round)?.games.find(g=>!g.fixed&&!locks.has(slot(g.old)));
      if(!game||game.fixed&&fields.some(k=>game.out[k].name!==pin[k].name))return null;
      game.fixed=true;game.out.court=pin.court;game.out.locked=true;
      for(const k of fields)game.out[k]=people.get(pin[k].name);
    }
    const rows=[...schedule.values()];
    for(let i=0;i<2;i++)if(!arrange(rows,sides[i],fields.slice(i*2,i*2+2),people,partner,counts))return null;
    return {...candidate,matches,participants:[...people.values()]};
  }
  const api={repair};
  if(typeof module==='object'&&module.exports)module.exports=api;
  root.TeamPins=api;
})(globalThis);
