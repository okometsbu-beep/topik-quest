// MALBIT durable progress guard v1
(function(){
  'use strict';

  const SNAPSHOT_KEY='malbitRecoverySnapshotV1';
  const DURABLE_KEYS=Object.freeze([
    'topikQuestV8',
    'harumalWritingCurriculumV1',
    'harumalRewardsV1',
    'harumalQuestionReportsV1',
    'topikQuestTopik1Session','harumalLearningEngineV1',
    'harumalLearningPathV1','harumalGrowthLearningV1',
    'topikQuestExamLevel',
    'topikQuestShortsV1',
    'topikQuestTopik1GameV1',
    'malbitWrongReviewV3',
    'malbitLearningEventsV1',
    'malbitProductPrefsV1',
    'malbitOnboardingV1',
    'malbitBeginnerV1',
    'malbitStoryV1',
    'malbitTtsPrefsV1',
    'malbitDiagnosticV1',
    'malbitJourneyEventsV1',
    'malbitGrowthPrefsV1',
    'malbitInstallIdV1'
  ]);
  const PREFIXES=Object.freeze(['malbitBankRecent:','malbitBankAnswerSlot:','malbitNextMockSet:','harumalRewardsEvent:']);

  function readSnapshot(){
    try{
      const value=JSON.parse(localStorage.getItem(SNAPSHOT_KEY)||'null');
      return value?.schema===1&&value.storage&&typeof value.storage==='object'?value:null;
    }catch(error){return null}
  }
  function safeCore(raw){
    try{
      const value=JSON.parse(raw);
      if(!value||typeof value!=='object'||Array.isArray(value))return null;
      const copy={...value};
      delete copy.transCache;
      return JSON.stringify(copy);
    }catch(error){return null}
  }
  function coreWeight(raw){
    try{
      const value=JSON.parse(raw),count=entry=>entry&&typeof entry==='object'?Object.keys(entry).length:0;
      return (Array.isArray(value?.vocab)?value.vocab.length*20:0)
        +Math.max(0,Number(value?.gameUnlock||1)-1)
        +count(value?.gameAnswers)+count(value?.writing)+count(value?.writingHistory)+count(value?.rwAnswers)+count(value?.lsAnswers)
        +count(value?.realAnswers?.listen)+count(value?.realAnswers?.read)
        +(value?.infinity?1:0);
    }catch(error){return -1}
  }
  // Reward roots are replaceable caches; recovering an older snapshot must be additive.
  function rewardRoot(raw){
    try{const value=JSON.parse(raw);return value?.schema===1&&Array.isArray(value.events)&&value.events.every(event=>event&&typeof event.id==='string'&&Number.isSafeInteger(event.xp)&&Number.isSafeInteger(event.coins))?value:null}catch(error){return null}
  }
  function mergeRewardRoots(current,saved){
    const left=rewardRoot(current),right=rewardRoot(saved);
    if(!left)return current==null&&right?saved:current;
    if(!right)return current;
    const events=new Map(right.events.map(event=>[event.id,event]));
    left.events.forEach(event=>events.set(event.id,event));
    const union=[...events.values()],xp=union.reduce((sum,event)=>sum+event.xp,0),coins=union.reduce((sum,event)=>sum+event.coins,0);
    return JSON.stringify({...right,...left,events:union,xp,coins});
  }
  function trackedKeys(){
    const keys=new Set(DURABLE_KEYS);
    try{
      for(let index=0;index<localStorage.length;index++){
        const key=localStorage.key(index);
        if(PREFIXES.some(prefix=>String(key||'').startsWith(prefix)))keys.add(key);
      }
    }catch(error){}
    return [...keys];
  }
  // Import and recovery use the same conflict rules. Never splice two active exams.
  function merge(key,current,incoming){
    const b=JSON.parse(incoming);
    if(key==='harumalLearningEngineV1'&&(b?.schema!==1||!Array.isArray(b.events)))throw Error('Invalid learning ledger');
    if(!current)return incoming;
    let a;
    try{a=JSON.parse(current)}catch{return incoming}
    if(key==='topikQuestTopik1Session')return a?.ids?.length?current:incoming;
    if(key==='harumalQuestionReportsV1'){
      for(const [id,row] of Object.entries(b)){
        if(!Object.hasOwn(a,id)||String(row.updatedAt)>String(a[id].updatedAt))Object.defineProperty(a,id,{value:row,enumerable:true,configurable:true});
      }
      return JSON.stringify(a);
    }
    if(key==='malbitWrongReviewV3')return JSON.stringify({...b,...a,items:{...b.items,...a.items}});
    if(key==='malbitLearningEventsV1'){
      const seen=new Set(a.map(e=>e.key));
      return JSON.stringify([...a,...b.filter(e=>!seen.has(e.key))].sort((x,y)=>x.ts-y.ts));
    }
    if(key!=='harumalLearningEngineV1')return incoming;
    if(a?.schema!==1||!Array.isArray(a.events))return current;
    // A recovered card is a snapshot, not a new repetition. Keep the latest whole card.
    for(const [id,card] of Object.entries(b.cards||{})){
      const current=a.cards?.[id];
      if(!Number.isFinite(card?.lastAt)||current?.lastAt>=card.lastAt)continue;
      Object.defineProperty(a.cards??={},id,{value:card,enumerable:true,configurable:true});
    }
    const ids=new Set(a.events.map(e=>e.attemptId));
    for(const e of b.events){
      if(!e?.attemptId||ids.has(e.attemptId))continue;
      ids.add(e.attemptId);a.events.push(e);
      if(!/^\d{4}-\d{2}-\d{2}$/.test(e.localDate))continue;
      const day=(a.daily??={})[e.localDate]??={answered:0,correct:0,sessionsCompleted:0,modes:[]};
      if(!day.modes.includes(e.mode))day.modes.push(e.mode);
      if(e.gradable){day.answered++;if(e.correct)day.correct++}
    }
    a.events.sort((x,y)=>x.ts-y.ts);
    return JSON.stringify(a);
  }
  function capture(reason){
    const previous=readSnapshot(),storage={...(previous?.storage||{})};
    for(const key of trackedKeys()){
      try{
        const value=localStorage.getItem(key);
        if(value==null)continue;
        const safe=key==='topikQuestV8'?safeCore(value):value;
        if(safe!=null){
          if(key==='harumalRewardsV1'){
            // Preserve a healthy recovery copy if the replaceable current cache is corrupt.
            storage[key]=rewardRoot(safe)?mergeRewardRoots(safe,storage[key]):(storage[key]||safe);
          }else storage[key]=safe;
        }
      }catch(error){}
    }
    try{
      localStorage.setItem(SNAPSHOT_KEY,JSON.stringify({schema:1,capturedAt:new Date().toISOString(),reason:String(reason||'auto'),storage}));
      return true;
    }catch(error){return false}
  }
  function restore(){
    const snapshot=readSnapshot();
    if(!snapshot)return[];
    const restored=[];
    for(const [key,value] of Object.entries(snapshot.storage)){
      if(!DURABLE_KEYS.includes(key)&&!PREFIXES.some(prefix=>key.startsWith(prefix)))continue;
      try{
        const current=localStorage.getItem(key);
        if(['harumalLearningEngineV1','harumalQuestionReportsV1','topikQuestTopik1Session'].includes(key)){
          const combined=merge(key,current,String(value));
          if(combined!==current){localStorage.setItem(key,combined);restored.push(key)}
          continue;
        }
        if(key==='harumalRewardsV1'&&current!=null){
          const merged=mergeRewardRoots(current,String(value));
          if(merged!==current){localStorage.setItem(key,merged);restored.push(key)}
          continue;
        }
        const missing=current==null;
        const broken=key==='topikQuestV8'&&safeCore(current)==null;
        const suspiciousCore=key==='topikQuestV8'&&coreWeight(current)===0&&coreWeight(value)>0;
        if(missing||broken||suspiciousCore){
          localStorage.setItem(key,String(value));
          restored.push(key);
        }
      }catch(error){}
    }
    if(restored.includes('topikQuestV8')){
      try{if(typeof S==='object')Object.assign(S,JSON.parse(localStorage.getItem('topikQuestV8')||'{}'))}catch(error){}
    }
    return restored;
  }
  function forgetSession(){
    const snapshot=readSnapshot();
    if(snapshot){delete snapshot.storage.topikQuestTopik1Session;localStorage.setItem(SNAPSHOT_KEY,JSON.stringify(snapshot))}
  }
  function clear(){
    try{localStorage.removeItem(SNAPSHOT_KEY)}catch(error){}
  }

  const restored=restore();
  capture(restored.length?'recovered':'startup');
  window.MALBIT_STORAGE_GUARD=Object.freeze({snapshotKey:SNAPSHOT_KEY,durableKeys:DURABLE_KEYS,merge,capture,restore,forgetSession,clear});
  window.addEventListener?.('pagehide',()=>capture('pagehide'));
  document.addEventListener?.('visibilitychange',()=>{if(document.visibilityState==='hidden')capture('hidden')});
  window.setInterval?.(()=>capture('interval'),20000);
  if(restored.length)console.info('[MALBIT storage] recovered',restored.join(', '));
})();
