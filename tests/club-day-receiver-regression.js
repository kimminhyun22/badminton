'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const script=fs.readFileSync(path.join(__dirname,'..','js','club-day.js'),'utf8');
const html=fs.readFileSync(path.join(__dirname,'..','day.html'),'utf8');
const tick=()=>new Promise(r=>setImmediate(r));
const gameId='C'+'1'.repeat(32),clubId='2'.repeat(40),passId='3'.repeat(32),token='4'.repeat(64);
const url='https://example.test/app/day.html#'+clubId+'.'+passId+'.'+token;
const info={clubName:'훈련',date:'2027-01-09',state:'ready',name:'임시 담당자'};
function page(href=url,responder,store=new Map(),src=script){
  const calls=[],nodes={},links=[];
  const location=new URL(href);location.replace=s=>links.push(s);
  const el=id=>{
    assert(html.includes('id="'+id+'"'));
    return nodes[id]??={add(){},hidden:true};
  };
  const storage={getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)};
  const ctx={URL,location,window:{addEventListener(){}},Option:class{},document:{getElementById:el},
    localStorage:storage,sessionStorage:storage,crypto:require('node:crypto').webcrypto,Uint8Array,AbortController,
    setTimeout,clearTimeout,fetch:async (endpoint,req)=>{
      assert.equal(new URL(endpoint).pathname,'/dailyClubGame');
      assert(!endpoint.includes(token));
      assert.equal(req.credentials,'omit');
      const {data}=JSON.parse(req.body);calls.push(data);
      const result=await responder(data);
      return {ok:!result.error,json:()=>result.error?result:{result}};
    }};
  vm.runInNewContext(src,ctx);
  return {calls,el,links,actions:()=>calls.map(m=>m.action)};
}
async function preview(src){
  const p=page(url,()=>info,new Map(),src);
  await tick();
  assert.deepEqual(p.actions(),['dayInfo'],'preview must never claim');
  assert.equal(p.el('form').hidden,false);
}
(async()=>{
  assert.equal(page('https://example.test/app/day.html#x').calls.length,0);
  await preview(script);
  const mutant=script.replace("action:'dayInfo'","action:'dayAccept'");
  assert.notEqual(mutant,script);
  await assert.rejects(preview(mutant),/preview must never claim/);
  const early=page(url,()=>({...info,state:'early'}));await tick();
  assert.equal(early.el('form').hidden,true);
  await early.el('start').onclick();assert.deepEqual(early.actions(),['dayInfo']);
  const denied=page(url,()=>({error:{status:'PERMISSION_DENIED'}}));
  await tick();
  assert.equal(denied.el('form').hidden,true);assert.match(denied.el('name').textContent,/사용할 수 없는/);
  const store=new Map();
  const p=page(url,r=>r.action==='dayInfo'?info:r.action==='dayAccept'?{...info,state:'accepted'}:{gameId,gameDate:info.date},store);
  await tick();p.el('courts').value='3';
  await Promise.all([p.el('start').onclick(),p.el('start').onclick()]);
  assert.deepEqual(p.actions(),['dayInfo','dayAccept','create']);
  const device=p.calls[0].device;
  assert.match(device,/^[a-f0-9]{64}$/);
  assert.deepEqual(p.calls[1],{action:'dayAccept',passId,clubId,token,device});
  assert.deepEqual(p.calls[2],{action:'create',clubId,courts:3,dayPass:{passId,device}});
  assert.deepEqual(p.links,['https://example.test/app/checkin.html?id='+gameId]);
  assert(!JSON.stringify([...store]).includes(token));
  const again=page(url,()=>({...info,state:'accepted',gameId}),store);
  await tick();assert.equal(again.el('courtLabel').hidden,true);
  await again.el('start').onclick();
  assert.deepEqual(again.actions(),['dayInfo','dayAccept']);
  assert.equal(again.calls[1].device,device);assert.deepEqual(again.links,p.links);
  assert.notEqual(page(url,()=>info).calls[0].device,device);
  console.log('PASS day delegation preview, date, double tap, first browser, no standing account, clean game URL and resume');
})().catch(e=>{console.error(e);process.exitCode=1;});
