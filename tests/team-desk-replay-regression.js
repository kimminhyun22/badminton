'use strict';
const a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {applyTeamOfficialRequest:apply}=require('../functions/team-official-engine');
const {readDraft,invitation}=require('../js/team-desk');
const guard=require('../functions/team-desk-guard');
const start=1781212234567,now=start+10000;
const actor='임원갑',other='임원을';
const side=(names)=>names.map(n=>({id:n,n,l:4,g:'M',gr:'C'}));
const initial={matchStartedAt:start,expiresAt:now+1000000,isTeam:true,matchMode:'team',currentRound:1,
  members:{blue:side(['가람','나래','마루',actor]),red:side(['하늘','구름','노을',other])},
  officials:{temporaryOperators:[{name:actor},{name:other}]},
  matches:[{num:1,round:1,court:1,t1:['가람','나래'],t2:['하늘','구름'],type:'남복'}]};
const cmd=(type,props={})=>({type:'team-official-'+type,...props});
const late=(n,late=true)=>cmd('late',{playerName:n,late});
const away=late('하늘'),back=late('하늘',false),undo=cmd('undo');
const swap=cmd('substitute',{matchNum:1,outName:'가람',inName:'마루',expectedT1:['가람','나래'],expectedT2:['하늘','구름']});
const win=cmd('result',{matchNum:1,win:'t1',expectedWin:''});
const add=cmd('roster',{action:'add',team:'red',playerName:'별빛',grade:'B',gender:'M'});
const link=(c,rev=0)=>({...c,desk:{start,rev,...(c.outName?{outAbsent:false}:{})}});
let counter=0;
function attempt(d,c,actorPlayerName=actor){
 const operationId=(c.desk?'desk_':'direct_')+String(++counter).padStart(14,'0');
 return apply(d,{operationId,actorPlayerName,...c},{now:now+counter});
}
function accept(d,c,who){
 const r=attempt(d,c,who);
 a.equal(r.status,'applied',r.reason);
 return JSON.parse(JSON.stringify(r.session));
}
function block(d,c,why,who=other){
 const before=JSON.stringify(d),r=attempt(d,c,who);
 a.equal(r.status,'rejected');a.match(r.reason,why);
 a.equal(JSON.stringify(r.session),before);a.equal(JSON.stringify(d),before);
}
const origin='https://example.org/view.html?id=ABC123&member=secret';
const url=invitation(origin,'ABC123',start,3).split('\n').at(-1)+encodeURIComponent('하늘 지각');
a.deepEqual(readDraft(url),{start,rev:3,line:'하늘 지각'});
for(const rev of ['','&rev=-1','&rev=4&rev=3','&rev=NaN','&rev=9007199254740992','&rev=3.2','&rev=01']){
 a.throws(()=>readDraft(url.replace('&rev=3',rev)));
}
a.throws(()=>invitation(origin,'ABC123',start,-1));
const browser={};
vm.runInNewContext(fs.readFileSync('functions/team-desk-guard.js','utf8'),browser);
a.equal(guard.effect(late('Kim')),guard.effect(late('K I M')));
a.equal(guard.effect(late('가람'.normalize('NFD'))),guard.effect(late('가람')));
a.doesNotMatch(guard.effect(late('a.백/#$[]')),/[.#$/[\]]/);
a.notEqual(guard.effect(late('abc')),guard.effect(late('abc',false)));
a.equal(guard.effect(add),guard.effect({...add,team:'blue'}));
block(initial,{...away,operationId:'desk_legacy123'},/이전 연결/);
block(initial,link(away,1),/이전 연결/);
block({...initial,matchStartedAt:start+1},link(away),/이전 연결/);
block({...initial,finishedAt:now},link(away),/종료/);
block({...initial,expiresAt:now},link(away),/종료/);
block(initial,{...link(away),actorPlayerName:'가람'},/운영/);
block(initial,link(back),/이미/);
const first=accept(initial,link(away));
block(first,link(away),/이미 처리/);
block(first,away,/이미 처리/);
a.equal(first.officialLog.length,1);
const returned=accept(first,link(back),other);
block(returned,link(away),/이미 처리/);
a.equal(browser.TeamDeskGuard.check(returned,link(away)),guard.check(returned,link(away)));
const later=accept(returned,link(away,guard.revision(returned)));
block(later,link(back),/이미 처리/);
accept(later,back);
accept(returned,link(late('나래')));
accept(returned,away);
let full=returned;
for(let i=0;i<54;i++)full=accept(full,late('구름',i%2===0));
a.equal(full.officialLog.length,50);
block(full,link(away),/이미 처리/);
for(const c of [away,swap,add,win]){
 for(const firstCommand of [c,link(c)]){
   const restored=accept(accept(initial,firstCommand),undo,other);
   a.equal(restored.officialLog.length,0);
   block(restored,link(c),/이미 처리/);
   accept(restored,link(c,guard.revision(restored)));
 }
}
block(accept(initial,late('마루')),link(swap),/출전 상태/);
block(accept(initial,late('가람')),link(swap),/출전 상태/);
const adjusted=accept(accept(initial,win),link({...win,win:'t2',expectedWin:'t1'}));
block(adjusted,link({...win,expectedWin:'t2'}),/이미 처리/);
const expanded={...initial},more=cmd('expand');
guard.mark(expanded,more);
block(expanded,link({...more,expected:'another plan'}),/이미 처리/);
a.equal(guard.check(expanded,link(more,guard.revision(expanded))),'');
for(const p of ['view.html','team.html','sw.js'])a.match(fs.readFileSync(p,'utf8'),/functions\/team-desk-guard\.js/);
const admin=fs.readFileSync('js/team.js','utf8');
a.match(admin,/TeamDeskGuard\.mark\(next,/);
a.match(admin,/deskHistory\/'\+effect\]=firebase.database.ServerValue.TIMESTAMP/);
console.log('PASS old links, other operators, manual actions, races, log rotation, undo, renewed intent, scope and shared preview');
