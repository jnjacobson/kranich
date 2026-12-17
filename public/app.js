{
const $=s=>document.querySelector(s);
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const href=u=>/^https:\/\/github\.com\//.test(u||"")?u:"#";
const nf=new Intl.NumberFormat("de-DE");
const STATUS=[["none","Kein Review"],["partial","Weitere Reviews nötig"],["changes","Changes requested"],["approved","Approved"]];
const LABEL=Object.fromEntries(STATUS);
const SIZES=[["XS",10,"unter 10 Zeilen"],["S",100,"unter 100 Zeilen"],["M",500,"unter 500 Zeilen"],["L",1000,"unter 1.000 Zeilen"],["XL",Infinity,"ab 1.000 Zeilen"]];
const SIZE_TEXT=Object.fromEntries(SIZES.map(([k,,l])=>[k,l]));
const CI_OF={SUCCESS:"success",FAILURE:"failure",ERROR:"failure",PENDING:"pending",EXPECTED:"pending"};
const CI={success:["ok","✓","CI grün","Grün"],failure:["bad","✕","CI rot","Rot"],pending:["run","●","CI läuft","Läuft"],none:["none","–","Keine CI","Keine"]};
const SORTS=[["oldest","Älteste zuerst"],["newest","Neueste zuerst"],["smallest","Kleinste zuerst"],["largest","Größte zuerst"]];
const SORT_KEY={
  oldest:h=>-Math.max(...h.map(m=>m.age)),
  newest:h=>Math.min(...h.map(m=>m.age)),
  smallest:h=>Math.min(...h.map(m=>m.lines??Infinity)),
  largest:h=>-Math.max(...h.map(m=>m.lines??-1)),
};

// The query language. A key takes values from a fixed list (ENUM), from the loaded PRs (VALUES without ENUM) or numbers (NUM).
const KEYS=[["author","Autor, @me bist du"],["repo","Repository"],["review","Review-Status"],["ci","CI-Status"],["size","Größenklasse"],["lines","Geänderte Zeilen, z. B. <100"],["files","Geänderte Dateien, z. B. <5"],["age","Alter in Tagen, z. B. >14"],["hidden","Ausgeblendete PRs"],["sort","Sortierung"]];
const KEYSET=new Set(KEYS.map(k=>k[0]));
const ENUM={
  review:STATUS,
  ci:Object.entries(CI).map(([k,v])=>[k,v[2]]),
  size:SIZES.map(([k,,l])=>[k.toLowerCase(),l]),
  hidden:[["yes","nur ausgeblendete"],["no","ohne ausgeblendete"]],
  sort:SORTS,
};
const VALUES={
  review:m=>[m.st],
  ci:m=>[m.ci],
  size:m=>[m.sz?.toLowerCase()],
  author:m=>[m.login.toLowerCase()],
  repo:m=>[m.repo.toLowerCase()],
  hidden:m=>[hiddenPrs.has(m.id)?"yes":"no"],
};
const SINGLE=new Set(["review","ci","size","author","repo","hidden"]);
const NUM={
  lines:[m=>m.lines,[["<10","unter 10 Zeilen"],["<100","unter 100 Zeilen"],["<500","unter 500 Zeilen"],[">=1000","ab 1.000 Zeilen"]]],
  files:[m=>m.eff?.files,[["<5","unter 5 Dateien"],["<20","unter 20 Dateien"],[">=50","ab 50 Dateien"]]],
  age:[m=>m.age,[["<7","jünger als 7 Tage"],[">14","älter als 14 Tage"],[">30","älter als 30 Tage"]]],
};
// Every listed PR is the viewer's own or one they are asked to review, so the author tells the two apart.
const BUILTIN=[
  {id:"reviews",name:"Reviews",q:"-author:@me",kind:"Review angefragt",one:"Review",many:"Reviews",rest:["wartet auf dich.","warten auf dich."],none:"Keine Reviews offen."},
  {id:"mine",name:"Meine PRs",q:"author:@me",kind:"Meine PRs",one:"PR",many:"PRs",rest:["von dir ist offen.","von dir sind offen."],none:"Keine eigenen PRs offen."},
];
const STORE="kranich.filters",HIDE="kranich.hidden";

let org="",viewer="",model=null,focused=false,LONG=new Set();
// Per data-driven key: lower-case value → spelling on GitHub.
let shown={author:new Map(),repo:new Map()};
const input=$("#q");

function load(){
  try{const v=JSON.parse(localStorage.getItem(STORE)||"[]");return Array.isArray(v)?v.filter(f=>f&&typeof f.id==="string"&&typeof f.name==="string"&&typeof f.q==="string"&&!BUILTIN.some(b=>b.id===f.id)):[]}
  catch{return []}
}
function store(){try{localStorage.setItem(STORE,JSON.stringify(saved))}catch{}}
let saved=load();
function loadHidden(){
  try{const v=JSON.parse(localStorage.getItem(HIDE)||"[]");return new Set(Array.isArray(v)?v.filter(id=>typeof id==="string"):[])}
  catch{return new Set()}
}
let hiddenPrs=loadHidden();
const tabs=()=>[...BUILTIN,...saved];
const tabOf=id=>tabs().find(t=>t.id===id)||BUILTIN[0];
const state={tab:"reviews",q:BUILTIN[0].q};

const unquote=s=>s.replace(/"/g,"");
const quote=s=>/[\s,]/.test(s)?`"${s}"`:s;
function tokenize(text){
  const out=[],re=/(?:"[^"]*"?|[^\s"])+/g;let m;
  while((m=re.exec(text)))out.push({raw:m[0],start:m.index,end:m.index+m[0].length});
  return out;
}
const clean=text=>tokenize(text).map(t=>t.raw).join(" ");
const splitValues=s=>(s.match(/(?:"[^"]*"?|[^,"])+/g)||[]).map(v=>unquote(v).trim()).filter(Boolean);
function range(v){
  let m=/^(\d+)\.\.(\d+)$/.exec(v);
  if(m)return n=>n>=+m[1]&&n<=+m[2];
  m=/^(<=|>=|<|>|=)?(\d+)$/.exec(v);
  if(!m)return null;
  const x=+m[2];
  return {"<":n=>n<x,"<=":n=>n<=x,">":n=>n>x,">=":n=>n>=x}[m[1]]||(n=>n===x);
}
// `live` marks the token under the caret: while it is not yet a complete filter it is left out instead of reported.
function parse(t,live){
  let s=t.raw,neg=false;
  if(s[0]==="-"){neg=true;s=s.slice(1)}
  const tok={...t,neg};
  const m=/^([a-z][a-z-]*):(.*)$/i.exec(s);
  if(!m){
    const text=unquote(s).toLowerCase();
    return text?{...tok,test:x=>x.hay.includes(text)}:tok;
  }
  const key=m[1].toLowerCase(),vals=splitValues(m[2]);
  tok.key=key;
  const fail=err=>live?tok:{...tok,err};
  if(!KEYSET.has(key))return fail(`Unbekannter Filter „${key}:“. Text mit Doppelpunkt in Anführungszeichen setzen.`);
  if(!vals.length)return fail(`„${key}:“ braucht einen Wert.`);
  if(NUM[key]){
    const preds=vals.map(range),bad=vals.find((v,i)=>!preds[i]),get=NUM[key][0];
    if(bad!==undefined)return fail(`„${bad}“ ist keine Zahl und kein Bereich wie <100 oder 10..50.`);
    return {...tok,vals,norm:vals,test:x=>{const n=get(x);return n!=null&&preds.some(p=>p(n))}};
  }
  let norm=vals.map(v=>v.toLowerCase());
  if(ENUM[key]){
    const known=new Set(ENUM[key].map(e=>e[0])),bad=norm.find(v=>!known.has(v));
    if(bad!==undefined)return fail(`Unbekannter Wert „${bad}“ für „${key}:“.`);
    if(key==="sort")return {...tok,vals,norm};
  }else{
    norm=norm.map(v=>v==="@me"?viewer:v.replace(/^@/,""));
    if(live&&norm.some(v=>v!==viewer&&!shown[key].has(v)))return tok;
  }
  const set=new Set(norm),get=VALUES[key];
  return {...tok,vals,norm,test:x=>get(x).some(v=>set.has(v))};
}
function compile(text,caret=null){
  const tokens=tokenize(text).map(t=>parse(t,caret!==null&&t.start<caret&&caret<=t.end));
  // A PR has one value for these keys, so several filters of one key widen the result, like the checkboxes do.
  const all=[],any=new Map();
  // A hidden PR only matches a query that asks about hidden PRs.
  const veil=!tokens.some(t=>t.key==="hidden"&&t.test);
  for(const t of tokens)if(t.test)!t.neg&&SINGLE.has(t.key)?(any.get(t.key)||any.set(t.key,[]).get(t.key)).push(t):all.push(t);
  return {
    tokens,
    // The query without a filter that is still being typed.
    text:tokens.filter(t=>t.test||t.norm||t.err).map(t=>t.raw).join(" "),
    sort:tokens.findLast(t=>t.key==="sort"&&t.norm)?.norm[0]||"oldest",
    errors:[...new Set(tokens.filter(t=>t.err).map(t=>t.err))],
    // `skip` leaves out the positive filters of one key, for the counts next to that key's own options.
    match:(m,skip)=>(!veil||skip==="hidden"||!hiddenPrs.has(m.id))&&all.every(t=>(skip&&t.key===skip&&!t.neg)||t.test(m)!==t.neg)&&[...any].every(([key,ts])=>key===skip||ts.some(t=>t.test(m))),
  };
}
// Rewrites the positive filters of one key into a single token; `change` edits a map of normalised value → written value.
function rewrite(text,key,change){
  const q=compile(text),own=q.tokens.filter(t=>t.key===key&&!t.neg&&t.norm),pairs=new Map();
  for(const t of own)t.norm.forEach((n,i)=>{if(!pairs.has(n))pairs.set(n,t.vals[i])});
  change(pairs);
  const tok=pairs.size?`${key}:${[...pairs.values()].map(quote).join(",")}`:"",out=[];
  let placed=false;
  for(const t of q.tokens){
    if(!own.includes(t)){out.push(t.raw);continue}
    if(!placed&&tok)out.push(tok);
    placed=true;
  }
  if(!placed&&tok)out.push(tok);
  return out.join(" ");
}

