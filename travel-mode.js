// MALBIT Travel Mode · data-driven Seoul route runtime
(function(){
  'use strict';

  // Keep the legacy key permanently: existing Story progress becomes Seoul route progress.
  const STORAGE_KEY='malbitStoryV1';
  const DEFAULT_SKIN='traveler-blue';
  const PACKS=Array.isArray(window.MALBIT_TRAVEL_PACKS)?window.MALBIT_TRAVEL_PACKS:[];
  const HUBS=Array.isArray(window.MALBIT_TRAVEL_HUBS)?window.MALBIT_TRAVEL_HUBS:[];
  const RPG=window.MALBIT_TRAVEL_RPG||null;
  const SELECTED=Object.create(null);
  const TRANSCRIPTS=Object.create(null);
  const RPG_EVENT_OPEN=Object.create(null);
  const RPG_NOTICE=Object.create(null);
  const RPG_MOTION={busy:false,queue:[],timer:null,token:0,pendingInteraction:false};
  const RPG_HOLD={timer:null,direction:null,pointerId:null};
  const RPG_CUE={timer:null,token:0,active:null};
  const RPG_STEP_MS=110;
  const RPG_SETTLE_MS=0;
  const RPG_CAMERA_SCALE=1.2;
  const RPG_GAME_OVER_ASSET='assets/art/travel/rpg/travel-stamina-game-over-v1.webp';
  let RPG_CAMERA_FRAME=0;
  const HUB_ORDER=Object.create(null);
  const HUB_BUDGET=Object.create(null);
  const HUB_DIALOGUE_STEP=Object.create(null);
  const HUB_COMPOSE_RESULT=Object.create(null);
  const METRIC_KEYS=Object.freeze({
    routeStarted:'routeStarts',
    routeCompleted:'routeCompletions',
    myeongdongEntered:'myeongdongEntries',
    exchangeSession:'exchangeSessions',
    priceQuestStarted:'priceQuestStarts',
    priceQuestCompleted:'priceQuestCompletions'
  });

  if(!PACKS.length){console.error('[MALBIT travel] travel pack missing');return}

  const h=value=>String(value??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  const lang=()=>['ko','ja','en','zh'].includes(S.lang)?S.lang:'ko';
  const l=value=>typeof value==='string'?value:(value?.[lang()]||value?.ko||'');
  const flag=()=>window.LANGS?.[lang()]?.flag||({ko:'🇰🇷',ja:'🇯🇵',en:'🇺🇸',zh:'🇨🇳'})[lang()]||'🌐';
  const now=()=>new Date().toISOString();
  const packById=id=>PACKS.find(pack=>pack.id===id)||null;
  const hubByRoute=id=>HUBS.find(hub=>hub.routeId===id)||null;
  const sceneById=(pack,id)=>pack?.scenes?.find(scene=>scene.id===id)||null;
  const routeScene=(scene,state)=>{
    const variant=scene?.routeVariants?.[state?.route];
    return variant?{...scene,...variant}:scene;
  };
  const questionScenes=pack=>pack.scenes.filter(scene=>scene.type==='question');
  const correctCount=state=>Object.values(state?.answers||{}).filter(answer=>answer?.correct).length;
  const answeredCount=state=>Object.keys(state?.answers||{}).length;
  const won=value=>{
    const amount=Math.max(0,Number(value)||0).toLocaleString('ko-KR');
    return lang()==='ja'?`${amount}旅ウォン`:lang()==='en'?`${amount} travel won`:lang()==='zh'?`${amount}旅行韩元`:`${amount}원`;
  };
  const clock=value=>{const minutes=((Number(value)||0)%1440+1440)%1440;return`${String(Math.floor(minutes/60)).padStart(2,'0')}:${String(minutes%60).padStart(2,'0')}`};

  function notify(message){
    if(typeof toast==='function')return toast(message);
    console.info('[MALBIT travel]',message);
  }
  function cancelAudio(){
    try{if(window.MALBIT_TTS)window.MALBIT_TTS.cancel();else speechSynthesis.cancel()}catch(error){}
  }
  function resetViewport(){
    const reset=()=>{try{window.scrollTo?.({top:0,left:0,behavior:'auto'})}catch(error){try{window.scrollTo?.(0,0)}catch(innerError){}}};
    try{requestAnimationFrame(reset)}catch(error){reset()}
  }
  function cancelRpgMotion(){
    RPG_MOTION.token+=1;
    RPG_MOTION.busy=false;
    RPG_MOTION.queue.length=0;
    RPG_MOTION.pendingInteraction=false;
    if(RPG_MOTION.timer&&typeof clearTimeout==='function')clearTimeout(RPG_MOTION.timer);
    RPG_MOTION.timer=null;
    stopRpgHold();
  }
  function stopRpgHold(){
    RPG_HOLD.direction=null;RPG_HOLD.pointerId=null;
    if(RPG_HOLD.timer&&typeof clearInterval==='function')clearInterval(RPG_HOLD.timer);
    RPG_HOLD.timer=null;
  }
  function clearRpgCue(){
    RPG_CUE.token+=1;
    if(RPG_CUE.timer&&typeof clearTimeout==='function')clearTimeout(RPG_CUE.timer);
    RPG_CUE.timer=null;RPG_CUE.active=null;
    const shell=document.querySelector?.('.travelRpgShell');
    if(shell){delete shell.dataset.cueKind;delete shell.dataset.cuePhase;shell.classList.remove('is-cue-active')}
    document.querySelector?.('.travelRpgViewport')?.removeAttribute?.('aria-busy');
  }
  function emitRpgCue(stage){
    if(!stage)return;
    const detail=Object.freeze({kind:stage.kind,phase:stage.phase,sound:stage.sound,vibration:Object.freeze([...(stage.vibration||[])])});
    const hooks=window.MALBIT_TRAVEL_CUE_HOOKS;
    try{if(hooks?.sound===true&&typeof hooks.playSound==='function')hooks.playSound(detail.sound,detail)}catch(error){}
    try{if(hooks?.vibration===true&&typeof hooks.vibrate==='function')hooks.vibrate([...detail.vibration],detail)}catch(error){}
    try{if(typeof window.dispatchEvent==='function'&&typeof window.CustomEvent==='function')window.dispatchEvent(new CustomEvent('malbit:travel-cue',{detail}))}catch(error){}
  }
  function applyRpgCue(stage){
    if(!stage)return;
    RPG_CUE.active=stage;
    const shell=document.querySelector?.('.travelRpgShell'),viewport=shell?.querySelector?.('.travelRpgViewport');
    if(shell){shell.dataset.cueKind=stage.kind;shell.dataset.cuePhase=stage.phase;shell.classList.add('is-cue-active')}
    viewport?.setAttribute?.('aria-busy','true');
    emitRpgCue(stage);
  }
  function playRpgCue(type,detail,commit){
    const plan=RPG?.cuePlan?.(type,detail)||null;
    clearRpgCue();
    if(!plan){commit();return}
    const token=RPG_CUE.token;
    const settle=()=>{
      if(token!==RPG_CUE.token)return;
      commit();
      if(!plan.settle)return clearRpgCue();
      const show=()=>{
        if(token!==RPG_CUE.token)return;
        applyRpgCue(plan.settle);
        if(typeof setTimeout!=='function'||window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return clearRpgCue();
        RPG_CUE.timer=setTimeout(()=>{if(token===RPG_CUE.token)clearRpgCue()},plan.settle.duration);
      };
      if(typeof requestAnimationFrame==='function')requestAnimationFrame(show);else show();
    };
    applyRpgCue(plan.enter);
    if(typeof setTimeout!=='function'||window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return settle();
    RPG_CUE.timer=setTimeout(settle,plan.enter.duration);
  }
  function revealFeedback(){
    const reveal=()=>{try{document.querySelector('.travelFeedback')?.scrollIntoView({block:'nearest',behavior:'auto'})}catch(error){}};
    try{requestAnimationFrame(reveal)}catch(error){reveal()}
  }
  function resetTransient(pack){
    cancelRpgMotion();clearRpgCue();
    for(const scene of pack.scenes){delete SELECTED[scene.id];delete TRANSCRIPTS[scene.id];delete RPG_EVENT_OPEN[scene.id];delete RPG_NOTICE[scene.id]}
  }
  function normalizeMetrics(value){
    const raw=value&&typeof value==='object'?value:{};
    return{
      version:2,
      routeStarts:Math.max(0,Number(raw.routeStarts)||0),
      routeCompletions:Math.max(0,Number(raw.routeCompletions)||0),
      myeongdongEntries:Math.max(0,Number(raw.myeongdongEntries)||0),
      exchangeSessions:Math.max(0,Number(raw.exchangeSessions)||0),
      priceQuestStarts:Math.max(0,Number(raw.priceQuestStarts)||0),
      priceQuestCompletions:Math.max(0,Number(raw.priceQuestCompletions)||0),
      priceQuestWrongSubmissions:Math.max(0,Number(raw.priceQuestWrongSubmissions)||0),
      priceQuestWalletTotal:Math.max(0,Number(raw.priceQuestWalletTotal)||0)
    };
  }
  function normalizeMeasurement(value){
    const raw=value&&typeof value==='object'?value:{};
    return{
      routeStarted:!!raw.routeStarted,
      routeCompleted:!!raw.routeCompleted,
      myeongdongEntered:!!raw.myeongdongEntered,
      exchangeSession:!!raw.exchangeSession,
      priceQuestStarted:!!raw.priceQuestStarted,
      priceQuestCompleted:!!raw.priceQuestCompleted
    };
  }
  function recordMilestones(store,state,names){
    store.metrics=normalizeMetrics(store.metrics);
    state.measurement=normalizeMeasurement(state.measurement);
    for(const name of names){
      const key=METRIC_KEYS[name];
      if(!key||state.measurement[name])continue;
      state.measurement[name]=true;
      store.metrics[key]+=1;
    }
  }
  function recordMetricAggregates(store,aggregates){
    store.metrics=normalizeMetrics(store.metrics);
    const wrong=Math.max(0,Number(aggregates?.priceQuestWrongSubmissions)||0);
    store.metrics.priceQuestWrongSubmissions+=wrong;
    if(Number.isFinite(Number(aggregates?.priceQuestWalletAfterCompletion))){
      store.metrics.priceQuestWalletTotal+=Math.max(0,Number(aggregates.priceQuestWalletAfterCompletion));
    }
  }
  const metricRate=(part,total)=>total?Math.round(part/total*100):null;
  function metricsSnapshot(store=readStore()){
    const metrics=normalizeMetrics(store.metrics);
    return Object.freeze({
      ...metrics,
      completionRate:metricRate(metrics.routeCompletions,metrics.routeStarts),
      myeongdongEntryRate:metricRate(metrics.myeongdongEntries,metrics.routeCompletions),
      collectibleExchangeRate:metricRate(metrics.exchangeSessions,metrics.myeongdongEntries),
      priceQuestCompletionRate:metricRate(metrics.priceQuestCompletions,metrics.priceQuestStarts),
      priceQuestAverageWallet:metrics.priceQuestCompletions?Math.round(metrics.priceQuestWalletTotal/metrics.priceQuestCompletions):null,
      localOnly:true
    });
  }
  const metricPercent=value=>value===null?'—':`${value}%`;
  function priceQuestFeedback(metrics){
    const rate=metricPercent(metrics.priceQuestCompletionRate);
    const wrong=metrics.priceQuestWrongSubmissions;
    const wallet=metrics.priceQuestAverageWallet===null?'—':won(metrics.priceQuestAverageWallet);
    if(!metrics.priceQuestStarts)return{
      title:l({ko:'기록이 쌓이면 여기서 연습 요령을 알려드려요',ja:'記録がたまると、ここに練習のコツが出ます',en:'Practice guidance will appear after your first try',zh:'完成首次尝试后，这里会显示练习建议'}),
      body:l({ko:'가격표를 읽고 가격 × 개수 → 예산 − 합계 순서로 계산해 보세요.',ja:'値札を読み、「値段×個数 → 予算−合計」の順で計算してみよう。',en:'Read the price board, then calculate price × quantity → budget − total.',zh:'读取价目表后，按价格×数量→预算−合计的顺序计算。'})
    };
    if(!metrics.priceQuestCompletions)return{
      title:l({ko:'아직 진행 중이에요. 합계를 먼저 만드세요',ja:'まだ途中です。まず合計を作ろう',en:'Still in progress: find the total first',zh:'仍在进行中：先算出合计'}),
      body:l({ko:`완료율 ${rate} · 완료 전 오답 ${wrong}회. 가격 × 개수를 구한 뒤 예산에서 빼세요.`,ja:`完了率${rate}・完了前の誤答${wrong}回。値段×個数を出してから、予算から引こう。`,en:`Completion ${rate} · ${wrong} wrong tries before clear. Multiply price by quantity, then subtract from the budget.`,zh:`完成率${rate} · 完成前错答${wrong}次。先计算价格×数量，再从预算中减去。`})
    };
    if(wrong>0)return{
      title:l({ko:'계산을 두 단계로 나누면 실수를 줄일 수 있어요',ja:'計算を2段階に分けると、ミスを減らせます',en:'Split the calculation into two steps',zh:'把计算分成两步可减少失误'}),
      body:l({ko:`완료율 ${rate} · 오답 ${wrong}회 · 완료 후 평균 ${wallet}. 가격 × 개수, 그다음 예산 − 합계 순서로 확인하세요.`,ja:`完了率${rate}・誤答${wrong}回・完了後の平均${wallet}。値段×個数、そのあと予算−合計の順で確認しよう。`,en:`Completion ${rate} · ${wrong} wrong tries · average after clear ${wallet}. Check price × quantity, then budget − total.`,zh:`完成率${rate} · 错答${wrong}次 · 完成后平均${wallet}。先检查价格×数量，再检查预算−合计。`})
    };
    if(metrics.priceQuestCompletionRate===100)return{
      title:l({ko:'계산 순서를 안정적으로 지켰어요',ja:'計算の順番を安定して守れています',en:'Your calculation order is consistent',zh:'计算顺序保持得很稳定'}),
      body:l({ko:`완료율 ${rate} · 오답 0회 · 완료 후 평균 ${wallet}. 다음에는 먼저 남길 여행 원을 정해 보세요.`,ja:`完了率${rate}・誤答0回・完了後の平均${wallet}。次は、残したい旅ウォンを先に決めてみよう。`,en:`Completion ${rate} · 0 wrong tries · average after clear ${wallet}. Next, decide how much travel won to keep first.`,zh:`完成率${rate} · 错答0次 · 完成后平均${wallet}。下次先决定要保留多少旅行韩元。`})
    };
    return{
      title:l({ko:'시작한 문제를 끝까지 마무리해 보세요',ja:'始めた問題を最後まで仕上げよう',en:'Finish each attempt you start',zh:'把已开始的题目完成到底'}),
      body:l({ko:`완료율 ${rate} · 오답 0회 · 완료 후 평균 ${wallet}. 개수를 정한 뒤 합계와 잔액을 차례로 확인하세요.`,ja:`完了率${rate}・誤答0回・完了後の平均${wallet}。個数を決めたら、合計と残高を順に確認しよう。`,en:`Completion ${rate} · 0 wrong tries · average after clear ${wallet}. After choosing a quantity, check the total and balance in order.`,zh:`完成率${rate} · 错答0次 · 完成后平均${wallet}。决定数量后，依次检查合计和余额。`})
    };
  }
  function metricsMarkup(store){
    const metrics=metricsSnapshot(store);
    const routeLabels=[
      [l({ko:'코스 시작',ja:'コース開始',en:'Route starts',zh:'路线开始'}),String(metrics.routeStarts)],
      [l({ko:'완주율',ja:'完走率',en:'Completion',zh:'完成率'}),metricPercent(metrics.completionRate)],
      [l({ko:'명동 진입률',ja:'明洞到達率',en:'Myeongdong entry',zh:'明洞进入率'}),metricPercent(metrics.myeongdongEntryRate)],
      [l({ko:'교환 경험률',ja:'交換体験率',en:'Exchange use',zh:'兑换体验率'}),metricPercent(metrics.collectibleExchangeRate)]
    ];
    const priceLabels=[
      [l({ko:'가격 퀘스트 완료율',ja:'値段クエスト完了率',en:'Price quest completion',zh:'价格任务完成率'}),metricPercent(metrics.priceQuestCompletionRate)],
      [l({ko:'완료 전 오답 제출',ja:'完了前の誤答',en:'Wrong tries before clear',zh:'完成前错答'}),String(metrics.priceQuestWrongSubmissions)],
      [l({ko:'완료 후 평균 잔액',ja:'完了後の平均残高',en:'Average wallet after clear',zh:'完成后平均余额'}),metrics.priceQuestAverageWallet===null?'—':won(metrics.priceQuestAverageWallet)]
    ];
    const feedback=priceQuestFeedback(metrics);
    const grid=(labels,kind='')=>`<div class="travelMetricsGrid ${kind}"${kind?' aria-label="'+h(l({ko:'명동 가격 퀘스트 기록',ja:'明洞の値段クエスト記録',en:'Myeongdong price quest record',zh:'明洞价格任务记录'}))+'"':''}>${labels.map(([label,value])=>`<div class="travelMetric"><b>${h(value)}</b><small>${h(label)}</small></div>`).join('')}</div>`;
    return`<details class="travelMetrics"><summary class="travelMetricsSummary"><span><small>LOCAL LEARNING SIGNALS</small><b id="travel-metrics-title">${h(l({ko:'이 기기의 여행 기록',ja:'この端末の旅記録',en:'Travel record on this device',zh:'此设备的旅行记录'}))}</b></span><em>${h(l({ko:'기록 보기',ja:'旅記録を見る',en:'View record',zh:'查看记录'}))}</em></summary>${grid(routeLabels)}<div class="travelMetricsSubhead">${h(l({ko:'명동 가격 퀘스트',ja:'明洞の値段クエスト',en:'Myeongdong price quest',zh:'明洞价格任务'}))}</div>${grid(priceLabels,'price')}<div class="travelMetricFeedback" role="note"><small>${h(l({ko:'이 기록으로 보는 학습 한마디',ja:'この記録からの学習ヒント',en:'Learning tip from this record',zh:'根据此记录的学习提示'}))}</small><b>${h(feedback.title)}</b><p>${h(feedback.body)}</p></div><p>${h(l({ko:'이 기기에만 숫자로 저장하며 외부로 전송하지 않습니다.',ja:'この端末内に数値だけを保存し、外部へ送信しません。',en:'Only numeric totals are stored on this device and never sent outside.',zh:'仅以数字保存在本设备，不会发送到外部。'}))}</p></details>`;
  }
  function firstActionMarkup(pack,state){
    if(state)return'';
    const scene=pack.scenes.find(item=>item.type==='question');
    if(!scene)return'';
    return`<section class="travelFirstAction" aria-labelledby="travel-first-action-title"><small id="travel-first-action-title">${h(l({ko:'첫 행동',ja:'最初の行動',en:'First action',zh:'第一个行动'}))}</small><dl><div><dt>${h(l({ko:'어디서',ja:'どこで',en:'Where',zh:'地点'}))}</dt><dd>${h(l(scene.location))}</dd></div><div><dt>${h(l({ko:'누구에게 · 무엇을',ja:'誰に・何をする',en:'Who · What',zh:'对象 · 行动'}))}</dt><dd>${h(l(scene.title))}</dd></div></dl><p>${h(l(scene.context))}</p></section>`;
  }
  function readStore(){
    try{
      const parsed=JSON.parse(localStorage.getItem(STORAGE_KEY)||'null');
      if(parsed&&parsed.version===1&&parsed.episodes&&typeof parsed.episodes==='object')return normalizeStore(parsed);
    }catch(error){}
    return normalizeStore({version:1,activePackId:PACKS[0].id,episodes:{}});
  }
  function normalizeStore(store){
    const unlocked=new Set(Array.isArray(store.avatar?.unlocked)?store.avatar.unlocked:[DEFAULT_SKIN]);
    unlocked.add(DEFAULT_SKIN);
    for(const pack of PACKS){
      const state=store.episodes?.[pack.id];
      if(!state?.completed)continue;
      if(pack.rewardSkin)unlocked.add(pack.rewardSkin);
      if(pack.perfectSkin&&Math.max(Number(state.bestScore)||0,correctCount(state))===pack.questionCount)unlocked.add(pack.perfectSkin);
    }
    const equipped=unlocked.has(store.avatar?.equipped)?store.avatar.equipped:DEFAULT_SKIN;
    store.avatar={equipped,unlocked:[...unlocked]};
    store.metrics=normalizeMetrics(store.metrics);
    return store;
  }
  function writeStore(store){
    try{
      localStorage.setItem(STORAGE_KEY,JSON.stringify(normalizeStore(store)));
      window.MALBIT_STORAGE_GUARD?.capture?.('travel');
    }catch(error){}
  }
  function normalizeHubState(value){
    const raw=value&&typeof value==='object'?value:{};
    const quests=raw.quests&&typeof raw.quests==='object'?raw.quests:{};
    return{
      screen:['hub','dialogue','order','result'].includes(raw.screen)?raw.screen:'ending',
      activeEvent:typeof raw.activeEvent==='string'?raw.activeEvent:null,
      quests,
      attempts:Math.max(0,Number(raw.attempts)||0),
      lastAttemptCorrect:raw.lastAttemptCorrect===false?false:null,
      lastPurchase:typeof raw.lastPurchase==='string'?raw.lastPurchase:null
    };
  }
  function normalizeDialogueState(value,scene){
    const raw=value&&typeof value==='object'?value:{};
    const turnCount=Math.max(1,scene?.dialogueLesson?.turns?.length||1);
    const firstWrong=raw.firstWrong!==null&&raw.firstWrong!==''&&Number.isInteger(Number(raw.firstWrong))?Number(raw.firstWrong):null;
    return{
      step:Math.max(1,Math.min(turnCount,Number(raw.step)||1)),
      attempts:Math.max(0,Number(raw.attempts)||0),
      firstWrong:firstWrong>=0&&firstWrong<4?firstWrong:null,
      translation:raw.translation===true,
      completed:raw.completed===true
    };
  }
  function normalizeState(pack,value){
    if(!value||value.packId!==pack.id||!sceneById(pack,value.sceneId))return null;
    value.answers=value.answers&&typeof value.answers==='object'?value.answers:{};
    value.practice=value.practice&&typeof value.practice==='object'?value.practice:{};
    value.orders=value.orders&&typeof value.orders==='object'?value.orders:{};
    value.evidence=Array.isArray(value.evidence)?value.evidence.filter(id=>sceneById(pack,id)||String(id).startsWith('hub:')):[];
    value.visited=Array.isArray(value.visited)?value.visited.filter(id=>sceneById(pack,id)):[];
    value.wallet=Math.max(0,Number(value.wallet??pack.startWallet)||0);
    value.clockMinutes=Number.isFinite(Number(value.clockMinutes))?Number(value.clockMinutes):new Date().getHours()*60+new Date().getMinutes();
    value.inventory=Array.isArray(value.inventory)?value.inventory:[];
    value.dialogues=value.dialogues&&typeof value.dialogues==='object'?value.dialogues:{};
    for(const scene of pack.scenes.filter(item=>item.dialogueLesson))value.dialogues[scene.id]=normalizeDialogueState(value.dialogues[scene.id],scene);
    value.myeongdong=normalizeHubState(value.myeongdong);
    value.measurement=normalizeMeasurement(value.measurement);
    if(RPG)value.exploration=RPG.normalizeProgress(pack.id,value.exploration,value.sceneId);
    return value;
  }
  function readState(pack){return normalizeState(pack,readStore().episodes[pack.id])}
  function writeState(state,milestones=[],aggregates=null){
    const store=readStore();
    recordMilestones(store,state,milestones);
    recordMetricAggregates(store,aggregates);
    store.activePackId=state.packId;
    store.episodes[state.packId]=state;
    writeStore(store);
  }
  function activePack(){
    const store=readStore();
    return packById(store.activePackId)||PACKS[0];
  }
  function newState(pack,previous){
    const state={
      version:1,rewardSessionId:window.HARUMAL_REWARDS?.newSession('travel'),packId:pack.id,sceneId:pack.scenes[0].id,route:null,
      answers:{},orders:{},practice:{...(previous?.practice||{})},dialogues:{},evidence:[],visited:[pack.scenes[0].id],
      wallet:Number(pack.startWallet)||0,clockMinutes:new Date().getHours()*60+new Date().getMinutes(),inventory:Array.from(new Set(Array.isArray(previous?.inventory)?previous.inventory:[])),spent:[],
      completed:false,startedAt:now(),updatedAt:now(),completedAt:null,
      bestScore:Math.max(Number(previous?.bestScore)||0,previous?.completed?correctCount(previous):0),
      clears:Number(previous?.clears)||0,perfectBonusClaimed:!!previous?.perfectBonusClaimed,
      measurement:normalizeMeasurement(null)
    };
    if(RPG){
      const discoveries=Array.isArray(previous?.exploration?.discoveries)?previous.exploration.discoveries:[];
      state.exploration=RPG.normalizeProgress(pack.id,{discoveries},state.sceneId);
    }
    state.myeongdong=normalizeHubState(previous?.myeongdong);
    state.myeongdong.screen='ending';
    return state;
  }
  function recordTravel(state,slot,q,correct,assisted=false,outcome){
    if(!window.HARUMAL_ENGINE)return;
    const sessionId=state.rewardSessionId||`travel:${state.packId}:${state.startedAt}`;
    const counts=state.learningAttempts??={},attemptOrdinal=counts[slot]=(counts[slot]||0)+1;
    window.HARUMAL_ENGINE.recordAnswer({attemptId:`${sessionId}:${slot}:${attemptOrdinal}`,sessionId,sessionSlotId:slot,
      attemptOrdinal,mode:'travel',skill:q.section||'travel',level:q.level,questionId:q.bankId||q.id||slot,selectedIndex:q.selectedIndex,correctIndex:q.answerIndex,choiceOrder:q.choiceOrder,correct,assisted,outcome});
  }
  function rewardTravelAnswer(state,slot,question,correct,assisted=false){
    recordTravel(state,slot,question,correct,assisted);
    if(!window.HARUMAL_REWARDS)return;
    if(!state.rewardSessionId){state.rewardSessionId=`travel:legacy:${state.packId}:${state.startedAt||0}`;writeState(state)}
    return window.HARUMAL_REWARDS.answer({source:'travel',sessionId:state.rewardSessionId,slot,question,correct,assisted});
  }
  function current(){
    const pack=activePack();
    let state=readState(pack);
    if(!state){state=newState(pack);writeState(state)}
    return{pack,state,scene:routeScene(sceneById(pack,state.sceneId),state)};
  }
  function move(state,pack,next){
    if(!sceneById(pack,next))return false;
    delete RPG_EVENT_OPEN[state.sceneId];delete RPG_NOTICE[state.sceneId];
    state.sceneId=next;
    if(RPG)state.exploration=RPG.normalizeProgress(pack.id,state.exploration,next);
    if(!state.visited.includes(next))state.visited.push(next);
    state.updatedAt=now();
    writeState(state);
    cancelAudio();
    render();
    resetViewport();
    return true;
  }
  function traveler(pack,state){
    const choice=sceneById(pack,'approach')?.choices?.find(item=>item.id===state.route);
    return choice?l(choice.title):l({ko:'첫 서울 여행자',ja:'はじめてのソウル旅人',en:'First-time Seoul Traveler',zh:'首尔初游者'});
  }
  function questionNumber(pack,scene){return questionScenes(pack).findIndex(item=>item.id===scene.id)+1}
  function cleanScript(value){
    return String(value||'').replace(/(^|\n)[^:\n]{1,45}:\s*/gu,'$1').replace(/\n{3,}/g,'\n\n').trim();
  }
  const ATTACHED_TOKENS=new Set(['은','는','이','가','을','를','에','에서','도','와','과','으로','로','부터','까지',',','.','?','!']);
  function composedSentence(tokens){
    let sentence='';
    for(const raw of tokens){
      const token=String(raw||'').trim();if(!token)continue;
      if(sentence&&(ATTACHED_TOKENS.has(token)||/^[,.?!]/u.test(token)))sentence+=token;
      else sentence+=`${sentence?' ':''}${token}`;
    }
    return sentence.replace(/\s+([,.?!])/gu,'$1').replace(/\s+/g,' ').trim();
  }
  function compactSentence(value){return String(value||'').replace(/[\s“”"']/gu,'').trim()}
  function compositionResult(event,tokens){
    const phrase=composedSentence(tokens),canonical=composedSentence(event.answer||[]);
    if(compactSentence(phrase)===compactSentence(canonical))return{grade:'full',phrase,response:event.success};
    for(const accepted of event.accepted||[]){
      try{if(new RegExp(accepted.pattern,'u').test(phrase))return{grade:'partial',phrase,response:accepted.response}}catch(error){}
    }
    return{grade:'invalid',phrase,response:event.explanation};
  }
  function tokenKind(token){
    if(ATTACHED_TOKENS.has(token))return'particle';
    if(/(?:요[?.!]?|니다[?.!]?|세요[?.!]?|싶어요[?.!]?|왔어요[?.!]?|감사합니다[.!]?|안녕하세요[!]?)$/u.test(token))return'ending';
    return'word';
  }
  function travelCoachMarkup(scene,q,answer,explanation){
    const coach=q.coach;if(!coach)return `<p>${h(explanation)}</p>`;
    const wrong=(q.choices||[]).map((choice,index)=>({choice,index,reason:coach.traps[q.choiceOrder?.[index]??index]})).filter(x=>x.index!==q.answerIndex&&x.reason);
    const selected=wrong.find(x=>x.index===answer.selected),others=wrong.filter(x=>x!==selected);
    const row=x=>`<div><b lang="ko">${h(x.choice.ko||l(x.choice))}</b><p>${h(l(x.reason))}</p></div>`;
    return `<section class="travelTutor"><div><small>${h(l({ko:'정답 근거',ja:'正解の根拠',en:'Why this answer',zh:'正确依据'}))}</small><p>${h(l(coach.evidence))}</p></div>${selected?`<div><small>${h(l({ko:'내가 고른 답',ja:'選んだ答え',en:'Your chosen answer',zh:'你选的答案'}))}</small>${row(selected)}</div>`:''}<div><small>${h(l({ko:'다음에도 쓰는 풀이',ja:'次にも使える考え方',en:'Use this next time',zh:'下次也能用的解题方法'}))}</small><p>${h(l(coach.method))}</p></div><details><summary>${h(l({ko:'다른 보기와 비교',ja:'ほかの選択肢と比較',en:'Compare other choices',zh:'比较其他选项'}))}</summary>${others.map(row).join('')}</details></section>`;
  }
  function assetPath(pack,group,key){
    if(!key)return'';
    return pack.assets?.[group]?.[key]||hubByRoute(pack.id)?.assets?.[group]?.[key]||'';
  }
  function practiceQuestion(pack,id){
    for(const scene of pack.scenes)for(const item of [scene,...Object.values(scene.routeVariants||{})])if(item.question?.bankId===id)return item.question;
    return null;
  }
  function normalizePhrase(value){return String(value||'').normalize('NFC').replace(/[\p{P}\p{Z}\s]/gu,'')}
  function recallEntries(){
    const store=readStore(),entries=[];
    for(const pack of PACKS)for(const [id,item] of Object.entries(store.episodes[pack.id]?.practice||{}))if(practiceQuestion(pack,id)?.coach&&Number.isFinite(item?.nextDueAt))entries.push({pack,id,...item});
    return entries.sort((a,b)=>a.nextDueAt-b.nextDueAt);
  }
  function recallSummary(){const entries=recallEntries();return{total:entries.length,due:entries.filter(x=>x.nextDueAt<=Date.now()).length}}
  function practiceContext(){const pack=activePack(),state=readState(pack),session=state?.practiceSession,q=practiceQuestion(pack,session?.bankId);return{pack,state,session,q}}
  function recordPractice(state,session,outcome){
    if(outcome!=='reveal')recordTravel(state,'recall:'+session.bankId,{bankId:session.bankId},outcome==='match',session.revealed);
    const old=state.practice[session.bankId]||{},unaided=outcome==='match'&&!session.revealed;
    state.practice[session.bankId]={attempts:(Number(old.attempts)||0)+(session.recorded?0:1),unaidedMatches:(Number(old.unaidedMatches)||0)+(unaided?1:0),lastPracticedAt:Date.now(),nextDueAt:Date.now()+(unaided?86400000:600000),lastOutcome:unaided?'unaided':'with-example'};
    session.recorded=true;
  }
  function renderPractice(sc){
    const {state,session,q}=practiceContext();
    if(!q?.coach||!session){sc.innerHTML=`<button class="travelPrimary" onclick="setView('travel')">${h(l({ko:'여행 코스로',ja:'旅のコースへ',en:'Travel course',zh:'旅行课程'}))}</button>`;return}
    const answered=!!session.outcome,shown=session.revealed||answered,unaided=session.outcome==='match'&&!session.revealed;
    sc.innerHTML=`<section class="travelPractice"><small>${h(l({ko:'답을 가리고 떠올리기',ja:'答えを隠して思い出す',en:'Recall without the answer',zh:'隐藏答案后回想'}))}</small><h1>${h(l(q.coach.recall.prompt))}</h1><p>${h(l({ko:'예문을 떠올려 써보세요. 다른 자연스러운 표현도 가능합니다. 이 비교는 문법 채점이 아닙니다.',ja:'例文を思い出して書きましょう。ほかの自然な表現も使えます。この比較は文法の採点ではありません。',en:'Try recalling the example. Other natural expressions are possible; this comparison is not a grammar grade.',zh:'试着回想例句。也可以使用其他自然的表达；此比较不是语法评分。'}))}</p><form onsubmit="event.preventDefault();malbitTravelPracticeCheck()"><label for="travel-phrase">${h(l({ko:'한국어로 써보기',ja:'韓国語で書いてみる',en:'Try writing in Korean',zh:'试着用韩语写'}))}</label><input id="travel-phrase" lang="ko" maxlength="120" autocomplete="off" value="${h(session.draft||'')}" oninput="malbitTravelPracticeDraft(this.value)" ${answered?'disabled':''}><button class="travelPrimary" type="submit" ${answered?'disabled':''}>${h(l({ko:'예문과 비교하기',ja:'例文と比べる',en:'Compare with the example',zh:'与例句比较'}))}</button></form>${shown?`<div class="travelPracticeResult" role="status"><b>${h(answered?(session.outcome==='match'?l({ko:'예문과 같아요',ja:'例文と一致しました',en:'Matches the example',zh:'与例句一致'}):l({ko:'예문과 표현을 비교해 보세요',ja:'例文と表現を比べてみましょう',en:'Compare your wording with the example',zh:'请比较你的表达与例句'})):l({ko:'예문을 확인했어요',ja:'例文を確認しました',en:'Example revealed',zh:'已查看例句'}))}</b><p lang="ko">${h(q.coach.recall.phrase)}</p><small>${h(unaided?l({ko:'도움 없이 입력했어요. 24시간 뒤 홈에서 다시 떠올려요.',ja:'自力で入力できました。24時間後、ホームでもう一度。',en:'Recalled unaided. Revisit it from Home in 24 hours.',zh:'已独立输入。24小时后从首页再次回想。'}):l({ko:'예문을 참고한 연습으로 기록해요. 10분 뒤 홈에서 다시 만나요.',ja:'例文を参考にした練習として記録します。10分後、ホームでもう一度。',en:'Recorded as practice with the example. Revisit from Home in 10 minutes.',zh:'记录为参考例句的练习。10分钟后从首页再次练习。'}))}</small></div>`:''}${!shown?`<button class="travelTextButton" onclick="malbitTravelPracticeReveal()">${h(l({ko:'아직 어렵다면 예문 보기',ja:'難しければ例文を見る',en:'Need help? Show the example',zh:'有困难？查看例句'}))}</button>`:''}<button class="travelTextButton" onclick="malbitTravelPracticeClose()">${h(session.kind==='inline'?l({ko:'여행으로 돌아가기',ja:'旅に戻る',en:'Return to the trip',zh:'返回旅程'}):l({ko:'홈으로',ja:'ホームへ',en:'Back home',zh:'返回首页'}))}</button></section>`;
  }
  window.malbitTravelPracticeOpen=()=>{
    const {pack,state,scene}=current();if(!state.answers[scene.id]||!scene.question?.coach)return;
    state.practiceSession={bankId:scene.question.bankId,kind:'inline',draft:'',revealed:false,outcome:null};
    writeState(state);cancelAudio();setView('travelRecall');resetViewport();
  };
  window.malbitTravelRecallOpen=()=>{
    const entry=recallEntries().find(x=>x.nextDueAt<=Date.now());if(!entry)return setView('travel');
    const state=readState(entry.pack);if(!state)return;
    state.practiceSession={bankId:entry.id,kind:'review',draft:'',revealed:false,outcome:null};
    writeState(state);cancelAudio();setView('travelRecall');resetViewport();
  };
  window.malbitTravelPracticeDraft=value=>{const {state,session}=practiceContext();if(!session||session.outcome)return;session.draft=String(value).slice(0,120);writeState(state)};
  window.malbitTravelPracticeCheck=()=>{const {state,session,q}=practiceContext();if(!q?.coach||!session||session.outcome||!session.draft?.trim())return;session.outcome=normalizePhrase(session.draft)===normalizePhrase(q.coach.recall.phrase)?'match':'compare';recordPractice(state,session,session.outcome);writeState(state);render()};
  window.malbitTravelPracticeReveal=()=>{const {state,session,q}=practiceContext();if(!q?.coach||!session||session.outcome||session.revealed)return;session.revealed=true;recordPractice(state,session,'reveal');writeState(state);render()};
  window.malbitTravelPracticeClose=()=>{const {state,session}=practiceContext();if(!state)return setView('travel');const inline=session?.kind==='inline';delete state.practiceSession;writeState(state);if(inline)RPG_EVENT_OPEN[state.sceneId]=true;setView(inline?'travelPlay':'home');resetViewport()};
  function propImage(pack,key,className=''){
    const src=assetPath(pack,'props',key);
    return src?`<img class="${h(className)}" src="${h(src)}" alt="" loading="eager">`:'';
  }
  function mapMarkup(pack,state,compact=false){
    const allStops=Array.isArray(pack.map?.stops)?pack.map.stops:[];
    const stops=state?.route==='taxi'?allStops.filter(stop=>stop.id!=='seoul-station'):allStops;
    const activeScene=state?routeScene(sceneById(pack,state.sceneId),state):null;
    const matched=stops.findIndex(stop=>stop.id===activeScene?.stop);
    const active=state?.completed?Math.max(0,stops.length-1):Math.max(0,matched);
    return `<section class="travelMap ${compact?'compact':''}" style="--travel-stops:${stops.length}" aria-label="${h(l({ko:'서울 여행 지도',ja:'ソウル旅行マップ',en:'Seoul travel map',zh:'首尔旅行地图'}))}"><div class="travelMapLine"><i style="width:${stops.length>1?Math.round(active/(stops.length-1)*100):100}%"></i></div>${stops.map((stop,index)=>{const open=index<=active,done=index<active||state?.completed,current=index===active&&!state?.completed,src=assetPath(pack,'props',stop.asset);return `<div class="travelStop ${open?'open':'locked'} ${done?'done':''} ${current?'current':''}"><span>${src?`<img src="${h(src)}" alt="">`:`<b>${h(stop.id)}</b>`}</span><b>${h(l(stop.name))}</b><small>${done?'DONE':current?h(l({ko:'현재',ja:'いま',en:'NOW',zh:'当前'})):h(l({ko:'잠김',ja:'未開放',en:'LOCKED',zh:'未解锁'}))}</small></div>`}).join('')}</section>`;
  }
  function skinById(pack,id){return pack.skins?.find(skin=>skin.id===id)||pack.skins?.[0]}
  function worldMarkup(pack,state,scene,answer){
    const world=scene.world;if(!world)return'';
    const store=readStore(),skin=skinById(pack,store.avatar.equipped),background=assetPath(pack,'backgrounds',world.background),npc=assetPath(pack,'npcs',world.npc);
    const props=(world.props||[]).map((key,index)=>propImage(pack,key,`travelWorldProp prop-${String(key).replace(/[^a-z0-9-]/gi,'').toLowerCase()} prop-${index}`)).join('');
    const reaction=answer?l(answer.correct?scene.success:scene.recovery):'';
    const reward=!scene.question&&answer?.correct&&answer.earned?`<div class="travelWorldReward">${propImage(pack,'travelWon','')}<b>+${h(won(answer.earned))}</b></div>`:'';
    const item=answer?.correct&&answer.itemReward?`<div class="travelWorldItem">${propImage(pack,answer.itemReward,'')}<small>${h(l({ko:'수집품 획득',ja:'コレクション獲得',en:'COLLECTED',zh:'获得收藏品'}))}</small></div>`:'';
    return `<div class="travelWorld ${answer?answer.correct?'is-success':'is-recovery':''}" data-background="${h(world.background||'')}">${background?`<img class="travelWorldBg" src="${h(background)}" alt="">`:''}${props}${npc?`<img class="travelWorldNpc" src="${h(npc)}" alt="">`:''}${skin?.image?`<img class="travelWorldPlayer" src="${h(skin.image)}" alt="">`:''}<div class="travelWorldFloor"></div>${reward}${item}${reaction?`<p class="travelWorldReaction">${h(reaction)}</p>`:''}</div>`;
  }
  function avatarMarkup(pack,store){
    const equipped=skinById(pack,store.avatar.equipped),unlocked=new Set(store.avatar.unlocked);
    return `<section class="travelAvatar"><div class="travelAvatarHead"><div><small>MY TRAVELER</small><h2>${h(l({ko:'내 여행자',ja:'わたしの旅人',en:'My Traveler',zh:'我的旅行者'}))}</h2></div><span>${unlocked.size}/${pack.skins.length}</span></div><div class="travelAvatarStage" style="--avatar-accent:${h(equipped.accent)}"><img src="${h(equipped.image)}" alt=""><b>${h(l(equipped.name))}</b></div><div class="travelSkinGrid">${pack.skins.map(skin=>{const open=unlocked.has(skin.id),on=skin.id===equipped.id;return `<button class="${on?'on':''}" ${open?'':'disabled'} onclick="malbitTravelEquip('${h(skin.id)}')"><i style="--skin:${h(skin.accent)}"><img src="${h(skin.image)}" alt=""></i><span>${h(l(skin.name))}</span><small>${open?(on?h(l({ko:'착용 중',ja:'着用中',en:'Equipped',zh:'已装备'})):h(l({ko:'갈아입기',ja:'着替える',en:'Wear',zh:'换装'}))):h(skin.unlock==='perfect'?l({ko:'전부 정답 보상',ja:'全問正解報酬',en:'All-correct reward',zh:'全对奖励'}):l({ko:'코스 완료 보상',ja:'コース完了報酬',en:'Route-clear reward',zh:'路线完成奖励'}))}</small></button>`}).join('')}</div></section>`;
  }
  function ensureQuestion(pack,state,scene){
    if(scene.question){
      const q=scene.question;
      return{source:q,display:{...q,choiceOrder:q.choices.map((_,index)=>index)}};
    }
    const source=window.MALBIT_BANK?.byId(scene.bankId);
    if(!source)return null;
    let order=state.orders[scene.id];
    if(!Array.isArray(order)||order.length!==source.options.length){
      order=window.MALBIT_BANK.freshOrder(source.id);
      state.orders[scene.id]=Array.from(order);
      state.updatedAt=now();
      writeState(state);
    }
    return{source,display:window.MALBIT_BANK.present(source,order)};
  }
  function commonTop(pack,state,scene){
    const total=pack.questionCount,answered=answeredCount(state),score=correctCount(state);
    const eventOpen=!!RPG_EVENT_OPEN[scene?.id],back=eventOpen?'malbitTravelCloseEvent()':'malbitTravelBack()';
    const backLabel=eventOpen?l({ko:'구역 지도로',ja:'エリアマップへ',en:'Back to area map',zh:'返回区域地图'}):l({ko:'여행 지도',ja:'旅マップ',en:'Travel map',zh:'旅行地图'});
    return`<header class="travelTop"><button class="travelBack" onclick="${back}" aria-label="${h(backLabel)}">‹</button><div><small>${h(pack.badge)} · BEGINNER</small><b>${h(l(pack.title))}</b></div><button class="travelLang" onclick="event.stopPropagation();flagMenu()" aria-label="${h(l({ko:'설명 언어 바꾸기',ja:'説明言語を変更',en:'Change explanation language',zh:'切换解析语言'}))}">${flag()}</button></header><div class="travelCaseMeta"><span>${h(traveler(pack,state))}</span><b>${score}/${total} ${h(l({ko:'정답',ja:'正解',en:'correct',zh:'答对'}))}</b></div><div class="travelWallet"><span><small>${h(l({ko:'게임 재화',ja:'ゲーム内通貨',en:'GAME CURRENCY',zh:'游戏货币'}))}</small><b>${h(won(state.wallet))}</b></span><span><small>${h(l({ko:'여행 시각',ja:'旅の時刻',en:'TRIP TIME',zh:'旅行时间'}))}</small><b>${h(clock(state.clockMinutes))}</b></span></div><div class="travelProgress" aria-label="${answered}/${total}"><i style="width:${Math.min(100,answered/total*100)}%"></i></div>${scene?.location?`<div class="travelLocation">● ${h(l(scene.location))}</div>`:''}`;
  }
  function koreanCopy(scene){
    return`<blockquote class="travelKorean" lang="ko">${h(scene.korean)}</blockquote>${scene.support?`<p class="travelSupport ${lang()==='ko'?'ko':''}">${h(l(scene.support))}</p>`:''}`;
  }
  function clueMarkup(scene,answer){
    if(!scene.clue)return'';
    return`<div class="travelClue ${answer?.correct?'found':'missed'}"><div><small>${answer?.correct?h(l({ko:'스탬프 획득',ja:'スタンプ獲得',en:'Stamp earned',zh:'获得印章'})):h(l({ko:'여행 기록에 저장',ja:'旅の記録に保存',en:'Saved to journey',zh:'已保存到旅行记录'}))}</small><b>${h(l(scene.clue.label))}</b><p>${h(l(scene.clue.detail))}</p></div></div>`;
  }
  function notebook(pack,state){
    const items=state.inventory.filter(key=>assetPath(pack,'props',key));
    if(!items.length)return'';
    const hub=hubByRoute(pack.id);
    const labels={
      airportMap:{ko:'인천공항 안내 지도',ja:'仁川空港ガイドマップ',en:'Incheon Airport map',zh:'仁川机场指南地图'},
      transitCard:{ko:'명동행 교통카드',ja:'明洞行き交通カード',en:'Myeongdong transit card',zh:'明洞方向交通卡'},
      'myeongdong-first-stamp':{ko:'명동 첫 여행 스탬프',ja:'明洞はじめて旅スタンプ',en:'First Myeongdong stamp',zh:'明洞首次旅行印章'}
    };
    for(const item of hub?.exchange||[])labels[item.id]=item.name;
    return`<details class="travelNotebook"><summary><b>${h(l({ko:'여행 가방',ja:'旅のバッグ',en:'Travel bag',zh:'旅行背包'}))}</b><em>${items.length} ITEM</em></summary><div>${items.map(key=>`<p>${propImage(pack,key,'')}<b>${h(l(labels[key]||{ko:key,ja:key,en:key,zh:key}))}</b><small>COLLECTED</small></p>`).join('')}</div></details>`;
  }
  function renderHub(sc){
    navActive('home');
    const store=readStore(),focus=PACKS[0],focusState=readState(focus);
    const cards=PACKS.map(pack=>{
      const state=readState(pack),answered=answeredCount(state),score=correctCount(state),complete=!!state?.completed,hub=hubByRoute(pack.id);
      const hasNextQuest=complete&&hub&&Object.values(hub.events).some(event=>!hubQuestDone(state,event.id));
      const action=!state?l({ko:'서울 여행 시작',ja:'ソウル旅を始める',en:'Start Seoul journey',zh:'开始首尔旅行'}):hasNextQuest?l({ko:'명동 다음 퀘스트',ja:'明洞の次のクエストへ',en:'Next Myeongdong quest',zh:'前往明洞下个任务'}):complete?l({ko:'완주 기록 보기',ja:'完走記録を見る',en:'View journey record',zh:'查看旅行记录'}):l({ko:'여행 이어가기',ja:'旅を続ける',en:'Continue journey',zh:'继续旅行'});
      const primaryAction=hasNextQuest?`malbitTravelContinue('${h(pack.id)}')`:`malbitTravelStart('${h(pack.id)}',false)`;
      return`<article class="travelEpisodeCard" style="--travel-accent:${h(pack.cover.accent)}"><div class="travelEpisodeArt pixel"><img src="${h(pack.cover.image)}" alt="" width="960" height="640"><i>${h(pack.badge)}</i></div><div class="travelEpisodeBody"><div class="travelEpisodeFlags"><span>BEGINNER</span><span>${h(l(pack.duration))}</span>${complete?`<span class="clear">ROUTE CLEAR</span>`:''}</div><h2>${h(l(pack.title))}</h2><p>${h(l(pack.description))}</p>${firstActionMarkup(pack,state)}${state?`<div class="travelEpisodeStats"><span>${h(l({ko:'미션',ja:'ミッション',en:'Missions',zh:'任务'}))} ${answered}/${pack.questionCount}</span><span>${h(won(state.wallet))}</span></div>`:''}<button class="travelPrimary" onclick="${primaryAction}">${action} <b>→</b></button>${state?`<button class="travelTextButton" onclick="malbitTravelRestart('${h(pack.id)}')">${h(l({ko:'코스 처음부터',ja:'コースを最初から',en:'Restart route',zh:'重新开始路线'}))}</button>`:''}</div></article>`;
    }).join('');
    sc.innerHTML=`<div class="travelHub"><header class="travelHubHead"><button onclick="setView('home')">‹</button><div><small>LEARN · TRAVEL · COLLECT</small><h1>${h(l({ko:'여행모드',ja:'旅行モード',en:'Travel Mode',zh:'旅行模式'}))}</h1><p>${h(l({ko:'말하고, 표지를 찾고, 발권하며 서울을 직접 여행하세요.',ja:'話して、標識を探して、発券しながらソウルを旅しよう。',en:'Speak, find signs, and use the ticket machine as you travel Seoul.',zh:'通过对话、找标志和购票，亲自游览首尔。'}))}</p></div><button class="travelLang" onclick="event.stopPropagation();flagMenu()" aria-label="${h(l({ko:'설명 언어 바꾸기',ja:'説明言語を変更',en:'Change explanation language',zh:'切换解析语言'}))}">${flag()}</button></header><section class="travelHubBanner"><div><small>KOREA ROUTE 001</small><b>${h(l({ko:'인천공항 T1 → 명동',ja:'仁川空港 T1 → 明洞',en:'Incheon Airport T1 → Myeongdong',zh:'仁川机场 T1 → 明洞'}))}</b><p>${h(l({ko:'6개 현장 미션 · 이동 선택 · 수집품 · 무료 의상',ja:'現地6ミッション・移動選択・コレクション・無料衣装',en:'6 field missions · route choice · collectibles · free outfit',zh:'6个现场任务 · 路线选择 · 收藏品 · 免费服装'}))}</p></div></section>${mapMarkup(focus,focusState)}<div class="travelSectionTitle"><b>${h(l({ko:'첫 번째 여행 코스',ja:'最初の旅行コース',en:'First travel route',zh:'第一条旅行路线'}))}</b><span>${PACKS.length} ROUTE</span></div>${cards}${avatarMarkup(focus,store)}${metricsMarkup(store)}<article class="travelComingSoon"><span>02</span><div><b>${h(l({ko:'다음 서울 지역',ja:'次のソウルエリア',en:'Next Seoul area',zh:'下一个首尔区域'}))}</b><p>${h(l({ko:'남은 여행 원·시간·수집품을 그대로 들고 다음 역으로 이어집니다.',ja:'残った旅ウォン・時間・コレクションを持って次の駅へ進みます。',en:'Carry your travel won, time, and collection to the next station.',zh:'携带剩余旅行韩元、时间和收藏前往下一站。'}))}</p></div><em>LOCKED</em></article></div>`;
  }
  function renderNarrative(sc,pack,state,scene){
    sc.innerHTML=`<div class="travelPlay">${commonTop(pack,state,scene)}<article class="travelSceneCard"><div class="travelChapter">AREA ${scene.chapter}</div><h1>${h(l(scene.title))}</h1>${worldMarkup(pack,state,scene)}${koreanCopy(scene)}<button class="travelPrimary" onclick="malbitTravelNext()">${h(l({ko:'여행 계속',ja:'旅を続ける',en:'Continue journey',zh:'继续旅行'}))} <b>→</b></button></article>${notebook(pack,state)}</div>`;
  }
  function renderChoice(sc,pack,state,scene){
    sc.innerHTML=`<div class="travelPlay">${commonTop(pack,state,scene)}<article class="travelSceneCard"><div class="travelChapter">CHOOSE YOUR ROUTE</div><h1>${h(l(scene.title))}</h1>${worldMarkup(pack,state,scene)}${koreanCopy(scene)}<div class="travelRoutes">${scene.choices.map(choice=>{const locked=Number(choice.cost)>state.wallet,src=assetPath(pack,'props',choice.asset);return`<button onclick="malbitTravelChoose('${h(choice.id)}')" ${locked?'disabled':''}>${src?`<img src="${h(src)}" alt="">`:`<span>${h(choice.code||choice.id)}</span>`}<div><b>${h(l(choice.label))}</b><small>${h(l(choice.detail))}</small><strong>${h(won(choice.cost))} · ${h(choice.durationMinutes)} MIN</strong>${locked?`<small class="need">${h(l({ko:`${won(choice.cost-state.wallet)} 더 필요`,ja:`あと${won(choice.cost-state.wallet)}必要`,en:`Need ${won(choice.cost-state.wallet)} more`,zh:`还需${won(choice.cost-state.wallet)}`}))}</small>`:''}</div><em>${locked?'LOCK':'›'}</em></button>`}).join('')}</div><details class="travelFacts"><summary>${h(l({ko:'실제 교통 정보 출처',ja:'実際の交通情報の出典',en:'Real transport sources',zh:'真实交通信息来源'}))}</summary>${pack.sources.map(source=>`<a href="${h(source.url)}" target="_blank" rel="noopener">${h(source.label)}</a>`).join('')}</details></article></div>`;
  }
  function renderQuestion(sc,pack,state,scene){
    const payload=ensureQuestion(pack,state,scene);
    if(!payload){sc.innerHTML=`<div class="travelFatal">${h(l({ko:'문항을 불러오지 못했습니다.',ja:'問題を読み込めませんでした。',en:'Could not load this question.',zh:'无法加载题目。'}))}<button onclick="malbitTravelBack()">BACK</button></div>`;return}
    const q=payload.display,answer=state.answers[scene.id],picked=answer?answer.selected:SELECTED[scene.id],listening=q.section==='listening',script=cleanScript(q.script),showTranscript=!!TRANSCRIPTS[scene.id],interaction=scene.interaction||'quiz',lesson=scene.dialogueLesson,dialogue=lesson?normalizeDialogueState(state.dialogues?.[scene.id],scene):null,dialogueReady=!lesson||dialogue.step>=lesson.turns.length;
    const explanation=answer?(q.explanationI18n?.[lang()]||q.explanationI18n?.ko||''):'';
    const choices=q.choices.map((choice,index)=>{
      const selected=picked===index,correct=!!answer&&index===q.answerIndex,wrong=!!answer&&selected&&!answer.correct,asset=scene.choiceAssets?.[index],src=assetPath(pack,'props',asset),ko=String(choice?.ko||l(choice)).replace(/^[①②③④]\s*/u,''),revealTranslation=!!answer&&lang()!=='ko'&&(selected||correct),translation=revealTranslation?String(l(choice)).replace(/^[①②③④]\s*/u,''):'';
      return`<button class="travelAnswer ${selected?'selected':''} ${correct?'correct':''} ${wrong?'wrong':''}" onclick="malbitTravelSelect(${index})" ${answer?'disabled':''}>${src?`<img src="${h(src)}" alt="">`:`<span>${index+1}</span>`}<span class="travelAnswerCopy"><b lang="ko">${h(ko)}</b>${translation?`<small>${h(translation)}</small>`:''}</span></button>`;
    }).join('');
    const visibleTurns=lesson?lesson.turns.slice(Math.max(0,dialogue.step-3),dialogue.step):[];
    const dialogueMaterial=lesson?`<section class="travelDialogueLesson" data-dialogue-step="${dialogue.step}" data-dialogue-attempts="${dialogue.attempts}"><div class="travelDialogueFlow">${visibleTurns.map((turn,index)=>`<div class="${turn.role==='player'?'player':'npc'} ${index===visibleTurns.length-1?'current':''}"><small>${h(turn.role==='player'?l({ko:'나',ja:'あなた',en:'YOU',zh:'你'}):l(lesson.speaker))}</small><p lang="ko">${h(turn.korean)}</p>${dialogue.translation?`<span>${h(l(turn.support))}</span>`:''}</div>`).join('')}</div><div class="travelDialogueTools"><button class="travelTextButton" onclick="malbitTravelDialogueTranslation()">${h(dialogue.translation?l({ko:'번역 숨기기',ja:'訳を隠す',en:'Hide translation',zh:'隐藏翻译'}):l({ko:'필요할 때 번역 보기',ja:'必要なときだけ訳を見る',en:'Show translation when needed',zh:'需要时查看翻译'}))}</button>${dialogueReady?'':`<button class="travelPrimary travelDialogueNext" onclick="malbitTravelLessonNext()">${h(l({ko:'대화 계속',ja:'会話を続ける',en:'Continue conversation',zh:'继续对话'}))} <b>→</b></button>`}</div>${dialogue.attempts?`<div class="travelDialogueHint" role="status"><small>${h(l({ko:`단서 ${Math.min(dialogue.attempts,lesson.hints.length)}단계`,ja:`ヒント ${Math.min(dialogue.attempts,lesson.hints.length)}`,en:`Hint ${Math.min(dialogue.attempts,lesson.hints.length)}`,zh:`提示 ${Math.min(dialogue.attempts,lesson.hints.length)}`}))}</small><p lang="ko">${h(lesson.hints[Math.min(dialogue.attempts,lesson.hints.length)-1].ko)}</p>${dialogue.translation?`<span>${h(l(lesson.hints[Math.min(dialogue.attempts,lesson.hints.length)-1]))}</span>`:''}</div>`:''}</section>`:(listening?`<div class="travelListen"><button onclick="malbitTravelSpeak()"><span>▶</span><b>${h(l({ko:'한국어 듣기',ja:'韓国語を聞く',en:'Play Korean audio',zh:'播放韩语'}))}</b></button><button class="transcript" onclick="malbitTravelToggleTranscript()">${showTranscript?h(l({ko:'대본 닫기',ja:'スクリプトを閉じる',en:'Hide transcript',zh:'隐藏文本'})):h(l({ko:'대본 보기',ja:'スクリプトを見る',en:'Show transcript',zh:'查看文本'}))}</button>${showTranscript?`<p lang="ko">${h(script)}</p>`:''}</div>`:`${q.passage?`<div class="travelPassage" lang="ko">${h(q.passage)}</div>`:''}`);
    const feedback=answer?`<div class="travelFeedback ${answer.correct?'good':'bad'}" role="status"><div><b>${h(answer.correct?l({ko:`성공 · +${won(answer.earned)}`,ja:`成功・+${won(answer.earned)}`,en:`Success · +${won(answer.earned)}`,zh:`成功 · +${won(answer.earned)}`}):l({ko:`힌트로 해결 · ${answer.delayMinutes}분 경과`,ja:`ヒントで解決・${answer.delayMinutes}分経過`,en:`Solved with hints · ${answer.delayMinutes} min passed`,zh:`借助提示解决 · 经过${answer.delayMinutes}分钟`}))}</b>${travelCoachMarkup(scene,q,answer,explanation)}${q.coach?.recall?`<div class="travelPracticePreview"><small>${h(l(q.coach.recall.prompt))}</small><p lang="ko">${h(q.coach.recall.phrase)}</p></div><button class="travelPracticeLaunch" onclick="malbitTravelPracticeOpen()">${h(l({ko:'답을 가리고 한 문장 써보기',ja:'答えを隠して1文書いてみる',en:'Hide the answer and try a sentence',zh:'隐藏答案，试写一句话'}))}</button>`:''}</div></div>${clueMarkup(scene,answer)}<button class="travelPrimary" onclick="malbitTravelNext()">${scene.next==='ending'?h(l({ko:'명동에 도착하기',ja:'明洞に到着',en:'Reach Myeongdong',zh:'抵达明洞'})):h(l({ko:'다음 행동',ja:'次の行動',en:'Next action',zh:'下一步行动'}))} <b>→</b></button>`:dialogueReady?`<button class="travelPrimary ${Number.isInteger(picked)?'ready':''}" onclick="malbitTravelSubmit()">${h(l({ko:'핵심어 확인',ja:'キーワードを確認',en:'Check keyword',zh:'确认关键词'}))}</button>`:'';
    sc.innerHTML=`<div class="travelPlay travelQuestionPlay">${commonTop(pack,state,scene)}<article class="travelQuestionCard ${lesson?'travelDialogueQuestion':''}"><div class="travelQuestionNo"><span>MISSION ${questionNumber(pack,scene)} / ${pack.questionCount}</span><em>${h(lesson?'NPC TALK':interaction.toUpperCase())}</em></div><h1>${h(l(scene.title))}</h1>${lesson?'':`${worldMarkup(pack,state,scene,answer)}<p class="travelContext">${h(l(scene.context))}</p>`}${dialogueMaterial}${dialogueReady?`<div class="travelPrompt"><small>${h(l(scene.instruction||q.instruction))}</small><b lang="ko">${h(q.prompt)}</b></div><div class="travelAnswers ${h(interaction)} ${answer?'answered':''}">${choices}</div>`:''}${feedback}</article>${notebook(pack,state)}</div>`;
  }
  function activeHubEvent(hub,state){
    const minute=((Number(state.clockMinutes)||0)%1440+1440)%1440;
    const timed=minute>=hub.events.daytime.from&&minute<hub.events.daytime.to?hub.events.daytime:hub.events.evening;
    const followup=Object.values(hub.events).find(event=>event.followup&&!hubQuestDone(state,event.id));
    return hubQuestDone(state,timed.id)&&followup?followup:timed;
  }
  function hubQuestDone(state,eventId){return !!state.myeongdong?.quests?.[eventId]?.completed}
  function anyHubQuestDone(state){return Object.values(state.myeongdong?.quests||{}).some(quest=>quest?.completed)}
  function hubWorld(pack,state,hub,event,answer){
    const scene={world:{...hub.world,npc:event.npc},success:event.success,recovery:event.explanation};
    const sign=event.signLabel?`<div class="travelWorldSign ${answer?.correct?'lit':''}"><small>EXIT 6</small><b lang="ko">${answer?.correct?h(event.signLabel.ko):'＿ ＿ ＿'}</b></div>`:'';
    return `<div class="travelMyeongdongWorld">${worldMarkup(pack,state,scene,answer)}${sign}</div>`;
  }
  function exchangeAvailability(item,event,state){
    if(state.inventory.includes(item.id))return{disabled:true,status:l({ko:'수집 완료',ja:'収集済み',en:'COLLECTED',zh:'已收藏'}),kind:'owned'};
    if(item.unlock==='evening'&&event.id!=='vendor-order')return{disabled:true,status:l({ko:'저녁 이벤트',ja:'夜イベント',en:'EVENING EVENT',zh:'夜间活动'}),kind:'locked'};
    if(item.unlock==='sign'&&!hubQuestDone(state,'myeongdong-station-sign'))return{disabled:true,status:l({ko:'표지판 미션 필요',ja:'標識ミッションが必要',en:'SIGN MISSION REQUIRED',zh:'需完成标牌任务'}),kind:'locked'};
    if(item.unlock==='quest'&&!anyHubQuestDone(state))return{disabled:true,status:l({ko:'NPC 퀘스트 필요',ja:'NPCクエストが必要',en:'NPC QUEST REQUIRED',zh:'需完成NPC任务'}),kind:'locked'};
    if(Number(item.cost)>state.wallet)return{disabled:true,status:l({ko:'여행 원 부족',ja:'旅ウォン不足',en:'NOT ENOUGH',zh:'旅行韩元不足'}),kind:'locked'};
    return{disabled:false,status:l({ko:'교환하기',ja:'交換する',en:'EXCHANGE',zh:'兑换'}),kind:'open'};
  }
  function exchangeMarkup(pack,state,hub,event){
    return `<section class="travelExchange" aria-labelledby="travel-exchange-title"><div class="travelSectionTitle"><div><small>${h(l({ko:'게임 재화 전용 · 결제 없음',ja:'ゲーム内通貨のみ・決済なし',en:'GAME CURRENCY ONLY · NO PAYMENT',zh:'仅限游戏货币 · 无支付'}))}</small><b id="travel-exchange-title">${h(l({ko:'명동 여행 원 교환소',ja:'明洞 旅ウォン交換所',en:'Myeongdong travel exchange',zh:'明洞旅行韩元兑换处'}))}</b></div><span>${hub.exchange.filter(item=>state.inventory.includes(item.id)).length}/${hub.exchange.length}</span></div><div class="travelExchangeGrid">${hub.exchange.map(item=>{const availability=exchangeAvailability(item,event,state);return `<button class="travelExchangeCard ${availability.kind}" onclick="malbitTravelBuy('${h(item.id)}')" ${availability.disabled?'disabled':''}><img src="${h(assetPath(pack,'props',item.asset))}" alt=""><span><small>${h(availability.status)}</small><b>${h(l(item.name))}</b><p>${h(l(item.detail))}</p><strong>${h(won(item.cost))}</strong></span></button>`}).join('')}</div></section>`;
  }
  function renderMyeongdongHub(sc,pack,state,hub){
    const event=activeHubEvent(hub,state),done=hubQuestDone(state,event.id),last=state.myeongdong.lastPurchase;
    const eventStatus=done?l({ko:'오늘의 대화 완료',ja:'今日の会話クリア',en:'TODAY’S TALK CLEARED',zh:'今日对话已完成'}):l(event.badge);
    sc.innerHTML=`<div class="travelPlay travelMyeongdong">${commonTop(pack,state,{location:hub.location})}<article class="travelMyeongdongCard"><header class="travelMyeongdongHead"><button onclick="malbitTravelMyeongdongClose()" aria-label="Back">‹</button><div><small>AREA 01 · MYEONGDONG</small><h1>${h(l(hub.title))}</h1><p>${h(l(hub.subtitle))}</p></div></header>${hubWorld(pack,state,hub,event)}<section class="travelEventCard ${done?'complete':''}"><div><small>${h(eventStatus)}</small><h2>${h(l(event.title))}</h2><p>${h(l(event.dialogue))}</p></div><button class="travelPrimary" onclick="malbitTravelTalk()">${h(done?l({ko:'대화 다시 보기',ja:'会話をもう一度',en:'Replay dialogue',zh:'重看对话'}):l({ko:'NPC에게 말 걸기',ja:'NPCに話しかける',en:'Talk to NPC',zh:'与NPC交谈'}))} <b>→</b></button></section>${last?`<div class="travelPurchaseBurst" role="status">${propImage(pack,last,'')}<span><small>${h(l({ko:'여행 가방에 저장',ja:'旅バッグに保存',en:'SAVED TO TRAVEL BAG',zh:'已存入旅行包'}))}</small><b>${h(l(hub.exchange.find(item=>item.id===last)?.name||last))}</b></span></div>`:''}${exchangeMarkup(pack,state,hub,event)}${notebook(pack,state)}<details class="travelFacts"><summary>${h(l({ko:'명동 현지 정보 출처',ja:'明洞の現地情報ソース',en:'Myeongdong fact sources',zh:'明洞实地信息来源'}))}</summary>${hub.sources.map(source=>`<a href="${h(source.url)}" target="_blank" rel="noopener">${h(source.label)}</a>`).join('')}</details></article></div>`;
  }
  function renderHubDialogue(sc,pack,state,hub,event){
    const sign=event.interaction==='sign-build',budget=event.interaction==='price-budget';
    const action=sign?l({ko:'표지판 글자 조립하기',ja:'標識の文字を組み立てる',en:'Build the station sign',zh:'拼出车站标牌'}):budget?l({ko:'가격표 읽고 수량 정하기',ja:'値札を読んで数量を決める',en:'Read prices and choose quantity',zh:'阅读价格并决定数量'}):l({ko:'내 말로 문장 만들기',ja:'自分の言葉で文を作る',en:'Build my own sentence',zh:'用自己的话造句'});
    const turns=Array.isArray(event.conversation)&&event.conversation.length?event.conversation:[{role:'npc',korean:event.dialogue?.ko||'',support:event.dialogue},{role:'player',korean:'',support:event.prompt}];
    const step=Math.max(0,Math.min(turns.length-1,Number(HUB_DIALOGUE_STEP[event.id])||0)),finished=step>=turns.length-1;
    const conversation=turns.slice(0,step+1).map((turn,index)=>{const player=turn.role==='player';return`<div class="${player?'player':'npc'} ${index===step?'current':''}"><small>${h(player?l({ko:'나',ja:'あなた',en:'YOU',zh:'你'}):l(event.speaker))}</small>${turn.korean?`<p lang="ko">${h(turn.korean)}</p>`:''}${lang()!=='ko'&&turn.support?`<span>${h(l(turn.support))}</span>`:''}</div>`}).join('');
    const nextAction=finished?'malbitTravelOrderStart()':'malbitTravelDialogueNext()';
    const nextLabel=finished?action:l({ko:'대화 계속하기',ja:'会話を続ける',en:'Continue the conversation',zh:'继续对话'});
    sc.innerHTML=`<div class="travelPlay travelMyeongdong">${commonTop(pack,state,{location:hub.location})}<article class="travelMyeongdongCard"><div class="travelQuestionNo"><span>NPC TALK · ${step+1}/${turns.length}</span><em>${h(clock(state.clockMinutes))}</em></div><h1>${h(l(event.title))}</h1>${hubWorld(pack,state,hub,event)}<div class="travelDialogueFlow" aria-live="polite">${conversation}</div><button class="travelPrimary" onclick="${nextAction}">${h(nextLabel)} <b>→</b></button><button class="travelTextButton" onclick="malbitTravelMyeongdongOpen()">${h(l({ko:'거리로 돌아가기',ja:'通りへ戻る',en:'Back to the street',zh:'返回街道'}))}</button></article></div>`;
  }
  function renderHubBudget(sc,pack,state,hub,event){
  const item=event.menu.find(entry=>entry.id===event.targetItem)||event.menu[0];
  const quantity=Math.max(0,Math.min(Number(event.maxQuantity)||3,Number(HUB_BUDGET[event.id])||1));
  const total=item.price*quantity,remaining=event.budget-total,over=remaining<0,wrong=state.myeongdong.lastAttemptCorrect===false;
  const rows=event.menu.map(entry=>`<div class="${entry.id===item.id?'target':''}" role="row"><b lang="ko">${h(entry.name)}</b><span>${h(won(entry.price))}</span></div>`).join('');
  const hint=quantity<event.targetQuantity?l({ko:'예산 안에서 한 개 더 살 수 있어요.',ja:'予算内でもう1個買えます。',en:'You can still afford one more.',zh:'预算内还可以买一个。'}):l({ko:'합계가 연습 예산을 넘었어요.',ja:'合計が練習予算を超えています。',en:'The total exceeds the practice budget.',zh:'总额超过练习预算。'});
  sc.innerHTML=`<div class="travelPlay travelMyeongdong">${commonTop(pack,state,{location:hub.location})}<article class="travelMyeongdongCard travelBudgetCard"><div class="travelQuestionNo"><span>PRICE READING · BUDGET</span><em>${h(l({ko:'가격표 계산',ja:'値札を計算',en:'PRICE MATH',zh:'价格计算'}))}</em></div><h1>${h(l(event.title))}</h1>${hubWorld(pack,state,hub,event)}<div class="travelPrompt"><small>${h(l(event.instruction))}</small><b>${h(l(event.prompt))}</b></div><section class="travelMenuBoard" aria-label="${h(l({ko:'명동 간식 가격표',ja:'明洞おやつの値札',en:'Myeongdong snack prices',zh:'明洞小吃价目表'}))}"><header><span>MENU · 명동</span><small>${h(l({ko:'가게마다 가격이 달라질 수 있어요',ja:'店によって価格は異なります',en:'Prices vary by stall',zh:'各摊位价格可能不同'}))}</small></header><div role="table">${rows}</div></section><section class="travelBudgetMeter"><div><small>${h(l({ko:'오늘의 연습 예산',ja:'今日の練習予算',en:'PRACTICE BUDGET',zh:'今日练习预算'}))}</small><b>${h(won(event.budget))}</b></div><div><small>${h(l({ko:'남길 여행 원',ja:'残る旅ウォン',en:'TRAVEL WON LEFT',zh:'剩余旅行韩元'}))}</small><b class="${over?'over':''}">${h(won(remaining))}</b></div></section><section class="travelQuantityPicker"><p><b lang="ko">${h(item.name)}</b><span>${h(won(item.price))} × ${quantity}</span></p><div><button onclick="malbitTravelBudgetChange(-1)" aria-label="${h(l({ko:'수량 줄이기',ja:'数量を減らす',en:'Decrease quantity',zh:'减少数量'}))}">−</button><strong aria-live="polite">${quantity}</strong><button onclick="malbitTravelBudgetChange(1)" aria-label="${h(l({ko:'수량 늘리기',ja:'数量を増やす',en:'Increase quantity',zh:'增加数量'}))}">＋</button></div><output>${h(l({ko:'합계',ja:'合計',en:'TOTAL',zh:'合计'}))} <b>${h(won(total))}</b></output></section>${wrong?`<div class="travelFeedback bad" role="status"><div><b>${h(hint)}</b><p>${h(l(event.explanation))}</p></div></div>`:''}<div class="travelBudgetActions"><button class="travelTextButton" onclick="malbitTravelMyeongdongOpen()">${h(l({ko:'거리로 돌아가기',ja:'通りへ戻る',en:'Back to street',zh:'返回街道'}))}</button><button class="travelPrimary ${!over&&quantity>0?'ready':''}" onclick="malbitTravelBudgetSubmit()">${h(l({ko:'이 수량으로 주문하기',ja:'この数量で注文する',en:'Order this quantity',zh:'按此数量下单'}))}</button></div><p class="travelCurrencyNote">${h(l({ko:'게임 속 여행 원만 사용하며 실제 결제는 없습니다.',ja:'ゲーム内の旅ウォンのみ使用し、実際の決済はありません。',en:'Uses game travel won only; no real payment.',zh:'仅使用游戏内旅行韩元，不涉及真实支付。'}))}</p></article></div>`;
}
  function renderHubOrder(sc,pack,state,hub,event){
    const selected=Array.isArray(HUB_ORDER[event.id])?HUB_ORDER[event.id]:[];
    const built=selected.map(index=>event.tokens[index]);
    const remaining=event.tokens.map((token,index)=>({token,index})).filter(item=>!selected.includes(item.index));
    const wrong=state.myeongdong.lastAttemptCorrect===false;
    const sign=event.interaction==='sign-build',free=event.interaction==='free-compose',required=sign?event.answer.length:event.tokens.length,result=HUB_COMPOSE_RESULT[event.id]||null;
    const modeLabel=sign?'SIGN BUILD · HANGUL':free?'FREE COMPOSE · NPC TALK':'WORD ORDER · NPC TALK';
    const modeName=sign?l({ko:'글자 조립',ja:'文字組み立て',en:'SIGN BUILD',zh:'文字拼合'}):free?l({ko:'자유 작문',ja:'自由作文',en:'FREE COMPOSE',zh:'自由造句'}):l({ko:'순서 맞추기',ja:'並べ替え',en:'WORD ORDER',zh:'语序排列'});
    const empty=sign?l({ko:'필요한 글자만 골라 주세요.',ja:'必要な文字だけを選ぼう',en:'Choose only the needed letters',zh:'只选择需要的文字'}):free?l({ko:'단어와 조사를 자유롭게 골라 말을 만들어 보세요.',ja:'単語と助詞を自由に選んで、言いたいことを作ろう。',en:'Choose words and particles freely to say what you mean.',zh:'自由选择单词和助词，组合你想说的话。'}):l({ko:'아래 단어를 순서대로 눌러 주세요.',ja:'下の単語を順番にタップ',en:'Tap the words in order',zh:'按顺序点击下方词语'});
    const wrongTitle=sign?l({ko:'다른 글자가 섞였어요 · 2분 경과',ja:'別の文字が混ざっています・2分経過',en:'A decoy slipped in · 2 min passed',zh:'混入了干扰字 · 经过2分钟'}):l({ko:'순서가 조금 달라요 · 2분 경과',ja:'順番が少し違います・2分経過',en:'Not quite the order · 2 min passed',zh:'顺序不太对 · 经过2分钟'});
    const submit=sign?l({ko:'이 표지판 완성하기',ja:'この標識を完成する',en:'Complete this sign',zh:'完成这个标牌'}):free?l({ko:'NPC에게 이대로 말하기',ja:'この文をNPCに話す',en:'Say this to the NPC',zh:'就这样对NPC说'}):l({ko:'이 문장으로 말하기',ja:'この文で話す',en:'Say this sentence',zh:'用这句话说'});
    const slots=Array.from({length:event.answer.length},(_,index)=>`<span class="${built[index]?'filled':''}" lang="ko">${h(built[index]||'＿')}</span>`).join('');
    const phrase=free&&built.length?composedSentence(built):'';
    const compositionFeedback=result?`<div class="travelFeedback ${result.grade==='partial'?'good':'bad'} travelCompositionFeedback" role="status"><div><b>${h(result.grade==='partial'?result.earned>0?l({ko:`말이 통해서 +${won(result.earned)}`,ja:`言葉が通じた・+${won(result.earned)}`,en:`They understood you · +${won(result.earned)}`,zh:`表达被理解 · +${won(result.earned)}`}):l({ko:'좋은 문장이에요 · 이미 받은 창의 보상',ja:'自然な文です・創作報酬は受取済み',en:'Good sentence · creative reward already claimed',zh:'句子通顺 · 创意奖励已领取'}):l({ko:'뜻을 더 분명하게 만들어 보세요 · 1분 경과',ja:'意味をもう少し明確にしよう・1分経過',en:'Make the meaning a little clearer · 1 min passed',zh:'请让意思更明确 · 经过1分钟'}))}</b><p lang="ko">${h(result.phrase)}</p><span>${h(l(result.response))}</span></div></div>`:'';
    sc.innerHTML=`<div class="travelPlay travelMyeongdong">${commonTop(pack,state,{location:hub.location})}<article class="travelMyeongdongCard travelOrderCard ${sign?'travelSignCard':''} ${free?'travelComposeCard':''}"><div class="travelQuestionNo"><span>${modeLabel}</span><em>${h(modeName)}</em></div><h1>${h(l(event.title))}</h1>${hubWorld(pack,state,hub,event)}<div class="travelPrompt"><small>${h(l(event.instruction))}</small><b>${h(l(event.prompt))}</b></div>${sign?`<div class="travelSignPreview" aria-label="Built station sign"><small>EXIT 6 · LINE 4</small><b>${slots}</b></div>`:''}${free&&phrase?`<div class="travelCompositionPreview"><small>${h(l({ko:'지금 만든 말',ja:'今作った文',en:'YOUR SENTENCE',zh:'当前句子'}))}</small><b lang="ko">${h(phrase)}</b></div>`:''}<div class="travelSentence" aria-label="Built sentence">${built.length?selected.map((index,position)=>`<button class="${tokenKind(event.tokens[index])}" onclick="malbitTravelOrderRemove(${position})" lang="ko">${h(event.tokens[index])}</button>`).join(''):`<p>${h(empty)}</p>`}</div><div class="travelWordBank ${free?'free':''}">${remaining.map(item=>`<button class="${tokenKind(item.token)}" onclick="malbitTravelOrderAdd(${item.index})" lang="ko">${h(item.token)}</button>`).join('')}</div>${compositionFeedback}${wrong&&!free?`<div class="travelFeedback bad" role="status"><div><b>${h(wrongTitle)}</b><p>${h(l(event.explanation))}</p></div></div>`:''}<div class="travelOrderActions"><button class="travelTextButton" onclick="malbitTravelOrderReset()">${h(free?l({ko:'새 문장 만들기',ja:'新しい文を作る',en:'New sentence',zh:'创建新句子'}):l({ko:'다시 놓기',ja:'やり直す',en:'Reset',zh:'重置'}))}</button><button class="travelPrimary ${(free?selected.length>=2:selected.length===required)?'ready':''}" onclick="malbitTravelOrderSubmit()">${h(submit)}</button></div></article></div>`;
  }
  function renderHubBudgetResult(sc,pack,state,hub,event){
  const quest=state.myeongdong.quests[event.id]||{},quantity=Math.max(0,Number(quest.quantity)||0),cost=Math.max(0,Number(quest.cost)||0),unitPrice=quantity?Math.round(cost/quantity):0;
  sc.innerHTML=`<div class="travelPlay travelMyeongdong">${commonTop(pack,state,{location:hub.location})}<article class="travelMyeongdongCard travelHubResult travelBudgetResult"><div class="travelQuestionNo"><span>MENU READING CLEAR</span><em>−${h(won(cost))}</em></div><h1>${h(l({ko:'가격을 읽고 예산 안에서 주문했다!',ja:'値段を読んで予算内で注文できた！',en:'You read the price and ordered within budget!',zh:'读懂价格并在预算内完成点单！'}))}</h1>${hubWorld(pack,state,hub,event,{correct:true,earned:0})}<blockquote class="travelKorean" lang="ko">호떡 두 개 주세요.</blockquote><p class="travelSupport">${h(l(event.success))}</p><div class="travelBudgetReceipt"><div><small>${h(l({ko:'단가',ja:'単価',en:'UNIT PRICE',zh:'单价'}))}</small><b>${h(won(unitPrice))}</b></div><div><small>${h(l({ko:'수량',ja:'数量',en:'QUANTITY',zh:'数量'}))}</small><b>${quantity}</b></div><div><small>${h(l({ko:'쓴 여행 원',ja:'使った旅ウォン',en:'SPENT',zh:'已花费'}))}</small><b>−${h(won(cost))}</b></div><div><small>${h(l({ko:'현재 잔액',ja:'現在の残高',en:'CURRENT WALLET',zh:'当前余额'}))}</small><b>${h(won(state.wallet))}</b></div></div><div class="travelTeacherTip"><b>${h(l({ko:'다음에도 쓰는 계산 요령',ja:'次にも使える計算のコツ',en:'REUSABLE SOLVING TIP',zh:'可复用的计算技巧'}))}</b><p>${h(l(event.explanation))}</p></div><button class="travelPrimary" onclick="malbitTravelMyeongdongOpen()">${h(l({ko:'명동 거리로 돌아가기',ja:'明洞の通りへ戻る',en:'Return to Myeongdong street',zh:'返回明洞街道'}))} <b>→</b></button></article></div>`;
}
  function renderHubResult(sc,pack,state,hub,event){
    if(event.interaction==='price-budget')return renderHubBudgetResult(sc,pack,state,hub,event);
    const quest=state.myeongdong.quests[event.id];
    const earned=Number.isFinite(Number(quest?.earned))?Number(quest.earned):Number(event.reward)||0;
    const sign=event.interaction==='sign-build',clearLabel=sign?'SIGN QUEST CLEAR':'NPC QUEST CLEAR';
    const title=sign?l({ko:'한글 표지판이 켜지고 길이 열렸다!',ja:'ハングルの標識が点灯し、道が開いた！',en:'The Hangul sign lit up and opened the way!',zh:'韩文标牌亮起，道路开启了！'}):l({ko:'한국어가 실제 여행을 움직였다!',ja:'韓国語で旅が動いた！',en:'Your Korean moved the journey forward!',zh:'韩语推动了真实旅程！'});
    const rewardLabel=sign?l({ko:'표지판 미션 보상',ja:'標識ミッション報酬',en:'SIGN MISSION REWARD',zh:'标牌任务奖励'}):l({ko:'NPC 대화 보상',ja:'NPC会話報酬',en:'NPC TALK REWARD',zh:'NPC对话奖励'});
    sc.innerHTML=`<div class="travelPlay travelMyeongdong">${commonTop(pack,state,{location:hub.location})}<article class="travelMyeongdongCard travelHubResult"><div class="travelQuestionNo"><span>${clearLabel}</span><em>+${h(won(earned))}</em></div><h1>${h(title)}</h1>${hubWorld(pack,state,hub,event,{correct:true,earned,itemReward:event.itemReward})}<blockquote class="travelKorean" lang="ko">${h(sign?event.answer.join(''):composedSentence(event.answer))}</blockquote><p class="travelSupport">${h(l(event.success))}</p><div class="travelReward travelHubReward">${propImage(pack,event.itemReward,'')}<div><small>${h(rewardLabel)}</small><b>${h(l(hub.exchange.find(item=>item.id===event.itemReward)?.name||event.itemReward))}</b><p>+${h(won(earned))}</p></div></div><button class="travelPrimary" onclick="malbitTravelMyeongdongOpen()">${h(l({ko:'거리에서 다음 추억 찾기',ja:'通りで次の思い出を探す',en:'Find the next street memory',zh:'在街上寻找下一段回忆'}))} <b>→</b></button></article></div>`;
  }
  function renderMyeongdong(sc,pack,state,hub){
    const event=Object.values(hub.events).find(item=>item.id===state.myeongdong.activeEvent)||activeHubEvent(hub,state);
    if(state.myeongdong.screen==='dialogue')return renderHubDialogue(sc,pack,state,hub,event);
    if(state.myeongdong.screen==='order')return event.interaction==='price-budget'?renderHubBudget(sc,pack,state,hub,event):renderHubOrder(sc,pack,state,hub,event);
    if(state.myeongdong.screen==='result')return renderHubResult(sc,pack,state,hub,event);
    return renderMyeongdongHub(sc,pack,state,hub);
  }
  function endingType(pack,state){const score=correctCount(state);return score===pack.questionCount?'perfect':score>=Math.ceil(pack.questionCount*.67)?'clear':'close'}
  function renderEnding(sc,pack,state,scene){
    if(!state.completed){
      const perfect=correctCount(state)===pack.questionCount;
      state.completed=true;state.completedAt=now();state.updatedAt=now();state.clears=(Number(state.clears)||0)+1;state.bestScore=Math.max(Number(state.bestScore)||0,correctCount(state));
      if(perfect&&!state.perfectBonusClaimed){state.wallet+=Number(pack.perfectBonus)||0;state.perfectBonusClaimed=true}
      if(!state.inventory.includes('myeongdong-first-stamp'))state.inventory.push('myeongdong-first-stamp');
      writeState(state,['routeStarted','routeCompleted']);
    }
    const result=pack.endings[endingType(pack,state)],score=correctCount(state);
    const reward=skinById(pack,score===pack.questionCount?pack.perfectSkin:pack.rewardSkin);
    const hub=hubByRoute(pack.id);
    sc.innerHTML=`<div class="travelPlay travelEnding">${commonTop(pack,state,scene)}<article class="travelEndingCard"><div class="travelEndingGlow"></div>${worldMarkup(pack,state,scene)}<div class="travelEndingBody"><span class="travelEndingIcon">${h(result.icon)}</span><small>ROUTE CLEAR · ${h(pack.badge)}</small><h1>${h(l(result.title))}</h1><p>${h(l(result.detail))}</p><div class="travelScore"><b>${score}</b><span>/ ${pack.questionCount}</span><small>${h(l({ko:'정답 미션',ja:'正解ミッション',en:'correct missions',zh:'答对任务'}))}</small></div><div class="travelReward" style="--reward:${h(reward.accent)}"><img src="${h(reward.image)}" alt=""><div><small>${h(l({ko:'무료 여행 보상',ja:'無料の旅報酬',en:'Free journey reward',zh:'免费旅行奖励'}))}</small><b>${h(l(reward.name))}</b><p>${h(won(state.wallet))} · ${h(clock(state.clockMinutes))}</p></div></div>${koreanCopy(scene)}${notebook(pack,state)}${hub?`<button class="travelPrimary" onclick="malbitTravelMyeongdongOpen()">${h(l({ko:'명동 거리를 탐험하기',ja:'明洞の街を探索する',en:'Explore Myeongdong',zh:'探索明洞街道'}))} <b>→</b></button>`:''}<button class="travelSecondary" onclick="malbitTravelBack()">${h(l({ko:'여행 지도로',ja:'旅マップへ',en:'Back to travel map',zh:'返回旅行地图'}))}</button><button class="travelTextButton" onclick="malbitTravelRestart('${h(pack.id)}')">${h(l({ko:'다른 이동 수단으로 다시',ja:'別の移動手段で再挑戦',en:'Replay with another route',zh:'换路线重玩'}))}</button></div></article></div>`;
  }
  const rpgPointValues=(zone,item)=>({
    left:`${((Number(item.x)+.5)/zone.width*100).toFixed(3)}%`,
    top:`${((Number(item.y)+.5)/zone.height*100).toFixed(3)}%`,
    depth:3+Math.max(0,Math.floor(Number(item.y)||0))*2
  });
  const rpgPoint=(zone,item)=>{const point=rpgPointValues(zone,item);return`left:${point.left};top:${point.top}`};
  const rpgActorPoint=(zone,item)=>{const point=rpgPointValues(zone,item);return`left:${point.left};top:${point.top};z-index:${point.depth}`};
  const rpgShadowPoint=(zone,item)=>{const point=rpgPointValues(zone,item);return`left:${point.left};top:${point.top};z-index:${point.depth}`};
  const rpgForegroundDepth=item=>2+Math.max(0,Math.floor((Number(item.depthY)||0)*2));
  function rpgTileMarkup(zone,x,y,layer='ground'){
    const atlas=zone.tilemap?.atlas||{},rows=zone.tilemap?.layers?.ground||zone.grid||[];
    const row=rows[y]||[],tileId=Array.isArray(row)?row[x]:String(row).charAt(x),entry=zone.tilemap?.palette?.[tileId]||{};
    const atlasX=Number.isInteger(Number(entry.atlasX))?Number(entry.atlasX):x,atlasY=Number.isInteger(Number(entry.atlasY))?Number(entry.atlasY):y;
    const left=(x/zone.width*100).toFixed(4),top=(y/zone.height*100).toFixed(4);
    const width=(100/zone.width).toFixed(4),height=(100/zone.height).toFixed(4);
    const positionX=Number(atlas.columns)>1?(atlasX/(Number(atlas.columns)-1)*100).toFixed(5):0;
    const positionY=Number(atlas.rows)>1?(atlasY/(Number(atlas.rows)-1)*100).toFixed(5):0;
    return`<i class="travelRpgTile terrain-${h(entry.terrain||'blocked')} layer-${h(layer)}" data-tile-id="${h(entry.id??tileId)}" data-tile-x="${x}" data-tile-y="${y}" data-terrain="${h(entry.terrain||'blocked')}" data-walkable="${entry.walkable===true?'true':'false'}" style="left:${left}%;top:${top}%;width:${width}%;height:${height}%;background-image:url('${h(atlas.image||zone.background)}');background-size:${Number(atlas.columns||zone.width)*100}% ${Number(atlas.rows||zone.height)*100}%;background-position:${positionX}% ${positionY}%"></i>`;
  }
  function rpgGroundMarkup(zone){
    let output='';
    for(let y=0;y<zone.height;y+=1)for(let x=0;x<zone.width;x+=1)output+=rpgTileMarkup(zone,x,y);
    return output;
  }
  function rpgForegroundMarkup(zone){
    return(zone.foregrounds||[]).map(item=>{
      const clip=item.polygon.map(point=>`${(Number(point.x)/zone.width*100).toFixed(3)}% ${(Number(point.y)/zone.height*100).toFixed(3)}%`).join(',');
      const xs=item.polygon.map(point=>Number(point.x)),ys=item.polygon.map(point=>Number(point.y));
      const minX=Math.max(0,Math.floor(Math.min(...xs))),maxX=Math.min(zone.width-1,Math.ceil(Math.max(...xs))-1);
      const minY=Math.max(0,Math.floor(Math.min(...ys))),maxY=Math.min(zone.height-1,Math.ceil(Math.max(...ys))-1);
      let tiles='';
      for(let y=minY;y<=maxY;y+=1)for(let x=minX;x<=maxX;x+=1)tiles+=rpgTileMarkup(zone,x,y,'upper');
      return`<span class="travelRpgForeground" src="${h(zone.tilemap?.atlas?.image||zone.background)}" aria-hidden="true" data-foreground-id="${h(item.id)}" data-depth-y="${h(item.depthY)}" style="z-index:${rpgForegroundDepth(item)};clip-path:polygon(${clip})">${tiles}</span>`;
    }).join('');
  }
  function rpgEnvironmentMarkup(zone){
    return(zone.lights||[]).map(item=>{
      const left=(Number(item.x)/zone.width*100).toFixed(3),top=(Number(item.y)/zone.height*100).toFixed(3);
      const width=(Number(item.width)/zone.width*100).toFixed(3),height=(Number(item.height)/zone.height*100).toFixed(3);
      return`<span class="travelRpgLight kind-${h(item.kind)}" data-light-id="${h(item.id)}" data-light-kind="${h(item.kind)}" style="left:${left}%;top:${top}%;width:${width}%;height:${height}%;--travel-rpg-light-color:${h(item.color)};--travel-rpg-light-strength:${h(item.strength)}"></span>`;
    }).join('');
  }
  function rpgPlayerMarkup(skin,zone,progress){
    if(!skin)return'';
    const direction=String(progress.direction||'down'),sprite=skin.sprite;
    if(sprite?.image){
      const footX=Math.max(0,Math.min(1,Number(sprite.footAnchor?.x)||.5));
      const footY=Math.max(0,Math.min(1,Number(sprite.footAnchor?.y)||.9375));
      const walkFps=Math.max(1,Number(sprite.states?.walk?.fps)||12);
      return`<span class="travelRpgPlayer has-sprite idle ${h(direction)}" role="img" aria-label="${h(l(skin.name))}" data-sprite-columns="${h(sprite.layout?.columns||8)}" data-sprite-rows="${h(sprite.layout?.rows||4)}" data-walk-fps="${h(walkFps)}" data-foot-anchor="${h(`${footX},${footY}`)}" style="${rpgActorPoint(zone,progress)};--travel-rpg-anchor-x:${h((-footX*100).toFixed(3))}%;--travel-rpg-anchor-y:${h((-footY*100).toFixed(3))}%"><i class="travelRpgSprite" aria-hidden="true" style="--travel-rpg-sprite:url('${h(sprite.image)}')"></i></span>`;
    }
    if(!skin.image)return'';
    return`<span class="travelRpgPlayer idle ${h(direction)}" role="img" aria-label="${h(l(skin.name))}" style="${rpgActorPoint(zone,progress)}"><img src="${h(skin.image)}" alt=""></span>`;
  }
  function rpgShadowMarkup(zone,item,kind,footAnchor='.5,.9375'){
    if(!item)return'';
    return`<span class="travelRpgShadow ${h(kind)}" aria-hidden="true" data-foot-anchor="${h(footAnchor)}" style="${rpgShadowPoint(zone,item)}"></span>`;
  }
  function rpgCameraValues(zone,progress,mountedViewport){
    const viewport=mountedViewport||document.querySelector?.('.travelRpgViewport');
    const viewportWidth=Math.max(1,Number(viewport?.clientWidth)||Math.min(Number(window.innerWidth)||390,720));
    const viewportHeight=Math.max(1,Number(viewport?.clientHeight)||Number(window.innerHeight)||700);
    const boardHeight=viewportHeight*RPG_CAMERA_SCALE,boardWidth=boardHeight*4/3;
    const x=(Number(progress.x)+.5)/zone.width,y=(Number(progress.y)+.5)/zone.height;
    const clamp=(value,min)=>Math.max(min,Math.min(0,value));
    return{
      left:`${clamp(viewportWidth/2-x*boardWidth,viewportWidth-boardWidth).toFixed(2)}px`,
      top:`${clamp(viewportHeight/2-y*boardHeight,viewportHeight-boardHeight).toFixed(2)}px`
    };
  }
  function rpgCamera(zone,progress){const camera=rpgCameraValues(zone,progress);return`left:${camera.left};top:${camera.top}`}
  function rpgBoardScale(zone){
    const tileWidth=100/zone.width,tileHeight=100/zone.height,actorWidth=tileWidth*.88,actorHeight=actorWidth*(4/3)/(192/272);
    return`--travel-rpg-tile-width:${tileWidth.toFixed(4)}%;--travel-rpg-tile-height:${tileHeight.toFixed(4)}%;--travel-rpg-actor-width:${actorWidth.toFixed(4)}%;--travel-rpg-actor-height:${actorHeight.toFixed(4)}%;--travel-rpg-target-size:${(tileWidth*1.4).toFixed(4)}%;--travel-rpg-poi-size:${(tileWidth*.82).toFixed(4)}%;--travel-rpg-portal-size:${(tileWidth*1.6).toFixed(4)}%;--travel-rpg-shadow-width:${(actorWidth*.86).toFixed(4)}%;--travel-rpg-shadow-height:${(tileHeight*.22).toFixed(4)}%;--travel-rpg-npc-shadow-width:${(actorWidth*.9).toFixed(4)}%;--travel-rpg-npc-shadow-height:${(tileHeight*.23).toFixed(4)}%`;
  }
  const rpgArrowIcon=direction=>{
    const path={up:'M12 19V5m0 0-5 5m5-5 5 5',down:'M12 5v14m0 0-5-5m5 5 5-5',left:'M19 12H5m0 0 5-5m-5 5 5 5',right:'M5 12h14m0 0-5-5m5 5-5 5'}[direction];
    return`<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${path}"></path></svg>`;
  };
  const rpgActionIcon=()=>'<svg viewBox="0 0 32 32" aria-hidden="true" focusable="false"><circle cx="13" cy="13" r="7"></circle><path d="m18 18 7 7"></path><path d="M10 13h6M13 10v6"></path></svg>';
  function syncRpgCamera(){
    RPG_CAMERA_FRAME=0;
    const context=activeRpgContext(),board=document.querySelector?.('.travelRpgBoard');
    if(!context||!board||RPG_EVENT_OPEN[context.scene.id])return;
    const progress=RPG.normalizeProgress(context.pack.id,context.state.exploration,context.scene.id),camera=rpgCameraValues(context.zone,progress);
    board.style.transition='none';
    board.style.left=camera.left;board.style.top=camera.top;
    void board.offsetWidth;
    requestAnimationFrame(()=>{if(board.isConnected)board.style.removeProperty('transition')});
  }
  function scheduleRpgCameraSync(){
    if(RPG_CAMERA_FRAME||typeof requestAnimationFrame!=='function')return;
    RPG_CAMERA_FRAME=requestAnimationFrame(syncRpgCamera);
  }
  function animateRpgStep(zone,progress,blocked){
    const card=document.querySelector?.('.travelRpgCard'),viewport=card?.querySelector?.('.travelRpgViewport'),board=card?.querySelector?.('.travelRpgBoard'),player=card?.querySelector?.('.travelRpgPlayer'),shadow=card?.querySelector?.('.travelRpgShadow.player');
    if(!card||!viewport||!board||!player||!shadow||typeof setTimeout!=='function')return false;
    const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const point=rpgPointValues(zone,progress),camera=rpgCameraValues(zone,progress),direction=String(progress.direction||'down');
    const spriteClass=player.classList.contains('has-sprite')?' has-sprite':'';
    player.className=`travelRpgPlayer${spriteClass} ${h(direction)} ${blocked?`blocked bump-${h(direction)}`:'walking'}`;
    player.style.left=point.left;player.style.top=point.top;
    player.style.zIndex=String(point.depth);
    shadow.style.left=point.left;shadow.style.top=point.top;
    shadow.style.zIndex=String(point.depth);
    if(reduced){player.style.transition='none';shadow.style.transition='none';board.style.transition='none'}
    board.style.left=camera.left;board.style.top=camera.top;
    card.classList.add('is-moving');viewport.setAttribute('aria-busy','true');
    return true;
  }
  function syncRpgExplorationDom(context,progress){
    const card=document.querySelector?.('.travelRpgCard'),viewport=card?.querySelector?.('.travelRpgViewport'),player=card?.querySelector?.('.travelRpgPlayer');
    if(!card||!viewport||!player)return false;
    const interaction=RPG.interactionAt(context.zone,progress,context.scene.id),direction=String(progress.direction||'down');
    const spriteClass=player.classList.contains('has-sprite')?' has-sprite':'';
    player.className=`travelRpgPlayer${spriteClass} idle ${h(direction)}`;
    for(const node of card.querySelectorAll?.('.travelRpgTarget,.travelRpgPoi,.travelRpgPortal')||[])node.classList.remove('near');
    if(interaction?.type==='scene')card.querySelector?.('.travelRpgTarget')?.classList.add('near');
    if(interaction?.type==='poi')card.querySelector?.(`[data-poi-id="${h(interaction.target.id)}"]`)?.classList.add('near');
    if(interaction?.type==='portal')card.querySelector?.(`[data-portal-id="${h(interaction.target.id)}"]`)?.classList.add('near');
    const action=card.querySelector?.('.travelRpgAction');
    if(action){
      action.disabled=!interaction;
      const target=interaction?l(interaction.target.title||interaction.target.label):l({ko:'주변 조사',ja:'周辺を調べる',en:'Inspect nearby',zh:'调查周围'});
      action.setAttribute('aria-label',target);
    }
    const step=card.querySelector?.('[data-rpg-step]');if(step)step.textContent=String(progress.steps);
    const stamina=RPG.normalizeStamina(progress.stamina),staminaPercent=card.querySelector?.('[data-rpg-stamina-percent]'),staminaBar=card.querySelector?.('[data-rpg-stamina-bar]'),staminaSteps=card.querySelector?.('[data-rpg-stamina-steps]');
    if(staminaPercent)staminaPercent.textContent=`${stamina.percent}%`;
    if(staminaBar)staminaBar.style.width=`${stamina.percent}%`;
    if(staminaSteps)staminaSteps.textContent=`${stamina.remainingSteps.toLocaleString('en-US')} / ${stamina.maxSteps.toLocaleString('en-US')}`;
    card.classList.remove('is-moving');viewport.removeAttribute('aria-busy');
    return true;
  }
  function finishRpgMotion(sceneId,moved,token){
    if(token!==RPG_MOTION.token)return;
    const active=activeRpgContext(),activeProgress=active?RPG.normalizeProgress(active.pack.id,active.state.exploration,active.scene.id):null;
    if(activeProgress?.stamina?.exhausted){
      RPG_MOTION.busy=false;RPG_MOTION.timer=null;RPG_MOTION.queue.length=0;RPG_MOTION.pendingInteraction=false;stopRpgHold();
      render();resetViewport();return;
    }
    const next=RPG_MOTION.queue.shift();
    if(next){
      RPG_MOTION.busy=false;
      window.malbitTravelStep(next);
      return;
    }
    const settle=moved?RPG_SETTLE_MS:0;
    RPG_MOTION.timer=setTimeout(()=>{
      if(token!==RPG_MOTION.token)return;
      const interact=RPG_MOTION.pendingInteraction;
      RPG_MOTION.busy=false;RPG_MOTION.timer=null;RPG_MOTION.pendingInteraction=false;
      const context=activeRpgContext();
      if(context)syncRpgExplorationDom(context,RPG.normalizeProgress(context.pack.id,context.state.exploration,context.scene.id));
      if(interact)requestAnimationFrame?.(()=>window.malbitTravelInteract());
    },settle);
  }
  function rpgTargetAsset(pack,scene,anchor){
    if(!anchor)return'';
    if(anchor.kind==='npc')return assetPath(pack,'npcs',scene.world?.npc);
    if(anchor.kind==='sign')return assetPath(pack,'props','railSign');
    return'';
  }
  function rpgNoticeMarkup(scene,notice){
    if(!notice)return'';
    if(notice.type==='blocked')return'';
    if(notice.type==='portal')return`<p class="travelRpgToast" role="status">${h(l({ko:`${l(notice.target.title)} 도착`,ja:`${l(notice.target.title)}に到着`,en:`Arrived: ${l(notice.target.title)}`,zh:`已到达：${l(notice.target.title)}`}))}</p>`;
    if(notice.type!=='poi')return'';
    const target=notice.target,reward=Number(notice.reward)||0;
    return`<section class="travelRpgDiscovery" role="dialog" aria-live="polite"><div><small>${notice.found?'DISCOVERY COMPLETE':'DISCOVERY RECORD'}</small><h2>${h(l(target.title))}</h2></div><blockquote lang="ko">${h(target.korean)}</blockquote><p>${h(l(target.detail))}</p>${reward?`<strong>+${h(won(reward))}</strong>`:`<strong>${h(l({ko:'여행 기록에 저장됨',ja:'旅の記録に保存済み',en:'Saved to journey record',zh:'已保存到旅行记录'}))}</strong>`}<button onclick="malbitTravelCloseDiscovery()">${h(l({ko:'지도로 돌아가기',ja:'マップに戻る',en:'Back to map',zh:'返回地图'}))}</button></section>`;
  }
  function staminaHudMarkup(progress){
    const stamina=RPG.normalizeStamina(progress.stamina),label=l({ko:'남은 스태미너',ja:'残りスタミナ',en:'Stamina remaining',zh:'剩余体力'});
    return`<div class="travelRpgStaminaHud" aria-label="${h(`${label} ${stamina.percent}%`)}"><div><small>STAMINA</small><b data-rpg-stamina-percent>${h(stamina.percent)}%</b></div><i aria-hidden="true"><em data-rpg-stamina-bar style="width:${h(stamina.percent)}%"></em></i><span data-rpg-stamina-steps>${h(stamina.remainingSteps.toLocaleString('en-US'))} / ${h(stamina.maxSteps.toLocaleString('en-US'))}</span></div>`;
  }
  function renderStaminaGameOver(sc,state,scene,zone,progress){
    const title=l({ko:'스태미너를 모두 사용했어요',ja:'スタミナを使い切りました',en:'You are out of stamina',zh:'体力已经用完'});
    const detail=l({ko:'10,000보를 걸었습니다. 무리해서 계속 걷지 말고 공항 휴게실에서 1시간 쉬어요. 학습 기록과 발견은 그대로 남습니다.',ja:'10,000歩を歩きました。無理に歩き続けず、空港の休憩所で1時間休みましょう。学習記録と発見はそのまま残ります。',en:'You walked 10,000 steps. Rest at the airport lounge for one hour. Your learning progress and discoveries will stay safe.',zh:'你已经走了10,000步。请在机场休息区休息一小时，学习记录和发现都会保留。'});
    const rest=l({ko:'1시간 쉬고 계속하기',ja:'1時間休んで続ける',en:'Rest one hour and continue',zh:'休息一小时后继续'}),back=l({ko:'여행 지도로',ja:'旅マップへ',en:'Back to travel map',zh:'返回旅行地图'});
    sc.innerHTML=`<div class="travelPlay travelRpgScreen"><article class="travelRpgGameOver" role="dialog" aria-modal="true" aria-labelledby="travelRpgGameOverTitle"><img class="travelRpgGameOverArt" src="${h(RPG_GAME_OVER_ASSET)}" alt=""><div class="travelRpgGameOverPanel"><small>GAME OVER · ${h(progress.stamina.maxSteps.toLocaleString('en-US'))} STEP</small><h1 id="travelRpgGameOverTitle">${h(title)}</h1><p>${h(detail)}</p><div class="travelRpgGameOverMeter" aria-label="${h(l({ko:'스태미너 0퍼센트',ja:'スタミナ0パーセント',en:'Stamina zero percent',zh:'体力百分之零'}))}"><i><em></em></i><b>0%</b></div><span>${h(l(zone.title))} · ${h(l(scene.title))}</span><button class="travelPrimary" onclick="malbitTravelRest()">${h(rest)}</button><button class="travelSecondary" onclick="malbitTravelBack()">${h(back)}</button></div></article></div>`;
  }
  function renderExploration(sc,pack,state,scene,match){
    document.body.classList.toggle('travel-rpg-active',true);
    const {world,zone,anchor}=match,progress=RPG.normalizeProgress(pack.id,state.exploration,scene.id);
    state.exploration=progress;
    if(progress.stamina.exhausted)return renderStaminaGameOver(sc,state,scene,zone,progress);
    const interaction=RPG.interactionAt(zone,progress,scene.id);
    const store=readStore(),skin=skinById(pack,store.avatar.equipped),targetAsset=rpgTargetAsset(pack,scene,anchor),near=interaction?.type==='scene';
    const actionLabel=interaction?(interaction.type==='scene'||interaction.type==='portal')?l(interaction.target.action):l({ko:'조사하기',ja:'調べる',en:'Inspect',zh:'调查'}):l({ko:'대상 가까이 가기',ja:'対象に近づく',en:'Move closer',zh:'靠近目标'});
    const targetTitle=interaction?l(interaction.target.title||interaction.target.label):'';
    const discovered=new Set(progress.discoveries||[]);
    const pois=(zone.pois||[]).map(item=>{
      const visual=item.visual,point=visual?rpgActorPoint(zone,item):rpgPoint(zone,item);
      const visualStyle=visual?`;--travel-rpg-prop-width:${h(visual.widthTiles)};--travel-rpg-prop-height:${h(visual.heightTiles)}`:'';
      return`<span class="travelRpgPoi ${visual?'has-prop':''} ${discovered.has(`${zone.id}:${item.id}`)?'found':''} ${interaction?.type==='poi'&&interaction.target.id===item.id?'near':''}" data-poi-id="${h(item.id)}" style="${point}${visualStyle}" aria-hidden="true">${visual?`<img src="${h(visual.asset)}" alt="">`:''}<i></i></span>`;
    }).join('');
    const targetIsActor=Boolean(anchor&&targetAsset&&anchor.kind==='npc');
    const target=anchor?(targetAsset?`<span class="travelRpgTarget character idle ${near?'near':''}" style="${rpgActorPoint(zone,anchor)}"><img src="${h(targetAsset)}" alt=""><b>${h(l(anchor.label))}</b></span>`:`<span class="travelRpgTarget marker ${near?'near':''}" style="${rpgPoint(zone,anchor)}"><i></i><b>${h(l(anchor.label))}</b></span>`):'';
    const playerFoot=skin?.sprite?.footAnchor?`${Number(skin.sprite.footAnchor.x)||.5},${Number(skin.sprite.footAnchor.y)||.9375}`:'.5,.7';
    const shadows=`${targetIsActor?rpgShadowMarkup(zone,anchor,'npc','.5,.7'):''}${rpgShadowMarkup(zone,progress,'player',playerFoot)}`;
    const portals=(zone.portals||[]).map(item=>`<span class="travelRpgPortal ${interaction?.type==='portal'&&interaction.target.id===item.id?'near':''}" data-portal-id="${h(item.id)}" style="${rpgPoint(zone,item)}" aria-hidden="true"><i></i></span>`).join('');
    const notice=RPG_NOTICE[scene.id];
    const discoveryCount=progress.discoveries.filter(id=>id.startsWith(`${zone.id}:`)).length;
    const backLabel=l({ko:'여행 지도',ja:'旅マップ',en:'Travel map',zh:'旅行地图'});
    sc.innerHTML=`<div class="travelPlay travelRpgScreen"><article class="travelRpgCard travelRpgShell ${notice?.type==='poi'?'has-discovery':''}"><div class="travelRpgViewport" role="img" aria-label="${h(l(zone.title))}"><div class="travelRpgBoard" style="${rpgCamera(zone,progress)}"><div class="travelRpgGroundLayer"><span class="travelRpgMap" src="${h(zone.tilemap?.atlas?.image||zone.background)}" aria-hidden="true"></span>${rpgGroundMarkup(zone)}</div><div class="travelRpgEnvironmentLayer" data-effect-contract="bounded-light" aria-hidden="true">${rpgEnvironmentMarkup(zone)}</div><div class="travelRpgShadowLayer" data-depth-contract="foot-y" aria-hidden="true">${shadows}</div><div class="travelRpgActorLayer" data-depth-contract="foot-y">${pois}${portals}${target}${rpgPlayerMarkup(skin,zone,progress)}</div><div class="travelRpgUpperLayer" aria-hidden="true">${rpgForegroundMarkup(zone)}</div></div><header class="travelRpgTopHud"><button class="travelRpgBack" onclick="malbitTravelBack()" aria-label="${h(backLabel)}">‹</button><div class="travelRpgLocationHud"><small>SEOUL WORLD · ${h(progress.steps)} STEP</small><b>${h(l(zone.title))}</b></div><button class="travelRpgLang" onclick="event.stopPropagation();flagMenu()" aria-label="${h(l({ko:'설명 언어 바꾸기',ja:'説明言語を変更',en:'Change explanation language',zh:'切换解析语言'}))}">${flag()}</button></header><div class="travelRpgStatusHud" aria-label="${h(l({ko:'여행 상태',ja:'旅のステータス',en:'Travel status',zh:'旅行状态'}))}"><span><small>${h(l({ko:'여행 원',ja:'旅ウォン',en:'TRAVEL WON',zh:'旅行韩元'}))}</small><b>${h(won(state.wallet))}</b></span><span><small>${h(l({ko:'여행 시각',ja:'旅の時刻',en:'TRIP TIME',zh:'旅行时间'}))}</small><b>${h(clock(state.clockMinutes))}</b></span><span><small>${h(l({ko:'조사',ja:'調査',en:'FOUND',zh:'调查'}))}</small><b>${h(discoveryCount)}/${h(zone.pois.length)}</b></span></div>${staminaHudMarkup(progress)}<div class="travelRpgObjectiveHud"><small>${h(l({ko:'현재 목표',ja:'現在の目標',en:'CURRENT OBJECTIVE',zh:'当前目标'}))}</small><b>${h(l(scene.title))}</b></div>${rpgNoticeMarkup(scene,notice)}<div class="travelRpgControls"></div><p class="travelRpgSaveStatus">${h(l({ko:'이동과 조사는 이 기기에 자동 저장됩니다.',ja:'移動と調査はこの端末に自動保存されます。',en:'Movement and discoveries save on this device.',zh:'移动与调查会自动保存在此设备。'}))}</p></div></article></div>`;
    const board=sc.querySelector?.('.travelRpgBoard'),ground=sc.querySelector?.('.travelRpgGroundLayer');
    if(board){
      board.style.cssText+=`;${rpgBoardScale(zone)}`;board.dataset.tilemapVersion=String(zone.tilemap?.version||0);
      const camera=rpgCameraValues(zone,progress,board.parentElement);
      board.style.left=camera.left;board.style.top=camera.top;
      requestAnimationFrame(syncRpgCamera);
    }
    if(ground)ground.dataset.tileCount=String(zone.width*zone.height);
    const stepLabel=sc.querySelector?.('.travelRpgLocationHud small');
    if(stepLabel)stepLabel.innerHTML=`SEOUL WORLD · <span data-rpg-step>${h(progress.steps)}</span> STEP`;
    const controls=sc.querySelector?.('.travelRpgControls');
    if(controls){
      const moveLabel=l({ko:'이동 방향',ja:'移動方向',en:'Movement controls',zh:'移动方向'});
      const directions=['up','left','down','right'];
      const labels={up:l({ko:'위로 이동',ja:'上へ移動',en:'Move up',zh:'向上移动'}),left:l({ko:'왼쪽으로 이동',ja:'左へ移動',en:'Move left',zh:'向左移动'}),down:l({ko:'아래로 이동',ja:'下へ移動',en:'Move down',zh:'向下移动'}),right:l({ko:'오른쪽으로 이동',ja:'右へ移動',en:'Move right',zh:'向右移动'})};
      const iosHoldGuard='oncontextmenu="return false" onselectstart="return false" ondragstart="return false"';
      const buttons=directions.map(direction=>`<button data-direction="${direction}" onpointerdown="malbitTravelHoldStart(event,'${direction}')" onpointerup="malbitTravelHoldStop(event)" onpointercancel="malbitTravelHoldStop(event)" ${iosHoldGuard} aria-label="${h(labels[direction])}">${rpgArrowIcon(direction)}</button>`).join('');
      const actionAria=interaction?targetTitle:l({ko:'주변 조사',ja:'周辺を調べる',en:'Inspect nearby',zh:'调查周围'});
      controls.innerHTML=`<div class="travelRpgDpad" aria-label="${h(moveLabel)}">${buttons}</div><button class="travelRpgAction" onclick="malbitTravelInteract()" ${iosHoldGuard} aria-label="${h(actionAria)}" ${interaction?'':'disabled'}>${rpgActionIcon()}</button>`;
    }
  }
  function renderPlay(sc){
    const {pack,state,scene}=current();
    if(!scene)return setView('travel');
    const hub=hubByRoute(pack.id);
    if(scene.type==='ending'&&state.completed&&hub&&state.myeongdong.screen!=='ending')return renderMyeongdong(sc,pack,state,hub);
    const sceneMatch=RPG?.zoneForScene(pack.id,scene.id),match=sceneMatch?RPG.contextForProgress(pack.id,state.exploration,scene.id):null;
    if(match&&!RPG_EVENT_OPEN[scene.id])return renderExploration(sc,pack,state,scene,match);
    if(scene.type==='narrative')return renderNarrative(sc,pack,state,scene);
    if(scene.type==='choice')return renderChoice(sc,pack,state,scene);
    if(scene.type==='question')return renderQuestion(sc,pack,state,scene);
    return renderEnding(sc,pack,state,scene);
  }

  window.malbitTravelOpen=()=>{setView('travel');resetViewport()};
  window.malbitTravelStart=(packId,fresh)=>{
    cancelRpgMotion();clearRpgCue();
    const pack=packById(packId)||PACKS[0],store=readStore(),previous=normalizeState(pack,store.episodes[pack.id]);
    let state=previous;
    store.activePackId=pack.id;
    if(fresh||!previous){resetTransient(pack);state=newState(pack,previous)}
    else if(previous.completed)state.myeongdong.screen='ending';
    recordMilestones(store,state,['routeStarted']);
    if(state.completed)recordMilestones(store,state,['routeCompleted']);
    store.episodes[pack.id]=state;
    writeStore(store);
    setView('travelPlay');
    resetViewport();
  };
  window.malbitTravelContinue=packId=>{
    window.malbitTravelStart(packId,false);
    window.malbitTravelMyeongdongOpen();
  };
  window.malbitTravelRestart=packId=>{
    const message=l({ko:'이 여행 코스를 처음부터 다시 시작할까요? 최고 기록과 의상은 남습니다.',ja:'この旅行コースを最初からやり直しますか？ベスト記録と衣装は残ります。',en:'Restart this route? Your best score and outfits stay.',zh:'要从头开始这条路线吗？最高纪录和服装会保留。'});
    if(!confirm(message))return;
    window.malbitTravelStart(packId,true);
  };
  window.malbitTravelBack=()=>{cancelRpgMotion();clearRpgCue();cancelAudio();setView('travel');resetViewport()};
  window.malbitTravelRest=()=>{
    const context=activeRpgContext();
    if(!context||!context.state.exploration?.stamina?.exhausted)return;
    cancelRpgMotion();clearRpgCue();
    context.state.exploration=RPG.restAtZone(context.zone,context.state.exploration);
    context.state.clockMinutes+=60;context.state.updatedAt=now();
    delete RPG_NOTICE[context.scene.id];delete RPG_EVENT_OPEN[context.scene.id];
    writeState(context.state);render();resetViewport();
  };
  function activeRpgContext(){
    const {pack,state,scene}=current(),sceneMatch=RPG?.zoneForScene(pack.id,scene?.id),match=sceneMatch?RPG.contextForProgress(pack.id,state.exploration,scene?.id):null;
    return match?{pack,state,scene,...match}:null;
  }
  window.malbitTravelStep=direction=>{
    if(!RPG.directions?.[direction]||RPG_CUE.active)return;
    if(RPG_MOTION.busy){
      if(RPG_MOTION.queue.length<32)RPG_MOTION.queue.push(direction);
      return;
    }
    const context=activeRpgContext();
    if(!context||RPG_EVENT_OPEN[context.scene.id])return;
    const progress=RPG.normalizeProgress(context.pack.id,context.state.exploration,context.scene.id);
    if(progress.stamina.exhausted){stopRpgHold();render();resetViewport();return}
    const result=RPG.step(context.zone,progress,direction,context.scene.id);
    context.state.exploration=result.progress;context.state.updatedAt=now();
    delete RPG_NOTICE[context.scene.id];
    writeState(context.state);
    const animated=animateRpgStep(context.zone,result.progress,result.blocked);
    if(!animated){
      if(result.exhausted){stopRpgHold();render();resetViewport();return}
      syncRpgExplorationDom(context,result.progress);return;
    }
    RPG_MOTION.busy=true;
    const token=RPG_MOTION.token;
    const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    RPG_MOTION.timer=setTimeout(()=>finishRpgMotion(context.scene.id,result.moved,token),reduced?0:result.blocked?80:RPG_STEP_MS);
  };
  window.malbitTravelHoldStart=(event,direction)=>{
    event?.preventDefault?.();
    if(!RPG.directions?.[direction]||RPG_CUE.active)return;
    stopRpgHold();RPG_HOLD.direction=direction;RPG_HOLD.pointerId=event?.pointerId??null;
    try{event?.currentTarget?.setPointerCapture?.(event.pointerId)}catch(error){}
    window.malbitTravelStep(direction);
    if(typeof setInterval==='function')RPG_HOLD.timer=setInterval(()=>{
      if(RPG_HOLD.direction===direction&&!RPG_MOTION.busy&&!RPG_CUE.active)window.malbitTravelStep(direction);
    },24);
  };
  window.malbitTravelHoldStop=event=>{
    event?.preventDefault?.();
    try{if(event?.currentTarget?.hasPointerCapture?.(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId)}catch(error){}
    stopRpgHold();
  };
  window.malbitTravelInteract=()=>{
    if(RPG_CUE.active)return;
    if(RPG_MOTION.busy){RPG_MOTION.pendingInteraction=true;return}
    const context=activeRpgContext();
    if(!context||RPG_EVENT_OPEN[context.scene.id])return;
    const progress=RPG.normalizeProgress(context.pack.id,context.state.exploration,context.scene.id),interaction=RPG.interactionAt(context.zone,progress,context.scene.id);
    if(!interaction)return;
    if(interaction.type==='scene'){
      cancelRpgMotion();
      playRpgCue('scene',{},()=>{delete RPG_NOTICE[context.scene.id];RPG_EVENT_OPEN[context.scene.id]=true;cancelAudio();render();resetViewport()});return;
    }
    if(interaction.type==='poi'){
      const key=`${context.zone.id}:${interaction.target.id}`,discoveries=new Set(progress.discoveries||[]),found=!discoveries.has(key),reward=found?Math.max(0,Number(interaction.target.reward)||0):0;
      playRpgCue('poi',{found,reward},()=>{
        if(found){
          discoveries.add(key);progress.discoveries=[...discoveries];context.state.exploration=progress;context.state.wallet+=reward;context.state.clockMinutes+=1;context.state.updatedAt=now();writeState(context.state);
        }
        RPG_NOTICE[context.scene.id]={type:'poi',target:interaction.target,found,reward};render();
      });return;
    }
    if(interaction.type==='portal'){
      cancelRpgMotion();
      const next=RPG.enterPortal(context.world,progress,interaction.target);
      if(!next)return;
      playRpgCue('portal',{},()=>{
        context.state.exploration=next;context.state.updatedAt=now();writeState(context.state);
        const targetZone=RPG.zoneById(context.world,next.zoneId);
        RPG_NOTICE[context.scene.id]={type:'portal',target:targetZone};render();
      });return;
    }
    RPG_NOTICE[context.scene.id]={type:'blocked'};render();
  };
  window.malbitTravelCloseDiscovery=()=>{const context=activeRpgContext();if(!context)return;playRpgCue('return',{},()=>{delete RPG_NOTICE[context.scene.id];render()})};
  window.malbitTravelCloseEvent=()=>{const context=activeRpgContext();if(!context)return;cancelRpgMotion();delete RPG_EVENT_OPEN[context.scene.id];cancelAudio();render();resetViewport();requestAnimationFrame?.(()=>playRpgCue('return',{},()=>{}))};
  window.malbitTravelEquip=skinId=>{
    const store=readStore(),pack=activePack();
    if(!store.avatar.unlocked.includes(skinId)||!skinById(pack,skinId))return;
    store.avatar.equipped=skinId;writeStore(store);
    notify(l({ko:'여행자 의상을 갈아입었어요.',ja:'旅人の衣装を着替えました。',en:'Traveler outfit changed.',zh:'旅行者服装已更换。'}));
    render();
  };
  window.malbitTravelMyeongdongOpen=()=>{
    const {pack,state,scene}=current(),hub=hubByRoute(pack.id);
    if(!hub||!state.completed||scene.type!=='ending')return;
    const event=activeHubEvent(hub,state);
    state.myeongdong.screen='hub';state.myeongdong.activeEvent=event.id;state.myeongdong.lastAttemptCorrect=null;
    writeState(state,['routeStarted','routeCompleted','myeongdongEntered']);cancelAudio();render();resetViewport();
  };
  window.malbitTravelMyeongdongClose=()=>{
    const {state}=current();
    state.myeongdong.screen='ending';state.myeongdong.activeEvent=null;state.myeongdong.lastPurchase=null;
    writeState(state);cancelAudio();render();resetViewport();
  };
  window.malbitTravelTalk=()=>{
    const {pack,state}=current(),hub=hubByRoute(pack.id);
    if(!hub||!state.completed)return;
    const event=activeHubEvent(hub,state);
    HUB_DIALOGUE_STEP[event.id]=0;delete HUB_COMPOSE_RESULT[event.id];
    state.myeongdong.screen='dialogue';state.myeongdong.activeEvent=event.id;state.myeongdong.lastAttemptCorrect=null;state.myeongdong.lastPurchase=null;
    writeState(state);render();resetViewport();
  };
  window.malbitTravelDialogueNext=()=>{
    const {pack,state}=current(),hub=hubByRoute(pack.id);if(!hub||state.myeongdong.screen!=='dialogue')return;
    const event=Object.values(hub.events).find(item=>item.id===state.myeongdong.activeEvent)||activeHubEvent(hub,state),turns=Array.isArray(event.conversation)?event.conversation:[];
    HUB_DIALOGUE_STEP[event.id]=Math.min(Math.max(0,turns.length-1),(Number(HUB_DIALOGUE_STEP[event.id])||0)+1);render();
  };
  window.malbitTravelOrderStart=()=>{
    const {pack,state}=current(),hub=hubByRoute(pack.id);
    if(!hub)return;
    const event=Object.values(hub.events).find(item=>item.id===state.myeongdong.activeEvent)||activeHubEvent(hub,state);
    HUB_ORDER[event.id]=[];HUB_BUDGET[event.id]=1;delete HUB_COMPOSE_RESULT[event.id];state.myeongdong.screen='order';state.myeongdong.lastAttemptCorrect=null;
    writeState(state,event.interaction==='price-budget'&&!hubQuestDone(state,event.id)?['priceQuestStarted']:[]);render();resetViewport();
  };
  function changeHubBudget(delta){
  const {pack,state}=current(),hub=hubByRoute(pack.id);if(!hub||state.myeongdong.screen!=='order')return;
  const event=Object.values(hub.events).find(item=>item.id===state.myeongdong.activeEvent)||activeHubEvent(hub,state);if(event.interaction!=='price-budget')return;
  const currentQuantity=Math.max(0,Number(HUB_BUDGET[event.id])||1),maximum=Math.max(1,Number(event.maxQuantity)||3);
  HUB_BUDGET[event.id]=Math.max(0,Math.min(maximum,currentQuantity+Number(delta||0)));state.myeongdong.lastAttemptCorrect=null;render();
}
  function submitHubBudget(){
  const {pack,state}=current(),hub=hubByRoute(pack.id);if(!hub||state.myeongdong.screen!=='order')return;
  const event=Object.values(hub.events).find(item=>item.id===state.myeongdong.activeEvent)||activeHubEvent(hub,state);if(event.interaction!=='price-budget')return;
  const item=event.menu.find(entry=>entry.id===event.targetItem)||event.menu[0],quantity=Math.max(0,Number(HUB_BUDGET[event.id])||0),cost=item.price*quantity;
  if(quantity!==Number(event.targetQuantity)||cost>Number(event.budget)){
    const tracking=!hubQuestDone(state,event.id);
    recordTravel(state,`hub:${event.id}`,event,false);
    state.myeongdong.quests[event.id]={...(state.myeongdong.quests[event.id]||{}),rewardAssisted:true};
    state.myeongdong.attempts+=1;state.myeongdong.lastAttemptCorrect=false;state.clockMinutes+=1;state.updatedAt=now();
    writeState(state,tracking?['priceQuestStarted']:[],tracking?{priceQuestWrongSubmissions:1}:null);render();revealFeedback();return;
  }
  if(cost>state.wallet)return notify(l({ko:'여행 원이 부족합니다. 다른 퀘스트에서 조금 더 모아 주세요.',ja:'旅ウォンが足りません。ほかのクエストでもう少し集めよう。',en:'Not enough travel won. Earn a little more in another quest.',zh:'旅行韩元不足，请先在其他任务中赚取。'}));
  const already=hubQuestDone(state,event.id),previous=state.myeongdong.quests[event.id]&&typeof state.myeongdong.quests[event.id]==='object'?state.myeongdong.quests[event.id]:{};
  if(!already)rewardTravelAnswer(state,`hub:${event.id}`,{...event,difficulty:event.difficulty||'easy'},true,!!previous.rewardAssisted);
  if(!already){state.wallet-=cost;state.spent=Array.isArray(state.spent)?state.spent:[];state.spent.push({kind:'street-food',id:event.id,item:item.id,quantity,cost,currency:'travel-won',at:now()});}
  state.myeongdong.quests[event.id]={...previous,completed:true,earned:0,quantity,cost,completedAt:previous.completedAt||now()};
  state.myeongdong.lastAttemptCorrect=null;state.myeongdong.screen='result';state.clockMinutes+=3;state.updatedAt=now();
  if(!state.evidence.includes(`hub:${event.id}`))state.evidence.push(`hub:${event.id}`);
  writeState(state,already?[]:['priceQuestStarted','priceQuestCompleted'],already?null:{priceQuestWalletAfterCompletion:state.wallet});render();resetViewport();
}
  window.malbitTravelBudgetChange=changeHubBudget;
  window.malbitTravelBudgetSubmit=submitHubBudget;
  window.malbitTravelOrderAdd=index=>{
    const {pack,state}=current(),hub=hubByRoute(pack.id);if(!hub||state.myeongdong.screen!=='order')return;
    const event=Object.values(hub.events).find(item=>item.id===state.myeongdong.activeEvent)||activeHubEvent(hub,state);
    const order=Array.isArray(HUB_ORDER[event.id])?HUB_ORDER[event.id]:[];
    index=Number(index);if(!Number.isInteger(index)||index<0||index>=event.tokens.length||order.includes(index))return;
    const required=event.interaction==='sign-build'?event.answer.length:event.interaction==='free-compose'?Math.min(10,event.tokens.length):event.tokens.length;if(order.length>=required)return;
    order.push(index);HUB_ORDER[event.id]=order;delete HUB_COMPOSE_RESULT[event.id];state.myeongdong.lastAttemptCorrect=null;render();
  };
  window.malbitTravelOrderRemove=position=>{
    const {pack,state}=current(),hub=hubByRoute(pack.id);if(!hub||state.myeongdong.screen!=='order')return;
    const event=Object.values(hub.events).find(item=>item.id===state.myeongdong.activeEvent)||activeHubEvent(hub,state);
    const order=Array.isArray(HUB_ORDER[event.id])?HUB_ORDER[event.id]:[];
    position=Number(position);if(!Number.isInteger(position)||position<0||position>=order.length)return;
    order.splice(position,1);delete HUB_COMPOSE_RESULT[event.id];state.myeongdong.lastAttemptCorrect=null;render();
  };
  window.malbitTravelOrderReset=()=>{
    const {pack,state}=current(),hub=hubByRoute(pack.id);if(!hub)return;
    const event=Object.values(hub.events).find(item=>item.id===state.myeongdong.activeEvent)||activeHubEvent(hub,state);
    HUB_ORDER[event.id]=[];delete HUB_COMPOSE_RESULT[event.id];state.myeongdong.lastAttemptCorrect=null;render();
  };
  window.malbitTravelOrderSubmit=()=>{
    const {pack,state}=current(),hub=hubByRoute(pack.id);if(!hub||state.myeongdong.screen!=='order')return;
    const event=Object.values(hub.events).find(item=>item.id===state.myeongdong.activeEvent)||activeHubEvent(hub,state);
    const order=Array.isArray(HUB_ORDER[event.id])?HUB_ORDER[event.id]:[];
    const sign=event.interaction==='sign-build',free=event.interaction==='free-compose',required=sign?event.answer.length:event.tokens.length;
    if((free&&order.length<2)||(!free&&order.length!==required))return notify(sign?l({ko:'필요한 세 글자를 표지판에 놓아 주세요.',ja:'必要な3文字を標識に置いてください。',en:'Place the three needed letters on the sign.',zh:'请把需要的三个字放到标牌上。'}):free?l({ko:'두 개 이상의 단어를 골라 말을 만들어 주세요.',ja:'2つ以上の単語を選んで文を作ってください。',en:'Choose at least two words to build a sentence.',zh:'请选择至少两个词来造句。'}):l({ko:'모든 단어를 문장 칸에 놓아 주세요.',ja:'すべての単語を文の欄に置いてください。',en:'Place every word in the sentence.',zh:'请把所有词放入句子栏。'}));
    const built=order.map(index=>event.tokens[index]);
    const evaluated=free?compositionResult(event,built):null,correct=free?evaluated.grade==='full':built.every((token,index)=>token===event.answer[index]);
    if(free&&!correct){
      recordTravel(state,`hub:${event.id}`,event,false,false,evaluated.grade==="partial"?"partially_correct":"incorrect");
      const previous=state.myeongdong.quests[event.id]&&typeof state.myeongdong.quests[event.id]==='object'?state.myeongdong.quests[event.id]:{},attempted=Array.isArray(previous.attemptedPhrases)?previous.attemptedPhrases:[],key=compactSentence(evaluated.phrase),unique=!attempted.includes(key),limit=Math.max(0,Number(event.maxPartialRewards)||3),claimed=Math.max(0,Number(previous.partialRewards)||0),reward=evaluated.grade==='partial'&&unique&&claimed<limit?Math.max(0,Number(event.partialReward)||0):0;
      if(unique)attempted.push(key);
      if(reward)state.wallet+=reward;
      state.myeongdong.quests[event.id]={...previous,rewardAssisted:true,attemptedPhrases:attempted.slice(-20),partialRewards:claimed+(reward?1:0),partialEarned:Math.max(0,Number(previous.partialEarned)||0)+reward};
      state.myeongdong.attempts+=1;state.clockMinutes+=1;state.updatedAt=now();state.myeongdong.lastAttemptCorrect=null;
      HUB_COMPOSE_RESULT[event.id]={...evaluated,earned:reward};writeState(state);render();revealFeedback();return;
    }
    if(!correct){
      recordTravel(state,`hub:${event.id}`,event,false);
    state.myeongdong.quests[event.id]={...(state.myeongdong.quests[event.id]||{}),rewardAssisted:true};
      state.myeongdong.attempts+=1;state.myeongdong.lastAttemptCorrect=false;state.clockMinutes+=2;state.updatedAt=now();HUB_ORDER[event.id]=[];
      writeState(state);render();revealFeedback();return;
    }
    const already=hubQuestDone(state,event.id),earned=already?0:Number(event.reward)||0;
    const previous=state.myeongdong.quests[event.id]&&typeof state.myeongdong.quests[event.id]==='object'?state.myeongdong.quests[event.id]:{};
    if(!already)rewardTravelAnswer(state,`hub:${event.id}`,{...event,difficulty:event.difficulty||(sign?'easy':'medium')},true,!!previous.rewardAssisted);
    state.myeongdong.quests[event.id]={...previous,completed:true,earned,answer:Array.from(event.answer),completedAt:now()};
    state.myeongdong.lastAttemptCorrect=null;state.myeongdong.screen='result';state.wallet+=earned;state.clockMinutes+=3;state.updatedAt=now();
    if(event.itemReward&&!state.inventory.includes(event.itemReward))state.inventory.push(event.itemReward);
    if(!state.evidence.includes(`hub:${event.id}`))state.evidence.push(`hub:${event.id}`);
    HUB_ORDER[event.id]=[];delete HUB_COMPOSE_RESULT[event.id];writeState(state);render();resetViewport();
  };
  window.malbitTravelBuy=itemId=>{
    const {pack,state,scene}=current(),hub=hubByRoute(pack.id);if(!hub||!state.completed||scene.type!=='ending')return;
    const event=activeHubEvent(hub,state),item=hub.exchange.find(entry=>entry.id===itemId);if(!item)return;
    const availability=exchangeAvailability(item,event,state);if(availability.disabled)return notify(availability.status);
    const cost=Math.max(0,Number(item.cost)||0);
    state.wallet-=cost;state.clockMinutes+=2;state.inventory.push(item.id);state.myeongdong.lastPurchase=item.id;state.myeongdong.screen='hub';state.updatedAt=now();
    state.spent=Array.isArray(state.spent)?state.spent:[];state.spent.push({kind:'collectible',id:item.id,cost,currency:'travel-won',at:now()});
    writeState(state,['routeStarted','routeCompleted','myeongdongEntered','exchangeSession']);render();
  };
  window.malbitTravelNext=()=>{
    const {pack,state,scene}=current();
    if(scene.type==='question'&&!state.answers[scene.id])return notify(l({ko:'먼저 문제를 풀어 주세요.',ja:'先に問題を解いてください。',en:'Answer the question first.',zh:'请先答题。'}));
    if(scene.type==='ending')return setView('travel');
    move(state,pack,scene.next);
  };
  window.malbitTravelChoose=choiceId=>{
    const {pack,state,scene}=current(),choice=scene?.choices?.find(item=>item.id===choiceId);
    if(!choice)return;
    const cost=Math.max(0,Number(choice.cost)||0);
    if(cost>state.wallet)return notify(l({ko:'여행 원이 부족합니다. 문제를 더 맞혀 보세요.',ja:'旅ウォンが足りません。問題に正解して増やそう。',en:'Not enough travel won. Earn more from correct answers.',zh:'旅行韩元不足，请通过答题赚取。'}));
    state.route=choice.id;
    state.wallet-=cost;state.clockMinutes+=Math.max(0,Number(choice.durationMinutes)||0);
    state.spent=Array.isArray(state.spent)?state.spent:[];state.spent.push({kind:'transport',id:choice.id,cost,at:now()});
    move(state,pack,choice.next||scene.next);
  };
  window.malbitTravelSelect=index=>{
    const {state,scene}=current();
    if(scene.type!=='question'||state.answers[scene.id])return;
    SELECTED[scene.id]=Number(index);
    render();
  };
  window.malbitTravelLessonNext=()=>{
    const {state,scene}=current(),lesson=scene?.dialogueLesson;
    if(!lesson||state.answers[scene.id])return;
    state.dialogues=state.dialogues&&typeof state.dialogues==='object'?state.dialogues:{};
    const dialogue=normalizeDialogueState(state.dialogues[scene.id],scene);
    dialogue.step=Math.min(lesson.turns.length,dialogue.step+1);state.dialogues[scene.id]=dialogue;state.updatedAt=now();writeState(state);render();
  };
  window.malbitTravelDialogueTranslation=()=>{
    const {state,scene}=current();
    if(!scene?.dialogueLesson)return;
    state.dialogues=state.dialogues&&typeof state.dialogues==='object'?state.dialogues:{};
    const dialogue=normalizeDialogueState(state.dialogues[scene.id],scene);dialogue.translation=!dialogue.translation;state.dialogues[scene.id]=dialogue;state.updatedAt=now();writeState(state);render();
  };
  window.malbitTravelSubmit=()=>{
    const {pack,state,scene}=current();
    if(scene.type!=='question'||state.answers[scene.id])return;
    const selected=SELECTED[scene.id];
    if(!Number.isInteger(selected))return notify(l({ko:'답을 먼저 선택해 주세요.',ja:'先に答えを選んでください。',en:'Select an answer first.',zh:'请先选择答案。'}));
    const payload=ensureQuestion(pack,state,scene);
    if(!payload)return;
    const q=payload.display,lesson=scene.dialogueLesson;
    if(lesson&&selected!==q.answerIndex){
      recordTravel(state,scene.id,{...q,selectedIndex:selected,level:payload.source.level},false);
      state.dialogues=state.dialogues&&typeof state.dialogues==='object'?state.dialogues:{};
      const dialogue=normalizeDialogueState(state.dialogues[scene.id],scene);dialogue.attempts+=1;if(dialogue.firstWrong===null)dialogue.firstWrong=selected;state.dialogues[scene.id]=dialogue;delete SELECTED[scene.id];state.updatedAt=now();writeState(state);render();revealFeedback();return;
    }
    const dialogue=lesson?normalizeDialogueState(state.dialogues?.[scene.id],scene):null,correct=!dialogue?.attempts&&selected===q.answerIndex;
    rewardTravelAnswer(state,scene.id,{...q,selectedIndex:selected,level:payload.source.level},selected===q.answerIndex,!!dialogue?.attempts)
    const earned=correct?Number(scene.reward??pack.questionReward)||0:0;
    const delayMinutes=correct?2:4,itemReward=correct&&scene.itemReward?scene.itemReward:null;
    state.answers[scene.id]={selected:correct?selected:dialogue?.firstWrong??selected,resolvedSelected:selected,correct,earned,delayMinutes,itemReward,bankId:q.bankId,choiceOrder:Array.from(q.choiceOrder),answeredAt:now()};
    if(dialogue){dialogue.completed=true;state.dialogues[scene.id]=dialogue}
    delete SELECTED[scene.id];
    state.wallet+=earned;state.clockMinutes+=delayMinutes;
    if(itemReward&&!state.inventory.includes(itemReward))state.inventory.push(itemReward);
    if(!state.evidence.includes(scene.id))state.evidence.push(scene.id);
    state.updatedAt=now();
    if(!correct){
      try{window.MALBIT_REVIEW?.record(payload.source.level,q.section==='listening'?'listen':'read',q.bankId,state.answers[scene.id].selected,'travel',{choiceOrder:q.choiceOrder})}catch(error){}
    }
    writeState(state);
    render();
    revealFeedback();
  };
  window.malbitTravelToggleTranscript=()=>{const {scene}=current();TRANSCRIPTS[scene.id]=!TRANSCRIPTS[scene.id];render()};
  window.malbitTravelSpeak=()=>{
    const {pack,state,scene}=current(),payload=ensureQuestion(pack,state,scene),script=cleanScript(payload?.display?.script);
    if(!script||(!window.MALBIT_TTS&&(typeof speechSynthesis==='undefined'||typeof SpeechSynthesisUtterance==='undefined')))return notify(l({ko:'이 기기에서는 음성 재생을 사용할 수 없습니다.',ja:'この端末では音声再生を利用できません。',en:'Audio playback is unavailable on this device.',zh:'此设备无法播放语音。'}));
    try{
      if(window.MALBIT_TTS){window.MALBIT_TTS.play(script);return}
      speechSynthesis.cancel();const utterance=new SpeechSynthesisUtterance(script);utterance.lang='ko-KR';utterance.rate=.82;speechSynthesis.speak(utterance);
    }catch(error){notify(l({ko:'음성 재생에 실패했습니다.',ja:'音声の再生に失敗しました。',en:'Could not play audio.',zh:'语音播放失败。'}))}
  };

  window.malbitTravelMetrics=()=>metricsSnapshot();
  window.MALBIT_TRAVEL_RPG_MOTION=Object.freeze({
    get busy(){return RPG_MOTION.busy},
    get queued(){return RPG_MOTION.queue.length},
    durationMs:RPG_STEP_MS,
    cameraScale:RPG_CAMERA_SCALE
  });
  window.MALBIT_TRAVEL_RPG_CUES=Object.freeze({
    get active(){return Boolean(RPG_CUE.active)},
    get kind(){return RPG_CUE.active?.kind||null},
    get phase(){return RPG_CUE.active?.phase||null},
    eventName:'malbit:travel-cue',
    hookKey:'MALBIT_TRAVEL_CUE_HOOKS'
  });

  document.addEventListener?.('keydown',event=>{
    if(S.view!=='travelPlay'||event.defaultPrevented||event.metaKey||event.ctrlKey||event.altKey)return;
    const target=event.target,tag=String(target?.tagName||'').toLowerCase();
    if(tag==='input'||tag==='textarea'||tag==='select'||target?.isContentEditable)return;
    const activationKey=event.key==='Enter'||event.key===' ';
    if(activationKey&&target?.closest?.('button,a[href],summary,[role="button"],[role="link"]'))return;
    const context=activeRpgContext();if(!context||RPG_EVENT_OPEN[context.scene.id]||RPG_CUE.active)return;
    const direction={ArrowUp:'up',w:'up',W:'up',ArrowDown:'down',s:'down',S:'down',ArrowLeft:'left',a:'left',A:'left',ArrowRight:'right',d:'right',D:'right'}[event.key];
    if(direction){event.preventDefault();window.malbitTravelStep(direction);return}
    if(event.key==='Enter'||event.key===' '||event.key==='e'||event.key==='E'){event.preventDefault();window.malbitTravelInteract()}
  });
  window.addEventListener?.('resize',scheduleRpgCameraSync,{passive:true});
  window.addEventListener?.('blur',stopRpgHold,{passive:true});
  document.addEventListener?.('visibilitychange',()=>{if(document.hidden)stopRpgHold()},{passive:true});

  // A returning tab may still hold the old view name. Migrate it without touching any progress.
  if(S.view==='story'||S.view==='storyPlay'){
    S.view=S.view==='storyPlay'?'travelPlay':'travel';
    try{save()}catch(error){}
  }
  // Compatibility aliases keep already-cached buttons functional during the service-worker swap.
  window.malbitStoryOpen=window.malbitTravelOpen;
  window.malbitStoryStart=window.malbitTravelStart;
  window.malbitStoryRestart=window.malbitTravelRestart;
  window.malbitStoryBack=window.malbitTravelBack;
  window.malbitStoryNext=window.malbitTravelNext;
  window.malbitStoryChoose=window.malbitTravelChoose;
  window.malbitStorySelect=window.malbitTravelSelect;
  window.malbitStorySubmit=window.malbitTravelSubmit;
  window.malbitStoryToggleTranscript=window.malbitTravelToggleTranscript;
  window.malbitStorySpeak=window.malbitTravelSpeak;

  const baseRender=window.render;
  window.render=function(){
    const travelView=S.view==='travel'||S.view==='travelPlay'||S.view==='travelRecall';
    document.body.classList.toggle('travel-active',travelView);
    document.body.classList.remove('travel-rpg-active');
    if(!travelView)return baseRender.apply(this,arguments);
    document.body.classList.remove('tq-home-active','tq-shorts-active','tq-stats-active','tq-game-active');
    try{hideSelection()}catch(error){}try{renderShell()}catch(error){}
    const sc=document.getElementById('screen');sc.className='screen travelScreen';sc.innerHTML='';
    if(S.view==='travel')return renderHub(sc);
    if(S.view==='travelRecall')return renderPractice(sc);
    navActive('home');
    return renderPlay(sc);
  };

  window.MALBIT_TRAVEL=Object.freeze({storageKey:STORAGE_KEY,packs:PACKS,hubs:HUBS,rpg:RPG,open:window.malbitTravelOpen,metrics:window.malbitTravelMetrics,recallSummary});
  window.MALBIT_STORY=window.MALBIT_TRAVEL;
})();
