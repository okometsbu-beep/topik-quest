const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const read=name=>fs.readFileSync(name,'utf8');
function part(name,from,to){
 const s=read(name),i=s.indexOf(from),j=s.indexOf(to,i+1);
 assert.ok(i>=0&&j>i,from);return s.slice(i,j);
}
function boot(){
 const store=new Map();
 const c={console,localStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)}};
 c.window=c;vm.createContext(c);
 const run=src=>vm.runInContext(src,c);
 run(read('learning-bus.js'));
 run(part('product-polish.js','function dayKey','function t1Attempt'));
 run(part('product-polish.js','function events()','function recordEvent'));
 run(part('product-polish.js','function activitySnapshot','function renderPolishedStats'));
 return {c,store,run,engine:c.HARUMAL_ENGINE};
}
test('attempt identity, source order, immutable delivery and legacy compatibility across reload',()=>{
 const {engine,store,c,run}=boot(),seen=[];
 engine.subscribe(e=>seen.push(e));
 const a={attemptId:'one',sessionId:'s',questionId:'q',mode:'shorts',skill:'word',correct:true,choiceOrder:[2,0,3,1],selectedIndex:2,correctIndex:2,duration:15.6712};
 const e=engine.recordAnswer(a);
 assert.ok(Object.isFrozen(e)&&Object.isFrozen(e.response.choiceOrder));
 assert.equal(e.response.correctSourceIndex,3);assert.equal(e.response.selectedSourceIndex,3);
 assert.equal(e.durationMs,15671);assert.equal(e.eventType,'attempt.submitted');
 engine.recordAnswer({...a,correct:false});
 run(read('learning-bus.js'));c.HARUMAL_ENGINE.recordAnswer(a);
 assert.equal(seen.length,1);
 assert.equal(JSON.parse(store.get('harumalLearningEngineV1')).events.length,1);
 const rows=JSON.parse(store.get('malbitLearningEventsV1'));
 assert.equal(rows.length,1);assert.equal(rows[0].correct,true);
 assert.equal(engine.itemKey('vocab-test',' 학교 '),engine.itemKey('flashcards','학교'));
});
test('screen 23 reconciles skill counts and ignores old shorts aggregates and self-ratings',()=>{
 const {engine,c,store}=boot();
 store.set('topikQuestShortsV1',JSON.stringify({levels:{1:{total:3,score:50}}}));
 for(let i=0;i<5;i++)engine.recordAnswer({attemptId:String(i),mode:'shorts',skill:i<3?'word':'expression',questionId:i,correct:i!==1});
 engine.recordAnswer({attemptId:'self',questionId:'q',mode:'flashcards',outcome:'needs_review'});
 const a=c.activitySnapshot();
 assert.deepEqual([a.correct,a.answered,a.accuracy,a.skills.word.ok,a.skills.word.n,a.skills.expression.ok,a.skills.expression.n],[4,5,80,2,3,2,2]);
 assert.equal(engine.snapshot().migratedFrom.shorts.correct,3);
 assert.equal(c.formatTime(15.671199999999999),'15.7s');
 assert.equal(c.formatTime(75.6712),'1m 15.7s');
 assert.equal(c.formatTime(59.99),'1m 0s');
});
test('every fixed-choice display permutation feeds the same answer to score, XP, stats and the ledger',()=>{
 const {c,run,store}=boot();
 run(read('data/shorts-levels.js'));
 let p,reward;
 Object.assign(c,{SH:{levels:{}},shortsDeck:l=>c.MALBIT_SHORTS_DECKS[l],shortState:()=>p,
  BANK:{cleanOrder:order=>order},HARUMAL_REWARDS:{answer:a=>reward=a},saveShorts(){},render(){}});
 run(part('topik1.js','function shortsOptions(','function shortType('));
 run(part('topik1.js','window.checkShorts=','window.nextShorts='));
 function perms(a){return a.length?a.flatMap(n=>perms(a.filter(x=>x!==n)).map(t=>[n,...t])):[[]]}
 const orders=perms([0,1,2,3]);let count=0,live=0;
 for(const lv of [1,2])for(const [index,item] of c.shortsDeck(lv).entries()){
  if(!item.shortChoices)continue;
  for(const order of orders){
   store.clear();c.SH.activeLevel=lv;
   const selected=order.indexOf(item.answerIndex);
   p=c.SH.levels[lv]={index,orderId:item.id,choiceOrder:order,selected,total:0,score:0,rewardSessionId:'s'};
   const display=c.shortsOptions(index);
   assert.equal(display.correct,selected);
   c.checkShorts();c.checkShorts();
   const e=c.HARUMAL_ENGINE.snapshot().events[0];
   assert.equal(e.correctIndex,display.correct);
   assert.equal(e.response.correctSourceIndex,item.answerIndex);
   assert.ok(e.correct&&reward.correct&&p.score===1&&p.total===1);
   assert.equal(JSON.parse(store.get('malbitLearningEventsV1'))[0].correct,true);
   count++;if(['word','expression','idiom'].includes(item.type))live++;
  }
 }
 assert.equal(count,144*24);assert.equal(live,76*24);
});
test('review tab lists missed activities after correction and reload, resolves explicit retry',()=>{
 const {c,run,engine,store}=boot();
 const review=part('learning-features.js','const REVIEW_KEY=','function scanLatestExamWrongAnswers')+
  part('learning-features.js','function projectLearningMiss','function reviewRewardSession');
 run(review);
 for(const mode of ['shorts','growth','grammar'])engine.recordAnswer({attemptId:mode,mode,questionId:'q',correct:false});
 engine.recordAnswer({attemptId:'corrected',mode:'grammar',questionId:'q',correct:true});
 assert.deepEqual(Array.from(c.activeReviewItems(),x=>x.source).sort(),['grammar','growth','shorts']);
 assert.equal(Object.keys(JSON.parse(store.get('malbitWrongReviewV3')).items).length,3);
 run('REVIEW=JSON.parse(localStorage.getItem(REVIEW_KEY))');
 c.activeReviewItems().find(x=>x.source==='grammar').reviewing=true;
 engine.recordAnswer({attemptId:'retry',mode:'grammar',questionId:'q',correct:true});
 assert.equal(c.activeReviewItems().length,2);
 assert.equal(engine.snapshot().events[2].correct,false);
});
test('submitted random listening rejects replay and shows transcript despite stale mock flag',async()=>{
 const {c,run}=boot();
 c.S={lang:'ja',view:'infinity',real:{active:true},infinity:{active:true,feedback:{ok:true}}};
 run(part('legacy-core.js','async function playListening','\n}')+'}');
 await c.playListening(1,false);
 run(read('listening-transcripts.js'));
 assert.ok(c.HARUMAL_TRANSCRIPTS.markup({script:'안녕하세요'},{submitted:true}));
 c.S.view='real';
 assert.equal(c.HARUMAL_TRANSCRIPTS.markup({script:'안녕하세요'},{submitted:true}),'');
});
test('bank analytics takes its grade and ID from the submitted attempt',()=>{
 const {c,run,engine}=boot(),rows=[];
 c.track=(name,row)=>rows.push({name,...row});
 run(part('product-growth.js','window.HARUMAL_ENGINE?.subscribe',"if(typeof window.t1Pick"));
 const attempt={attemptId:'t1:session:1',mode:'random',level:1,questionId:'M09-I-R-43',correct:true,selectedIndex:1,correctIndex:1,choiceOrder:[1,2,3,0]};
 engine.recordAnswer(attempt);engine.recordAnswer(attempt);
 assert.equal(rows.length,1);
 assert.equal(rows[0].questionId,attempt.questionId);assert.equal(rows[0].correct,true);
});
