#!/usr/bin/env node
import assert from 'node:assert/strict';
import {effectiveBackground} from './theme-color-checks.mjs';
import {verifyHomeVocabulary} from './home-vocabulary-checks.mjs';
import {verifyHaruman} from './haruman-checks.mjs';
import {verifyAdventure} from './travel-adventure-checks.mjs';
import {verifyIntro} from './haruman-intro-checks.mjs';
import {verifyWritingCurriculum} from './writing-curriculum-checks.mjs';
import {verifyWritingLocalization} from './writing-localization-checks.mjs';
import {verifyWritingUsability} from './writing-usability-checks.mjs';
import {verifyThreeTabRedesign} from './three-tab-redesign-checks.mjs';
import {verifyQuickPracticeMenus} from './quick-practice-checks.mjs';
import {verifyOriginalContent} from './original-content-checks.mjs';
import {verifyVocabularyTranslation} from './vocabulary-translation-browser-checks.mjs';
import {verifyVocabularySelection} from './vocabulary-selection-checks.mjs';
import {verifyRetiredShorts} from './retired-shorts-checks.mjs';
import {verifyListeningPlayer} from './listening-player-checks.mjs';
import {verifyGrowthLearning} from './growth-learning-checks.mjs';
import {verifyVocabFlashcards} from './vocab-flashcards-checks.mjs';
import {verifyLearningRefresh} from './learning-refresh-checks.mjs';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawn,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// Deterministic provider-outage fixture, only in this disposable localhost browser.
// All other requests use native fetch; live MyMemory availability is not tested.
function installLegacyTranslationFixture(){
  if(!['localhost','127.0.0.1','[::1]'].includes(location.hostname))return;
  const nativeFetch=window.fetch.bind(window);window.__legacyTranslationQA={requests:0};
  window.fetch=(input,init)=>{
    const url=new URL(typeof input==='string'?input:input.url||String(input),location.href);
    const method=String(init?.method||input?.method||'GET').toUpperCase();
    if(method==='GET'&&url.origin==='https://api.mymemory.translated.net'&&url.pathname==='/get'){
      window.__legacyTranslationQA.requests++;
      return Promise.resolve(new Response(JSON.stringify({responseStatus:429,responseData:{translatedText:''},responseDetails:'Synthetic browser QA provider outage'}),{status:429,headers:{'content-type':'application/json','x-harumal-browser-qa':'synthetic-429'}}));
    }
    return nativeFetch(input,init);
  };
}

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const out=path.join(root,'artifacts',process.env.HARUMAL_ORIGINAL_CONTENT_ONLY?'original-content':process.env.HARUMAL_QUICK_PRACTICE_ONLY?'quick-practice':process.env.HARUMAL_FLASHCARDS_ONLY?'flashcards':process.env.HARUMAN_INTRO_BASELINE?'intro-baseline':process.env.HARUMAL_FOCUS_ONLY?'home-vocabulary':'travel-mobile');
fs.mkdirSync(out,{recursive:true});
for(const file of fs.readdirSync(out))if(file.endsWith('.png'))fs.unlinkSync(path.join(out,file));
const chromePath=[process.env.CHROME_PATH,'/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/usr/bin/chromium','/usr/bin/chromium-browser'].find(candidate=>candidate&&fs.existsSync(candidate));
assert.ok(chromePath,'Chrome/Chromium not found; set CHROME_PATH to the browser executable');
const server=spawn(process.execPath,['scripts/serve.mjs'],{cwd:process.env.MALBIT_TEST_ROOT||root,stdio:'ignore'});
const chromeArgs=['--headless','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--hide-scrollbars','--remote-debugging-address=127.0.0.1','--remote-debugging-port=9222',`--user-data-dir=${path.join(os.tmpdir(),'malbit-chrome-profile-'+process.pid)}`,'about:blank'];
const launchChrome=()=>spawn(chromePath,chromeArgs,{stdio:['ignore','ignore','inherit']});
let chrome=launchChrome();
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const json=async(url,options)=>{const response=await fetch(url,options);assert.ok(response.ok,`${url}: ${response.status}`);return response.json()};
async function waitFor(url){for(let i=0;i<300;i++){try{return await json(url)}catch(error){await sleep(100)}}throw new Error(`Timed out: ${url}`)}

