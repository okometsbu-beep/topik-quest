(function(){
'use strict';
const {itemKey}=window.HARUMAL_ENGINE;
const clean=k=>String(k).normalize('NFC').trim().replace(/\s+/g,' ');
function compile(nodes){
  const errors=[],index=new Map(),visiting=new Set(),done=new Set();
  for(const n of nodes){
    for(const id of [n.id,...(n.aliases||[])]){
      const key=clean(id);
      if(index.has(key)){
        errors.push({type:'collision',key});
        index.set(key,null);
      }else index.set(key,n);
    }
  }
  function visit(n){
    if(done.has(n))return;
    if(visiting.has(n)){errors.push({type:'cycle',key:n.id});return}
    visiting.add(n);
    for(const key of n.prereqs||[]){
      const target=index.get(clean(key));
      if(target)visit(target);
      else errors.push({type:'broken',key,from:n.id});
    }
    visiting.delete(n);done.add(n);
  }
  nodes.forEach(visit);
  return {index,errors};
}
function catalog(){
  const nodes=[];
  function add(id,contentRevision,aliases=[],prereqs=[],status='unverified'){
    nodes.push({id,contentRevision,aliases,prereqs,status});
  }
  const grammar=window.MALBIT_BEGINNER_GRAMMAR_V1;
  const prerequisite={'not-copula':'copula','sentence-omission':'sentence-order'};
  for(const lesson of grammar?.lessons||[]){
    const prior=prerequisite[lesson.id];
    add('grammar:'+lesson.id,grammar.version,[],prior?['grammar:'+prior]:[]);
  }
  const growth=window.HARUMAL_GROWTH_DATA;
  for(const r of growth?.recipes||[]){
    const learn='growth:'+r.learn.id;
    add(learn,growth.version,['growth:'+r.id]);
    add('growth:'+r.transfer.id,growth.version,[],[learn]);
  }
  for(const [level,deck] of Object.entries(window.MALBIT_SHORTS_DECKS||{})){
    for(const q of deck){
      const key=itemKey('shorts',q.bankId||q.id||q.term,level);
      if(q.type==='word')add(itemKey('vocab',q.term),1,[key],[],'reviewed');
      else add(key,1,[],[],'reviewed');
    }
  }
  const bank=window.MALBIT_BANK;
  const shorts=new Set([1,2].flatMap(l=>(bank?.shorts?.(l)||[]).map(q=>q.bankId)));
  for(const q of bank?.items||[]){
    const aliases=[];
    if(shorts.has(q.id))aliases.push(itemKey('shorts',q.id,q.level));
    if(['reading','listening'].includes(q.section))aliases.push(q.level+':'+(q.section==='reading'?'read':'listen')+':'+q.id);
    add(itemKey('exam',q.id,q.level,q.section),q.contentSha256||bank.version,aliases);
  }
  return nodes;
}
let graph;
const quarantine=new Map();
function resolveKnowledge(item,revision=null){
  const key=clean(item),node=(graph??=compile(catalog())).index.get(key);
  if(!node||(revision!=null&&String(revision)!==String(node.contentRevision))){
    const result={itemKey:key,contentRevision:revision,status:'unmapped',knowledgeIds:[],
      reason:node?'revision':'unknown-or-ambiguous'};
    quarantine.set(JSON.stringify([key,revision]),result);
    return result;
  }
  return {...node,itemKey:key,aliases:[...node.aliases],prereqs:[...node.prereqs],knowledgeIds:[node.id]};
}
window.HARUMAL_ENGINE=Object.freeze({...window.HARUMAL_ENGINE,resolveKnowledge,
  validateKnowledgeGraph:(nodes=catalog())=>compile(nodes).errors,
  unmappedKnowledge:()=>Array.from(quarantine.values(),r=>({...r,knowledgeIds:[]}))});
})();