function toHash(id,q){
  const t=tabOf(id);
  return "#/"+encodeURIComponent(t.id)+(q!==undefined&&clean(q)!==clean(t.q)?"?"+new URLSearchParams({q:q.trim()}):"");
}
function fromHash(){
  const m=/^#\/([^?]*)(?:\?(.*))?$/.exec(location.hash);
  let id="";
  try{id=decodeURIComponent(m?.[1]||"")}catch{}
  const t=tabOf(id),u=new URLSearchParams(m?.[2]||"");
  state.tab=t.id;state.q=u.has("q")?u.get("q"):t.q;
}

const isBot=p=>/\[bot\]$/.test(p.user?.login||"");
function days(iso,now){const a=new Date(iso),t=new Date(now);return Math.round((new Date(t.getFullYear(),t.getMonth(),t.getDate())-new Date(a.getFullYear(),a.getMonth(),a.getDate()))/864e5)}
function repoOf(p){return p.repository_url?p.repository_url.split("/").pop():(p.html_url||"").split("/")[4]}
function stat(x){
  if(!x)return "none";
  const has=s=>(x.reviews||[]).some(r=>r.state===s);
  return x.decision==="CHANGES_REQUESTED"||has("CHANGES_REQUESTED")?"changes":x.decision==="APPROVED"||(!x.decision&&has("APPROVED"))?"approved":has("APPROVED")?"partial":"none";
}
function group(repo,list,all,det,roles,now){
  const byNum=new Map(all.map(p=>[p.number,p])),byHead=new Map(all.filter(p=>!LONG.has(p.head?.ref)).map(p=>[p.head?.ref,p]));
  const listed=new Map(list.map(p=>[p.number,p]));
  const up=p=>{const q=p.base&&byHead.get(p.base.ref);return q&&q.number!==p.number?q:null};
  const depth=p=>{let n=0,q=p;const seen=new Set([p.number]);while((q=up(q))&&!seen.has(q.number)){seen.add(q.number);n++}return n};
  const comps=new Map();
  for(const s of list){
    let p=byNum.get(s.number)||s;const chain=[],seen=new Set();
    while(p&&!seen.has(p.number)){seen.add(p.number);chain.push(p);p=up(p)}
    const root=chain[chain.length-1],c=comps.get(root.number)||{root,m:new Map()};
    chain.forEach(q=>c.m.set(q.number,q));comps.set(root.number,c);
  }
  return [...comps.values()].map(c=>{
    const members=[...c.m.values()].map(p=>{
      const q={...p,...listed.get(p.number)},x=det[repo+"#"+p.number],login=q.user?.login||"",g=x?.generated||{add:0,del:0,files:0};
      const eff=x?{add:Math.max(0,x.add-g.add),del:Math.max(0,x.del-g.del),files:Math.max(0,x.files-g.files),gen:g.add+g.del}:null;
      const lines=eff?eff.add+eff.del:null,role=roles.get(p.number)||null;
      return {id:repo+"#"+p.number,repo,p:q,det:x,eff,role,listed:!!role,depth:depth(p),parent:up(p)?.number??null,age:days(q.created_at,now),st:stat(x),lines,sz:x?SIZES.find(s=>lines<s[1])[0]:null,login,
        ci:CI_OF[x?.ci]||"none",own:x?.own||null,
        hay:[q.title,"#"+q.number,"@"+login,repo,q.head?.ref||""].join(" ").toLowerCase()};
    }).sort((a,b)=>a.depth-b.depth||a.p.number-b.p.number);
    const of=new Map(members.map(m=>[m.p.number,m]));
    members.forEach((m,i)=>{m.pos=i+1;m.below=of.get(m.parent)||null});
    const ref=c.root.base?.ref;
    return {repo,members,orphan:ref&&!LONG.has(ref)?ref:null};
  });
}
function build(d,now){
  const skip=new Set(d.skipRepos||[]),by={},roles={};
  for(const role of ["review","mine"])for(const p of d[role]||[]){
    const r=repoOf(p);
    if(!r||isBot(p)||p.draft||skip.has(r))continue;
    roles[r]??=new Map();
    if(!roles[r].has(p.number))(by[r]??=[]).push(p);
    roles[r].set(p.number,role);
  }
  return Object.keys(by).sort().flatMap(r=>group(r,by[r],d.repos?.[r]||[],d.details||{},roles[r],now));
}

