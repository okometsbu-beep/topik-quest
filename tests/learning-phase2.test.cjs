const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
process.env.TZ='Asia/Seoul';
const KEY='harumalLearningEngineV1',legacy='malbitLearningEventsV1';
const ts=Date.parse('2026-01-01T14:59:59.000Z'),day=86400000;
function boot(bank=false){
  const store=new Map(),writes=[];
  const c={console,localStorage:{getItem:k=>store.get(k)??null,setItem(k,v){writes.push(k);store.set(k,v)}}};
  c.window=c;vm.createContext(c);
  const run=name=>vm.runInContext(fs.readFileSync(name+'.js','utf8'),c);
  ['learning-bus','learning-scheduler','data/growth-learning','data/beginner-grammar-v1','data/shorts-levels'].forEach(run);
  if(bank)[...[1,2,3,4].map(i=>'data/question-bank-v1-part'+i),'data/question-bank-practice-v1','data/explanations-i18n','question-bank-engine'].forEach(run);
  run('learning-knowledge');run('learning-migration');
  return {c,store,writes,e:c.HARUMAL_ENGINE,run};
}
function fixture(){
  const ctx=boot();
  const data={
    malbitWrongReviewV3:{items:{'1:listen:M01-I-L-01':{id:'M01-I-L-01',level:1,type:'listen',active:true,lastWrongAt:ts,wrongCount:9}}},
    topikQuestV8:{vocab:[{text:'가게',score:8}]},
    malbitBeginnerV1:{grammarV1:{quizCorrect:{copula:true},attempts:{copula:5}}},
    harumalGrowthLearningV1:{sessions:{s:{recipeId:'meaning',records:{learn:{attempts:[{id:'a',at:ts+1000,correct:true}]}}}}},
    malbitStoryV1:{episodes:{seoul:{answers:{q:{bankId:'M01-I-L-01',answeredAt:ts,correct:true}}}}},
    harumalWritingCurriculumV1:{attempts:[{id:'w',itemId:'i',createdAt:new Date(ts).toISOString(),evaluation:{form:'observed'}}]}
  };
  for(const [k,v] of Object.entries(data))ctx.store.set(k,JSON.stringify(v));
  return ctx;
}
test('real catalogs have no collisions or missing edges and resolve authored aliases',()=>{
  const {e,c}=boot(true);
  assert.equal(e.validateKnowledgeGraph().length,0);
  assert.equal(e.resolveKnowledge('shorts:1:가게').id,'vocab:가게');
  assert.equal(e.resolveKnowledge('1:listen:M01-I-L-01').id,'topik:1:listening:M01-I-L-01');
  assert.equal(e.resolveKnowledge('grammar:not-copula',1).prereqs[0],'grammar:copula');
  const r=c.HARUMAL_GROWTH_DATA.recipes[0];
  assert.equal(e.resolveKnowledge('growth:'+r.transfer.id).prereqs[0],e.resolveKnowledge('growth:'+r.id).id);
});
test('unknown keys and incompatible revisions are quarantined once',()=>{
  const {e}=boot();
  for(const k of ['grammar:copula','vocab:unknown','vocab:unknown'])assert.equal(e.resolveKnowledge(k,99).status,'unmapped');
  assert.equal(e.unmappedKnowledge().length,2);
});
test('validator reports NFC collisions, cycles through aliases and broken references',()=>{
  const errors=boot().e.validateKnowledgeGraph([{id:'a',aliases:['가','x'],prereqs:['b']},
    {id:'b',aliases:['가'.normalize('NFD')],prereqs:['x','z']}]);
  assert.deepEqual(Array.from(errors,x=>x.type).sort(),['broken','collision','cycle']);
});
test('six sources, local midnight, dry run and zero writes to owners',()=>{
  const {e,store,writes}=fixture(),original=new Map(store);
  assert.equal(e.phase2Diagnostics().missing,6);
  assert.equal(writes.length,0);
  const r=e.migratePhase2();
  assert.equal(r.scanned,6);assert.equal(r.evidence,3);assert.equal(r.candidates,3);
  assert.deepEqual({...r.dates},{'2026-01-01':2,'2026-01-02':1});
  for(const [k,v] of original)assert.equal(store.get(k),v);
  assert.deepEqual(writes,[KEY]);
  const state=e.snapshot();
  assert.equal(state.events.length,0);assert.equal(Object.keys(state.cards).length,0);
  for(const [key,bucket] of Object.entries(state.migratedFrom.phase2.sources)){
    const row=Object.values(bucket.records)[0];
    assert.ok(row.revision&&row.id&&row.source===key);
    if(row.kind==='candidate'){assert.ok(!('correct' in row)&&!('dueAt' in row))}
    if(key==='malbitBeginnerV1')assert.ok(!('ts' in row));
  }
  assert.equal(e.phase2Diagnostics().missing,0);
});
test('bounded checkpoints resume after reload, unchanged rerun is byte stable',()=>{
  const {e,c,run,store}=fixture();
  assert.equal(e.migratePhase2({limit:2}).pending,4);
  run('learning-migration');
  assert.equal(c.HARUMAL_ENGINE.migratePhase2().added,4);
  const before=store.get(KEY);
  assert.equal(e.migratePhase2().added,0);assert.equal(store.get(KEY),before);
  store.set('malbitBeginnerV1',JSON.stringify({grammarV1:{attempts:{copula:6}}}));
  assert.equal(e.migratePhase2().processed,1);
  assert.equal(e.migratePhase2().processed,0);
});
test('V2 attempt and legacy fact are not imported twice',()=>{
  const {e,store}=fixture();
  e.recordAnswer({attemptId:'a',mode:'growth',questionId:'GL-MEAN-L',ts:ts+1000,correct:true});
  store.set(legacy,JSON.stringify([{mode:'exam',level:1,skill:'listening',id:'M01-I-L-01',ts,correct:false}]));
  const r=e.migratePhase2();
  assert.equal(r.duplicates,2);assert.equal(r.added,4);
  assert.equal(e.migratePhase2().processed,0);
});
test('snapshot rollback preserves v187 totals and subsequent live answers',()=>{
  const {e,store}=fixture();
  store.set('topikQuestShortsV1',JSON.stringify({levels:{1:{total:7,score:4}}}));
  store.set(legacy,JSON.stringify([{mode:'exam',correct:true}]));
  e.migratePhase2();
  assert.equal(e.snapshot().migratedFrom.phase2.backup.shorts.total,7);
  e.recordAnswer({attemptId:'later',mode:'grammar',questionId:'copula',correct:false,ts});
  assert.equal(e.rollbackPhase2(),true);
  const s=e.snapshot();
  assert.equal(s.migratedFrom.phase2,undefined);assert.equal(s.migratedFrom.other.correct,1);
  assert.equal(s.events[0].attemptId,'later');assert.equal(s.cards['grammar:copula'].reps,1);
  assert.equal(e.rollbackPhase2(),false);
});
test('failed atomic write leaves original ledger and checkpoints intact',()=>{
  const {e,c,store}=fixture();
  e.migratePhase2({limit:1});const before=store.get(KEY);
  c.localStorage.setItem=()=>{throw Error('quota')};
  assert.throws(()=>e.migratePhase2(),/quota/);assert.equal(store.get(KEY),before);
});
const recall={ts,firstAttempt:true,assisted:false,correct:true,evidenceQuality:'objective',schedulerEligible:true};
test('FSRS-5 retention curve and initial stability match defaults',()=>{
  const {retrievability:R,schedule}=boot().e;
  assert.equal(R(0,3),1);assert.ok(Math.abs(R(3,3)-0.9)<1e-12);
  assert.ok(R(5,3)<R(3,3)&&R(5,4)>R(5,3));
  const c=schedule(recall);
  assert.equal(c.s,3.173);assert.equal(c.dueAt,ts+3*day);
  assert.ok(schedule({...recall,ts:ts+4*day},c).s>schedule({...recall,ts:ts+day},c).s);
});
test('new, learning, review, lapse, relearning and recovery',()=>{
  const {schedule,cardDefaults}=boot().e;
  const fresh=cardDefaults();assert.equal(fresh.state,'new');
  const a=schedule({...recall,correct:false},fresh);assert.equal(a.state,'learning');
  const b=schedule({...recall,ts:ts+500},a);assert.equal(b.state,'review');assert.ok(b.s>a.s);
  const c=schedule({...recall,ts:ts+day,correct:false},b);
  assert.equal(c.state,'relearning');assert.equal(c.lapses,1);assert.ok(c.s<b.s);
  const d=schedule({...recall,ts:c.dueAt},c);
  assert.equal(d.state,'review');assert.equal(d.reps,4);
  for(const key of 's d reps lapses state dueAt lastAt scaffold ladder lastErrors'.split(' '))assert.ok(key in d);
});
test('ineligible, assisted, self-rated, repeated and stale answers never mutate cards',()=>{
  const {schedule}=boot().e,card=Object.freeze(schedule(recall));
  for(const change of [{schedulerEligible:false},{assisted:true},{firstAttempt:false},{attemptOrdinal:2},{hintLevel:1},
    {answerRevealed:true},{evidenceQuality:'form'},{activityType:'self_rating'},{correct:null},{ts:ts-1}])
    assert.equal(schedule({...recall,...change},card),card);
});
test('bus schedules once, reviewed knowledge only, due ordering and safe comparison',()=>{
  const {e}=fixture();
  const a={mode:'exam',skill:'listening',level:1,questionId:'M01-I-L-01',attemptId:'1',correct:false,ts};
  e.recordAnswer(a);e.recordAnswer(a);
  e.recordAnswer({...a,mode:'grammar',questionId:'copula',attemptId:'2',ts:ts+1000});
  const word=e.recordAnswer({...a,mode:'shorts',questionId:'가게',attemptId:'3',assisted:true});
  assert.equal(word.knowledgeIds[0],'vocab:가게');
  assert.equal(e.due(ts).length,0);assert.equal(e.due(ts+day,1).length,1);
  const summary=e.reviewSummary(ts+day);
  assert.equal(summary.queue.length,2);assert.equal(summary.overlap,1);
  assert.equal(summary.queue[0].reps,1);assert.equal(summary.queue[1].itemKey,'grammar:copula');
});
test('guard restores latest whole cards without reviving a rolled back import',()=>{
  const {c,run}=boot();c.document={};run('storage-guard');
  const ledger=(cards,migratedFrom={})=>JSON.stringify({schema:1,events:[],cards,migratedFrom});
  const current=ledger({a:{lastAt:20,reps:2},b:{lastAt:10,reps:1}});
  const prior=ledger({a:{lastAt:10,reps:1},b:{lastAt:20,reps:2}},{phase2:{backup:{}}});
  const merged=JSON.parse(c.MALBIT_STORAGE_GUARD.merge(KEY,current,prior));
  assert.equal(merged.cards.a.reps,2);assert.equal(merged.cards.b.reps,2);
  assert.equal(merged.migratedFrom.phase2,undefined);
});
test('due ties prioritize lapses and normalize v187 partial cards',()=>{
  const {e,store}=boot(),s=e.snapshot();
  s.cards={a:{state:'review',dueAt:ts},b:{state:'relearning',dueAt:ts,lapses:2}};
  store.set(KEY,JSON.stringify(s));
  assert.equal(e.due(ts,1)[0].itemKey,'b');
  assert.equal(e.due(ts,0).length,0);assert.equal(e.snapshot().cards.a.lapses,0);
});
test('local midnight chooses long-term update after one second',()=>{
  const {e}=boot(),c=e.schedule(recall);
  const same=e.schedule({...recall,ts:ts+999},c),next=e.schedule({...recall,ts:ts+1000},c);
  assert.ok(Math.abs(same.s-c.s*Math.exp(0.51655*0.6621))<1e-10);
  assert.notEqual(same.s,next.s);
});
test('shadow is invisible to v187 reads and duplicates stay excluded after mirror pruning',()=>{
  const {e,store,run,c}=fixture();
  store.set(legacy,JSON.stringify([{key:'a',correct:true}]));
  assert.equal(e.migratePhase2().duplicates,1);
  store.set(legacy,'[]');
  assert.equal(e.migratePhase2().added,0);
  run('learning-bus');
  assert.equal(c.HARUMAL_ENGINE.snapshot().events.length,0);
  c.HARUMAL_ENGINE.recordAnswer({attemptId:'old-client',mode:'grammar',questionId:'copula',correct:true});
  assert.ok(e.snapshot().migratedFrom.phase2);
});
