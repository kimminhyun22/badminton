'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const {reserve}=require('../functions/voice-quota');
const now=Date.parse('2027-01-09T10:00:00+09:00');
const day=86400000;
const context={key:'team:ABC234:012345',actor:'가명임원',revision:'상태번호',names:['가명하나','가명둘']};
const ask='가명하나와 가명둘을 같은 편으로 해 줘.';
const blocked=p=>assert.rejects(p,e=>e.code==='resource-exhausted');

// Every transaction starts with a cold null. Simulate Firebase compare /
// retry on races so concurrent calls truly observe stale snapshots.
function database(){
  let state=null,version=0,retries=0;
  return {
    get value(){return structuredClone(state);},get retries(){return retries;},
    ref(key){
      assert.equal(key,'voiceQuotaV1');
      return {async transaction(fn,complete,local){
        assert.equal(local,false);
        let observed=0,current=null;
        while(true){
          const result=fn(current);
          if(result===undefined)return {committed:false};
          await Promise.resolve();
          if(observed===version){
            state=JSON.parse(JSON.stringify(result));version++;
            return {committed:true};
          }
          observed=version;current=structuredClone(state);retries++;
        }
      }};
    }
  };
}

test('same game/revision across devices: one reservation, no plaintext, 10 second window',async()=>{
  const db=database();
  const requests=await Promise.allSettled(Array.from({length:8},(_,i)=>
    reserve(db,{...context,actor:'임원'+i},i%2?ask:ask.normalize('NFD').replace(' ', '  ').replace('.','!'),now)));
  assert.equal(requests.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(requests.filter(x=>x.reason?.code==='resource-exhausted').length,7);
  assert(db.retries>=7);
  const first=db.value;
  assert.equal(first.today,1);
  for(const raw of [context.key,context.actor,context.revision,'가명','임원','같은 편','ABC234'])
    assert(!JSON.stringify(first).includes(raw));
  await blocked(reserve(db,context,ask,now+9999));
  assert.deepEqual(first,db.value);
  await reserve(db,{...context,revision:'상태변경'},ask,now+30);
  await reserve(db,{...context,key:'other'},ask,now+60);
  await reserve(db,context,ask,now+10000);
  assert.equal(db.value.today,4);
  assert.equal(Object.keys(db.value.recent).length,3);
});

test('click burst cap applies within a game and per operator',async()=>{
  const db=database();
  await reserve(db,context,'지시1',now);
  await blocked(reserve(db,context,'지시2',now+999));
  for(let i=2;i<=6;i++)await reserve(db,{...context,actor:'임원'+i},'지시'+i,now+1000);
  await blocked(reserve(db,{...context,actor:'다른임원'},'지시7',now+9999));
  await reserve(db,context,'지시7',now+10000);
  assert.equal(db.value.today,7);
});

test('60 per game across midnight, KST 100/day with 200 across two days, no late date rollback',async()=>{
  const db=database();
  async function fill(key,start,n){
    for(let i=0;i<n;i++)await reserve(db,{...context,key},'지시'+i,start+2000*i);
  }
  const jan30=Date.parse('2027-01-30T23:57:00+09:00'),jan31=jan30+180000,feb1=jan31+day;
  await fill('A',jan30,60);
  await blocked(reserve(db,{...context,key:'A'},'다른 지시',jan30+120000));
  await fill('B',jan30,40);
  await blocked(reserve(db,{...context,key:'C'},'첫 지시',jan31-1));
  assert.equal(db.value.today,100);
  assert.equal(db.value.day,'2027-01-30');
  await blocked(reserve(db,{...context,key:'A'},'다른 지시',jan31));
  await fill('B',jan31,20);
  assert.equal(db.value.day,'2027-01-31');
  assert.equal(db.value.today,20);
  await blocked(reserve(db,{...context,key:'C'},'이전 날짜 지시',jan31-1));
  await blocked(reserve(db,{...context,key:'B'},'다른 지시',jan31+40000));
  await fill('C',jan31,60);
  await fill('D',jan31,19);
  const race=await Promise.allSettled(['E','F'].map(key=>reserve(db,{...context,key},'마지막 지시',jan31+120000)));
  assert.equal(race.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(db.value.month,200);
  await blocked(reserve(db,context,'추가 지시',feb1-1));
  await reserve(db,context,'추가 지시',feb1);
  assert.equal(db.value.month,1);assert.equal(db.value.day,'2027-02-01');
  assert.equal(Object.keys(db.value.recent).length,1);
  await reserve(db,{...context,key:'fresh'},ask,feb1+32*day);
  assert.equal(Object.keys(db.value.games).length,1);
});

test('monthly count still applies below current day limit; same sentence spans midnight',async()=>{
  const db=database();
  for(let i=0;i<999;i++){
    const at=now+Math.floor(i/80)*day+2000*i;
    await reserve(db,{...context,key:'게임'+(i%20)},'말'+i,at);
  }
  assert.equal(db.value.month,999);
  const last=now+12*day+2000000;
  const race=await Promise.allSettled(['A','B'].map(key=>reserve(db,{...context,key},ask,last)));
  assert.equal(race.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(race.filter(x=>x.reason?.code==='resource-exhausted'&&x.reason.message.includes('이번 달')).length,1);
  assert.equal(db.value.today,40);
  await blocked(reserve(db,context,ask,now+13*day));
  assert.equal(db.value.month,1000);
  const next=database(),midnight=Date.parse('2027-02-01T00:00:00+09:00');
  await reserve(next,context,ask,midnight-5000);
  await blocked(reserve(next,context,ask,midnight));
  await reserve(next,context,ask,midnight+5000);
  assert.equal(next.value.month,1);
});

test('abort, unknown commit outcome and malformed counters all fail closed',async()=>{
  for(const transaction of [async()=>{},async()=>({committed:false}),async()=>{throw Error('private');},
    async fn=>({committed:!!fn({day:'2027-01-09',today:NaN,month:1})})]){
    await blocked(reserve({ref:()=>({transaction})},context,ask,now));
  }
  await blocked(reserve(database(),context,' ... ',now));
  await blocked(reserve(database(),{...context,revision:''},ask,now));
});

test('mutation checks catch missing duplicate, global and commit checks',async()=>{
  const src=readFileSync(require.resolve('../functions/voice-quota'),'utf8');
  for(const [fragment,replacement,scenario] of [
    ['if(recent[id])','if(false)',async run=>{
      const db=database();await run(db,context,ask,now);
      await blocked(run(db,{...context,actor:'다른임원'},ask,now+1));
    }],
    ['month>=1000','month>1000',async run=>{
      const db={ref:()=>({transaction:async fn=>({committed:!!fn({day:'2027-01-09',today:1,month:1000,games:{},recent:{}})})})};
      await blocked(run(db,context,ask,now));
    }],
    ['saved?.committed!==true','false',async run=>{
      await blocked(run({ref:()=>({transaction:async()=>({committed:false})})},context,ask,now));
    }]
  ]){
    await scenario(reserve);
    assert(src.includes(fragment));
    const module={exports:{}};
    runInNewContext(src.replace(fragment,replacement),{module,require});
    await assert.rejects(scenario(module.exports.reserve),assert.AssertionError);
  }
});
