// Local nearest-neighbour intent matching for colloquial, single-player phrases.
// Only verbs are compared. Never infer names, grades, teams, game numbers or scores.
(function(root){
'use strict';
const examples={
  late:['오늘 좀 늦을 거래','아직 오고 있는 중이래','도착이 늦어질 거래요','지금 오는 길이래','오는 중이니까 일단 빼 둬','아직 도착 전이야','오고 있으니까 일단 지각으로 해 둬'],
  arrived:['방금 체육관에 도착했어요','지금 체육관에 들어왔어','방금 도착했대','방금 와서 이제 뛸 수 있대','체육관에 방금 왔어요','이제 왔으니 경기 넣어 줘','현장에 도착했으니 등록해 줘'],
  rest:['지금부터 쉴게요','잠시 쉬고 싶대','잠깐 쉬고 싶다고 하네','조금만 쉬겠대','지금부터 잠시 쉬게 해 줘','잠시 휴식하고 싶대'],
  back:['이제 다시 뛸 수 있대','쉬다가 다시 뛰고 싶대','휴식 끝내고 복귀할게','휴식 끝났으니 다시 넣어 줘','이제 다시 운동한대','다시 경기 뛰겠대','이제 다시 뛴대']
};
const clean=s=>s.normalize('NFC').replace(/[\s,.!。·]/g,'');
function vector(s){
  const v=new Map();
  for(const n of [2,3])for(let i=0;i<=s.length-n;i++){
    const part=s.slice(i,i+n);v.set(part,(v.get(part)||0)+1);
  }
  let norm=0;for(const x of v.values())norm+=x*x;
  if(norm)for(const [k,x] of v)v.set(k,x/Math.sqrt(norm));
  return v;
}
const corpus=Object.entries(examples).flatMap(([label,phrases])=>phrases.map(s=>[label,vector(clean(s))]));
function suggest(text,mode,names){
  if(typeof text!=='string'||text.length>100||!['team','daily'].includes(mode)||/[?？;\n\r0-9]/.test(text))return '';
  const line=clean(text);
  const hits=names.filter(n=>n&&line.startsWith(clean(n)));
  if(hits.length!==1)return '';
  const name=hits[0];
  const phrase=line.slice(clean(name).length).replace(/^(?:님|씨)?(?:께서|이|가|은|는)?/,'');
  if(!/^[가-힣]{5,30}$/.test(phrase)||names.some(n=>n&&phrase.includes(clean(n))))return '';
  if(/아니|아닌|아냐|말고|말아|말자|말라|않|금지|취소|제외|마$|마요|못|안|불참|대신|교체|예약|정정|다른|바꿔|매칭|아프|다쳤|조퇴|경기수|그리고|됐니|할까|줄까|면|지만|다음|나중|내일|하지|한게임|한판|한번|만큼|뒤에|까지|말래|후에|아직도착했/.test(phrase))return '';
  const q=vector(phrase),scores={};
  for(const [label,v] of corpus){
    let dot=0;for(const [key,val] of q)dot+=val*(v.get(key)||0);
    scores[label]=Math.max(scores[label]||0,dot);
  }
  const [[intent,top],[,second]]=Object.entries(scores).sort((a,b)=>b[1]-a[1]);
  if(top<.67||top-second<.22)return '';
  const allowed={
    late:/늦|오는길|오고있|도착전|지각/.test(phrase)&&!/왔|도착했|뛸|쉬/.test(phrase),
    arrived:/도착했|들어왔|방금왔|이제왔|와서/.test(phrase)&&!/늦|오는|아직|쉬|복귀|지각/.test(phrase),
    rest:/쉬|쉴|휴식/.test(phrase)&&!/다시|뛰|복귀|끝|왔|늦/.test(phrase),
    back:/다시뛰|다시뛸|다시경기|다시운동|휴식끝/.test(phrase)&&!/도착|늦|오는길|쉴/.test(phrase)
  };
  const action=mode==='team'?{late:'지각',arrived:'도착',rest:'휴식',back:'복귀'}[intent]:{arrived:'도착',rest:'휴식',back:'복귀'}[intent];
  return allowed[intent]&&action?name+' '+action:'';
}
const api={suggest};
if(typeof module==='object'&&module.exports)module.exports=api;else root.VoiceModel=api;
})(typeof globalThis==='object'?globalThis:this);
