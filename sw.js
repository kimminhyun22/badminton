// network-first 서비스워커: PWA(홈 화면 설치본)도 항상 최신 코드를 받도록 함
const CACHE = 'badminton-v1.10.854-field80';
const APP_RELEASE = CACHE.match(/^badminton-v(\d+\.\d+\.\d+)/)[1];
const FILES = [
  '/badminton/',
  '/badminton/index.html',
  '/badminton/team.html',
  '/badminton/rsvp.html',
  '/badminton/view.html',
  '/badminton/checkin.html',
  '/badminton/js/field-desk.js',
  '/badminton/js/voice-model.js',
  '/badminton/js/court-result.js',
  '/badminton/js/voice-publisher.js',
  '/badminton/css/voice-composer.css',
  '/badminton/js/voice-intents.js',
  '/badminton/js/voice-desk.js',
  '/badminton/js/club-games.js',
  '/badminton/js/club-checkin.js',
  '/badminton/board.html',
  '/badminton/vault.html',
  '/badminton/vault-board.html',
  '/badminton/js/minton-vault.js',
  '/badminton/js/vault-board.js',
  '/badminton/js/vault-play.js',
  '/badminton/css/minton-vault.css',
  '/badminton/board.webmanifest',
  '/badminton/audio/court-chime.wav',
  '/badminton/audio/court-numbers-v1.json',
  '/badminton/audio/warmup.mp3',
  '/badminton/audio/closing.mp3',
  '/badminton/audio/notice.mp3',
  '/badminton/audio/finish.mp3',
  '/badminton/js/court-call.js',
  '/badminton/js/club-board.js',
  '/badminton/js/club-staff.js',
  '/badminton/js/board-app.js',
  '/badminton/js/board-source.js',
  '/badminton/css/app.css',
  '/badminton/css/team.css',
  '/badminton/css/live.css',
  '/badminton/css/member-shell.css',
  '/badminton/css/minton-ui.css',
  '/badminton/css/field-ui.css',
  '/badminton/icon-192.png',
  '/badminton/icon-512.png',
  '/badminton/apple-touch-icon.png',
  '/badminton/favicon-32.png',
  '/badminton/icons/lucide/share-2.svg',
  '/badminton/js/storage.js',
  '/badminton/js/auto-skill.js',
  '/badminton/js/roster-recovery.js',
  '/badminton/js/roster-cloud.js',
  '/badminton/js/roster-transfer.js',
  '/badminton/js/roster-capture-review.js',
  '/badminton/js/roster-image-import.js',
  '/badminton/css/roster-image-import.css',
  '/badminton/js/member-link-state.js',
  '/badminton/js/manual-quickstart.js',
  '/badminton/css/manual-quickstart.css',
  '/badminton/css/roster-transfer.css',
  '/badminton/js/match-quality.js',
  '/badminton/js/team-competition.js',
  '/badminton/js/team-prediction-recap.js',
  '/badminton/functions/team-field-substitution.js',
  '/badminton/functions/team-expand.js',
  '/badminton/functions/team-reserve.js',
  '/badminton/functions/team-desk-guard.js',
  '/badminton/js/women-doubles.js',
  '/badminton/skill-review.html',
  '/badminton/js/skill-review-core.js',
  '/badminton/js/skill-review.js',
  '/badminton/css/skill-review.css',
  '/badminton/js/club-skill-review.js',
  '/badminton/js/skill-readiness.js',
  '/badminton/js/club-skill-notice.js',
  '/badminton/js/club-skill-batch.js',
  '/badminton/functions/skill-calibration-core.js',
  '/badminton/js/court-recommendation.js',
  '/badminton/js/daily-image-import.js',
  '/badminton/functions/daily-wait-priority.js',
  '/badminton/functions/daily-lineup-history.js',
  '/badminton/functions/daily-court-finish-guard.js',
  '/badminton/js/daily.js',
  '/badminton/js/team-pins.js',
  '/badminton/js/team-constraints.js',
  '/badminton/js/team-rotation.js',
  '/badminton/js/team.js',
  '/badminton/css/team-desk.css',
  '/badminton/js/team-desk.js',
  '/badminton/js/live-view.js'
];

self.addEventListener('install', e => {
  self.skipWaiting(); // 새 SW 즉시 대기상태 진입
  e.waitUntil(
    caches.open(CACHE).then(c => c.addAll(FILES)).catch(()=>{})
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

// 페이지에서 skipWaiting 요청 시 즉시 활성화
self.addEventListener('message', e => {
  if (e.data === 'skipWaiting') self.skipWaiting();
});

// network-first: 네트워크 최신 우선, 오프라인이면 캐시 폴백
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  const isHtml = e.request.mode === 'navigate'
    || url.pathname === '/badminton/'
    || url.pathname.endsWith('.html');
  if (isHtml) {
    e.respondWith(
      fetch(new Request(e.request, { cache: 'no-store' }))
        .then(res => res)
        .catch(() => caches.match(e.request, { ignoreSearch: true }))
    );
    return;
  }
  // These modules also change independently of the shared HTML version.
  // Revalidate them even if the browser still considers its HTTP cache fresh.
  const revalidate = url.origin === self.location.origin &&
    (['/badminton/manifest.json','/badminton/board.webmanifest'].includes(url.pathname) ||
     url.pathname.startsWith('/badminton/audio/') || url.pathname === '/badminton/js/auto-skill.js' ||
     url.pathname === '/badminton/js/team.js' ||
     ([APP_RELEASE,'1.10.821','1.10.822','1.10.823','1.10.824','1.10.825','1.10.853'].includes(url.searchParams.get('v'))&&['/badminton/js/team.js','/badminton/js/daily.js'].includes(url.pathname)) ||
     url.pathname === '/badminton/js/roster-cloud.js' || url.pathname === '/badminton/js/club-games.js' ||
     url.pathname === '/badminton/js/club-checkin.js' ||
     url.pathname === '/badminton/css/team-desk.css' || url.pathname === '/badminton/css/voice-composer.css' ||
     url.pathname === '/badminton/css/minton-vault.css' || url.pathname === '/badminton/css/field-ui.css' || url.pathname === '/badminton/css/minton-ui.css' ||
     url.pathname === '/badminton/functions/team-expand.js' ||
     url.pathname === '/badminton/functions/team-reserve.js' ||
     url.pathname === '/badminton/functions/team-desk-guard.js' ||
     /^\/badminton\/js\/(minton-vault|vault-play|vault-board|live-view|team-pins|team-constraints|team-rotation|team-desk|field-desk|court-result|voice-publisher|voice-desk|voice-model|voice-intents|court-call|court-recommendation|match-quality|club-board|club-staff|board-app|board-source|club-skill-batch|club-skill-notice|team-event-ui)\.js$/.test(url.pathname));
  const networkRequest = revalidate ? new Request(e.request, { cache: 'no-cache' }) : e.request;
  e.respondWith(
    fetch(networkRequest)
      .then(res => {
        if (res && res.status === 200 && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(e.request, copy)).catch(()=>{});
        }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
