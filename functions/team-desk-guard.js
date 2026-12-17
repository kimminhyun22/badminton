// Shared by the administrator, operator preview and the server transaction.
// A connection may propose many distinct actions, but each effect only once.
// A fresh connection can deliberately repeat an effect after it was reversed.
(function(root){
'use strict';
const reconnect='이전 연결의 지시입니다. 현재 경기의 AI 지시에서 다시 말씀하세요.';
const repeated='이미 처리한 지시입니다. 다시 적용하지 않았습니다. 새 요청이면 AI 지시에서 다시 말씀하세요.';
const norm=n=>encodeURIComponent(String(n||'').normalize('NFC').replace(/\s+/g,'').toLowerCase()).replace(/\./g,'%2E');
function effect(c){
  const num=Number(c.matchNum);
  switch(c.type){
    case 'team-official-late':return (c.late?'away:':'back:')+norm(c.playerName);
    case 'team-official-substitute':return 'swap:'+num+':'+norm(c.outName)+':'+norm(c.inName);
    case 'team-official-result':return c.win?'win:'+num+':'+c.win:'';
    case 'team-official-roster':return c.action==='add'?'add:'+norm(c.playerName):'';
    case 'team-official-expand':return 'expand';
    case 'team-official-reserve-cancel':return Number.isSafeInteger(c.matchNum)&&num>0?'cancel-reserve:'+num:'';
    case 'team-official-reserve': {
      if(!Array.isArray(c.names)||c.names.length!==4||!c.names.every(n=>typeof n==='string'&&n.length<=80))return '';
      // RTDB keys must fit in 768 bytes. Ignore pair order and team order.
      try{
        const k='reserve:'+c.names.map(norm).sort().join(':');
        return k.length<=768?k:'';
      }catch(_){return '';}
    }
    default:return '';
  }
}
// Keep the latest sequence per effect for the lifetime of the match, including
// after undo or log rotation. RSVP uses an atomic server timestamp in the same update.
function revision(d){
  let seq=0;
  for(const v of Object.values(d.deskHistory||{}))if(Number.isSafeInteger(v)&&v>seq)seq=v;
  return seq;
}
function mark(d,c){
  const k=effect(c);
  if(k)d.deskHistory={...d.deskHistory,[k]:revision(d)+1};
}
function check(d,c){
  const tag=c.desk;
  if(!tag&&!String(c.operationId||'').startsWith('desk_'))return '';
  const k=effect(c);
  if(!tag||!k||!Number.isSafeInteger(tag.start)||tag.start<=0||tag.start!==Number(d.matchStartedAt||d.createdAt)||
      !Number.isSafeInteger(tag.rev)||tag.rev<0||tag.rev>revision(d))return reconnect;
  return (d.deskHistory?.[k]||0)>tag.rev?repeated:'';
}
const api={effect,revision,mark,check,reconnect};
if(typeof module==='object'&&module.exports)module.exports=api;
else root.TeamDeskGuard=api;
})(typeof globalThis==='object'?globalThis:this);
