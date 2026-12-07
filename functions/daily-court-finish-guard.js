(function(root, factory){
  if(typeof module === 'object' && module.exports)module.exports = factory();
  else root.DailyCourtFinishGuard = factory();
})(typeof globalThis === 'undefined' ? this : globalThis, function(){
  'use strict';

  const holdMs = 5000;
  const repeatTapMs = 1100;
  const responseWindowMs = 30000;
  const repeatRadius = 24;
  function afterCompletion(match){
    const source = match?.autoHandoffSource;
    return source ? source === 'official-complete' : !!match?.autoHandoffSourceMatchId;
  }
  function remainingSince(timestamp, now){
    const started = Number(timestamp);
    const elapsed = now - started;
    return started > 0 && elapsed >= 0 && elapsed < holdMs ? holdMs - elapsed : 0;
  }
  function remaining(match, now){
    return afterCompletion(match) ? remainingSince(match.autoHandoffAt || match.startedAt, now) : 0;
  }
  function recentCompletionId(hold, court, now){
    if(Number(hold?.court) !== court || !remainingSince(hold.createdAt, now))return '';
    return String(hold.sourceMatchId || '');
  }
  function isFreshHandoff(match, now){
    return remaining(match, now) > 0;
  }

  function create(refresh, ownerDocument){
    let currentScope, tap = null;
    const courts = new Map();

    function release(row){
      if(row.timer != null)clearTimeout(row.timer);
      row.timer = null;
    }
    function protect(row, duration){
      release(row);
      if(duration <= 0)return;
      row.timer = setTimeout(() => {
        row.timer = null;
        refresh();
      }, duration);
    }
    function observe(scope, matches){
      if(scope !== currentScope){
        courts.forEach(release);
        courts.clear();
        tap = null;
        currentScope = scope;
      }
      const previousIds = new Set(Array.from(courts.values(), row => row.id));
      const active = new Set();
      for(const match of matches || []){
        if(!match?.id || !match.court || match.completedAt || match.cancelledAt)continue;
        const court = String(match.court), id = String(match.id);
        active.add(court);
        const previous = courts.get(court);
        if(previous?.id === id)continue;
        const row = {id, timer:null, pending:null, completed:false};
        if(previous)release(previous);
        courts.set(court, row);

        // A response to the previous match may arrive before or after the LIVE update.
        // Start the local grace period when the new button actually appears.
        const sourceId = match.autoHandoffSourceMatchId;
        const followsPrevious = previous && !previousIds.has(id)
          && (previous.pending || previous.completed ||
            (afterCompletion(match) && (!sourceId || String(sourceId) === previous.id)));
        const now = Date.now();
        protect(row, followsPrevious ? holdMs : remaining(match, now));
        if(tap?.court === court && !tap.sawReplacement && !previousIds.has(id)){
          const sourceMatches = afterCompletion(match) && sourceId && String(sourceId) === tap.id;
          const followsTap = followsPrevious && previous.id === tap.id;
          if((sourceMatches || followsTap) && now >= tap.at && now - tap.at <= responseWindowMs){
            tap.until = now + repeatTapMs;
            tap.sawReplacement = true;
          }else if(previous){
            tap = null;
          }
        }
      }
      for(const [court, row] of courts){
        if(!active.has(court)){
          release(row);
          courts.delete(court);
        }
      }
    }
    function current(match){
      const row = courts.get(String(match?.court));
      return row && row.id === String(match?.id) ? row : null;
    }
    function label(match){
      const row = current(match);
      if(row?.pending)return '종료 처리 중…';
      if(row?.timer != null)return row.completed ? '종료 반영 중…' : '새 경기 시작됨';
      return '';
    }
    function pointerClick(event){
      return event?.detail > 0 && Number.isFinite(event.clientX) && Number.isFinite(event.clientY);
    }
    function suppressRepeat(court, event){
      if(!tap)return false;
      const now = Date.now();
      if(pointerClick(event) && tap.court === String(court) && now >= tap.at && now < tap.until &&
         Math.hypot(event.clientX - tap.x, event.clientY - tap.y) <= repeatRadius)return true;
      tap = null; // A deliberate different action ends the original tap sequence.
      return false;
    }
    if(ownerDocument){
      ownerDocument.addEventListener('click', event => {
        const court = event.target?.closest?.('[data-finish-court]')?.dataset.finishCourt;
        if(suppressRepeat(court, event)){
          event.preventDefault();
          event.stopImmediatePropagation();
        }
      }, true);
    }
    function begin(match, event){
      const row = current(match);
      if(!row || row.pending || row.timer != null)return false;
      row.pending = match;
      const now = Date.now();
      tap = pointerClick(event) ? {match, court:String(match.court), id:row.id,
        x:event.clientX, y:event.clientY, at:now, until:now + repeatTapMs, sawReplacement:false} : null;
      refresh();
      return true;
    }
    function settle(match, ok){
      if(!ok && tap?.match === match)tap = null;
      const row = current(match);
      // Ignore an old promise that resolves after a court or session change.
      if(!row || row.pending !== match)return;
      row.pending = null;
      row.completed = !!ok;
      if(ok)protect(row, holdMs);
      refresh();
    }
    return {observe, label, begin, settle, suppressRepeat};
  }

  return {isFreshHandoff, recentCompletionId, create};
});