function badge(s){
  const m=/^(feat|fix|chore|tests?|ci|refactor|docs|perf|build|style|revert|deps)(\([^)]*\))?(!)?:\s*/i.exec(s||"");
  if(!m)return ["",s||""];
  const ty=m[1].toLowerCase(),c=ty==="feat"?"feat":ty==="fix"?"fix":"x",sc=m[2]?m[2].slice(1,-1).trim():"";
  return [`<span class="cc cc-${c}">${esc(m[1]+(m[3]||""))}${sc?`<span class="scp">${esc(sc)}</span>`:""}</span>`,s.slice(m[0].length)];
}
const filesText=n=>`${nf.format(n)} ${n===1?"Datei":"Dateien"}`;
const plusMinus=(a,d)=>`<span class="add">+${nf.format(a)}</span> <span class="del">−${nf.format(d)}</span>`;
const TIP_FILES=8;
const icon=d=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const EYE=icon(`<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>`);
const EYE_OFF=icon(`<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><path d="m4 3 16 18"/>`);
function sizeTip(m){
  const x=m.det,e=m.eff,g=x.generated,list=g.list||[];
  const line=(label,a,d,n,cls="")=>`<span class="${cls}">${label}</span><span class="diff">${plusMinus(a,d)}</span><span class="n">${n===null?"":filesText(n)}</span>`;
  return `<div class="tip" role="tooltip">${line("Gezählt",e.add,e.del,e.files)}${line("Nicht gezählt, weil generiert",g.add,g.del,g.files)}`
    +list.slice(0,TIP_FILES).map(f=>line(esc(f.path),f.add,f.del,null,"path")).join("")
    +(g.files>Math.min(list.length,TIP_FILES)?`<span class="path more">und ${filesText(g.files-Math.min(list.length,TIP_FILES)).replace("Datei","weitere Datei")}</span>`:"")
    +`<i></i>${line("Gesamt auf GitHub",x.add,x.del,x.files,"total")}</div>`;
}
// `hit` is false for a base that is only shown because a matching PR is stacked on it.
function row(m,inStack,hit,orphan){
  const p=m.p,x=m.det,e=m.eff,off=hiddenPrs.has(m.id),[cc,text]=badge(p.title),sub=[`<span class="num">#${esc(p.number)}</span>`],tags=[];
  if(m.role!=="mine"&&m.login)sub.push("@"+esc(m.login));
  if(!m.listed)tags.push(p.draft?"Draft, Basis":"Basis, nicht in deiner Liste");
  else if(!hit)tags.push(off?"Basis, ausgeblendet":"Basis, ausgefiltert");
  else if(off)tags.push("Ausgeblendet");
  const reviewed=m.role!=="mine"&&m.own&&new Date(m.own.at);
  if(reviewed)tags.push("Von dir reviewt"+(isNaN(reviewed)?"":" am "+reviewed.toLocaleDateString("de-DE",{day:"2-digit",month:"2-digit"})));
  if(orphan)tags.push("Basis-Branch "+orphan+" ohne PR");
  const [ciClass,ciGlyph,ciLabel]=CI[m.ci];
  const who=(x?.reviews||[]).filter(r=>r.state==="APPROVED"||r.state==="CHANGES_REQUESTED")
    .map(r=>`<span><b class="${r.state==="APPROVED"?"add":"del"}">${r.state==="APPROVED"?"✓":"✕"}</b> ${esc(r.login)}</span>`).join("");
  const opened=new Date(p.created_at);
  return `<li class="pr${hit?"":" ctx"}">`
    +`<div class="main">${inStack?`<span class="pos">${m.pos}</span>`:""}<div class="t">${cc}<a href="${esc(href(p.html_url))}" target="_blank" rel="noopener">${esc(text)}</a></div>`
    +`<div class="sub">${sub.join(`<span class="sep">·</span>`)}${tags.map(t=>`<span class="tag">${esc(t)}</span>`).join("")}</div></div>`
    +`<div class="status">${x?`<span class="chip chip-${m.st}">${LABEL[m.st]}</span>${who?`<div class="by">${who}</div>`:""}`:""}</div>`
    +`<div class="ci ci-${ciClass}">${x?`<span aria-hidden="true" title="${ciLabel}">${ciGlyph}</span><span class="sr">${ciLabel}</span>`:""}</div>`
    +`<div class="size${e?.gen?" has-tip":""}"${e?.gen?` tabindex="0"`:""}>${x?`<span class="sz sz-${m.sz.toLowerCase()}"${e.gen?"":` title="${SIZE_TEXT[m.sz]}"`}>${m.sz}</span><span class="diff">${plusMinus(e.add,e.del)}</span><div class="files">${filesText(e.files)}</div>${e.gen?sizeTip(m):""}`:""}</div>`
    +`<div class="age${m.age>30?" old":m.age>14?" warn":""}"${isNaN(opened)?"":` title="Geöffnet am ${opened.toLocaleDateString("de-DE")}"`}>${m.age} T${m.listed?`<button type="button" class="hide" data-hide="${esc(m.id)}" aria-label="#${esc(p.number)} ${off?"wieder einblenden":"ausblenden"}" title="${off?"Wieder einblenden":"Ausblenden"}">${off?EYE:EYE_OFF}</button>`:""}</div></li>`;
}
function entry(e){
  const it=e.it,total=it.members.length;
  if(total===1)return row(e.rows[0],false,true,it.orphan);
  return `<li class="stack"><p class="stack-h">Stack · ${e.rows.length<total?`${e.rows.length} von ${total}`:total} PRs${it.orphan?` · Basis-Branch <code>${esc(it.orphan)}</code> ohne PR`:""}</p><ol>${e.rows.map(m=>row(m,true,e.hit.has(m),null)).join("")}</ol></li>`;
}