let socket;
try{
  try{
    await waitFor('http://127.0.0.1:9222/json/version');
  }catch(firstStartError){
    chrome.kill('SIGTERM');
    await sleep(250);
    chrome=launchChrome();
    await waitFor('http://127.0.0.1:9222/json/version');
  }
  const target=await json('http://127.0.0.1:9222/json/new?about:blank',{method:'PUT'});
  socket=new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true})});
  let id=0;const pending=new Map();const errors=[];let recording=null;
  socket.addEventListener('message',async event=>{
    const message=JSON.parse(typeof event.data==='string'?event.data:await event.data.text());
    if(message.id&&pending.has(message.id)){const handlers=pending.get(message.id);pending.delete(message.id);if(message.error){handlers.error.message=message.error.message+' ['+handlers.method+']';handlers.reject(handlers.error)}else handlers.resolve(message.result)}
    if(message.method==='Page.screencastFrame'){if(recording){const frame=String(recording.frames.length).padStart(5,'0')+'.jpg';fs.writeFileSync(path.join(recording.dir,frame),Buffer.from(message.params.data,'base64'));recording.frames.push({frame,time:message.params.metadata.timestamp||Date.now()/1000})}send('Page.screencastFrameAck',{sessionId:message.params.sessionId}).catch(()=>{})}
    if(message.method==='Runtime.exceptionThrown')errors.push(message.params.exceptionDetails.text||'runtime exception');
    if(message.method==='Log.entryAdded'&&message.params.entry.level==='error')errors.push(message.params.entry.text+' '+(message.params.entry.url||''));
  });
  let expectedNewDocument=false,lastReadyOrigin=null;
  const send=(method,params={})=>new Promise((resolve,reject)=>{if(method==='Page.reload'||method==='Page.navigate')expectedNewDocument=true;const callId=++id;pending.set(callId,{resolve,reject,method,error:new Error('CDP request failed')});socket.send(JSON.stringify({id:callId,method,params}))});
  const evaluate=async expression=>{
    const result=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
    if(result.exceptionDetails)throw new Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text||expression);
    return result.result.value;
  };
  const shot=async name=>{const result=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(out,name),Buffer.from(result.data,'base64'))};
  const record=async(name,actions)=>{
    const dir=path.join(out,name+'-frames');fs.mkdirSync(dir,{recursive:true});recording={dir,frames:[]};
    await send('Page.startScreencast',{format:'jpeg',quality:88,maxWidth:390,maxHeight:844,everyNthFrame:1});
    try{await actions()}finally{await send('Page.stopScreencast');}
    const frames=recording.frames;recording=null;assert.ok(frames.length>20,'motion preview must contain actual rendered browser frames');
    const manifest=frames.map((f,i)=>`file '${f.frame}'\nduration ${Math.max(1/60,Math.min(2,(frames[i+1]?.time||f.time+.8)-f.time))}`).join('\n')+`\nfile '${frames.at(-1).frame}'\n`;
    const list=path.join(dir,'frames.txt');fs.writeFileSync(list,manifest);
    if(process.env.HARUMAL_QA_FRAMES_ONLY==='1'){
      console.warn('MP4 encoding explicitly omitted; actual browser frame assertions passed and raw frames retained:',name,frames.length);
      return;
    }
    const movie=spawnSync('ffmpeg',['-y','-loglevel','error','-f','concat','-safe','0','-i',list,'-vf','fps=30','-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',path.join(out,name+'.mp4')],{encoding:'utf8'});
    assert.equal(movie.status,0,'encode actual browser motion: '+movie.stderr);console.log('Recorded actual browser motion:',name,frames.length,'frames');
  };
  const setViewport=async(width,height)=>{
    await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:true,screenWidth:width,screenHeight:height});
    await send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
    await sleep(80);
  };
  let legacyTravelChecks=false;
  const ready=async()=>{
    for(let i=0;i<100;i++){
      let origin;try{origin=await evaluate(`(()=>{if(!(document.readyState==='complete'&&!!window.MALBIT_TRAVEL&&!!window.HARUMAL_ADVENTURE&&!document.documentElement.classList.contains('tq-booting')&&!document.querySelector('.harumanIntro')))return null;if(${expectedNewDocument}&&performance.timeOrigin===${lastReadyOrigin})return null;if(${legacyTravelChecks}&&!window.__legacyTravelQA){window.__legacyTravelQA=true;const base=render;render=function(){if(S.view==='travel')S.view='travelLegacy';return base.apply(this,arguments)};window.malbitTravelOpen=()=>setView('travelLegacy')}return performance.timeOrigin})()`);
      }catch(error){
        // A requested reload may destroy the old execution context before the new DOM exists.
        if(!expectedNewDocument||!/Inspected target navigated or closed|Execution context was destroyed|Cannot find context/u.test(error.message))throw error;
        await sleep(100);continue;
      }
      if(origin){lastReadyOrigin=origin;expectedNewDocument=false;return}await sleep(100);
    }
    throw new Error('MALBIT travel runtime did not become ready');
  };
  const waitForSelector=async selector=>{
    for(let i=0;i<100;i++){if(await evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});return!!el&&(${JSON.stringify(selector)}!=='.shortsFeedbackSummary'||el.innerText.trim().length>0)})()`))return;await sleep(100)}
    throw new Error(`Timed out waiting for selector: ${selector}`);
  };
  const tap=async(selector,index=0,delay=250)=>{
    const found=await evaluate(`(()=>{const el=document.querySelectorAll(${JSON.stringify(selector)})[${index}];if(!el||el.disabled)return false;el.scrollIntoView({block:'center',inline:'center',behavior:'auto'});return true})()`);
    assert.ok(found,`tap target missing or disabled: ${selector}[${index}]`);
    let point,previous,stable=0;
    for(let attempt=0;attempt<80;attempt++){
      point=await evaluate(`(()=>{const el=document.querySelectorAll(${JSON.stringify(selector)})[${index}];if(!el)return{visible:false};el.scrollIntoView({block:'center',inline:'center',behavior:'auto'});const r=el.getBoundingClientRect(),s=getComputedStyle(el),x=r.left+r.width/2,y=r.top+r.height/2,hit=document.elementFromPoint(x,y);return{visible:!el.disabled&&s.display!=='none'&&s.visibility!=='hidden'&&Number(s.opacity)!==0&&r.width>0&&r.height>0,hit:hit===el||el.contains(hit),hitTag:hit?.tagName,hitText:hit?.textContent?.trim().slice(0,100),x,y,width:r.width,height:r.height,top:r.top,bottom:r.bottom}})()`);
      const unchanged=previous&&['x','y','width','height'].every(k=>Math.abs(point[k]-previous[k])<.5);
      stable=point.visible&&point.hit&&unchanged?stable+1:0;
      if(stable>=2)break;
      previous=point;await sleep(50);
    }
    assert.ok(stable>=2,`tap target is not stable, visible and unobscured: ${selector}[${index}] ${JSON.stringify(point)}`);
    const viewport=await evaluate(`({width:innerWidth,height:innerHeight})`);
    assert.ok(point.x>=0&&point.x<=viewport.width&&point.y>=0&&point.y<=viewport.height,`tap target outside viewport: ${selector}[${index}]`);
    await evaluate(`(()=>{const el=document.querySelectorAll(${JSON.stringify(selector)})[${index}];window.__qaLastTap={selector:${JSON.stringify(selector)},x:${point.x},y:${point.y},clicked:false};document.addEventListener('mousedown',event=>{const hit=event.target.closest?.('button,a,input,textarea')||event.target;window.__qaLastTap={...window.__qaLastTap,clicked:true,matched:el===event.target||el.contains(event.target),hitTag:hit.tagName,hitText:hit.textContent?.trim().slice(0,100),hitAction:hit.getAttribute?.('onclick')}},{once:true,capture:true})})()`);
    await send('Input.dispatchMouseEvent',{type:'mousePressed',x:point.x,y:point.y,button:'left',clickCount:1});
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:point.x,y:point.y,button:'left',clickCount:1});
    const actual=await evaluate(`window.__qaLastTap`);assert.ok(actual?.clicked&&actual?.matched,`actual mouse target differed: ${JSON.stringify(actual)}`);
    await sleep(delay);
    return point;
  };
  const tapText=async(selector,label,delay=250)=>{
    const index=await evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].findIndex(el=>el.textContent.trim()===${JSON.stringify(label)})`);
    assert.ok(index>=0,`tap label missing: ${selector} ${label}`);
    return tap(selector,index,delay);
  };
  const state=()=>evaluate(`(()=>{const store=JSON.parse(localStorage.getItem('malbitStoryV1')||'null');return store?.episodes?.['route-001-airport-myeongdong']||null})()`);
  const tapUntilScene=async(selector,sceneId)=>{
    for(let attempt=0;attempt<3;attempt++){
      if((await state())?.sceneId===sceneId)return;
      await tap(selector,0,150);
      for(let wait=0;wait<20;wait++){
        if((await state())?.sceneId===sceneId)return;
        await sleep(50);
      }
    }
    assert.equal((await state())?.sceneId,sceneId,`tap did not enter scene: ${sceneId}`);
  };
  const assertFits=async label=>{
    const fit=await evaluate(`(()=>{const visible=el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return s.display!=='none'&&s.visibility!=='hidden'&&Number(s.opacity)!==0&&r.width>0&&r.height>0};const targets=[...document.querySelectorAll('.travelPrimary,.travelSecondary,.travelAnswer,.travelRoutes button,.travelBack,.travelLang,.travelListen button,.travelMyeongdongHead>button,.travelExchangeCard,.travelSentence button,.travelWordBank button,.travelQuantityPicker button,.travelBudgetActions button,.travelRpgDpad button,.travelRpgAction,.travelRpgDiscovery button')].filter(visible);const outside=targets.filter(el=>{const r=el.getBoundingClientRect();return r.left<-1||r.right>innerWidth+1}).map(el=>({class:el.className,left:Math.round(el.getBoundingClientRect().left),right:Math.round(el.getBoundingClientRect().right)}));const bad=targets.filter(el=>el.getBoundingClientRect().height<43).map(el=>({class:el.className,h:Math.round(el.getBoundingClientRect().height)}));const overlaps=[];for(const container of document.querySelectorAll('.travelEndingBody,.travelMyeongdongCard')){const children=[...container.children].filter(el=>visible(el)&&getComputedStyle(el).position!=='absolute').sort((a,b)=>a.getBoundingClientRect().top-b.getBoundingClientRect().top);for(let i=1;i<children.length;i++){const a=children[i-1].getBoundingClientRect(),b=children[i].getBoundingClientRect();if(a.bottom>b.top+1)overlaps.push({a:children[i-1].className||children[i-1].tagName,b:children[i].className||children[i].tagName,amount:Math.round(a.bottom-b.top)})}}return{innerWidth,root:document.documentElement.scrollWidth,body:document.body.scrollWidth,bad,outside,overlaps}})()`);
    assert.ok(fit.root<=fit.innerWidth+1&&fit.body<=fit.innerWidth+1,`${label}: horizontal overflow ${fit.root}/${fit.body}/${fit.innerWidth}`);
    assert.deepEqual(fit.bad,[],`${label}: touch target below 44px`);
    assert.deepEqual(fit.outside,[],`${label}: interactive element leaves viewport`);
    assert.deepEqual(fit.overlaps,[],`${label}: flow elements overlap`);
  };
  const assertTravelTopSafe=async label=>{
    const fit=await evaluate(`(()=>{const screen=document.querySelector('.travelScreen'),rpg=document.querySelector('.travelRpgScreen'),top=document.querySelector('.travelRpgTopHud'),back=document.querySelector('.travelRpgBack'),hub=document.querySelector('.travelHubHead');const rect=el=>el?(()=>{const r=el.getBoundingClientRect();return{top:r.top,bottom:r.bottom,left:r.left,right:r.right}})():null;return{scrollY,innerWidth,innerHeight,screen:rect(screen),rpg:rect(rpg),top:rect(top),back:rect(back),hub:rect(hub),bodyOverflow:getComputedStyle(document.body).overflowY}})()`);
    assert.ok(fit.scrollY<=1,`${label}: retained page scroll ${fit.scrollY}`);
    for(const [name,rect] of Object.entries({screen:fit.screen,rpg:fit.rpg,top:fit.top,back:fit.back,hub:fit.hub})){
      if(!rect)continue;
      assert.ok(rect.top>=-1,`${label}: ${name} clipped above viewport at ${rect.top}`);
      assert.ok(rect.left>=-1&&rect.right<=fit.innerWidth+1,`${label}: ${name} leaves viewport horizontally`);
    }
    if(fit.rpg)assert.equal(fit.bodyOverflow,'hidden',`${label}: RPG page must own and lock its viewport`);
  };
  const assertWideCameraCoverage=async label=>{
    const fit=await evaluate(`(()=>{const viewport=document.querySelector('.travelRpgViewport'),board=document.querySelector('.travelRpgBoard');if(!viewport||!board)return{missing:true};const vr=viewport.getBoundingClientRect(),br=board.getBoundingClientRect();return{missing:false,innerWidth,viewportClientWidth:viewport.clientWidth,viewport:{left:vr.left,right:vr.right,width:vr.width},board:{left:br.left,right:br.right,width:br.width,styleLeft:board.style.left},gaps:{left:Math.max(0,br.left-vr.left),right:Math.max(0,vr.right-br.right),top:Math.max(0,br.top-vr.top),bottom:Math.max(0,vr.bottom-br.bottom)}}})()`);
    assert.equal(fit.missing,false,`${label}: RPG camera missing`);
    assert.ok(Object.values(fit.gaps).every(gap=>gap<=1),`${label}: camera board leaves an empty viewport edge (${JSON.stringify(fit.gaps)})`);
  };
  const assertRpgFits=async(label,theme,expectedMap='airport-arrivals-map-v1.webp')=>{
    const fit=await evaluate(`(()=>{const root=document.querySelector('.travelRpgCard'),viewport=document.querySelector('.travelRpgViewport'),board=document.querySelector('.travelRpgBoard'),player=document.querySelector('.travelRpgPlayer'),map=document.querySelector('.travelRpgMap'),topHud=document.querySelector('.travelRpgTopHud'),statusHud=document.querySelector('.travelRpgStatusHud'),objectiveHud=document.querySelector('.travelRpgObjectiveHud'),controlsHud=document.querySelector('.travelRpgControls');if(!root||!viewport||!board||!player||!map||!topHud||!statusHud||!objectiveHud||!controlsHud)return{missing:true};const rect=el=>{const r=el.getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}};const vr=rect(viewport),br=rect(board),pr=rect(player),rr=rect(root),hud=[topHud,statusHud,objectiveHud,controlsHud].map(rect),controls=[...root.querySelectorAll('.travelRpgBack,.travelRpgLang,.travelRpgDpad button,.travelRpgAction,.travelRpgDiscovery button')];const small=controls.filter(el=>{const r=el.getBoundingClientRect();return r.width<43||r.height<43}).map(el=>({class:el.className,width:Math.round(el.getBoundingClientRect().width),height:Math.round(el.getBoundingClientRect().height)}));const outside=controls.filter(el=>{const r=el.getBoundingClientRect();return r.left<-1||r.right>innerWidth+1||r.top<vr.top-1||r.bottom>vr.bottom+1}).length;const copy=[...root.querySelectorAll('small,.travelRpgObjectiveHud b')].map(el=>parseFloat(getComputedStyle(el).fontSize)).filter(size=>size<9.9);const mapStyle=getComputedStyle(map),boardStyle=getComputedStyle(board);return{missing:false,theme:document.documentElement.dataset.theme,rootWidth:document.documentElement.scrollWidth,bodyWidth:document.body.scrollWidth,innerWidth,asymmetry:Math.abs(rr.left-(innerWidth-rr.right)),ratio:br.width/br.height,viewportShare:vr.height/innerHeight,boardCovers:br.left<=vr.left+1&&br.right>=vr.right-1&&br.top<=vr.top+1&&br.bottom>=vr.bottom-1,boardWidthRatio:br.width/vr.width,boardIsolation:boardStyle.isolation,boardDepth:boardStyle.zIndex,playerInside:pr.left>=vr.left-1&&pr.right<=vr.right+1&&pr.top>=vr.top-1&&pr.bottom<=vr.bottom+1,hudInside:hud.every(r=>r.left>=vr.left-1&&r.right<=vr.right+1&&r.top>=vr.top-1&&r.bottom<=vr.bottom+1),small,outside,copy,mapOpacity:mapStyle.opacity,mapFilter:mapStyle.filter,mapSrc:map.getAttribute('src')}})()`);
    const spriteFit=await evaluate(`(()=>{const viewport=document.querySelector('.travelRpgViewport'),board=document.querySelector('.travelRpgBoard'),player=document.querySelector('.travelRpgPlayer'),sprite=document.querySelector('.travelRpgSprite');if(!viewport||!board||!player||!sprite)return{missing:true};const vs=getComputedStyle(viewport),bs=getComputedStyle(board),ss=getComputedStyle(sprite),pr=player.getBoundingClientRect(),sr=sprite.getBoundingClientRect();return{missing:false,boardHeightRatio:board.getBoundingClientRect().height/viewport.getBoundingClientRect().height,columns:player.dataset.spriteColumns,rows:player.dataset.spriteRows,walkFps:player.dataset.walkFps,footAnchor:player.dataset.footAnchor,spriteImage:ss.backgroundImage,spriteSize:ss.backgroundSize,playerWidth:pr.width,playerHeight:pr.height,spriteWidth:sr.width,spriteHeight:sr.height,viewportBackground:vs.backgroundColor,boardHeight:bs.height}})()`);
    const depthFit=await evaluate(`(()=>{const ground=document.querySelector('.travelRpgGroundLayer'),actors=document.querySelector('.travelRpgActorLayer'),upper=document.querySelector('.travelRpgUpperLayer'),map=document.querySelector('.travelRpgMap'),player=document.querySelector('.travelRpgPlayer'),foregrounds=[...document.querySelectorAll('.travelRpgForeground')],store=JSON.parse(localStorage.getItem('malbitStoryV1')),state=store?.episodes?.['route-001-airport-myeongdong'],context=MALBIT_TRAVEL_RPG.contextForProgress(state?.packId,state?.exploration,state?.sceneId),source=map?.getAttribute('src');if(!ground||!actors||!upper||!map||!player||!context)return{missing:true};const collisions=(context.zone.foregrounds||[]).flatMap(item=>item.collision.map(point=>({id:item.id,x:point.x,y:point.y,walkable:MALBIT_TRAVEL_RPG.isWalkable(context.zone,point.x,point.y,state.sceneId)})));return{missing:false,contract:actors.dataset.depthContract,count:foregrounds.length,expected:(context.zone.foregrounds||[]).length,sameSource:foregrounds.every(item=>item.getAttribute('src')===source),opaque:foregrounds.every(item=>{const style=getComputedStyle(item);return style.opacity==='1'&&style.filter==='none'}),clipped:foregrounds.every(item=>getComputedStyle(item).clipPath.startsWith('polygon(')),depths:foregrounds.map(item=>Number(getComputedStyle(item).zIndex)),playerDepth:Number(getComputedStyle(player).zIndex),collisions}})()`);
    const environmentFit=await evaluate(`(()=>{const board=document.querySelector('.travelRpgBoard'),layer=document.querySelector('.travelRpgEnvironmentLayer'),lights=[...document.querySelectorAll('.travelRpgLight')],store=JSON.parse(localStorage.getItem('malbitStoryV1')),state=store?.episodes?.['route-001-airport-myeongdong'],context=MALBIT_TRAVEL_RPG.contextForProgress(state?.packId,state?.exploration,state?.sceneId);if(!board||!layer||!context)return{missing:true};const area=board.getBoundingClientRect().width*board.getBoundingClientRect().height,styles=lights.map(item=>{const rect=item.getBoundingClientRect(),style=getComputedStyle(item);return{id:item.dataset.lightId,kind:item.dataset.lightKind,coverage:rect.width*rect.height/area,opacity:Number(style.opacity),filter:style.filter,blend:style.mixBlendMode,background:style.backgroundImage,z:Number(style.zIndex)}});return{missing:false,contract:layer.dataset.effectContract,count:lights.length,expected:(context.zone.lights||[]).length,totalCoverage:styles.reduce((sum,item)=>sum+item.coverage,0),styles}})()`);
    const shadowFit=await evaluate(`(()=>{const board=document.querySelector('.travelRpgBoard'),layer=document.querySelector('.travelRpgShadowLayer'),player=document.querySelector('.travelRpgPlayer'),target=document.querySelector('.travelRpgTarget.character'),playerShadow=document.querySelector('.travelRpgShadow.player'),npcShadow=document.querySelector('.travelRpgShadow.npc');if(!board||!layer||!player||!playerShadow)return{missing:true};const style=el=>getComputedStyle(el);return{missing:false,order:[...board.children].map(el=>el.className),contract:layer.dataset.depthContract,count:document.querySelectorAll('.travelRpgShadow').length,hasNpc:Boolean(target),hasNpcShadow:Boolean(npcShadow),playerContact:[player.style.left,player.style.top,player.style.zIndex],playerShadowContact:[playerShadow.style.left,playerShadow.style.top,playerShadow.style.zIndex],npcContact:target?[target.style.left,target.style.top,target.style.zIndex]:null,npcShadowContact:npcShadow?[npcShadow.style.left,npcShadow.style.top,npcShadow.style.zIndex]:null,playerFoot:player.dataset.footAnchor,shadowFoot:playerShadow.dataset.footAnchor,shape:style(playerShadow).clipPath,background:style(playerShadow).backgroundColor,shadowFilter:style(playerShadow).filter,playerFilter:style(player).filter,npcFilter:target?style(target).filter:'none',transition:style(playerShadow).transitionDuration}})()`);
    const staminaFit=await evaluate(`(()=>{const hud=document.querySelector('.travelRpgStaminaHud'),objective=document.querySelector('.travelRpgObjectiveHud'),percent=document.querySelector('[data-rpg-stamina-percent]'),bar=document.querySelector('[data-rpg-stamina-bar]'),steps=document.querySelector('[data-rpg-stamina-steps]');if(!hud||!objective||!percent||!bar||!steps)return{missing:true};const h=hud.getBoundingClientRect(),o=objective.getBoundingClientRect(),store=JSON.parse(localStorage.getItem('malbitStoryV1')),stamina=store.episodes['route-001-airport-myeongdong'].exploration.stamina;return{missing:false,inside:h.left>=0&&h.right<=innerWidth,overlap:h.bottom>o.top+1,percent:percent.textContent.trim(),bar:parseFloat(getComputedStyle(bar).width)/parseFloat(getComputedStyle(bar.parentElement).width)*100,steps:steps.textContent.trim(),stored:stamina}})()`);
    const tileFit=await evaluate(`(()=>{const ground=document.querySelector('.travelRpgGroundLayer'),board=document.querySelector('.travelRpgBoard'),player=document.querySelector('.travelRpgPlayer'),npc=document.querySelector('.travelRpgTarget.character'),tiles=[...document.querySelectorAll('.travelRpgGroundLayer>.travelRpgTile')],markers=[...document.querySelectorAll('.travelRpgPoi,.travelRpgPortal,.travelRpgTarget.marker')],buttons=[...document.querySelectorAll('.travelRpgDpad button,.travelRpgAction')],store=JSON.parse(localStorage.getItem('malbitStoryV1')),state=store?.episodes?.['route-001-airport-myeongdong'],context=MALBIT_TRAVEL_RPG.contextForProgress(state?.packId,state?.exploration,state?.sceneId);if(!ground||!board||!player||!context)return{missing:true};const rect=el=>el?.getBoundingClientRect(),alpha=value=>{const slash=value.match(/\\/\\s*([\\d.]+)(%)?\\s*\\)/);if(slash)return Number(slash[1])/(slash[2]?100:1);const parts=(value.match(/[\\d.]+/g)||[]).map(Number);return value.startsWith('rgba')&&parts.length>3?parts[3]:1},pr=rect(player),nr=rect(npc),tilePixels=rect(board).width/context.zone.width;return{missing:false,count:tiles.length,expected:context.zone.width*context.zone.height,declared:Number(ground.dataset.tileCount),unique:new Set(tiles.map(tile=>tile.dataset.tileX+','+tile.dataset.tileY)).size,fullMapImages:document.querySelectorAll('img.travelRpgMap').length,terrain:tiles.every(tile=>tile.dataset.tileId&&tile.dataset.terrain&&['true','false'].includes(tile.dataset.walkable)),catalog:tiles.every(tile=>{const id=context.zone.tilemap.layers.ground[Number(tile.dataset.tileY)][Number(tile.dataset.tileX)],entry=context.zone.tilemap.palette[id];return tile.dataset.tileId===entry.id&&Number.isInteger(entry.atlasX)&&Number.isInteger(entry.atlasY)}),markerScale:markers.every(marker=>rect(marker).width>=tilePixels*.7&&rect(marker).width<=tilePixels*1.65),controlCount:buttons.length,controlText:buttons.map(button=>button.textContent.trim()),icons:buttons.filter(button=>button.querySelector(':scope>svg')).length,touch:buttons.map(button=>getComputedStyle(button).touchAction),alphas:buttons.map(button=>alpha(getComputedStyle(button).backgroundColor)),holds:[...document.querySelectorAll('.travelRpgDpad button')].every(button=>button.hasAttribute('onpointerdown')&&button.hasAttribute('onpointerup')&&button.hasAttribute('onpointercancel')),hasNpc:Boolean(npc),sameActor:npc?Math.abs(pr.width-nr.width)<1&&Math.abs(pr.height-nr.height)<1:true,npcAnimation:npc?getComputedStyle(npc.querySelector('img')).animationName:'none'}})()`);
    const controlGuardFit=await evaluate(`(()=>{const buttons=[...document.querySelectorAll('.travelRpgDpad button,.travelRpgAction')],blocked=(button,type)=>{const event=new Event(type,{bubbles:true,cancelable:true});return button.dispatchEvent(event)===false&&event.defaultPrevented};return{count:buttons.length,selection:buttons.map(button=>[getComputedStyle(button).userSelect,getComputedStyle(button).webkitUserSelect]),guarded:buttons.every(button=>['contextmenu','selectstart','dragstart'].every(type=>blocked(button,type))),iconEvents:buttons.every(button=>getComputedStyle(button.querySelector('svg')).pointerEvents==='none')}})()`);
    const koreanPropFit=await evaluate(`(()=>{const board=document.querySelector('.travelRpgBoard'),prop=document.querySelector('.travelRpgPoi.has-prop'),store=JSON.parse(localStorage.getItem('malbitStoryV1')),state=store?.episodes?.['route-001-airport-myeongdong'],context=MALBIT_TRAVEL_RPG.contextForProgress(state?.packId,state?.exploration,state?.sceneId),data=context?.zone?.pois?.find(item=>item.id==='cheongsachorong-welcome');if(!data)return{present:false};if(!board||!prop)return{present:true,missing:true};const image=prop.querySelector('img'),rect=image.getBoundingClientRect(),tile=board.getBoundingClientRect().width/context.zone.width,style=getComputedStyle(prop),imageStyle=getComputedStyle(image);return{present:true,missing:false,src:image.getAttribute('src'),width:rect.width/tile,height:rect.height/tile,opacity:style.opacity,filter:style.filter,imageFilter:imageStyle.filter,collisions:data.collision.map(point=>MALBIT_TRAVEL_RPG.isWalkable(context.zone,point.x,point.y,state.sceneId))}})()`);
    const performanceFit=await evaluate(`(()=>{const board=document.querySelector('.travelRpgBoard'),store=JSON.parse(localStorage.getItem('malbitStoryV1')),state=store?.episodes?.['route-001-airport-myeongdong'],context=MALBIT_TRAVEL_RPG.contextForProgress(state?.packId,state?.exploration,state?.sceneId),budget=context?.world?.performanceBudget;if(!board||!context||!budget)return{missing:true};return{missing:false,budget,boardNodes:board.querySelectorAll('*').length,groundTiles:board.querySelectorAll('.travelRpgGroundLayer>.travelRpgTile').length,upperTiles:board.querySelectorAll('.travelRpgUpperLayer .travelRpgTile').length,estimate:MALBIT_TRAVEL_RPG.performanceEstimate(context.zone)}})()`);
    assert.equal(fit.missing,false,`${label}: RPG map missing`);assert.equal(fit.theme,theme,`${label}: wrong theme`);
    assert.ok(fit.rootWidth<=fit.innerWidth+1&&fit.bodyWidth<=fit.innerWidth+1,`${label}: horizontal overflow`);
    assert.ok(fit.asymmetry<=2,`${label}: asymmetric shell ${fit.asymmetry}`);assert.ok(Math.abs(fit.ratio-4/3)<.03,`${label}: map ratio ${fit.ratio}`);assert.ok(fit.viewportShare>.94,`${label}: map is not the full-screen primary surface ${fit.viewportShare}`);assert.equal(fit.hudInside,true,`${label}: HUD leaves map safe area`);
    assert.equal(fit.boardCovers,true,`${label}: camera board leaves an empty viewport edge`);assert.ok(fit.boardWidthRatio>1.55,`${label}: camera board width collapsed to ${fit.boardWidthRatio}`);assert.deepEqual([fit.boardIsolation,fit.boardDepth],['isolate','0'],`${label}: world depth can cover the HUD`);
    assert.equal(fit.playerInside,true,`${label}: player leaves camera`);assert.deepEqual(fit.small,[],`${label}: control below 44px`);assert.equal(fit.outside,0,`${label}: control leaves viewport`);assert.deepEqual(fit.copy,[],`${label}: copy below 10px`);
    assert.equal(fit.mapOpacity,'1');assert.equal(fit.mapFilter,'none');assert.ok(fit.mapSrc.endsWith(expectedMap),`${label}: wrong map ${fit.mapSrc}`);
    assert.equal(spriteFit.missing,false,`${label}: four-direction sprite missing`);assert.ok(Math.abs(spriteFit.boardHeightRatio-1.2)<.01,`${label}: vertical camera overscan ${spriteFit.boardHeightRatio}`);
    assert.deepEqual([spriteFit.columns,spriteFit.rows,spriteFit.walkFps],['8','4','12'],`${label}: sprite frame contract`);assert.equal(spriteFit.footAnchor,'0.5,0.9375');assert.match(spriteFit.spriteImage,/traveler-blue-4dir-v1\.png/);assert.equal(spriteFit.spriteSize,'800% 400%');
    assert.ok(spriteFit.playerHeight>=19&&spriteFit.playerHeight<=45,`${label}: traveler must stay near one tile, got ${spriteFit.playerHeight}px`);assert.ok(Math.abs(spriteFit.playerWidth/spriteFit.playerHeight-192/272)<.02,`${label}: traveler frame ratio ${spriteFit.playerWidth/spriteFit.playerHeight}`);assert.ok(Math.abs(spriteFit.spriteWidth-spriteFit.playerWidth)<1&&Math.abs(spriteFit.spriteHeight-spriteFit.playerHeight)<1,`${label}: sprite does not fill traveler frame`);
    assert.equal(depthFit.missing,false,`${label}: depth layers missing`);assert.equal(depthFit.contract,'foot-y',`${label}: actor depth is not foot anchored`);assert.equal(depthFit.count,depthFit.expected,`${label}: foreground data/render mismatch`);
    assert.ok(depthFit.count>=3,`${label}: representative foreground coverage missing`);assert.equal(depthFit.sameSource,true,`${label}: upper foreground must reuse the exact map art`);assert.equal(depthFit.opaque,true,`${label}: foreground uses opacity or theme paint`);assert.equal(depthFit.clipped,true,`${label}: foreground silhouette missing`);
    assert.ok(depthFit.depths.every(value=>value>0&&value<100)&&depthFit.playerDepth>0&&depthFit.playerDepth<100,`${label}: world depth escaped below the HUD`);assert.deepEqual(depthFit.collisions.filter(item=>item.walkable),[],`${label}: foreground collision mismatch`);
    assert.equal(environmentFit.missing,false,`${label}: environment light layer missing`);assert.equal(environmentFit.contract,'bounded-light');assert.equal(environmentFit.count,environmentFit.expected,`${label}: light data/render mismatch`);assert.ok(environmentFit.count>=3,`${label}: representative light coverage missing`);
    assert.ok(environmentFit.totalCoverage<.08,`${label}: environment light became a scene overlay ${environmentFit.totalCoverage}`);assert.deepEqual(environmentFit.styles.filter(item=>item.coverage<=0||item.coverage>=.04||item.opacity<=0||item.opacity>.65||item.filter!=='none'||item.blend!=='screen'||!item.background.includes('radial-gradient')||item.z!==1),[],`${label}: invalid bounded light style`);
    assert.equal(shadowFit.missing,false,`${label}: actor contact shadow missing`);assert.deepEqual(shadowFit.order,['travelRpgGroundLayer','travelRpgEnvironmentLayer','travelRpgShadowLayer','travelRpgActorLayer','travelRpgUpperLayer'],`${label}: world layer order`);
    assert.equal(shadowFit.contract,'foot-y');assert.equal(shadowFit.count,1+Number(shadowFit.hasNpc));assert.equal(shadowFit.hasNpcShadow,shadowFit.hasNpc,`${label}: NPC shadow presence mismatch`);assert.deepEqual(shadowFit.playerShadowContact,shadowFit.playerContact,`${label}: player shadow left the foot contact`);if(shadowFit.hasNpc)assert.deepEqual(shadowFit.npcShadowContact,shadowFit.npcContact,`${label}: NPC shadow left the foot contact`);
    assert.equal(shadowFit.shadowFoot,shadowFit.playerFoot);assert.match(shadowFit.shape,/polygon/);assert.match(shadowFit.background,/rgba?/);assert.deepEqual([shadowFit.shadowFilter,shadowFit.playerFilter,shadowFit.npcFilter],['none','none','none']);assert.ok(shadowFit.transition.split(',').every(value=>value.trim()==='0.11s'));
    assert.equal(staminaFit.missing,false,`${label}: stamina HUD missing`);assert.equal(staminaFit.inside,true,`${label}: stamina HUD leaves the viewport`);assert.equal(staminaFit.overlap,false,`${label}: stamina and objective overlap`);assert.equal(staminaFit.percent,`${staminaFit.stored.percent}%`);assert.ok(Math.abs(staminaFit.bar-staminaFit.stored.percent)<1,`${label}: stamina bar disagrees with saved stamina`);assert.match(staminaFit.steps,/\d[\d,]* \/ 10,000/);
    assert.equal(tileFit.missing,false,`${label}: semantic tile layer missing`);assert.deepEqual([tileFit.count,tileFit.declared,tileFit.unique],[tileFit.expected,tileFit.expected,tileFit.expected],`${label}: map must render one semantic node per tile`);assert.equal(tileFit.fullMapImages,0,`${label}: full-map image must not be painted`);assert.equal(tileFit.terrain,true,`${label}: tile terrain metadata missing`);assert.equal(tileFit.catalog,true,`${label}: rendered tile does not resolve through its catalog entry`);assert.equal(tileFit.markerScale,true,`${label}: world markers must scale with map tiles`);
    if(koreanPropFit.present){assert.equal(koreanPropFit.missing,false,`${label}: Korean prop missing`);assert.match(koreanPropFit.src,/cheongsachorong-welcome-prop-v1\.webp/);assert.ok(Math.abs(koreanPropFit.width-3)<.05&&Math.abs(koreanPropFit.height-4)<.05,`${label}: Korean prop lost its tile scale ${JSON.stringify(koreanPropFit)}`);assert.deepEqual([koreanPropFit.opacity,koreanPropFit.filter,koreanPropFit.imageFilter],['1','none','none']);assert.deepEqual(koreanPropFit.collisions,[false,false],`${label}: Korean prop collision mismatch`)}
    assert.equal(performanceFit.missing,false,`${label}: performance budget missing`);assert.equal(performanceFit.groundTiles,performanceFit.estimate.groundTiles);assert.equal(performanceFit.upperTiles,performanceFit.estimate.upperTiles);assert.ok(performanceFit.groundTiles<=performanceFit.budget.maxGroundTilesPerZone,`${label}: ground DOM budget exceeded`);assert.ok(performanceFit.upperTiles<=performanceFit.budget.maxUpperTilesPerZone,`${label}: upper DOM budget exceeded`);assert.ok(performanceFit.boardNodes<=performanceFit.budget.maxBoardDomNodes,`${label}: board DOM budget exceeded ${performanceFit.boardNodes}/${performanceFit.budget.maxBoardDomNodes}`);
    assert.deepEqual([tileFit.controlCount,tileFit.icons],[5,5],`${label}: drawn control icons missing`);assert.deepEqual(tileFit.controlText,['','','','',''],`${label}: controls must not use visible text`);assert.deepEqual(tileFit.touch,['none','none','none','none','none'],`${label}: controls must support press-and-hold`);assert.equal(tileFit.holds,true,`${label}: direction hold handlers missing`);assert.deepEqual(controlGuardFit,{count:5,selection:[['none','none'],['none','none'],['none','none'],['none','none'],['none','none']],guarded:true,iconEvents:true},`${label}: iOS hold opened selection, callout, or drag`);assert.ok(tileFit.alphas.every(value=>value<.75),`${label}: controls cover too much map ${tileFit.alphas}`);assert.equal(tileFit.sameActor,true,`${label}: NPC and player scale differ`);if(tileFit.hasNpc)assert.notEqual(tileFit.npcAnimation,'none',`${label}: NPC idle animation missing`);
  };
  const assertGameOverFits=async(label,theme)=>{
    const fit=await evaluate(`(()=>{const root=document.querySelector('.travelRpgGameOver'),art=document.querySelector('.travelRpgGameOverArt'),panel=document.querySelector('.travelRpgGameOverPanel'),buttons=[...document.querySelectorAll('.travelRpgGameOverPanel button')];if(!root||!art||!panel)return{missing:true};const r=root.getBoundingClientRect(),a=art.getBoundingClientRect(),p=panel.getBoundingClientRect(),style=getComputedStyle(art);return{missing:false,innerWidth,innerHeight,theme:document.documentElement.dataset.theme,rootWidth:document.documentElement.scrollWidth,bodyWidth:document.body.scrollWidth,rootHeight:r.height,artCovers:a.left<=r.left+1&&a.right>=r.right-1&&a.top<=r.top+1&&a.bottom>=r.bottom-1,artOpacity:style.opacity,artFilter:style.filter,artSrc:art.getAttribute('src'),panelInside:p.left>=0&&p.right<=innerWidth&&p.top>=0&&p.bottom<=innerHeight,panelSymmetry:Math.abs(p.left-(innerWidth-p.right)),buttonHeights:buttons.map(button=>button.getBoundingClientRect().height),tiny:[...panel.querySelectorAll('small,p,span')].map(el=>parseFloat(getComputedStyle(el).fontSize)).filter(size=>size<9.9)}})()`);
    assert.equal(fit.missing,false,`${label}: game-over screen missing`);assert.equal(fit.theme,theme);assert.ok(fit.rootWidth<=fit.innerWidth+1&&fit.bodyWidth<=fit.innerWidth+1,`${label}: horizontal overflow`);assert.ok(fit.rootHeight>=fit.innerHeight-1,`${label}: game-over is not full height`);assert.equal(fit.artCovers,true,`${label}: game-over art leaves an empty edge`);assert.deepEqual([fit.artOpacity,fit.artFilter],['1','none'],`${label}: game-over art is painted or filtered`);assert.match(fit.artSrc,/travel-stamina-game-over-v1\.webp/);assert.equal(fit.panelInside,true,`${label}: panel leaves viewport`);assert.ok(fit.panelSymmetry<=2,`${label}: panel is asymmetric`);assert.ok(fit.buttonHeights.length===2&&fit.buttonHeights.every(value=>value>=43),`${label}: game-over control below 44px`);assert.deepEqual(fit.tiny,[],`${label}: game-over copy below 10px`);
  };
  const assertThemeSurfaces=async(label,theme,rootSelector,tileSelector)=>{
    const themeFit=await evaluate(`(()=>{const root=document.querySelector(${JSON.stringify(rootSelector)});if(!root)return{missing:true};const visible=el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return s.display!=='none'&&s.visibility!=='hidden'&&Number(s.opacity)!==0&&r.width>0&&r.height>0};const backgroundOf=${effectiveBackground.toString()};const rgb=color=>(color.match(/[\\d.]+/g)||[]).slice(0,3).map(Number);const linear=value=>{const channel=value/255;return channel<=.04045?channel/12.92:Math.pow((channel+.055)/1.055,2.4)};const luminance=values=>.2126*linear(values[0])+.7152*linear(values[1])+.0722*linear(values[2]);const contrast=(a,b)=>{const first=luminance(a),second=luminance(b);return(Math.max(first,second)+.05)/(Math.min(first,second)+.05)};const tiles=[...root.querySelectorAll(${JSON.stringify(tileSelector)})].filter(visible).map(el=>{const style=getComputedStyle(el),background=backgroundOf(el),foreground=rgb(style.color);return{class:el.className,background:style.backgroundColor,foreground:style.color,brightness:background.length===3?background.reduce((sum,value)=>sum+value,0)/3:null,contrast:background.length===3&&foreground.length===3?contrast(background,foreground):null}});const canvas=backgroundOf(document.body);return{missing:false,theme:document.documentElement.dataset.theme,canvasBrightness:canvas.length===3?canvas.reduce((sum,value)=>sum+value,0)/3:null,tiles}})()`);
    assert.equal(themeFit.missing,false,`${label}: theme root missing`);assert.equal(themeFit.theme,theme,`${label}: expected ${theme} theme`);assert.ok(themeFit.tiles.length>0,`${label}: no theme surfaces inspected`);
    if(theme==='dark'){
      assert.ok(themeFit.canvasBrightness<80,`${label}: dark canvas stayed bright ${JSON.stringify(themeFit)}`);
      assert.deepEqual(themeFit.tiles.filter(row=>row.brightness===null||row.brightness<18||row.brightness>160),[],`${label}: mixed or near-black dark surface`);
    }else{
      assert.ok(themeFit.canvasBrightness>200,`${label}: light canvas stayed dark ${JSON.stringify(themeFit)}`);
      assert.deepEqual(themeFit.tiles.filter(row=>row.brightness===null||row.brightness<170),[],`${label}: mixed dark surface in light theme`);
    }
    assert.deepEqual(themeFit.tiles.filter(row=>row.contrast===null||row.contrast<3.5),[],`${label}: surface text contrast below 3.5`);
  };
  const assertShortsFits=async(label,theme)=>{
    const fit=await evaluate(`(()=>{const root=document.querySelector('.tqShortsScreen');if(!root)return{missing:true};const visible=el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return s.display!=='none'&&s.visibility!=='hidden'&&Number(s.opacity)!==0&&r.width>0&&r.height>0};const rect=el=>{const r=el.getBoundingClientRect();return{class:el.className,left:Math.round(r.left),right:Math.round(r.right),width:Math.round(r.width),height:Math.round(r.height)}};const controls=[...root.querySelectorAll('.shortsTop button,.shortsChoice,.shortsAction button,.shortsExplanation summary,.malbitShortTools button,.malbitShortProposal>button')].filter(visible);const surfaces=[...root.querySelectorAll('.shortsCard')].filter(visible);const tiles=[...root.querySelectorAll('.shortsCard,.shortsChoice,.shortsFeedback,.shortsExplanation,.malbitShortProposal')].filter(visible);const copy=[...root.querySelectorAll('.shortsInstruction,.shortsFeedback small,.shortsExplanation summary,.shortsExplanation small,.doubleTapHint,.shortsSwipe,.malbitShortTools button,.malbitShortDaily,.malbitShortProposal small,.malbitShortProposal p')].filter(visible);const channels=color=>(color.match(/[\\d.]+/g)||[]).slice(0,3).map(Number);const card=document.querySelector('.shortsCard');return{missing:false,innerWidth,rootWidth:document.documentElement.scrollWidth,bodyWidth:document.body.scrollWidth,cardOverflow:card?card.scrollWidth-card.clientWidth:0,outside:controls.filter(el=>{const r=el.getBoundingClientRect();return r.left<-1||r.right>innerWidth+1}).map(rect),small:controls.filter(el=>{const r=el.getBoundingClientRect();return r.width<43||r.height<43}).map(rect),offCenter:surfaces.filter(el=>{const r=el.getBoundingClientRect();return Math.abs(r.left-(innerWidth-r.right))>2}).map(el=>{const r=el.getBoundingClientRect();return{class:el.className,left:Math.round(r.left),rightGap:Math.round(innerWidth-r.right)}}),darkTiles:tiles.map(el=>({class:el.className,color:getComputedStyle(el).backgroundColor,rgb:channels(getComputedStyle(el).backgroundColor)})).filter(row=>row.rgb.length===3&&row.rgb.reduce((sum,value)=>sum+value,0)/3<170),tinyCopy:copy.map(el=>({class:el.className,size:parseFloat(getComputedStyle(el).fontSize)})).filter(row=>row.size<9.9)}})()`);
    assert.equal(fit.missing,false,`${label}: Shorts root missing`);
    assert.ok(fit.rootWidth<=fit.innerWidth+1&&fit.bodyWidth<=fit.innerWidth+1,`${label}: horizontal overflow ${fit.rootWidth}/${fit.bodyWidth}/${fit.innerWidth}`);
    assert.ok(fit.cardOverflow<=1,`${label}: Shorts card content overflow ${fit.cardOverflow}`);
    assert.deepEqual(fit.outside,[],`${label}: interactive element leaves viewport`);
    assert.deepEqual(fit.small,[],`${label}: touch target below 44px`);
    assert.deepEqual(fit.offCenter,[],`${label}: asymmetric Shorts card`);
    await assertThemeSurfaces(label,theme,'.tqShortsScreen','.shortsCard,.shortsChoice,.shortsFeedback,.shortsExplanation,.malbitShortProposal');
    assert.deepEqual(fit.tinyCopy,[],`${label}: Shorts copy below 10px`);
  };
  const assertRandomPracticeFits=async(label,theme)=>{
    const fit=await evaluate(`(()=>{const root=document.querySelector('.tqRandomPracticeScreen');if(!root)return{missing:true};const visible=el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return s.display!=='none'&&s.visibility!=='hidden'&&Number(s.opacity)!==0&&r.width>0&&r.height>0};const rect=el=>{const r=el.getBoundingClientRect();return{class:el.className,left:Math.round(r.left),right:Math.round(r.right),width:Math.round(r.width),height:Math.round(r.height)}};const controls=[...root.querySelectorAll('button:not(:disabled)')].filter(visible);const surfaces=[...root.querySelectorAll('.card')].filter(visible);const tiles=[...root.querySelectorAll('.card,.choice,.infinityBar div,.t1RandomTop .t1hud span,.hud span,.malbitQuestionTranslation,.malbitExplanationToggle,.malbitRandomExplanation.open .tqInlineExplanation')].filter(visible);const copy=[...root.querySelectorAll('.randomPracticeTop small,.infinityBar small,.t1hud span,.hud span,.instruction,.cat,.doubleTapHint,.t1TutorCoach small,.malbitQuestionTranslation small,.tqInlineAnswer small,.tqInlineExplanation h4,.counter')].filter(visible);const channels=color=>(color.match(/[\\d.]+/g)||[]).slice(0,3).map(Number);const card=root.querySelector('.card');return{missing:false,active:document.body.classList.contains('tq-random-practice-active'),innerWidth,rootWidth:document.documentElement.scrollWidth,bodyWidth:document.body.scrollWidth,cardOverflow:card?card.scrollWidth-card.clientWidth:0,outside:controls.filter(el=>{const r=el.getBoundingClientRect();return r.left<-1||r.right>innerWidth+1}).map(rect),small:controls.filter(el=>{const r=el.getBoundingClientRect();return r.width<43||r.height<43}).map(rect),offCenter:surfaces.filter(el=>{const r=el.getBoundingClientRect();return Math.abs(r.left-(innerWidth-r.right))>2}).map(el=>{const r=el.getBoundingClientRect();return{class:el.className,left:Math.round(r.left),rightGap:Math.round(innerWidth-r.right)}}),darkTiles:tiles.map(el=>({class:el.className,color:getComputedStyle(el).backgroundColor,rgb:channels(getComputedStyle(el).backgroundColor)})).filter(row=>row.rgb.length===3&&row.rgb.reduce((sum,value)=>sum+value,0)/3<170),tinyCopy:copy.map(el=>({class:el.className,size:parseFloat(getComputedStyle(el).fontSize)})).filter(row=>row.size<9.9)}})()`);
    assert.equal(fit.missing,false,`${label}: Random Practice root missing`);
    assert.equal(fit.active,true,`${label}: Random Practice body contract inactive`);
    assert.ok(fit.rootWidth<=fit.innerWidth+1&&fit.bodyWidth<=fit.innerWidth+1,`${label}: horizontal overflow ${fit.rootWidth}/${fit.bodyWidth}/${fit.innerWidth}`);
    assert.ok(fit.cardOverflow<=1,`${label}: Random Practice card content overflow ${fit.cardOverflow}`);
    assert.deepEqual(fit.outside,[],`${label}: interactive element leaves viewport`);
    assert.deepEqual(fit.small,[],`${label}: enabled touch target below 44px`);
    assert.deepEqual(fit.offCenter,[],`${label}: asymmetric Random Practice card`);
    await assertThemeSurfaces(label,theme,'.tqRandomPracticeScreen','.card,.choice,.infinityBar div,.t1RandomTop .t1hud span,.hud span,.malbitQuestionTranslation,.malbitExplanationToggle,.malbitRandomExplanation.open .tqInlineExplanation');
    assert.deepEqual(fit.tinyCopy,[],`${label}: Random Practice copy below 10px`);
  };
  const assertWritingFits=async(label,theme,review=false)=>{
    const fit=await evaluate(`(()=>{const root=document.querySelector(${review?"'.writingReview'":"'.screen>.card'"});if(!root)return{missing:true};const visible=el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return s.display!=='none'&&s.visibility!=='hidden'&&Number(s.opacity)!==0&&r.width>0&&r.height>0};const rect=el=>{const r=el.getBoundingClientRect();return{left:Math.round(r.left),right:Math.round(r.right),top:Math.round(r.top),bottom:Math.round(r.bottom),width:Math.round(r.width),height:Math.round(r.height)}};const parts=[...root.querySelectorAll('.writingPart')].filter(visible),inputs=[...root.querySelectorAll('[data-writing-part]')].filter(visible),labels=[...root.querySelectorAll('.writingPart label,.writingPart h4')].filter(visible);return{missing:false,theme:document.documentElement.dataset.theme,innerWidth,rootWidth:document.documentElement.scrollWidth,bodyWidth:document.body.scrollWidth,parts:parts.map(rect),inputs:inputs.map(el=>({key:el.dataset.writingPart,...rect(el)})),labels:labels.map(el=>el.textContent.trim()),small:[...root.querySelectorAll('small')].filter(visible).map(el=>parseFloat(getComputedStyle(el).fontSize)).filter(size=>size<9.9)}})()`);
    assert.equal(fit.missing,false,`${label}: writing surface missing`);assert.equal(fit.theme,theme,`${label}: expected ${theme} theme`);
    assert.ok(fit.rootWidth<=fit.innerWidth+1&&fit.bodyWidth<=fit.innerWidth+1,`${label}: horizontal overflow ${fit.rootWidth}/${fit.bodyWidth}/${fit.innerWidth}`);
    assert.equal(fit.parts.length,2,`${label}: writing must keep two visible answer sections`);
    assert.deepEqual(fit.labels.slice(0,2),['㉠（ㄱ）解答','㉡（ㄴ）解答'],`${label}: writing labels must identify both answers`);
    if(!review){
      assert.deepEqual(fit.inputs.map(row=>row.key),['giyeok','nieun'],`${label}: writing inputs must have independent keys`);
      assert.deepEqual(fit.inputs.filter(row=>row.left<-1||row.right>fit.innerWidth+1||row.height<44),[],`${label}: writing input outside viewport or below touch target`);
      assert.ok(fit.inputs[0].bottom<=fit.inputs[1].top,`${label}: writing inputs overlap`);
    }
    assert.deepEqual(fit.small,[],`${label}: writing copy below 10px`);
    await assertThemeSurfaces(label,theme,review?'.writingReview':'.screen>.card','.writingPart');
  };
  const assertReviewFits=async(label,theme,retry=false)=>{
    const fit=await evaluate(`(()=>{const root=document.querySelector(${retry?"'#sheetBody.tqReviewRetrySheet'":"'.tqReviewScreen'"});if(!root)return{missing:true};const visible=el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return s.display!=='none'&&s.visibility!=='hidden'&&Number(s.opacity)!==0&&r.width>0&&r.height>0};const rect=el=>{const r=el.getBoundingClientRect();return{class:el.className,left:Math.round(r.left),right:Math.round(r.right),width:Math.round(r.width),height:Math.round(r.height)}};const controls=[...root.querySelectorAll('button:not(:disabled)')].filter(visible);const surfaces=[...root.querySelectorAll(${retry?"'.tqReviewQuestion,.tqReviewDeep'":"'.tqReviewHero,.tqReviewStats,.tqReviewFilters,.tqReviewItem,.tqReviewEmpty'"})].filter(visible);const tiles=[...root.querySelectorAll(${retry?"'.tqReviewQuestion,.tqReviewChoices .choice,.tqReviewDeep,.tqReviewChoiceAnalysis li'":"'.tqReviewStats>div,.tqReviewFilters button,.tqReviewItem,.tqReviewEmpty'"})].filter(visible);const copy=[...root.querySelectorAll(${retry?"'.reward small,.tqReviewQuestion>small,.tqReviewQuestion li,.tqTranslationToggle,.doubleTapHint,.tqReviewDeep h4,.tqReviewDeep blockquote,.tqReviewChoiceAnalysis span'":"'.tqReviewHero small,.tqReviewHero p,.tqReviewStats small,.tqReviewFilters button,.tqReviewBadge small,.tqReviewItem p,.tqReviewItem>div>small,.tqReviewEmpty p'"})].filter(visible);const channels=color=>(color.match(/[\\d.]+/g)||[]).slice(0,3).map(Number);return{missing:false,active:document.body.classList.contains('tq-review-active'),innerWidth,rootWidth:document.documentElement.scrollWidth,bodyWidth:document.body.scrollWidth,rootOverflow:root.scrollWidth-root.clientWidth,outside:controls.filter(el=>{const r=el.getBoundingClientRect();return r.left<-1||r.right>innerWidth+1}).map(rect),small:controls.filter(el=>{const r=el.getBoundingClientRect();return r.width<43||r.height<43}).map(rect),offCenter:surfaces.filter(el=>{const r=el.getBoundingClientRect();return Math.abs(r.left-(innerWidth-r.right))>2}).map(el=>{const r=el.getBoundingClientRect();return{class:el.className,left:Math.round(r.left),rightGap:Math.round(innerWidth-r.right)}}),darkTiles:tiles.map(el=>({class:el.className,color:getComputedStyle(el).backgroundColor,rgb:channels(getComputedStyle(el).backgroundColor)})).filter(row=>row.rgb.length===3&&row.rgb.reduce((sum,value)=>sum+value,0)/3<170),tinyCopy:copy.map(el=>({class:el.className,size:parseFloat(getComputedStyle(el).fontSize)})).filter(row=>row.size<9.9)}})()`);
    assert.equal(fit.missing,false,`${label}: Review root missing`);
    assert.equal(fit.active,true,`${label}: Review body contract inactive`);
    assert.ok(fit.rootWidth<=fit.innerWidth+1&&fit.bodyWidth<=fit.innerWidth+1,`${label}: horizontal overflow ${fit.rootWidth}/${fit.bodyWidth}/${fit.innerWidth}`);
    assert.ok(fit.rootOverflow<=1,`${label}: Review content overflow ${fit.rootOverflow}`);
    assert.deepEqual(fit.outside,[],`${label}: interactive element leaves viewport`);
    assert.deepEqual(fit.small,[],`${label}: enabled touch target below 44px`);
    assert.deepEqual(fit.offCenter,[],`${label}: asymmetric Review surface`);
    await assertThemeSurfaces(label,theme,retry?'#sheetBody.tqReviewRetrySheet':'.tqReviewScreen',retry?'.tqReviewQuestion,.tqReviewChoices .choice,.tqReviewDeep,.tqReviewChoiceAnalysis li':'.tqReviewStats>div,.tqReviewFilters button,.tqReviewItem,.tqReviewEmpty');
    assert.deepEqual(fit.tinyCopy,[],`${label}: Review copy below 10px`);
  };
  const assertGameFits=async(label,rootSelector,theme)=>{
    const fit=await evaluate(`(()=>{const root=document.querySelector(${JSON.stringify(rootSelector)});if(!root)return{missing:true};const visible=el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return s.display!=='none'&&s.visibility!=='hidden'&&Number(s.opacity)!==0&&r.width>0&&r.height>0};const rect=el=>{const r=el.getBoundingClientRect();return{class:el.className,left:Math.round(r.left),right:Math.round(r.right),width:Math.round(r.width),height:Math.round(r.height)}};const controls=[...root.querySelectorAll('button:not(:disabled)')].filter(visible);const surfaces=[...root.querySelectorAll('.tqGameArena,.t1GameLoadout,.tqGameStageList,.t1TrailBoard,.t1RunLoadout,.malbitBattleScreen>.card')].filter(visible);const tiles=[...root.querySelectorAll('.t1GameGear,.tqGameStage:not(.on),.t1RunSlot,.t1TrailNode.unknown')].filter(visible);const copy=[...root.querySelectorAll('.t1GameGear small,.t1RarityLegend span,.t1RunRule,.t1RunSlot small,.tqGameTts')].filter(visible);const channels=color=>(color.match(/[\d.]+/g)||[]).slice(0,3).map(Number);return{missing:false,innerWidth,rootWidth:document.documentElement.scrollWidth,bodyWidth:document.body.scrollWidth,outside:controls.filter(el=>{const r=el.getBoundingClientRect();return r.left<-1||r.right>innerWidth+1}).map(rect),small:controls.filter(el=>{const r=el.getBoundingClientRect();return r.width<43||r.height<43}).map(rect),offCenter:surfaces.filter(el=>{const r=el.getBoundingClientRect();return Math.abs(r.left-(innerWidth-r.right))>2}).map(el=>{const r=el.getBoundingClientRect();return{class:el.className,left:Math.round(r.left),rightGap:Math.round(innerWidth-r.right)}}),darkTiles:tiles.map(el=>({class:el.className,color:getComputedStyle(el).backgroundColor,rgb:channels(getComputedStyle(el).backgroundColor)})).filter(row=>row.rgb.length===3&&row.rgb.reduce((sum,value)=>sum+value,0)/3<110),tinyCopy:copy.map(el=>({class:el.className,size:parseFloat(getComputedStyle(el).fontSize)})).filter(row=>row.size<9.9)}})()`);
    assert.equal(fit.missing,false,`${label}: Game root missing`);
    assert.ok(fit.rootWidth<=fit.innerWidth+1&&fit.bodyWidth<=fit.innerWidth+1,`${label}: horizontal overflow ${fit.rootWidth}/${fit.bodyWidth}/${fit.innerWidth}`);
    assert.deepEqual(fit.outside,[],`${label}: interactive element leaves viewport`);
    assert.deepEqual(fit.small,[],`${label}: enabled touch target below 44px`);
    assert.deepEqual(fit.offCenter,[],`${label}: asymmetric Game surface`);
    await assertThemeSurfaces(label,theme,rootSelector,'.t1GameGear,.tqGameStage:not(.on),.t1RunSlot,.t1TrailNode.unknown');
    assert.deepEqual(fit.tinyCopy,[],`${label}: Game copy below 10px`);
  };
  const assertHomeFits=async(label,theme)=>{
    if(await evaluate(`!!window.HARUMAL_HUB`)){
      const f=await evaluate(`(()=>{const root=document.querySelector('.hubHome');const buttons=[...root.querySelectorAll('button')].filter(e=>e.getBoundingClientRect().width);return{overflow:document.documentElement.scrollWidth-innerWidth,small:buttons.filter(e=>{const r=e.getBoundingClientRect();return r.width<43||r.height<43}).map(e=>e.className),outside:buttons.filter(e=>{const r=e.getBoundingClientRect();return r.left< -1||r.right>innerWidth+1}).map(e=>e.className),cta:root.querySelectorAll('[data-hub-action="continue"]').length,cards:[...root.querySelectorAll('.hubQuickGrid .hubMenuCard')].map(e=>e.dataset.hubAction)}})()`);
      assert.ok(f.overflow<=1,label+' overflow');assert.deepEqual(f.small,[],label+' 44px targets');assert.deepEqual(f.outside,[],label+' horizontal containment');if(process.env.HARUMAN_INTRO_BASELINE&&!f.cards.length)assert.equal(f.cta,1,label+' prior-production primary lesson');else{assert.equal(f.cta,0,label+' no primary Home Continue');const approved=['path','practice','travel'];if(process.env.HARUMAN_INTRO_BASELINE){assert.ok([approved,['path','shorts','random','mock']].some(list=>list.length===f.cards.length&&list.every((v,i)=>v===f.cards[i])),label+' production or approved course tracks '+JSON.stringify(f.cards))}else{assert.deepEqual(f.cards,approved,label+' three approved course tracks')}}return;
    }
    const fit=await evaluate(`(()=>{const root=document.querySelector('.tqHomeScreen');if(!root)return{missing:true};const visible=el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return s.display!=='none'&&s.visibility!=='hidden'&&Number(s.opacity)!==0&&r.width>0&&r.height>0};const rect=el=>{const r=el.getBoundingClientRect();return{class:el.className,left:Math.round(r.left),right:Math.round(r.right),width:Math.round(r.width),height:Math.round(r.height)}};const controls=[...root.querySelectorAll('button:not(:disabled)')].filter(visible);const levels=[...root.querySelectorAll(':scope>.t1level button')].filter(visible);const surfaces=[...root.querySelectorAll(':scope>.t1level,.tqTodayLesson,.tqHomeReview,.harumalDiscover,.tqTravelFeature:not(.harumalDiscover .tqTravelFeature),.tqV9Modes,.tqV9Utility,.tqV9Week')].filter(visible);const tiles=[...root.querySelectorAll('.tqV9Mode,.tqV9Utility button,.tqV9Week')].filter(visible);const copy=[...root.querySelectorAll('.tqV9Greeting small,.tqV9SectionHead span,.tqV9Mode small,.tqV9Utility small,.tqV9Week p,.tqV9Day small')].filter(visible);const channels=color=>(color.match(/[\d.]+/g)||[]).slice(0,3).map(Number);return{missing:false,innerWidth,rootWidth:document.documentElement.scrollWidth,bodyWidth:document.body.scrollWidth,levels:levels.map(el=>({...rect(el),text:el.textContent.trim(),labelVisible:el.matches('.v35BeginnerLevel')?visible(el.querySelector('b')):true})),outside:controls.filter(el=>{const r=el.getBoundingClientRect();return r.left<-1||r.right>innerWidth+1}).map(rect),small:controls.filter(el=>{const r=el.getBoundingClientRect();return r.width<43||r.height<43}).map(rect),offCenter:surfaces.filter(el=>{const r=el.getBoundingClientRect();return Math.abs(r.left-(innerWidth-r.right))>2}).map(el=>{const r=el.getBoundingClientRect();return{class:el.className,left:Math.round(r.left),rightGap:Math.round(innerWidth-r.right)}}),darkTiles:tiles.map(el=>({class:el.className,color:getComputedStyle(el).backgroundColor,rgb:channels(getComputedStyle(el).backgroundColor)})).filter(row=>row.rgb.length===3&&row.rgb.reduce((sum,value)=>sum+value,0)/3<170),tinyCopy:copy.map(el=>({class:el.className,size:parseFloat(getComputedStyle(el).fontSize)})).filter(row=>row.size<9.9)}})()`);
    assert.equal(fit.missing,false,`${label}: Home root missing`);
    assert.ok(fit.rootWidth<=fit.innerWidth+1&&fit.bodyWidth<=fit.innerWidth+1,`${label}: horizontal overflow ${fit.rootWidth}/${fit.bodyWidth}/${fit.innerWidth}`);
    assert.deepEqual(fit.outside,[],`${label}: interactive element leaves viewport`);
    assert.deepEqual(fit.small,[],`${label}: enabled touch target below 44px`);
    assert.deepEqual(fit.offCenter,[],`${label}: asymmetric Home surface`);
    const discovery=await evaluate(`(()=>{const row=document.querySelector('.harumalDiscover');return row?[...row.children].map(el=>{const r=el.getBoundingClientRect();return{left:r.left,right:r.right,width:r.width,height:r.height}}):[]})()`);
    if(discovery.length||process.env.HARUMAN_INTRO_BASELINE!=='1'){
    assert.equal(discovery.length,2,`${label}: discovery keeps Shorts and Travel`);
    assert.ok(Math.abs(discovery[0].width-discovery[1].width)<=2,`${label}: discovery columns have equal width`);
    assert.ok(discovery[0].right<=discovery[1].left,`${label}: discovery cards cannot overlap`);
    assert.ok(discovery.every(r=>r.left>=0&&r.right<=fit.innerWidth&&r.height>=44),`${label}: discovery cards fit and remain tappable`);
    }
    assert.equal(fit.levels.length,3,`${label}: Home learning-path selector must keep three choices`);
    assert.ok(Math.max(...fit.levels.map(row=>row.width))-Math.min(...fit.levels.map(row=>row.width))<=2,`${label}: learning-path choices must fill equal columns`);
    assert.equal(fit.levels[0].labelVisible,true,`${label}: beginner label must remain visible`);
    await assertThemeSurfaces(label,theme,'.tqHomeScreen',':scope>.t1level,.tqTodayLesson,.tqHomeReview,.tqTravelFeature,.tqV9Mode,.tqV9Utility button,.tqV9Week');
    assert.deepEqual(fit.tinyCopy,[],`${label}: Home copy below 10px`);
    assert.equal(await evaluate(`[...document.querySelectorAll('.tqHomeScreen>.t1level button')].every(el=>parseFloat(getComputedStyle(el).fontSize)>=12)`),true,`${label}: goal labels below 12px`);
  };
  const assertBeginnerGrammarFits=async(label,theme)=>{
    const fit=await evaluate(`(()=>{const root=document.querySelector('.bgScreen');if(!root)return{missing:true};const visible=el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return s.display!=='none'&&s.visibility!=='hidden'&&Number(s.opacity)!==0&&r.width>0&&r.height>0};const rect=el=>{const r=el.getBoundingClientRect();return{class:el.className,left:Math.round(r.left),right:Math.round(r.right),width:Math.round(r.width),height:Math.round(r.height)}};const controls=[...root.querySelectorAll('button:not(:disabled)')].filter(visible);const surfaces=[...root.querySelectorAll(':scope>.bgHero,:scope>.bgMethod,:scope>.bgResume,:scope>.bgChapterIntro,:scope>.bgLessonList,:scope>.bgScope,:scope>.bgLessonHero,:scope>.bgFormula,:scope>.bgRuleCard,:scope>.bgExamples,:scope>.bgTrap,:scope>.bgDrill,:scope>.bgWriting,:scope>.bgLessonFinish,:scope>.bgLessonNav')].filter(visible);const copy=[...root.querySelectorAll('small,em,p,.bgMethod span,.bgVariant code')].filter(visible);return{missing:false,theme:document.documentElement.dataset.theme,innerWidth,rootWidth:document.documentElement.scrollWidth,bodyWidth:document.body.scrollWidth,screenOverflow:root.scrollWidth-root.clientWidth,outside:controls.filter(el=>!el.closest('.bgChapterStrip,.bgUnitStrip')).filter(el=>{const r=el.getBoundingClientRect();return r.left<-1||r.right>innerWidth+1}).map(rect),small:controls.filter(el=>{const r=el.getBoundingClientRect();return r.width<43||r.height<43}).map(rect),offCenter:surfaces.filter(el=>{const r=el.getBoundingClientRect();return Math.abs(r.left-(innerWidth-r.right))>2}).map(el=>{const r=el.getBoundingClientRect();return{class:el.className,left:Math.round(r.left),rightGap:Math.round(innerWidth-r.right)}}),tinyCopy:copy.map(el=>({class:el.className,size:parseFloat(getComputedStyle(el).fontSize),text:el.textContent.trim().slice(0,24)})).filter(row=>row.size<9.9)}})()`);
    assert.equal(fit.missing,false,`${label}: beginner grammar root missing`);
    assert.equal(fit.theme,theme,`${label}: expected ${theme} theme`);
    assert.ok(fit.rootWidth<=fit.innerWidth+1&&fit.bodyWidth<=fit.innerWidth+1,`${label}: horizontal overflow ${fit.rootWidth}/${fit.bodyWidth}/${fit.innerWidth}`);
    assert.ok(fit.screenOverflow<=1,`${label}: grammar content overflow ${fit.screenOverflow}`);
    assert.deepEqual(fit.outside,[],`${label}: interactive element leaves viewport`);
    assert.deepEqual(fit.small,[],`${label}: enabled touch target below 44px`);
    assert.deepEqual(fit.offCenter,[],`${label}: asymmetric grammar surface`);
    await assertThemeSurfaces(label,theme,'.bgScreen','.bgMethod,.bgChapterCard,.bgLessonRow,.bgScope,.bgFormula,.bgRuleCard,.bgExamples,.bgVariant,.bgDrill,.bgWriting,.bgLessonFinish');
    assert.deepEqual(fit.tinyCopy,[],`${label}: grammar copy below 10px`);
  };
  const openStoredShorts=async(index,examLevel=2)=>{
    const lv=Number(examLevel)===1?1:2;
    await evaluate(`(()=>{S.lang='ja';S.view='shorts';save();localStorage.setItem('topikQuestExamLevel',${JSON.stringify(String(lv))});localStorage.setItem('topikQuestShortsV1',JSON.stringify({schema:2,activeLevel:${lv},levels:{1:{index:${lv===1?Number(index):0},selected:null,locked:false,total:0,score:0,streak:0,recent:[],orderId:null,choiceOrder:null},2:{index:${lv===2?Number(index):0},selected:null,locked:false,total:0,score:0,streak:0,recent:[],orderId:null,choiceOrder:null}},daily:{}}))})()`);
    await send('Page.reload',{ignoreCache:true});await ready();
    for(let wait=0;wait<50;wait++){if(await evaluate(`!!document.querySelector('.shortsCard')`))return;await sleep(50)}
    throw new Error('Stored Shorts card did not render');
  };
  const openExhaustedShortsCycle=async(examLevel=1)=>{
    const lv=Number(examLevel)===1?1:2;
    const seeded=await evaluate(`(()=>{const lv=${lv},deck=window.HARUMAL_SHORTS_DECK(lv),identities=deck.map(item=>window.MALBIT_SHORTS_CYCLE.identity(item,lv)),families=[...new Set(identities.map(item=>item.family))],index=deck.findIndex(item=>item.bankId==='M01-I-R-31'),current=identities[index],blank={index:0,selected:null,locked:false,total:0,score:0,streak:0,recent:[],orderId:null,choiceOrder:null,cardId:null,familyId:null,recentIds:[],recentFamilies:[],cycleFamilies:[],cycle:0,isReview:false},active={...blank,index,orderId:deck[index].bankId,cardId:current.id,familyId:current.family,recentIds:[current.id],recentFamilies:[current.family],cycleFamilies:families};S.lang='ja';S.view='shorts';save();localStorage.setItem('topikQuestExamLevel',String(lv));localStorage.setItem('topikQuestShortsV1',JSON.stringify({schema:3,activeLevel:lv,levels:{1:lv===1?active:blank,2:lv===2?active:blank},daily:{}}));return{familyCount:families.length,currentFamily:current.family,currentId:current.id}})()`);
    assert.ok(seeded.familyCount>1,'S03 mobile proof needs more than one semantic family');
    await send('Page.reload',{ignoreCache:true});await ready();
    for(let wait=0;wait<50;wait++){if(await evaluate(`!!document.querySelector('.shortsCard')`))return seeded;await sleep(50)}
    throw new Error('Exhausted Shorts cycle did not render');
  };
  const submitShortsLabel=async label=>{
    const choiceIndex=await evaluate(`[...document.querySelectorAll('.shortsChoice span')].findIndex(node=>node.textContent.trim()===${JSON.stringify(label)})`);
    assert.ok(choiceIndex>=0,`Shorts answer missing: ${label}`);
    await tap('.shortsChoice',choiceIndex,120);await tap('.shortsChoice',choiceIndex,180);
    assert.ok(await evaluate(`!!document.querySelector('.shortsFeedback')`),'Shorts feedback must appear after submission');
  };
  const rpgPath=async(kind='scene',targetId='')=>evaluate(`(()=>{const store=JSON.parse(localStorage.getItem('malbitStoryV1')),state=store.episodes['route-001-airport-myeongdong'],match=MALBIT_TRAVEL_RPG.contextForProgress(state.packId,state.exploration,state.sceneId);if(!match)return null;const target=${JSON.stringify(kind)}==='scene'?match.anchor:${JSON.stringify(kind)}==='portal'?match.zone.portals.find(item=>item.id===${JSON.stringify(targetId)}):match.zone.pois.find(item=>item.id===${JSON.stringify(targetId)});if(!target)return null;const range=MALBIT_TRAVEL_RPG.interactionRange(match.zone),queue=[{x:state.exploration.x,y:state.exploration.y,path:[]}],seen=new Set([state.exploration.x+','+state.exploration.y]);while(queue.length){const current=queue.shift();if(Math.abs(current.x-target.x)+Math.abs(current.y-target.y)<=range)return current.path;for(const [direction,delta] of Object.entries(MALBIT_TRAVEL_RPG.directions)){const x=current.x+delta.x,y=current.y+delta.y,key=x+','+y;if(seen.has(key)||!MALBIT_TRAVEL_RPG.isWalkable(match.zone,x,y,state.sceneId))continue;seen.add(key);queue.push({x,y,path:[...current.path,direction]})}}return null})()`);
  const moveRpgTo=async(kind='scene',targetId='')=>{
    for(let wait=0;wait<30;wait++){if(!await evaluate(`MALBIT_TRAVEL_RPG_CUES?.active`))break;await sleep(20)}
    assert.equal(await evaluate(`MALBIT_TRAVEL_RPG_CUES?.active`),false,'previous interaction cue did not release movement controls');
    const path=await rpgPath(kind,targetId);assert.ok(Array.isArray(path),`RPG target unreachable: ${kind} ${targetId}`);
    const applied=await evaluate(`(()=>{const store=JSON.parse(localStorage.getItem('malbitStoryV1')),state=store.episodes['route-001-airport-myeongdong'],match=MALBIT_TRAVEL_RPG.contextForProgress(state.packId,state.exploration,state.sceneId);let progress=state.exploration;for(const direction of ${JSON.stringify(path)}){const result=MALBIT_TRAVEL_RPG.step(match.zone,progress,direction,state.sceneId);if(!result.moved)return false;progress=result.progress}state.exploration=progress;localStorage.setItem('malbitStoryV1',JSON.stringify(store));render();return true})()`);assert.equal(applied,true,`RPG path crossed a blocked tile: ${kind} ${targetId}`);await sleep(80);
    assert.equal(await evaluate(`document.querySelector('.travelRpgAction')?.disabled`),false,`RPG action disabled at ${kind} ${targetId}`);
  };
  const assertSmoothRpgMotion=async()=>{
    await evaluate(`(()=>{const store=JSON.parse(localStorage.getItem('malbitStoryV1')),state=store.episodes['route-001-airport-myeongdong'];state.exploration={...state.exploration,version:2,x:14,y:18,direction:'down'};localStorage.setItem('malbitStoryV1',JSON.stringify(store));render();window.__malbitSpriteNode=document.querySelector('.travelRpgSprite');window.__malbitShadowNode=document.querySelector('.travelRpgShadow.player');window.__malbitGroundNode=document.querySelector('.travelRpgGroundLayer')})()`);await sleep(50);
    // Camera placement clears its temporary transition override on the next frame.
    for(let wait=0;wait<40;wait++){if(await evaluate(`document.querySelector('.travelRpgBoard')?.style.transition!== 'none'`))break;await sleep(20)}
    const before=await evaluate(`(()=>{const viewport=document.querySelector('.travelRpgViewport'),board=document.querySelector('.travelRpgBoard'),player=document.querySelector('.travelRpgPlayer'),shadow=document.querySelector('.travelRpgShadow.player'),sprite=document.querySelector('.travelRpgSprite'),v=viewport.getBoundingClientRect(),b=board.getBoundingClientRect(),p=player.getBoundingClientRect(),s=getComputedStyle(sprite);return{left:b.left,top:b.top,playerLeft:player.style.left,playerTop:player.style.top,shadowLeft:shadow.style.left,shadowTop:shadow.style.top,duration:getComputedStyle(board).transitionDuration,idle:player.classList.contains('idle'),idleDuration:s.animationDuration,walkFps:player.dataset.walkFps,centerX:p.left+p.width*.5-(v.left+v.width*.5),centerY:p.top+p.height*.9375-(v.top+v.height*.5),background:s.backgroundImage}})()`);
    assert.equal(before.idle,true,'resting traveler must use the idle loop');assert.equal(before.idleDuration,'0.96s');assert.equal(before.walkFps,'12');assert.ok(Math.abs(before.centerX)<2&&Math.abs(before.centerY)<2,`interior camera must keep the foot anchor centered: ${JSON.stringify(before)}`);
    await evaluate(`malbitTravelStep('down')`);await sleep(70);
    const middle=await evaluate(`(()=>{const board=document.querySelector('.travelRpgBoard'),player=document.querySelector('.travelRpgPlayer'),shadow=document.querySelector('.travelRpgShadow.player'),sprite=document.querySelector('.travelRpgSprite'),b=board.getBoundingClientRect(),s=getComputedStyle(sprite),animation=sprite.getAnimations()[0],currentTime=animation?.currentTime;let frameA=s.backgroundPositionX,frameB=frameA;if(animation){animation.currentTime=10;frameA=getComputedStyle(sprite).backgroundPositionX;animation.currentTime=95;frameB=getComputedStyle(sprite).backgroundPositionX;animation.currentTime=currentTime}return{left:b.left,top:b.top,busy:MALBIT_TRAVEL_RPG_MOTION.busy,walking:player.classList.contains('walking'),direction:player.classList.contains('down'),animations:board.getAnimations().length,spriteAnimations:sprite.getAnimations().length,sameNode:window.__malbitSpriteNode===sprite,sameShadowNode:window.__malbitShadowNode===shadow,shadowContact:[shadow.style.left,shadow.style.top,shadow.style.zIndex],playerContact:[player.style.left,player.style.top,player.style.zIndex],shadowAnimations:shadow.getAnimations().length,duration:s.animationDuration,background:s.backgroundImage,frameA,frameB,opacity:s.opacity,filter:s.filter}})()`);
    assert.equal(middle.busy,true,'movement must stay active while interpolating');assert.equal(middle.walking,true,'player walk cycle missing');assert.equal(middle.direction,true,'movement must switch to a real down-facing row');assert.ok(middle.animations>0,'camera transition missing');assert.ok(middle.spriteAnimations>0,'12fps sprite animation missing');
    assert.equal(middle.sameNode,true,'walking must not replace the sprite DOM');assert.equal(middle.sameShadowNode,true,'walking must not replace the shadow DOM');assert.deepEqual(middle.shadowContact,middle.playerContact,'walking shadow must share the live foot contact');assert.ok(middle.shadowAnimations>0,'shadow must interpolate with the actor');assert.equal(middle.duration,'0.333333s');assert.equal(middle.background,before.background,'walking must keep one decoded sprite image');assert.equal(middle.opacity,'1');assert.equal(middle.filter,'none');
    assert.notEqual(middle.frameA,middle.frameB,'12fps walk frames did not advance between 10ms and 95ms');
    if(!fs.existsSync(path.join(out,'00ma-traveler-walk-down-12fps.png')))await shot('00ma-traveler-walk-down-12fps.png');
    for(let wait=0;wait<40;wait++){if(!await evaluate(`MALBIT_TRAVEL_RPG_MOTION.busy`))break;await sleep(20)}
    const after=await evaluate(`(()=>{const board=document.querySelector('.travelRpgBoard'),player=document.querySelector('.travelRpgPlayer'),shadow=document.querySelector('.travelRpgShadow.player'),b=board.getBoundingClientRect();return{left:b.left,top:b.top,busy:MALBIT_TRAVEL_RPG_MOTION.busy,playerLeft:player.style.left,playerTop:player.style.top,shadowLeft:shadow.style.left,shadowTop:shadow.style.top}})()`);
    assert.equal(after.busy,false);assert.notEqual(before.playerTop,after.playerTop,'player did not reach the next tile');assert.deepEqual([after.shadowLeft,after.shadowTop],[after.playerLeft,after.playerTop],'shadow did not settle at the player foot');
    assert.ok(Math.hypot(middle.left-before.left,middle.top-before.top)>0.5,'camera did not leave its start');assert.ok(Math.hypot(after.left-middle.left,after.top-middle.top)>0.5,'camera snapped directly to its end');
    assert.match(before.duration,/0\.16s/);
    await evaluate(`malbitTravelStep('right');malbitTravelStep('left');malbitTravelStep('right')`);
    assert.ok(await evaluate(`MALBIT_TRAVEL_RPG_MOTION.queued>=2`),'rapid input was not queued');
    for(let wait=0;wait<100;wait++){if(!await evaluate(`MALBIT_TRAVEL_RPG_MOTION.busy`))break;await sleep(20)}
    assert.equal(await evaluate(`MALBIT_TRAVEL_RPG_MOTION.busy`),false,'rapid movement queue did not finish');
    await evaluate(`(()=>{const store=JSON.parse(localStorage.getItem('malbitStoryV1')),state=store.episodes['route-001-airport-myeongdong'];state.exploration={...state.exploration,version:2,x:14,y:18,direction:'down'};localStorage.setItem('malbitStoryV1',JSON.stringify(store));render();window.__malbitSpriteNode=document.querySelector('.travelRpgSprite');window.__malbitGroundNode=document.querySelector('.travelRpgGroundLayer')})()`);await sleep(80);
    const frameTimes=await evaluate(`new Promise(resolve=>{const samples=[];let previous=0,count=0;const frame=now=>{if(previous)samples.push(now-previous);previous=now;count+=1;if(count===3)malbitTravelStep('down');if(count<48)requestAnimationFrame(frame);else resolve(samples)};requestAnimationFrame(frame)})`);
    const budget=await evaluate(`MALBIT_TRAVEL_RPG.worldByRoute('route-001-airport-myeongdong').performanceBudget`),sorted=[...frameTimes].sort((a,b)=>a-b),p95=sorted[Math.max(0,Math.ceil(sorted.length*.95)-1)],longFrames=frameTimes.filter(value=>value>budget.longFrameMs),longFrameRatio=longFrames.length/frameTimes.length;
    assert.ok(frameTimes.length>=45,'frame budget needs a representative movement sample');assert.ok(p95<=budget.maxP95FrameMs,`movement frame p95 ${p95.toFixed(2)}ms exceeds ${budget.maxP95FrameMs}ms`);assert.ok(longFrameRatio<=budget.maxLongFrameRatio,`movement long-frame ratio ${(longFrameRatio*100).toFixed(1)}% exceeds ${budget.maxLongFrameRatio*100}%`);
    fs.writeFileSync(path.join(out,'travel-performance-budget.json'),JSON.stringify({budget,sampleCount:frameTimes.length,p95FrameMs:Number(p95.toFixed(3)),longFrames:longFrames.length,longFrameRatio:Number(longFrameRatio.toFixed(4))},null,2));
    const holdBefore=(await state()).exploration.steps;await evaluate(`malbitTravelHoldStart({preventDefault(){},pointerId:9,currentTarget:{setPointerCapture(){}}},'right')`);await sleep(380);await evaluate(`malbitTravelHoldStop({preventDefault(){}})`);
    for(let wait=0;wait<40;wait++){if(!await evaluate(`MALBIT_TRAVEL_RPG_MOTION.busy`))break;await sleep(20)}
    const hold=await evaluate(`(()=>{const store=JSON.parse(localStorage.getItem('malbitStoryV1')),state=store.episodes['route-001-airport-myeongdong'];return{steps:state.exploration.steps,sameSprite:window.__malbitSpriteNode===document.querySelector('.travelRpgSprite'),sameGround:window.__malbitGroundNode===document.querySelector('.travelRpgGroundLayer'),notice:document.querySelector('.travelRpgToast')?.textContent||''}})()`);
    assert.ok(hold.steps-holdBefore>=2,`press-and-hold moved only ${hold.steps-holdBefore} tiles`);assert.equal(hold.sameSprite,true,'held movement replaced the sprite DOM');assert.equal(hold.sameGround,true,'held movement repainted the tilemap');assert.equal(hold.notice,'','blocked movement must stay silent');await sleep(180);assert.equal((await state()).exploration.steps,hold.steps,'movement continued after releasing the direction key');
  };
  const openRpgScene=async()=>{
    if(!await evaluate(`!!document.querySelector('.travelRpgCard')`))return false;
    await moveRpgTo('scene');await tap('.travelRpgAction',0,160);
    assert.equal(await evaluate(`!!document.querySelector('.travelRpgCard')`),false,'scene interaction must open the existing event card');
    return true;
  };
  const startFresh=async(seedMetrics=false)=>{
    await evaluate(`localStorage.removeItem('malbitStoryV1');${seedMetrics?"localStorage.setItem('malbitStoryV1',JSON.stringify({version:1,activePackId:'route-001-airport-myeongdong',episodes:{},metrics:{version:2,routeStarts:5,routeCompletions:4,myeongdongEntries:3,exchangeSessions:2,priceQuestStarts:4,priceQuestCompletions:3,priceQuestWrongSubmissions:2,priceQuestWalletTotal:180000}}));":''}S.lang='ja';S.view='home';save();render()`);
    await tap('[data-hub-action="practice"]');
    assert.equal(await evaluate(`!!document.querySelector('[data-hub-action="travel"]')`),true,'Travel remains reachable in More practice');
    let opened=false;
    if(seedMetrics){
      for(let attempt=0;attempt<3&&!opened;attempt++){
        if(await evaluate(`!!document.querySelector('[data-hub-action="travel"]:not([disabled])')`))await tap('[data-hub-action="travel"]');
        for(let wait=0;wait<20;wait++){if(await evaluate(`document.querySelector('.travelHubHead h1')?.textContent==='旅行モード'`)){opened=true;break}await sleep(50)}
      }
    }else{
      await evaluate(`scrollTo({top:42,left:0,behavior:'auto'})`);
      await evaluate(`malbitTravelOpen()`);
      for(let wait=0;wait<40;wait++){if(await evaluate(`document.querySelector('.travelHubHead h1')?.textContent==='旅行モード'`)){opened=true;break}await sleep(50)}
    }
    assert.ok(opened,'Travel entry must open the hub');
    await sleep(80);await assertTravelTopSafe('Travel hub after scrolled Home entry');
    assert.equal(await evaluate(`document.querySelector('.travelHubHead h1')?.textContent`),'旅行モード');
    assert.equal(await evaluate(`document.querySelector('.travelMetrics')?.open`),false,'local metrics must start collapsed');
    assert.equal(await evaluate(`!!(document.querySelector('.travelAvatar')?.compareDocumentPosition(document.querySelector('.travelMetrics'))&Node.DOCUMENT_POSITION_FOLLOWING)`),true,'learner-facing avatar must precede secondary metrics');
    if(seedMetrics){
      const summaryTarget=await tap('.travelMetricsSummary',0,100);
      assert.ok(summaryTarget.height>=43,'local metrics summary must remain a 44px touch target');
      assert.equal(await evaluate(`document.querySelector('.travelMetrics')?.open`),true,'local metrics must expand on demand');
      assert.equal(await evaluate(`document.querySelectorAll('.travelMetric').length`),7);
      assert.deepEqual(await evaluate(`[...document.querySelectorAll('.travelMetric b')].map(node=>node.textContent)`),['5','80%','75%','67%','75%','2','60,000旅ウォン']);
      assert.match(await evaluate(`document.querySelector('.travelMetricFeedback')?.textContent`),/完了率75%・誤答2回・完了後の平均60,000旅ウォン/);
      assert.match(await evaluate(`document.querySelector('.travelMetricFeedback')?.textContent`),/値段×個数、そのあと予算−合計/);
      assert.match(await evaluate(`document.querySelector('.travelMetrics>p')?.textContent`),/この端末内に数値だけを保存し、外部へ送信しません/);
      if(!fs.existsSync(path.join(out,'00bg-a07-metrics-light.png'))){
        for(const theme of ['light','dark']){
          await evaluate(`malbitSetTheme(${JSON.stringify(theme)})`);await sleep(100);await evaluate(`malbitTravelOpen()`);
          let themedMetricsReady=false;
          for(let wait=0;wait<40;wait++){if(await evaluate(`!!document.querySelector('.travelMetricsSummary')`)){themedMetricsReady=true;break}await sleep(50)}
          assert.ok(themedMetricsReady,`A07 ${theme} expanded metrics hub did not render`);
          await evaluate(`document.querySelector('.travelMetrics').open=true`);
          for(const width of [320,375,390,430]){
            await setViewport(width,width===320?700:844);
            const detailsFit=await evaluate(`(()=>{const card=document.querySelector('.travelMetrics'),summary=document.querySelector('.travelMetricsSummary');return{overflow:card.scrollWidth-card.clientWidth,left:card.getBoundingClientRect().left,right:card.getBoundingClientRect().right,summaryHeight:summary.getBoundingClientRect().height,borderImage:getComputedStyle(card).borderImageSource,width:innerWidth}})()`);
            assert.ok(detailsFit.overflow<=1&&detailsFit.left>=-1&&detailsFit.right<=detailsFit.width+1,`A07 ${theme} ${width}px expanded metrics overflow: ${JSON.stringify(detailsFit)}`);
            assert.ok(detailsFit.summaryHeight>=43,`A07 ${theme} ${width}px metrics summary below 44px`);
            assert.equal(detailsFit.borderImage,'none',`A07 ${theme} ${width}px metrics must use the semantic theme surface`);
            await assertFits(`A07 expanded Travel metrics ${theme} ${width}px`);
          }
          await setViewport(390,844);await evaluate(`document.querySelector('.travelMetrics').scrollIntoView({block:'center',behavior:'auto'})`);await sleep(80);
          await shot(`00b${theme==='light'?'g':'h'}-a07-metrics-${theme}.png`);
        }
        await evaluate(`malbitSetTheme('dark')`);await sleep(100);await evaluate(`malbitTravelOpen()`);await sleep(100);await evaluate(`document.querySelector('.travelMetrics').open=true`);await setViewport(390,844);
      }
      const metricFit=await evaluate(`(()=>{const card=document.querySelector('.travelMetrics'),grid=document.querySelector('.travelMetricsGrid'),feedback=document.querySelector('.travelMetricFeedback');return{card:card.scrollWidth-card.clientWidth,grid:grid.scrollWidth-grid.clientWidth,feedback:feedback.scrollWidth-feedback.clientWidth}})()`);
      assert.ok(metricFit.card<=1&&metricFit.grid<=1&&metricFit.feedback<=1,`local metrics overflow: ${JSON.stringify(metricFit)}`);
      await evaluate(`document.querySelector('.travelMetrics').scrollIntoView({block:'start',behavior:'auto'})`);
      await sleep(100);
      await shot('01b-local-metrics.png');
      await evaluate(`scrollTo({top:0,left:0,behavior:'auto'})`);
    }
    if(!seedMetrics){
      assert.match(await evaluate(`document.querySelector('.travelFirstAction')?.innerText||''`),/最初の行動/);
      assert.match(await evaluate(`document.querySelector('.travelFirstAction')?.innerText||''`),/入国ロビーミッション1/);
      assert.match(await evaluate(`document.querySelector('.travelFirstAction')?.innerText||''`),/空港スタッフと道を尋ねる/);
      if(!fs.existsSync(path.join(out,'00be-a07-first-action-light.png'))){
        for(const theme of ['light','dark']){
          await evaluate(`localStorage.removeItem('malbitStoryV1');S.lang='ja';S.view='home';save();render()`);
          await evaluate(`malbitSetTheme(${JSON.stringify(theme)})`);await sleep(100);await evaluate(`malbitTravelOpen()`);
          let themedActionReady=false;
          for(let wait=0;wait<40;wait++){if(await evaluate(`!!document.querySelector('.travelFirstAction')&&!!document.querySelector('.travelMetricsSummary')`)){themedActionReady=true;break}await sleep(50)}
          assert.ok(themedActionReady,`A07 ${theme} first-action hub did not render`);
          for(const width of [320,375,390,430]){
            await setViewport(width,width===320?700:844);
            const actionFit=await evaluate(`(()=>{const card=document.querySelector('.travelEpisodeCard'),brief=document.querySelector('.travelFirstAction'),cta=document.querySelector('.travelEpisodeCard .travelPrimary'),summary=document.querySelector('.travelMetricsSummary');const fit=el=>({overflow:el.scrollWidth-el.clientWidth,left:el.getBoundingClientRect().left,right:el.getBoundingClientRect().right,height:el.getBoundingClientRect().height});return{card:fit(card),brief:fit(brief),cta:fit(cta),summary:fit(summary),width:innerWidth}})()`);
            for(const [name,value] of Object.entries(actionFit))if(name!=='width'){
              assert.ok(value.overflow<=1,`A07 ${theme} ${width}px ${name} overflow: ${JSON.stringify(value)}`);
              assert.ok(value.left>=-1&&value.right<=actionFit.width+1,`A07 ${theme} ${width}px ${name} leaves viewport`);
            }
            assert.ok(actionFit.cta.height>=43&&actionFit.summary.height>=43,`A07 ${theme} ${width}px touch target below 44px`);
            await assertFits(`A07 first Travel action ${theme} ${width}px`);
          }
          await setViewport(390,844);
          await evaluate(`document.querySelector('.travelFirstAction').scrollIntoView({block:'center',behavior:'auto'})`);await sleep(80);
          await shot(`00b${theme==='light'?'e':'f'}-a07-first-action-${theme}.png`);
        }
        await evaluate(`localStorage.removeItem('malbitStoryV1');S.lang='ja';S.view='home';save();render()`);
        await evaluate(`malbitSetTheme('dark')`);await sleep(100);await evaluate(`malbitTravelOpen()`);
        let restoredActionReady=false;
        for(let wait=0;wait<40;wait++){if(await evaluate(`!!document.querySelector('.travelFirstAction')&&!!document.querySelector('.travelMetricsSummary')`)){restoredActionReady=true;break}await sleep(50)}
        assert.ok(restoredActionReady,'A07 fresh Travel hub did not restore after theme evidence');
        await setViewport(390,844);await evaluate(`scrollTo({top:0,left:0,behavior:'auto'})`);
      }
    }
    if(!fs.existsSync(path.join(out,'01a-travel-hub.png'))){
      await assertFits('Travel hub');
      await shot('01a-travel-hub.png');
    }
    await setViewport(1363,936);await evaluate(`malbitSetTheme('light')`);await sleep(100);
    await tapUntilScene('.travelEpisodeCard .travelPrimary','arrival');
    await evaluate(`malbitTravelStart('route-001-airport-myeongdong',false)`);
    let rpgReady=false;
    for(let wait=0;wait<40;wait++){if(await evaluate(`!!document.querySelector('.travelRpgViewport')`)){rpgReady=true;break}await sleep(50)}
    assert.ok(rpgReady,'fresh Travel route must render the RPG viewport after hub theme checks');
    await assertWideCameraCoverage('wide initial Travel RPG light');await shot('00renewal-wide-initial-camera-light.png');
    await evaluate(`malbitSetTheme('dark');malbitTravelBack();malbitTravelStart('route-001-airport-myeongdong',false)`);await sleep(100);
    await assertWideCameraCoverage('wide re-entry Travel RPG dark');await shot('00renewal-wide-reentry-camera-dark.png');
    await setViewport(390,844);
    const keyboardFit=await evaluate(`(()=>{const button=document.querySelector('.travelRpgLang'),menu=document.getElementById('flagMenu'),original=window.malbitTravelInteract;let interactions=0;window.malbitTravelInteract=()=>{interactions+=1};button.focus();const dispatch=(target,key)=>{const event=new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true});target.dispatchEvent(event);return event.defaultPrevented};const enterPrevented=dispatch(button,'Enter'),spacePrevented=dispatch(button,' '),buttonInteractions=interactions,focused=document.activeElement===button;button.click();const clickOpened=menu.classList.contains('open');flagMenu();const mapEnterPrevented=dispatch(document,'Enter'),mapEPrevented=dispatch(document,'e'),mapInteractions=interactions-buttonInteractions;window.malbitTravelInteract=original;return{focused,enterPrevented,spacePrevented,buttonInteractions,clickOpened,mapEnterPrevented,mapEPrevented,mapInteractions,menuOpen:menu.classList.contains('open')}})()`);
    assert.deepEqual(keyboardFit,{focused:true,enterPrevented:false,spacePrevented:false,buttonInteractions:0,clickOpened:true,mapEnterPrevented:true,mapEPrevented:true,mapInteractions:2,menuOpen:false},'RPG keyboard router must preserve focused controls while keeping map interaction shortcuts');
    await assertSmoothRpgMotion();
    await evaluate(`scrollTo({top:42,left:0,behavior:'auto'})`);await sleep(80);
    await assertTravelTopSafe('Travel RPG after legacy 42px scroll attempt');
    await setViewport(844,390);await assertTravelTopSafe('Travel RPG after landscape rotation');
    await setViewport(390,500);await assertTravelTopSafe('Travel RPG after keyboard-height viewport');
    await setViewport(390,844);await assertTravelTopSafe('Travel RPG after portrait restore');
    const captureRpgVisuals=!fs.existsSync(path.join(out,'00m-travel-rpg-light.png'));
    if(captureRpgVisuals){
      for(const theme of ['light','dark']){
        await evaluate(`malbitSetTheme('${theme}')`);await setViewport(1363,936);await sleep(120);
        const geometry=await evaluate(`(()=>{const box=el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}},screen=document.querySelector('.screen.travelScreen');return {screen:box(screen),viewport:{width:innerWidth,height:innerHeight},controls:[...document.querySelectorAll('.travelRpgTopHud button,.travelRpgDpad button')].map(el=>{const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return {label:el.getAttribute('aria-label')||el.textContent,...box(el),clickable:!!hit&&el.contains(hit),hit:hit?.className||null,inside:r.width>0&&r.height>0&&r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight}})}})()`);
        await shot(`00renewal-wide-travel-${theme}-geometry.png`);
        assert.ok(Math.abs(geometry.screen.width-geometry.viewport.width)<1&&Math.abs(geometry.screen.x)<1,`wide ${theme}: RPG must own the viewport: ${JSON.stringify(geometry)}`);
        assert.deepEqual(geometry.controls.filter(control=>!control.clickable||!control.inside),[],`wide ${theme}: RPG controls must be visible and clickable: ${JSON.stringify(geometry)}`);
        await shot(`00renewal-wide-travel-${theme}.png`);
      }
      await evaluate(`malbitSetTheme('light')`);await sleep(120);
      for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertRpgFits(`Travel RPG light ${width}px`,'light');await assertFits(`Travel RPG light ${width}px`)}
      await setViewport(390,844);await shot('00m-travel-rpg-light.png');
      await evaluate(`window.__travelCueLog=[];window.MALBIT_TRAVEL_CUE_HOOKS={sound:true,vibration:true,playSound:(name,detail)=>window.__travelCueLog.push({channel:'sound',name,kind:detail.kind,phase:detail.phase}),vibrate:(pattern,detail)=>window.__travelCueLog.push({channel:'vibration',pattern,kind:detail.kind,phase:detail.phase})}`);
      await moveRpgTo('poi','baggage-carousel');await tap('.travelRpgAction',0,120);
      assert.match(await evaluate(`document.querySelector('.travelRpgDiscovery')?.innerText`),/수하물 찾는 곳/);
      const discoveryCue=await evaluate(`(()=>{const shell=document.querySelector('.travelRpgShell'),map=document.querySelector('.travelRpgMap'),viewport=document.querySelector('.travelRpgViewport');return{active:MALBIT_TRAVEL_RPG_CUES.active,kind:shell?.dataset.cueKind,phase:shell?.dataset.cuePhase,busy:viewport?.getAttribute('aria-busy'),mapOpacity:getComputedStyle(map).opacity,mapFilter:getComputedStyle(map).filter,viewportOpacity:getComputedStyle(viewport).opacity,viewportFilter:getComputedStyle(viewport).filter,log:window.__travelCueLog}})()`);
      assert.deepEqual([discoveryCue.active,discoveryCue.kind,discoveryCue.phase,discoveryCue.busy],[true,'reward','reward','true']);assert.deepEqual([discoveryCue.mapOpacity,discoveryCue.mapFilter,discoveryCue.viewportOpacity,discoveryCue.viewportFilter],['1','none','1','none'],'cue must not flash or filter the scene');assert.ok(discoveryCue.log.some(item=>item.name==='investigation-open'));assert.ok(discoveryCue.log.some(item=>item.name==='reward-earned'));
      assert.equal((await state()).wallet,79200);await shot('00n-travel-rpg-investigation.png');await tap('.travelRpgDiscovery button',0,90);assert.equal(await evaluate(`MALBIT_TRAVEL_RPG_CUES.active`),false,'return cue must release controls');
      await moveRpgTo('poi','cheongsachorong-welcome');await tap('.travelRpgAction',0,120);
      assert.match(await evaluate(`document.querySelector('.travelRpgDiscovery')?.innerText`),/チョンサチョロンの歓迎飾り/);assert.match(await evaluate(`document.querySelector('.travelRpgDiscovery')?.innerText`),/歓迎の気持ち/);
      assert.equal((await state()).wallet,79400);await shot('00nw-cheongsachorong-welcome.png');await tap('.travelRpgDiscovery button',0,90);
      await tap('.travelRpgAction',0,120);assert.equal((await state()).wallet,79400,'Korean prop must never repay its discovery reward');await tap('.travelRpgDiscovery button',0,90);
      await moveRpgTo('portal','arrivals-to-transport');await tap('.travelRpgAction',0,140);
      assert.equal((await state()).exploration.zoneId,'icn-t1-transport-center');
      assert.match(await evaluate(`document.querySelector('.travelRpgMap')?.getAttribute('src')`),/airport-transport-center-map-v1\.webp/);
      assert.deepEqual(await evaluate(`(()=>({active:MALBIT_TRAVEL_RPG_CUES.active,kind:document.querySelector('.travelRpgShell')?.dataset.cueKind,phase:document.querySelector('.travelRpgShell')?.dataset.cuePhase,portalSounds:window.__travelCueLog.filter(item=>item.channel==='sound'&&item.kind==='portal').map(item=>item.name)}))()`),{active:true,kind:'portal',phase:'arrive',portalSounds:['portal-enter','portal-arrive']});
      for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertRpgFits(`Transport center light ${width}px`,'light','airport-transport-center-map-v1.webp');await assertFits(`Transport center light ${width}px`)}
      await setViewport(390,844);
      await evaluate(`(()=>{const store=JSON.parse(localStorage.getItem('malbitStoryV1')),state=store.episodes['route-001-airport-myeongdong'];state.exploration={...state.exploration,version:2,x:22,y:24,direction:'up'};localStorage.setItem('malbitStoryV1',JSON.stringify(store));render()})()`);await sleep(80);
      const frontDepth=await evaluate(`(()=>({player:Number(getComputedStyle(document.querySelector('.travelRpgPlayer')).zIndex),kiosk:Number(getComputedStyle(document.querySelector('[data-foreground-id="center-map-kiosk"]')).zIndex)}))()`);
      assert.ok(frontDepth.player>frontDepth.kiosk,`player in front of kiosk has wrong depth: ${JSON.stringify(frontDepth)}`);await shot('00na-transport-center-front-depth.png');
      await evaluate(`malbitTravelStep('up')`);await sleep(260);
      assert.deepEqual({x:(await state()).exploration.x,y:(await state()).exploration.y},{x:22,y:24},'kiosk collision must stop the traveler at its visible base');
      await evaluate(`(()=>{const store=JSON.parse(localStorage.getItem('malbitStoryV1')),state=store.episodes['route-001-airport-myeongdong'];state.exploration={...state.exploration,version:2,x:22,y:14,direction:'down'};localStorage.setItem('malbitStoryV1',JSON.stringify(store));render()})()`);await sleep(80);
      const behindDepth=await evaluate(`(()=>({player:Number(getComputedStyle(document.querySelector('.travelRpgPlayer')).zIndex),kiosk:Number(getComputedStyle(document.querySelector('[data-foreground-id="center-map-kiosk"]')).zIndex)}))()`);
      assert.ok(behindDepth.player<behindDepth.kiosk,`player behind kiosk has wrong depth: ${JSON.stringify(behindDepth)}`);await shot('00nd-transport-center-behind-depth.png');
      await moveRpgTo('poi','transport-center-sign');await tap('.travelRpgAction',0,120);
      assert.match(await evaluate(`document.querySelector('.travelRpgDiscovery')?.innerText`),/「교통」は交通・移動手段/);
      assert.equal((await state()).wallet,79600);await shot('00nb-transport-sign-investigation.png');await tap('.travelRpgDiscovery button',0,90);
      await evaluate(`malbitSetTheme('dark')`);await sleep(120);
      for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertRpgFits(`Transport center dark ${width}px`,'dark','airport-transport-center-map-v1.webp');await assertFits(`Transport center dark ${width}px`)}
      await setViewport(390,844);await shot('00o-transport-center-dark.png');
      await moveRpgTo('portal','transport-to-rail-concourse');await tap('.travelRpgAction',0,140);
      assert.equal((await state()).exploration.zoneId,'icn-t1-airport-rail-concourse');
      assert.match(await evaluate(`document.querySelector('.travelRpgMap')?.getAttribute('src')`),/airport-rail-concourse-map-v1\.webp/);
      for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertRpgFits(`Airport rail concourse dark ${width}px`,'dark','airport-rail-concourse-map-v1.webp');await assertFits(`Airport rail concourse dark ${width}px`)}
      await setViewport(390,844);await shot('00oa-airport-rail-concourse-dark.png');
      await moveRpgTo('poi','boarding-direction-sign');await tap('.travelRpgAction',0,120);
      assert.match(await evaluate(`document.querySelector('.travelRpgDiscovery')?.innerText`),/「승차」は乗車、「방향」は方向/);
      assert.equal((await state()).wallet,79800);await shot('00ob-boarding-direction-sign.png');await tap('.travelRpgDiscovery button',0,90);
      await evaluate(`malbitSetTheme('light')`);await sleep(120);
      for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertRpgFits(`Airport rail concourse light ${width}px`,'light','airport-rail-concourse-map-v1.webp');await assertFits(`Airport rail concourse light ${width}px`)}
      await setViewport(390,844);await shot('00oc-airport-rail-concourse-light.png');
      await moveRpgTo('portal','rail-concourse-to-transport');await tap('.travelRpgAction',0,140);
      assert.equal((await state()).exploration.zoneId,'icn-t1-transport-center');
      assert.match(await evaluate(`document.querySelector('.travelRpgMap')?.getAttribute('src')`),/airport-transport-center-map-v1\.webp/);
      await moveRpgTo('portal','transport-to-arrivals');await tap('.travelRpgAction',0,140);
      assert.equal((await state()).exploration.zoneId,'icn-t1-arrivals');
      assert.match(await evaluate(`document.querySelector('.travelRpgMap')?.getAttribute('src')`),/airport-arrivals-map-v1\.webp/);
      await setViewport(390,844);await evaluate(`malbitSetTheme('light')`);await sleep(100);
      const beforeExhaustion=await state();
      const retainedDiscoveries=[...beforeExhaustion.exploration.discoveries];
      await evaluate(`(()=>{const store=JSON.parse(localStorage.getItem('malbitStoryV1')),state=store.episodes['route-001-airport-myeongdong'];state.exploration={...state.exploration,version:2,x:14,y:18,direction:'down',stamina:{version:1,maxSteps:10000,usedSteps:9999}};localStorage.setItem('malbitStoryV1',JSON.stringify(store));render()})()`);await sleep(80);
      assert.equal(await evaluate(`document.querySelector('[data-rpg-stamina-percent]')?.textContent.trim()`),'1%');
      const exhaustionStart=await state();
      await evaluate(`malbitTravelStep('down')`);await sleep(280);
      const exhausted=await state();
      assert.deepEqual({used:exhausted.exploration.stamina.usedSteps,remaining:exhausted.exploration.stamina.remainingSteps,percent:exhausted.exploration.stamina.percent,exhausted:exhausted.exploration.stamina.exhausted},{used:10000,remaining:0,percent:0,exhausted:true});
      assert.equal(exhausted.exploration.steps,exhaustionStart.exploration.steps+1,'the final valid tile must count exactly once');
      assert.equal(exhausted.clockMinutes,exhaustionStart.clockMinutes,'game over must not advance the story clock');
      for(const theme of ['light','dark']){
        await evaluate(`malbitSetTheme(${JSON.stringify(theme)})`);await sleep(100);
        for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertGameOverFits(`Travel stamina game over ${theme} ${width}px`,theme);await assertFits(`Travel stamina game over ${theme} ${width}px`)}
        await setViewport(390,844);await shot(theme==='light'?'00q-stamina-game-over-light.png':'00r-stamina-game-over-dark.png');
      }
      await tap('.travelRpgGameOverPanel .travelPrimary',0,140);
      const rested=await state();
      assert.equal(rested.exploration.stamina.percent,100);assert.equal(rested.exploration.stamina.exhausted,false);assert.equal(rested.clockMinutes,exhaustionStart.clockMinutes+60);assert.equal(rested.exploration.steps,exhausted.exploration.steps);assert.deepEqual(rested.exploration.discoveries,retainedDiscoveries);
      const restedSpawn=await evaluate(`(()=>{const world=MALBIT_TRAVEL_RPG.worldByRoute('route-001-airport-myeongdong'),zone=MALBIT_TRAVEL_RPG.zoneById(world,'icn-t1-arrivals');return zone.spawn})()`);
      assert.equal(rested.exploration.zoneId,'icn-t1-arrivals');assert.deepEqual({x:rested.exploration.x,y:rested.exploration.y},{x:restedSpawn.x,y:restedSpawn.y});
      await assertRpgFits('Travel stamina rested dark 390px','dark');await shot('00s-stamina-restored-dark.png');
      await evaluate(`malbitSetTheme('light')`);await sleep(80);
    }
    await openRpgScene();
    await tapUntilScene('.travelSceneCard .travelPrimary','q-hello');
    await openRpgScene();
    if(captureRpgVisuals){
      await evaluate(`malbitSetTheme('light')`);await sleep(120);
      for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertFits(`Travel event light ${width}px`)}
      const eventTheme=await evaluate(`(()=>{const card=document.querySelector('.travelQuestionCard'),style=getComputedStyle(card),surface=getComputedStyle(document.body).getPropertyValue('--travel-surface').trim(),rgb=(style.backgroundColor.match(/[0-9.]+/g)||[]).slice(0,3).map(Number);return{theme:document.documentElement.dataset.theme,bodyClass:document.body.className,surface,background:style.backgroundColor,brightness:rgb.length===3?rgb.reduce((sum,value)=>sum+value,0)/3:null,borderImage:style.borderImageSource}})()`);
      await setViewport(390,844);await shot('00p-travel-event-light.png');
      assert.equal(eventTheme.theme,'light');assert.match(eventTheme.bodyClass,/(^|\s)travel-active(\s|$)/);assert.equal(eventTheme.surface,'#fff');assert.ok(eventTheme.brightness>235,`light event card is unexpectedly dark: ${JSON.stringify(eventTheme)}`);assert.equal(eventTheme.borderImage,'none');
      await evaluate(`malbitSetTheme('dark')`);await sleep(100);
    }
    assert.equal(await evaluate(`document.querySelector('.travelDialogueLesson')?.dataset.dialogueStep`),'1');
    assert.equal(await evaluate(`document.querySelectorAll('.travelDialogueFlow span').length`),0,'airport dialogue translation must be hidden before request');
    if(captureRpgVisuals){await evaluate(`malbitSetTheme('light')`);await sleep(80);await assertFits('Airport NPC dialogue turn 1 light');await shot('00t-airport-dialogue-turn-1.png')}
    await tap('.travelDialogueNext');await tap('.travelDialogueNext');
    assert.equal((await state()).dialogues['q-hello'].step,3);
    await tap('.travelDialogueTools .travelTextButton');
    assert.equal(await evaluate(`document.querySelectorAll('.travelDialogueFlow span').length`),3,'requested translation must cover only visible turns');
    if(captureRpgVisuals){
      await shot('00u-airport-dialogue-requested-translation.png');
      await evaluate(`malbitSetTheme('dark')`);await sleep(80);
      for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertFits(`Airport NPC requested translation dark ${width}px`)}
      await setViewport(390,844);await shot('00ua-airport-dialogue-requested-translation-dark.png');
      await evaluate(`malbitSetTheme('light')`);await sleep(80);
      await send('Page.reload',{ignoreCache:true});await ready();
      for(let wait=0;wait<100&&await evaluate(`typeof window.malbitTravelStart!=='function'`);wait++)await sleep(50);
      await evaluate(`window.malbitTravelStart('route-001-airport-myeongdong',false)`);await sleep(100);await openRpgScene();
      assert.deepEqual(await evaluate(`(()=>({step:document.querySelector('.travelDialogueLesson')?.dataset.dialogueStep,support:document.querySelectorAll('.travelDialogueFlow span').length}))()`),{step:'3',support:3},'dialogue step and requested translation must survive reload');
    }
    await tap('.travelDialogueTools .travelTextButton');
    while(await evaluate(`!!document.querySelector('.travelDialogueNext')`))await tap('.travelDialogueNext');
    assert.equal(await evaluate(`document.querySelectorAll('.travelAnswer').length`),4);
    assert.equal(await evaluate(`document.querySelectorAll('.travelAnswerCopy small').length`),0,'keyword choices must stay Korean-only before grading');
  };
  const answer=async(index=0)=>{
    assert.equal(await evaluate(`document.querySelectorAll('.travelAnswer').length`),4);
    await tap('.travelAnswer',index);
    assert.equal(await evaluate(`document.querySelectorAll('.travelAnswer.selected').length`),1);
    await tap('.travelQuestionCard .travelPrimary');
    const active=await state();
    if(!active.answers[active.sceneId]&&await evaluate(`!!document.querySelector('.travelDialogueHint')`)){
      assert.ok(active.dialogues[active.sceneId].attempts>=1,'wrong keyword must advance the saved hint state');
      assert.equal(await evaluate(`document.querySelectorAll('.travelDialogueHint span').length`),0,'hint translation must remain requested-only');
      if(!fs.existsSync(path.join(out,'00v-airport-dialogue-hint.png')))await shot('00v-airport-dialogue-hint.png');
      await tap('.travelAnswer',0);await tap('.travelQuestionCard .travelPrimary');
    }
    return state();
  };
  const waitForQuestionTitle=async(expected)=>{
    for(let wait=0;wait<100;wait++){
      if(await evaluate(`document.querySelector('.travelQuestionCard h1')?.textContent===${JSON.stringify(expected)}`))return expected;
      await sleep(50);
    }
    return evaluate(`document.querySelector('.travelQuestionCard h1')?.textContent`);
  };
  const nextQuestion=async()=>{
    await tap('.travelQuestionCard .travelPrimary');
    await openRpgScene();
    for(let i=0;i<20&&await evaluate('scrollY')>1;i++)await sleep(25);
    assert.ok(await evaluate('scrollY')<=1,'next scene must begin at the top instead of keeping the previous scroll position');
  };
  const clearAirport=async()=>{
    for(let mission=0;mission<3;mission++){await answer(0);await nextQuestion()}
    assert.equal((await state()).sceneId,'transport');
    assert.deepEqual(await evaluate(`[...document.querySelectorAll('.travelRoutes button')].map(button=>button.disabled)`),[false,false,false]);
  };
  const runRoute=async(routeIndex,routeId,{reloadAtTransfer=false,taxiBackResume=false}={})=>{
    await startFresh();
    await clearAirport();
    if(routeId==='express')await shot('05-transport-choice.png');
    await tap('.travelRoutes button',routeIndex);
    assert.equal((await state()).route,routeId);
    await tap('.travelSceneCard .travelPrimary');
    const firstTitle=routeId==='taxi'?'運転手に行き先を伝えよう':'交通カードで改札を通ろう';
    assert.equal(await waitForQuestionTitle(firstTitle),firstTitle,'route question must finish rendering before verification');
    if(reloadAtTransfer){
      await send('Page.reload',{ignoreCache:true});
      await ready();
      let restored=false;
      for(let wait=0;wait<100;wait++){
        if(await evaluate(`document.readyState==='complete'&&!document.documentElement.classList.contains('tq-booting')&&document.querySelector('.travelQuestionCard h1')?.textContent===${JSON.stringify(firstTitle)}`)){restored=true;break}
        await sleep(100);
      }
      assert.ok(restored,'reload must restore the active Travel question before assertions continue');
      assert.equal((await state()).sceneId,'q-ticket');
      assert.equal(await waitForQuestionTitle(firstTitle),firstTitle);
    }
    if(routeId==='express')await shot('06-rail-transfer.png');
    if(routeId==='taxi')await shot('07-taxi-direct.png');
    await answer(0);await nextQuestion();
    if(routeId==='taxi')assert.equal(await waitForQuestionTitle('降りる場所を確認しよう'),'降りる場所を確認しよう');
    if(taxiBackResume){
      await tap('.travelBack');
      assert.equal(await evaluate(`document.querySelectorAll('.travelMap .travelStop').length`),2,'taxi route map must skip Seoul Station');
      assert.equal(await evaluate(`document.querySelector('.travelMap').style.getPropertyValue('--travel-stops')`),'2');
      await tap('.travelEpisodeCard .travelPrimary');
      assert.equal(await waitForQuestionTitle('降りる場所を確認しよう'),'降りる場所を確認しよう');
    }
    await answer(0);await nextQuestion();
    if(routeId==='taxi')assert.equal(await waitForQuestionTitle('運転手にお礼を伝えよう'),'運転手にお礼を伝えよう');
    await answer(0);await nextQuestion();
    const end=await state();
    assert.equal(end.completed,true);assert.equal(end.route,routeId);assert.equal(Object.keys(end.answers).length,6);
    const expected={'all-stop':91250,express:77900,taxi:11000}[routeId];
    assert.equal(end.wallet,expected,`${routeId} wallet balance`);
    assert.ok(end.inventory.includes('airportMap'));assert.ok(end.inventory.includes('transitCard'));assert.ok(end.inventory.includes('myeongdong-first-stamp'));
    await assertFits(`${routeId} ending`);
    return end;
  };

  await send('Page.enable');await send('Runtime.enable');await send('Log.enable');await send('Network.enable');
  await setViewport(390,844);
  await send('Emulation.setLocaleOverride',{locale:'ja-JP'});
  await send('Network.setUserAgentOverride',{userAgent:await evaluate(`navigator.userAgent`),acceptLanguage:'ja-JP,ja;q=0.9,en;q=0.8'});
  await send('Page.addScriptToEvaluateOnNewDocument',{source:`(${installLegacyTranslationFixture.toString()})()`});
  await send('Page.addScriptToEvaluateOnNewDocument',{source:`
    window.__introQA=[];
    for(const type of ['loadeddata','playing','ended'])document.addEventListener(type,e=>{
      if(e.target.id==='harumanIntroVideo')window.__introQA.push({type,time:e.target.currentTime,width:e.target.videoWidth,height:e.target.videoHeight,muted:e.target.muted,inline:e.target.playsInline,fit:getComputedStyle(e.target).objectFit});
    },true);
  `});
  await send('Page.navigate',{url:(process.env.MALBIT_TEST_URL||'http://127.0.0.1:4173/')+'?visual-check=travel'});await ready();
  const introQA=await evaluate('window.__introQA');
  assert.ok(introQA.some(e=>e.type==='playing'&&e.muted&&e.inline&&e.width===540&&e.height===540&&e.fit==='contain'),'intro must actually decode and play inline, muted and proportionally');
  assert.ok(introQA.some(e=>e.type==='ended'&&e.time>2.7&&e.time<3),'intro must naturally end before the watchdog');
  console.log('Haruman actual browser playback passed',JSON.stringify(introQA));
  // The production baseline worktree still contains the retired translator, so this contract is
  // asserted only for the candidate build under test.
  if(!process.env.HARUMAN_INTRO_BASELINE&&await evaluate(`['localhost','127.0.0.1','[::1]'].includes(location.hostname)`)){
    const fixture=await evaluate(`(async()=>{const before=__legacyTranslationQA.requests,cache=JSON.stringify(S.transCache);try{delete S.transCache.ko_ja_browserQaNoExternalCall;const value=await translateCached('browserQaNoExternalCall','합성 번역 확인','ko','ja');return{value,requests:__legacyTranslationQA.requests-before,external:[...performance.getEntriesByType('resource')].filter(entry=>/mymemory/.test(entry.name)).length}}finally{S.transCache=JSON.parse(cache);save()}})()`);
    assert.deepEqual(fixture,{value:'この部分の翻訳は準備中です。',requests:0,external:0},'the retired external translator must stay unused and return the preparation note');
    console.log('Legacy external translation: removed. The app returns a localized preparation note and makes no provider request; live translation availability is not tested.');
  }
  if(!process.env.HARUMAL_QUICK_PRACTICE_ONLY&&!process.env.HARUMAL_FLASHCARDS_ONLY&&!process.env.HARUMAL_FOCUS_ONLY&&!process.env.HARUMAL_TRANSLATION_ONLY)await verifyIntro({evaluate,send,setViewport,shot,ready,sleep,baseline:!!process.env.HARUMAN_INTRO_BASELINE});
  // Complete/default/re-entry playback is checked above. Only unrelated bulk reloads
  // use the existing data-saver opt-out; preserve all ordinary motion regressions.
  // The separate Home suite keeps default media and tests reduced-motion itself.
  if(!process.env.HARUMAL_FOCUS_ONLY&&!process.env.HARUMAN_INTRO_BASELINE)
    await send('Page.addScriptToEvaluateOnNewDocument',{source:`Object.defineProperty(navigator,'connection',{value:{saveData:true},configurable:true})`});
  await setViewport(390,844);
  assert.equal(await evaluate(`S.lang`),'ja','a fresh Japanese browser must open in Japanese');
  assert.match(await evaluate(`document.querySelector('.hubMenuCard[data-hub-action="path"],.hubCurrent h1,.tqV9Greeting h1')?.textContent||''`),/学習|文字|ハングル|韓国語|コース/,'the first Home learning entry must be localized before language-menu use');
  assert.match(await evaluate(`document.querySelector('.hubMenuCard[data-hub-action="path"],[data-hub-action="continue"],.tqLessonStart')?.textContent||''`),/学習|コース/,'the first learning entry must be localized before language-menu use');
  await evaluate(`malbitSetTheme('light')`);await sleep(100);await assertHomeFits('fresh Japanese browser Home light','light');await shot('00renewal-home-ja-locale-first-visit-light.png');
  await evaluate(`malbitSetTheme('dark')`);await sleep(100);await assertHomeFits('fresh Japanese browser Home dark','dark');await shot('00renewal-home-ja-locale-first-visit-dark.png');
  if(process.env.HARUMAL_ORIGINAL_CONTENT_ONLY){await verifyOriginalContent({evaluate,tap,shot,setViewport,send,ready,sleep});assert.deepEqual(errors,[]);console.log('Original content focused browser checks passed');}else if(process.env.HARUMAL_QUICK_PRACTICE_ONLY){await verifyQuickPracticeMenus({evaluate,tap,shot,setViewport,send,ready,sleep});assert.deepEqual(errors,[]);console.log('Quick-practice focused browser checks passed');}else if(process.env.HARUMAL_FLASHCARDS_ONLY){await verifyVocabFlashcards({evaluate,tap,shot,setViewport,send,ready,sleep,record});assert.deepEqual(errors,[]);}else if(process.env.HARUMAL_TRANSLATION_ONLY){await verifyVocabularyTranslation({evaluate,tap,shot,setViewport,send,ready,sleep});assert.deepEqual(errors,[]);console.log('Translation-only MOCK browser checks passed');}else if(process.env.HARUMAN_INTRO_BASELINE){assert.deepEqual(errors,[]);console.log('Intro baseline captured');}else if(process.env.HARUMAL_BASELINE){for(const theme of ['light','dark'])for(const width of [320,375,390,430]){await evaluate(`setLang('ko');malbitSetTheme('${theme}');setView('home')`);await setViewport(width,844);await shot(`baseline-home-${theme}-${width}.png`)}console.log('Baseline captured');}else if(process.env.HARUMAL_FOCUS_ONLY){await verifyHomeVocabulary({evaluate,tap,shot,setViewport,send,ready,sleep});assert.deepEqual(errors,[]);console.log('Home/vocabulary focused mobile checks passed');}else{
  await verifyThreeTabRedesign({evaluate,tap,shot,setViewport,send,ready,sleep});
  await verifyQuickPracticeMenus({evaluate,tap,shot,setViewport,send,ready,sleep});
  assert.deepEqual(errors,[],'Quick-practice menus must not add console errors');
  await verifyOriginalContent({evaluate,tap,shot,setViewport,send,ready,sleep});
  assert.deepEqual(errors,[],'Original content must not add console errors');
  await verifyVocabularySelection({evaluate,tap,shot,setViewport,send,ready,sleep});
  await verifyVocabularyTranslation({evaluate,tap,shot,setViewport,send,ready,sleep});
  await verifyListeningPlayer({evaluate,tap,shot,setViewport,sleep});
  await verifyLearningRefresh({evaluate,tap,shot,setViewport,send,ready,sleep});
  await verifyHaruman({evaluate,tap,shot,setViewport,sleep});
  await verifyGrowthLearning({evaluate,tap,shot,setViewport,send,ready,sleep});
  assert.deepEqual(errors,[],'Growth learning and activity rewards must not add console errors');
  await verifyAdventure({evaluate,tap,shot,setViewport,send,ready,sleep});
  // Preserve old-course regressions through its explicit archive route, never the new default.
  legacyTravelChecks=true;await ready();
  await tap('[data-hub-action="path"]');await tap('[data-hub-action="continue"]',0,120);
  assert.equal(await evaluate(`S.view`),'beginner','fresh Japanese learner must enter the beginner course');
  await tap('.v33BeginnerTabs button',1,100);
  await tap('.v33LetterGrid button',0,100);
  assert.deepEqual(await evaluate(`(()=>{const value=JSON.parse(localStorage.getItem('malbitBeginnerV1'));return{activeTab:value.activeTab,known:value.known}})()`),{activeTab:'consonants',known:['c:ㄱ']},'the first learned consonant and its step must save together');
  await tap('.v33BeginnerTop>button',0,120);
  await tap('[data-hub-action="path"]');
  assert.match(await evaluate(`document.querySelector('[data-hub-action="continue"],.tqLessonStart')?.textContent||''`),/学習/,'the course-map CTA must recognize saved beginner progress');
  await send('Page.reload',{ignoreCache:true});await ready();
  await waitForSelector('[data-hub-action="continue"]');
  assert.equal(await evaluate(`S.lang`),'ja','the Japanese explanation language must survive beginner re-entry');
  assert.match(await evaluate(`document.querySelector('[data-hub-action="continue"],.tqLessonStart')?.textContent||''`),/学習/,'reload must keep the course-map beginner continuation CTA');
  await tap('[data-hub-action="continue"]',0,120);
  assert.equal(await evaluate(`S.view`),'beginner');
  assert.match(await evaluate(`document.querySelector('.v33BeginnerTabs button.on')?.textContent||''`),/子音/,'Continue must restore the interrupted consonant step');
  assert.match(await evaluate(`document.querySelector('.v33BeginnerHero p')?.textContent||''`),/1\/40/,'the learned-letter count must survive re-entry');
  assert.match(await evaluate(`document.querySelector('.v33LetterGrid button.learned')?.textContent||''`),/ㄱ/,'the learned consonant must remain marked');
  for(const theme of ['light','dark']){await evaluate(`malbitSetTheme('${theme}')`);await sleep(80);for(const width of [320,375,390,430]){
    await setViewport(width,width===320?700:844);
    const fit=await evaluate(`(()=>{const root=document.querySelector('.v33BeginnerScreen');if(!root)return{missing:true};const visible=el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return s.display!=='none'&&s.visibility!=='hidden'&&Number(s.opacity)!==0&&r.width>0&&r.height>0};const controls=[...root.querySelectorAll('button:not(:disabled)')].filter(visible),small=controls.filter(el=>{const r=el.getBoundingClientRect();return r.width<43||r.height<43}).map(el=>el.textContent.trim().slice(0,20));return{missing:false,theme:document.documentElement.dataset.theme,innerWidth,rootWidth:document.documentElement.scrollWidth,bodyWidth:document.body.scrollWidth,small,active:root.querySelector('.v33BeginnerTabs button.on')?.textContent.trim(),learned:root.querySelector('.v33LetterGrid button.learned')?.textContent.includes('ㄱ')}})()`);
    assert.equal(fit.missing,false,`Japanese beginner re-entry ${theme} ${width}px: screen missing`);
    assert.equal(fit.theme,theme);assert.ok(fit.rootWidth<=fit.innerWidth+1&&fit.bodyWidth<=fit.innerWidth+1,`Japanese beginner re-entry ${theme} ${width}px: horizontal overflow`);
    assert.deepEqual(fit.small,[],`Japanese beginner re-entry ${theme} ${width}px: touch target below 44px`);
    assert.match(fit.active,/子音/);assert.equal(fit.learned,true);await shot(`00renewal-beginner-ja-reentry-${theme}-${width}.png`)
  }}
  await evaluate(`setView('home')`);await sleep(100);
  await evaluate(`localStorage.clear();S.lang='ja';S.vocab=[{text:'여행',meanings:{ja:'旅行'},repetitions:3}];S.gameUnlock=17;S.gameAnswers={16:{clear:true}};save();localStorage.setItem('topikQuestTopik1GameV1',JSON.stringify({profiles:{1:{unlock:6}}}));localStorage.setItem('malbitWrongReviewV3',JSON.stringify({items:[{id:'M01-I-L-11'}]}));render()`);

  assert.ok(await evaluate(`!!document.querySelector('#malbitHomeVisualSystem')`),'Home visual system must load after compatibility layers');
  await evaluate(`malbitSetTheme('light')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertHomeFits(`Home light ${width}px`,'light');await shot(`00renewal-home-light-${width}.png`)}
  await setViewport(390,844);await shot('00ea-home-light-theme.png');
  await evaluate(`malbitSetTheme('dark')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertHomeFits(`Home dark ${width}px`,'dark');await shot(`00renewal-home-dark-${width}.png`)}
  await setViewport(390,844);await shot('00e-home-visual-contract.png');
  assert.equal(await evaluate(`HARUMAL_HUB.getState().stage`),'hangul','fresh learner starts at Hangul');
  assert.equal(await evaluate(`localStorage.getItem('topikQuestExamLevel')`),null,'default Hangul does not invent exam level');
  await tap('[data-hub-action="path"]');await tap('[data-hub-action="continue"]');assert.equal(await evaluate(`S.view`),'beginner');
  await evaluate(`setView('home');HARUMAL_HUB.chooseStage('topik1');(()=>{const p=JSON.parse(localStorage.getItem('malbitProductPrefsV1')||'{}');p.listeningMode='off';localStorage.setItem('malbitProductPrefsV1',JSON.stringify(p))})()`);
  await tap('[data-hub-action="path"]');await tap('[data-hub-action="continue"]');assert.equal(await evaluate(`S.view`),'t1quiz');
  const interrupted=await evaluate(`localStorage.getItem('topikQuestTopik1Session')`);
  await evaluate(`setView('home')`);await tap('[data-hub-action="path"]');await tap('[data-hub-action="continue"]');assert.equal(await evaluate(`S.view`),'t1quiz');
  assert.equal(await evaluate(`localStorage.getItem('topikQuestTopik1Session')`),interrupted,'matching TOPIK I session continues without replacement');
  assert.equal(await evaluate(`localStorage.getItem('topikQuestExamLevel')`),null,'course continuation does not invent a separate exam-level preference');
  await evaluate(`setView('home');tqSetLevel(2)`);
  assert.equal(await evaluate(`localStorage.getItem('topikQuestExamLevel')`),'2','explicit exam-level selection is stored');
  await evaluate(`HARUMAL_HUB.chooseStage('hangul')`);await tap('[data-hub-action="path"]');await tap('[data-hub-action="continue"]');assert.equal(await evaluate(`S.view`),'beginner');
  assert.equal(await evaluate(`localStorage.getItem('topikQuestExamLevel')`),'2','Hangul must preserve the explicitly selected TOPIK II exam level');
  await evaluate(`setView('home');malbitSetTheme('dark')`);

  // Synthetic QA fixtures: never counted as learner evidence.
  await evaluate(`(()=>{const pack=MALBIT_TRAVEL.packs[0];malbitTravelStart(pack.id,false);const key=MALBIT_TRAVEL.storageKey,store=JSON.parse(localStorage.getItem(key)),state=store.episodes[pack.id];state.sceneId='q-ticket';state.route='all-stop';state.answers['q-ticket']={selected:0,correct:true,earned:2000,bankId:'TRAVEL-A4'};localStorage.setItem(key,JSON.stringify(store));malbitTravelPracticeOpen()})()`);await sleep(100);
  for(const theme of ['light','dark']){await evaluate(`malbitSetTheme('${theme}')`);for(const width of [320,375,390,430]){
    await setViewport(width,width===320?700:844);
    const fit=await evaluate(`(()=>{const root=document.querySelector('.travelPractice');return{present:!!root,overflow:document.documentElement.scrollWidth>innerWidth+1,leaked:root?.textContent.includes('교통카드를 찍어요.'),small:[...root.querySelectorAll('button,input')].filter(el=>el.getBoundingClientRect().height<44).length}})()`);
    assert.deepEqual(fit,{present:true,overflow:false,leaked:false,small:0});await shot(`00renewal-recall-${theme}-${width}.png`);
  }}
  await tap('#travel-phrase',0,80);await send('Input.insertText',{text:'교통카드를 찍어요.'});await sleep(100);
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('#travel-phrase');
  assert.equal(await evaluate(`document.querySelector('#travel-phrase').value`),'교통카드를 찍어요.','recall draft survives reload');
  await tap('.travelPractice form button',0,100);assert.match(await evaluate(`document.querySelector('.travelPracticeResult').textContent`),/24時間/);await shot('00renewal-recall-compared-dark.png');
  await tap('.travelPractice .travelTextButton',0,100);assert.equal(await evaluate('S.view'),'travelPlay');
  await evaluate(`setView('home')`);await assertHomeFits('Home expanded dark','dark');await shot('00renewal-home-expanded-dark.png');

  await evaluate(`(()=>{S.lang='ja';localStorage.setItem('topikQuestExamLevel','2');beginReal('write')})()`);await sleep(180);
  assert.equal(await evaluate(`S.real?.phase`),'write','writing-only exam must enter the writing section');
  assert.equal(await evaluate(`S.real?.id`),51,'writing-only exam must begin at question 51');
  assert.equal(await evaluate(`document.querySelectorAll('[data-writing-part]').length`),2,'question 51 must render two independent inputs');
  await evaluate(`malbitSetTheme('light')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertWritingFits(`Writing question 51 light ${width}px`,'light')}
  await setViewport(390,844);await shot('00bu-writing-two-blanks-light.png');
  await tap('[data-writing-part="giyeok"]',0,80);await send('Input.insertText',{text:'수업이 끝난 뒤에 만날까요?'});await sleep(100);
  assert.deepEqual(await evaluate(`JSON.parse(localStorage.getItem('topikQuestV8')).writing['51'].answers`),{giyeok:'수업이 끝난 뒤에 만날까요?',nieun:''},'typing in ㉠ must not write into ㉡');
  await tap('[data-writing-part="nieun"]',0,80);await send('Input.insertText',{text:'네, 도서관 앞에서 기다릴게요.'});await sleep(100);
  const writingSaved=await evaluate(`(()=>{const core=JSON.parse(localStorage.getItem('topikQuestV8')),pair=core.writing['51'];return{schema:pair.schema,answers:pair.answers,counters:[document.querySelector('#count-giyeok')?.textContent,document.querySelector('#count-nieun')?.textContent],score:writingEstimate()}})()`);
  assert.equal(writingSaved.schema,2,'writing pair must save the versioned two-answer schema');
  assert.deepEqual(writingSaved.answers,{giyeok:'수업이 끝난 뒤에 만날까요?',nieun:'네, 도서관 앞에서 기다릴게요.'},'both writing answers must save independently');
  assert.ok(writingSaved.counters.every(value=>/^\d+ · 自動保存$/u.test(value)),'each writing input must own an auto-save counter');
  assert.ok(writingSaved.score>0&&writingSaved.score<=10,'question 51 fields must contribute separately within their 10-point ceiling');
  await evaluate(`malbitSetTheme('dark')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertWritingFits(`Writing question 51 dark ${width}px`,'dark')}
  await setViewport(390,844);await shot('00bv-writing-two-blanks-dark.png');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('[data-writing-part="giyeok"]');
  assert.deepEqual(await evaluate(`Object.fromEntries([...document.querySelectorAll('[data-writing-part]')].map(el=>[el.dataset.writingPart,el.value]))`),writingSaved.answers,'both writing inputs must restore after reload');
  await evaluate(`(()=>{rememberWriting(RW[50],'exam');save();S.view='review';render()})()`);await sleep(180);
  await evaluate(`document.querySelector('.writingReview details').open=true`);await sleep(80);
  assert.equal(await evaluate(`document.querySelectorAll('.writingReview .writingPart').length`),2,'Review must show ㉠ and ㉡ separately');
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('.writingReview .writingPart')].map(part=>part.innerText.includes('수업이 끝난 뒤에 만날까요?')||part.innerText.includes('네, 도서관 앞에서 기다릴게요.'))`),[true,true],'Review must keep both saved answers');
  await evaluate(`malbitSetTheme('light')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await sleep(120);await evaluate(`document.querySelector('.writingReview details').open=true`);await assertWritingFits(`Writing review light ${width}px`,'light',true)}
  await evaluate(`malbitSetTheme('dark')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await sleep(120);await evaluate(`document.querySelector('.writingReview details').open=true`);await assertWritingFits(`Writing review dark ${width}px`,'dark',true)}
  await setViewport(390,844);await sleep(120);await evaluate(`document.querySelector('.writingReview details').open=true;document.querySelector('.writingReview').scrollIntoView({block:'start',behavior:'auto'})`);await sleep(80);await shot('00bw-writing-two-blanks-review-dark.png');
  await evaluate(`(()=>{S.real={active:true,mode:'write',phase:'write',id:51,mockSet:1,deadline:Date.now()+3000000,audioPlayed:{}};S.writing[51]='이전 통합 답안';S.view='real';save();render()})()`);await sleep(120);
  assert.deepEqual(await evaluate(`({notice:document.querySelector('.writingMigration')?.innerText,answers:Object.fromEntries([...document.querySelectorAll('[data-writing-part]')].map(el=>[el.dataset.writingPart,el.value]))})`),{notice:'以前の一体型答案を㉠に保存しました。2つの欄を確認して分けてください。',answers:{giyeok:'이전 통합 답안',nieun:''}},'an unlabelled legacy answer must stay in ㉠ with a migration notice');
  // End the synthetic writing fixture before unrelated lessons and Review checks.
  await evaluate(`stopTimer();S.real.active=false;S.view='home';save();render()`);await sleep(180);
  assert.equal(await evaluate(`HARUMAL_TRANSCRIPTS.activeMock()`),false,'writing fixture must not leave an unfinished mock blocking Review');

  await evaluate(`(()=>{localStorage.setItem('malbitBeginnerV1',JSON.stringify({known:['v:ㅏ'],legacyScore:7}));S.lang='ja';S.view='beginner';save();render()})()`);await sleep(220);
  assert.ok(await evaluate(`!!document.querySelector('.bgLaunch')`),'beginner grammar launch card missing');
  assert.equal(await evaluate(`MALBIT_BEGINNER_GRAMMAR_INTERNALS.lessonCount`),64);
  await tap('.bgLaunch',0,180);
  assert.equal(await evaluate(`document.querySelectorAll('.bgChapterCard').length`),9,'grammar catalog must show nine chapters');
  assert.equal(await evaluate(`document.querySelectorAll('.bgLessonRow').length`),5,'sentence chapter must show five lessons');
  await evaluate(`malbitSetTheme('light')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertBeginnerGrammarFits(`Beginner grammar catalog light ${width}px`,'light')}
  await setViewport(390,844);await shot('00ba-beginner-grammar-catalog-light.png');
  await evaluate(`malbitSetTheme('dark')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertBeginnerGrammarFits(`Beginner grammar catalog dark ${width}px`,'dark')}
  await setViewport(390,844);await shot('00bb-beginner-grammar-catalog-dark.png');

  await evaluate(`malbitGrammarLesson('sentence-order')`);await sleep(120);
  assert.equal(await evaluate(`document.querySelectorAll('.bgExample')[1]?.querySelector('.bgExampleMeaning')?.innerText`),'私は図書館で本を読みます。','the Japanese translation field must contain the full sentence translation');
  assert.match(await evaluate(`document.querySelectorAll('.bgExample')[1]?.querySelector('.bgExampleNote')?.innerText`),/講師メモ[\s\S]*도서관에서[\s\S]*책을[\s\S]*읽어요/,'the word-order explanation must remain in a separate teacher note');
  assert.equal(await evaluate(`document.querySelectorAll('.bgExample')[1]?.querySelectorAll('.bgExampleNote').length`),1,'the example must render exactly one teaching note');
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertBeginnerGrammarFits(`A05 grammar translation dark ${width}px`,'dark')}
  await setViewport(390,844);await evaluate(`document.querySelectorAll('.bgExample')[1]?.scrollIntoView({block:'center',behavior:'auto'})`);await sleep(80);await shot('00bc-a05-grammar-translation-dark.png');
  await evaluate(`malbitSetTheme('light')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertBeginnerGrammarFits(`A05 grammar translation light ${width}px`,'light')}
  await setViewport(390,844);await evaluate(`document.querySelectorAll('.bgExample')[1]?.scrollIntoView({block:'center',behavior:'auto'})`);await sleep(80);await shot('00bd-a05-grammar-translation-light.png');
  await evaluate(`malbitSetTheme('dark')`);await sleep(100);

  if(await evaluate(`!!document.querySelector('.bgDrill details:not([open])')`))await tap('.bgDrill details > summary',0,80);
    await evaluate(`document.querySelector('#malbitGrammarAnswer').scrollIntoView({block:'center',behavior:'auto'})`);await sleep(80);
  await tap('#malbitGrammarAnswer',0,80);await send('Input.insertText',{text:'저는 한국어'});await sleep(100);
  assert.deepEqual(await evaluate(`(()=>{const value=JSON.parse(localStorage.getItem('malbitBeginnerV1'));return{draft:value.grammarV1.drafts['sentence-order'],lastLesson:value.grammarV1.lastLesson,known:value.known,legacyScore:value.legacyScore}})()`),{draft:'저는 한국어',lastLesson:'sentence-order',known:['v:ㅏ'],legacyScore:7},'unfinished grammar draft must save without replacing older beginner progress');
  await evaluate(`setView('home')`);await sleep(100);
  await send('Page.reload',{ignoreCache:true});await ready();
  for(let i=0;i<100&&!(await evaluate(`typeof tqSetLearningPath==='function'`));i++)await sleep(100);
  await evaluate(`tqSetLearningPath('beginner');setView('beginner')`);await sleep(120);await tap('.bgLaunch',0,120);await tap('.bgResume',0,120);
  assert.equal(await evaluate(`document.querySelector('#malbitGrammarAnswer')?.value`),'저는 한국어','Japanese beginner grammar draft must survive exit, reload, and course re-entry');
  for(const theme of ['light','dark']){await evaluate(`malbitSetTheme('${theme}')`);await sleep(80);for(const width of [320,375,390,430]){
    await setViewport(width,width===320?700:844);await assertBeginnerGrammarFits(`Beginner grammar draft re-entry ${theme} ${width}px`,theme);
    if(await evaluate(`!!document.querySelector('.bgDrill details:not([open])')`))await tap('.bgDrill details > summary',0,80);
    await evaluate(`document.querySelector('#malbitGrammarAnswer').scrollIntoView({block:'center',behavior:'auto'})`);await sleep(60);
    await shot(`00renewal-beginner-grammar-draft-${theme}-${width}.png`)
  }}
  assert.equal(await evaluate(`document.querySelector('#malbitGrammarAnswer')?.value`),'저는 한국어','viewport and theme changes must not clear the restored draft');

  await evaluate(`(()=>{const input=document.querySelector('#malbitGrammarAnswer');input.value='저는 한국어를 공부해요.';malbitGrammarDraft(input.value);return malbitGrammarSubmit()})()`);await sleep(80);
  assert.ok(await evaluate(`!!document.querySelector('.bgFeedback.correct')`),'sentence-order transformation must be correct before handwriting resume verification');
  const savedFirstGrammarUnit=await evaluate(`(()=>{const canvas=document.querySelector('#malbitGrammarCanvas'),r=canvas.getBoundingClientRect(),point=(type,x,y)=>canvas.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerId:1,pointerType:'touch',clientX:r.left+x,clientY:r.top+y}));point('pointerdown',r.width*.3,r.height*.3);point('pointermove',r.width*.7,r.height*.7);point('pointerup',r.width*.7,r.height*.7);const wrote=malbitGrammarWritingDone(),value=JSON.parse(localStorage.getItem('malbitBeginnerV1'));return{wrote,units:value.grammarV1.writingUnits['sentence-order'],count:value.grammarV1.writingCount['sentence-order'],done:value.grammarV1.writingDone['sentence-order'],visibleCount:document.querySelector('.bgWriting header>span')?.textContent,current:document.querySelector('.bgCurrent b')?.textContent,position:document.querySelector('.bgCurrent small')?.textContent,known:value.known,legacyScore:value.legacyScore}})()`);
  assert.deepEqual(savedFirstGrammarUnit,{wrote:true,units:[0],count:1,visibleCount:'1/8',current:'국',position:'2/8',known:['v:ㅏ'],legacyScore:7},'the first handwriting unit must save and advance without changing older beginner progress');
  await evaluate(`setView('home')`);await sleep(100);
  await send('Page.reload',{ignoreCache:true});await ready();
  for(let i=0;i<100&&!(await evaluate(`typeof tqSetLearningPath==='function'`));i++)await sleep(100);
  await evaluate(`tqSetLearningPath('beginner');setView('beginner')`);await sleep(120);await tap('.bgLaunch',0,120);await tap('.bgResume',0,120);
  const restoredFirstGrammarUnit=await evaluate(`(()=>{const value=JSON.parse(localStorage.getItem('malbitBeginnerV1'));return{units:value.grammarV1.writingUnits['sentence-order'],count:value.grammarV1.writingCount['sentence-order'],done:value.grammarV1.writingDone['sentence-order'],visibleCount:document.querySelector('.bgWriting header>span')?.textContent,current:document.querySelector('.bgCurrent b')?.textContent,position:document.querySelector('.bgCurrent small')?.textContent,firstDone:document.querySelectorAll('.bgUnitStrip button')[0]?.classList.contains('done'),secondActive:document.querySelectorAll('.bgUnitStrip button')[1]?.classList.contains('on'),known:value.known,legacyScore:value.legacyScore}})()`);
  assert.deepEqual(restoredFirstGrammarUnit,{units:[0],count:1,visibleCount:'1/8',current:'국',position:'2/8',firstDone:true,secondActive:true,known:['v:ㅏ'],legacyScore:7},'completed handwriting units and the next position must survive exit, reload, and course re-entry');
  for(const theme of ['light','dark']){await evaluate(`malbitSetTheme('${theme}')`);await sleep(80);for(const width of [320,375,390,430]){
    await setViewport(width,width===320?700:844);await assertBeginnerGrammarFits(`Beginner grammar handwriting resume ${theme} ${width}px`,theme);
    await evaluate(`document.querySelector('.bgWriting').scrollIntoView({block:'start',behavior:'auto'})`);await sleep(60);
    if(width===390)await shot(`00renewal-beginner-grammar-writing-resume-${theme}-${width}.png`)
  }}

  for(let unit=1;unit<8;unit++){
    const wrote=await evaluate(`(()=>{const canvas=document.querySelector('#malbitGrammarCanvas'),r=canvas.getBoundingClientRect(),point=(type,x,y)=>canvas.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerId:1,pointerType:'touch',clientX:r.left+x,clientY:r.top+y}));point('pointerdown',r.width*.3,r.height*.3);point('pointermove',r.width*.7,r.height*.7);point('pointerup',r.width*.7,r.height*.7);return malbitGrammarWritingDone()})()`);
    assert.equal(wrote,true,`first grammar handwriting unit ${unit+1} did not save`);await sleep(60);
  }
  assert.deepEqual(await evaluate(`(()=>{const value=JSON.parse(localStorage.getItem('malbitBeginnerV1')),next=document.querySelector('.bgLessonNav button:last-child');return{completed:value.grammarV1.completed,quiz:value.grammarV1.quizCorrect['sentence-order'],writing:value.grammarV1.writingDone['sentence-order'],hero:document.querySelector('.bgLessonHero small')?.textContent,finish:document.querySelector('.bgLessonFinish.complete p')?.textContent,nextDisabled:next?.disabled,nextLabel:next?.textContent.trim()}})()`),{completed:['sentence-order'],quiz:true,writing:true,hero:'✓ COMPLETE',finish:'この文法を完了しました。次へ進みましょう。',nextDisabled:false,nextLabel:'次へ ›'},'the first grammar completion state must expose an enabled Japanese next-learning CTA');
  for(const theme of ['light','dark']){await evaluate(`malbitSetTheme('${theme}')`);await sleep(80);for(const width of [320,375,390,430]){
    await setViewport(width,width===320?700:844);await assertBeginnerGrammarFits(`First grammar complete ${theme} ${width}px`,theme);
    await evaluate(`document.querySelector('.bgLessonFinish').scrollIntoView({block:'center',behavior:'auto'})`);await sleep(60);
    if(width===390)await shot(`00renewal-beginner-grammar-first-complete-${theme}-${width}.png`)
  }}
  await tap('.bgLessonNav button:last-child',0,120);
  assert.equal(await evaluate(`document.querySelector('.bgHeader h1')?.textContent`),'文脈による主語・目的語の省略','the completion CTA must open the second grammar item, not repeat the first');
  assert.deepEqual(await evaluate(`(()=>({goal:document.querySelector('.bgLessonHero p')?.textContent,formula:document.querySelector('.bgFormula b')?.textContent,meanings:[...document.querySelectorAll('.bgExampleMeaning')].map(node=>node.textContent),notes:[...document.querySelectorAll('.bgExampleNote p')].map(node=>node.textContent),writingUnits:document.querySelectorAll('.bgUnitStrip button').length,writingCount:document.querySelector('.bgWriting header>span')?.textContent,coach:window.MALBIT_BEGINNER_GRAMMAR_V1.lessons.find(item=>item.id==='sentence-omission')?.drill.coach.ja}))()`),{
    goal:'文脈から誰・何のことかが明らかな場合、主語や目的語を省略できます。',
    formula:'([主語/目的語] 省略) + 中心内容',
    meanings:['A：どこへ行きますか。B：会社へ行きます。','A：ご飯は食べましたか。B：はい、食べました。'],
    notes:['質問に答えるB本人が主語だと文脈で分かるため、「저는」を省略できます。','何を食べたかは質問に出ているため、Bでは目的語「밥을」を省略できます。'],
    writingUnits:7,
    writingCount:'0/7',
    coach:'出発するのが「私たち」だと会話の文脈で分かるため、「저희는」を省略できます。文脈から分からない場合は省略しません。'
  },'the second grammar item must separate full Japanese translations from notes and keep a bounded seven-unit handwriting task');
  for(const theme of ['light','dark']){await evaluate(`malbitSetTheme('${theme}')`);await sleep(80);for(const width of [320,375,390,430]){
    await setViewport(width,width===320?700:844);await assertBeginnerGrammarFits(`Sentence omission translation ${theme} ${width}px`,theme);
    await evaluate(`document.querySelector('.bgExamples').scrollIntoView({block:'start',behavior:'auto'})`);await sleep(60);
    if(width===390)await shot(`00renewal-sentence-omission-translation-${theme}-${width}.png`)
  }}
  await evaluate(`malbitGrammarBack()`);await sleep(100);
  assert.equal(await evaluate(`document.querySelector('.bgResume b')?.textContent`),'文脈による主語・目的語の省略','the catalog next-learning CTA must point to the second grammar item');
  assert.match(await evaluate(`document.querySelector('.bgLessonRow.done')?.textContent||''`),/基本語順 S-O-V[\s\S]*完了/,'the completed first grammar item must remain visibly marked in the catalog');
  await evaluate(`setView('home')`);await sleep(100);
  await send('Page.reload',{ignoreCache:true});await ready();
  for(let i=0;i<100&&!(await evaluate(`typeof tqSetLearningPath==='function'`));i++)await sleep(100);
  await evaluate(`tqSetLearningPath('beginner');setView('beginner')`);await sleep(120);await tap('.bgLaunch',0,120);
  assert.equal(await evaluate(`document.querySelector('.bgResume b')?.textContent`),'文脈による主語・目的語の省略','reload must preserve the next grammar destination');
  await tap('.bgResume',0,120);
  assert.equal(await evaluate(`document.querySelector('.bgHeader h1')?.textContent`),'文脈による主語・目的語の省略','the restored next-learning CTA must not repeat the completed first item');

  await evaluate(`malbitGrammarLesson('copula')`);await sleep(120);
  assert.deepEqual(await evaluate(`({variants:document.querySelectorAll('.bgVariant').length,examples:document.querySelectorAll('.bgExample').length,canvas:!!document.querySelector('#malbitGrammarCanvas'),input:!!document.querySelector('#malbitGrammarAnswer')})`),{variants:2,examples:2,canvas:true,input:true},'grammar lesson must show rules, examples, typing, and handwriting');
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertBeginnerGrammarFits(`Beginner grammar lesson dark ${width}px`,'dark')}
  await setViewport(390,844);await evaluate(`document.querySelector('.bgDrill').scrollIntoView({block:'start',behavior:'auto'})`);await sleep(80);await shot('00bc-beginner-grammar-drill.png');
  await evaluate(`(()=>{const input=document.querySelector('#malbitGrammarAnswer');input.value='학생예요';malbitGrammarDraft(input.value);malbitGrammarSubmit()})()`);await sleep(80);
  assert.ok(await evaluate(`document.querySelector('.bgFeedback.wrong')?.innerText.includes('학생이에요')`),'wrong form needs a model answer and coaching');
  await evaluate(`(()=>{const input=document.querySelector('#malbitGrammarAnswer');input.value='학생이에요';malbitGrammarDraft(input.value);malbitGrammarSubmit()})()`);await sleep(80);
  assert.ok(await evaluate(`!!document.querySelector('.bgFeedback.correct')`),'correct transformation feedback missing');
  const grammarUnitCount=await evaluate(`document.querySelectorAll('.bgUnitStrip button').length`);
  assert.equal(grammarUnitCount,5,'copula handwriting must cover every Hangul unit');
  for(let unit=0;unit<grammarUnitCount;unit++){
    const wrote=await evaluate(`(()=>{const canvas=document.querySelector('#malbitGrammarCanvas'),r=canvas.getBoundingClientRect(),point=(type,x,y)=>canvas.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerId:1,pointerType:'touch',clientX:r.left+x,clientY:r.top+y}));point('pointerdown',r.width*.3,r.height*.3);point('pointermove',r.width*.7,r.height*.7);point('pointerup',r.width*.7,r.height*.7);return malbitGrammarWritingDone()})()`);
    assert.equal(wrote,true,`handwriting unit ${unit+1} did not save`);await sleep(60);
  }
  const beginnerProgress=await evaluate(`(()=>{const value=JSON.parse(localStorage.getItem('malbitBeginnerV1'));return{known:value.known,legacyScore:value.legacyScore,completed:value.grammarV1.completed,quiz:value.grammarV1.quizCorrect.copula,writing:value.grammarV1.writingDone.copula}})()`);
  assert.deepEqual(beginnerProgress,{known:['v:ㅏ'],legacyScore:7,completed:['sentence-order','copula'],quiz:true,writing:true},'grammar progress must nest without changing old beginner progress');
  await evaluate(`document.querySelector('.bgWriting').scrollIntoView({block:'start',behavior:'auto'})`);await sleep(80);await shot('00bd-beginner-grammar-handwriting-complete.png');
  await evaluate(`S.view='home';save();render()`);await sleep(180);

  // Phase 1 keeps a grammar miss in Review after an immediate correction until the learner retries it.
  await evaluate(`(()=>{S.lang='ko';S.view='review';save();render()})()`);await sleep(300);
  assert.deepEqual(await evaluate(`MALBIT_REVIEW.active().map(item=>({type:item.type,source:item.source,id:item.id}))`),[{type:'activity',source:'grammar',id:'copula'}],'the copula grammar miss must wait in Review after an immediate correction');
  await evaluate(`(()=>{for(const item of MALBIT_REVIEW.active())MALBIT_REVIEW.resolve(item.key,true);clearMasteredReview();S.lang='ko';S.view='review';save();render()})()`);await sleep(300);
  assert.deepEqual(await evaluate(`(()=>{return{queue:document.querySelectorAll('.tqReviewItem').length,stats:document.querySelectorAll('.tqReviewStats').length,filters:document.querySelectorAll('.tqReviewFilters').length,empty:!!document.querySelector('.tqReviewEmpty'),actions:document.querySelectorAll('.tqReviewEmptyActions button').length,stray:/^\}\s*$/m.test(document.querySelector('.tqReviewScreen').innerText)}})()`),{queue:0,stats:0,filters:0,empty:true,actions:2,stray:false},'empty Review hides the 0/0/0 dashboard and offers a start action instead of claiming a resolution rate');
  await evaluate(`malbitSetTheme('light')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertReviewFits(`Empty Review light ${width}px`,'light');await shot(`00iz-empty-review-light-${width}.png`)}
  await evaluate(`malbitSetTheme('dark')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertReviewFits(`Empty Review dark ${width}px`,'dark');await shot(`00iz-empty-review-dark-${width}.png`)}
  await evaluate(`(()=>{MALBIT_REVIEW.record(1,'read','P01-I-R-09',-1,'random',{choiceOrder:[0,1,2,3]});MALBIT_REVIEW.record(2,'read','P01-II-R-06',-1,'random',{choiceOrder:[0,1,2,3]});S.lang='ja';S.view='review';save();render()})()`);await sleep(300);
  assert.equal(await evaluate(`document.querySelectorAll('.tqReviewStats>div')[2]?.querySelector('b')?.textContent`),'0%','an unresolved Review queue must report its actual resolution rate');
  assert.ok(await evaluate(`!!document.querySelector('#malbitReviewVisualSystem')`),'Review visual system must load after compatibility layers');
  assert.equal(await evaluate(`document.querySelectorAll('.tqReviewItem').length`),2,'Review queue must show both seeded TOPIK levels');
  await evaluate(`malbitSetTheme('light')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertReviewFits(`Review queue light ${width}px`,'light')}
  await setViewport(390,844);await shot('00ja-review-queue-light.png');
  await evaluate(`malbitSetTheme('dark')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertReviewFits(`Review queue dark ${width}px`,'dark')}
  await setViewport(390,844);await shot('00j-review-queue.png');
  await tap('.tqReviewFilters button',2,120);
  assert.equal(await evaluate(`document.querySelectorAll('.tqReviewItem').length`),1,'TOPIK II filter must narrow the queue');
  assert.equal(await evaluate(`document.querySelector('.tqReviewFilters button.on span')?.textContent`),'TOPIK II');
  assert.equal(await evaluate(`document.querySelector('.tqReviewFilters button.on b')?.textContent`),'1');
  await tap('.tqReviewFilters button',0,120);
  await evaluate(`openReviewRetry('2:read:P01-II-R-06')`);await sleep(180);
  assert.equal(await evaluate(`document.querySelectorAll('#tqReviewTranslation .tqReviewQuestion').length`),0,'Review translation stays closed until requested');
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertReviewFits(`Review retry dark ${width}px`,'dark',true)}
  await setViewport(390,844);await shot('00k-review-retry.png');
  await tap('.tqTranslationToggle',0,120);
  for(let wait=0;wait<100&&!await evaluate(`!!document.querySelector('#tqReviewTranslation .tqReviewQuestion')`);wait++)await sleep(100);
  assert.ok(await evaluate(`document.querySelector('#tqReviewTranslation .tqReviewQuestion')?.innerText.length>20`),'Review must reveal a complete Japanese translation on request');
  const reviewAnswer=await evaluate(`MALBIT_BANK.present('P01-II-R-06',[0,1,2,3]).answerIndex`);
  await tap('.tqReviewChoices .choice',reviewAnswer,100);await tap('.tqReviewChoices .choice',reviewAnswer,350);
  for(let wait=0;wait<100&&!await evaluate(`!!document.querySelector('.tqReviewDeep .tqReviewChoiceAnalysis')`);wait++)await sleep(100);
  const reviewCoach=await evaluate(`document.querySelector('.tqReviewDeep')?.innerText`);
  assert.match(reviewCoach,/【正解の根拠】[\s\S]*【ひっかけ分析】[\s\S]*【タイプ別の解き方】/);
  assert.match(reviewCoach,/選択肢ごとの消去/);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertReviewFits(`Review graded coaching dark ${width}px`,'dark',true)}
  await setViewport(390,844);await evaluate(`document.querySelector('.tqReviewDeep').scrollIntoView({block:'start',behavior:'auto'})`);await sleep(100);await shot('00l-review-coaching.png');
  assert.deepEqual(await evaluate(`(()=>{const item=MALBIT_REVIEW.items()['2:read:P01-II-R-06'];return{active:item.active,retryCount:item.retryCount,wrongCount:item.wrongCount}})()`),{active:false,retryCount:1,wrongCount:1},'correct Review retry must resolve exactly one saved item');
  await tap('.tqReviewRetrySheet>.closeBtn',0,180);
  assert.equal(await evaluate(`document.querySelectorAll('.tqReviewItem').length`),1,'resolved item must leave the active queue after re-entry');
  assert.equal(await evaluate(`document.body.classList.contains('tq-review-active')`),true,'Review visual contract must survive sheet close and re-entry');
  await evaluate(`S.view='home';save();render()`);await sleep(180);

  await evaluate(`(()=>{S.lang='ja';save();localStorage.setItem('topikQuestExamLevel','1');t1OpenGameMap(1)})()`);
  for(let wait=0;wait<60;wait++){if(await evaluate(`!!document.querySelector('.tqGameHub')`))break;await sleep(50)}
  assert.ok(await evaluate(`!!document.querySelector('#malbitGameVisualSystem')`),'Game visual system must load after compatibility layers');
  await evaluate(`malbitSetTheme('light')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertGameFits(`Game hub light ${width}px`,'.tqGameHub','light')}
  await setViewport(390,844);await shot('00ca-game-hub-light.png');
  await evaluate(`malbitSetTheme('dark')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertGameFits(`Game hub dark ${width}px`,'.tqGameHub','dark')}
  await setViewport(390,844);await shot('00c-game-hub-visual-contract.png');
  await evaluate(`t1StartGameStage(1)`);
  for(let wait=0;wait<60;wait++){if(await evaluate(`!!document.querySelector('.t1TrailScreen')`))break;await sleep(50)}
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertGameFits(`Game trail dark ${width}px`,'.t1TrailScreen','dark')}
  await setViewport(390,844);await shot('00d-game-trail-visual-contract.png');
  await evaluate(`S.view='home';save();render()`);await sleep(300);

  await evaluate(`(()=>{S.lang='ja';save();localStorage.setItem('topikQuestExamLevel','1');localStorage.setItem('malbitProductPrefsV1',JSON.stringify({listeningMode:'off'}));tqStartMode('random');const q=JSON.parse(localStorage.getItem('topikQuestTopik1Session'));q.ids=['M11-I-R-37'];q.seenIds=['M11-I-R-37'];q.i=0;q.answers={};q.choiceOrders={'M11-I-R-37':[2,0,3,1]};q.score=0;q.total=0;q.streak=0;q.locked=false;localStorage.setItem('topikQuestTopik1Session',JSON.stringify(q))})()`);
  await send('Page.reload',{ignoreCache:true});await ready();
  for(let wait=0;wait<50&&!await evaluate(`!!document.querySelector('.tqRandomPracticeScreen')`);wait++)await sleep(50);
  assert.equal(await evaluate(`JSON.parse(localStorage.getItem('topikQuestTopik1Session')).ids[0]`),'M11-I-R-37','TOPIK I visual proof must use the reviewed entrance-guidance item');
  assert.ok(await evaluate(`!!document.querySelector('#malbitRandomPracticeVisualSystem')`),'Random Practice visual system must load after compatibility layers');
  await evaluate(`malbitSetTheme('light')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertRandomPracticeFits(`TOPIK I unanswered Random Practice light ${width}px`,'light')}
  await setViewport(390,844);await shot('00ga-random-practice-light.png');
  await evaluate(`malbitSetTheme('dark')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertRandomPracticeFits(`TOPIK I unanswered Random Practice dark ${width}px`,'dark')}
  const topik1Answer=await evaluate(`(()=>{const session=JSON.parse(localStorage.getItem('topikQuestTopik1Session'));const id=session.ids[session.i];return MALBIT_BANK.present(id,session.choiceOrders[id]).answerIndex})()`);
  await evaluate(`window.__malbitOriginalTranslateCached=window.translateCached;window.translateCached=async(key,value)=>value`);
  await tap('.choice',topik1Answer,100);await tap('.choice',topik1Answer,250);
  assert.equal(await evaluate(`document.querySelectorAll('.t1TutorCoach>div').length`),3,'TOPIK I feedback must keep evidence, selected-choice analysis, and a solving tip');
  const entranceCoach=await evaluate(`document.querySelector('.t1TutorCoach')?.innerText`);
  assert.match(entranceCoach,/正解の根拠[\s\S]*誤答選択肢の分析[\s\S]*解き方/);
  assert.match(entranceCoach,/오른쪽 출입구를 이용해 주세요[\s\S]*金額・割引[\s\S]*申請・日時[\s\S]*紛失物・連絡先[\s\S]*-아\/어 주세요/,'rendered Japanese coaching must show decisive evidence, three distinct distractor cues, and the reusable ending method');
  assert.equal((entranceCoach.match(/오른쪽 출입구를 이용해 주세요/gu)||[]).length,1,'decisive evidence must not be duplicated across coaching sections');
  const unavailableTranslation=await evaluate(`(()=>{const card=document.querySelector('.malbitQuestionTranslation'),copy=card?.querySelector('p')?.textContent||'';return{status:card?.dataset.translationStatus,copy,hangul:/[\uac00-\ud7a3]/u.test(copy)}})()`);
  assert.deepEqual(unavailableTranslation,{status:'unavailable',copy:'この問題の全文翻訳は現在利用できません。韓国語の原文は上に表示されています。',hangul:false},'a Korean source fallback must be shown as unavailable, never as Japanese translation');
  await evaluate(`document.querySelector('.malbitQuestionTranslation')?.scrollIntoView({block:'center',inline:'center',behavior:'auto'})`);await sleep(100);
  await setViewport(390,844);await shot('00gb-random-practice-translation-unavailable.png');
  await evaluate(`malbitSetTheme('light')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertRandomPracticeFits(`TOPIK I graded Random Practice light ${width}px`,'light')}
  await setViewport(390,844);await shot('00gc-random-practice-topik1-coaching-light.png');
  await evaluate(`malbitSetTheme('dark')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertRandomPracticeFits(`TOPIK I graded Random Practice dark ${width}px`,'dark')}
  await setViewport(390,844);await shot('00g-random-practice-topik1-coaching.png');
  await evaluate(`window.translateCached=window.__malbitOriginalTranslateCached;delete window.__malbitOriginalTranslateCached`);

  await evaluate(`(()=>{S.lang='ja';S.view='infinity';S.infinity={active:true,examLevel:2,count:0,graded:0,correct:0,writing:0,totalSec:0,targetSec:0,last:null,feedback:null,seenIds:[],current:{type:'read',id:956,bankId:'P01-II-R-06',choiceOrder:[0,1,2,3]}};save();render()})()`);await sleep(300);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertRandomPracticeFits(`TOPIK II unanswered Random Practice dark ${width}px`,'dark')}
  await setViewport(390,844);await shot('00h-random-practice-unanswered.png');
  const topik2Answer=await evaluate(`MALBIT_BANK.present('P01-II-R-06',[0,1,2,3]).answerIndex`);
  await tap('.choice',topik2Answer,100);await tap('.choice',topik2Answer,350);
  assert.ok(await evaluate(`!!document.querySelector('.malbitQuestionTranslation')`),'TOPIK II graded feedback must keep the full-question translation');
  await tap('.malbitExplanationToggle',0,180);
  const randomCoach=await evaluate(`document.querySelector('.malbitRandomExplanation')?.innerText`);
  assert.match(randomCoach,/【正解の根拠】[\s\S]*【ひっかけ分析】[\s\S]*【タイプ別の解き方】/);
  assert.match(randomCoach,/慣用句全体/);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertRandomPracticeFits(`TOPIK II graded Random Practice dark ${width}px`,'dark')}
  await setViewport(390,844);await shot('00i-random-practice-topik2-coaching.png');
  // The user's reported meeting-preparation item, rendered through the real Random Practice owner.
  for(const [lang,theme] of [['ko','dark'],['ja','light']]){
    await evaluate(`(()=>{S.lang='${lang}';S.view='infinity';S.infinity={active:true,examLevel:2,count:0,graded:0,correct:0,writing:0,totalSec:0,targetSec:0,last:null,feedback:null,seenIds:[],current:{type:'read',id:2,bankId:'M04-II-R-02',choiceOrder:[3,1,0,2]}};save();render();malbitSetTheme('${theme}')})()`);await sleep(200);
    const choice=await evaluate(`MALBIT_BANK.present('M04-II-R-02',[3,1,0,2]).answerIndex`);
    await tap('.choice',choice,100);await tap('.choice',choice,200);await tap('.malbitExplanationToggle',0,100);
    const copy=await evaluate(`document.querySelector('.malbitRandomExplanation')?.innerText`);
    assert.match(copy,/미리/u);assert.match(copy,/뿐더러/u);assert.match(copy,lang==='ko'?/사전 준비|사전 대비/u:/事前準備/u);
    if(lang==='ko')assert.equal(await evaluate(`(()=>{const el=document.querySelector('.malbitQuestionTranslation');return !!el&&el.getClientRects().length>0&&getComputedStyle(el).visibility!=='hidden'})()`),false,'Korean must not visibly duplicate the original as a translation');
    if(lang==='ja'){
      const translated=await evaluate(`({status:document.querySelector('.malbitQuestionTranslation').dataset.translationStatus,text:document.querySelector('.malbitQuestionTranslation p').innerText})`);
      assert.equal(translated.status,'reviewed');assert.match(translated.text,/会議が長引くことに備えて/u);assert.match(translated.text,/1\. 바람에 — 〜ことが原因で/u);assert.doesNotMatch(translated.text,/風の中/u);
      await evaluate(`document.querySelector('.malbitQuestionTranslation').scrollIntoView({block:'center',behavior:'auto'})`);await shot('00renewal-reported-translation-ja-light.png');
    }
    for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertRandomPracticeFits(`reported meeting item ${theme} ${width}px`,theme)}
    await setViewport(390,844);await evaluate(`document.querySelector('.malbitRandomExplanation').scrollIntoView({block:'center',behavior:'auto'})`);await shot(`00renewal-reported-grammar-${lang}-${theme}.png`);
  }
  // The reported TOPIK I purpose item must retain distinct distractor coaching in both themes.
  for(const [lang,theme] of [['ko','light'],['ko','dark'],['ja','light'],['ja','dark']]){
    await evaluate(`(()=>{S.lang='${lang}';save();localStorage.setItem('topikQuestExamLevel','1');localStorage.setItem('malbitProductPrefsV1',JSON.stringify({listeningMode:'off'}));tqStartMode('random');const q=JSON.parse(localStorage.getItem('topikQuestTopik1Session'));q.ids=['M09-I-R-34'];q.seenIds=['M09-I-R-34'];q.i=0;q.answers={};q.choiceOrders={'M09-I-R-34':[1,3,2,0]};q.score=0;q.total=0;q.streak=0;q.locked=false;localStorage.setItem('topikQuestTopik1Session',JSON.stringify(q))})()`);
    await send('Page.reload',{ignoreCache:true});await ready();
    for(let wait=0;wait<50&&!await evaluate(`!!document.querySelector('.tqRandomPracticeScreen')`);wait++)await sleep(50);
    await evaluate(`malbitSetTheme('${theme}')`);await sleep(100);
    const choice=await evaluate(`MALBIT_BANK.present('M09-I-R-34',[1,3,2,0]).answerIndex`);
    await tap('.choice',choice,100);await tap('.choice',choice,200);
    const copy=await evaluate(`document.querySelector('.t1TutorCoach')?.innerText`);
    assert.match(copy,/위해서/u);assert.match(copy,/부터/u);assert.match(copy,/처럼/u);assert.match(copy,/때문에만/u);
    assert.match(copy,lang==='ko'?/시작점/u:/始点/u);assert.match(copy,lang==='ko'?/유사/u:/類似/u);assert.match(copy,lang==='ko'?/원인에 “오직”이라는 제한/u:/原因に「それだけ」という限定/u);
    if(lang==='ko')assert.equal(await evaluate(`(()=>{const el=document.querySelector('.malbitQuestionTranslation');return !!el&&el.getClientRects().length>0&&getComputedStyle(el).visibility!=='hidden'})()`),false,'Korean purpose item must not duplicate the original as a translation');
    if(lang==='ja'){
      const translated=await evaluate(`({status:document.querySelector('.malbitQuestionTranslation').dataset.translationStatus,text:document.querySelector('.malbitQuestionTranslation p').innerText})`);
      assert.equal(translated.status,'reviewed');assert.match(translated.text,/友達に会うためにカフェへ行きました/u);assert.match(translated.text,/1\. 부터 — 〜から/u);
    }
    for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertRandomPracticeFits(`M09 purpose item ${lang} ${theme} ${width}px`,theme)}
    await setViewport(390,844);await evaluate(`document.querySelector('.t1TutorCoach').scrollIntoView({block:'center',behavior:'auto'})`);await shot(`00renewal-purpose-${lang}-${theme}.png`);
  }
  // Preserve the retired meeting/home reading fixture in its real TOPIK I practice owner.
  await evaluate(`(()=>{S.lang='ja';save();localStorage.setItem('topikQuestExamLevel','1');localStorage.setItem('malbitProductPrefsV1',JSON.stringify({listeningMode:'off'}));tqStartMode('random');const q=JSON.parse(localStorage.getItem('topikQuestTopik1Session'));q.ids=['M01-I-R-44'];q.seenIds=['M01-I-R-44'];q.i=0;q.answers={};q.choiceOrders={'M01-I-R-44':[0,1,2,3]};q.score=0;q.total=0;q.streak=0;q.locked=false;localStorage.setItem('topikQuestTopik1Session',JSON.stringify(q))})()`);
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.tqRandomPracticeScreen');
  await tap('.choice',0,100);await tap('.choice',0,200);
  const meetingCoach=await evaluate(`document.querySelector('.t1TutorCoach')?.innerText`);
  assert.match(meetingCoach,/전에/u);assert.match(meetingCoach,/後|会議終了/u);assert.match(meetingCoach,/逆転|逆/u);assert.match(meetingCoach,/時間順序/u);
  for(const theme of ['light','dark']){await evaluate(`malbitSetTheme('${theme}')`);for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertRandomPracticeFits(`meeting/home reading ${theme} ${width}px`,theme)}await setViewport(390,844);await shot(`00ba-meeting-reading-${theme}.png`)}
  await evaluate(`S.lang='ja';malbitSetTheme('dark')`);

  await evaluate(`S.infinity=null;S.view='home';save();render()`);await sleep(300);

  const curatedIndex=await evaluate(`window.HARUMAL_SHORTS_DECK(2).findIndex(item=>item.term==='갈피를 못 잡다')`);
  assert.ok(curatedIndex>=0,'new TOPIK II idiom must be in the curated Shorts deck');
  const curatedAnswer=await evaluate(`window.HARUMAL_SHORTS_DECK(2)[${curatedIndex}].meaning.ja`);
  await openStoredShorts(curatedIndex);
  assert.ok(await evaluate(`!!document.querySelector('#malbitShortsVisualSystem')`),'Shorts visual system must load after compatibility layers');
  await evaluate(`malbitSetTheme('light')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`unanswered Shorts light ${width}px`,'light')}
  await setViewport(390,844);await shot('00fa-shorts-light.png');
  await evaluate(`malbitSetTheme('dark')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`unanswered Shorts dark ${width}px`,'dark')}
  await setViewport(390,844);await shot('00f-shorts-visual-contract-unanswered.png');
  await submitShortsLabel(curatedAnswer);
  assert.match(await evaluate(`document.querySelector('.shortsFeedback small')?.innerText`),/【意味】[\s\S]*【文脈】[\s\S]*【覚え方】/);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`curated Shorts dark ${width}px`,'dark')}
  await setViewport(390,844);await shot('00a-shorts-idiom-coaching.png');

  // Bank reading/grammar remains in general practice; Shorts uses vocabulary only.
  const excluded=await evaluate(`['P01-II-R-06','M01-I-R-44'].map(id=>({id,exists:!!MALBIT_BANK.byId(id),inShorts:[1,2].some(lv=>HARUMAL_SHORTS_DECK(lv).some(q=>q.bankId===id))}))`);
  assert.ok(excluded.every(q=>q.exists&&!q.inShorts),'reading records remain available but are excluded from vocabulary-only Shorts');
  const bankShortsIndex=await evaluate(`HARUMAL_SHORTS_DECK(2).findIndex(item=>item.bankId==='P01-II-R-07')`);
  assert.ok(bankShortsIndex>=0,'reviewed vocabulary bank item must enter Shorts');
  const bankShortsAnswer=await evaluate(`(()=>{const item=HARUMAL_SHORTS_DECK(2)[${bankShortsIndex}];return item.choices[item.answerIndex]})()`);
  await openStoredShorts(bankShortsIndex);await submitShortsLabel(bankShortsAnswer);
  const bankCoach=await evaluate(`document.querySelector('.shortsFeedback small')?.innerText`);
  assert.match(bankCoach,/【正解の根拠】[\s\S]*【ひっかけ分析】/);
  assert.doesNotMatch(bankCoach,/【タイプ別の解き方】/,'generic repeated coaching is omitted when no authored method exists');
  const bankReview=await evaluate(`(()=>{const details=document.querySelector('.shortsExplanation'),next=document.querySelector('.shortsAction button');return{closed:details?!details.open:null,nextBeforeDetails:!!(next&&details&&(next.compareDocumentPosition(details)&Node.DOCUMENT_POSITION_FOLLOWING)),proposal:!!document.querySelector('.malbitShortProposal'),tools:!!document.querySelector('.malbitShortTools'),exampleTranslation:!!document.querySelector('.malbitExampleTranslation'),nextText:next?.innerText,nextColor:getComputedStyle(next).color}})()`);
  assert.equal(bankReview.closed,null,'unflagged vocabulary bank card renders its complete coaching inline');assert.equal(bankReview.nextBeforeDetails,false);assert.equal(bankReview.proposal,false);assert.equal(bankReview.tools,false);assert.equal(bankReview.exampleTranslation,false);assert.match(bankReview.nextText,/次の問題/u);assert.ok(['rgb(255, 255, 255)','rgb(16, 37, 35)'].includes(bankReview.nextColor));
  for(const theme of ['light','dark']){await evaluate(`malbitSetTheme('${theme}')`);for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`vocabulary bank Shorts ${theme} ${width}px`,theme)}await setViewport(390,844);await shot(`00b-vocabulary-bank-${theme}.png`)}
  await verifyRetiredShorts({evaluate,send,ready,shot});

  const timeAdverb=await evaluate(`(()=>{const lv=1,deck=window.HARUMAL_SHORTS_DECK(lv),index=deck.findIndex(item=>item.id==='S04-I-W-TIME-01'),item=deck[index],identity=window.MALBIT_SHORTS_CYCLE.identity(item,lv),blank={index:0,selected:null,locked:false,total:0,score:0,streak:0,recent:[],orderId:null,choiceOrder:null,cardId:null,familyId:null,recentIds:[],recentFamilies:[],cycleFamilies:[],cycle:0,isReview:false},active={...blank,index,orderId:item.id,choiceOrder:[2,0,3,1],cardId:identity.id,familyId:identity.family,recentIds:[identity.id],recentFamilies:[identity.family],cycleFamilies:[identity.family]};S.lang='ja';S.view='shorts';save();localStorage.setItem('topikQuestExamLevel','1');localStorage.setItem('topikQuestShortsV1',JSON.stringify({schema:3,activeLevel:1,levels:{1:active,2:blank},daily:{}}));return{index,id:identity.id}})()`);
  assert.equal(timeAdverb.id,'S04-I-W-TIME-01','reviewed time-adverb card must have its explicit stable ID');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsWord');
  const timeBefore=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['1'];return{term:document.querySelector('.shortsWord')?.textContent.trim(),labels:[...document.querySelectorAll('.shortsChoice span')].map(node=>node.textContent.trim()),cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder}})()`);
  assert.equal(timeBefore.term,'벌써');assert.equal(timeBefore.cardId,timeAdverb.id);assert.equal(timeBefore.orderId,timeAdverb.id);
  assert.deepEqual(timeBefore.choiceOrder,[2,0,3,1]);
  assert.deepEqual(timeBefore.labels,['たった今（ほんの少し前に）','もう（予想より早く、すでに）','もうすぐ（少し時間がたったら）','まだ（状態が続く、または完了していない）'],'fixed reviewed choices must keep the saved shuffle');
  await submitShortsLabel('まだ（状態が続く、または完了していない）');
  const timeReview=await evaluate(`(()=>{const summary=document.querySelector('.shortsFeedbackSummary'),details=document.querySelector('.shortsExplanation'),next=document.querySelector('.shortsAction button');return{summary:summary?.innerText,detail:details?.innerText,closed:details?!details.open:null,nextBeforeDetails:!!(next&&details&&(next.compareDocumentPosition(details)&Node.DOCUMENT_POSITION_FOLLOWING)),answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.match(timeReview.summary,/아직[\s\S]*完了していない/u,'selected Japanese feedback must explain the specific 아직 trap');
  assert.match(timeReview.answer,/^もう（/u);assert.equal(timeReview.closed,true);
  assert.equal(timeReview.nextBeforeDetails,true,'Next question must precede optional time-adverb coaching');
  assert.equal(await evaluate(`document.querySelector('.malbitExampleTranslation')?.innerText`),'宿題をもう全部終えました。','reviewed Japanese example must render locally without a translation wait');
  await evaluate(`malbitSetTheme('light')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 time adverb light ${width}px`,'light')}
  await setViewport(390,844);await shot('00be-shorts-time-adverb-wrong-light.png');
  await evaluate(`malbitSetTheme('dark');const details=document.querySelector('.shortsExplanation');details.open=true;details.scrollIntoView({block:'start',behavior:'auto'})`);await sleep(100);
  assert.match(await evaluate(`document.querySelector('.shortsExplanation')?.innerText`),/【正解の根拠】[\s\S]*【選択肢の比較】[\s\S]*【再利用できる解き方】/u);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 time adverb expanded dark ${width}px`,'dark')}
  await setViewport(390,844);await shot('00bf-shorts-time-adverb-full-dark.png');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsFeedbackSummary');
  const timeRestored=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['1'];return{cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder,locked:state.locked,summary:document.querySelector('.shortsFeedbackSummary')?.innerText,answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.equal(timeRestored.cardId,timeAdverb.id,'reviewed card ID must survive reload');
  assert.equal(timeRestored.orderId,timeAdverb.id,'reviewed choice-order ID must survive reload');
  assert.deepEqual(timeRestored.choiceOrder,[2,0,3,1],'saved reviewed choice order must survive reload');
  assert.equal(timeRestored.locked,true,'graded state must survive reload');
  assert.match(timeRestored.summary,/아직[\s\S]*完了していない/u,'selected Japanese feedback must survive reload');
  assert.match(timeRestored.answer,/^もう（/u,'reviewed answer must survive reload');

  const locationWord=await evaluate(`(()=>{const lv=1,deck=window.HARUMAL_SHORTS_DECK(lv),index=deck.findIndex(item=>item.id==='S04-I-W-PLACE-01'),item=deck[index],identity=window.MALBIT_SHORTS_CYCLE.identity(item,lv),blank={index:0,selected:null,locked:false,total:0,score:0,streak:0,recent:[],orderId:null,choiceOrder:null,cardId:null,familyId:null,recentIds:[],recentFamilies:[],cycleFamilies:[],cycle:0,isReview:false},active={...blank,index,orderId:item.id,choiceOrder:[2,0,3,1],cardId:identity.id,familyId:identity.family,recentIds:[identity.id],recentFamilies:[identity.family],cycleFamilies:[identity.family]};S.lang='ja';S.view='shorts';save();localStorage.setItem('topikQuestExamLevel','1');localStorage.setItem('topikQuestShortsV1',JSON.stringify({schema:3,activeLevel:1,levels:{1:active,2:blank},daily:{}}));return{index,id:identity.id}})()`);
  assert.equal(locationWord.id,'S04-I-W-PLACE-01','reviewed location card must have its explicit stable ID');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsWord');
  const locationBefore=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['1'];return{term:document.querySelector('.shortsWord')?.textContent.trim(),labels:[...document.querySelectorAll('.shortsChoice span')].map(node=>node.textContent.trim()),cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder}})()`);
  assert.equal(locationBefore.term,'건너편');assert.equal(locationBefore.cardId,locationWord.id);assert.equal(locationBefore.orderId,locationWord.id);
  assert.deepEqual(locationBefore.choiceOrder,[2,0,3,1]);
  assert.deepEqual(locationBefore.labels,['間（二つのものに挟まれたところ）','向かい側（道や空間を挟んだ反対側）','近く（ある場所の周辺）','隣・横（すぐそばの位置）'],'fixed location choices must keep the saved shuffle');
  await submitShortsLabel('隣・横（すぐそばの位置）');
  const locationReview=await evaluate(`(()=>{const summary=document.querySelector('.shortsFeedbackSummary'),details=document.querySelector('.shortsExplanation'),next=document.querySelector('.shortsAction button');return{summary:summary?.innerText,closed:details?!details.open:null,nextBeforeDetails:!!(next&&details&&(next.compareDocumentPosition(details)&Node.DOCUMENT_POSITION_FOLLOWING)),answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.match(locationReview.summary,/옆[\s\S]*すぐ隣/u,'selected Japanese feedback must explain the specific beside trap');
  assert.match(locationReview.answer,/^向かい側（/u);assert.equal(locationReview.closed,true);
  assert.equal(locationReview.nextBeforeDetails,true,'Next question must precede optional location coaching');
  assert.equal(await evaluate(`document.querySelector('.malbitExampleTranslation')?.innerText`),'銀行は道の向こう側にあります。','reviewed Japanese location example must render locally');
  await evaluate(`malbitSetTheme('light')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK I location light ${width}px`,'light')}
  await setViewport(390,844);await shot('00bm-shorts-topik1-location-wrong-light.png');
  await evaluate(`malbitSetTheme('dark');const details=document.querySelector('.shortsExplanation');details.open=true;details.scrollIntoView({block:'start',behavior:'auto'})`);await sleep(100);
  assert.match(await evaluate(`document.querySelector('.shortsExplanation')?.innerText`),/【正解の根拠】[\s\S]*【選択肢の比較】[\s\S]*【再利用できる解き方】/u);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK I location expanded dark ${width}px`,'dark')}
  await setViewport(390,844);await shot('00bn-shorts-topik1-location-full-dark.png');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsFeedbackSummary');
  const locationRestored=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['1'];return{cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder,locked:state.locked,summary:document.querySelector('.shortsFeedbackSummary')?.innerText,answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.equal(locationRestored.cardId,locationWord.id,'reviewed location ID must survive reload');
  assert.equal(locationRestored.orderId,locationWord.id,'reviewed location choice-order ID must survive reload');
  assert.deepEqual(locationRestored.choiceOrder,[2,0,3,1],'saved location choice order must survive reload');
  assert.equal(locationRestored.locked,true,'graded location state must survive reload');
  assert.match(locationRestored.summary,/옆[\s\S]*すぐ隣/u,'location selected feedback must survive reload');
  assert.match(locationRestored.answer,/^向かい側（/u,'reviewed location answer must survive reload');

  const connector=await evaluate(`(()=>{const lv=2,deck=window.HARUMAL_SHORTS_DECK(lv),index=deck.findIndex(item=>item.id==='S04-II-W-LINK-01'),item=deck[index],identity=window.MALBIT_SHORTS_CYCLE.identity(item,lv),blank={index:0,selected:null,locked:false,total:0,score:0,streak:0,recent:[],orderId:null,choiceOrder:null,cardId:null,familyId:null,recentIds:[],recentFamilies:[],cycleFamilies:[],cycle:0,isReview:false},active={...blank,index,orderId:item.id,choiceOrder:[1,3,0,2],cardId:identity.id,familyId:identity.family,recentIds:[identity.id],recentFamilies:[identity.family],cycleFamilies:[identity.family]};S.lang='ja';S.view='shorts';save();localStorage.setItem('topikQuestExamLevel','2');localStorage.setItem('topikQuestShortsV1',JSON.stringify({schema:3,activeLevel:2,levels:{1:blank,2:active},daily:{}}));return{index,id:identity.id}})()`);
  assert.equal(connector.id,'S04-II-W-LINK-01','reviewed connector card must have its explicit stable ID');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsWord');
  const connectorBefore=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['2'];return{term:document.querySelector('.shortsWord')?.textContent.trim(),labels:[...document.querySelectorAll('.shortsChoice span')].map(node=>node.textContent.trim()),cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder}})()`);
  assert.equal(connectorBefore.term,'따라서');assert.equal(connectorBefore.cardId,connector.id);assert.equal(connectorBefore.orderId,connector.id);
  assert.deepEqual(connectorBefore.choiceOrder,[1,3,0,2]);
  assert.deepEqual(connectorBefore.labels,['一方で（異なる面を対比する）','ただし（制限や条件を付け加える）','したがって（前の内容から結果を導く）','そのうえ（同じ方向の情報を付け加える）'],'fixed connector choices must keep the saved shuffle');
  await submitShortsLabel('ただし（制限や条件を付け加える）');
  const connectorReview=await evaluate(`(()=>{const summary=document.querySelector('.shortsFeedbackSummary'),details=document.querySelector('.shortsExplanation'),next=document.querySelector('.shortsAction button');return{summary:summary?.innerText,detail:details?.innerText,closed:details?!details.open:null,nextBeforeDetails:!!(next&&details&&(next.compareDocumentPosition(details)&Node.DOCUMENT_POSITION_FOLLOWING)),answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.match(connectorReview.summary,/다만[\s\S]*制限や条件/u,'selected Japanese feedback must explain the specific 다만 trap');
  assert.match(connectorReview.answer,/^したがって（/u);assert.equal(connectorReview.closed,true);
  assert.equal(connectorReview.nextBeforeDetails,true,'Next question must precede optional connector coaching');
  assert.equal(await evaluate(`document.querySelector('.malbitExampleTranslation')?.innerText`),'大雨が降りました。したがって、試合は中止になりました。','reviewed Japanese connector example must render locally');
  await evaluate(`malbitSetTheme('light')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK II connector light ${width}px`,'light')}
  await setViewport(390,844);await shot('00bg-shorts-topik2-connector-wrong-light.png');
  await evaluate(`malbitSetTheme('dark');const details=document.querySelector('.shortsExplanation');details.open=true;details.scrollIntoView({block:'start',behavior:'auto'})`);await sleep(100);
  assert.match(await evaluate(`document.querySelector('.shortsExplanation')?.innerText`),/【正解の根拠】[\s\S]*【選択肢の比較】[\s\S]*【再利用できる解き方】/u);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK II connector expanded dark ${width}px`,'dark')}
  await setViewport(390,844);await shot('00bh-shorts-topik2-connector-full-dark.png');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsFeedbackSummary');
  const connectorRestored=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['2'];return{cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder,locked:state.locked,summary:document.querySelector('.shortsFeedbackSummary')?.innerText,answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.equal(connectorRestored.cardId,connector.id,'reviewed connector ID must survive reload');
  assert.equal(connectorRestored.orderId,connector.id,'reviewed connector choice-order ID must survive reload');
  assert.deepEqual(connectorRestored.choiceOrder,[1,3,0,2],'saved connector choice order must survive reload');
  assert.equal(connectorRestored.locked,true,'graded connector state must survive reload');
  assert.match(connectorRestored.summary,/다만[\s\S]*制限や条件/u,'connector-specific Japanese feedback must survive reload');
  assert.match(connectorRestored.answer,/^したがって（/u,'reviewed connector answer must survive reload');

  const stanceAdverb=await evaluate(`(()=>{const lv=2,deck=window.HARUMAL_SHORTS_DECK(lv),index=deck.findIndex(item=>item.id==='S04-II-W-STANCE-01'),item=deck[index],identity=window.MALBIT_SHORTS_CYCLE.identity(item,lv),blank={index:0,selected:null,locked:false,total:0,score:0,streak:0,recent:[],orderId:null,choiceOrder:null,cardId:null,familyId:null,recentIds:[],recentFamilies:[],cycleFamilies:[],cycle:0,isReview:false},active={...blank,index,orderId:item.id,choiceOrder:[2,1,0,3],cardId:identity.id,familyId:identity.family,recentIds:[identity.id],recentFamilies:[identity.family],cycleFamilies:[identity.family]};S.lang='ja';S.view='shorts';save();localStorage.setItem('topikQuestExamLevel','2');localStorage.setItem('topikQuestShortsV1',JSON.stringify({schema:3,activeLevel:2,levels:{1:blank,2:active},daily:{}}));return{index,id:identity.id}})()`);
  assert.equal(stanceAdverb.id,'S04-II-W-STANCE-01','reviewed stance-adverb card must have its explicit stable ID');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsWord');
  const stanceBefore=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['2'];return{term:document.querySelector('.shortsWord')?.textContent.trim(),labels:[...document.querySelectorAll('.shortsChoice span')].map(node=>node.textContent.trim()),cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder}})()`);
  assert.equal(stanceBefore.term,'간신히');assert.equal(stanceBefore.cardId,stanceAdverb.id);assert.equal(stanceBefore.orderId,stanceAdverb.id);
  assert.deepEqual(stanceBefore.choiceOrder,[2,1,0,3]);
  assert.deepEqual(stanceBefore.labels,['どうしても（否定とともに「まったく～ない」）','いっそ（比べたうえで、よりましな方を選ぶ）','かろうじて（苦労の末、やっと）','～する余裕もなく（時間が足りず、しきれない様子）'],'fixed stance-adverb choices must keep the saved shuffle');
  await submitShortsLabel('いっそ（比べたうえで、よりましな方を選ぶ）');
  const stanceReview=await evaluate(`(()=>{const summary=document.querySelector('.shortsFeedbackSummary'),details=document.querySelector('.shortsExplanation'),next=document.querySelector('.shortsAction button');return{summary:summary?.innerText,closed:details?!details.open:null,nextBeforeDetails:!!(next&&details&&(next.compareDocumentPosition(details)&Node.DOCUMENT_POSITION_FOLLOWING)),answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.match(stanceReview.summary,/차라리[\s\S]*選択肢/u,'selected Japanese feedback must explain the alternative-choice trap');
  assert.match(stanceReview.answer,/^かろうじて（/u);assert.equal(stanceReview.closed,true);
  assert.equal(stanceReview.nextBeforeDetails,true,'Next question must precede optional stance-adverb coaching');
  assert.equal(await evaluate(`document.querySelector('.malbitExampleTranslation')?.innerText`),'終電が出る直前に、かろうじて駅に着きました。','reviewed Japanese stance-adverb example must render locally');
  await evaluate(`malbitSetTheme('light')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK II stance adverb light ${width}px`,'light')}
  await setViewport(390,844);await shot('00dc-shorts-topik2-stance-adverb-wrong-light.png');
  await evaluate(`malbitSetTheme('dark');const details=document.querySelector('.shortsExplanation');details.open=true;details.scrollIntoView({block:'start',behavior:'auto'})`);await sleep(100);
  assert.match(await evaluate(`document.querySelector('.shortsExplanation')?.innerText`),/【正解の根拠】[\s\S]*【選択肢の比較】[\s\S]*【再利用できる解き方】/u);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK II stance adverb expanded dark ${width}px`,'dark')}
  await setViewport(390,844);await shot('00dd-shorts-topik2-stance-adverb-full-dark.png');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsFeedbackSummary');
  const stanceRestored=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['2'];return{cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder,locked:state.locked,summary:document.querySelector('.shortsFeedbackSummary')?.innerText,answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.equal(stanceRestored.cardId,stanceAdverb.id,'reviewed stance-adverb ID must survive reload');
  assert.equal(stanceRestored.orderId,stanceAdverb.id,'reviewed stance-adverb choice-order ID must survive reload');
  assert.deepEqual(stanceRestored.choiceOrder,[2,1,0,3],'saved stance-adverb choice order must survive reload');
  assert.equal(stanceRestored.locked,true,'graded stance-adverb state must survive reload');
  assert.match(stanceRestored.summary,/차라리[\s\S]*選択肢/u,'stance-adverb selected feedback must survive reload');
  assert.match(stanceRestored.answer,/^かろうじて（/u,'reviewed stance-adverb answer must survive reload');

  const wearingAction=await evaluate(`(()=>{const lv=1,deck=window.HARUMAL_SHORTS_DECK(lv),index=deck.findIndex(item=>item.id==='S04-I-W-WEAR-01'),item=deck[index],identity=window.MALBIT_SHORTS_CYCLE.identity(item,lv),blank={index:0,selected:null,locked:false,total:0,score:0,streak:0,recent:[],orderId:null,choiceOrder:null,cardId:null,familyId:null,recentIds:[],recentFamilies:[],cycleFamilies:[],cycle:0,isReview:false},active={...blank,index,orderId:item.id,choiceOrder:[2,1,0,3],cardId:identity.id,familyId:identity.family,recentIds:[identity.id],recentFamilies:[identity.family],cycleFamilies:[identity.family]};S.lang='ja';S.view='shorts';save();localStorage.setItem('topikQuestExamLevel','1');localStorage.setItem('topikQuestShortsV1',JSON.stringify({schema:3,activeLevel:1,levels:{1:active,2:blank},daily:{}}));return{index,id:identity.id}})()`);
  assert.equal(wearingAction.id,'S04-I-W-WEAR-01','reviewed wearing-action card must have its explicit stable ID');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsWord');
  const wearingBefore=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['1'];return{term:document.querySelector('.shortsWord')?.textContent.trim(),labels:[...document.querySelectorAll('.shortsChoice span')].map(node=>node.textContent.trim()),cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder}})()`);
  assert.equal(wearingBefore.term,'입다');assert.equal(wearingBefore.cardId,wearingAction.id);assert.equal(wearingBefore.orderId,wearingAction.id);
  assert.deepEqual(wearingBefore.choiceOrder,[2,1,0,3]);
  assert.deepEqual(wearingBefore.labels,['かぶる（帽子などを頭につける）','履く（靴や靴下を身につける）','着る（服を身につける）','はめる（手袋などを手につける）'],'fixed wearing-action choices must keep the saved shuffle');
  await submitShortsLabel('履く（靴や靴下を身につける）');
  const wearingReview=await evaluate(`(()=>{const summary=document.querySelector('.shortsFeedbackSummary'),details=document.querySelector('.shortsExplanation'),next=document.querySelector('.shortsAction button');return{summary:summary?.innerText,closed:details?!details.open:null,nextBeforeDetails:!!(next&&details&&(next.compareDocumentPosition(details)&Node.DOCUMENT_POSITION_FOLLOWING)),answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.match(wearingReview.summary,/신다[\s\S]*靴や靴下/u,'selected Japanese feedback must explain the footwear trap');
  assert.match(wearingReview.answer,/^着る（/u);assert.equal(wearingReview.closed,true);
  assert.equal(wearingReview.nextBeforeDetails,true,'Next question must precede optional wearing-action coaching');
  assert.equal(await evaluate(`document.querySelector('.malbitExampleTranslation')?.innerText`),'寒かったので、厚いコートを着ました。','reviewed Japanese wearing-action example must render locally');
  await evaluate(`malbitSetTheme('light')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK I wearing action light ${width}px`,'light')}
  await setViewport(390,844);await shot('00de-shorts-topik1-wearing-action-wrong-light.png');
  await evaluate(`malbitSetTheme('dark');const details=document.querySelector('.shortsExplanation');details.open=true;details.scrollIntoView({block:'start',behavior:'auto'})`);await sleep(100);
  assert.match(await evaluate(`document.querySelector('.shortsExplanation')?.innerText`),/【正解の根拠】[\s\S]*【選択肢の比較】[\s\S]*【再利用できる解き方】/u);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK I wearing action expanded dark ${width}px`,'dark')}
  await setViewport(390,844);await shot('00df-shorts-topik1-wearing-action-full-dark.png');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsFeedbackSummary');
  const wearingRestored=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['1'];return{cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder,locked:state.locked,summary:document.querySelector('.shortsFeedbackSummary')?.innerText,answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.equal(wearingRestored.cardId,wearingAction.id,'reviewed wearing-action ID must survive reload');
  assert.equal(wearingRestored.orderId,wearingAction.id,'reviewed wearing-action choice-order ID must survive reload');
  assert.deepEqual(wearingRestored.choiceOrder,[2,1,0,3],'saved wearing-action choice order must survive reload');
  assert.equal(wearingRestored.locked,true,'graded wearing-action state must survive reload');
  assert.match(wearingRestored.summary,/신다[\s\S]*靴や靴下/u,'wearing-action selected feedback must survive reload');
  assert.match(wearingRestored.answer,/^着る（/u,'reviewed wearing-action answer must survive reload');

  const transitAction=await evaluate(`(()=>{const lv=1,deck=window.HARUMAL_SHORTS_DECK(lv),index=deck.findIndex(item=>item.id==='S04-I-W-TRANSIT-01'),item=deck[index],identity=window.MALBIT_SHORTS_CYCLE.identity(item,lv),blank={index:0,selected:null,locked:false,total:0,score:0,streak:0,recent:[],orderId:null,choiceOrder:null,cardId:null,familyId:null,recentIds:[],recentFamilies:[],cycleFamilies:[],cycle:0,isReview:false},active={...blank,index,orderId:item.id,choiceOrder:[2,1,0,3],cardId:identity.id,familyId:identity.family,recentIds:[identity.id],recentFamilies:[identity.family],cycleFamilies:[identity.family]};S.lang='ja';S.view='shorts';save();localStorage.setItem('topikQuestExamLevel','1');localStorage.setItem('topikQuestShortsV1',JSON.stringify({schema:3,activeLevel:1,levels:{1:active,2:blank},daily:{}}));return{index,id:identity.id}})()`);
  assert.equal(transitAction.id,'S04-I-W-TRANSIT-01','reviewed transit-action card must have its explicit stable ID');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsWord');
  const transitBefore=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['1'];return{term:document.querySelector('.shortsWord')?.textContent.trim(),labels:[...document.querySelectorAll('.shortsChoice span')].map(node=>node.textContent.trim()),cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder}})()`);
  assert.equal(transitBefore.term,'타다');assert.equal(transitBefore.cardId,transitAction.id);assert.equal(transitBefore.orderId,transitAction.id);
  assert.deepEqual(transitBefore.choiceOrder,[2,1,0,3]);
  assert.deepEqual(transitBefore.labels,['乗り換える（別の路線や乗り物に移る）','降りる（乗り物から出る）','乗る（乗り物に乗り込む）','渡る（道や川などの向こう側へ行く）'],'fixed transit-action choices must keep the saved shuffle');
  await submitShortsLabel('降りる（乗り物から出る）');
  const transitReview=await evaluate(`(()=>{const summary=document.querySelector('.shortsFeedbackSummary'),details=document.querySelector('.shortsExplanation'),next=document.querySelector('.shortsAction button');return{summary:summary?.innerText,closed:details?!details.open:null,nextBeforeDetails:!!(next&&details&&(next.compareDocumentPosition(details)&Node.DOCUMENT_POSITION_FOLLOWING)),answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.match(transitReview.summary,/내리다[\s\S]*乗っていた/u,'selected Japanese feedback must explain the getting-off trap');
  assert.match(transitReview.answer,/^乗る（/u);assert.equal(transitReview.closed,true);
  assert.equal(transitReview.nextBeforeDetails,true,'Next question must precede optional transit-action coaching');
  assert.equal(await evaluate(`document.querySelector('.malbitExampleTranslation')?.innerText`),'家の前の停留所でバスに乗りました。','reviewed Japanese transit-action example must render locally');
  await evaluate(`malbitSetTheme('light')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK I transit action light ${width}px`,'light')}
  await setViewport(390,844);await shot('00di-shorts-topik1-transit-action-wrong-light.png');
  await evaluate(`malbitSetTheme('dark');const details=document.querySelector('.shortsExplanation');details.open=true;details.scrollIntoView({block:'start',behavior:'auto'})`);await sleep(100);
  assert.match(await evaluate(`document.querySelector('.shortsExplanation')?.innerText`),/【正解の根拠】[\s\S]*【選択肢の比較】[\s\S]*【再利用できる解き方】/u);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK I transit action expanded dark ${width}px`,'dark')}
  await setViewport(390,844);await shot('00dj-shorts-topik1-transit-action-full-dark.png');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsFeedbackSummary');
  const transitRestored=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['1'];return{cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder,locked:state.locked,summary:document.querySelector('.shortsFeedbackSummary')?.innerText,answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.equal(transitRestored.cardId,transitAction.id,'reviewed transit-action ID must survive reload');
  assert.equal(transitRestored.orderId,transitAction.id,'reviewed transit-action choice-order ID must survive reload');
  assert.deepEqual(transitRestored.choiceOrder,[2,1,0,3],'saved transit-action choice order must survive reload');
  assert.equal(transitRestored.locked,true,'graded transit-action state must survive reload');
  assert.match(transitRestored.summary,/내리다[\s\S]*乗っていた/u,'transit-action selected feedback must survive reload');
  assert.match(transitRestored.answer,/^乗る（/u,'reviewed transit-action answer must survive reload');

  const changeAdverb=await evaluate(`(()=>{const lv=2,deck=window.HARUMAL_SHORTS_DECK(lv),index=deck.findIndex(item=>item.id==='S04-II-W-CHANGE-01'),item=deck[index],identity=window.MALBIT_SHORTS_CYCLE.identity(item,lv),blank={index:0,selected:null,locked:false,total:0,score:0,streak:0,recent:[],orderId:null,choiceOrder:null,cardId:null,familyId:null,recentIds:[],recentFamilies:[],cycleFamilies:[],cycle:0,isReview:false},active={...blank,index,orderId:item.id,choiceOrder:[2,1,0,3],cardId:identity.id,familyId:identity.family,recentIds:[identity.id],recentFamilies:[identity.family],cycleFamilies:[identity.family]};S.lang='ja';S.view='shorts';save();localStorage.setItem('topikQuestExamLevel','2');localStorage.setItem('topikQuestShortsV1',JSON.stringify({schema:3,activeLevel:2,levels:{1:blank,2:active},daily:{}}));return{index,id:identity.id}})()`);
  assert.equal(changeAdverb.id,'S04-II-W-CHANGE-01','reviewed change-adverb card must have its explicit stable ID');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsWord');
  const changeBefore=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['2'];return{term:document.querySelector('.shortsWord')?.textContent.trim(),labels:[...document.querySelectorAll('.shortsChoice span')].map(node=>node.textContent.trim()),cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder}})()`);
  assert.equal(changeBefore.term,'점차');assert.equal(changeBefore.cardId,changeAdverb.id);assert.equal(changeBefore.orderId,changeAdverb.id);
  assert.deepEqual(changeBefore.choiceOrder,[2,1,0,3]);
  assert.deepEqual(changeBefore.labels,['継続的に（途切れずに続けて）','一時的に（短い間だけ）','徐々に（時間とともに少しずつ変わる様子）','急激に（短い時間で大きく変わる様子）'],'fixed change-adverb choices must keep the saved shuffle');
  await submitShortsLabel('一時的に（短い間だけ）');
  const changeReview=await evaluate(`(()=>{const summary=document.querySelector('.shortsFeedbackSummary'),details=document.querySelector('.shortsExplanation'),next=document.querySelector('.shortsAction button');return{summary:summary?.innerText,closed:details?!details.open:null,nextBeforeDetails:!!(next&&details&&(next.compareDocumentPosition(details)&Node.DOCUMENT_POSITION_FOLLOWING)),answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.match(changeReview.summary,/일시적으로[\s\S]*短い期間/u,'selected Japanese feedback must explain the temporary-change trap');
  assert.match(changeReview.answer,/^徐々に（/u);assert.equal(changeReview.closed,true);
  assert.equal(changeReview.nextBeforeDetails,true,'Next question must precede optional change-adverb coaching');
  assert.equal(await evaluate(`document.querySelector('.malbitExampleTranslation')?.innerText`),'最初は少なかったものの、利用者が次第に増えています。','reviewed Japanese change-adverb example must render locally');
  await evaluate(`malbitSetTheme('light')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK II change adverb light ${width}px`,'light')}
  await setViewport(390,844);await shot('00dk-shorts-topik2-change-adverb-wrong-light.png');
  await evaluate(`malbitSetTheme('dark');const details=document.querySelector('.shortsExplanation');details.open=true;details.scrollIntoView({block:'start',behavior:'auto'})`);await sleep(100);
  assert.match(await evaluate(`document.querySelector('.shortsExplanation')?.innerText`),/【正解の根拠】[\s\S]*【選択肢の比較】[\s\S]*【再利用できる解き方】/u);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK II change adverb expanded dark ${width}px`,'dark')}
  await setViewport(390,844);await shot('00dl-shorts-topik2-change-adverb-full-dark.png');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsFeedbackSummary');
  const changeRestored=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['2'];return{cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder,locked:state.locked,summary:document.querySelector('.shortsFeedbackSummary')?.innerText,answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.equal(changeRestored.cardId,changeAdverb.id,'reviewed change-adverb ID must survive reload');
  assert.equal(changeRestored.orderId,changeAdverb.id,'reviewed change-adverb choice-order ID must survive reload');
  assert.deepEqual(changeRestored.choiceOrder,[2,1,0,3],'saved change-adverb choice order must survive reload');
  assert.equal(changeRestored.locked,true,'graded change-adverb state must survive reload');
  assert.match(changeRestored.summary,/일시적으로[\s\S]*短い期間/u,'change-adverb selected feedback must survive reload');
  assert.match(changeRestored.answer,/^徐々に（/u,'reviewed change-adverb answer must survive reload');

  const analysisNoun=await evaluate(`(()=>{const lv=2,deck=window.HARUMAL_SHORTS_DECK(lv),index=deck.findIndex(item=>item.id==='S04-II-W-ANALYSIS-01'),item=deck[index],identity=window.MALBIT_SHORTS_CYCLE.identity(item,lv),blank={index:0,selected:null,locked:false,total:0,score:0,streak:0,recent:[],orderId:null,choiceOrder:null,cardId:null,familyId:null,recentIds:[],recentFamilies:[],cycleFamilies:[],cycle:0,isReview:false},active={...blank,index,orderId:item.id,choiceOrder:[2,1,0,3],cardId:identity.id,familyId:identity.family,recentIds:[identity.id],recentFamilies:[identity.family],cycleFamilies:[identity.family]};S.lang='ja';S.view='shorts';save();localStorage.setItem('topikQuestExamLevel','2');localStorage.setItem('topikQuestShortsV1',JSON.stringify({schema:3,activeLevel:2,levels:{1:blank,2:active},daily:{}}));return{index,id:identity.id}})()`);
  assert.equal(analysisNoun.id,'S04-II-W-ANALYSIS-01','reviewed analysis-noun card must have its explicit stable ID');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsWord');
  const analysisBefore=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['2'];return{term:document.querySelector('.shortsWord')?.textContent.trim(),labels:[...document.querySelectorAll('.shortsChoice span')].map(node=>node.textContent.trim()),cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder}})()`);
  assert.equal(analysisBefore.term,'경향');assert.equal(analysisBefore.cardId,analysisNoun.id);assert.equal(analysisBefore.orderId,analysisNoun.id);
  assert.deepEqual(analysisBefore.choiceOrder,[2,1,0,3]);
  assert.deepEqual(analysisBefore.labels,['現象（実際に観察される出来事や状態）','要因（結果に影響を与える原因や要素）','傾向（多くの事例に共通する方向性）','見通し（今後どうなるかについての予想）'],'fixed analysis-noun choices must keep the saved shuffle');
  await submitShortsLabel('要因（結果に影響を与える原因や要素）');
  const analysisReview=await evaluate(`(()=>{const summary=document.querySelector('.shortsFeedbackSummary'),details=document.querySelector('.shortsExplanation'),next=document.querySelector('.shortsAction button');return{summary:summary?.innerText,closed:details?!details.open:null,nextBeforeDetails:!!(next&&details&&(next.compareDocumentPosition(details)&Node.DOCUMENT_POSITION_FOLLOWING)),answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.match(analysisReview.summary,/요인[\s\S]*結果/u,'selected Japanese feedback must explain the factor trap');
  assert.match(analysisReview.answer,/^傾向（/u);assert.equal(analysisReview.closed,true);
  assert.equal(analysisReview.nextBeforeDetails,true,'Next question must precede optional analysis-noun coaching');
  assert.equal(await evaluate(`document.querySelector('.malbitExampleTranslation')?.innerText`),'最近はオンライン授業を選ぶ学生が増える傾向にあります。','reviewed Japanese analysis-noun example must render locally');
  await evaluate(`malbitSetTheme('light')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK II analysis noun light ${width}px`,'light')}
  await setViewport(390,844);await shot('00do-shorts-topik2-analysis-noun-wrong-light.png');
  await evaluate(`malbitSetTheme('dark');const details=document.querySelector('.shortsExplanation');details.open=true;details.scrollIntoView({block:'start',behavior:'auto'})`);await sleep(100);
  assert.match(await evaluate(`document.querySelector('.shortsExplanation')?.innerText`),/【正解の根拠】[\s\S]*【選択肢の比較】[\s\S]*【再利用できる解き方】/u);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK II analysis noun expanded dark ${width}px`,'dark')}
  await setViewport(390,844);await shot('00dp-shorts-topik2-analysis-noun-full-dark.png');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsFeedbackSummary');
  const analysisRestored=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['2'];return{cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder,locked:state.locked,summary:document.querySelector('.shortsFeedbackSummary')?.innerText,answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.equal(analysisRestored.cardId,analysisNoun.id,'reviewed analysis-noun ID must survive reload');
  assert.equal(analysisRestored.orderId,analysisNoun.id,'reviewed analysis-noun choice-order ID must survive reload');
  assert.deepEqual(analysisRestored.choiceOrder,[2,1,0,3],'saved analysis-noun choice order must survive reload');
  assert.equal(analysisRestored.locked,true,'graded analysis-noun state must survive reload');
  assert.match(analysisRestored.summary,/요인[\s\S]*結果/u,'analysis-noun selected feedback must survive reload');
  assert.match(analysisRestored.answer,/^傾向（/u,'reviewed analysis-noun answer must survive reload');

  const argumentNoun=await evaluate(`(()=>{const lv=2,deck=window.HARUMAL_SHORTS_DECK(lv),index=deck.findIndex(item=>item.id==='S04-II-W-ARGUMENT-01'),item=deck[index],identity=window.MALBIT_SHORTS_CYCLE.identity(item,lv),blank={index:0,selected:null,locked:false,total:0,score:0,streak:0,recent:[],orderId:null,choiceOrder:null,cardId:null,familyId:null,recentIds:[],recentFamilies:[],cycleFamilies:[],cycle:0,isReview:false},active={...blank,index,orderId:item.id,choiceOrder:[2,1,0,3],cardId:identity.id,familyId:identity.family,recentIds:[identity.id],recentFamilies:[identity.family],cycleFamilies:[identity.family]};S.lang='ja';S.view='shorts';save();localStorage.setItem('topikQuestExamLevel','2');localStorage.setItem('topikQuestShortsV1',JSON.stringify({schema:3,activeLevel:2,levels:{1:blank,2:active},daily:{}}));return{index,id:identity.id}})()`);
  assert.equal(argumentNoun.id,'S04-II-W-ARGUMENT-01','reviewed argument-noun card must have its explicit stable ID');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsWord');
  const argumentBefore=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['2'];return{term:document.querySelector('.shortsWord')?.textContent.trim(),labels:[...document.querySelectorAll('.shortsChoice span')].map(node=>node.textContent.trim()),cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder}})()`);
  assert.equal(argumentBefore.term,'주장');assert.equal(argumentBefore.cardId,argumentNoun.id);assert.equal(argumentBefore.orderId,argumentNoun.id);
  assert.deepEqual(argumentBefore.choiceOrder,[2,1,0,3]);
  assert.deepEqual(argumentBefore.labels,['反論（相手の主張の誤りを指摘すること）','根拠（主張や判断を裏づける資料や理由）','主張（自分の考えや意見を述べること）','結論（検討や議論を経て下した判断）'],'fixed argument-noun choices must keep the saved shuffle');
  await submitShortsLabel('根拠（主張や判断を裏づける資料や理由）');
  const argumentReview=await evaluate(`(()=>{const summary=document.querySelector('.shortsFeedbackSummary'),details=document.querySelector('.shortsExplanation'),next=document.querySelector('.shortsAction button');return{summary:summary?.innerText,closed:details?!details.open:null,nextBeforeDetails:!!(next&&details&&(next.compareDocumentPosition(details)&Node.DOCUMENT_POSITION_FOLLOWING)),answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.match(argumentReview.summary,/근거[\s\S]*裏づける/u,'selected Japanese feedback must explain the evidence trap');
  assert.match(argumentReview.answer,/^主張（/u);assert.equal(argumentReview.closed,true);
  assert.equal(argumentReview.nextBeforeDetails,true,'Next question must precede optional argument-noun coaching');
  assert.equal(await evaluate(`document.querySelector('.malbitExampleTranslation')?.innerText`),'専門家たちは、子ども保護区域の制限速度を維持すべきだと主張しました。','reviewed Japanese argument-noun example must render locally');
  for(const theme of ['light','dark']){
    await evaluate(`malbitSetTheme(${JSON.stringify(theme)})`);await sleep(100);
    for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK II argument noun wrong ${theme} ${width}px`,theme)}
  }
  await evaluate(`malbitSetTheme('light')`);await sleep(100);await setViewport(390,844);await shot('00ds-shorts-topik2-argument-noun-wrong-light.png');
  await evaluate(`const details=document.querySelector('.shortsExplanation');details.open=true;details.scrollIntoView({block:'start',behavior:'auto'})`);await sleep(100);
  assert.match(await evaluate(`document.querySelector('.shortsExplanation')?.innerText`),/【正解の根拠】[\s\S]*【選択肢の比較】[\s\S]*【再利用できる解き方】/u);
  for(const theme of ['light','dark']){
    await evaluate(`malbitSetTheme(${JSON.stringify(theme)})`);await sleep(100);
    assert.equal(await evaluate(`(()=>{const details=document.querySelector('.shortsExplanation');details.open=true;return details.open})()`),true,`S04 TOPIK II argument noun details must stay open in ${theme}`);
    for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK II argument noun expanded ${theme} ${width}px`,theme)}
  }
  await evaluate(`(()=>{malbitSetTheme('dark');const details=document.querySelector('.shortsExplanation');details.open=true;details.scrollIntoView({block:'start',behavior:'auto'})})()`);await sleep(100);await setViewport(390,844);
  assert.equal(await evaluate(`document.querySelector('.shortsExplanation')?.open`),true,'argument-noun evidence screenshot must keep detailed coaching open');
  await shot('00dt-shorts-topik2-argument-noun-full-dark.png');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsFeedbackSummary');
  const argumentRestored=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['2'];return{cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder,locked:state.locked,summary:document.querySelector('.shortsFeedbackSummary')?.innerText,answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.equal(argumentRestored.cardId,argumentNoun.id,'reviewed argument-noun ID must survive reload');
  assert.equal(argumentRestored.orderId,argumentNoun.id,'reviewed argument-noun choice-order ID must survive reload');
  assert.deepEqual(argumentRestored.choiceOrder,[2,1,0,3],'saved argument-noun choice order must survive reload');
  assert.equal(argumentRestored.locked,true,'graded argument-noun state must survive reload');
  assert.match(argumentRestored.summary,/근거[\s\S]*裏づける/u,'argument-noun selected feedback must survive reload');
  assert.match(argumentRestored.answer,/^主張（/u,'reviewed argument-noun answer must survive reload');

  const policyReviewNoun=await evaluate(`(()=>{const lv=2,deck=window.HARUMAL_SHORTS_DECK(lv),index=deck.findIndex(item=>item.id==='S04-II-W-POLICY-01'),item=deck[index],identity=window.MALBIT_SHORTS_CYCLE.identity(item,lv),blank={index:0,selected:null,locked:false,total:0,score:0,streak:0,recent:[],orderId:null,choiceOrder:null,cardId:null,familyId:null,recentIds:[],recentFamilies:[],cycleFamilies:[],cycle:0,isReview:false},active={...blank,index,orderId:item.id,choiceOrder:[2,1,0,3],cardId:identity.id,familyId:identity.family,recentIds:[identity.id],recentFamilies:[identity.family],cycleFamilies:[identity.family]};S.lang='ja';S.view='shorts';save();localStorage.setItem('topikQuestExamLevel','2');localStorage.setItem('topikQuestShortsV1',JSON.stringify({schema:3,activeLevel:2,levels:{1:blank,2:active},daily:{}}));return{index,id:identity.id}})()`);
  assert.equal(policyReviewNoun.id,'S04-II-W-POLICY-01','reviewed policy-review card must have its explicit stable ID');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsWord');
  const policyBefore=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['2'];return{term:document.querySelector('.shortsWord')?.textContent.trim(),labels:[...document.querySelectorAll('.shortsChoice span')].map(node=>node.textContent.trim()),cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder}})()`);
  assert.equal(policyBefore.term,'대책');assert.equal(policyBefore.cardId,policyReviewNoun.id);assert.equal(policyBefore.orderId,policyReviewNoun.id);
  assert.deepEqual(policyBefore.choiceOrder,[2,1,0,3]);
  assert.deepEqual(policyBefore.labels,['限界（それ以上には進めない範囲や制約）','効果（行動や政策によって生じる結果）','対策（問題を解決・軽減するための方法や行動）','課題（これから解決・達成すべきこと）'],'fixed policy-review choices must keep the saved shuffle');
  await submitShortsLabel('効果（行動や政策によって生じる結果）');
  const policyReview=await evaluate(`(()=>{const summary=document.querySelector('.shortsFeedbackSummary'),details=document.querySelector('.shortsExplanation'),next=document.querySelector('.shortsAction button');return{summary:summary?.innerText,closed:details?!details.open:null,nextBeforeDetails:!!(next&&details&&(next.compareDocumentPosition(details)&Node.DOCUMENT_POSITION_FOLLOWING)),answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.match(policyReview.summary,/효과[\s\S]*実行した後/u,'selected Japanese feedback must explain the effect trap');
  assert.match(policyReview.answer,/^対策（/u);assert.equal(policyReview.closed,true);
  assert.equal(policyReview.nextBeforeDetails,true,'Next question must precede optional policy-review coaching');
  assert.equal(await evaluate(`document.querySelector('.malbitExampleTranslation')?.innerText`),'市は微細粉じんを減らす対策として、バスの運行を増やしました。','reviewed Japanese policy-review example must render locally');
  for(const theme of ['light','dark']){
    await evaluate(`malbitSetTheme(${JSON.stringify(theme)})`);await sleep(100);
    for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK II policy review wrong ${theme} ${width}px`,theme)}
  }
  await evaluate(`malbitSetTheme('light')`);await sleep(100);await setViewport(390,844);await shot('00dw-shorts-topik2-policy-review-wrong-light.png');
  await evaluate(`const details=document.querySelector('.shortsExplanation');details.open=true;details.scrollIntoView({block:'start',behavior:'auto'})`);await sleep(100);
  assert.match(await evaluate(`document.querySelector('.shortsExplanation')?.innerText`),/【正解の根拠】[\s\S]*【選択肢の比較】[\s\S]*【再利用できる解き方】/u);
  for(const theme of ['light','dark']){
    await evaluate(`malbitSetTheme(${JSON.stringify(theme)})`);await sleep(100);
    assert.equal(await evaluate(`(()=>{const details=document.querySelector('.shortsExplanation');details.open=true;return details.open})()`),true,`S04 TOPIK II policy review details must stay open in ${theme}`);
    for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK II policy review expanded ${theme} ${width}px`,theme)}
  }
  await evaluate(`(()=>{malbitSetTheme('dark');const details=document.querySelector('.shortsExplanation');details.open=true;details.scrollIntoView({block:'start',behavior:'auto'})})()`);await sleep(100);await setViewport(390,844);
  assert.equal(await evaluate(`document.querySelector('.shortsExplanation')?.open`),true,'policy-review evidence screenshot must keep detailed coaching open');
  await shot('00dx-shorts-topik2-policy-review-full-dark.png');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsFeedbackSummary');
  const policyRestored=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['2'];return{cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder,locked:state.locked,summary:document.querySelector('.shortsFeedbackSummary')?.innerText,answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.equal(policyRestored.cardId,policyReviewNoun.id,'reviewed policy-review ID must survive reload');
  assert.equal(policyRestored.orderId,policyReviewNoun.id,'reviewed policy-review choice-order ID must survive reload');
  assert.deepEqual(policyRestored.choiceOrder,[2,1,0,3],'saved policy-review choice order must survive reload');
  assert.equal(policyRestored.locked,true,'graded policy-review state must survive reload');
  assert.match(policyRestored.summary,/효과[\s\S]*実行した後/u,'policy-review selected feedback must survive reload');
  assert.match(policyRestored.answer,/^対策（/u,'reviewed policy-review answer must survive reload');

  const scaleStateNoun=await evaluate(`(()=>{const lv=2,deck=window.HARUMAL_SHORTS_DECK(lv),index=deck.findIndex(item=>item.id==='S04-II-W-SCALE-01'),item=deck[index],identity=window.MALBIT_SHORTS_CYCLE.identity(item,lv),blank={index:0,selected:null,locked:false,total:0,score:0,streak:0,recent:[],orderId:null,choiceOrder:null,cardId:null,familyId:null,recentIds:[],recentFamilies:[],cycleFamilies:[],cycle:0,isReview:false},active={...blank,index,orderId:item.id,choiceOrder:[2,1,0,3],cardId:identity.id,familyId:identity.family,recentIds:[identity.id],recentFamilies:[identity.family],cycleFamilies:[identity.family]};S.lang='ja';S.view='shorts';save();localStorage.setItem('topikQuestExamLevel','2');localStorage.setItem('topikQuestShortsV1',JSON.stringify({schema:3,activeLevel:2,levels:{1:blank,2:active},daily:{}}));return{index,id:identity.id}})()`);
  assert.equal(scaleStateNoun.id,'S04-II-W-SCALE-01','reviewed scale-state card must have its explicit stable ID');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsWord');
  const scaleBefore=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['2'];return{term:document.querySelector('.shortsWord')?.textContent.trim(),labels:[...document.querySelectorAll('.shortsChoice span')].map(node=>node.textContent.trim()),cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder}})()`);
  assert.equal(scaleBefore.term,'확대');assert.equal(scaleBefore.cardId,scaleStateNoun.id);assert.equal(scaleBefore.orderId,scaleStateNoun.id);
  assert.deepEqual(scaleBefore.choiceOrder,[2,1,0,3]);
  assert.deepEqual(scaleBefore.labels,['維持（今の状態や水準を保つこと）','縮小（規模や範囲を小さくすること）','拡大（規模や範囲を大きくすること）','中断（続けていたことを途中でやめること）'],'fixed scale-state choices must keep the saved shuffle');
  await submitShortsLabel('縮小（規模や範囲を小さくすること）');
  const scaleReview=await evaluate(`(()=>{const summary=document.querySelector('.shortsFeedbackSummary'),details=document.querySelector('.shortsExplanation'),next=document.querySelector('.shortsAction button');return{summary:summary?.innerText,closed:details?!details.open:null,nextBeforeDetails:!!(next&&details&&(next.compareDocumentPosition(details)&Node.DOCUMENT_POSITION_FOLLOWING)),answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.match(scaleReview.summary,/축소[\s\S]*今より小さく/u,'selected Japanese feedback must explain the reduction trap');
  assert.match(scaleReview.answer,/^拡大（/u);assert.equal(scaleReview.closed,true);
  assert.equal(scaleReview.nextBeforeDetails,true,'Next question must precede optional scale-state coaching');
  assert.equal(await evaluate(`document.querySelector('.malbitExampleTranslation')?.innerText`),'市は増加する介護需要に合わせて、支援対象を拡大しました。','reviewed Japanese scale-state example must render locally');
  for(const theme of ['light','dark']){
    await evaluate(`malbitSetTheme(${JSON.stringify(theme)})`);await sleep(100);
    for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK II scale state wrong ${theme} ${width}px`,theme)}
  }
  await evaluate(`malbitSetTheme('light')`);await sleep(100);await setViewport(390,844);await shot('00e0-shorts-topik2-scale-state-wrong-light.png');
  await evaluate(`const details=document.querySelector('.shortsExplanation');details.open=true;details.scrollIntoView({block:'start',behavior:'auto'})`);await sleep(100);
  assert.match(await evaluate(`document.querySelector('.shortsExplanation')?.innerText`),/【正解の根拠】[\s\S]*【選択肢の比較】[\s\S]*【再利用できる解き方】/u);
  for(const theme of ['light','dark']){
    await evaluate(`malbitSetTheme(${JSON.stringify(theme)})`);await sleep(100);
    assert.equal(await evaluate(`(()=>{const details=document.querySelector('.shortsExplanation');details.open=true;return details.open})()`),true,`S04 TOPIK II scale-state details must stay open in ${theme}`);
    for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK II scale state expanded ${theme} ${width}px`,theme)}
  }
  await evaluate(`(()=>{malbitSetTheme('dark');const details=document.querySelector('.shortsExplanation');details.open=true;details.scrollIntoView({block:'start',behavior:'auto'})})()`);await sleep(100);await setViewport(390,844);
  assert.equal(await evaluate(`document.querySelector('.shortsExplanation')?.open`),true,'scale-state evidence screenshot must keep detailed coaching open');
  await shot('00e1-shorts-topik2-scale-state-full-dark.png');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsFeedbackSummary');
  const scaleRestored=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['2'];return{cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder,locked:state.locked,summary:document.querySelector('.shortsFeedbackSummary')?.innerText,answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.equal(scaleRestored.cardId,scaleStateNoun.id,'reviewed scale-state ID must survive reload');
  assert.equal(scaleRestored.orderId,scaleStateNoun.id,'reviewed scale-state choice-order ID must survive reload');
  assert.deepEqual(scaleRestored.choiceOrder,[2,1,0,3],'saved scale-state choice order must survive reload');
  assert.equal(scaleRestored.locked,true,'graded scale-state state must survive reload');
  assert.match(scaleRestored.summary,/축소[\s\S]*今より小さく/u,'scale-state selected feedback must survive reload');
  assert.match(scaleRestored.answer,/^拡大（/u,'reviewed scale-state answer must survive reload');

  const interruptionNoun=await evaluate(`(()=>{const lv=2,deck=window.HARUMAL_SHORTS_DECK(lv),index=deck.findIndex(item=>item.id==='S04-II-W-SCALE-04'),item=deck[index],identity=window.MALBIT_SHORTS_CYCLE.identity(item,lv),blank={index:0,selected:null,locked:false,total:0,score:0,streak:0,recent:[],orderId:null,choiceOrder:null,cardId:null,familyId:null,recentIds:[],recentFamilies:[],cycleFamilies:[],cycle:0,isReview:false},active={...blank,index,orderId:item.id,choiceOrder:[2,1,0,3],cardId:identity.id,familyId:identity.family,recentIds:[identity.id],recentFamilies:[identity.family],cycleFamilies:[identity.family]};S.lang='ja';S.view='shorts';save();localStorage.setItem('topikQuestExamLevel','2');localStorage.setItem('topikQuestShortsV1',JSON.stringify({schema:3,activeLevel:2,levels:{1:blank,2:active},daily:{}}));return{index,id:identity.id}})()`);
  assert.equal(interruptionNoun.id,'S04-II-W-SCALE-04');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsWord');
  assert.equal(await evaluate(`document.querySelector('.shortsWord').textContent.trim()`),'중단');
  await submitShortsLabel('中断（続けていたことを途中でやめること）');
  const interruptionReview=await evaluate(`({summary:document.querySelector('.shortsFeedbackSummary').innerText,detail:document.querySelector('.shortsExplanation').textContent})`);
  assert.doesNotMatch(interruptionReview.summary,/雨|屋外/,'a bare term question must not invent a rain/event premise');
  assert.match(interruptionReview.summary,/途中|続け/u,'immediate feedback explains the shown term');
  assert.match(interruptionReview.detail,/【例文での使い方】/u,'the separate example is explicitly labelled');
  for(const theme of ['light','dark']){
    await evaluate(`malbitSetTheme('${theme}');document.querySelector('.shortsExplanation').open=false;scrollTo(0,0)`);await setViewport(390,844);await sleep(100);await assertShortsFits(`user-feedback 中断 ${theme}`,theme);assert.equal(await evaluate(`(()=>{const b=document.querySelector('.malbitShortProposal>button:not(.dismiss)');if(!b)return false;const probe=document.createElement('span');probe.style.color='var(--ui-accent)';document.body.append(probe);const matches=getComputedStyle(b).backgroundColor===getComputedStyle(probe).color;probe.remove();return matches})()`),true,'first-card save button follows the active theme');await shot(`refresh-short-interruption-${theme}-390.png`);
    await evaluate(`(()=>{const d=document.querySelector('.shortsExplanation');d.open=true;d.scrollIntoView({block:'start',behavior:'auto'})})()`);await sleep(100);await shot(`refresh-short-interruption-detail-${theme}-390.png`);
  }

  await evaluate(`setLang('ko');malbitSetTheme('dark');document.querySelector('.shortsExplanation').open=false;scrollTo(0,0)`);await sleep(100);
  assert.doesNotMatch(await evaluate(`document.querySelector('.shortsFeedbackSummary').innerText`),/비 때문에|야외 행사/u,'Korean immediate feedback also uses only the visible term');await shot('refresh-short-interruption-ko-dark-390.png');

  const houseworkAction=await evaluate(`(()=>{const lv=1,deck=window.HARUMAL_SHORTS_DECK(lv),index=deck.findIndex(item=>item.id==='S04-I-W-HOUSEWORK-01'),item=deck[index],identity=window.MALBIT_SHORTS_CYCLE.identity(item,lv),blank={index:0,selected:null,locked:false,total:0,score:0,streak:0,recent:[],orderId:null,choiceOrder:null,cardId:null,familyId:null,recentIds:[],recentFamilies:[],cycleFamilies:[],cycle:0,isReview:false},active={...blank,index,orderId:item.id,choiceOrder:[2,1,0,3],cardId:identity.id,familyId:identity.family,recentIds:[identity.id],recentFamilies:[identity.family],cycleFamilies:[identity.family]};S.lang='ja';S.view='shorts';save();localStorage.setItem('topikQuestExamLevel','1');localStorage.setItem('topikQuestShortsV1',JSON.stringify({schema:3,activeLevel:1,levels:{1:active,2:blank},daily:{}}));return{index,id:identity.id}})()`);
  assert.equal(houseworkAction.id,'S04-I-W-HOUSEWORK-01','reviewed housework-action card must have its explicit stable ID');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsWord');
  const houseworkBefore=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['1'];return{term:document.querySelector('.shortsWord')?.textContent.trim(),labels:[...document.querySelectorAll('.shortsChoice span')].map(node=>node.textContent.trim()),cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder}})()`);
  assert.equal(houseworkBefore.term,'청소하다');assert.equal(houseworkBefore.cardId,houseworkAction.id);assert.equal(houseworkBefore.orderId,houseworkAction.id);
  assert.deepEqual(houseworkBefore.choiceOrder,[2,1,0,3]);
  assert.deepEqual(houseworkBefore.labels,['食器を洗う（使った皿や調理器具を洗う）','洗濯する（服やタオルなどを洗う）','掃除する（部屋や場所をきれいにする）','料理する（材料から食べ物を作る）'],'fixed housework-action choices must keep the saved shuffle');
  await submitShortsLabel('洗濯する（服やタオルなどを洗う）');
  const houseworkReview=await evaluate(`(()=>{const summary=document.querySelector('.shortsFeedbackSummary'),details=document.querySelector('.shortsExplanation'),next=document.querySelector('.shortsAction button');return{summary:summary?.innerText,closed:details?!details.open:null,nextBeforeDetails:!!(next&&details&&(next.compareDocumentPosition(details)&Node.DOCUMENT_POSITION_FOLLOWING)),answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.match(houseworkReview.summary,/빨래하다[\s\S]*服やタオル/u,'selected Japanese feedback must explain the laundry trap');
  assert.match(houseworkReview.answer,/^掃除する（/u);assert.equal(houseworkReview.closed,true);
  assert.equal(houseworkReview.nextBeforeDetails,true,'Next question must precede optional housework-action coaching');
  assert.equal(await evaluate(`document.querySelector('.malbitExampleTranslation')?.innerText`),'お客さんが来る前に、リビングを掃除しました。','reviewed Japanese housework-action example must render locally');
  await evaluate(`malbitSetTheme('light')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK I housework action light ${width}px`,'light')}
  await setViewport(390,844);await shot('00dm-shorts-topik1-housework-action-wrong-light.png');
  await evaluate(`malbitSetTheme('dark');const details=document.querySelector('.shortsExplanation');details.open=true;details.scrollIntoView({block:'start',behavior:'auto'})`);await sleep(100);
  assert.match(await evaluate(`document.querySelector('.shortsExplanation')?.innerText`),/【正解の根拠】[\s\S]*【選択肢の比較】[\s\S]*【再利用できる解き方】/u);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK I housework action expanded dark ${width}px`,'dark')}
  await setViewport(390,844);await shot('00dn-shorts-topik1-housework-action-full-dark.png');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsFeedbackSummary');
  const houseworkRestored=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['1'];return{cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder,locked:state.locked,summary:document.querySelector('.shortsFeedbackSummary')?.innerText,answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.equal(houseworkRestored.cardId,houseworkAction.id,'reviewed housework-action ID must survive reload');
  assert.equal(houseworkRestored.orderId,houseworkAction.id,'reviewed housework-action choice-order ID must survive reload');
  assert.deepEqual(houseworkRestored.choiceOrder,[2,1,0,3],'saved housework-action choice order must survive reload');
  assert.equal(houseworkRestored.locked,true,'graded housework-action state must survive reload');
  assert.match(houseworkRestored.summary,/빨래하다[\s\S]*服やタオル/u,'housework-action selected feedback must survive reload');
  assert.match(houseworkRestored.answer,/^掃除する（/u,'reviewed housework-action answer must survive reload');

  const directionalAction=await evaluate(`(()=>{const lv=1,deck=window.HARUMAL_SHORTS_DECK(lv),index=deck.findIndex(item=>item.id==='S04-I-W-DIRECTION-01'),item=deck[index],identity=window.MALBIT_SHORTS_CYCLE.identity(item,lv),blank={index:0,selected:null,locked:false,total:0,score:0,streak:0,recent:[],orderId:null,choiceOrder:null,cardId:null,familyId:null,recentIds:[],recentFamilies:[],cycleFamilies:[],cycle:0,isReview:false},active={...blank,index,orderId:item.id,choiceOrder:[2,1,0,3],cardId:identity.id,familyId:identity.family,recentIds:[identity.id],recentFamilies:[identity.family],cycleFamilies:[identity.family]};S.lang='ja';S.view='shorts';save();localStorage.setItem('topikQuestExamLevel','1');localStorage.setItem('topikQuestShortsV1',JSON.stringify({schema:3,activeLevel:1,levels:{1:active,2:blank},daily:{}}));return{index,id:identity.id}})()`);
  assert.equal(directionalAction.id,'S04-I-W-DIRECTION-01','reviewed directional-action card must have its explicit stable ID');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsWord');
  const directionalBefore=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['1'];return{term:document.querySelector('.shortsWord')?.textContent.trim(),labels:[...document.querySelectorAll('.shortsChoice span')].map(node=>node.textContent.trim()),cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder}})()`);
  assert.equal(directionalBefore.term,'올라가다');assert.equal(directionalBefore.cardId,directionalAction.id);assert.equal(directionalBefore.orderId,directionalAction.id);
  assert.deepEqual(directionalBefore.choiceOrder,[2,1,0,3]);
  assert.deepEqual(directionalBefore.labels,['入る（外から中へ行く）','下りる（高い所から低い所へ行く）','上がる（低い所から高い所へ行く）','出てくる（中から外へ来る）'],'fixed directional-action choices must keep the saved shuffle');
  await submitShortsLabel('下りる（高い所から低い所へ行く）');
  const directionalReview=await evaluate(`(()=>{const summary=document.querySelector('.shortsFeedbackSummary'),details=document.querySelector('.shortsExplanation'),next=document.querySelector('.shortsAction button');return{summary:summary?.innerText,closed:details?!details.open:null,nextBeforeDetails:!!(next&&details&&(next.compareDocumentPosition(details)&Node.DOCUMENT_POSITION_FOLLOWING)),answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.match(directionalReview.summary,/내려가다[\s\S]*高い所から/u,'selected Japanese feedback must explain the downward-action trap');
  assert.match(directionalReview.answer,/^上がる（/u);assert.equal(directionalReview.closed,true);
  assert.equal(directionalReview.nextBeforeDetails,true,'Next question must precede optional directional-action coaching');
  assert.equal(await evaluate(`document.querySelector('.malbitExampleTranslation')?.innerText`),'階段で2階に上がりました。','reviewed Japanese directional-action example must render locally');
  await evaluate(`malbitSetTheme('light')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK I directional action light ${width}px`,'light')}
  await setViewport(390,844);await shot('00dq-shorts-topik1-directional-action-wrong-light.png');
  await evaluate(`malbitSetTheme('dark');const details=document.querySelector('.shortsExplanation');details.open=true;details.scrollIntoView({block:'start',behavior:'auto'})`);await sleep(100);
  assert.match(await evaluate(`document.querySelector('.shortsExplanation')?.innerText`),/【正解の根拠】[\s\S]*【選択肢の比較】[\s\S]*【再利用できる解き方】/u);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK I directional action expanded dark ${width}px`,'dark')}
  await setViewport(390,844);await shot('00dr-shorts-topik1-directional-action-full-dark.png');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsFeedbackSummary');
  const directionalRestored=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['1'];return{cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder,locked:state.locked,summary:document.querySelector('.shortsFeedbackSummary')?.innerText,answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.equal(directionalRestored.cardId,directionalAction.id,'reviewed directional-action ID must survive reload');
  assert.equal(directionalRestored.orderId,directionalAction.id,'reviewed directional-action choice-order ID must survive reload');
  assert.deepEqual(directionalRestored.choiceOrder,[2,1,0,3],'saved directional-action choice order must survive reload');
  assert.equal(directionalRestored.locked,true,'graded directional-action state must survive reload');
  assert.match(directionalRestored.summary,/내려가다[\s\S]*高い所から/u,'directional-action selected feedback must survive reload');
  assert.match(directionalRestored.answer,/^上がる（/u,'reviewed directional-action answer must survive reload');

  const objectAction=await evaluate(`(()=>{const lv=1,deck=window.HARUMAL_SHORTS_DECK(lv),index=deck.findIndex(item=>item.id==='S04-I-W-OBJECT-01'),item=deck[index],identity=window.MALBIT_SHORTS_CYCLE.identity(item,lv),blank={index:0,selected:null,locked:false,total:0,score:0,streak:0,recent:[],orderId:null,choiceOrder:null,cardId:null,familyId:null,recentIds:[],recentFamilies:[],cycleFamilies:[],cycle:0,isReview:false},active={...blank,index,orderId:item.id,choiceOrder:[2,1,0,3],cardId:identity.id,familyId:identity.family,recentIds:[identity.id],recentFamilies:[identity.family],cycleFamilies:[identity.family]};S.lang='ja';S.view='shorts';save();localStorage.setItem('topikQuestExamLevel','1');localStorage.setItem('topikQuestShortsV1',JSON.stringify({schema:3,activeLevel:1,levels:{1:active,2:blank},daily:{}}));return{index,id:identity.id}})()`);
  assert.equal(objectAction.id,'S04-I-W-OBJECT-01','reviewed object-action card must have its explicit stable ID');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsWord');
  const objectBefore=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['1'];return{term:document.querySelector('.shortsWord')?.textContent.trim(),labels:[...document.querySelectorAll('.shortsChoice span')].map(node=>node.textContent.trim()),cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder}})()`);
  assert.equal(objectBefore.term,'찾다');assert.equal(objectBefore.cardId,objectAction.id);assert.equal(objectBefore.orderId,objectAction.id);
  assert.deepEqual(objectBefore.choiceOrder,[2,1,0,3]);
  assert.deepEqual(objectBefore.labels,['持ってくる（物を持ってこちらへ来る）','なくす（持っていた物を見失う）','探す・見つける（必要な物を探して見つける）','持っていく（物を持って別の場所へ行く）'],'fixed object-action choices must keep the saved shuffle');
  await submitShortsLabel('なくす（持っていた物を見失う）');
  const objectReview=await evaluate(`(()=>{const summary=document.querySelector('.shortsFeedbackSummary'),details=document.querySelector('.shortsExplanation'),next=document.querySelector('.shortsAction button');return{summary:summary?.innerText,closed:details?!details.open:null,nextBeforeDetails:!!(next&&details&&(next.compareDocumentPosition(details)&Node.DOCUMENT_POSITION_FOLLOWING)),answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.match(objectReview.summary,/잃어버리다[\s\S]*持っていた物/u,'selected Japanese feedback must explain the losing trap');
  assert.match(objectReview.answer,/^探す・見つける（/u);assert.equal(objectReview.closed,true);
  assert.equal(objectReview.nextBeforeDetails,true,'Next question must precede optional object-action coaching');
  assert.equal(await evaluate(`document.querySelector('.malbitExampleTranslation')?.innerText`),'引き出しで、なくした鍵を見つけました。','reviewed Japanese object-action example must render locally');
  await evaluate(`malbitSetTheme('light')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK I object action light ${width}px`,'light')}
  await setViewport(390,844);await shot('00du-shorts-topik1-object-action-wrong-light.png');
  await evaluate(`(()=>{malbitSetTheme('dark');const details=document.querySelector('.shortsExplanation');details.open=true;details.scrollIntoView({block:'start',behavior:'auto'})})()`);await sleep(100);
  assert.equal(await evaluate(`document.querySelector('.shortsExplanation')?.open`),true,'object-action evidence screenshot must keep detailed coaching open');
  assert.match(await evaluate(`document.querySelector('.shortsExplanation')?.innerText`),/【正解の根拠】[\s\S]*【選択肢の比較】[\s\S]*【再利用できる解き方】/u);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK I object action expanded dark ${width}px`,'dark')}
  await setViewport(390,844);await evaluate(`(()=>{const details=document.querySelector('.shortsExplanation');details.open=true;details.scrollIntoView({block:'start',behavior:'auto'})})()`);await sleep(100);
  assert.equal(await evaluate(`document.querySelector('.shortsExplanation')?.open`),true,'object-action expanded state must survive evidence repositioning');
  await shot('00dv-shorts-topik1-object-action-full-dark.png');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsFeedbackSummary');
  const objectRestored=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['1'];return{cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder,locked:state.locked,summary:document.querySelector('.shortsFeedbackSummary')?.innerText,answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.equal(objectRestored.cardId,objectAction.id,'reviewed object-action ID must survive reload');
  assert.equal(objectRestored.orderId,objectAction.id,'reviewed object-action choice-order ID must survive reload');
  assert.deepEqual(objectRestored.choiceOrder,[2,1,0,3],'saved object-action choice order must survive reload');
  assert.equal(objectRestored.locked,true,'graded object-action state must survive reload');
  assert.match(objectRestored.summary,/잃어버리다[\s\S]*持っていた物/u,'object-action selected feedback must survive reload');
  assert.match(objectRestored.answer,/^探す・見つける（/u,'reviewed object-action answer must survive reload');

  const routineAction=await evaluate(`(()=>{const lv=1,deck=window.HARUMAL_SHORTS_DECK(lv),index=deck.findIndex(item=>item.id==='S04-I-W-ROUTINE-01'),item=deck[index],identity=window.MALBIT_SHORTS_CYCLE.identity(item,lv),blank={index:0,selected:null,locked:false,total:0,score:0,streak:0,recent:[],orderId:null,choiceOrder:null,cardId:null,familyId:null,recentIds:[],recentFamilies:[],cycleFamilies:[],cycle:0,isReview:false},active={...blank,index,orderId:item.id,choiceOrder:[2,1,0,3],cardId:identity.id,familyId:identity.family,recentIds:[identity.id],recentFamilies:[identity.family],cycleFamilies:[identity.family]};S.lang='ja';S.view='shorts';save();localStorage.setItem('topikQuestExamLevel','1');localStorage.setItem('topikQuestShortsV1',JSON.stringify({schema:3,activeLevel:1,levels:{1:active,2:blank},daily:{}}));return{index,id:identity.id}})()`);
  assert.equal(routineAction.id,'S04-I-W-ROUTINE-01','reviewed morning-routine card must have its explicit stable ID');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsWord');
  const routineBefore=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['1'];return{term:document.querySelector('.shortsWord')?.textContent.trim(),labels:[...document.querySelectorAll('.shortsChoice span')].map(node=>node.textContent.trim()),cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder}})()`);
  assert.equal(routineBefore.term,'일어나다');assert.equal(routineBefore.cardId,routineAction.id);assert.equal(routineBefore.orderId,routineAction.id);
  assert.deepEqual(routineBefore.choiceOrder,[2,1,0,3]);
  assert.deepEqual(routineBefore.labels,['着替える（別の服に着替える）','洗う（水で体や物をきれいにする）','起きる（寝床から体を起こす）','準備する（必要なものを前もって用意する）'],'fixed morning-routine choices must keep the saved shuffle');
  await submitShortsLabel('洗う（水で体や物をきれいにする）');
  const routineReview=await evaluate(`(()=>{const summary=document.querySelector('.shortsFeedbackSummary'),details=document.querySelector('.shortsExplanation'),next=document.querySelector('.shortsAction button');return{summary:summary?.innerText,closed:details?!details.open:null,nextBeforeDetails:!!(next&&details&&(next.compareDocumentPosition(details)&Node.DOCUMENT_POSITION_FOLLOWING)),answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.match(routineReview.summary,/씻다[\s\S]*水を使って/u,'selected Japanese feedback must explain the washing trap');
  assert.match(routineReview.answer,/^起きる（/u);assert.equal(routineReview.closed,true);
  assert.equal(routineReview.nextBeforeDetails,true,'Next question must precede optional morning-routine coaching');
  assert.equal(await evaluate(`document.querySelector('.malbitExampleTranslation')?.innerText`),'私は朝7時に起きます。','reviewed Japanese morning-routine example must render locally');
  for(const theme of ['light','dark']){
    await evaluate(`malbitSetTheme(${JSON.stringify(theme)})`);await sleep(100);
    for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK I morning routine wrong ${theme} ${width}px`,theme)}
  }
  await evaluate(`malbitSetTheme('light')`);await sleep(100);await setViewport(390,844);await shot('00dy-shorts-topik1-morning-routine-wrong-light.png');
  await evaluate(`const details=document.querySelector('.shortsExplanation');details.open=true;details.scrollIntoView({block:'start',behavior:'auto'})`);await sleep(100);
  assert.match(await evaluate(`document.querySelector('.shortsExplanation')?.innerText`),/【正解の根拠】[\s\S]*【選択肢の比較】[\s\S]*【再利用できる解き方】/u);
  for(const theme of ['light','dark']){
    await evaluate(`malbitSetTheme(${JSON.stringify(theme)})`);await sleep(100);
    assert.equal(await evaluate(`(()=>{const details=document.querySelector('.shortsExplanation');details.open=true;return details.open})()`),true,`S04 TOPIK I morning-routine details must stay open in ${theme}`);
    for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK I morning routine expanded ${theme} ${width}px`,theme)}
  }
  await evaluate(`(()=>{malbitSetTheme('dark');const details=document.querySelector('.shortsExplanation');details.open=true;details.scrollIntoView({block:'start',behavior:'auto'})})()`);await sleep(100);await setViewport(390,844);
  await shot('00dz-shorts-topik1-morning-routine-full-dark.png');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsFeedbackSummary');
  const routineRestored=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['1'];return{cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder,locked:state.locked,summary:document.querySelector('.shortsFeedbackSummary')?.innerText,answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.equal(routineRestored.cardId,routineAction.id,'reviewed morning-routine ID must survive reload');
  assert.equal(routineRestored.orderId,routineAction.id,'reviewed morning-routine choice-order ID must survive reload');
  assert.deepEqual(routineRestored.choiceOrder,[2,1,0,3],'saved morning-routine choice order must survive reload');
  assert.equal(routineRestored.locked,true,'graded morning-routine state must survive reload');
  assert.match(routineRestored.summary,/씻다[\s\S]*水を使って/u,'morning-routine selected feedback must survive reload');
  assert.match(routineRestored.answer,/^起きる（/u,'reviewed morning-routine answer must survive reload');

  const frequencyWord=await evaluate(`(()=>{const lv=1,deck=window.HARUMAL_SHORTS_DECK(lv),index=deck.findIndex(item=>item.id==='S04-I-W-FREQ-01'),item=deck[index],identity=window.MALBIT_SHORTS_CYCLE.identity(item,lv),blank={index:0,selected:null,locked:false,total:0,score:0,streak:0,recent:[],orderId:null,choiceOrder:null,cardId:null,familyId:null,recentIds:[],recentFamilies:[],cycleFamilies:[],cycle:0,isReview:false},active={...blank,index,orderId:item.id,choiceOrder:[2,1,0,3],cardId:identity.id,familyId:identity.family,recentIds:[identity.id],recentFamilies:[identity.family],cycleFamilies:[identity.family]};S.lang='ja';S.view='shorts';save();localStorage.setItem('topikQuestExamLevel','1');localStorage.setItem('topikQuestShortsV1',JSON.stringify({schema:3,activeLevel:1,levels:{1:active,2:blank},daily:{}}));return{index,id:identity.id}})()`);
  assert.equal(frequencyWord.id,'S04-I-W-FREQ-01','reviewed frequency card must have its explicit stable ID');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsWord');
  const frequencyBefore=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['1'];return{term:document.querySelector('.shortsWord')?.textContent.trim(),labels:[...document.querySelectorAll('.shortsChoice span')].map(node=>node.textContent.trim()),cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder}})()`);
  assert.equal(frequencyBefore.term,'항상');assert.equal(frequencyBefore.cardId,frequencyWord.id);assert.equal(frequencyBefore.orderId,frequencyWord.id);
  assert.deepEqual(frequencyBefore.choiceOrder,[2,1,0,3]);
  assert.deepEqual(frequencyBefore.labels,['時々（いつもではなく、たまに）','よく（回数が多く、頻繁に）','いつも（どの時も、毎回）','まったく（否定とともに「少しも～ない」）'],'fixed frequency choices must keep the saved shuffle');
  await submitShortsLabel('よく（回数が多く、頻繁に）');
  const frequencyReview=await evaluate(`(()=>{const summary=document.querySelector('.shortsFeedbackSummary'),details=document.querySelector('.shortsExplanation'),next=document.querySelector('.shortsAction button');return{summary:summary?.innerText,closed:details?!details.open:null,nextBeforeDetails:!!(next&&details&&(next.compareDocumentPosition(details)&Node.DOCUMENT_POSITION_FOLLOWING)),answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.match(frequencyReview.summary,/자주[\s\S]*高い頻度/u,'selected Japanese feedback must explain the high-frequency trap');
  assert.match(frequencyReview.answer,/^いつも（/u);assert.equal(frequencyReview.closed,true);
  assert.equal(frequencyReview.nextBeforeDetails,true,'Next question must precede optional frequency coaching');
  assert.equal(await evaluate(`document.querySelector('.malbitExampleTranslation')?.innerText`),'私はいつも朝ご飯を食べます。','reviewed Japanese frequency example must render locally');
  await evaluate(`malbitSetTheme('light')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK I frequency light ${width}px`,'light')}
  await setViewport(390,844);await shot('00bq-shorts-topik1-frequency-wrong-light.png');
  await evaluate(`malbitSetTheme('dark');const details=document.querySelector('.shortsExplanation');details.open=true;details.scrollIntoView({block:'start',behavior:'auto'})`);await sleep(100);
  assert.match(await evaluate(`document.querySelector('.shortsExplanation')?.innerText`),/【正解の根拠】[\s\S]*【選択肢の比較】[\s\S]*【再利用できる解き方】/u);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK I frequency expanded dark ${width}px`,'dark')}
  await setViewport(390,844);await shot('00br-shorts-topik1-frequency-full-dark.png');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsFeedbackSummary');
  const frequencyRestored=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['1'];return{cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder,locked:state.locked,summary:document.querySelector('.shortsFeedbackSummary')?.innerText,answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.equal(frequencyRestored.cardId,frequencyWord.id,'reviewed frequency ID must survive reload');
  assert.equal(frequencyRestored.orderId,frequencyWord.id,'reviewed frequency choice-order ID must survive reload');
  assert.deepEqual(frequencyRestored.choiceOrder,[2,1,0,3],'saved frequency choice order must survive reload');
  assert.equal(frequencyRestored.locked,true,'graded frequency state must survive reload');
  assert.match(frequencyRestored.summary,/자주[\s\S]*高い頻度/u,'frequency selected feedback must survive reload');
  assert.match(frequencyRestored.answer,/^いつも（/u,'reviewed frequency answer must survive reload');

  const counterWord=await evaluate(`(()=>{const lv=1,deck=window.HARUMAL_SHORTS_DECK(lv),index=deck.findIndex(item=>item.id==='S04-I-W-COUNT-01'),item=deck[index],identity=window.MALBIT_SHORTS_CYCLE.identity(item,lv),blank={index:0,selected:null,locked:false,total:0,score:0,streak:0,recent:[],orderId:null,choiceOrder:null,cardId:null,familyId:null,recentIds:[],recentFamilies:[],cycleFamilies:[],cycle:0,isReview:false},active={...blank,index,orderId:item.id,choiceOrder:[2,1,0,3],cardId:identity.id,familyId:identity.family,recentIds:[identity.id],recentFamilies:[identity.family],cycleFamilies:[identity.family]};S.lang='ja';S.view='shorts';save();localStorage.setItem('topikQuestExamLevel','1');localStorage.setItem('topikQuestShortsV1',JSON.stringify({schema:3,activeLevel:1,levels:{1:active,2:blank},daily:{}}));return{index,id:identity.id}})()`);
  assert.equal(counterWord.id,'S04-I-W-COUNT-01','reviewed counter card must have its explicit stable ID');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsWord');
  const counterBefore=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['1'];return{term:document.querySelector('.shortsWord')?.textContent.trim(),labels:[...document.querySelectorAll('.shortsChoice span')].map(node=>node.textContent.trim()),cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder}})()`);
  assert.equal(counterBefore.term,'명');assert.equal(counterBefore.cardId,counterWord.id);assert.equal(counterBefore.orderId,counterWord.id);
  assert.deepEqual(counterBefore.choiceOrder,[2,1,0,3]);
  assert.deepEqual(counterBefore.labels,['～本（瓶に入った物を数える言い方）','～個（一般的な物を数える言い方）','～人（人を数える言い方）','～冊（本やノートを数える言い方）'],'fixed counter choices must keep the saved shuffle');
  await submitShortsLabel('～個（一般的な物を数える言い方）');
  const counterReview=await evaluate(`(()=>{const summary=document.querySelector('.shortsFeedbackSummary'),details=document.querySelector('.shortsExplanation'),next=document.querySelector('.shortsAction button');return{summary:summary?.innerText,closed:details?!details.open:null,nextBeforeDetails:!!(next&&details&&(next.compareDocumentPosition(details)&Node.DOCUMENT_POSITION_FOLLOWING)),answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.match(counterReview.summary,/개[\s\S]*一般の物/u,'selected Japanese feedback must explain the general-object counter trap');
  assert.match(counterReview.answer,/^～人（/u);assert.equal(counterReview.closed,true);
  assert.equal(counterReview.nextBeforeDetails,true,'Next question must precede optional counter coaching');
  assert.equal(await evaluate(`document.querySelector('.malbitExampleTranslation')?.innerText`),'教室に学生が二人います。','reviewed Japanese counter example must render locally');
  await evaluate(`malbitSetTheme('light')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK I counter light ${width}px`,'light')}
  await setViewport(390,844);await shot('00bx-shorts-topik1-counter-wrong-light.png');
  await evaluate(`malbitSetTheme('dark');const details=document.querySelector('.shortsExplanation');details.open=true;details.scrollIntoView({block:'start',behavior:'auto'})`);await sleep(100);
  assert.match(await evaluate(`document.querySelector('.shortsExplanation')?.innerText`),/【正解の根拠】[\s\S]*【選択肢の比較】[\s\S]*【再利用できる解き方】/u);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK I counter expanded dark ${width}px`,'dark')}
  await setViewport(390,844);await shot('00by-shorts-topik1-counter-full-dark.png');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsFeedbackSummary');
  const counterRestored=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['1'];return{cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder,locked:state.locked,summary:document.querySelector('.shortsFeedbackSummary')?.innerText,answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.equal(counterRestored.cardId,counterWord.id,'reviewed counter ID must survive reload');
  assert.equal(counterRestored.orderId,counterWord.id,'reviewed counter choice-order ID must survive reload');
  assert.deepEqual(counterRestored.choiceOrder,[2,1,0,3],'saved counter choice order must survive reload');
  assert.equal(counterRestored.locked,true,'graded counter state must survive reload');
  assert.match(counterRestored.summary,/개[\s\S]*一般の物/u,'counter selected feedback must survive reload');
  assert.match(counterRestored.answer,/^～人（/u,'reviewed counter answer must survive reload');

  const questionWord=await evaluate(`(()=>{const lv=1,deck=window.HARUMAL_SHORTS_DECK(lv),index=deck.findIndex(item=>item.id==='S04-I-W-QUESTION-01'),item=deck[index],identity=window.MALBIT_SHORTS_CYCLE.identity(item,lv),blank={index:0,selected:null,locked:false,total:0,score:0,streak:0,recent:[],orderId:null,choiceOrder:null,cardId:null,familyId:null,recentIds:[],recentFamilies:[],cycleFamilies:[],cycle:0,isReview:false},active={...blank,index,orderId:item.id,choiceOrder:[2,1,0,3],cardId:identity.id,familyId:identity.family,recentIds:[identity.id],recentFamilies:[identity.family],cycleFamilies:[identity.family]};S.lang='ja';S.view='shorts';save();localStorage.setItem('topikQuestExamLevel','1');localStorage.setItem('topikQuestShortsV1',JSON.stringify({schema:3,activeLevel:1,levels:{1:active,2:blank},daily:{}}));return{index,id:identity.id}})()`);
  assert.equal(questionWord.id,'S04-I-W-QUESTION-01','reviewed question-word card must have its explicit stable ID');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsWord');
  const questionWordBefore=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['1'];return{term:document.querySelector('.shortsWord')?.textContent.trim(),labels:[...document.querySelectorAll('.shortsChoice span')].map(node=>node.textContent.trim()),cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder}})()`);
  assert.equal(questionWordBefore.term,'누구');assert.equal(questionWordBefore.cardId,questionWord.id);assert.equal(questionWordBefore.orderId,questionWord.id);
  assert.deepEqual(questionWordBefore.choiceOrder,[2,1,0,3]);
  assert.deepEqual(questionWordBefore.labels,['いつ（時を尋ねる言い方）','どこ（場所を尋ねる言い方）','誰（人を尋ねる言い方）','いくら（値段や金額を尋ねる言い方）'],'fixed question-word choices must keep the saved shuffle');
  await submitShortsLabel('どこ（場所を尋ねる言い方）');
  const questionWordReview=await evaluate(`(()=>{const summary=document.querySelector('.shortsFeedbackSummary'),details=document.querySelector('.shortsExplanation'),next=document.querySelector('.shortsAction button');return{summary:summary?.innerText,closed:details?!details.open:null,nextBeforeDetails:!!(next&&details&&(next.compareDocumentPosition(details)&Node.DOCUMENT_POSITION_FOLLOWING)),answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.match(questionWordReview.summary,/어디[\s\S]*場所/u,'selected Japanese feedback must explain the place-question trap');
  assert.match(questionWordReview.answer,/^誰（/u);assert.equal(questionWordReview.closed,true);
  assert.equal(questionWordReview.nextBeforeDetails,true,'Next question must precede optional question-word coaching');
  assert.equal(await evaluate(`document.querySelector('.malbitExampleTranslation')?.innerText`),'あの人はだれですか。','reviewed Japanese question-word example must render locally');
  await evaluate(`malbitSetTheme('light')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK I question word light ${width}px`,'light')}
  await setViewport(390,844);await shot('00cc-shorts-topik1-question-word-wrong-light.png');
  await evaluate(`malbitSetTheme('dark');const details=document.querySelector('.shortsExplanation');details.open=true;details.scrollIntoView({block:'start',behavior:'auto'})`);await sleep(100);
  assert.match(await evaluate(`document.querySelector('.shortsExplanation')?.innerText`),/【正解の根拠】[\s\S]*【選択肢の比較】[\s\S]*【再利用できる解き方】/u);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK I question word expanded dark ${width}px`,'dark')}
  await setViewport(390,844);await shot('00cd-shorts-topik1-question-word-full-dark.png');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsFeedbackSummary');
  const questionWordRestored=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['1'];return{cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder,locked:state.locked,summary:document.querySelector('.shortsFeedbackSummary')?.innerText,answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.equal(questionWordRestored.cardId,questionWord.id,'reviewed question-word ID must survive reload');
  assert.equal(questionWordRestored.orderId,questionWord.id,'reviewed question-word choice-order ID must survive reload');
  assert.deepEqual(questionWordRestored.choiceOrder,[2,1,0,3],'saved question-word choice order must survive reload');
  assert.equal(questionWordRestored.locked,true,'graded question-word state must survive reload');
  assert.match(questionWordRestored.summary,/어디[\s\S]*場所/u,'question-word selected feedback must survive reload');
  assert.match(questionWordRestored.answer,/^誰（/u,'reviewed question-word answer must survive reload');

  const demonstrative=await evaluate(`(()=>{const lv=1,deck=window.HARUMAL_SHORTS_DECK(lv),index=deck.findIndex(item=>item.id==='S04-I-W-DEMONSTRATIVE-01'),item=deck[index],identity=window.MALBIT_SHORTS_CYCLE.identity(item,lv),blank={index:0,selected:null,locked:false,total:0,score:0,streak:0,recent:[],orderId:null,choiceOrder:null,cardId:null,familyId:null,recentIds:[],recentFamilies:[],cycleFamilies:[],cycle:0,isReview:false},active={...blank,index,orderId:item.id,choiceOrder:[2,1,0,3],cardId:identity.id,familyId:identity.family,recentIds:[identity.id],recentFamilies:[identity.family],cycleFamilies:[identity.family]};S.lang='ja';S.view='shorts';save();localStorage.setItem('topikQuestExamLevel','1');localStorage.setItem('topikQuestShortsV1',JSON.stringify({schema:3,activeLevel:1,levels:{1:active,2:blank},daily:{}}));return{index,id:identity.id}})()`);
  assert.equal(demonstrative.id,'S04-I-W-DEMONSTRATIVE-01','reviewed demonstrative card must have its explicit stable ID');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsWord');
  const demonstrativeBefore=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['1'];return{term:document.querySelector('.shortsWord')?.textContent.trim(),labels:[...document.querySelectorAll('.shortsChoice span')].map(node=>node.textContent.trim()),cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder}})()`);
  assert.equal(demonstrativeBefore.term,'이것');assert.equal(demonstrativeBefore.cardId,demonstrative.id);assert.equal(demonstrativeBefore.orderId,demonstrative.id);
  assert.deepEqual(demonstrativeBefore.choiceOrder,[2,1,0,3]);
  assert.deepEqual(demonstrativeBefore.labels,['あれ（話し手と聞き手の両方から遠い物）','それ（聞き手の近くにある物や話題の物）','これ（話し手の近くにある物）','どれ（複数の物から一つを尋ねる言い方）'],'fixed demonstrative choices must keep the saved shuffle');
  await submitShortsLabel('それ（聞き手の近くにある物や話題の物）');
  const demonstrativeReview=await evaluate(`(()=>{const summary=document.querySelector('.shortsFeedbackSummary'),details=document.querySelector('.shortsExplanation'),next=document.querySelector('.shortsAction button');return{summary:summary?.innerText,closed:details?!details.open:null,nextBeforeDetails:!!(next&&details&&(next.compareDocumentPosition(details)&Node.DOCUMENT_POSITION_FOLLOWING)),answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.match(demonstrativeReview.summary,/그것[\s\S]*聞き手/u,'selected Japanese feedback must explain the listener-near demonstrative trap');
  assert.match(demonstrativeReview.answer,/^これ（/u);assert.equal(demonstrativeReview.closed,true);
  assert.equal(demonstrativeReview.nextBeforeDetails,true,'Next question must precede optional demonstrative coaching');
  assert.equal(await evaluate(`document.querySelector('.malbitExampleTranslation')?.innerText`),'これは私が持っている傘です。','reviewed Japanese demonstrative example must render locally');
  await evaluate(`malbitSetTheme('light')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK I demonstrative light ${width}px`,'light')}
  await setViewport(390,844);await shot('00ck-shorts-topik1-demonstrative-wrong-light.png');
  await evaluate(`malbitSetTheme('dark');const details=document.querySelector('.shortsExplanation');details.open=true;details.scrollIntoView({block:'start',behavior:'auto'})`);await sleep(100);
  assert.match(await evaluate(`document.querySelector('.shortsExplanation')?.innerText`),/【正解の根拠】[\s\S]*【選択肢の比較】[\s\S]*【再利用できる解き方】/u);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`S04 TOPIK I demonstrative expanded dark ${width}px`,'dark')}
  await setViewport(390,844);await shot('00cl-shorts-topik1-demonstrative-full-dark.png');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsFeedbackSummary');
  const demonstrativeRestored=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['1'];return{cardId:state.cardId,orderId:state.orderId,choiceOrder:state.choiceOrder,locked:state.locked,summary:document.querySelector('.shortsFeedbackSummary')?.innerText,answer:document.querySelector('.shortsFeedback p')?.innerText}})()`);
  assert.equal(demonstrativeRestored.cardId,demonstrative.id,'reviewed demonstrative ID must survive reload');
  assert.equal(demonstrativeRestored.orderId,demonstrative.id,'reviewed demonstrative choice-order ID must survive reload');
  assert.deepEqual(demonstrativeRestored.choiceOrder,[2,1,0,3],'saved demonstrative choice order must survive reload');
  assert.equal(demonstrativeRestored.locked,true,'graded demonstrative state must survive reload');
  assert.match(demonstrativeRestored.summary,/그것[\s\S]*聞き手/u,'demonstrative selected feedback must survive reload');
  assert.match(demonstrativeRestored.answer,/^これ（/u,'reviewed demonstrative answer must survive reload');

  const exhausted=await openExhaustedShortsCycle(1);
  await evaluate(`nextShorts()`);await sleep(180);
  const cycled=await evaluate(`(()=>{const saved=JSON.parse(localStorage.getItem('topikQuestShortsV1')),state=saved.levels['1']||saved.levels[1];return{schema:saved.schema,cycle:state.cycle,isReview:state.isReview,cardId:state.cardId,familyId:state.familyId,term:document.querySelector('.shortsWord')?.textContent.trim(),badge:document.querySelector('.shortsReviewBadge')?.textContent.trim()}})()`);
  assert.equal(cycled.schema,3,'Shorts cycle must persist schema 3');
  assert.equal(cycled.cycle,1,'exhaustion must start the first review cycle');
  assert.equal(cycled.isReview,true,'intentional repeat must persist as review');
  assert.notEqual(cycled.familyId,exhausted.currentFamily,'cycle wrap must not immediately repeat the current semantic family');
  assert.match(cycled.badge,/2周目/u,'Japanese second-round marker must be visible');
  await evaluate(`malbitSetTheme('light')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`cycled Shorts light ${width}px`,'light')}
  await setViewport(390,844);await shot('00bc-shorts-spaced-review-light.png');
  await evaluate(`malbitSetTheme('dark')`);await sleep(100);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertShortsFits(`cycled Shorts dark ${width}px`,'dark')}
  await setViewport(390,844);await shot('00bd-shorts-spaced-review-dark.png');
  await send('Page.reload',{ignoreCache:true});await ready();await waitForSelector('.shortsWord');
  const restored=await evaluate(`(()=>{const state=JSON.parse(localStorage.getItem('topikQuestShortsV1')).levels['1'];return{cardId:state.cardId,term:document.querySelector('.shortsWord')?.textContent.trim(),badge:document.querySelector('.shortsReviewBadge')?.textContent.trim()}})()`);
  assert.equal(restored.cardId,cycled.cardId,'reload must restore the same stable Shorts card');
  assert.equal(restored.term,cycled.term,'reload must not drift to the old numeric index');
  assert.match(restored.badge,/2周目/u,'reload must preserve the second-round disclosure');

  await evaluate(`S.view='home';save();render()`);await sleep(1000);await shot('01-game-entry.png');
  const durableBefore=await evaluate(`({vocab:JSON.parse(localStorage.getItem('topikQuestV8')).vocab,gameUnlock:JSON.parse(localStorage.getItem('topikQuestV8')).gameUnlock,game:localStorage.getItem('topikQuestTopik1GameV1'),review:localStorage.getItem('malbitWrongReviewV3')})`);
  await startFresh(true);
  assert.equal(await evaluate(`document.querySelector('.travelLang')?.textContent.trim()`),'🇯🇵','Travel Mode language control must remain a flag');
  await setViewport(375,667);
  const firstViewport=await evaluate(`(()=>{const first=document.querySelector('.travelAnswer').getBoundingClientRect();return{top:Math.round(first.top),bottom:Math.round(first.bottom),height:innerHeight,overflow:document.documentElement.scrollWidth-innerWidth}})()`);
  assert.ok(firstViewport.top<firstViewport.height-12,`first answer begins below the first mobile viewport: ${JSON.stringify(firstViewport)}`);
  assert.ok(firstViewport.overflow<=1,'small phone has horizontal overflow');
  const answerCopy=await evaluate(`(()=>{const el=document.querySelector('.travelAnswerCopy'),r=el.getBoundingClientRect(),s=getComputedStyle(el);return{width:Math.round(r.width),height:Math.round(r.height),background:s.backgroundColor,text:el.innerText}})()`);
  assert.ok(answerCopy.width>200&&answerCopy.height<48,`answer text must remain a readable row: ${JSON.stringify(answerCopy)}`);
  assert.match(answerCopy.background,/rgba\(0, 0, 0, 0\)|transparent/,'answer text must not inherit the number badge background');
  assert.equal(await evaluate(`document.querySelectorAll('.travelAnswerCopy small').length`),0,'answer translations must stay hidden before submission');
  await shot('02-first-question-375x667.png');
  await setViewport(390,844);await assertFits('first question');
  const beforeWrong=(await state()).clockMinutes;
  const wrong=await answer(1);
  assert.equal(wrong.answers['q-hello'].correct,false);assert.equal(wrong.clockMinutes-beforeWrong,4);assert.ok(!wrong.inventory.includes('airportMap'));
  assert.equal(await evaluate(`[...document.querySelectorAll('.travelAnswer')].filter(el=>getComputedStyle(el).display!=='none').length`),2,'wrong result should keep only the chosen and correct actions');
  assert.equal(await evaluate(`document.querySelector('.travelFeedback')?.classList.contains('bad')`),true);
  assert.equal(await evaluate(`document.querySelectorAll('.travelAnswerCopy small').length`),2,'only the chosen and correct translations may appear after a wrong answer');
  assert.equal(await evaluate(`document.querySelectorAll('.travelTutor>div').length`),3,'Travel feedback must teach evidence, distractor contrast, and a solving tip');
  assert.equal(await evaluate(`!!document.querySelector('.travelListen p')`),false,'answering must not force the transcript open');
  await shot('03-wrong-recovery.png');

  await startFresh();
  const correct=await answer(0);assert.equal(correct.answers['q-hello'].correct,true);assert.ok(correct.inventory.includes('airportMap'));
  assert.equal(await evaluate(`[...document.querySelectorAll('.travelAnswer')].filter(el=>getComputedStyle(el).display!=='none').length`),1,'correct result should collapse distractors');
  assert.equal(await evaluate(`document.querySelectorAll('.travelAnswerCopy small').length`),1,'only the correct translation may appear after a correct answer');
  assert.match(await evaluate(`document.querySelector('.travelFeedback b')?.textContent`),/2,000旅ウォン/);
  await shot('04-correct-reward.png');
  await nextQuestion();
  assert.equal(await evaluate(`document.querySelectorAll('.travelAnswers.hotspot img').length`),4);
  assert.equal(await evaluate(`document.querySelector('.travelQuestionCard h1')?.textContent`),'空港鉄道の標識を探せ');
  await assertFits('airport rail sign question');
  await evaluate(`window.__travelAudio={played:0,cancelled:0};window.MALBIT_TTS={play:()=>window.__travelAudio.played++,cancel:()=>window.__travelAudio.cancelled++}`);
  await tap('.travelListen>button:first-child');assert.equal(await evaluate(`window.__travelAudio.played`),1);
  await shot('04a-airport-rail-question.png');
  await answer(0);
  assert.match(await evaluate(`document.querySelector('.travelTutor')?.textContent`),/空港鉄道/);
  await shot('04b-airport-rail-coaching.png');
  await nextQuestion();assert.ok(await evaluate(`window.__travelAudio.cancelled`)>=1,'audio must stop when the scene changes');
  assert.equal(await evaluate(`document.querySelector('.travelQuestionCard h1')?.textContent`),'キオスクで明洞を探そう');
  assert.match(await evaluate(`document.querySelector('.travelContext')?.textContent`),/直通切符の券売機ではありません/);
  await assertFits('destination kiosk question');
  await shot('04c-destination-kiosk.png');
  await answer(0);
  assert.match(await evaluate(`document.querySelector('.travelTutor')?.textContent`),/最終目的地/);
  assert.match(await evaluate(`document.querySelector('.travelTutor')?.textContent`),/서울역/);
  await shot('04d-destination-coaching.png');

  await runRoute(0,'all-stop');
  await runRoute(1,'express',{reloadAtTransfer:true});
  await runRoute(2,'taxi',{taxiBackResume:true});
  await shot('08-myeongdong-arrival.png');
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertFits(`ending ${width}px`)}
  await setViewport(390,844);
  await evaluate(`(()=>{const store=JSON.parse(localStorage.getItem('malbitStoryV1'));store.episodes['route-001-airport-myeongdong'].clockMinutes=600;localStorage.setItem('malbitStoryV1',JSON.stringify(store));render()})()`);
  await tap('.travelEndingCard .travelSecondary');
  assert.match(await evaluate(`document.querySelector('.travelEpisodeCard .travelPrimary')?.textContent`),/明洞の次のクエストへ/);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertFits(`completed route CTA ${width}px`)}
  await setViewport(390,844);await shot('08a-completed-route-cta.png');
  await tap('.travelEpisodeCard .travelPrimary');
  assert.match(await evaluate(`document.querySelector('.travelMyeongdongHead h1')?.textContent`),/明洞トラベルハブ/);
  assert.equal(await evaluate(`document.querySelectorAll('.travelMyeongdongWorld .travelWorldBg,.travelMyeongdongWorld .travelWorldPlayer,.travelMyeongdongWorld .travelWorldNpc,.travelMyeongdongWorld .prop-myeongdongexchange').length`),4,'Myeongdong world must compose background, player, NPC, and exchange prop layers');
  assert.equal(await evaluate(`document.querySelectorAll('.travelExchangeCard').length`),4);
  assert.equal(await evaluate(`document.querySelectorAll('.travelExchangeCard img[src*="item-"]').length`),4,'exchange must use generated collectible art');
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertFits(`Myeongdong hub ${width}px`)}
  await setViewport(390,844);await shot('09-myeongdong-hub-day.png');
  await tap('.travelEventCard .travelPrimary');
  assert.match(await evaluate(`document.querySelector('.travelQuestionNo span')?.textContent`),/NPC TALK/);
  for(let turn=1;turn<5;turn++){await tap('.travelMyeongdongCard>.travelPrimary');assert.match(await evaluate(`document.querySelector('.travelQuestionNo span')?.textContent`),new RegExp(`NPC TALK · ${turn+1}/5`))}
  await tap('.travelMyeongdongCard>.travelPrimary');
  assert.match(await evaluate(`document.querySelector('.travelQuestionNo span')?.textContent`),/FREE COMPOSE/);
  for(const token of ['저','는','일본','에서','왔어요.'])await tapText('.travelWordBank button',token);
  const beforeCreative=(await state()).wallet;
  await tap('.travelOrderActions .travelPrimary');
  assert.match(await evaluate(`document.querySelector('.travelCompositionPreview b')?.textContent`),/저는 일본에서 왔어요\./);
  assert.match(await evaluate(`document.querySelector('.travelCompositionFeedback b')?.textContent`),/300旅ウォン/);
  assert.equal((await state()).wallet-beforeCreative,300,'a meaningful non-canonical sentence earns a small one-time reward');
  assert.notEqual((await state()).myeongdong.quests['guide-directions'].completed,true,'partial reward must not silently mark the main quest complete');
  await tap('.travelOrderActions .travelTextButton');
  for(const token of ['명동','관광안내소','가','어디','에','있어요?'])await tapText('.travelWordBank button',token);
  assert.equal(await evaluate(`document.querySelector('.travelCompositionPreview b')?.textContent`),'명동 관광안내소가 어디에 있어요?');
  await tap('.travelOrderActions .travelPrimary');
  assert.match(await evaluate(`document.querySelector('.travelQuestionNo span')?.textContent`),/NPC QUEST CLEAR/);
  const hubQuest=await state();assert.equal(hubQuest.myeongdong.quests['guide-directions'].completed,true);assert.ok(hubQuest.inventory.includes('hangulStampPostcard'));
  await shot('10-word-order-clear.png');
  await tap('.travelHubResult .travelPrimary');
  assert.match(await evaluate(`document.querySelector('.travelEventCard h2')?.textContent`),/明洞駅の標識を完成させよう/);
  assert.equal(await evaluate(`document.querySelectorAll('.travelExchangeCard')[2].disabled`),true,'sign collectible stays locked before the sign mission');
  await tap('.travelEventCard .travelPrimary');
  await tap('.travelMyeongdongCard>.travelPrimary');
  await tap('.travelMyeongdongCard>.travelPrimary');
  await tap('.travelMyeongdongCard>.travelPrimary');
  assert.match(await evaluate(`document.querySelector('.travelQuestionNo span')?.textContent`),/SIGN BUILD/);
  assert.equal(await evaluate(`document.querySelectorAll('.travelWordBank button').length`),5,'sign challenge must offer three answers plus two decoys');
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertFits(`Myeongdong sign build ${width}px`)}
  await setViewport(390,844);await shot('11-sign-build.png');
  await tap('.travelWordBank button',2);
  await tap('.travelWordBank button',0);
  await tap('.travelWordBank button',1);
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('.travelSentence button')].map(button=>button.textContent.trim())`),['명','동','역']);
  assert.equal(await evaluate(`document.querySelectorAll('.travelWordBank button').length`),2,'decoy syllables must remain unused');
  await tap('.travelOrderActions .travelPrimary');
  assert.match(await evaluate(`document.querySelector('.travelQuestionNo span')?.textContent`),/SIGN QUEST CLEAR/);
  const signQuest=await state();assert.equal(signQuest.myeongdong.quests['myeongdong-station-sign'].completed,true);assert.ok(signQuest.inventory.includes('myeongdongExitBadge'));
  assert.match(await evaluate(`document.querySelector('.travelWorldSign')?.textContent`),/명동역/);
  await shot('12-sign-clear.png');
  await tap('.travelHubResult .travelPrimary');
  assert.match(await evaluate(`document.querySelector('.travelEventCard h2')?.textContent`),/旅ウォンでホットクを注文しよう/);
  await tap('.travelEventCard .travelPrimary');
  for(let turn=0;turn<5;turn++)await tap('.travelMyeongdongCard>.travelPrimary');
  assert.match(await evaluate(`document.querySelector('.travelQuestionNo span')?.textContent`),/PRICE READING/);
  assert.equal(await evaluate(`document.querySelectorAll('.travelMenuBoard [role="row"]').length`),3,'price board needs three Korean menu rows');
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('.travelMenuBoard [role="row"]')].map(row=>row.textContent.trim())`),['호떡2,000旅ウォン','계란빵2,000旅ウォン','떡볶이4,000旅ウォン']);
  for(const width of [320,375,390,430]){await setViewport(width,width===320?700:844);await assertFits(`Myeongdong price budget ${width}px`)}
  await setViewport(390,844);await shot('13-menu-budget.png');
  const beforeSnack=(await state()).wallet;
  assert.equal((await evaluate(`malbitTravelMetrics()`)).priceQuestStarts,1);
  await tap('.travelBudgetActions .travelPrimary');
  assert.match(await evaluate(`document.querySelector('.travelFeedback.bad')?.textContent`),/もう1個/);
  assert.equal((await evaluate(`malbitTravelMetrics()`)).priceQuestWrongSubmissions,1);
  await tap('.travelQuantityPicker button',1);
  assert.match(await evaluate(`document.querySelector('.travelQuantityPicker output')?.textContent`),/4,000/);
  await tap('.travelBudgetActions .travelPrimary');
  const afterSnack=await state();
  assert.equal(beforeSnack-afterSnack.wallet,4000);
  assert.equal(afterSnack.myeongdong.quests['myeongdong-menu-budget'].quantity,2);
  assert.equal(afterSnack.spent.at(-1).kind,'street-food');
  assert.equal(afterSnack.spent.at(-1).currency,'travel-won');
  const priceMetrics=await evaluate(`malbitTravelMetrics()`);
  assert.equal(priceMetrics.priceQuestCompletions,1);
  assert.equal(priceMetrics.priceQuestCompletionRate,100);
  assert.equal(priceMetrics.priceQuestAverageWallet,afterSnack.wallet);
  assert.match(await evaluate(`document.querySelector('.travelQuestionNo span')?.textContent`),/MENU READING CLEAR/);
  await shot('14-menu-budget-clear.png');
  await tap('.travelHubResult .travelPrimary');
  const beforeCharm=(await state()).wallet;
  await tap('.travelExchangeCard',3);
  const afterCharm=await state();assert.equal(beforeCharm-afterCharm.wallet,5000);assert.ok(afterCharm.inventory.includes('namsanCharm'));
  assert.match(await evaluate(`document.querySelector('.travelPurchaseBurst')?.textContent`),/南山夜景チャーム/);
  await shot('15-collectible-exchange.png');
  await evaluate(`(()=>{const store=JSON.parse(localStorage.getItem('malbitStoryV1'));store.episodes['route-001-airport-myeongdong'].clockMinutes=1140;store.episodes['route-001-airport-myeongdong'].myeongdong.lastPurchase=null;localStorage.setItem('malbitStoryV1',JSON.stringify(store));render()})()`);
  assert.match(await evaluate(`document.querySelector('.travelEventCard h2')?.textContent`),/屋台で注文しよう/);
  assert.match(await evaluate(`document.querySelector('.travelWorldNpc')?.getAttribute('src')`),/npc-myeongdong-vendor\.webp/);
  assert.equal(await evaluate(`document.querySelectorAll('.travelExchangeCard')[1].disabled`),false,'evening must unlock the hotteok memory exchange');
  await tap('.travelExchangeCard',1);
  assert.ok((await state()).inventory.includes('hotteokMemory'));
  await shot('16-myeongdong-hub-evening.png');
  await send('Page.reload',{ignoreCache:true});await ready();await sleep(160);
  assert.equal((await state()).completed,true);assert.equal((await state()).route,'taxi');
  let restoredHub=false;
  for(let wait=0;wait<100;wait++){
    if(await evaluate(`document.body.innerText.includes('明洞トラベルハブ')`)){restoredHub=true;break}
    await sleep(100);
  }
  assert.ok(restoredHub,'Myeongdong hub state must survive reload');
  assert.ok((await state()).inventory.includes('namsanCharm'),'hub collectibles must survive reload');

  const durableAfter=await evaluate(`({vocab:JSON.parse(localStorage.getItem('topikQuestV8')).vocab,gameUnlock:JSON.parse(localStorage.getItem('topikQuestV8')).gameUnlock,game:localStorage.getItem('topikQuestTopik1GameV1'),review:localStorage.getItem('malbitWrongReviewV3')})`);
  assert.deepEqual(durableAfter,durableBefore,'travel play must not alter vocabulary, game, or review records');
  assert.deepEqual(errors,[]);
  // New navigation keeps all previous destinations reachable through three primary tabs.
  for(const theme of ['light','dark'])for(const width of [320,375,390,430]){
    await evaluate(`malbitSetTheme('${theme}');setLang('ja');setView('home')`);await setViewport(width,844);
    for(const view of ['home','review','vocab','profile','courseMap','practiceHub','speaking']){
      if(['home','review','vocab'].includes(view))await tap('#nav_'+view);else await evaluate(`setView('${view}')`);
      const f=await evaluate(`({overflow:document.documentElement.scrollWidth-innerWidth,nav:[...document.querySelectorAll('.nav button')].map(b=>({h:b.getBoundingClientRect().height,w:b.getBoundingClientRect().width})),active:document.querySelector('.nav [aria-current="page"]')?.id})`);
      assert.ok(f.overflow<=1,view+' overflow');assert.equal(f.active,'nav_'+(['review','vocab'].includes(view)?view:'home'));assert.ok(f.nav.length===3&&f.nav.every(b=>b.h>=44&&b.w>=44));await shot(`harumal-${view}-${theme}-${width}.png`);
    }
  }
  await evaluate(`setView('home')`);await tap('.hubHomeHeader .harumalSettingsTrigger');
  assert.equal(await evaluate(`document.querySelector('#harumalSettingsDialog').hidden`),false);
  await tap('[data-hub-action="close-settings"]');
  for(const level of [1,2]){
    await evaluate(`HARUMAL_HUB.exam(${level},'random')`);assert.equal(await evaluate('S.view'),'randomAreas','exam shortcut opens the area chooser');
    assert.equal(await evaluate(`document.querySelector('[data-practice-level][aria-pressed="true"]').dataset.practiceLevel`),String(level),'exam shortcut preserves the requested level');
    await tap('.hubAreaCard[data-area="reading"]');assert.equal(await evaluate('S.view'),level===1?'t1quiz':'infinity','reading card starts the matching engine');
    assert.deepEqual(await evaluate(`(()=>{const p=HARUMAL_PRACTICE.getActive();return{level:p.level,area:p.area,mode:p.mode}})()`),{level,area:'reading',mode:'random'});
    await tap(level===1?'.t1RandomTop>button':'.randomPracticeTop>button');assert.equal(await evaluate('S.view'),'randomAreas','question Back returns to the area chooser');
    assert.equal(await evaluate(`document.querySelector('[data-practice-level][aria-pressed="true"]').dataset.practiceLevel`),String(level),'Back preserves the selected level');
  }
  assert.deepEqual(errors,[],'Three-tab navigation must not add console errors');
  await verifyWritingCurriculum({evaluate,tap,shot,setViewport,send,ready,sleep});
  await verifyWritingLocalization({evaluate,tap,shot,setViewport,send,ready,sleep});
  await verifyWritingUsability({evaluate,tap,shot,setViewport,send,ready,sleep});
  assert.deepEqual(errors,[],'Writing curriculum, localization and usability must not add console errors');
  const screenshotCount=fs.readdirSync(out).filter(file=>file.endsWith('.png')).length;
  console.log(`mobile QA: 320/375/390/430px Home + Beginner Grammar + split Writing + Game + Shorts + Random Practice + Review visual contracts, two-field Writing input/save/reload/score/review/migration, 9-chapter/64-lesson grammar catalog, transformation coaching, per-unit handwriting exit/reload/re-entry and preserved progress, Review queue/filter/retry/translation/type coaching/re-entry, TOPIK I/II random question/answer/type coaching, level re-entry, Shorts question/answer/instructor feedback + hit-tested Travel route + one-tap completed-route re-entry + NPC word order + Hangul sign build with decoys, day/evening events, travel-won exchange, reload/back-resume, durable records, screenshots=${screenshotCount}, errors=0`);
  }
}finally{
  try{socket?.close()}catch(error){}
  chrome?.kill('SIGTERM');server.kill('SIGTERM');
}
