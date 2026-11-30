const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const read=n=>fs.readFileSync(path.join(__dirname,'..',n),'utf8');
test('three-tab hub is final runtime owner and cached offline',()=>{assert.match(read('site-patch.js'),/'growth-learning-entrypoints.js',\s*'practice-sessions.js',\s*'learning-hub.js'/);assert.match(read('index.html'),/learning-hub.css\?v=/);for(const asset of ['learning-hub.js','learning-hub.css','assets/harumal/ui/vocab-diary-empty-v1.webp']){assert.ok(fs.existsSync(path.join(__dirname,'..',asset)));assert.ok(read('sw.js').includes(asset))}});
test('path preferences join durable recovery and backup without clearing old state',()=>{for(const f of ['storage-guard.js','product-polish.js'])assert.ok(read(f).includes("'harumalLearningPathV1'"));assert.doesNotMatch(read('learning-hub.js'),/localStorage\.(removeItem|clear)/);assert.match(read('learning-hub.js'),/oldStage=legacy==='topik1'/)});
test('resume uses existing session owner and guided recipes really exist',()=>{const src=read('learning-hub.js');assert.match(src,/tqSetLearningPath\('topik1'\);tqHomeContinue\(\)/);const data=require('../data/growth-learning.js');for(const id of ['meaning','gist','inference'])assert.ok(data.recipes.some(x=>x.id===id));assert.doesNotMatch(src,/HARUMAL_GROWTH.open\('vocab'\)/)});
test('settings have dismissal, focus trapping, inert restoration and no destructive opening',()=>{const src=read('learning-hub.js');for(const token of ['Escape','Tab','aria-modal','settingsReturn','priorOverflow','harumalSettings','inertNodes','focusKey'])assert.ok(src.includes(token));assert.doesNotMatch(src,/resetAll\(\)|malbitResetProgress\(\)/);assert.match(src,/if\(settingsOpen\)return/)});
test('activity rewards are read-only and incomplete curriculum/shop are disclosed',()=>{const src=read('learning-hub.js');assert.doesNotMatch(src,/HARUMAL_REWARDS\.(answer|stage|reset)/);assert.match(src,/not a fully authored end-to-end course/);assert.match(src,/coin shop and diary sticker purchases are not available yet/)});
const vm=require('node:vm');
function hub(seed={},blocked=false){const data=new Map(Object.entries(seed)),calls=[];const c={S:{view:'home',lang:'ko'},localStorage:{getItem:k=>data.get(k)||null,setItem:(k,v)=>{if(blocked)throw Error('quota');data.set(k,String(v))}},document:{getElementById:()=>null},render:()=>{},setView:v=>calls.push(v),tqSetLearningPath:v=>calls.push('path:'+v),tqHomeContinue:()=>calls.push('resume-owner'),tqSetLevel:v=>calls.push('level:'+v),tqStartMode:v=>calls.push('mode:'+v),harumalCourse:v=>calls.push('course:'+v),malbitOpenGrammar:()=>calls.push('grammar'),toast:t=>calls.push('toast'),HARUMAL_PRACTICE:{startRandom:(n,a)=>calls.push('random:'+n+':'+a),startMock:(n,a)=>calls.push('mock:'+n+':'+a),getActive:()=>null},HARUMAL_GROWTH:{open:v=>calls.push('growth:'+v)},addEventListener:()=>{}};c.window=c;vm.createContext(c);vm.runInContext(read('learning-hub.js'),c);return {api:c.HARUMAL_HUB,data,calls,c}}
test('fresh and returning learner paths resolve without writing progress',()=>{for(const [legacy,want] of [[null,'hangul'],['beginner','hangul'],['topik1','topik1'],['topik2','topik2']]){const {api,data}=hub(legacy?{malbitProductPrefsV1:JSON.stringify({learningPath:legacy})}:{});assert.equal(api.getState().stage,want);assert.equal(data.has('harumalLearningPathV1'),false)}});
test('hub guards untrusted stored preferences and only explicit selections persist',()=>{const {api,data,calls}=hub({harumalLearningPathV1:JSON.stringify({stage:'<script>',goal:'bogus',palette:'url(evil)'})});assert.equal(api.getState().stage,'hangul');assert.equal(api.getState().goal,'hangul');assert.equal(api.getState().palette,'mint');api.showStage('invalid');assert.equal(calls.length,0);api.chooseStage('topik1');assert.equal(api.getState().stage,'topik1');assert.equal(api.getState().goal,'topik1');assert.deepEqual(calls,['home']);assert.deepEqual(JSON.parse(data.get('harumalLearningPathV1')),{stage:'topik1',goal:'topik1',palette:'mint'})});
test('current stage starts its actual engine and TOPIK I delegates resume',()=>{for(const [stage,want] of [['hangul',['course:beginner']],['foundation',['grammar']],['topik1',['path:topik1','resume-owner']],['topik2',['growth:gist']],['advanced',['growth:inference']]]){const {api,calls}=hub({harumalLearningPathV1:JSON.stringify({stage})});api.continueLearning();assert.deepEqual(calls,want)}});
test('unavailable preference storage does not pretend a stage was selected',()=>{const {api,calls}=hub({},true);api.chooseStage('advanced');assert.deepEqual(calls,['toast']);assert.equal(api.getState().stage,'hangul')});

