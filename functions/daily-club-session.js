'use strict';

// The caller checks the signed-in operator against the club on every transaction.
// This adapter has no database access and never creates a legacy public check-in.
const crypto = require('node:crypto');
const {applyCommandTransaction} = require('./daily-official-command');
const {canonicalJson, issueOfficialGrant, OFFICIAL_OPERATION_TTL_MS} = require('./daily-official-engine');

const gamePattern = /^C[0-9a-f]{32}$/;
const digest = value => crypto.createHash('sha256').update(canonicalJson(value)).digest('hex');
const jsonCopy = value => JSON.parse(JSON.stringify(value));
function fail(message, code = 'invalid-argument'){
  throw Object.assign(new Error(message), {code});
}

// Match _rsvpMemberId for older rosters with no explicit memberId.
function legacyId(club, name){
  const key = club + '|' + name;
  let hash = 2166136261;
  for(let i=0;i<key.length;i++)hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
  return 'm_' + (hash >>> 0).toString(36);
}

function candidates(club){
  if(!club || typeof club.name !== 'string' || !club.name.trim() || !Array.isArray(club.members)){
    fail('운동할 클럽 명부를 확인해 주세요.');
  }
  const title = club.name.trim(), seen = new Set(), rows = [];
  for(const m of club.members){
    if(m?.membershipStatus && m.membershipStatus !== 'active')continue;
    const name = typeof m?.name === 'string' ? m.name.trim() : '';
    if(!name || !['M','F','남','여'].includes(m.gender) || !['S','A','B','C','D','E'].includes(m.grade)
      || !Number.isFinite(m.level) || (m.skillRating != null && !Number.isFinite(m.skillRating))){
      fail('회원 이름과 실력 정보를 확인해 주세요.','failed-precondition');
    }
    const memberId = String(m.memberId || legacyId(title,name));
    if(seen.has(memberId))fail('명부에 중복된 회원 번호가 있습니다.','failed-precondition');
    seen.add(memberId);
    // Explicit projection excludes account, contact, role and assessment metadata.
    rows.push({
      kind:'roster', candidateKey:'roster:'+memberId, memberId, name, club:title,
      grade:m.grade, gender:['F','여'].includes(m.gender)?'F':'M', level:m.level,
      ageGroup:m.ageGroup === '60대' ? '60대+' : String(m.ageGroup || '40대'),
      ...(Number.isFinite(m.skillRating) ? {skillRating:m.skillRating} : {})
    });
  }
  return rows.sort((a,b)=>a.name.localeCompare(b.name,'ko'));
}

function create(club,gameId,now,expiresAt,courts){
  if(typeof gameId!=='string' || !gamePattern.test(gameId) || !Number.isSafeInteger(now) || now<=0
    || !Number.isSafeInteger(expiresAt) || expiresAt<=now)fail('운동 번호와 운영 시간을 확인해 주세요.');
  if(!Number.isInteger(courts) || courts<1 || courts>12)fail('코트 수는 1~12 사이로 정해 주세요.');
  const arrivalCandidates = candidates(club);
  return {
    session:{
      title:club.name.trim(), serverSessionId:gameId, serverRevision:0, commandProtocol:2,
      createdAt:now, updatedAt:now, expiresAt, arrivalClub:club.name.trim(), arrivalCandidates,
      players:[], reservations:[], completedLog:[],
      serverRuntime:{holds:{},nextSeq:1,fourCounts:{},exactCounts:{}},
      capabilities:{
        officialOpsV1:true,officialOpsServerV2:true,officialRosterSetupV1:true,
        officialOperationStartV1:true,officialAutoHandoffV1:true,officialOperationUndoV1:true,
        officialQueueHoldV1:true,officialQueueCardOpsV1:true,officialQueueYieldV1:true,
        officialQueueYieldOneStepV1:true,officialPartnerOpsV1:true,officialArrivalV1:true,
        officialLiveAdditionCancelV1:true,officialPlayerProfileV1:true
      },
      event:{
        courts,operatingCourtIds:Array.from({length:courts},(_,i)=>i+1),pointSystem:25,
        operationStarted:false,operationStartedAt:0,finishMode:false,paused:false,
        active:[],activeCount:0,next:[],expected:[],serverStandby:[],completed:0,
        nextTarget:courts,queuePolicy:{auto:false,official:0,extra:0}
      }
    },
    serverCommands:{},serverOps:{},requests:{},updatedAt:now
  };
}

