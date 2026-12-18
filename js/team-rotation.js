// Alternate complete waves of two fixed teams. No state outside a search.
(function(root){
'use strict';

const keys=['team1A','team1B','team2C','team2D'];
const formats=['남복','혼복','여복','보정'];
const sq=x=>x*x,excess=x=>x>0?x:0;
function optimize(players,settings,pins=[],options={}){
  const {courts,gamesPerPlayer:games}=settings||{};
  const {skill,evaluate,seed=7919}=options;
  if(!settings?.teamMode||!Array.isArray(players)||!Array.isArray(pins)||
     !Number.isInteger(courts)||courts<2||courts>12||!Number.isInteger(games)||games<2||games>6||
     players.length!==8*courts||typeof skill!=='function'||typeof evaluate!=='function')return null;
  const n=players.length,cycles=games*2,total=courts*cycles;
  const side=new Uint8Array(n),female=new Uint8Array(n),power=new Float64Array(n);
  const byName=new Map(),members=[[],[]];
  for(let i=0;i<n;i++){
    const p=players[i];
    if(typeof p?.name!=='string'||!p.name.trim()||byName.has(p.name)||p.partnerName||p.special||
       (p._goal!=null&&p._goal!==games)||
       !['청팀','홍팀'].includes(p.team)||!['F','M','여','남'].includes(p.gender))return null;
    byName.set(p.name,i);
    female[i]=p.gender==='F'||p.gender==='여';
    side[i]=p.team==='홍팀';
    power[i]=skill(p);
    if(!Number.isFinite(power[i]))return null;
    members[side[i]].push(i);
  }
  if(members[0].length!==n/2)return null;
  // A stable order makes the seed independent of roster import order.
  for(const team of members)team.sort((i,j)=>power[i]-power[j]||female[i]-female[j]||
    (players[i].name<players[j].name?-1:players[i].name>players[j].name?1:0));

  // Every player has exactly one seat per pair of rounds. A locked match
  // reserves its entire court and fixes the wave of all four players.
  // In a free search, avoid solving the summed gap through extremely
  // uneven partners. Reserved matches can impose their own asymmetry.
  const asymWeight=pins.length?0:3500;
  const reserved=new Uint8Array(total),wave=new Int8Array(n).fill(-1);
  const seat=new Int16Array(4*total).fill(-1),at=new Int16Array(n*games).fill(-1);
  function place(pos,i){seat[pos]=i;at[i*games+Math.floor(pos/n)]=pos;}
  for(const pin of pins){
    const {round:r,court:c}=pin||{};
    if(!Number.isInteger(r)||r<1||r>cycles||!Number.isInteger(c)||c<1||c>courts)return null;
    const j=(r-1)*courts+c-1,w=(r-1)%2;
    if(reserved[j])return null;
    reserved[j]=1;
    for(let k=0;k<4;k++){
      const field=pin[keys[k]],i=byName.get(field?.name);
      if(i==null||side[i]!==(k>>1)||(wave[i]>=0&&wave[i]!==w)||
         at[i*games+Math.floor((r-1)/2)]>=0||
         (field.team&&field.team!==players[i].team)||
         ['memberId','clubId'].some(key=>field[key]&&players[i][key]&&field[key]!==players[i][key]))return null;
      wave[i]=w;place(j*4+k,i);
    }
  }
  const baseSeats=seat.slice(),baseAt=at.slice();
  const free=members.map(team=>team.filter(i=>wave[i]<0));
  const anchor=members.map(team=>[0,1].map(w=>team.filter(i=>wave[i]===w)));
  if(anchor.some(teams=>teams.some(t=>t.length>2*courts)))return null;
  const editable=Array.from({length:cycles},(_,r)=>Array.from({length:courts},(_,c)=>(r*courts+c)*4)
    .filter(p=>!reserved[p/4])).filter(a=>a.length>1);
  let state=(seed|0)||1;
  function random(){
    state^=state<<13;state^=state>>>17;state^=state<<5;
    return (state>>>0)/4294967296;
  }
  function pick(a){return a[Math.floor(random()*a.length)];}
  function shuffle(a){
    for(let i=a.length-1;i>0;i--){const k=Math.floor(random()*(i+1)),x=a[k];a[k]=a[i];a[i]=x;}
    return a;
  }
  function initialize(run){
    at.set(baseAt);seat.set(baseSeats);
    for(let s=0;s<2;s++){
      const open=shuffle([...free[s]]);
      if(run%5!==0)open.sort((a,b)=>power[a]-power[b]);
      const first=anchor[s][0],second=anchor[s][1],count=2*courts-first.length;
      // Split the two waves by gender first. Keep the same odd/even bias on
      // both sides, so that an unmatched player needn't repeat correction games.
      const women=members[s].reduce((a,i)=>a+female[i],0);
      const womenPool=open.filter(i=>female[i]),menPool=open.filter(i=>!female[i]);
      const target=(run%2?Math.floor:Math.ceil)(women/2)-first.reduce((a,i)=>a+female[i],0);
      const size=Math.min(womenPool.length,count,Math.max(target,count-menPool.length,0));
      // Mix high and low ratings to seed close doubles in each wave.
      if(run%5!==0&&size>=2&&size<womenPool.length){
        const high=womenPool.pop();womenPool.splice(size-1,0,high);
      }
      const groups=[[...first,...womenPool.slice(0,size),...menPool.slice(0,count-size)],
                    [...second,...womenPool.slice(size),...menPool.slice(count-size)]];
      for(let r=0;r<cycles;r++){
        const roster=shuffle(groups[r%2].filter(i=>baseAt[i*games+(r>>1)]<0));
        for(let p=r*courts*4+s*2;p<(r+1)*courts*4;p+=4)if(!reserved[p>>2]){
          place(p,roster.pop());place(p+1,roster.pop());
        }
      }
    }
  }

  // Incremental annealing loss is only a search heuristic. Finalists are
  // measured by the caller's actual competition evaluator, never by this loss.
  const together=new Uint8Array(n*n),doubles=new Uint8Array(n),adjustment=new Uint8Array(n);
  const bias=new Float64Array(4),counts=new Int16Array(4),perRound=new Float64Array(cycles);
  const goal=Math.ceil(games/2);
  let ramp=0,net=0,runKeepWomen=false;
  function globalCost(){
    let drift=0,formats=0,weight=0;
    for(let k=0;k<4;k++){
      drift+=bias[k];formats+=Math.abs(bias[k])/Math.max(4,counts[k]);weight+=Math.min(1,counts[k]/4);
    }
    return 4*sq(net)+ramp*ramp*(77*Math.abs(net)+21*Math.abs(drift)+560*formats/Math.max(1,weight));
  }
  function pair(a,b,sign,partner){
    const id=a<b?a*n+b:b*n+a;
    const before=together[id];together[id]+=sign;
    const repeat=sign>0?before:before-1;
    return !repeat?0:partner?80+1120*ramp:repeat>=2?40+590*ramp:2+6*ramp;
  }
  function individual(i,type,sign){
    if(type===3){
      const before=adjustment[i];adjustment[i]+=sign;
      return before+(sign>0?1:0)>1?61+500*ramp:0;
    }
    if(type===1)return 0;
    const before=doubles[i];doubles[i]+=sign;
    const count=before+(sign>0?1:0);
    if(count===1)return female[i]?-125-1150*ramp:-38-400*ramp;
    return female[i]&&count<=goal?-24-130*ramp:0;
  }
  function cost(pos,sign){
    const a=seat[pos],b=seat[pos+1],c=seat[pos+2],d=seat[pos+3];
    const u=female[a]+female[b],v=female[c]+female[d],type=u===v?u:3;
    const x=power[a],y=power[b],z=power[c],w=power[d];
    const left=Math.abs(x-y),right=Math.abs(z-w),asym=left-right;
    const raw=x+y-z-w,diff=raw-.35*asym,delta=Math.abs(diff);
    const round=Math.floor(pos/(4*courts));
    const roundCost=.7*(2*perRound[round]*diff+sign*diff*diff);
    perRound[round]+=sign*diff;net+=sign*diff;
    counts[type]+=sign;bias[type]+=sign*diff/(.2+delta);
    const extra=excess(delta-.2);
    return 1.5*roundCost+45*sq(diff)+5*delta+1*sq(raw)+.5*sq(asym)+.4*(sq(left)+sq(right))+
      ramp*(asymWeight*sq(excess(Math.abs(asym)-2.5))+62*sq(diff)+405*extra+1950*sq(excess(delta-.33))+
        22*sq(excess(Math.abs(raw)-.52))+600*sq(excess(Math.abs(raw)-1.1))+
        10*sq(excess(Math.abs(asym)-1.5))+10*(sq(excess(left-2.7))+sq(excess(right-2.7))))+
      (type===3?35+155*ramp+(150+480*ramp)*sq(Math.abs(u-v)-1)+sq(left)+sq(right):0)+
      pair(a,b,sign,true)+pair(c,d,sign,true)+pair(a,c,sign,false)+pair(a,d,sign,false)+
      pair(b,c,sign,false)+pair(b,d,sign,false)+individual(a,type,sign)+individual(b,type,sign)+
      individual(c,type,sign)+individual(d,type,sign);
  }
  function reset(){
    together.fill(0);doubles.fill(0);adjustment.fill(0);perRound.fill(0);bias.fill(0);counts.fill(0);net=0;
    for(let p=0;p<seat.length;p+=4)cost(p,1);
  }
  const exchange=(a,b)=>{const i=seat[a],j=seat[b];place(a,j);place(b,i);};
  function step(heat){
    const mode=random();
    if(mode<.19){
      // Change waves by moving a player's full schedule within the same team.
      const list=free[random()<.5?0:1];
      if(list.length<2)return;
      const i=pick(list),j=pick(list);
      if(i===j||female[i]!==female[j]||female[i]&&runKeepWomen)return;
      const a=i*games,b=j*games;
      let delta=-globalCost();
      for(let r=0;r<games;r++){
        const l=at[a+r],h=at[b+r];
        if((l>>2)===(h>>2))continue;
        delta-=cost(l&~3,-1)+cost(h&~3,-1);
        exchange(l,h);
        delta+=cost(l&~3,1)+cost(h&~3,1);
      }
      delta+=globalCost();
      if(delta<=0||random()<Math.exp(-delta/heat))return;
      for(let r=0;r<games;r++){
        const l=at[a+r],h=at[b+r];
        if((l>>2)===(h>>2))continue;
        cost(l&~3,-1);cost(h&~3,-1);exchange(l,h);cost(l&~3,1);cost(h&~3,1);
      }
      return;
    }
    // Exchanges across two or three unlocked courts never change a player’s team.
    const row=pick(editable),a=pick(row),b=pick(row);
    if(a===b)return;
    if(mode>.84&&row.length>=3){
      const c=pick(row);
      if(c===a||c===b)return;
      const x=random()<.5?0:2,y=x^2;
      const i=a+x+(random()<.5?0:1),j=b+x+(random()<.5?0:1),k=c+x+(random()<.5?0:1);
      const l=a+y+(random()<.5?0:1),h=b+y+(random()<.5?0:1),g=c+y+(random()<.5?0:1);
      const both=random()<.7;
      let delta=-globalCost()-cost(a,-1)-cost(b,-1)-cost(c,-1);
      exchange(i,j);exchange(j,k);
      if(both){exchange(l,h);if(mode>.91)exchange(h,g);}
      delta+=cost(a,1)+cost(b,1)+cost(c,1)+globalCost();
      if(delta<=0||random()<Math.exp(-delta/heat))return;
      cost(a,-1);cost(b,-1);cost(c,-1);exchange(j,k);exchange(i,j);
      if(both){if(mode>.91)exchange(h,g);exchange(l,h);}
      cost(a,1);cost(b,1);cost(c,1);return;
    }
    const i=Math.floor(random()*4),j=(i&2)+(random()<.5?0:1);
    const both=mode>.49,partner=mode>.76;
    const u=partner?i^1:(i&2)^2,v=partner?j^1:(j&2)^2;
    const l=partner?u:u+(random()<.5?0:1),h=partner?v:v+(random()<.5?0:1);
    let delta=-globalCost()-cost(a,-1)-cost(b,-1);
    exchange(a+i,b+j);
    if(both)exchange(a+l,b+h);
    delta+=cost(a,1)+cost(b,1)+globalCost();
    if(delta<=0||random()<Math.exp(-delta/heat))return;
    cost(a,-1);cost(b,-1);exchange(a+i,b+j);
    if(both)exchange(a+l,b+h);
    cost(a,1);cost(b,1);
  }
  function candidate(){
    const participants=players.map(p=>({...p,_goal:games})),matches=[];
    for(let j=0;j<total;j++){
      const a=seat[4*j],b=seat[4*j+1],c=seat[4*j+2],d=seat[4*j+3];
      const u=female[a]+female[b],v=female[c]+female[d];
      const team1Level=power[a]+power[b],team2Level=power[c]+power[d];
      matches.push({round:1+Math.floor(j/courts),court:j%courts+1,matchNumber:j+1,
        team1Side:'청팀',team1A:participants[a],team1B:participants[b],team2C:participants[c],team2D:participants[d],
        type:formats[u===v?u:3],team1Level,team2Level,levelDiff:Math.round(Math.abs(team1Level-team2Level)*10)/10,
        isFiller:false,voided:false,...(reserved[j]?{locked:true}:{})});
    }
    return {participants,matches};
  }

  function consider(){
    const trial=candidate();
    const score=evaluate(trial);
    if(!Number.isFinite(score))return;
    let repeats=0,excluded=0,burden=0;
    for(let i=0;i<n;i++){
      if(!doubles[i])excluded++;
      burden+=excess(adjustment[i]-1);
    }
    for(let i=0;i<n;i++)for(let j=i+1;j<n;j++)if(side[i]===side[j])repeats+=excess(together[i*n+j]-1);
    // Prefer unique partners, then balance quality with participation in
    // doubles and spread correction games across different players.
    const utility=score-1.25*burden-2*excluded;
    if(!best||repeats<best.repeats||(repeats===best.repeats&&utility>best.utility))
      best={trial,repeats,utility,plan:seat.slice()};
  }
  let best=null;
  // Count proposals, not elapsed time, to reproduce a draw across devices.
  const budget=Math.min(2000000,Math.max(1,Math.floor(options.budget||650000)));
  const runs=editable.length?Math.ceil(budget/32000):1,steps=Math.ceil(budget/runs);
  for(let run=0;run<runs;run++){
    // Use independent starts first, then cool around the strongest candidate.
    const refine=best&&run>=.60*runs;
    if(refine)best.plan.forEach((i,pos)=>place(pos,i));
    else initialize(run);
    reset();runKeepWomen=refine||run%5!==0;
    if(editable.length)for(let t=0;t<steps;t++){
      const r=t/steps;
      ramp=.001+Math.min(1,1.7*r*r*r*r*r);
      if(refine)ramp=.06+.94*r*r;
      step(refine?(21-run%4*3.8)*Math.exp(-.6*r-18*excess(r-.81)):31*Math.exp(-2.05*r-13*excess(r-.87)));
    }
    consider();
  }
  return best?.trial||null;
}
const api={optimize};
if(typeof module==='object'&&module.exports)module.exports=api;
root.TeamRotation=api;
})(typeof globalThis!=='undefined'?globalThis:this);
