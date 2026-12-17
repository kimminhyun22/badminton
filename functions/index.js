'use strict';

const crypto = require('crypto');
const admin = require('firebase-admin');
const {onCall, HttpsError} = require('firebase-functions/v2/https');
const {applyTeamOfficialRequest} = require('./team-official-engine');
const {applyTeamOfficialClaim} = require('./team-official-claim');
const {onSchedule} = require('firebase-functions/v2/scheduler');
const {defineSecret} = require('firebase-functions/params');
const {
  canonicalJson,
  issueOfficialGrant,
  verifyOfficialGrant
} = require('./daily-official-engine');
const {applyCommandTransaction} = require('./daily-official-command');
const {flushPendingArchives} = require('./daily-archive');
const {applyMemberCommandTransaction} = require('./daily-member-command');
const {applyOfficialClaimTransaction} = require('./daily-official-claim');
const {analyzeParticipantImages} = require('./daily-image-import');
const {handle:handleSkillCalibration} = require('./skill-calibration');
const {handle:handleRosterCloud} = require('./roster-cloud');

admin.initializeApp();

const OFFICIAL_GRANT_SECRET = defineSecret('OFFICIAL_GRANT_SECRET');
const REGION = 'us-central1';
const MAX_GRANT_MS = 48 * 60 * 60 * 1000;
const MAX_COMMAND_BYTES = 24 * 1024;
const FUNCTION_OPTIONS = {
  region:REGION,
  secrets:[OFFICIAL_GRANT_SECRET],
  maxInstances:10,
  timeoutSeconds:20,
  memory:'256MiB'
};
const MEMBER_FUNCTION_OPTIONS = {
  region:REGION,
  maxInstances:10,
  timeoutSeconds:20,
  memory:'256MiB'
};
const IMAGE_ANALYSIS_OPTIONS = {
  region:REGION,
  maxInstances:5,
  timeoutSeconds:150,
  memory:'512MiB',
  enforceAppCheck:true
};

exports.clubSkillCalibration = onCall({...MEMBER_FUNCTION_OPTIONS,maxInstances:2},async request=>{
  try{return await handleSkillCalibration(admin.database(),request.data,request.rawRequest.ip);}
  catch(error){throw new HttpsError('failed-precondition',error.message||'미세조정을 처리하지 못했습니다.');}
});

// New club games live outside the legacy public check-in namespace.
// The Firebase callable verifies the Google ID token before building request.auth.
exports.dailyClubGame = onCall({...FUNCTION_OPTIONS,maxInstances:3},async request=>{
  try{
    return await require('./daily-club-game').handle(admin.database(),request.auth,request.data,OFFICIAL_GRANT_SECRET.value());
  }catch(e){
    if(['invalid-argument','failed-precondition','not-found','permission-denied','unauthenticated','aborted','already-exists'].includes(e.code)){
      throw new HttpsError(e.code,e.message);
    }
    throw new HttpsError('unavailable','서버 연결이 지연됩니다. 현재 게임을 확인한 뒤 다시 시도하세요.');
  }
});

exports.clubRosterCloud = onCall({...MEMBER_FUNCTION_OPTIONS,maxInstances:2},async request=>{
  try{return await handleRosterCloud(admin.database(),request.auth,request.data);}
  catch(error){throw new HttpsError(['unauthenticated','permission-denied','aborted','failed-precondition'].includes(error.code)?error.code:'internal',error.message||'명부 서버 연결을 확인해 주세요.');}
});

exports.analyzeDailyParticipantScreenshots = onCall(IMAGE_ANALYSIS_OPTIONS, async request=>{
  if(!request.app)throw new HttpsError('unauthenticated','앱 연결을 다시 확인해 주세요.');
  try{
    const credential=admin.app().options.credential;
    const token=await credential.getAccessToken();
    return await analyzeParticipantImages({
      images:request.data?.images,
      mode:request.data?.mode,
      projectId:process.env.GCLOUD_PROJECT||process.env.GOOGLE_CLOUD_PROJECT||'kokmatch-23b31',
      accessToken:token?.access_token,
      fetchImpl:fetch
    });
  }catch(error){
    console.error('participant screenshot analysis failed',error?.message,error?.status||'',error?.detail||'',error?.diagnostic||'');
    if(String(error?.message||'').startsWith('invalid-')||String(error?.message||'').includes('too-large')){
      throw new HttpsError('invalid-argument','캡처 이미지를 다시 선택해 주세요.');
    }
    if(error?.status===429)throw new HttpsError('resource-exhausted','잠시 후 다시 시도해 주세요.');
    if(['TimeoutError','AbortError'].includes(error?.name))throw new HttpsError('deadline-exceeded','AI 응답이 지연됩니다. 선택한 캡처를 유지한 채 다시 시도해 주세요.');
    if(error?.message==='unreadable-ai-response')throw new HttpsError('data-loss','AI가 명부를 끝까지 읽지 못했습니다. 캡처를 적게 나누어 다시 시도해 주세요.');
    throw new HttpsError('internal','캡처를 분석하지 못했습니다. 잠시 후 다시 시도해 주세요.');
  }
});