// An authenticated operator is not necessarily playing. Keep the available actions
// explicit so a new legacy administrator command can never grant roles by default.
const permitted = new Set([
  'roster-setup','operation-start','settings-update','finish-mode',
  'player-arrival','player-add','player-add-cancel','player-unarrive','player-status',
  'player-create','player-remove','player-rename','player-profile',
  'manual-match','court-complete','court-cancel','court-renumber','active-yield','active-replace',
  'queue-enter-free','queue-yield','queue-hold','queue-resume','queue-replace',
  'queue-add','queue-delete','queue-regenerate','partner-reservation','partner-cancel',
  'reservation-promote','court-complete-undo','operation-undo'
].map(type=>'official-'+type));

// Keep the legacy engine's optimistic concurrency checks. Never copy client-supplied
// credentials, server results or processing flags to the shared request ledger.
const listFields = new Set([
  'candidateKeys','playerIds','playerNames','team1Ids','team2Ids',
  'expectedPlayerIds','expectedTeam1Ids','expectedTeam2Ids'
]);
const scalarFields = new Set([
  'type','operationId','createdAt','expiresAt','source','observedUpdatedAt','operation','token',
  'playerId','playerName','candidateKey','memberId','name','grade','gender','level','ageGroup',
  'isGuest','status','allowFreeMove','allowSwap','court','courts','pointSystem','finishMode',
  'matchId','newMatchId','inPlayerId','outPlayerId','queueId','reservationId','reservationLabel',
  'targetQueueIndex','transition','expectedAutoHandoffAt','expectedCourt','expectedCourts',
  'expectedCueState','expectedCurrentMatchId','expectedGames','expectedGender','expectedGrade',
  'expectedHoldId','expectedInMatchId','expectedLastStatusAt','expectedLiveAddedAt',
  'expectedLiveAddedOperationId','expectedName','expectedPointSystem','expectedQueueIndex',
  'expectedStartedAt','expectedStatus','expectedTargetCourt','pairGames'
]);

