'use strict';
const assert=require('assert');
const fs=require('fs');
const path=require('path');
const vm=require('vm');

const root=process.env.DAILY_IMAGE_IMPORT_SOURCE_ROOT
  ?path.resolve(process.env.DAILY_IMAGE_IMPORT_SOURCE_ROOT)
  :path.join(__dirname,'..');
const source=fs.readFileSync(path.join(root,'js/daily-image-import.js'),'utf8');
const index=fs.readFileSync(path.join(root,'index.html'),'utf8');
const daily=fs.readFileSync(path.join(root,'js/daily.js'),'utf8');
const sw=fs.readFileSync(path.join(root,'sw.js'),'utf8');
const sandbox={window:{},document:{getElementById(){return null;}},console,setTimeout,clearTimeout,URL,Image:function(){}};
vm.createContext(sandbox);
vm.runInContext(source,sandbox);
const api=sandbox.window.KokMatchDailyImageImport;
assert(api&&typeof api.resolve==='function','캡처 분석 결과의 확정 규칙을 공개해야 합니다.');

const roster=Array.from({length:16},(_,index)=>({
  memberId:`m${index+1}`,name:`회원${String(index+1).padStart(2,'0')}`,grade:index%3===0?'B':'C',gender:index%2?'여':'남',ageGroup:'40대'
}));
const vote=roster.slice(0,15).map(member=>({name:`${member.name}/90/C`}));
// 겹친 캡처와 같은 중복 이름은 한 명으로 세야 합니다.
vote.push({name:'회원08/78/C'});
const raw={
  voteAttendees:vote,
  // 게스트만 접수한 댓글 작성자는 commentAttendees에 포함하지 않는 것이 AI 계약입니다.
  commentAttendees:[{name:'회원16(경기이사)',arrivalText:'11시 참석'}],
  guests:[
    {name:'게스트가',gender:'남',grade:'A'},
    {name:'게스트나',gender:'남',grade:'B'},
    {name:'게스트다',gender:'여',grade:'C'},
    {name:'게스트가',gender:'남',grade:'A'}
  ],
  lateMentions:[{name:'회원06',arrivalText:'11시쯤 늦게 참석'},{name:'회원16',arrivalText:'11시 참석'}],
  declaredVoteCount:15,
  warnings:[]
};
const result=api.resolve(raw,roster);
assert.strictEqual(result.voteCount,15,'겹친 투표 캡처는 중복을 제거해 15명이어야 합니다.');
assert.strictEqual(result.commentCount,1,'투표 밖 댓글 참석 회원을 별도로 한 명 더해야 합니다.');
assert.strictEqual(result.guests.length,3,'여러 댓글에 반복된 게스트는 한 번만 세야 합니다.');
assert.strictEqual(result.members.length,16,'회원은 투표 15명과 댓글 추가 1명이어야 합니다.');
assert.strictEqual(result.total,19,'최종 등록 후보는 회원 16명과 게스트 3명, 총 19명이어야 합니다.');
assert.strictEqual(result.members.filter(row=>row.arrivalText).length,2,'지각 표시는 참가 집계에서 빼지 않고 상태로 붙여야 합니다.');
assert(result.members.every(row=>row.match),'정확히 일치한 회원은 명부 프로필과 연결되어야 합니다.');
assert.strictEqual(result.guests[0].ageGroup,'40대','게스트 연령 미기재 시 화면에서 확인 가능한 기본값을 제공해야 합니다.');

const wrongRoster=Array.from({length:20},(_,index)=>({name:`다른회원${index+1}`,grade:'C',gender:'남'}));
const misclassified=api.resolve({voteAttendees:vote,guests:[
  {name:'회원16(경기이사)',arrivalText:'11시 참석'},
  {name:'회원08/78/C'},
  {name:'외부게스트',gender:'남',grade:'B'}
]},roster);
assert.strictEqual(misclassified.members.length,16,'댓글을 게스트로 판독해도 명부와 일치하면 회원입니다.');
assert.strictEqual(misclassified.commentCount,1);
assert.strictEqual(misclassified.guests.length,1);
assert.strictEqual(misclassified.total,17,'투표와 게스트 목록에 중복된 회원은 한 번만 등록합니다.');
assert.strictEqual(misclassified.members.find(r=>r.key==='회원16').match.memberId,'m16');
assert.strictEqual(misclassified.members.find(r=>r.key==='회원16').arrivalText,'11시 참석');
const duplicate=api.resolve({guests:[{name:'동명이인'}]},[{name:'동명이인',memberId:'a'},{name:'동명이인',memberId:'b'}]);
assert.strictEqual(duplicate.members.length,0,'동명이인은 임의 회원 연결을 금지합니다.');
assert(duplicate.warnings.some(s=>s.includes('동명이인')));
const conflict=api.resolve({guests:[{name:'회원01',gender:'여'}]},roster);
assert.strictEqual(conflict.members.length,0,'명시 성별이 다르면 동명이인 여부를 먼저 확인합니다.');
assert(conflict.warnings.length);
const profile=api.resolve({guests:[{name:'회원01',gender:'M',grade:'D'}]},roster);
assert.strictEqual(profile.members[0].match.grade,roster[0].grade,'회원 급수는 OCR 값이 아닌 명부를 따릅니다.');
const rankings=api.rankRosters(raw,[
  {id:'wrong',name:'잘못 고른 클럽',members:wrongRoster},
  {id:'right',name:'실제 참가 클럽',members:roster}
]);
assert.strictEqual(rankings[0].id,'right','판독 이름과 가장 많이 일치하는 명부가 첫 후보여야 합니다.');
assert.strictEqual(rankings[0].matched,16,'투표와 댓글 추가 회원을 합쳐 명부 일치 수를 계산해야 합니다.');
assert.strictEqual(rankings[1].matched,0,'잘못 선택한 명부의 우연하지 않은 이름은 일치로 세면 안 됩니다.');
assert.strictEqual(api.recommendRoster(rankings,0).id,'right','일치 수가 충분히 우세하면 잘못 선택한 명부를 자동 보정해야 합니다.');
assert.strictEqual(api.recommendRoster([{index:0,id:'a',matched:8,total:16},{index:1,id:'b',matched:8,total:16}],0),null,
  '명부 일치 수가 동률이면 앱이 임의로 자동 선택하면 안 됩니다.');