function cleanCheckinId(value){
  const id = String(value || '').trim().toUpperCase();
  if(!/^D[A-Z2-9]{7}$/.test(id))throw new HttpsError('invalid-argument', '민턴LIVE 링크를 다시 확인해 주세요.');
  return id;
}

// 팀전 라이브 id — live/<liveId> 경로에 그대로 쓰이므로 문자를 좁힙니다.
function cleanLiveId(value){
  const id = String(value || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  if(!id)throw new HttpsError('invalid-argument', '팀전 링크를 확인하지 못했습니다.');
  return id;
}
function cleanClientId(value){
  const id = String(value || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
  if(id.length < 16)throw new HttpsError('invalid-argument', '임원 기기 연결 정보를 다시 확인해 주세요.');
  return id;
}

function cleanOptionalPlayerId(value){
  const id = String(value || '').trim();
  if(!id)return '';
  if(!/^[a-zA-Z0-9_-]{1,100}$/.test(id))throw new HttpsError('invalid-argument', '선택한 임원 정보를 다시 확인해 주세요.');
  return id;
}

function cleanMemberPlayerId(value){
  const id = String(value || '').trim();
  if(!/^[a-zA-Z0-9_-]{1,100}$/.test(id))throw new HttpsError('invalid-argument', '선택한 선수 정보를 다시 확인해 주세요.');
  return id;
}

function safeOperationId(value){
  const id = String(value || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 100);
  if(id.length < 12)throw new HttpsError('invalid-argument', '운영 명령 번호를 다시 확인해 주세요.');
  return id;
}

function sha256(value){
  return crypto.createHash('sha256').update(String(value || '')).digest('hex');
}

function publicCommand(raw, operationId){
  const command = JSON.parse(JSON.stringify(raw || {}));
  delete command.officialGrantToken;
  command.operationId = operationId;
  command.commandProtocol = 2;
  return command;
}

function publicMemberStatusCommand(raw, operationId){
  const command = raw || {};
  return {
    type:String(command.type || ''),
    operationId,
    commandProtocol:2,
    actorPlayerId:String(command.actorPlayerId || ''),
    playerId:String(command.playerId || ''),
    playerName:String(command.playerName || '').trim().slice(0, 80),
    status:String(command.status || ''),
    expectedStatus:String(command.expectedStatus || ''),
    expectedCurrentMatchId:String(command.expectedCurrentMatchId || ''),
    expectedLastStatusAt:Number(command.expectedLastStatusAt || 0),
    createdAt:Number(command.createdAt || 0),
    expiresAt:Number(command.expiresAt || 0),
    source:'member-checkin-server'
  };
}

function holdReferenceValue(ref){
  return new Promise((resolve,reject)=>{
    let settled=false;
    const onValue=snapshot=>{
      if(settled)return;
      settled=true;
      resolve({snapshot,release:()=>ref.off('value',onValue)});
    };
    const onCancel=error=>{
      if(settled)return;
      settled=true;
      reject(error);
    };
    ref.on('value',onValue,onCancel);
  });
}

/**
 * 존재하는 노드에만 트랜잭션을 겁니다.
 *
 * RTDB 트랜잭션은 **로컬 캐시가 비어 있으면 콜백을 `null` 로 먼저 부릅니다.**
 * 거기서 `return;`(중단) 하면 서버 값으로 다시 부르지 않고 그대로 끝나며,
 * 결과 스냅샷도 비어 있어 **"없는 세션"으로 오인**됩니다. 그래서 값을 먼저
 * 붙잡아 캐시를 채우고, 빈 캐시를 본 경우에는 한 번 더 돌립니다.
 *
 * `exists` 는 payload 모양이 달라서 받습니다 — 민턴LIVE 는 `session` 하위,
 * 팀전은 노드 바로 아래에 대진이 있습니다.
 */
async function runExistingSessionTransaction(ref, update, options={}){
  const exists = typeof options.exists === 'function'
    ? options.exists
    : snapshot => snapshot.child('session').exists();
  for(let attempt=0;attempt<2;attempt+=1){
    const observed=await holdReferenceValue(ref);
    try{
      if(!exists(observed.snapshot))return {missing:true,result:null};
      let sawEmptyCache=false;
      const result=await ref.transaction(current=>{
        if(current==null){sawEmptyCache=true;return;}
        return update(current);
      }, undefined, false);
      if(!sawEmptyCache||result.committed)return {missing:false,result};
    }finally{
      observed.release();
    }
  }
  throw new HttpsError('aborted', '서버 상태를 다시 확인한 뒤 한 번 더 눌러 주세요.');
}
// 팀전 노드는 대진이 바로 아래에 있습니다(민턴LIVE 는 `session` 하위).
const teamSessionExists = snapshot => snapshot.exists() && snapshot.child('matches').exists();

exports.claimDailyOfficialInvite = onCall(FUNCTION_OPTIONS, async request=>{
  const checkinId = cleanCheckinId(request.data?.checkinId);
  const inviteToken = String(request.data?.inviteToken || '');
  const requestedPlayerId = cleanOptionalPlayerId(request.data?.playerId);
  const clientId = cleanClientId(request.data?.clientId);
  if(!requestedPlayerId && inviteToken && !/^[a-f0-9]{48}$/i.test(inviteToken))throw new HttpsError('invalid-argument', '임원 운영 연결을 다시 확인해 주세요.');
  if(!inviteToken && !requestedPlayerId)throw new HttpsError('invalid-argument', '명부에서 임원 본인 이름을 선택해 주세요.');

  const now = Date.now();
  const requestedClaimNonce = crypto.randomBytes(12).toString('hex');
  const ref = admin.database().ref(`live/checkin_${checkinId}`);
  let outcome = null;
  let grantExpiresAt = 0;
  let claimNonce = '';
  let officialPlayerId = '';
  let officialPlayerName = '';
  const transaction = await runExistingSessionTransaction(ref,current=>{
    outcome = applyOfficialClaimTransaction(current, {
      clientId,inviteToken,requestedPlayerId,now,maxGrantMs:MAX_GRANT_MS,claimNonce:requestedClaimNonce
    });
    grantExpiresAt = Number(outcome.grantExpiresAt || 0);
    claimNonce = String(outcome.claimNonce || '');
    officialPlayerId = String(outcome.officialPlayerId || '');
    officialPlayerName = String(outcome.officialPlayerName || '');
    return outcome.action === 'commit' ? outcome.current : undefined;
  });

  if(transaction.missing)throw new HttpsError('not-found', '종료되었거나 아직 게시되지 않은 민턴LIVE입니다.');
  if(!transaction.result.committed)throw new HttpsError(outcome?.failureCode || 'permission-denied', outcome?.failureMessage || '임원 운영 연결을 만들지 못했습니다.');
  const secret = OFFICIAL_GRANT_SECRET.value();
  const grantToken = issueOfficialGrant({
    v:1,sid:checkinId,cid:clientId,iat:now,exp:grantExpiresAt,
    ...(claimNonce?{cn:claimNonce}:{}),
    ...(officialPlayerId?{pid:officialPlayerId}:{})
  }, secret);
  return {ok:true,grantToken,expiresAt:grantExpiresAt,playerId:officialPlayerId,playerName:officialPlayerName};
});

exports.submitDailyOfficialRequest = onCall(FUNCTION_OPTIONS, async request=>{
  const checkinId = cleanCheckinId(request.data?.checkinId);
  const operationId = safeOperationId(request.data?.command?.operationId);
  const grantToken = String(request.data?.grantToken || '');
  const now = Date.now();
  const secret = OFFICIAL_GRANT_SECRET.value();
  const verified = verifyOfficialGrant(grantToken, secret, checkinId, now);
  if(!verified.ok)throw new HttpsError('permission-denied', verified.reason || '임원 운영 연결을 확인하지 못했습니다.');
  const clientId = cleanClientId(verified.payload.cid);
  const grantPlayerId = cleanOptionalPlayerId(verified.payload.pid);
  const grantClaimNonce = String(verified.payload.cn || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
  const storedCommand = publicCommand(request.data?.command, operationId);
  const canonicalCommand = canonicalJson(storedCommand);
  if(Buffer.byteLength(canonicalCommand, 'utf8') > MAX_COMMAND_BYTES){
    throw new HttpsError('invalid-argument', '운영 명령 내용이 너무 큽니다. 화면을 새로 연 뒤 다시 처리해 주세요.');
  }
  const payloadHash = sha256(canonicalCommand);
  const engineCommand = {...storedCommand, officialGrantToken:grantToken};
  const ref = admin.database().ref(`live/checkin_${checkinId}`);
  let failureCode = '';
  let failureMessage = '';
  let terminal = null;

  const transaction = await runExistingSessionTransaction(ref,current=>{
    const outcome = applyCommandTransaction(current, {
      storedCommand,engineCommand,operationId,payloadHash,clientId,grantPlayerId,grantClaimNonce,now,checkinId,grantSecret:secret
    });
    failureCode = outcome.failureCode || '';
    failureMessage = outcome.failureMessage || '';
    terminal = outcome.terminal || null;
    return outcome.action === 'commit' ? outcome.current : undefined;
  });

  if(transaction.missing)throw new HttpsError('not-found', '종료되었거나 아직 게시되지 않은 민턴LIVE입니다.');
  if(!transaction.result.committed && !terminal){
    throw new HttpsError(failureCode || 'aborted', failureMessage || '운영 요청을 처리하지 못했습니다.');
  }
  // 「새 운동일 시작」의 지난 운동 전문은 세션 밖에 적는다 — 세션은 명령마다 통째 트랜잭션이고
  // 회원 전원이 구독하므로 거기 쌓으면 운동 후반에 전송이 먼저 무너진다(2026-09-14 검토 E3).
  try{
    await flushPendingArchives(admin.database(), `checkin_${checkinId}`,
      transaction.result.snapshot.val()?.pendingArchives);
  }catch(error){
    console.error('daily archive pending retry', {checkinId, operationId, code:error.code || 'archive-write-failed'});
  }
  return {ok:terminal?.status==='applied',requestId:operationId,...terminal};
});

exports.submitDailyMemberStatusRequest = onCall(MEMBER_FUNCTION_OPTIONS, async request=>{
  const checkinId = cleanCheckinId(request.data?.checkinId);
  const operationId = safeOperationId(request.data?.command?.operationId);
  const storedCommand = publicMemberStatusCommand(request.data?.command, operationId);
  const playerId = cleanMemberPlayerId(storedCommand.playerId);
  const actorPlayerId = cleanMemberPlayerId(storedCommand.actorPlayerId);
  if(playerId !== actorPlayerId)throw new HttpsError('permission-denied', '본인 상태만 변경할 수 있습니다.');
  const canonicalCommand = canonicalJson(storedCommand);
  if(Buffer.byteLength(canonicalCommand, 'utf8') > MAX_COMMAND_BYTES){
    throw new HttpsError('invalid-argument', '회원 요청 내용이 너무 큽니다. 화면을 새로 연 뒤 다시 처리해 주세요.');
  }
  const payloadHash = sha256(canonicalCommand);
  const now = Date.now();
  const ref = admin.database().ref(`live/checkin_${checkinId}`);
  let failureCode = '';
  let failureMessage = '';
  let terminal = null;

  const transaction = await runExistingSessionTransaction(ref,current=>{
    const outcome = applyMemberCommandTransaction(current, {
      storedCommand,operationId,payloadHash,now,checkinId
    });
    failureCode = outcome.failureCode || '';
    failureMessage = outcome.failureMessage || '';
    terminal = outcome.terminal || null;
    return outcome.action === 'commit' ? outcome.current : undefined;
  });

  if(transaction.missing)throw new HttpsError('not-found', '종료되었거나 아직 게시되지 않은 민턴LIVE입니다.');
  if(!transaction.result.committed){
    if(terminal)return {ok:terminal.status==='applied',requestId:operationId,...terminal};
    throw new HttpsError(failureCode || 'aborted', failureMessage || '회원 요청을 처리하지 못했습니다.');
  }
  return {ok:terminal?.status==='applied',requestId:operationId,...terminal};
});

exports.getDailyOfficialReconcile = onCall(FUNCTION_OPTIONS, async request=>{
  const checkinId = cleanCheckinId(request.data?.checkinId);
  const sinceRevision = Math.max(0, Math.floor(Number(request.data?.sinceRevision || 0)));
  const lastRequestId = String(request.data?.lastRequestId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 100);
  const now = Date.now();
  const secret = OFFICIAL_GRANT_SECRET.value();
  const verified = verifyOfficialGrant(String(request.data?.grantToken || ''), secret, checkinId, now);
  if(!verified.ok)throw new HttpsError('permission-denied', verified.reason || '임원 운영 연결을 확인하지 못했습니다.');
  const clientId = cleanClientId(verified.payload.cid);
  const snapshot = await admin.database().ref(`live/checkin_${checkinId}`).once('value');
  const current = snapshot.val();
  if(!current?.session)throw new HttpsError('not-found', '종료되었거나 아직 게시되지 않은 민턴LIVE입니다.');
  const claim = current.officialClaims?.[clientId];
  if(!claim || now >= Number(claim.expiresAt || 0)){
    throw new HttpsError('permission-denied', '임원 운영 연결 시간이 끝났습니다. 본인 이름을 다시 선택해 주세요.');
  }
  if(claim.inviteHash && claim.inviteHash !== String(current.session.officialInvite?.tokenHash || '')){
    throw new HttpsError('permission-denied', '임원 본인 이름을 다시 선택해 운영 권한을 연결해 주세요.');
  }
  const grantPlayerId = cleanOptionalPlayerId(verified.payload.pid);
  const claimPlayerId = cleanOptionalPlayerId(claim.officialPlayerId);
  if(Boolean(grantPlayerId) !== Boolean(claimPlayerId) || (grantPlayerId && claimPlayerId !== grantPlayerId)){
    throw new HttpsError('permission-denied', '선택한 임원 본인 정보를 다시 확인해 주세요.');
  }
  if(String(verified.payload.cn || '') !== String(claim.claimNonce || '')){
    throw new HttpsError('permission-denied', '운영 권한 연결이 갱신되었습니다. 본인 이름을 다시 선택해 주세요.');
  }
  const serverRevision = Math.max(0, Number(current.session.serverRevision || 0));
  const serverLastRequestId = String(current.session.serverLastRequestId || '');
  const replayLatest = sinceRevision === serverRevision
    && serverLastRequestId
    && lastRequestId !== serverLastRequestId;
  const revisionFloor = replayLatest ? Math.max(0, serverRevision - 1) : sinceRevision;
  const commands = Object.entries(current.requests || {})
    .map(([key,row])=>({key,...row}))
    .filter(row=>row.serverAppliedAt && Number(row.serverRevision || 0) > revisionFloor)
    .sort((a,b)=>Number(a.serverRevision || 0)-Number(b.serverRevision || 0));
  return {ok:true,serverRevision,serverLastRequestId,commands};
});

/* ── 만료 세션 정리 ──────────────────────────────────────────────
   예전에는 클라이언트가 live 전체를 내려받아 청소했습니다. 그러려면 모든 클럽의
   세션을 읽을 수 있어야 해서, 링크를 모르는 사람도 남의 명단을 볼 수 있었습니다.
   청소를 서버로 옮기고 클라이언트의 전체 읽기 경로는 없앴습니다(2026-08-03).
   보관 기간이 지난 세션만 지웁니다. 관리자 화면의 운영 기록은 기기에 따로 있어
   여기서 지워도 영향이 없습니다. */
const LIVE_RETAIN_AFTER_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000;
const LIVE_RETAIN_WITHOUT_EXPIRY_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * 팀전 임원 운영 요청 (운영자 2026-08-13 "임원 운영을 중심으로 서버 동기화").
 * 팀전 라이브는 `live/<liveId>` 에 페이로드가 통째로 들어갑니다(민턴LIVE 처럼
 * `session` 하위가 아님) — 그래서 전용 트랜잭션을 씁니다.
 *
 * 신원은 아직 **이름 기준**입니다: 게시된 임원 명단(officials)에 있는 이름만
 * 통과합니다. 팀전에는 아직 서명된 권한(grant)이 없어, 민턴LIVE 수준의 위조
 * 방지는 다음 단계입니다. 그래도 클라이언트가 대진을 직접 덮어쓰던 것보다는
 * 안전합니다 — 규칙 검사를 화면에서 지울 수 없습니다.
 */
/**
 * 팀전 임원 운영 연결 — 본인 이름을 고르면 서명된 권한을 내줍니다
 * (민턴LIVE `claimDailyOfficialInvite` 와 같은 구조).
 */
exports.claimTeamOfficialInvite = onCall(FUNCTION_OPTIONS, async request=>{
  const liveId = cleanLiveId(request.data?.liveId);
  const clientId = cleanClientId(request.data?.clientId);
  const requestedName = String(request.data?.name || '').slice(0, 40);
  if(!requestedName)throw new HttpsError('invalid-argument', '명단에서 본인 이름을 선택해 주세요.');
  const now = Date.now();
  const claimNonce = crypto.randomBytes(12).toString('hex');
  const ref = admin.database().ref(`live/${liveId}`);
  let outcome = null;

  // 민턴LIVE 와 **같은 헬퍼**를 씁니다 — 직접 트랜잭션을 걸면 빈 캐시 첫 호출에서
  // 중단돼 멀쩡한 팀전이 "없는 팀전"으로 거절됩니다(2026-08-14 실기기에서 재현).
  const transaction = await runExistingSessionTransaction(ref, current=>{
    outcome = applyTeamOfficialClaim(current, {clientId, requestedName, now, maxGrantMs:MAX_GRANT_MS, claimNonce});
    return outcome.action === 'commit' ? outcome.current : undefined;
  }, {exists: teamSessionExists});

  if(transaction.missing)throw new HttpsError('not-found', '종료되었거나 없는 팀전입니다.');
  const result = transaction.result;
  if(!result.committed){
    throw new HttpsError(outcome?.failureCode || 'permission-denied',
      outcome?.failureMessage || '임원 운영 연결을 만들지 못했습니다.');
  }
  const grantToken = issueOfficialGrant({
    v:1, sid:liveId, cid:clientId, nm:String(outcome.officialName || ''),
    cn:String(outcome.claimNonce || ''), iat:now, exp:Number(outcome.grantExpiresAt || 0)
  }, OFFICIAL_GRANT_SECRET.value());
  return {ok:true, grantToken, expiresAt:outcome.grantExpiresAt,
    playerName:outcome.officialName, memberId:outcome.officialMemberId};
});

exports.submitTeamOfficialRequest = onCall(FUNCTION_OPTIONS, async request=>{
  const liveId = cleanLiveId(request.data?.liveId);
  const operationId = safeOperationId(request.data?.command?.operationId);
  const command = request.data?.command || {};
  // 서명된 권한이 있어야 받습니다 — 이름만 실어 보내는 위조를 막습니다.
  const grantToken = String(request.data?.grantToken || '');
  const now0 = Date.now();
  const verified = verifyOfficialGrant(grantToken, OFFICIAL_GRANT_SECRET.value(), liveId, now0);
  if(!verified.ok)throw new HttpsError('permission-denied', verified.reason || '임원 운영 연결을 확인하지 못했습니다.');
  const grantName = String(verified.payload?.nm || '');
  if(!grantName)throw new HttpsError('permission-denied', '임원 본인 이름을 다시 선택해 주세요.');
  const actorName = String(command.actorPlayerName || '');
  const sameName = (a,b)=>String(a).replace(/\s+/g,'').toLowerCase()===String(b).replace(/\s+/g,'').toLowerCase();
  if(!sameName(grantName, actorName)){
    throw new HttpsError('permission-denied', '연결된 임원 본인 이름으로만 처리할 수 있습니다.');
  }
  const canonicalCommand = canonicalJson(command);
  if(Buffer.byteLength(canonicalCommand, 'utf8') > MAX_COMMAND_BYTES){
    throw new HttpsError('invalid-argument', '운영 요청 내용이 너무 큽니다.');
  }
  const now = Date.now();
  const ref = admin.database().ref(`live/${liveId}`);
  let terminal = null;
  let alreadyDone = null;

  const transaction = await runExistingSessionTransaction(ref, current=>{
    // 같은 요청을 두 번 눌러도 한 번만 적용합니다(재시도·중복 탭 대비).
    const prior = current.officialOps && current.officialOps[operationId];
    if(prior){ alreadyDone = prior; return current; }
    const outcome = applyTeamOfficialRequest(current, {...command, operationId}, {now});
    terminal = {status:outcome.status, reason:outcome.reason, result:outcome.result};
    const next = outcome.status === 'applied' ? outcome.session : {...current};
    next.officialOps = {...(current.officialOps || {}), [operationId]:{
      at:now,
      status:outcome.status,
      reason:outcome.reason || '',
      type:String(command.type || ''),
      by:String(command.actorPlayerName || '')
    }};
    return next;
  }, {exists: teamSessionExists});

  if(transaction.missing)throw new HttpsError('not-found', '종료되었거나 없는 팀전입니다.');
  const result = transaction.result;
  if(!result.committed)throw new HttpsError('aborted', '서버 상태를 다시 확인한 뒤 한 번 더 눌러 주세요.');
  if(alreadyDone){
    return {ok:alreadyDone.status === 'applied', requestId:operationId,
      status:alreadyDone.status, reason:alreadyDone.reason || '', repeated:true};
  }
  if(!terminal)throw new HttpsError('aborted', '요청을 처리하지 못했습니다.');
  return {ok:terminal.status === 'applied', requestId:operationId, ...terminal};
});

exports.cleanupExpiredLive = onSchedule({
  region:REGION,
  schedule:'every 6 hours',
  timeoutSeconds:120,
  memory:'256MiB',
  maxInstances:1
}, async ()=>{
  const now = Date.now();
  const snapshot = await admin.database().ref('live').once('value');
  const all = snapshot.val() || {};
  const dead = [];
  for(const id of Object.keys(all)){
    const node = all[id] || {};
    try{
      await flushPendingArchives(admin.database(), id, node.pendingArchives);
    }catch(error){
      console.error('daily archive scheduled retry failed', {id, code:error.code || 'archive-write-failed'});
      continue; // Never expire a session while its previous day still awaits archiving.
    }
    const session = node.session && typeof node.session === 'object' ? node.session : node;
    const expiresAt = Number(session.expiresAt || node.expiresAt || 0);
    const touchedAt = Number(session.updatedAt || node.updatedAt || session.createdAt || node.createdAt || 0);
    const expiredLongEnough = expiresAt > 0 && now - expiresAt > LIVE_RETAIN_AFTER_EXPIRY_MS;
    const staleWithoutExpiry = expiresAt <= 0 && touchedAt > 0 && now - touchedAt > LIVE_RETAIN_WITHOUT_EXPIRY_MS;
    // 만료 시각도 갱신 시각도 없는 노드는 판단 근거가 없으므로 건드리지 않습니다.
    if(expiredLongEnough || staleWithoutExpiry) dead.push(id);
  }
  for(const id of dead){
    await admin.database().ref('live/' + id).remove();
    // 새 운동일 보관 전문(liveArchive/)도 세션과 함께 정리한다
    await admin.database().ref('liveArchive/' + id).remove().catch(()=>{});
  }
  console.info('민턴LIVE 만료 세션 정리', {검사:Object.keys(all).length, 삭제:dead.length});
  const reviews=(await admin.database().ref('skillCalibration').once('value')).val()||{};
  for(const [id,review] of Object.entries(reviews)){
    if(review.expiresAt>0&&review.expiresAt<now-7*86400000)await admin.database().ref('skillCalibration/'+id).remove();
  }
  const reviewLimits=(await admin.database().ref('skillCalibrationLimits').once('value')).val()||{};
  for(const [id,limit] of Object.entries(reviewLimits)){
    if(limit.at>0&&limit.at<now-2*86400000)await admin.database().ref('skillCalibrationLimits/'+id).remove();
  }
});

// A short, read-only draft. The model never receives a grant or a mutation tool.
const MINTON_OPENAI_API_KEY=defineSecret('MINTON_OPENAI_API_KEY');
exports.interpretVoiceDesk=onCall({...FUNCTION_OPTIONS,secrets:[OFFICIAL_GRANT_SECRET,MINTON_OPENAI_API_KEY],maxInstances:3},async request=>{
  try{
    return await require('./voice-proposal').propose(admin.database(),request.auth,request.data,
      OFFICIAL_GRANT_SECRET.value(),MINTON_OPENAI_API_KEY.value());
  }catch(e){
    const safe=['permission-denied','invalid-argument','aborted','deadline-exceeded','resource-exhausted'];
    throw new HttpsError(safe.includes(e?.code)?e.code:'unavailable','음성 지시를 확인하지 못했습니다. 변경된 내용은 없습니다.');
  }
});
