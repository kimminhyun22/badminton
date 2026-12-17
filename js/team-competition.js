(function(root){
'use strict';
// Experimental common rubric. Scores are policy diagnostics, not win probabilities.
const clamp=x=>Math.max(0,Math.min(1,x));
function average(xs){return xs.reduce((a,b)=>a+b,0)/xs.length;}
function tail(xs,fraction=.2){const sorted=[...xs].sort((a,b)=>b-a),size=xs.length*fraction;return sorted.reduce((s,x,i)=>s+x*clamp(size-i),0)/size;}
// Quartet feasibility is a necessary condition, not proof of a complete schedule.
// Cache by ratings/teams/partner constraints; a generated bracket changes counts,
// not feasibility. Keep the cache bounded when comparing team assignments.
const womenFeasibilityCache=new Map();
function womenPreference(matches,players,settings,level){
 const female=p=>['F','여'].includes(p.gender),women=players.filter(female);
 const key=JSON.stringify(women.map(p=>[p.name,p.team,level(p),p.partnerName||'']).sort((a,b)=>a[0].localeCompare(b[0])));
 let possible=womenFeasibilityCache.get(key);
 if(!possible){
  possible=new Set();
  const pairs=t=>{const ps=women.filter(p=>p.team===t);return ps.flatMap((p,i)=>ps.slice(i+1).filter(q=>(!p.partnerName||p.partnerName===q.name)&&(!q.partnerName||q.partnerName===p.name)).map(q=>({ps:[p,q],sum:level(p)+level(q),gap:Math.abs(level(p)-level(q))})));};
  const a=pairs('청팀'),b=pairs('홍팀');
  for(const x of a)for(const y of b){
   const raw=x.sum-y.sum,asym=x.gap-y.gap,adjusted=Math.abs(raw-.35*asym),compound=Math.abs(asym)>1.5+1e-9&&raw*asym< -1e-9;
   if(Math.abs(raw)<=2+1e-9&&adjusted<=(compound?1.5:2)+1e-9)[...x.ps,...y.ps].forEach(p=>possible.add(p.name));
  }
  if(womenFeasibilityCache.size>=16)womenFeasibilityCache.delete(womenFeasibilityCache.keys().next().value);
  womenFeasibilityCache.set(key,possible);
 }
 const counts=new Map(women.map(p=>[p.name,{total:0,women:0}]));
 for(const m of matches){if(m.voided)continue;const ps=[m.team1A,m.team1B,m.team2C,m.team2D],wd=ps.every(female);for(const p of ps){const c=counts.get(p.name);if(c){c.total++;if(wd)c.women++;}}}
 const rows=women.map(p=>{const c=counts.get(p.name),target=Math.ceil(Math.max(p._goal??settings.gamesPerPlayer??c.total,c.total)/2),eligible=possible.has(p.name);return {name:p.name,...c,target,eligible,credit:target<=1?Math.min(1,c.women):.7*Math.min(1,c.women)+.3*clamp((c.women-1)/(target-1))};});
 const scored=rows.filter(p=>p.eligible&&p.target>0);
 return {rows,total:rows.length,scored:scored.length,excluded:rows.length-scored.length,zero:scored.filter(p=>p.women===0).length,covered:scored.filter(p=>p.women>=p.target).length,fraction:scored.length?average(scored.map(p=>p.credit)):1};
}
function marginSide(margin,threshold=.2){
 const limit=threshold+1e-9;
 return margin>limit?'blue':margin< -limit?'white':'close';
}
function countMargins(margins,threshold){
 const counts={blue:0,white:0,close:0};
 for(const margin of margins)counts[marginSide(margin,threshold)]++;
 return counts;
}
function assess(legacy,matches,players,settings,level,diff){
 const c={effLevel:level,_teamBalanceDiff:diff,_qualityAssessment:()=>legacy};
 if(matches.some(m=>m.voided))matches=matches.filter(m=>!m.voided);
 if(!matches.length||!players.length)throw Error('Empty schedule');
 if(!settings.teamMode)throw Error('This experimental rubric is for team competition');
 const q=c._qualityAssessment(matches,players,settings),eff=p=>{const v=c.effLevel(p);if(!Number.isFinite(v))throw Error('Invalid rating');return v;};
 const sides=['청팀','홍팀'].map(t=>players.filter(p=>p.team===t));if(sides.some(t=>!t.length))throw Error('Missing team');
 const quantile=(xs,t)=>{const a=xs.map(eff).sort((a,b)=>a-b),x=t*(a.length-1),i=Math.floor(x);return a[i]+(a[Math.ceil(x)]-a[i])*(x-i);};
 const meanGap=Math.abs(average(sides[0].map(eff))-average(sides[1].map(eff)));
 const quantileGap=average([0,.2,.5,.8,1].map(t=>Math.abs(quantile(sides[0],t)-quantile(sides[1],t))));
 const genderGap=Math.max(...['M','F'].map(g=>{const ps=sides.map(s=>s.filter(p=>(['F','여'].includes(p.gender)?'F':'M')===g));return ps.every(s=>s.length)?Math.abs(average(ps[0].map(eff))-average(ps[1].map(eff))):0;}));
 const margins=matches.map(m=>{const pair=(a,b)=>eff(a)+eff(b)-.35*Math.abs(eff(a)-eff(b));const sign=(m.team1Side||m.team1A.team)==='청팀'?1:-1;return sign*(pair(m.team1A,m.team1B)-pair(m.team2C,m.team2D));});
 // Preserve original per-match loss including raw sums and partner correction.
 const losses=matches.map(m=>clamp((c._teamBalanceDiff(m)-.25)/1.75));
 const originalGameLoss=.75*average(losses)+.25*tail(losses);
 const adjustedLosses=margins.map(x=>clamp(Math.abs(x)/1.5));
 const closenessLoss=settings._legacyCompetition?average(adjustedLosses):.4*average(adjustedLosses)+.4*tail(adjustedLosses)+.2*Math.max(...adjustedLosses);
 const version=settings._legacyCompetition?4:[7,8,9].includes(settings._qualityScoreVersion)?settings._qualityScoreVersion:10;
 const preference=version>=10?womenPreference(matches,players,settings,eff):null;
 // The close band has no deduction. Larger adjusted gaps are counted once:
 // mean 75%, worst fifth 25%; the maximum remains a guard and visible warning.
 const normalizedLosses=margins.map(x=>clamp((Math.abs(x)-.2)/1.8));
 const gameLoss=version>=10?.75*average(normalizedLosses)+.25*tail(normalizedLosses):.75*originalGameLoss+.25*closenessLoss;
 const rosterLoss=.45*clamp(meanGap/.5)+.4*clamp(quantileGap/1)+.15*clamp(genderGap/.5);
 // Continuous signed advantage; no discontinuous bonus at the close threshold.
 const net=average(margins),softBias=average(margins.map(x=>x/(Math.abs(x)+.2)));
 const groups={};matches.forEach((m,i)=>{(groups[m.type||'기타']||=[]).push(margins[i]);});
 const formatBalance=Object.entries(groups).map(([type,ms])=>({type,games:ms.length,...countMargins(ms,.2),softBias:average(ms.map(x=>x/(Math.abs(x)+.2)))}));
 // Every format contributes; the fourth game must not switch bias on/off.
 const formatWeight=g=>Math.min(1,g.games/4);
 const substantial=formatBalance.filter(g=>g.games>=4);
 const formatBias=settings._legacyCompetition?(substantial.length?average(substantial.map(g=>Math.abs(g.softBias))):Math.abs(softBias)):formatBalance.reduce((s,g)=>s+formatWeight(g)*Math.abs(g.softBias),0)/formatBalance.reduce((s,g)=>s+formatWeight(g),0);
 const overallLoss=settings._legacyCompetition ? .5*clamp(Math.abs(net)/.5)+.5*Math.abs(softBias) : .5*clamp(Math.abs(net)/.5)+.25*Math.abs(softBias)+.25*formatBias;
 // v9 scores what the schedule can improve with its teams held fixed.
 // Attendance is mandatory; roster distribution remains a separate diagnostic.
 const maxima=version<=7?{games:30,roster:10,overall:10,participation:20,diversity:20,rest:10}:version===8?{games:45,roster:10,overall:15,participation:15,diversity:5,rest:10}:version===9||!preference.scored?{games:65,overall:20,diversity:5,rest:10}:{games:55,overall:20,women:10,diversity:5,rest:10};
 const fractions={games:1-gameLoss,roster:1-rosterLoss,overall:1-overallLoss,women:preference?.fraction,participation:q.sFair/20,diversity:q.sDiversity/20,rest:q.sInterval/10};
 const components=Object.fromEntries(Object.entries(maxima).map(([key,max])=>[key,version<=7?max*fractions[key]:Math.round(max*fractions[key]*10)/10]));
 const total=Math.round(Object.values(components).reduce((a,b)=>a+b,0)*10)/10;
 const issues=[...q.safetyIssues];
 if(version>=9){
  if(Math.max(q.underSlots||0,q.avoidableUnderSlots||0)>0&&!issues.includes('출전 목표 미달'))issues.push('출전 목표 미달');
  if(q.avoidableOverSlots>0)issues.push('회피 가능한 추가 출전');
 }
 const diagnostics={meanGap,quantileGap,genderGap,rosterQuality:1-rosterLoss,womenPreference:preference,meanAdjustedGap:average(margins.map(Math.abs)),maxAdjustedGap:Math.max(...margins.map(Math.abs)),tailAdjustedGap:tail(margins.map(Math.abs)),netPerGame:net,softBias,formatBias,formatBalance,
  closeSensitivity:[.15,.2,.25,.3].map(t=>({threshold:t,...countMargins(margins,t)}))};
 return {version,total,components,maxima,eligible:issues.length===0,issues,diagnostics,legacyTotal:q.total,legacySelection:!!settings._legacyCompetition};
}
// Mandatory validity/participation comes first. A high rest/diversity score
// cannot buy a worse blowout. Directional fairness breaks closeness ties.
function rankKey(q){
 if(q.legacySelection)return [q.eligible?0:1,q.issues.length,-q.total,-q.components.games,-q.components.overall];
 const d=q.diagnostics,c=d.closeSensitivity;
 if(q.version>=10)return [q.eligible?0:1,q.issues.length,d.maxAdjustedGap>1.5+1e-9?1:0,
  -(q.components.games+(q.components.women||0)),d.maxAdjustedGap,d.tailAdjustedGap,d.meanAdjustedGap,
  -c[1].close,Math.abs(c[1].blue-c[1].white),d.formatBias,Math.abs(d.netPerGame),-q.total];
 return [q.eligible?0:1,q.issues.length,d.maxAdjustedGap,d.tailAdjustedGap,d.meanAdjustedGap,
  -c[1].close,Math.abs(c[1].blue-c[1].white),c.reduce((s,x)=>s+Math.abs(x.blue-x.white),0),
  d.formatBias,Math.abs(d.netPerGame),-q.total];
}

function distribution(blue,white,level){
 const average=a=>a.length?a.reduce((s,p)=>s+level(p),0)/a.length:0;
 const quantile=(a,t)=>{const v=a.map(level).sort((a,b)=>a-b),x=t*(v.length-1),i=Math.floor(x);return v[i]+(v[Math.ceil(x)]-v[i])*(x-i);};
 const meanGap=Math.abs(average(blue)-average(white));
 const quantileGap=[0,.2,.5,.8,1].reduce((s,t)=>s+Math.abs(quantile(blue,t)-quantile(white,t)),0)/5;
 const genderGap=Math.max(...['M','F'].map(g=>{const a=blue.filter(p=>(['F','여'].includes(p.gender)?'F':'M')===g),b=white.filter(p=>(['F','여'].includes(p.gender)?'F':'M')===g);return a.length&&b.length?Math.abs(average(a)-average(b)):0;}));
 const gradeSpread=['E','ED'].map(gs=>Math.abs(blue.filter(p=>gs.includes(p.grade||'?')).length-white.filter(p=>gs.includes(p.grade||'?')).length));
 return {meanGap,quantileGap,genderGap,gradeSpread,cost:4*meanGap+2*quantileGap+genderGap};
}
function refine(blue,white,locked,level,offset=0){
 const b=[...blue],w=[...white],initial=distribution(b,w,level),fixed=new Set(locked);
 for(let pass=0;pass<12;pass++){
  let best=distribution(b,w,level).cost,move=null;
  for(let i=0;i<b.length;i++)for(let j=0;j<w.length;j++){
   if(b[i].gender!==w[j].gender||fixed.has(b[i].name)||fixed.has(w[j].name)||b[i].partnerName||w[j].partnerName)continue;
   const nb=[...b],nw=[...w];[nb[i],nw[j]]=[nw[j],nb[i]];const d=distribution(nb,nw,level);
   if(d.gradeSpread.some((n,k)=>n>initial.gradeSpread[k])||d.genderGap>Math.max(.15,initial.genderGap)+1e-9)continue;
   if(d.cost<best-1e-9){best=d.cost;move=[i,j];}
  }
  if(!move)break;const [i,j]=move;[b[i],w[j]]=[w[j],b[i]];
 }
 if(offset){
  const nearby=[];
  for(let i=0;i<b.length;i++)for(let j=0;j<w.length;j++){
   if(b[i].gender!==w[j].gender||fixed.has(b[i].name)||fixed.has(w[j].name)||b[i].partnerName||w[j].partnerName)continue;
   const nb=[...b],nw=[...w];[nb[i],nw[j]]=[nw[j],nb[i]];const d=distribution(nb,nw,level);
   if(d.gradeSpread.some((n,k)=>n>initial.gradeSpread[k])||d.genderGap>Math.max(.15,initial.genderGap)+1e-9)continue;
   nearby.push({blue:nb,white:nw,cost:d.cost});
  }
  nearby.sort((a,b)=>a.cost-b.cost);if(nearby.length)return nearby[Math.min(offset-1,nearby.length-1)];
 }
 return {blue:b,white:w};
}
function opponentStats(matches){const counts={};matches.forEach(m=>[m.team1A,m.team1B].forEach(a=>[m.team2C,m.team2D].forEach(b=>{const k=[a.name,b.name].sort().join('|');counts[k]=(counts[k]||0)+1;})));return {max:Math.max(0,...Object.values(counts)),excess:Object.values(counts).reduce((s,n)=>s+Math.max(0,n-3),0),repeats:Object.values(counts).reduce((s,n)=>s+Math.max(0,n-1),0)};}
function allocationCandidates(blue,white,locked,level,{allSingles=false}={}){
 const fixed=new Set(locked),female=p=>['F','여'].includes(p.gender),avg=ps=>ps.length?average(ps.map(level)):0;
 const initial=distribution(blue,white,level),limit=Math.max(.2,initial.meanGap+.05),out=[];
 // Roster means are an insufficient surrogate for the actual doubles pairs.
 // Measure each woman's best feasible opposing pair before evaluating complete
 // brackets. This is only a shortlist heuristic; the bracket guard is decisive.
 const potential=(b,w)=>{
  const sides=[b,w].map(ps=>ps.filter(female)),best=new Map(sides.flat().map(p=>[p.name,Infinity]));
  if(sides.some(ps=>ps.length<2))return [0,0];
  for(let i=0;i<sides[0].length;i++)for(let j=i+1;j<sides[0].length;j++)
   for(let k=0;k<sides[1].length;k++)for(let l=k+1;l<sides[1].length;l++){
    const a=[sides[0][i],sides[0][j]],c=[sides[1][k],sides[1][l]],sum=t=>t.reduce((s,p)=>s+level(p),0),gap=t=>Math.abs(level(t[0])-level(t[1]));
    const raw=sum(a)-sum(c),asym=gap(a)-gap(c),d=Math.abs(raw-.35*asym),compound=Math.abs(asym)>1.5&&raw*asym<0;
    if(Math.abs(raw)>2||d>(compound?1.5:2))continue;
    [...a,...c].forEach(p=>best.set(p.name,Math.min(best.get(p.name),d)));
   }
  const values=[...best.values()],missing=values.filter(v=>!Number.isFinite(v)).length;
  return [missing,Math.max(0,...values.filter(Number.isFinite)),average(values.map(v=>Number.isFinite(v)?v:4))];
 };
 const eligible=(p,q)=>female(p)===female(q)&&!fixed.has(p.name)&&!fixed.has(q.name)&&!p.partnerName&&!q.partnerName;
 const consider=pairs=>{
  const b=[...blue],w=[...white];pairs.forEach(([i,j])=>[b[i],w[j]]=[w[j],b[i]]);
  if(Math.abs(avg(b)-avg(w))>limit+1e-9)return;
  const gradeSpread=['E','ED'].map(gs=>Math.abs(b.filter(p=>gs.includes(p.grade||'?')).length-w.filter(p=>gs.includes(p.grade||'?')).length));
  if(gradeSpread.some((v,i)=>v>initial.gradeSpread[i]))return;
  out.push({blue:b,white:w,key:[...potential(b,w),Math.abs(avg(b)-avg(w))],kind:pairs.length>1?'mixed':female(blue[pairs[0][0]])?'women':'men'});
 };
 const men=[],women=[];
 for(let i=0;i<blue.length;i++)for(let j=0;j<white.length;j++)if(eligible(blue[i],white[j]))(female(blue[i])?women:men).push([i,j]);
 men.forEach(pair=>consider([pair]));
 women.forEach(pair=>{consider([pair]);if(!allSingles)men.forEach(m=>consider([pair,m]));});
 const compare=(a,b)=>{for(let i=0;i<a.key.length;i++)if(a.key[i]!==b.key[i])return a.key[i]-b.key[i];return 0;};
 out.sort(compare);const seen=new Set(),result=[];
 // Every legal single swap can be scored cheaply against the current bracket.
 // Expensive fresh previews retain a small but gender-diverse shortlist.
 const ordered=allSingles?out:[...['men','women','mixed'].map(kind=>out.find(c=>c.kind===kind)).filter(Boolean),...out];
 for(const candidate of ordered){const key=candidate.blue.map(p=>p.name).sort().join('|');if(seen.has(key))continue;seen.add(key);result.push(candidate);if(!allSingles&&result.length===4)break;}
 return result;
}
function protects(base,next,bq,nq,baseMatches,nextMatches){
 const keys=['structureErr','genderErr','avoidableUnderSlots','underSlots','avoidableOverSlots','overSlots','balanceHardCount','balanceSevereCount','balanceCautionCount','asymSevereCount','restWorstExcess','avoidablePartnerExcess','excessConsec'];
 if(keys.some(k=>(next[k]||0)>(base[k]||0)))return false;
 if(next.sFair<base.sFair||next.sInterval<base.sInterval)return false;
 // The old aggregate may veto better closeness even with unchanged actual
 // attendance/rest/repeat counts. Keep it only for the preserved old result.
 if(nq.legacySelection&&(next.sDiversity<base.sDiversity||next.total<base.total))return false;
 if(next.avgLD>base.avgLD+.05+1e-9||next.maxLD>Math.max(base.maxLD,Math.min(1.5,base.maxLD+.2))+1e-9)return false;
 const repairing=!nq.legacySelection&&base.balanceHardCount>0&&next.balanceHardCount===0&&nq.eligible;
 const b=bq.diagnostics,n=nq.diagnostics;if(n.meanAdjustedGap>b.meanAdjustedGap+.05+1e-9||Math.abs(n.netPerGame)>Math.abs(b.netPerGame)+1e-9)return false;
 if(!nq.legacySelection&&n.meanAdjustedGap>b.meanAdjustedGap+1e-9)return false;
 if(!nq.legacySelection&&Number.isFinite(b.maxAdjustedGap)&&n.maxAdjustedGap>b.maxAdjustedGap+1e-9)return false;
 const bc=b.closeSensitivity,nc=n.closeSensitivity;
 if(repairing&&n.tailAdjustedGap>b.tailAdjustedGap+1e-9)return false;
 if(Math.abs(nc[1].blue-nc[1].white)>Math.abs(bc[1].blue-bc[1].white)+(repairing?1:0))return false;
 if(nc.reduce((s,x)=>s+Math.abs(x.blue-x.white),0)>bc.reduce((s,x)=>s+Math.abs(x.blue-x.white),0)+(repairing?4:0))return false;
 // Keep close games within one appearance quartet, rather than hiding a drop behind a high total.
 if(nc[1].close<bc[1].close-2)return false;
 const bo=opponentStats(baseMatches),no=opponentStats(nextMatches);if(no.max>bo.max||no.excess>bo.excess||(!nq.legacySelection&&no.repeats>bo.repeats))return false;
 return true;
}


// An ordinal score against independently generated, complete feasible schedules.
// It is a bounded comparison, not a probability or a global optimality proof.
function compareCandidates(current,references){
 const usable=(Array.isArray(references)?references:[]).filter(r=>{
  const d=r?.diagnostics,c=d?.closeSensitivity;
  if(!r?.eligible||r.version!==current.version||!r.components||!Array.isArray(r.issues)
    ||!Array.isArray(c)||!c[1]||!c.every(row=>row&&[row.close,row.blue,row.white].every(Number.isInteger))
    ||!Array.isArray(d.formatBalance)||!Number.isFinite(d.maxAdjustedGap))return false;
  return rankKey(r).every(Number.isFinite);
 });
 const compare=(a,b)=>{
  const x=rankKey(a),y=rankKey(b);for(let i=0;i<x.length;i++)if(Math.abs(x[i]-y[i])>1e-9)return x[i]<y[i]?-1:1;return 0;
 };
 if(!current.eligible||usable.length<2)return {verified:false,reason:!current.eligible?'필수 조건 확인 필요':'같은 조건의 서로 다른 비교 후보가 부족합니다'};
 const better=usable.filter(r=>compare(r,current)<0).length,worse=usable.filter(r=>compare(r,current)>0).length;
 const score=Math.round(100*(1-better/usable.length));
 const best=usable.reduce((a,b)=>compare(a,b)<=0?a:b,current);
 return {verified:true,version:current.version>=10?5:2,score,rank:better+1,count:usable.length,better,worse,
  best:best.diagnostics,current:current.diagnostics,
  label:better?'더 나은 비교 후보 있음':'검토 후보 중 최선',
  caveat:'검토 후보 내 순위 점수입니다. 전체 최적·최선 달성률·실제 수동 편성 대비 우수성을 증명하지 않습니다'};
}
// These are two complete brackets already compared by rankKey. Always describe
// the same alternative, including any loss in close games or women's doubles.
function candidateChanges(current,best){
 const before=current.closeSensitivity[1],after=best.closeSensitivity[1];
 const changes=[];
 let hasLoss=false;
 const changeCount=(label,a,b,unit,higherIsBetter)=>{
  if(!Number.isInteger(a)||!Number.isInteger(b)||a===b)return;
  if((b>a)!==higherIsBetter)hasLoss=true;
  changes.push(label+' '+Math.abs(b-a)+unit+(b>a?' 증가':' 감소'));
 };
 changeCount('접전',before.close,after.close,'경기',true);
 const womenGames=d=>d.formatBalance.find(row=>row?.type==='여복')?.games||0;
 const fromWomen=womenGames(current),toWomen=womenGames(best);
 changeCount('여복',fromWomen,toWomen,'경기',true);
 changeCount('여복 목표 달성',current.womenPreference?.covered,best.womenPreference?.covered,'명',true);
 changeCount('여복 가능 선수 중 여복 0회',current.womenPreference?.zero,best.womenPreference?.zero,'명',false);
 const from=current.maxAdjustedGap.toFixed(2),to=best.maxAdjustedGap.toFixed(2);
 if(from!==to){
  if(best.maxAdjustedGap>current.maxAdjustedGap)hasLoss=true;
  changes.push('최대 실력 차 '+from+' → '+to);
 }
 changeCount('청·홍 우세 경기 수 차이',Math.abs(before.blue-before.white),Math.abs(after.blue-after.white),'경기',false);
 if(changes.length&&fromWomen>0&&fromWomen===toWomen)changes.push('여복 '+fromWomen+'경기 유지');
 return {detail:changes.join(' · '),hasLoss};
}
function scheduleDecision(competition,comparison,{blocking,caution,phase,canCompare=true}){
 const draft=phase==='draft';
 const issues=blocking.length?blocking:(competition.issues||[]);
 if(issues.length||!competition.eligible){
  const repair=comparison?.repairAvailable;
  const improvement=repair&&Number.isFinite(repair.maxBefore)&&Number.isFinite(repair.maxAfter)&&repair.maxAfter<repair.maxBefore
   ? '개선 후보의 최대 실력 차 '+repair.maxBefore.toFixed(2)+' → '+repair.maxAfter.toFixed(2) : '';
  return {style:'bad',title:draft?'편성 확인 필요':phase==='finished'?'종료 대진 확인':'현장 편성 확인',
   detail:[issues.join(' · ')||'필수 조건 확인 필요',improvement].filter(Boolean).join('. ')};
 }
 const verified=comparison?.verified&&competition.version>=10&&comparison.version===5
  &&comparison.count>=2&&comparison.rank>=1&&comparison.rank<=comparison.count;
 let title,description,style='warn';
 if(competition.version<10){
  title='이전 기준으로 평가한 대진';
  description='저장 당시 기준으로 계산한 점수와 비교 결과는 상세 점검에서 볼 수 있습니다.';
 }else if(!verified){
  title=draft&&canCompare?'현재 조건의 후보 비교 필요':'현재 대진의 비교 기록 없음';
  description=draft&&!canCompare?'후보 비교는 인당 3~4경기·40명 이하 팀전에서 지원합니다.':
   comparison?.reason||'같은 팀과 설정으로 비교한 후보가 충분하지 않습니다.';
 }else if(comparison.better>0){
  const changes=candidateChanges(comparison.current,comparison.best);
  title=changes.hasLoss?'장단점이 다른 후보 있음':'개선 후보 있음';
  description=changes.detail||'같은 조건에서 품질 기준상 앞선 대진이 있습니다.';
 }else{
  title=draft?'현재 대진으로 진행 권장':'검토한 후보 중 현재 대진이 1위';
  description='같은 팀과 설정으로 비교한 '+comparison.count+'개 대진 중 1위입니다.';
  if(!caution.length)style='ok';
 }
 const notice=caution.length?'확인할 점 · '+caution.join(' · '):'';
 return {style,title,detail:[description,notice].filter(Boolean).join(' ')};
}
function reviewContext(players,settings){
 return JSON.stringify({courts:settings.courts,gamesPerPlayer:settings.gamesPerPlayer,teamMode:settings.teamMode,
  players:players.map(p=>[p.name,p.team,p.gender,p.skillRating??null,p.level,p.grade||'',p.ageGroup||'',p.partnerName||'',p._goal??settings.gamesPerPlayer]).sort((a,b)=>a[0].localeCompare(b[0]))});
}
function comparisonKey(matches){return matches.map(m=>[m.round,m.type,...[[m.team1A.name,m.team1B.name].sort().join('|'),[m.team2C.name,m.team2D.name].sort().join('|')].sort()].join(';')).sort().join('~');}
function scheduleKey(matches){return matches.map(m=>[m.round,m.court,m.type,m.team1A.name,m.team1B.name,m.team2C.name,m.team2D.name,...(m.voided?['void']:[])].join('|')).sort().join(';');}

const api={assess,marginSide,rankKey,distribution,refine,allocationCandidates,protects,opponentStats,compareCandidates,scheduleDecision,reviewContext,scheduleKey,comparisonKey};if(typeof module==='object'&&module.exports)module.exports=api;root.KokTeamCompetition=api;
})(typeof globalThis!=='undefined'?globalThis:this);