test('course continuation and Hangul preserve the independent saved exam-level preference',()=>{for(const value of [null,'1','2']){const seed={harumalLearningPathV1:JSON.stringify({stage:'topik1'})};if(value!==null)seed.topikQuestExamLevel=value;const {api,data,calls}=hub(seed);api.continueLearning();assert.deepEqual(calls,['path:topik1','resume-owner']);assert.equal(data.get('topikQuestExamLevel')??null,value);api.chooseStage('hangul');api.continueLearning();assert.equal(data.get('topikQuestExamLevel')??null,value);assert.equal(calls.at(-1),'course:beginner');}});

test('fullscreen travel escapes reading width and padding without changing other screens',()=>{const css=read('learning-hub.css');assert.match(css,/html body\.hubRedesign\.travel-rpg-active \.app,html body\.hubRedesign\.travel-rpg-active \.screen\.travelScreen\{max-width:none!important;margin:0;padding:0!important\}/);assert.match(css,/html body\.hubRedesign \.screen\{[^}]*max-width:680px!important/);});

test('writing feedback reserves its measured fixed-action clearance inside the hub',()=>{assert.match(read('learning-hub.css'),/html body\.hubRedesign \.screen\.wcScreen\.wcHasPrimary\{padding-bottom:var\(--wc-action-space,180px\)!important\}/);assert.match(read('writing-curriculum.js'),/setProperty\('--wc-action-space',\(barHeight\+bottom\+24\)\+'px'\)/);});

test('writing usability checks use the real settings picker and preserve learning evidence',()=>{const src=read('scripts/writing-usability-checks.mjs');assert.doesNotMatch(src,/querySelector\('\.wcLanguage'\)/);for(const part of ['harumalSettingsTrigger','harumalSettingsDialog','Input.dispatchKeyEvent','assertLanguagePicker','writing-settings-','language selection preserves the writing route'])assert.ok(src.includes(part));});