let tabsHtml="";
function draw(){
  const tab=tabOf(state.tab);
  if(input.value!==state.q)input.value=state.q;
  const q=compile(state.q,focused?input.selectionStart:null),bare=q.text,mod=bare!==clean(tab.q);
  $("#sort").value=q.sort;
  $("#kind").textContent=(tab.kind||tab.name)+(mod?" · angepasst":"");
  $("#qerr").textContent=q.errors.join(" ");
  $("#reset").hidden=!mod;
  $("#savewrap").hidden=!mod||!bare||q.errors.length>0;
  if($("#savewrap").hidden)closeSave();
  const listed=model?model.flatMap(it=>it.members.filter(m=>m.listed)):null;
  const html=tabs().map(t=>{
    const on=t.id===tab.id,c=compile(t.q);
    return `<a href="${esc(toHash(t.id))}"${on?` aria-current="page"`:""} title="${esc(t.q)}">${esc(t.name)}<span class="n">${listed?listed.filter(m=>c.match(m)).length:""}</span></a>`
      +(on&&!t.kind?`<button type="button" class="del" data-del="${esc(t.id)}" aria-label="Filter ${esc(t.name)} löschen" title="Filter löschen">×</button>`:"");
  }).join("");
  if(html!==tabsHtml){
    $("#tabs").innerHTML=tabsHtml=html;
    ($("#tabs .del")||$("#tabs [aria-current]"))?.scrollIntoView({block:"nearest",inline:"nearest"});
  }
  if(!listed)return;
  document.title=`(${listed.filter(m=>m.role==="review"&&!hiddenPrs.has(m.id)).length}) Kranich`;

  const within=compile(tab.q),scope=listed.filter(m=>within.match(m));
  let picked=0;
  // Without `opts` the options come from the PRs: every value within the tab's own filter or the current query, plus whatever is selected.
  const facet=(key,title,opts,min=2)=>{
    const chosen=c=>c.tokens.filter(t=>t.key===key&&!t.neg&&t.test).flatMap(t=>t.norm);
    const n=new Map(),on=new Set(chosen(q)),fixed=new Set(chosen(within));
    picked+=[...on].filter(v=>!fixed.has(v)).length;
    for(const m of listed)if(q.match(m,key))for(const v of VALUES[key](m))if(v)n.set(v,(n.get(v)||0)+1);
    opts??=[...new Set([...scope.flatMap(m=>VALUES[key](m)),...n.keys(),...on])].filter(Boolean).sort((a,b)=>a.localeCompare(b))
      .map(v=>[v,`<span class="l">${key==="author"?"@":""}${esc(shown[key].get(v)||v)}</span>`]);
    if(opts.length<min)return "";
    return `<fieldset class="facet"><legend>${title}</legend>${opts.map(([v,label])=>{
      const c=n.get(v)||0,chk=on.has(v);
      return `<label class="opt${c||chk?"":" zero"}"><input type="checkbox" id="f-${key}-${esc(v)}" data-k="${key}" data-v="${esc(v)}"${chk?" checked":""}>${label}<span class="c">${c}</span></label>`;
    }).join("")}</fieldset>`;
  };
  const focus=document.activeElement?.id||"";
  $("#facets").innerHTML=!listed.length?"":[
    facet("review","Review",STATUS.map(([k,l])=>[k,`<i class="dot dot-${k}"></i><span class="l">${l}</span>`])),
    facet("ci","CI",Object.entries(CI).filter(([k])=>k!=="none"||scope.some(m=>m.ci==="none")).map(([k,[cls,glyph,,l]])=>[k,`<span class="ci ci-${cls}"><span aria-hidden="true">${glyph}</span></span><span class="l">${l}</span>`])),
    facet("repo","Repository"),
    facet("size","Größe",SIZES.map(([k,,l])=>[k.toLowerCase(),`<span class="sz sz-${k.toLowerCase()}">${k}</span><span class="l dim">${l}</span>`])),
    facet("author","Autor"),
    listed.some(m=>hiddenPrs.has(m.id))||q.tokens.some(t=>t.key==="hidden"&&t.test)?facet("hidden","Ausgeblendet",[["yes",`<span class="l">Nur ausgeblendete</span>`]],1):"",
  ].join("");
  if(focus.startsWith("f-"))document.getElementById(focus)?.focus();
  $("#ftoggle").textContent=picked?`Filter (${picked})`:"Filter";

  const by=new Map();let hits=0;
  for(const it of model){
    const hit=new Set(it.members.filter(m=>m.listed&&q.match(m)));
    if(!hit.size)continue;
    hits+=hit.size;
    const show=new Set(hit);
    for(const h of hit)for(let b=h.below;b&&!show.has(b);b=b.below)show.add(b);
    (by.get(it.repo)||by.set(it.repo,[]).get(it.repo)).push({it,hit,rows:it.members.filter(m=>show.has(m)),key:SORT_KEY[q.sort]([...hit]),n:hit.size});
  }
  const prs=hits===1?"PR":"PRs";
  $("#vt").innerHTML=!listed.length?"Keine offenen PRs."
    :mod?(!hits?"Kein PR passt zum Filter.":`<mark>${hits} ${prs}</mark> ${!bare?"insgesamt.":hits===1?"passt zum Filter.":"passen zum Filter."}`)
    :tab.kind?(hits?`<mark>${hits} ${hits===1?tab.one:tab.many}</mark> ${tab.rest[hits===1?0:1]}`:tab.none)
    :hits?`<mark>${hits} ${prs}</mark> in „${esc(tab.name)}“.`:`Kein PR in „${esc(tab.name)}“.`;
  const veiled=listed.filter(m=>hiddenPrs.has(m.id)&&!q.match(m)&&q.match(m,"hidden")).length;
  $("#list").innerHTML=!hits?(veiled?`<p class="empty">${veiled} ${veiled===1?"PR ist":"PRs sind"} ausgeblendet. <button type="button" class="link" data-show-hidden>Anzeigen</button></p>`:mod&&listed.length?`<p class="empty">Kein PR passt zum Filter.</p>`:""):[...by].map(([repo,es])=>{
    es.sort((a,b)=>a.key-b.key||a.rows[0].p.number-b.rows[0].p.number);
    const n=es.reduce((s,e)=>s+e.n,0);
    return `<section class="repo"><div class="repo-h"><h2><a href="https://github.com/${encodeURIComponent(org)}/${encodeURIComponent(repo)}/pulls" target="_blank" rel="noopener">${esc(org)}/<b>${esc(repo)}</b></a><span class="n">${n}</span></h2><span class="col">Status</span><span class="col">CI</span><span class="col">Größe</span><span class="col r">Alter</span></div><ul class="list">${es.map(entry).join("")}</ul></section>`;
  }).join("");
}
function sync(){history.replaceState(null,"",toHash(state.tab,state.q));draw()}
function go(id){history.pushState(null,"",toHash(id));fromHash();closeAc();draw()}

