'use strict';
const a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const read=p=>fs.readFileSync(p,'utf8');
const index=read('index.html'),team=read('team.html');
for(const page of [team,read('view.html')]){
  a(!/mailto:|invite[.]kakao/.test(page));
  a(page.includes('href="index.html#appVersion" target="_blank" rel="noopener noreferrer"'));
}
const footer=index.match(/<footer class="app-footer">([\s\S]+?)<\/footer>/)[1];
a(footer.includes('id="appVersion"')&&footer.includes('mailto:')&&footer.includes('카카오톡 문의'));
a(team.includes('name="firebase-app-check-site-key" data-source="index.html"'));
const code=read('js/daily-image-import.js');
a(code.includes('ReCaptchaEnterpriseProvider(await appCheckKey())'));
const fn=code.slice(code.indexOf('async function appCheckKey()'),code.indexOf('async function analyzer()'));
const key=index.match(/name="firebase-app-check-site-key" content="([^"]+)"/)[1];
async function resolve(meta,body=index,ok=true){
  let count=0;
  const get=vm.runInNewContext(fn+'appCheckKey',{document:{querySelector:()=>meta},fetch:async(url,opts)=>{
    count++;a.equal(url,'index.html');a.equal(opts.mode,'same-origin');a.equal(opts.redirect,'error');
    return {ok,text:async()=>body};
  }});
  return [(await get())===key,count];
}
(async()=>{
  const meta={dataset:{source:'index.html'}};
  a.deepEqual(await resolve(meta),[true,1]);
  a.deepEqual(await resolve({content:key}),[true,0]);
  for(const bad of [()=>resolve(meta,'<html>'),()=>resolve(meta,index,false),()=>resolve({dataset:{source:'other'}}),()=>resolve(null)]){
    await a.rejects(bad,/보안 설정/);
  }
  console.log('shared contact entry and screenshot App Check settings passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