test('home leads with today\'s lesson hero, a conditional review banner, then the approved practice cards',()=>{const src=read('learning-hub.js'),home=src.slice(src.indexOf('function home(sc)'),src.indexOf('function areaTitle'));const order=[...home.matchAll(/menuCard\('([^']+)'/g)].map(x=>x[1]);assert.deepEqual(order,['path','practice','travel']);assert.match(home,/class="hubHeroCard"/);assert.match(home,/HARUMAL_HUB\.continueLearning\(\)/);assert.match(home,/reviewCount\?/);assert.match(home,/setView\('review'\)/);assert.match(home,/menuCard\('practice'/);assert.match(src,/function path\(sc\)[^\n]+data-hub-action="continue"/)});
test('explicit practice selection stays separate from the saved learning stage',()=>{const stage=JSON.stringify({stage:'advanced',goal:'advanced',palette:'mint'}),legacy=JSON.stringify({learningPath:'topik1'}),{api,data,calls}=hub({harumalLearningPathV1:stage,malbitProductPrefsV1:legacy,topikQuestExamLevel:'1'});api.openAreas('random');api.selectLevel(2);api.selectArea('writing');assert.deepEqual(calls,['randomAreas','random:2:writing']);assert.equal(data.get('harumalLearningPathV1'),stage);assert.equal(data.get('malbitProductPrefsV1'),legacy);assert.equal(data.get('topikQuestExamLevel'),'1')});
test('mock area selection waits for readiness confirmation and repeated starts are ignored',()=>{const {api,calls}=hub();api.openAreas('mock',2);api.selectArea('listening');assert.deepEqual(calls,['mockAreas','mockReady']);api.startMock();api.startMock();assert.deepEqual(calls,['mockAreas','mockReady','mock:2:listening']);assert.deepEqual(Array.from(api.mockInfo(2,'listening')),[50,60])});
test('TOPIK I rejects writing and random practice rejects full-exam requests',()=>{const {api,calls}=hub();api.openAreas('random',1);api.selectArea('writing');api.selectArea('full');api.selectArea('<script>');assert.deepEqual(calls,['randomAreas']);api.selectArea('reading');assert.equal(calls.at(-1),'random:1:reading');api.openAreas('mock',1);api.selectArea('writing');assert.equal(calls.at(-1),'mockAreas');api.selectArea('full');api.startMock();assert.equal(calls.at(-1),'mock:1:full')});
test('home and area cards have distinct light harmonious surfaces, shared by both modes',()=>{const css=read('learning-hub.css');assert.match(css,/--hub-menu-bg:#edf3ee/);assert.match(css,/--hub-area-bg:#eef3f7/);assert.match(css,/grid-auto-rows:1fr/);assert.match(css,/hubAreaCard\{[^}]*background:var\(--hub-area-bg\)/);assert.doesNotMatch(css,/mockAreas[^}]*--hub-area-bg|randomAreas[^}]*--hub-area-bg/)});

test('new original mock collection remains disabled until a complete reviewed set exists',()=>{
 const {api,calls,c}=hub();c.MALBIT_BANK={mockSets:(level,collection)=>Array.from({length:12},(_,i)=>({set:i+1,ready:collection==='legacy-original-v1',count:collection==='legacy-original-v1'?(level===1?70:104):0,expected:level===1?70:104,missingAudio:0}))};
 api.openAreas('mock',2);api.selectArea('reading');api.chooseCollection('original12-v1');api.chooseMockSet(1);assert.equal(api.startMock(),false);assert.ok(!calls.some(x=>x.startsWith('mock:')));
 c.MALBIT_BANK.mockSets=(level,collection)=>[{set:4,ready:true,count:104,expected:104,missingAudio:50}];let captured;c.HARUMAL_PRACTICE.startMock=(level,area,options)=>{captured={level,area,...options};return true};
 api.chooseMockSet(4);api.startMock();assert.deepEqual(captured,{level:2,area:'reading',collectionId:'original12-v1',mockSet:4});api.startMock();
});


test('saved and direct legacy exam routes normalize before any renderer runs without changing learner data',()=>{
 for(const [view,level] of [['realSetup',2],['t1setup',1]])for(const lang of ['ko','ja','en','zh']){
  const data=new Map([['topikQuestExamLevel','1'],['learner-record','unchanged']]),seen=[],starts=[];
  const c={S:{view,lang,real:{active:true,id:7},realAnswers:{read:{7:2}}},localStorage:{getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v)},document:{getElementById:()=>null},render:()=>seen.push(c.S.view),save:()=>{},setView:()=>{},addEventListener:()=>{},HARUMAL_PRACTICE:{getActive:()=>null,startMock:(n,a)=>starts.push([n,a])}};c.window=c;vm.createContext(c);vm.runInContext(read('learning-hub.js'),c);
  c.S.view=view;c.render();assert.deepEqual(seen,['mockAreas']);assert.equal(c.S.real.id,7);assert.equal(c.S.realAnswers.read[7],2);assert.equal(data.get('learner-record'),'unchanged');assert.equal(data.get('topikQuestExamLevel'),'1');
  c.HARUMAL_HUB.selectArea('reading');c.HARUMAL_HUB.startMock();assert.deepEqual(starts,[[level,'reading']]);
 }
});

test('learning goal and current stage stay one value from storage through settings changes',()=>{
 const stageOnly=hub({harumalLearningPathV1:JSON.stringify({stage:'foundation'})});
 assert.deepEqual({...stageOnly.api.getState()},{stage:'foundation',goal:'foundation',palette:'mint'});
 const goalOnly=hub({harumalLearningPathV1:JSON.stringify({goal:'topik2'})});
 assert.deepEqual({...goalOnly.api.getState()},{stage:'topik2',goal:'topik2',palette:'mint'});
 const legacyOnly=hub({malbitProductPrefsV1:JSON.stringify({learningPath:'topik2'})});
 assert.deepEqual({...legacyOnly.api.getState()},{stage:'topik2',goal:'topik2',palette:'mint'});
 const desynced=hub({harumalLearningPathV1:JSON.stringify({stage:'hangul',goal:'advanced',palette:'peach'})});
 assert.deepEqual({...desynced.api.getState()},{stage:'hangul',goal:'hangul',palette:'peach'});
 const progress={topikQuestV8:JSON.stringify({vocab:[{text:'여행'}],gameUnlock:5}),malbitBeginnerV1:JSON.stringify({known:['가','나']}),topikQuestExamLevel:'1'};
 const {api,data,calls}=hub({...progress,harumalLearningPathV1:JSON.stringify({stage:'hangul',goal:'hangul',palette:'mint'})});
 api.setGoal('advanced');
 assert.deepEqual({...api.getState()},{stage:'advanced',goal:'advanced',palette:'mint'});
 assert.deepEqual(JSON.parse(data.get('harumalLearningPathV1')),{stage:'advanced',goal:'advanced',palette:'mint'});
 assert.equal(data.get('topikQuestV8'),progress.topikQuestV8);
 assert.equal(data.get('malbitBeginnerV1'),progress.malbitBeginnerV1);
 assert.equal(data.get('topikQuestExamLevel'),'1');
 api.continueLearning();assert.deepEqual(calls,['growth:inference']);
 api.chooseStage('foundation');
 assert.deepEqual({...api.getState()},{stage:'foundation',goal:'foundation',palette:'mint'});
 api.showStage('topik1');
 assert.deepEqual(JSON.parse(data.get('harumalLearningPathV1')),{stage:'topik1',goal:'topik1',palette:'mint'});
});