// Suggestions for the token under the caret: keys first, then the values of the key.
const ac={items:[],i:-1,start:0,end:0,sig:""};
function candidates(key){
  if(NUM[key])return NUM[key][1].map(([value,hint])=>({value,hint}));
  if(ENUM[key])return ENUM[key].map(([value,hint])=>({value,hint}));
  if(!shown[key])return [];
  const list=[...shown[key].values()].sort((a,b)=>a.localeCompare(b)).map(value=>({value,hint:""}));
  return key==="author"&&viewer?[{value:"@me",hint:"du"},...list]:list;
}
function suggest(force){
  const text=input.value,caret=input.selectionStart??text.length;
  const t=tokenize(text).find(t=>t.start<caret&&caret<=t.end)||{start:caret,end:caret};
  let part=text.slice(t.start,caret),neg="",items=[];
  if(part[0]==="-"){neg="-";part=part.slice(1)}
  const colon=part.indexOf(":");
  if(part[0]==='"'){
    // Quoted text is never a filter.
  }else if(colon<0){
    const p=part.toLowerCase();
    if(p||force)items=KEYS.filter(([k])=>k.startsWith(p)).map(([k,hint])=>({label:k+":",hint,text:neg+k+":",more:true}));
  }else{
    const key=part.slice(0,colon).toLowerCase(),rest=part.slice(colon+1),cut=rest.lastIndexOf(",")+1;
    const head=rest.slice(0,cut),frag=unquote(rest.slice(cut)).toLowerCase(),taken=new Set(splitValues(head).map(v=>v.toLowerCase()));
    const others=compile(text.slice(0,t.start)+" "+text.slice(t.end));
    const pool=model?model.flatMap(it=>it.members.filter(m=>m.listed&&others.match(m,SINGLE.has(key)?key:undefined))):[];
    items=candidates(key).filter(c=>{const v=c.value.toLowerCase();return !taken.has(v)&&(v.includes(frag)||("@"+v).startsWith(frag))}).map(c=>{
      const one=key==="sort"?null:compile(key+":"+quote(c.value));
      return {label:c.value,hint:c.hint,count:one?pool.filter(m=>one.match(m)).length:undefined,text:neg+key+":"+head+quote(c.value),lead:c.value.toLowerCase().startsWith(frag)};
    }).filter(it=>ENUM[key]||NUM[key]||frag||it.count>0).sort((a,b)=>b.lead-a.lead);
    if(items.length===1&&items[0].label.toLowerCase()===frag)items=[];
  }
  ac.items=items.slice(0,12);ac.i=-1;ac.start=t.start;ac.end=t.end;ac.sig=text+"\n"+caret;
  paint();
}
function paint(){
  const box=$("#ac"),open=ac.items.length>0;
  box.hidden=!open;input.setAttribute("aria-expanded",open);
  box.innerHTML=ac.items.map((it,i)=>`<li id="ac-${i}" role="option" aria-selected="${i===ac.i}" data-i="${i}"><span class="k">${esc(it.label)}</span><span class="h">${esc(it.hint||"")}</span>${it.count===undefined?"":`<span class="c">${it.count}</span>`}</li>`).join("");
  if(ac.i<0){input.removeAttribute("aria-activedescendant");return}
  input.setAttribute("aria-activedescendant","ac-"+ac.i);
  document.getElementById("ac-"+ac.i)?.scrollIntoView({block:"nearest"});
}
function closeAc(){ac.items=[];ac.i=-1;paint()}
function accept(i){
  const it=ac.items[i];
  if(!it)return;
  const text=input.value,after=text.slice(ac.end),gap=it.more||/^\s/.test(after)?"":" ";
  input.value=text.slice(0,ac.start)+it.text+gap+after;
  const pos=ac.start+it.text.length+(it.more?0:1);
  input.setSelectionRange(pos,pos);
  state.q=input.value;sync();suggest();
}
input.addEventListener("input",()=>{state.q=input.value;sync();suggest()});
input.addEventListener("keydown",e=>{
  const open=ac.items.length>0;
  if(e.key==="ArrowDown"||e.key==="ArrowUp"){
    e.preventDefault();
    if(!open)return suggest(true);
    const n=ac.items.length;
    ac.i=e.key==="ArrowDown"?(ac.i+1)%n:(ac.i<=0?n:ac.i)-1;paint();
  }else if(e.key==="Tab"&&open&&!e.shiftKey){e.preventDefault();accept(Math.max(ac.i,0))}
  else if(e.key==="Enter"&&open&&ac.i>=0){e.preventDefault();accept(ac.i)}
  else if(e.key==="Escape"){e.preventDefault();open?closeAc():input.blur()}
});
const moved=()=>{if(ac.sig!==input.value+"\n"+input.selectionStart){draw();suggest()}};
input.addEventListener("keyup",moved);
input.addEventListener("click",moved);
input.addEventListener("focus",()=>{focused=true;draw();suggest(!input.value.trim())});
input.addEventListener("blur",()=>{focused=false;closeAc();draw()});
$("#ac").addEventListener("mousedown",e=>{
  const li=e.target.closest("li");
  if(li){e.preventDefault();accept(+li.dataset.i)}
});

