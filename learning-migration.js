// Shadow import. Never publish historical answers to statistics, rewards or review owners.
(function(){
'use strict';
const engine=window.HARUMAL_ENGINE,KEY='harumalLearningEngineV1';
const sources=['malbitWrongReviewV3','topikQuestV8','malbitBeginnerV1',
  'harumalGrowthLearningV1','malbitStoryV1','harumalWritingCurriculumV1'];
const entries=x=>Object.entries(x||{});
const read=k=>JSON.parse(localStorage.getItem(k)||'null');
function timestamp(value){
  const n=typeof value==='string'&&value.includes('T')?Date.parse(value):value;
  return Number.isFinite(n)&&Number.isFinite(new Date(n).getTime())?n:null;
}
function day(ts){
  return new Date(ts-new Date(ts).getTimezoneOffset()*60000).toISOString().slice(0,10);
}
function revision(value){
  let hash=2166136261;
  for(const ch of JSON.stringify(value))hash=Math.imul(hash^ch.codePointAt(0),16777619);
  return (hash>>>0).toString(16);
}
function reviewItem(r){
  if(r.itemKey)return r.itemKey;
  if(r.type==='activity'||r.source==='travel')return engine.itemKey(r.source,r.id,r.level);
  return engine.itemKey('exam',r.id,r.level,r.type==='listen'?'listening':'reading');
}
function scan(){
  const [wrong,core,beginner,growth,story,writing]=sources.map(read);
  const rows=new Map();
  function add(source,id,itemKey,raw,at,correct,attemptId){
    const ts=timestamp(at);
    const row={source:sources[source],id:String(id),revision:revision([raw,itemKey,attemptId]),itemKey};
    if(attemptId)row.attemptId=attemptId;
    if(ts!==null)Object.assign(row,{ts,localDate:day(ts)});
    if(ts!==null&&typeof correct==='boolean')Object.assign(row,{kind:'evidence',correct});
    else row.kind='candidate';
    rows.set(JSON.stringify([source,row.id]),row);
  }
  for(const [id,r] of entries(wrong?.items)){
    if(r.lastWrongAt!=null)add(0,id,reviewItem(r),r,r.lastWrongAt,false,r.attemptId||(r.active?r.lastEvent:null));
    else add(0,id,reviewItem(r),r);
  }
  for(const v of core?.vocab||[]){
    const term=typeof v==='string'?v:v.text||v.term;
    if(term)add(1,v.id??engine.itemKey('vocab',term),engine.itemKey('vocab',term),v);
  }
  const g=beginner?.grammarV1||{};
  const fields=['attempts','quizCorrect','writingDone','writingCount','writingUnits'];
  const lessons=new Set([...g.completed||[],...g.reviewPending||[],...fields.flatMap(k=>Object.keys(g[k]||{}))]);
  for(const id of lessons)add(2,id,'grammar:'+id,[...fields.map(k=>g[k]?.[id]),g.completed?.includes(id),g.reviewPending?.includes(id)]);
  for(const [sid,s] of entries(growth?.sessions)){
    const recipe=window.HARUMAL_GROWTH_DATA?.recipes.find(r=>r.id===s.recipeId);
    let count=0;
    for(const [phase,r] of entries(s.records)){
      for(const a of r.attempts||[]){
        const q=recipe?.[phase]?.id||s.recipeId;
        add(3,JSON.stringify([sid,phase,a.id]),'growth:'+q,a,a.at,a.correct,a.id);
        count++;
      }
    }
    if(!count)add(3,sid,'growth:'+s.recipeId,s);
  }
  for(const [pack,s] of entries(story?.episodes)){
    const answers=entries(s.answers),practice=entries(s.practice);
    for(const [scene,a] of answers){
      const session=s.rewardSessionId||`travel:${pack}:${s.startedAt}`;
      const first=s.learningAttempts?.[scene]?`${session}:${scene}:1`:null;
      add(4,JSON.stringify([pack,'answer',scene]),'travel:'+(a.bankId||scene),a,a.answeredAt,a.correct,a.attemptId||first);
    }
    for(const [id,p] of practice)add(4,JSON.stringify([pack,'practice',id]),'travel:'+id,p,p.lastPracticedAt);
    if(!answers.length&&!practice.length)add(4,pack,'travel:'+pack,s);
  }
  for(const a of writing?.attempts||[]){
    const ev=a.evaluation;
    const bounded=ev?.meaning==='bounded_choice_only'&&['interpretation_observed','needs_practice'].includes(ev.status);
    add(5,a.id,'writing:'+a.itemId,a,a.createdAt,bounded?ev.status==='interpretation_observed':a.correct,'writing:'+a.id);
  }
  return [...rows.values()];
}
function evidenceIndex(events){
  const ids=new Set(),facts=new Set(),items=new Set();
  function remember(e){
    if(e.attemptId||e.key)ids.add(e.attemptId||e.key);
    const key=e.mode==='review'?engine.itemKey('exam',e.questionId??e.id,e.level,e.skill):
      e.itemKey||engine.itemKey(e.mode,e.questionId??e.id,e.examLevel??e.level,e.skill);
    items.add(key);
    if(typeof e.correct==='boolean'&&timestamp(e.ts)!=null){
      facts.add(JSON.stringify([key,e.ts,e.correct]));
    }
  }
  events.forEach(remember);
  return {remember,has:r=>ids.has(r.attemptId)||(r.kind==='candidate'?items.has(r.itemKey):
    facts.has(JSON.stringify([r.itemKey,r.ts,r.correct])))};
}
function migratePhase2({limit=Infinity,dryRun=false}={}){
  const before=localStorage.getItem(KEY),state=before===null?engine.snapshot():JSON.parse(before);
  if(state?.schema!==1||!Array.isArray(state.events))throw Error('Unknown learning ledger');
  const rows=scan(),legacy=read('malbitLearningEventsV1')||[];
  const index=evidenceIndex([...state.events,...legacy]);
  const prior=state.migratedFrom??={};
  // Only migratedFrom changes. Keep its pre-image in the same atomic storage write.
  const shadow=prior.phase2??={backup:JSON.parse(JSON.stringify(prior)),sources:{}};
  const result={scanned:rows.length,processed:0,added:0,duplicates:0,pending:0,missing:0,candidates:0,evidence:0,dates:{},bySource:{}};
  for(const key of sources){
    shadow.sources[key]??={records:{}};
    result.bySource[key]=0;
  }
  for(const r of rows){
    const bucket=shadow.sources[r.source],records=bucket.records;
    const old=Object.hasOwn(records,r.id)?records[r.id]:null;
    const duplicate=index.has(r)||(old?.revision===r.revision&&old.duplicate===true);
    if(!old||old.revision!==r.revision||old.duplicate!==duplicate){
      result.missing++;
      if(result.processed>=limit){result.pending++;continue}
      const record=duplicate?{id:r.id,revision:r.revision,duplicate}: {...r,duplicate};
      Object.defineProperty(records,r.id,{value:record,enumerable:true,configurable:true});
      bucket.lastId=r.id;
      result.processed++;
      if(!duplicate&&(!old||old.duplicate||old.ts!==r.ts||old.correct!==r.correct||old.itemKey!==r.itemKey))result.added++;
    }
    result.bySource[r.source]++;
    if(duplicate){result.duplicates++;continue}
    index.remember(r);
    if(r.kind==='candidate')result.candidates++;
    else{
      result.evidence++;
      result.dates[r.localDate]=(result.dates[r.localDate]||0)+1;
    }
  }
  if(!dryRun&&result.processed){
    if(localStorage.getItem(KEY)!==before)throw Error('Learning ledger changed during migration');
    localStorage.setItem(KEY,JSON.stringify(state));
  }
  return result;
}
function rollbackPhase2(){
  const state=read(KEY),backup=state?.migratedFrom?.phase2?.backup;
  if(state?.schema!==1||!backup)return false;
  delete state.migratedFrom.phase2;
  state.migratedFrom={...backup,...state.migratedFrom};
  localStorage.setItem(KEY,JSON.stringify(state));
  return true;
}
function reviewSummary(now=Date.now(),limit=Infinity){
  const queue=engine.due(now,limit);
  let items={};
  try{items=read(sources[0])?.items||{}}catch{}
  const active=entries(items).filter(([,r])=>r?.active);
  const dueKeys=new Set(queue.map(c=>c.itemKey));
  const keys=new Set(active.flatMap(([k,r])=>[k,reviewItem(r)]));
  const overlap=queue.filter(c=>keys.has(c.itemKey)).length;
  return {queue,active:active.length,overlap,onlyDue:queue.length-overlap,
    onlyLegacy:active.filter(([k,r])=>!dueKeys.has(k)&&!dueKeys.has(reviewItem(r))).length};
}
function phase2Diagnostics(now){
  const trial=migratePhase2({dryRun:true});
  return {trial,review:reviewSummary(now),unmapped:engine.unmappedKnowledge(),
    missing:trial.missing};
}
window.HARUMAL_ENGINE=Object.freeze({...engine,migratePhase2,rollbackPhase2,reviewSummary,phase2Diagnostics});
})();
