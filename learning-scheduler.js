// FSRS-5 default parameters, 90% retention, deterministic intervals (no fuzz).
(function(){
'use strict';
const W=[0.40255,1.18385,3.173,15.69105,7.1949,0.5345,1.4604,0.0046,
  1.54575,0.1192,1.01925,1.9395,0.11,0.29605,2.2698,0.2315,2.9898,0.51655,0.6621];
const clamp=(x,min,max)=>Math.max(min,Math.min(max,x));
const initialD=g=>W[4]-Math.exp(W[5]*(g-1))+1;
const retrievability=(days,s)=>Math.pow(1+19/81*days/s,-0.5);
function cardDefaults(card){
  return {s:0,d:0,reps:0,lapses:0,state:'new',dueAt:null,lastAt:null,
    scaffold:0,ladder:0,lastErrors:[],...card};
}
function localDay(ts){
  const t=new Date(ts);
  return Date.UTC(t.getFullYear(),t.getMonth(),t.getDate())/86400000;
}
function schedule(e,card){
  if(e.schedulerEligible!==true||e.evidenceQuality!=='objective'||e.firstAttempt!==true||e.attemptOrdinal>1||
    ['self_rating','save'].includes(e.activityType)||e.assisted||e.answerRevealed||e.hintLevel||e.hintTypes?.length||e.gradable===false||
    typeof e.correct!=='boolean'||!Number.isFinite(e.ts)||e.ts<card?.lastAt)return card;
  const c=cardDefaults(card),t=new Date(e.ts);
  // Binary grading maps to Again / Good. Hard and Easy require explicit grades.
  const g=e.correct?([2,4].includes(e.rating)?e.rating:3):1;
  const days=localDay(e.ts)-localDay(c.lastAt);
  const lapse=c.state==='review'&&g===1;
  let s=W[g-1],d=initialD(g);
  if(c.reps&&c.s>0){
    const r=retrievability(days,c.s);
    const delta=-W[6]*(g-3)*(10-c.d)/9;
    d=W[7]*initialD(4)+(1-W[7])*(c.d+delta);
    if(!days)s=c.s*Math.exp(W[17]*(g-3+W[18]));
    else if(g===1){
      const forgotten=W[11]*c.d**-W[12]*((c.s+1)**W[13]-1)*Math.exp(W[14]*(1-r));
      s=Math.min(forgotten,c.s/Math.exp(W[17]*W[18]));
    }else{
      const bonus=g===2?W[15]:g===4?W[16]:1;
      s=c.s*(1+Math.exp(W[8])*(11-c.d)*c.s**-W[9]*Math.expm1(W[10]*(1-r))*bonus);
    }
  }
  s=clamp(s,0.01,36500);
  const state=g===1?(lapse||c.state==='relearning'?'relearning':'learning'):
    g===2&&c.state!=='review'?(c.state==='new'?'learning':c.state):'review';
  if(state==='review')t.setDate(t.getDate()+Math.max(1,Math.round(s)));
  else t.setTime(e.ts+(g===1?1:5)*60000);
  return {...c,s,d:clamp(d,1,10),reps:c.reps+1,lapses:c.lapses+Number(lapse),
    state,dueAt:t.getTime(),lastAt:e.ts,lastErrors:g===1?[...(e.errorTags||[])]:c.lastErrors};
}
function due(now=Date.now(),limit=Infinity){
  return Object.entries(window.HARUMAL_ENGINE.snapshot().cards||{})
    .filter(([,c])=>Number.isFinite(c?.dueAt)&&c.dueAt<=now&&c.state!=='new')
    .map(([itemKey,c])=>({...cardDefaults(c),itemKey}))
    .sort((a,b)=>a.dueAt-b.dueAt||b.lapses-a.lapses||a.itemKey.localeCompare(b.itemKey))
    .slice(0,Math.max(0,limit));
}
window.HARUMAL_ENGINE=Object.freeze({...window.HARUMAL_ENGINE,schedule,due,retrievability,cardDefaults});
})();