$("#sort").addEventListener("change",e=>{
  const v=e.target.value;
  state.q=rewrite(state.q,"sort",p=>{p.clear();if(v!=="oldest")p.set(v,v)});sync();
});
$("#facets").addEventListener("change",e=>{
  const {k,v}=e.target.dataset;
  if(!k)return;
  const on=e.target.checked;
  state.q=rewrite(state.q,k,p=>{on?p.set(v,shown[k]?.get(v)||v):p.delete(v)});sync();
});
$("#reset").addEventListener("click",()=>{state.q=tabOf(state.tab).q;sync()});
$("#ftoggle").addEventListener("click",e=>{e.currentTarget.setAttribute("aria-expanded",$("#facets").classList.toggle("open"))});

// Saved filters: saving under an existing name overwrites that filter.
const slug=s=>s.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"")||"filter";
function closeSave(){$("#savebox").hidden=true;$("#save").setAttribute("aria-expanded","false")}
$("#save").addEventListener("click",()=>{
  if(!$("#savebox").hidden)return closeSave();
  const tab=tabOf(state.tab),name=$("#savename");
  name.value=tab.kind?"":tab.name;$("#saveerr").textContent="";
  $("#savebox").hidden=false;$("#save").setAttribute("aria-expanded","true");
  name.focus();name.select();
});
$("#savebox").addEventListener("submit",e=>{
  e.preventDefault();
  const name=$("#savename").value.trim().replace(/\s+/g," "),same=t=>t.name.toLowerCase()===name.toLowerCase();
  if(!name)return;
  if(BUILTIN.some(same)){$("#saveerr").textContent=`„${name}“ ist fest eingebaut, bitte anders nennen.`;return}
  let f=saved.find(same);
  if(f)f.q=clean(state.q);
  else{
    let id=slug(name);
    for(let n=2;tabs().some(t=>t.id===id);n++)id=slug(name)+"-"+n;
    saved.push(f={id,name,q:clean(state.q)});
  }
  store();closeSave();note("");go(f.id);
});
$("#savebox").addEventListener("keydown",e=>{if(e.key==="Escape"){closeSave();$("#save").focus()}});
document.addEventListener("click",e=>{if(!e.target.closest("#savewrap"))closeSave()});
let undo=null,noteTimer=0;
function note(text,action){
  clearTimeout(noteTimer);undo=action||null;
  $("#note").hidden=!text;$("#note").firstElementChild.textContent=text;$("#undo").hidden=!action;
  if(text)noteTimer=setTimeout(()=>note(""),10_000);
}
$("#undo").addEventListener("click",()=>undo?.());
// Deleting a saved filter asks first, so there is no undo afterwards.
$("#tabs").addEventListener("click",e=>{
  const id=e.target.closest("[data-del]")?.dataset.del,f=saved.find(t=>t.id===id);
  if(!f)return;
  const dlg=$("#confirm");
  $("#confirmtext").textContent=`„${f.name}“ (${f.q}) wird aus deinen Tabs entfernt.`;
  dlg.returnValue="";
  dlg.addEventListener("close",()=>{if(dlg.returnValue==="ok")remove(f.id)},{once:true});
  dlg.showModal();
});
$("#confirm").addEventListener("click",e=>{if(e.target===e.currentTarget)e.currentTarget.close("cancel")});
function remove(id){
  const i=saved.findIndex(t=>t.id===id);
  if(i<0)return;
  const [f]=saved.splice(i,1);
  store();
  note(`Filter „${f.name}“ gelöscht.`);
  go("reviews");
}
// Hiding is kept in this browser; a hidden PR stays reachable through `hidden:yes`.
function setHidden(id,on,undone){
  on?hiddenPrs.add(id):hiddenPrs.delete(id);
  try{localStorage.setItem(HIDE,JSON.stringify([...hiddenPrs]))}catch{}
  note(undone?"":`${id} ${on?"ausgeblendet":"wieder eingeblendet"}.`,undone?null:()=>setHidden(id,!on,true));
  draw();
}
$("#list").addEventListener("click",e=>{
  if(e.target.closest("[data-show-hidden]")){state.q=rewrite(state.q,"hidden",p=>p.set("yes","yes"));return sync()}
  const b=e.target.closest("[data-hide]");
  if(!b)return;
  const id=b.dataset.hide,buttons=()=>[...document.querySelectorAll("#list .hide")],i=buttons().indexOf(b);
  setHidden(id,!hiddenPrs.has(id));
  // Focus stays on the PR, or moves to the row that took its place.
  const next=buttons();
  (next.find(n=>n.dataset.hide===id)||next[Math.min(i,next.length-1)]||$("#undo")).focus();
});
addEventListener("storage",e=>{
  if(e.key===STORE){saved=load();fromHash();draw()}
  if(e.key===HIDE){hiddenPrs=loadHidden();draw()}
});
addEventListener("hashchange",()=>{fromHash();closeSave();draw()});
document.addEventListener("keydown",e=>{
  const a=document.activeElement;
  const typing=a&&(a.tagName==="TEXTAREA"||a.tagName==="SELECT"||(a.tagName==="INPUT"&&a.type!=="checkbox"));
  if(e.key!=="/"||typing||e.metaKey||e.ctrlKey||e.altKey||$("#confirm").open)return;
  e.preventDefault();
  // A trailing space, so that typing starts a new filter instead of extending the last one.
  if(state.q&&!/\s$/.test(state.q))input.value=state.q+=" ";
  input.focus();input.setSelectionRange(input.value.length,input.value.length);
});

