'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../js/court-call.js'),'utf8');
const {pack:demo}=require('../audio/voice-demo.json');
const rate=14700;
function load(script){
  const module={exports:{}};
  vm.runInNewContext(script,{module,Blob,atob});
  const {parsePack,mix}=module.exports;
  const pack=parsePack(demo);
  return (rows,ctx)=>mix(pack,rows,ctx);
}
const context={createBuffer(channels,length,sampleRate){
  assert.equal(channels,1);assert.equal(sampleRate,rate);
  const samples=new Float32Array(length);
  return {length,sampleRate,getChannelData(i){assert.equal(i,0);return samples;}};
}};
const pcm=clip=>Buffer.from(clip,'base64').subarray(44);
const rows=demo.phrases.map(({court,t1,t2})=>({court,t1,t2}));
const original=demo.phrases.map(({clip})=>[pcm(clip)]);
const swapped=rows.map((m,i)=>({...m,t1:[m.t1[0],rows[1-i].t1[1]]}));
const replacements=swapped.map(({court,t1:[a,b],t2:[c,d]})=>[
  pcm(demo.courts[court]),.60,pcm(demo.players[a]),.38,pcm(demo.players[b]),
  .75,pcm(demo.players[c]),.38,pcm(demo.players[d])
]);

// Build the reference timeline from the demo recordings, independently of the mixer.
// Each tap produces one pass per court, including a manual replay.
function timeline(groups){
  const result=[];
  const silence=seconds=>result.push({frames:Math.round(seconds*rate)});
  groups.forEach((parts,i)=>{
    if(i)silence(1.25);
    for(const part of parts){
      if(typeof part==='number')silence(part);
      else result.push({frames:part.length/2,part});
    }
  });
  silence(.30);
  return result;
}
async function check(mix,input,groups){
  const blob=mix(input);
  assert.equal(blob.type,'audio/wav');
  const wav=Buffer.from(await blob.arrayBuffer()),body=wav.subarray(44);
  assert.equal(wav.toString('ascii',0,4),'RIFF');assert.equal(wav.toString('ascii',8,12),'WAVE');
  assert.equal(wav.readUInt32LE(4),wav.length-8);assert.equal(wav.readUInt32LE(40),body.length);
  assert.equal(wav.readUInt16LE(22),1);assert.equal(wav.readUInt32LE(24),rate);
  assert.equal(wav.readUInt16LE(34),16);
  const plan=timeline(groups),length=plan.reduce((n,block)=>n+block.frames,0);
  assert.equal(body.length/2,length,'unexpected pass duration or silence');
  let offset=0;
  for(const {frames,part} of plan){
    const slice=body.subarray(offset,offset+frames*2);
    if(!part)assert(!slice.some(Boolean),'audio in a reserved gap');
    else assert(slice.equals(part),'first pass differs from original recording');
    offset+=frames*2;
  }
  const buffer=mix(input,context),samples=buffer.getChannelData(0);
  assert.equal(buffer.length,length);
  for(let i=0;i<length;i++)assert.equal(samples[i],body.readInt16LE(2*i)/32768,'AudioBuffer differs from WAV');
}
test('one pass per tap, with original samples, 1.25s court gaps and a single 0.30s tail',async()=>{
  const mix=load(source);
  for(let tap=0;tap<2;tap++)await check(mix,rows[0],[original[0]]);
  await check(mix,rows,original);
});
test('substitution rebuilds a single pass from the new players and restoring the lineup restores the full takes',async()=>{
  const mix=load(source);
  await check(mix,rows,original);
  await check(mix,swapped,replacements);
  assert.equal(mix({...swapped[0],t1:['미등록',swapped[0].t1[1]]}),undefined);
  await check(mix,rows,original);
});
test('the demo detects a duplicate, a missing pass, wrong gaps, damaged PCM and a silent tablet buffer',async()=>{
  for(const [before,after,reason] of [
    ['chunks.push(gap(.30))','chunks.push(...chunks,gap(.30))',/unexpected pass duration/],
    ['chunks.push(gap(.30))','chunks.splice(0,1);chunks.push(gap(.30))',/unexpected pass duration/],
    ['chunks.push(gap(.30))','chunks[0][0]^=1;chunks.push(gap(.30))',/first pass differs/],
    ['gap(.30)','gap(.6)',/unexpected pass duration/],
    ['gap(1.25)','gap(.5)',/unexpected pass duration/],
    ['view.getInt16(i,true)/32768','0',/AudioBuffer differs/]
  ]){
    const mutant=source.replace(before,after);
    assert.notEqual(mutant,source,before);
    await assert.rejects(check(load(mutant),rows,original),{name:'AssertionError',message:reason});
  }
});
