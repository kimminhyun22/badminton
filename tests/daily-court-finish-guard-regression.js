'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const file = path.join(__dirname, '../functions/daily-court-finish-guard.js');
const {isFreshHandoff} = require(file);
let now = 60000, seq = 0, renders = 0;
const timers = new Map();
const ctx = {
  Date:{now:() => now},
  setTimeout(fn, ms){timers.set(++seq, {at:now+ms, fn});return seq;},
  clearTimeout(id){timers.delete(id);}
};
vm.runInNewContext(fs.readFileSync(file, 'utf8'), ctx);
function advance(ms){
  now += ms;
  for(const [id, timer] of timers){
    if(timer.at <= now){timers.delete(id);timer.fn();}
  }
}
const guard = ctx.DailyCourtFinishGuard.create(() => renders++);
const old = {id:'first',court:1,startedAt:now-50000};
const other = {id:'other',court:2,startedAt:now-55000};
const next = {id:'next',court:1,startedAt:now,autoHandoffSourceMatchId:'first'};
assert(isFreshHandoff(next, now));
assert(isFreshHandoff(next, now+4999));
assert(!isFreshHandoff(next, now+5000));
assert(!isFreshHandoff(next, now-1));
for(const source of ['auto-free-court','official-active-yield']){
  assert(!isFreshHandoff({...next,autoHandoffSource:source},now));
}
assert(!isFreshHandoff({autoHandoffSource:'official-complete'}, now));
assert(!isFreshHandoff({...old,startedAt:now},now));

guard.observe('event', [old,other]);
assert.equal(renders, 0);
assert(guard.begin(old));
assert.equal(guard.label(old), '종료 처리 중…');
assert(!guard.begin(old));
assert(guard.begin(other));
guard.settle(other,false);
assert.equal(guard.label(other), '');
advance(8000); // The old response and replacement snapshot were delayed.
guard.observe('event', [next,other]);
assert.equal(guard.label(next),'새 경기 시작됨');
assert(!guard.begin(old));
assert(!guard.begin(next));
guard.settle(old,true);
assert(guard.begin(other));
guard.settle(other,false);
advance(4999);
assert(!guard.begin(next));
advance(1);
assert(guard.begin(next));
guard.settle(next,true); // Success, but the new snapshot has not arrived.
assert.equal(guard.label(next),'종료 반영 중…');
const after={id:'third',court:1,startedAt:now};
advance(4800);
guard.observe('event',[after,other]); // Older local sessions lack handoff metadata.
assert(!guard.begin(after));
advance(300);
assert(!guard.begin(after));
advance(4700);
assert(guard.begin(after));
guard.observe('event',[]);
assert(!guard.begin(after));
guard.settle(after,true);
guard.observe('event',[old,other]); // An old match restored by undo is actionable.
assert(guard.begin(old));
const fromSecondEvent={...old};
guard.observe('second',[fromSecondEvent]);
assert(guard.begin(fromSecondEvent));
guard.settle(old,true); // Same court/id, different session. Ignore the old promise.
assert.equal(guard.label(fromSecondEvent),'종료 처리 중…');
guard.settle(fromSecondEvent,false);
assert(guard.begin(fromSecondEvent));
guard.settle(fromSecondEvent,false);

const initial={...next,autoHandoffAt:now-4200};
guard.observe('cold',[initial,other]);
assert(!guard.begin(initial));
advance(799);
assert(!guard.begin(initial));
advance(1);
assert(guard.begin(initial));
guard.settle(initial,false);
const moved={...other,court:1}, swapped={...initial,court:2};
guard.observe('cold',[moved,swapped]); // Existing games changing physical courts.
assert(guard.begin(moved));
guard.settle(moved,false);
assert(guard.begin(swapped));
guard.settle(swapped,false);
assert.equal(timers.size,0);
console.log('PASS per-court completion pending state, stale replies, late replacement snapshots, cold load, scope and timer cleanup');

// A refresh can move a player's name to exactly where the finish button was.
// The registered capture listener sees the court even when the click target changed.
let capture;
const doc={addEventListener(type, fn, useCapture){
  assert.equal(type,'click');assert.equal(useCapture,true);capture=fn;
}};
const taps=ctx.DailyCourtFinishGuard.create(() => {},doc);
function click(court,x,y,detail=1){
  const event={detail,clientX:x,clientY:y,prevented:false,stopped:false,
    target:{closest:selector=>selector==='[data-finish-court]' && court ? {dataset:{finishCourt:String(court)}} : null},
    preventDefault(){this.prevented=true;},stopImmediatePropagation(){this.stopped=true;}};
  capture(event);assert.equal(event.prevented,event.stopped);return event;
}
taps.observe('a',[old,other]);
assert(taps.begin(old,click(1,210,480)));
assert(click(1,212,484).prevented);
advance(9000); // A delayed replacement gets its own brief protection from the original finger tap.
taps.observe('a',[next,other]);
assert(click(1,210,480).prevented);
assert(!click(1,255,480).prevented); // Explicitly tap a different player.
assert(!click(1,210,480).prevented);
taps.settle(old,true);
advance(5000);
assert(taps.begin(next,click(1,210,480)));
assert(!click(2,210,480).prevented); // Another court is immediately usable.
assert(!click(1,210,480).prevented);
taps.settle(next,false);
assert(taps.begin(next,click(1,210,480)));
taps.settle(next,false);
assert(!click(1,210,480).prevented); // Immediate retry after failure.
assert(taps.begin(next,click(1,210,480)));
assert(!click(1,210,480,0).prevented); // Keyboard activation is never swallowed.
taps.settle(next,false);
assert(taps.begin(next,click(1,210,480,0)));
assert(!click(1,210,480).prevented);
taps.settle(next,false);
assert(taps.begin(next,click(1,210,480)));
advance(1100);assert(!click(1,210,480).prevented); // No extension on repeated taps.
taps.settle(next,false);
assert(taps.begin(next,click(1,210,480)));
taps.observe('b',[next,other]);
assert(!click(1,210,480).prevented);
taps.settle(next,false);
assert(taps.begin(next,click(1,210,480)));
advance(31000);
taps.observe('b',[after,other]);
assert(!click(1,210,480).prevented); // A very late update cannot block an intentional selection.
console.log('PASS click capture at the old coordinates, delayed replacement, separate court, keyboard, retry and expiry');