function render(d){
  org=d.org||"";viewer=(d.viewer||"").toLowerCase();LONG=new Set(d.longLived||[]);
  const skip=d.skipRepos||[];
  $("#org").textContent=org;
  $("#org").title=`Ohne Drafts, Bot-PRs${skip.length?" und "+skip.join(", "):""}`;
  model=build(d,Date.now());
  shown={author:new Map(),repo:new Map()};
  for(const it of model)for(const m of it.members)if(m.listed){shown.author.set(m.login.toLowerCase(),m.login);shown.repo.set(m.repo.toLowerCase(),m.repo)}
  draw();
}
function stamp(d,err){
  const t=new Date(d.fetchedAt),b=$("#refresh");
  b.classList.toggle("ok",!err);b.classList.toggle("err",!!err);
  b.title=err?"Letzte Aktualisierung fehlgeschlagen: "+err:"Jetzt aktualisieren"+(d.refreshMinutes?`, sonst alle ${d.refreshMinutes} Min.`:"");
  if(isNaN(t)){$("#stamp").textContent="";return}
  const today=t.toDateString()===new Date().toDateString();
  $("#stamp").innerHTML=`<span class="w">Stand </span>`+esc((today?"":t.toLocaleDateString("de-DE",{day:"2-digit",month:"2-digit"})+" ")+t.toLocaleTimeString("de-DE",{hour:"2-digit",minute:"2-digit"}));
}
const msg=s=>{$("#msg").textContent=s};
let last="";
async function poll(manual){
  try{
    const res=await fetch(manual?"api/refresh":"api/queue",{method:manual?"POST":"GET"});
    const body=await res.json().catch(()=>({}));
    if(!res.ok)throw new Error(body.error||`HTTP ${res.status}`);
    if(body.fetchedAt!==last){last=body.fetchedAt;render(body)}
    stamp(body,body.lastError);
    const stale=Date.now()-new Date(body.fetchedAt)>3*(body.refreshMinutes||5)*60_000;
    msg(!body.lastError?"":stale?"Daten veraltet, Aktualisierung schlägt fehl: "+body.lastError:manual?"Aktualisierung fehlgeschlagen: "+body.lastError:"");
  }catch(e){
    $("#refresh").classList.remove("ok");$("#refresh").classList.add("err");
    if(!model)$("#vt").textContent="Keine Daten.";
    msg("Laden fehlgeschlagen: "+e.message);
  }
}
let busy=false;
$("#refresh").addEventListener("click",async()=>{
  if(busy)return;
  busy=true;
  const b=$("#refresh");b.classList.add("busy");b.setAttribute("aria-busy","true");
  await Promise.all([poll(true),new Promise(r=>setTimeout(r,600))]);
  b.classList.remove("busy");b.removeAttribute("aria-busy");busy=false;
});
fromHash();
draw();
poll();
setInterval(()=>poll(),60_000);
document.addEventListener("visibilitychange",()=>{if(!document.hidden)poll()});
}