const unresolved=api.resolve({...raw,voteAttendees:[...raw.voteAttendees,{name:'잘못읽은이름'}]},roster);
assert(unresolved.members.some(row=>!row.match),'명부에 없는 회원 이름을 자동 확정하면 안 됩니다.');
assert(unresolved.warnings.some(message=>message.includes('투표 화면은 15명')),'투표 머리글과 추출 인원이 다르면 경고해야 합니다.');

assert(index.includes('id="dailyCaptureInput"')&&index.includes('multiple')&&index.includes('KokMatchDailyImageImport.analyze()'),
  '관리자 참가자 모달에 여러 캡처 선택과 분석 입구가 있어야 합니다.');
assert(index.indexOf('id="dailyImportClubTabs"')<index.indexOf('id="dailyImportCapture"'),
  '캡처 등록 전에 비교할 클럽을 먼저 선택할 수 있어야 합니다.');
// Exercise the actual modal entry. The initially selected club can be wrong.
const archived={...roster[0],name:'E2E탈퇴',membershipStatus:'withdrawn'};
const clubs=[{id:'e2e-first',name:'E2E선택클럽',members:[archived,wrongRoster[0]]},
  {id:'e2e-second',name:'E2E다른클럽',members:[archived,roster[0]]}];
let opened;
const captureContext={rosters:{clubs},_dailyImportClubIdx:0,_dailyCanChangeRoster:()=>true,
  window:{KokMatchDailyImageImport:{open:options=>{opened=options;}}}};
vm.runInNewContext(daily.slice(daily.indexOf('function _rsvpClubs('),daily.indexOf('function _rsvpSelectedSource('))+
  daily.slice(daily.indexOf('function dailyOpenImageImport('),daily.indexOf('async function dailyApplyImageImportResult('))+
  'dailyOpenImageImport()',captureContext);
assert.deepStrictEqual(Array.from(opened.roster,m=>m.name),[wrongRoster[0].name]);
assert.deepStrictEqual(Array.from(opened.clubs,c=>[c.id,Array.from(c.members,m=>m.name)]),
  [['e2e-first',[wrongRoster[0].name]],['e2e-second',[roster[0].name]]],
  '분석창은 선택했던 클럽과 다른 클럽의 현재 회원도 비교할 수 있어야 합니다.');
assert(source.includes('잘못 골라도 분석 후 가장 잘 맞는 명부를 찾습니다.'));
assert(source.includes('function confidentRoster(')&&source.includes('daily-capture-roster-match')&&source.includes('setClub(value)'),
  '명확한 최다 일치 명부는 자동 선택하고 애매할 때는 명부별 일치 수를 보고 바꿀 수 있어야 합니다.');
assert(source.includes('clubId:state.clubId,clubName:state.clubName')&&daily.includes('payloadClubIndex>=0'),
  '최종 등록은 최초 선택이 아니라 분석에서 확정한 클럽 명부를 사용해야 합니다.');
assert(index.includes('firebase-app-check-site-key'),'공개 AI 호출은 App Check로 보호해야 합니다.');
assert(source.includes("httpsCallable(functions,'analyzeDailyParticipantScreenshots'")&&!source.includes('GoogleAIBackend'),
  '캡처 분석은 App Check가 적용된 전용 서버 함수로 보내야 합니다.');
assert(source.includes("message.includes('[429')")&&source.includes('오늘 AI 분석 한도를 확인하지 못했습니다.'),
  'AI 한도 오류의 내부 결제 문구를 회원 화면에 그대로 노출하면 안 됩니다.');
assert(index.indexOf('js/daily-image-import.js')<index.indexOf('js/daily.js'),'캡처 모듈은 적용 함수를 부르는 daily.js보다 먼저 로드해야 합니다.');
assert(daily.includes('async function dailyApplyImageImportResult(payload)'),'확정 결과를 기존 참가자 등록 경로에 적용해야 합니다.');
assert(source.includes("status:row.arrivalText?'planned':'wait'")&&daily.includes("raw.status==='planned'?'planned':'wait'"),
  '지각 댓글은 도착 전 상태로 등록해야 합니다.');
assert(sw.includes("'/badminton/js/daily-image-import.js'"),'설치형 앱에서도 캡처 등록 모듈을 캐시해야 합니다.');
assert(!source.includes('localStorage')&&!source.includes('firebase.storage'),'캡처 원본이나 분석 결과를 별도 저장하면 안 됩니다.');

console.log('daily image participant import regression ok');
