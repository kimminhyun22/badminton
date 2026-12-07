'use strict';
const assert = require('node:assert/strict');
const {analyzeParticipantImages} = require('../functions/daily-image-import');
const {merge} = require('../js/roster-image-import');
const {compare} = require('../js/roster-capture-review');

async function read(mode, result) {
  return analyzeParticipantImages({
    mode,projectId:'e2e-fixture',accessToken:'fixture',
    images:[{mimeType:'image/png',data:'YWJj'}],
    fetchImpl:async()=>({ok:true,json:async()=>({candidates:[{content:{parts:[{text:JSON.stringify(result)}]}}]})})
  });
}

(async()=>{
  const club = {id:'e2e',members:[{memberId:'e2e-1',name:'E2E봄',grade:'D',gender:'여',ageGroup:'40대'}]};
  const raw = {name:'E2E봄',membershipStatus:'withdrawn',isClubOfficial:true,skillRating:10};
  for(const evidence of ['E2E봄 / 탈퇴','E2E봄(탈퇴 회원)','E2E봄 · 탈퇴 완료','E2E봄 탈퇴함']) {
    const output = await read('roster',{members:[{...raw,sourceText:evidence}]});
    assert.equal(output.members[0].membershipStatus,'withdrawn');
    assert(!('isClubOfficial' in output.members[0]) && !('skillRating' in output.members[0]));
    assert.equal(compare(club,merge([],output)).items[0].kind,'departure','explicit status can be reviewed even from a partial capture');
  }
  for(const evidence of ['', 'E2E여름 / 탈퇴','E2E봄날 / 탈퇴','E2E봄\n탈퇴','E2E봄 탈퇴 예정','E2E봄 탈퇴 취소','E2E봄 탈퇴 신청']) {
    const output = await read('roster',{members:[{...raw,sourceText:evidence}]});
    assert(!output.members[0].membershipStatus,'unconfirmed withdrawal evidence: '+evidence);
    assert(output.warnings?.length,'status ambiguity should reach the review UI');
    assert.equal(output.members[0].membershipStatusUnclear,true);
    const unresolved = merge([],output);
    assert.equal(compare({id:'e2e-empty',members:[]},unresolved).items[0].kind,'review','uncertain status must not create a member');
    const inactive = {...club,members:[{...club.members[0],membershipStatus:'withdrawn'}]};
    assert.equal(compare(inactive,unresolved).items[0].kind,'review','uncertain status must not restore a departed member');
    const direct = compare(club,[{...raw,sources:[evidence],conflicts:[]}]);
    assert.equal(direct.items[0].kind,'review','client cannot act on invalid withdrawal evidence: '+evidence);
  }
  const unmarked = await read('roster',{members:[{name:'E2E봄',sourceText:'E2E봄 / 탈퇴'}]});
  assert(!unmarked.members[0].membershipStatus);
  assert.equal(unmarked.members[0].membershipStatusUnclear,true,'unstructured status is reserved for human review');
  const participants = {participants:[{name:'E2E봄',attending:true}],warnings:[]};
  assert.deepEqual(await read('participants',participants),participants);
  console.log('PASS roster OCR -> draft -> reconciliation status evidence, role/score isolation, participant mode');
})().catch(error=>{console.error(error);process.exitCode=1;});
