'use strict';

const lineupHistory = require('./daily-lineup-history');

const {applyOfficialRequest, pruneCommandLedger} = require('./daily-official-engine');

function applyCommandTransaction(current, input){
  const {
    storedCommand,
    engineCommand,
    operationId,
    payloadHash,
    clientId,
    grantPlayerId,
    grantClaimNonce,
    now,
    checkinId,
    grantSecret
  } = input;
  if(!current?.session){
    return {action:'abort',failureCode:'not-found',failureMessage:'종료되었거나 아직 게시되지 않은 민턴LIVE입니다.'};
  }
  const claim = current.officialClaims?.[clientId];
  if(!claim || now >= Number(claim.expiresAt || 0)){
    return {action:'abort',failureCode:'permission-denied',failureMessage:'임원 운영 연결 시간이 끝났습니다. 본인 이름을 다시 선택해 주세요.'};
  }
  const currentInviteHash=String(current.session.officialInvite?.tokenHash || '');
  if(claim.inviteHash && claim.inviteHash !== currentInviteHash){
    return {action:'abort',failureCode:'permission-denied',failureMessage:'임원 본인 이름을 다시 선택해 운영 권한을 연결해 주세요.'};
  }
  const claimPlayerId=String(claim.officialPlayerId || '');
  const signedPlayerId=String(grantPlayerId || '');
  if(Boolean(claimPlayerId) !== Boolean(signedPlayerId) || (signedPlayerId && claimPlayerId !== signedPlayerId)){
    return {action:'abort',failureCode:'permission-denied',failureMessage:'선택한 임원 본인 정보를 다시 확인해 주세요.'};
  }
  if(signedPlayerId && String(storedCommand.actorPlayerId || '') !== signedPlayerId){
    return {action:'abort',failureCode:'permission-denied',failureMessage:'운영 권한은 선택한 임원 본인만 사용할 수 있습니다.'};
  }
  if(signedPlayerId){
    const currentActor = (current.session.players || []).find(player=>String(player?.id || '') === signedPlayerId);
    const currentStatus = String(currentActor?.status || '');
    const rosterSetupBeforeStart = String(storedCommand?.type || '') === 'official-roster-setup'
      && current.session.event?.operationStarted === false
      && currentActor?.isClubOfficial
      && ['invited','planned'].includes(currentStatus);
    if(!currentActor
      || (!currentActor.isClubOfficial && !currentActor.isTemporaryOfficial)
      // 「새 운동일 시작」만 상태 게이트를 비켜 간다 — 지난주 「종료」로 남은 임원이 이번 주에
      // 세션을 굴려야 한다. 엔진(applyOfficialRequest)이 클럽 임원 한정·4시간·진행 코트 0 을 다시 검사한다.
      // 이 래퍼 게이트를 놓쳐 엔진 예외만 두었다가 실제 경로에서 막혔다(2026-09-14 설계 검토).
      || (String(storedCommand?.type || '') !== 'official-session-rollover' && !rosterSetupBeforeStart && ['invited','planned','done'].includes(currentStatus))){
      return {action:'abort',failureCode:'permission-denied',failureMessage:'현장 참가 중인 임원 또는 운영진만 운영 지원을 사용할 수 있습니다.'};
    }
  }
  const claimNonce=String(claim.claimNonce || '');
  const signedClaimNonce=String(grantClaimNonce || '');
  if(claimNonce !== signedClaimNonce){
    return {action:'abort',failureCode:'permission-denied',failureMessage:'운영 권한 연결이 갱신되었습니다. 본인 이름을 다시 선택해 주세요.'};
  }
  current.serverCommands = current.serverCommands || {};
  const previous = current.serverCommands[operationId];
  if(previous){
    if(previous.payloadHash !== payloadHash){
      return {action:'abort',failureCode:'already-exists',failureMessage:'같은 운영 명령 번호에 다른 내용이 들어와 차단했습니다.'};
    }
    return {action:'duplicate',terminal:previous};
  }

  const applied = applyOfficialRequest(lineupHistory.transactionSession(current), engineCommand, {
    now,
    requestId:operationId,
    checkinId,
    grantSecret,
    adminClaim:!signedPlayerId && claim.claimMode === 'invite',
    serverOps:current.serverOps || {}
  });
  if(applied.status === 'skipped'){
    return {action:'abort',failureCode:'failed-precondition',failureMessage:'서버 운영 준비 상태를 다시 확인해 주세요.'};
  }

  const requestRow = {...storedCommand,createdByClientId:clientId};
  current.requests = current.requests || {};
  current.serverOps = applied.serverOps || current.serverOps || {};
  let terminal;
  if(applied.status === 'rejected'){
    requestRow.serverRejectedAt = now;
    requestRow.serverReason = applied.reason || '현재 상태에서 처리할 수 없습니다.';
    requestRow.serverProcessedBy = 'cloud-function-v2';
    current.requests[operationId] = requestRow;
    terminal = current.serverCommands[operationId] = {
      status:'rejected',payloadHash,reason:requestRow.serverReason,
      observedRevision:Number(current.session.serverRevision || 0),
      resultRevision:Number(current.session.serverRevision || 0),createdAt:now
    };
  }else{
    lineupHistory.commitSession(current, applied.session);
    const serverResult=applied.result&&typeof applied.result==='object'?applied.result:null;
    const temporaryOfficial=serverResult?.temporaryOfficial;
    if(temporaryOfficial && temporaryOfficial.enabled === false){
      const revokedPlayerId=String(temporaryOfficial.playerId || '');
      Object.keys(current.officialClaims || {}).forEach(key=>{
        if(String(current.officialClaims[key]?.officialPlayerId || '') === revokedPlayerId){
          delete current.officialClaims[key];
        }
      });
    }
    const cancelledPlayerId=String(serverResult?.playerAddCancel?.playerId || '');
    if(cancelledPlayerId){
      Object.keys(current.officialClaims || {}).forEach(key=>{
        if(String(current.officialClaims[key]?.officialPlayerId || '') === cancelledPlayerId){
          delete current.officialClaims[key];
        }
      });
    }
    requestRow.serverAppliedAt = now;
    requestRow.serverRevision = applied.revision || 0;
    requestRow.serverProcessedBy = 'cloud-function-v2';
    requestRow.serverReconcilePending = true;
    if(serverResult)requestRow.serverResult=serverResult;
    current.requests[operationId] = requestRow;
    terminal = current.serverCommands[operationId] = {
      status:'applied',payloadHash,observedRevision:Number(applied.revision || 1)-1,
      resultRevision:Number(applied.revision || 0),createdAt:now,
      ...(serverResult?{serverResult}:{})
    };
    current.updatedAt = now;
    if(applied.archiveEntry){
      // Persist with the rollover itself so a terminated callable cannot lose the old day.
      current.pendingArchives = current.pendingArchives || {};
      current.pendingArchives[operationId] = applied.archiveEntry;
    }
  }
  pruneCommandLedger(current, now);
  // 새 운동일 보관 전문은 세션 밖에 적는다(콜러블이 받아 liveArchive/ 로) — 요청 행에는 싣지 않는다.
  return {action:'commit',current,terminal,archiveEntry:applied?.archiveEntry || null};
}

module.exports = {applyCommandTransaction};
