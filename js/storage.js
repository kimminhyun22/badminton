const FB_CONFIG = {
  apiKey: "AIzaSyAo2AfN_ekzelCe17x1s6CVqCet0Hsq4II",
  authDomain: "kokmatch-23b31.firebaseapp.com",
  databaseURL: "https://kokmatch-23b31-default-rtdb.firebaseio.com",
  projectId: "kokmatch-23b31",
  storageBucket: "kokmatch-23b31.firebasestorage.app",
  messagingSenderId: "57349245242",
  appId: "1:57349245242:web:6c0ac6f4cc131b44192803"
};
window.KokMatchFirebaseConfig = Object.freeze({...FB_CONFIG});

let _fbApp = null;
let _fbDb = null;

function _fbInit(){
  if(_fbApp) return true;
  try{
    if(typeof firebase === 'undefined') return false;
    _fbApp = firebase.initializeApp(FB_CONFIG);
    _fbDb = firebase.database();
    return true;
  }catch(e){
    console.warn('Firebase init 실패', e);
    return false;
  }
}

window.KokMatchStorage = {
  getJson(key, fallback = null){
    try{
      const raw = localStorage.getItem(key);
      return raw == null ? fallback : JSON.parse(raw);
    }catch(e){ return fallback; }
  },
  setJson(key, value){
    try{ localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch(e){ return false; }
  },
  getText(key, fallback = ''){
    try{
      const raw = localStorage.getItem(key);
      return raw == null ? fallback : raw;
    }catch(e){ return fallback; }
  },
  setText(key, value){
    try{ localStorage.setItem(key, String(value)); return true; }
    catch(e){ return false; }
  },
  remove(key){
    try{ localStorage.removeItem(key); return true; }
    catch(e){ return false; }
  },
  appVersion(){
    const meta = document.querySelector('meta[name="app-version"]');
    return meta ? meta.content : '';
  }
};

const LIVE_ROSTER_BRIDGE_VERSION = 1;
// Store the adjusted numeric level once; all engines already consume level.
function rosterSkillStep(value){
  const n=Number(value);
  return Number.isInteger(n)&&n>=-4&&n<=4?n:0;
}
function rosterSkillLevel(member){
  if(Number.isFinite(member.skillRating))return member.skillRating+(["여","F"].includes(member.gender)?.5:0)-({"20대":0,"30대":-.2,"40대":-.5,"50대":-1.2,"60대+":-2}[member.ageGroup||"40대"]||0);
  const base=gradeToLevel(member.grade||'C',member.gender||'남');
  return Math.round(((base??(Number(member.level)||1))+rosterSkillStep(member.skillStep)*0.2)*10)/10;
}
function setMemberRatingDisplay(member){
  const input=document.getElementById('memberSkill');
  if(!input)return;
  const learned=Number.isFinite(member?.skillRating);
  input.disabled=learned;
  let note=document.getElementById('memberRatingNote');
  if(!note){note=document.createElement('p');note.id='memberRatingNote';input.after(note);}
  note.hidden=!learned;
  note.textContent=learned?'밸런스게임 실력 '+(member.skillRating+5).toFixed(2)+'점 · 추가 비교로 갱신합니다. 성별·연령 변경은 점수에 영향을 주지 않습니다.':'';
}
function selectMemberSkill(value){
  const el=document.getElementById('memberSkill');
  if(el)el.value=String(rosterSkillStep(value));
}

const LIVE_ROSTER_BRIDGE_KEYS = Object.freeze({
  daily:'kokmatch_live_roster_daily_v1',
  team:'kokmatch_live_roster_team_v1',
  shared:'kokmatch_live_roster_shared_v1'
});
const LIVE_ROSTER_STATE_KEYS = Object.freeze({
  daily:'kokmatch_daily_v1',
  team:'badminton_team_bracket_v7'
});

function _liveRosterBridgeMode(mode){
  return mode === 'team' ? 'team' : mode === 'daily' ? 'daily' : '';
}

function _liveRosterBridgeProfile(raw){
  if(!raw || typeof raw !== 'object')return null;
  const name = String(raw.name || '').trim();
  if(!name)return null;
  const gender = raw.gender === 'F' || raw.gender === '여' ? '여' : '남';
  const grade = String(raw.grade || '').trim().toUpperCase();
  const level = Number(raw.level);
  return {
    memberId:String(raw.memberId || '').trim(),
    name,
    grade,
    ...(Number.isFinite(raw.skillRating)?{skillRating:raw.skillRating}:{}),level:Number.isFinite(level) ? level : 0,
    gender,
    ageGroup:String(raw.ageGroup || '40대'),
    ...(raw.clubId?{clubId:String(raw.clubId)}:{}),club:String(raw.club || ''),
    isGuest:!!raw.isGuest,
    isClubOfficial:!!raw.isClubOfficial
  };
}

function _liveRosterBridgePlayers(rows){
  const seen = new Set();
  const players = [];
  (Array.isArray(rows) ? rows : []).forEach(raw=>{
    const player = _liveRosterBridgeProfile(raw);
    if(!player)return;
    const key = player.name.replace(/\s+/g,'').toLocaleLowerCase('ko-KR');
    if(seen.has(key))return;
    seen.add(key);
    players.push(player);
  });
  return players;
}

function _liveRosterBridgeRead(key){
  try{
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  }catch(e){
    return null;
  }
}

function _liveRosterBridgeLegacy(mode){
  const state = _liveRosterBridgeRead(LIVE_ROSTER_STATE_KEYS[mode]);
  if(!state || typeof state !== 'object')return null;
  if(mode === 'daily' && state.mode && state.mode !== 'daily' && state.appMode !== 'dailyLive')return null;
  if(mode === 'team' && state.mode && state.mode !== 'team' && state.appMode !== 'teamLive')return null;
  const rows = mode === 'daily'
    ? state.players
    : (state.directPlayers && state.directPlayers.length ? state.directPlayers : state.participants);
  if(!Array.isArray(rows))return null;
  return {
    version:LIVE_ROSTER_BRIDGE_VERSION,
    mode,
    savedAt:Math.max(0,Number(state.savedAt || 0)),
    players:_liveRosterBridgePlayers(rows),
    source:'state'
  };
}

function _liveRosterClubMember(clubs,player,selectedClubId='',memberIdOf){
  if(!player||player.isGuest)return null;
  let scope=Array.isArray(clubs)?clubs:[];
  if(player.clubId)scope=scope.filter(c=>c.id===player.clubId);
  else if(player.club){scope=scope.filter(c=>c.name===player.club);if(scope.length!==1)return null;}
  else if(selectedClubId)scope=scope.filter(c=>c.id===selectedClubId);
  const rows=scope.flatMap(club=>(club.members||[]).filter(m=>m?.name).map(m=>{
    const profile={...m,club:club.name||m.club||'',...(club.id?{clubId:club.id}:{})};
    profile.memberId=m.memberId||(memberIdOf?memberIdOf(profile):'');return profile;
  }));
  const ids=player.memberId?rows.filter(m=>m.memberId===player.memberId):[];
  if(ids.length===1)return ids[0];
  if(ids.length>1)return null;
  // A missing source member never falls back into another club by name.
  if(player.memberId&&!player.club&&!player.clubId&&!selectedClubId)return null;
  const key=n=>String(n||'').replace(/\s+/g,'').toLowerCase();
  const named=rows.filter(m=>key(m.name)===key(player.name));
  return named.length===1?named[0]:null;
}

window.KokMatchRosterBridge = Object.freeze({
  resolveMember:_liveRosterClubMember,
  preferredClubIndex(clubs,players,{clubName='',clubId=''}={}){
    const list=Array.isArray(clubs)?clubs:[];
    const byName=name=>name?list.findIndex(c=>String(c.name||'').trim()===String(name).trim()):-1;
    const session=byName(clubName);
    if(session>=0)return session;
    // 명단 이동·재실행 뒤에도 등록된 회원의 소속을 따른다. 게스트 소속은 기준으로 삼지 않는다.
    for(const player of players||[]){
      if(!player||player.isGuest||player.registrationCancelled)continue;
      const index=byName(player.club);
      if(index>=0)return index;
    }
    const saved=clubId?list.findIndex(c=>c.id===clubId):-1;
    if(saved>=0)return saved;
    return list.findIndex(c=>(c.members||[]).some(m=>m&&m.membershipStatus!=='withdrawn'));
  },
  version:LIVE_ROSTER_BRIDGE_VERSION,
  keys:LIVE_ROSTER_BRIDGE_KEYS,
  normalizePlayer:_liveRosterBridgeProfile,
  normalizePlayers:_liveRosterBridgePlayers,
  save(mode, rows){
    mode = _liveRosterBridgeMode(mode);
    if(!mode)return null;
    const snapshot = {
      version:LIVE_ROSTER_BRIDGE_VERSION,
      mode,
      savedAt:Date.now(),
      players:_liveRosterBridgePlayers(rows),
      source:'snapshot'
    };
    try{
      localStorage.setItem(LIVE_ROSTER_BRIDGE_KEYS[mode], JSON.stringify(snapshot));
      return snapshot;
    }catch(e){
      return null;
    }
  },
  clear(mode){
    return this.save(mode, []);
  },
  handoff(source, rows){
    source = _liveRosterBridgeMode(source);
    if(!source)return null;
    const snapshot = {
      version:LIVE_ROSTER_BRIDGE_VERSION,
      mode:'shared',
      source,
      savedAt:Date.now(),
      players:_liveRosterBridgePlayers(rows)
    };
    try{
      localStorage.setItem(LIVE_ROSTER_BRIDGE_KEYS.shared, JSON.stringify(snapshot));
      return snapshot;
    }catch(e){
      return null;
    }
  },
  loadHandoff(){
    const raw = _liveRosterBridgeRead(LIVE_ROSTER_BRIDGE_KEYS.shared);
    if(!raw || raw.mode !== 'shared')return {version:LIVE_ROSTER_BRIDGE_VERSION,mode:'shared',source:'',savedAt:0,players:[]};
    return {
      version:LIVE_ROSTER_BRIDGE_VERSION,
      mode:'shared',
      source:_liveRosterBridgeMode(raw.source),
      savedAt:Math.max(0,Number(raw.savedAt || 0)),
      players:_liveRosterBridgePlayers(raw.players)
    };
  },
  load(mode){
    mode = _liveRosterBridgeMode(mode);
    if(!mode)return {version:LIVE_ROSTER_BRIDGE_VERSION,mode:'',savedAt:0,players:[],source:'none'};
    const raw = _liveRosterBridgeRead(LIVE_ROSTER_BRIDGE_KEYS[mode]);
    const snapshot = raw && raw.mode === mode
      ? {
          version:LIVE_ROSTER_BRIDGE_VERSION,
          mode,
          savedAt:Math.max(0,Number(raw.savedAt || 0)),
          players:_liveRosterBridgePlayers(raw.players),
          source:'snapshot'
        }
      : null;
    const legacy = _liveRosterBridgeLegacy(mode);
    const latest = legacy && (!snapshot || legacy.savedAt > snapshot.savedAt) ? legacy : snapshot;
    return latest || {version:LIVE_ROSTER_BRIDGE_VERSION,mode,savedAt:0,players:[],source:'none'};
  }
});
