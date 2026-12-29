// LearningEventV2, wire schema 1. The owner grades before publishing.
(function(){
'use strict';
const KEY='harumalLearningEngineV1', LEGACY='malbitLearningEventsV1';
const listeners=new Set(),zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
const array=value=>Array.isArray(value)?[...value]:[];
const ms=n=>Number.isFinite(n)&&n>=0?Math.round(n):null;
function itemKey(mode,id,level,skill){
  const family=['vocab','flashcards','vocab-test'].includes(mode)?'vocab':
    ['exam','game','random'].includes(mode)?`topik:${level}:${skill}`:mode==='shorts'?`shorts:${level}`:mode;
  return family+':'+String(id).normalize('NFC').trim().replace(/\s+/g,' ');
}
function root(){
  const raw=localStorage.getItem(KEY);
  if(raw){
    const value=JSON.parse(raw);
    if(value.schema!==1||!Array.isArray(value.events))throw Error('Unknown learning ledger');
    const defaults=window.HARUMAL_ENGINE?.cardDefaults;
    if(defaults)value.cards=Object.fromEntries(Object.entries(value.cards||{}).map(([k,c])=>[k,defaults(c)]));
    return value;
  }
  let levels={},other=[];
  try{levels=JSON.parse(localStorage.getItem('topikQuestShortsV1'))?.levels||{}}catch{}
  try{other=JSON.parse(localStorage.getItem(LEGACY)||'[]').filter(e=>e.mode!=='shorts')}catch{}
  const prior=Object.values(levels).reduce((a,p)=>{
    const n=Math.max(0,Number(p?.total)||0);
    a.total+=n;a.correct+=Math.min(n,Math.max(0,Number(p?.score)||0));return a;
  },{total:0,correct:0});
  return {schema:1,migratedFrom:{shorts:prior,other:{total:other.length,correct:other.filter(e=>e.correct===true).length}},events:[],theta:{lex:0,gram:0,read:0,listen:0,write:0},
    cards:{},l1Profile:{ja:{}},daily:{},activeSession:null};
}
function freeze(value){
  for(const child of Object.values(value))if(child&&typeof child==='object')freeze(child);
  return Object.freeze(value);
}
function normalize(a){
  const ts=a.ts??(a.occurredAt?Date.parse(a.occurredAt):Date.now()),date=new Date(ts),mode=a.mode,skill=a.skill||mode;
  const localDate=new Date(ts-date.getTimezoneOffset()*60000).toISOString().slice(0,10);
  const questionId=String(a.questionId??a.contentId??a.id??a.primaryItemKey??a.itemKey),examLevel=a.examLevel??a.level??null;
  const key=a.itemKey||a.primaryItemKey||itemKey(mode,questionId,examLevel,skill);
  const mapping=window.HARUMAL_ENGINE?.resolveKnowledge?.(key,a.contentRevision);
  const outcome=a.outcome??(a.correct===true?'correct':a.correct===false?'incorrect':'ungraded');
  const gradable=a.gradable!==false&&['correct','incorrect','timed_out'].includes(outcome);
  const durationMs=ms(a.durationMs??(typeof a.duration==='number'?a.duration*1000:null));
  const attemptOrdinal=a.attemptOrdinal||1,firstAttempt=a.firstAttempt??attemptOrdinal===1;
  const assisted=!!(a.assisted||a.hintLevel||a.answerRevealed),order=array(a.choiceOrder??a.response?.choiceOrder);
  const selectedIndex=a.selectedIndex??a.response?.selectedDisplayedIndex??null;
  const source=a.response?.correctSourceIndex;
  const correctIndex=a.correctIndex??(source==null?null:order.length?order.indexOf(source):source);
  const response={selectedDisplayedIndex:selectedIndex,selectedSourceIndex:a.response?.selectedSourceIndex??order[selectedIndex]??selectedIndex,
    correctSourceIndex:a.response?.correctSourceIndex??order[correctIndex]??correctIndex,choiceOrder:order};
  const evidenceQuality=a.evidenceQuality||'objective',eligible=gradable&&firstAttempt&&!assisted&&evidenceQuality==='objective';
  return freeze({schemaVersion:1,eventId:a.eventId||a.attemptId,eventType:'attempt.submitted',attemptId:a.attemptId,
    sessionId:a.sessionId||a.attemptId,sessionSlotId:String(a.sessionSlotId??questionId),attemptOrdinal,ts,occurredAt:date.toISOString(),
    localDate,timeZone:zone,mode,skill,activityType:a.activityType||'choice',examLevel,questionId,contentId:a.contentId||questionId,
    contentRevision:a.contentRevision??null,contentFamilyId:a.contentFamilyId||mode,itemKey:key,primaryItemKey:key,knowledgeIds:array(mapping?.status==='reviewed'?mapping.knowledgeIds:a.knowledgeIds),
    difficulty:{authored:a.difficulty?.authored??null,activityLevel:a.difficulty?.activityLevel??null},response,
    selectedOptionId:a.selectedOptionId??response.selectedSourceIndex,selectedIndex,correctIndex,outcome,gradable,correct:gradable?outcome==='correct':null,
    firstAttempt,assisted,answerRevealed:!!a.answerRevealed,hintLevel:a.hintLevel||0,hintTypes:array(a.hintTypes),
    durationMs,activeDurationMs:ms(a.activeDurationMs),audioPlayCount:a.audioPlayCount??null,confidence:a.confidence??null,
    errorTags:array(a.errorTags),l1InterferenceTags:array(a.l1InterferenceTags),evidenceQuality,
    schedulerEligible:eligible&&attemptOrdinal===1&&!a.hintTypes?.length&&a.schedulerEligible!==false,rewardEligible:eligible&&a.rewardEligible!==false,
    // Legacy statistics projection
    id:questionId,level:examLevel,key:a.attemptId,timingVersion:1,duration:durationMs===null?null:durationMs/1000});
}
function mirror(e){
  try{writeLegacy(e)}catch(error){console.warn('Legacy learning mirror unavailable',error)}
}
function writeLegacy(e){
  const rows=JSON.parse(localStorage.getItem(LEGACY)||'[]');
  if(!Array.isArray(rows)||rows.some(x=>x.key===e.attemptId))return;
  const {ts,level,mode,skill,id,correct,timingVersion,duration,key}=e;
  if(e.gradable)localStorage.setItem(LEGACY,JSON.stringify([...rows,{ts,level,mode,skill,id,correct,timingVersion,duration,key}]));
}
function recordAnswer(a){
  if(!a?.attemptId||!a.mode)return null;
  try{
    const state=root(),old=state.events.find(e=>e.attemptId===a.attemptId);
    if(old){mirror(old);return freeze(old)}
    const e=normalize(a);
    state.events.push(e);
    const previous=Object.hasOwn(state.cards||{},e.itemKey)?state.cards[e.itemKey]:undefined;
    const card=window.HARUMAL_ENGINE.schedule?.(e,previous);
    if(card&&card!==previous)(state.cards??={})[e.itemKey]=card;
    const day=(state.daily??={})[e.localDate]??={answered:0,correct:0,sessionsCompleted:0,modes:[]};
    if(!day.modes.includes(e.mode))day.modes.push(e.mode);
    if(e.gradable){day.answered++;if(e.correct)day.correct++}
    localStorage.setItem(KEY,JSON.stringify(state));
    for(const fn of listeners)try{fn(e)}catch(error){console.warn('Learning subscriber',error)}
    mirror(e);return e;
  }catch(error){console.warn('Learning record unavailable',error);return null}
}
function snapshot(){try{return root()}catch{return {events:[],migratedFrom:{}}}}
window.HARUMAL_ENGINE=Object.freeze({recordAnswer,itemKey,snapshot,subscribe(fn){listeners.add(fn);return ()=>listeners.delete(fn)}});
})();