function validatedCommand(raw,actor,gameId){
  if(!raw || !permitted.has(raw.type))fail('이 운동에서 사용할 수 없는 명령입니다.','permission-denied');
  if(typeof raw.operationId !== 'string' || !/^[A-Za-z0-9_-]{12,100}$/.test(raw.operationId)
    || Buffer.byteLength(JSON.stringify(raw))>24*1024)fail('운영 요청 번호와 내용을 확인해 주세요.');
  if((raw.actorPlayerId !== undefined && raw.actorPlayerId !== actor.id)
    || raw.isClubOfficial || raw.isTemporaryOfficial || raw.adminClaim || raw.officialGrantToken){
    fail('운영자 자격은 요청에서 변경할 수 없습니다.','permission-denied');
  }
  for(const key of ['gameId','checkinId','serverSessionId']){
    if(raw[key] !== undefined && raw[key] !== gameId)fail('다른 운동에서 보낸 요청입니다.','failed-precondition');
  }
  const cmd = {};
  for(const [key,value] of Object.entries(raw)){
    if(listFields.has(key)){
      if(!Array.isArray(value) || value.some(x=>typeof x!=='string'))fail('선수 선택을 다시 확인해 주세요.');
    }else if(!scalarFields.has(key))continue;
    else if(value != null && !['string','boolean','number'].includes(typeof value))fail('운영 요청 형식을 확인해 주세요.');
    cmd[key]=value;
  }
  for(const key of ['createdAt','expiresAt']){
    if(cmd[key]!=null && !Number.isSafeInteger(cmd[key]))fail('요청 시간을 확인해 주세요.');
  }
  for(const key of ['matchId','newMatchId','queueId']){
    if(cmd[key]!=null && (typeof cmd[key]!=='string' || !/^[a-zA-Z0-9_-]{1,160}$/.test(cmd[key]))){
      fail('대진 번호를 확인해 주세요.');
    }
  }
  if(['official-player-create','official-player-add'].includes(cmd.type)
    && (typeof cmd.playerId!=='string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(cmd.playerId)
      || cmd.playerId.startsWith('op_') || Object.hasOwn(Object.prototype,cmd.playerId))){
    fail('선수 번호를 확인해 주세요.');
  }
  // A manual addition cannot claim a roster identity. A rename also updates
  // relationship maps, whose keys must be valid in Realtime Database.
  if(cmd.type==='official-player-create')delete cmd.memberId;
  if(cmd.type==='official-player-rename' && /[.#$\[\]\/\x00-\x1f\x7f]/.test(cmd.name)){
    fail('선수 이름의 특수 문자를 확인해 주세요.');
  }
  return {...cmd,commandProtocol:2,actorPlayerId:actor.id};
}

function command(root,{actor,command:raw,secret,now}={}){
  const session = root?.session, gameId = session?.serverSessionId;
  if(typeof gameId!=='string' || !gamePattern.test(gameId) || !Number.isSafeInteger(now) || !(session.expiresAt>now)){
    fail('종료되었거나 사용할 수 없는 운동입니다.','failed-precondition');
  }
  if(!secret || typeof actor?.id!=='string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(actor.id) || typeof actor.name!=='string' || !actor.name.trim()){
    fail('운영자를 다시 확인해 주세요.','permission-denied');
  }
  const cmd = validatedCommand(raw,actor,gameId);
  const requestId = cmd.operationId;
  // Namespace both keys because the legacy engine uses them as database paths.
  const operationId = 'club_'+digest([gameId,actor.id,requestId]).slice(0,40);
  const payloadHash = digest(cmd);
  if(cmd.token)cmd.token='undo_'+digest([gameId,actor.id,cmd.token]).slice(0,40);
  const createdAt = cmd.createdAt ?? now;
  const storedCommand = {...cmd,operationId,actorPlayerName:actor.name.trim(),createdAt,
    expiresAt:cmd.expiresAt ?? (createdAt+OFFICIAL_OPERATION_TTL_MS)};
  if(cmd.type==='official-operation-start' && !root.serverCommands?.[operationId]){
    const present = (session.players||[]).filter(p=>!p.registrationCancelled && ['wait','playing','rest'].includes(p.status));
    if(present.length<4)fail('현장 참가 4명부터 게시할 수 있습니다.','failed-precondition');
  }

  // The application has already authenticated this operator. The existing engine
  // receives its non-playing admin context for this call only, never an invite.
  const current = jsonCopy(root);
  const clientId=actor.id, exp=Math.min(now+60_000,session.expiresAt);
  current.officialClaims = {[clientId]:{clientId,claimMode:'invite',expiresAt:exp}};
  const officialGrantToken = issueOfficialGrant({v:1,sid:gameId,cid:clientId,iat:now,exp},secret);
  const outcome = applyCommandTransaction(current,{
    storedCommand,engineCommand:{...storedCommand,officialGrantToken},operationId,payloadHash,
    clientId,grantPlayerId:'',grantClaimNonce:'',now,checkinId:gameId,grantSecret:secret
  });
  if(outcome.action==='abort')fail(outcome.failureMessage,outcome.failureCode);
  delete current.officialClaims;
  // The public engine extends a standing link by 30 days when play starts.
  // A protected game instead ends at the server-selected deadline.
  current.session.expiresAt=session.expiresAt;
  const terminal = outcome.terminal;
  if(terminal.serverResult?.operationStart)terminal.serverResult.operationStart.expiresAt=session.expiresAt;
  const receipt = {...terminal,requestId,ok:terminal.status==='applied',reason:terminal.reason||''};
  return jsonCopy({root:current,receipt});
}

module.exports={create,command};
