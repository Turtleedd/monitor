{
const KEY='msm-v1',MAX=16;
const COLORS=['#1240e0','#e8452c','#0f9d8a','#c026d3','#f59e0b','#0891b2','#65a30d','#db2777','#7c3aed','#ea580c','#0d9488','#4f46e5','#b45309','#be123c','#15803d','#6b7280'];
const BLOCKS=['google.com','gmail.com','youtube.com/watch','facebook.com','instagram.com','x.com','twitter.com','linkedin.com','github.com','amazon.com','reddit.com','chatgpt.com','claude.ai','outlook.com','office.com','microsoft.com','apple.com','netflix.com','paypal.com','chase.com','bankofamerica.com','wellsfargo.com','slack.com','notion.so','discord.com','minecraft.net'];
const PICKS=[['Wikipedia','https://en.wikipedia.org/wiki/Special:Random'],['Map','https://www.openstreetmap.org/export/embed.html?bbox=-125,24,-66,50&layer=mapnik'],['Example','https://example.com']];
const I={back:'<path d="M15 18l-6-6 6-6"/>',fwd:'<path d="M9 18l6-6-6-6"/>',re:'<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',out:'<path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',max:'<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',x:'<path d="M6 6l12 12M18 6L6 18"/>',min:'<path d="M5 18h14"/>'};
const ic=n=>`<svg viewBox="0 0 24 24" aria-hidden="true">${I[n]}</svg>`;
const esc=s=>String(s).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const $=id=>document.getElementById(id);
const HELPER=location.protocol==='chrome-extension:'||document.documentElement.dataset.msmHelper==='1';
{const h=$('helper');h.textContent='';h.setAttribute('aria-label',HELPER?'Unblocker on':'Unblocker off');h.className=HELPER?'on':'';h.title=HELPER?'The Chrome helper is active, so sites that normally block embedding can load here.':'Sites like Google or Minecraft block embedding. Install the Chrome helper to load them here.';if(!HELPER&&location.hostname.endsWith('github.io'))h.href='https://github.com/Turtleedd/monitor#install-the-unblocker'}
let S;
try{S=JSON.parse(localStorage.getItem(KEY))}catch(e){}
const fresh=n=>({id:Date.now().toString(36)+Math.random().toString(36).slice(2,6),name:'Task '+n,url:'',every:0,zoom:1});
if(!S||!Array.isArray(S.p)||!S.p.length){S={layout:'grid',active:0,p:[1,2,3,4,5].map(fresh)};S.p[0].url=PICKS[0][1];S.p[1].url=PICKS[1][1]}
S.p=S.p.slice(0,MAX);
if((S.v|0)<7){S.p.forEach(p=>p.min=true);S.v=7}
S.p.forEach((p,i)=>{p.st={};p.id=p.id||fresh(i+1).id+i;p.hist=p.url?[p.url]:[];p.at=p.hist.length-1});
const save=()=>{try{localStorage.setItem(KEY,JSON.stringify({v:S.v,layout:S.layout,active:S.active,side:S.side,p:S.p.map(({id,name,url,every,zoom,min})=>({id,name,url,every,zoom,min}))}))}catch(e){}};
const norm=v=>{v=v.trim();if(!v)return'';if(!/^https?:\/\//i.test(v)){v=/\s/.test(v)||!/\./.test(v)?'https://www.bing.com/search?q='+encodeURIComponent(v):'https://'+v}
 const y=v.match(/youtube\.com\/watch\?v=([\w-]+)|youtu\.be\/([\w-]+)/);if(y)return'https://www.youtube.com/embed/'+(y[1]||y[2]);return v};
const blocked=u=>{try{const x=new URL(u),h=x.hostname.replace(/^www\./,''),hp=h+x.pathname;if(/youtube\.com\/embed/.test(hp))return false;return BLOCKS.some(b=>b.includes('/')?hp.startsWith(b):h===b||h.endsWith('.'+b))}catch(e){return false}};
const main=$('main'),tabs=$('tabs'),timers={},els={};
const idx=p=>S.p.indexOf(p);
const color=p=>{const used=S.p.map(q=>q.c);if(p.c==null||S.p.some(q=>q!==p&&q.c===p.c)){p.c=COLORS.findIndex((_,k)=>!used.includes(k));if(p.c<0)p.c=0}return COLORS[p.c]};
function build(p){
 const el=document.createElement('section');el.className='pane';
 el.innerHTML=`<div class="bar">
  <span class="dot" style="background:${color(p)}"></span>
  <input class="name" value="${esc(p.name)}" aria-label="Pane name">
  <button data-a="back" title="Back">${ic('back')}</button>
  <button data-a="fwd" title="Forward">${ic('fwd')}</button>
  <button data-a="re" title="Reload">${ic('re')}</button>
  <i class="br"></i>
  <form><input class="url" type="text" inputmode="url" autocomplete="off" spellcheck="false" placeholder="Type a web address or search" aria-label="Address"></form>
  <select class="every" title="Auto-refresh" aria-label="Auto-refresh">
   <option value="0">↻ Off</option><option value="30">↻ 30s</option><option value="60">↻ 1m</option><option value="300">↻ 5m</option><option value="900">↻ 15m</option>
  </select>
  <select class="zoom" title="Zoom" aria-label="Zoom">
   <option value="1">100%</option><option value="0.9">90%</option><option value="0.75">75%</option><option value="0.6">60%</option><option value="0.5">50%</option>
  </select>
  <span class="tools"><a data-a="out" title="Open in a new tab" target="_blank" rel="noopener">${ic('out')}</a><button data-a="min" title="Minimize (keeps running)">${ic('min')}</button><button data-a="max" title="Enlarge this pane">${ic('max')}</button><button data-a="close" title="Close this pane">${ic('x')}</button></span>
 </div>
 <div class="stage"></div>
 <div class="hint"><span class="stamp"></span><span>Pane blank? <a data-a="out2" target="_blank" rel="noopener">Open it in its own tab</a></span></div>`;
 const ev=el.querySelector('.every'),zm=el.querySelector('.zoom'),url=el.querySelector('.url'),nm=el.querySelector('.name');
 ev.id='every-'+p.id;zm.id='zoom-'+p.id;url.id='url-'+p.id;nm.id='name-'+p.id;el.id='pane-'+p.id;
 ev.value=String(p.every||0);zm.value=String(p.zoom||1);
 el.querySelector('form').onsubmit=e=>{e.preventDefault();go(p,url.value);url.blur()};
 url.onfocus=()=>url.select();
 ev.onchange=()=>{p.every=+ev.value;save();arm(p)};
 zm.onchange=()=>{p.zoom=+zm.value;save();render(p)};
 nm.onchange=()=>{p.name=nm.value.trim()||'Task '+(idx(p)+1);nm.value=p.name;save();drawTabs()};
 el.addEventListener('click',e=>{
  const t=e.target.closest('[data-a],[data-pick]');if(!t)return;
  if(t.dataset.pick)return go(p,PICKS[+t.dataset.pick][1]);
  const a=t.dataset.a;
  if(a==='back'&&p.at>0){p.at--;p.url=p.hist[p.at];save();render(p,true)}
  if(a==='fwd'&&p.at<p.hist.length-1){p.at++;p.url=p.hist[p.at];save();render(p,true)}
  if(a==='re')render(p,true);
  if(a==='try'){p.force=true;render(p,true)}
  if(a==='max')enlarge(el.classList.contains('big')?null:p);
  if(a==='close')close(p);
  if(a==='min')minimize(p,true);
 });
 if(p.min)el.classList.add('min');
 els[p.id]=el;return el;
}
const stamp=p=>{els[p.id].querySelector('.stamp').textContent=p.url?'Loaded '+new Date().toLocaleTimeString([],{hour:'numeric',minute:'2-digit',second:'2-digit'}):''};
function render(p,force){
 const el=els[p.id],st=el.querySelector('.stage');
 el.querySelector('.url').value=p.url;
 el.querySelectorAll('[data-a=out],[data-a=out2]').forEach(a=>p.url?a.href=p.url:a.removeAttribute('href'));
 el.querySelector('[data-a=back]').disabled=p.at<=0;
 el.querySelector('[data-a=fwd]').disabled=p.at>=p.hist.length-1;
 el.querySelector('.hint').style.display=p.url?'':'none';
 if(!p.url){setSt(p,{state:'empty'});st.innerHTML=`<div class="empty"><b>Nothing here yet</b><span>Type an address above, or try one of these</span><div class="picks">${PICKS.map((k,j)=>`<button data-pick="${j}">${k[0]}</button>`).join('')}</div></div>`;stamp(p);return}
 if(!HELPER&&blocked(p.url)&&!p.force){st.innerHTML=`<div class="note"><b>This site won't show inside a pane</b><span>${esc(new URL(p.url).hostname)} blocks being embedded in other pages, so it would load blank here.</span><a href="${esc(p.url)}" target="_blank" rel="noopener">Open it in its own tab</a><button data-a="try">Try embedding anyway</button></div>`;setSt(p,{state:'blocked'});stamp(p);return}
 let f=st.querySelector('iframe');
 if(!f){st.innerHTML='';f=document.createElement('iframe');f.allow='fullscreen; clipboard-write; autoplay';f.onload=()=>{if(f.src==='about:blank')return;setSt(p,{state:'loaded',at:Date.now(),err:''});if(HELPER){const t=Date.now();p.loadT=t;setTimeout(()=>{if(p.loadT===t&&!p.st.live&&p.st.state==='loaded')setSt(p,{err:"page didn't load"})},9000)}};st.appendChild(f)}
 f.title=p.name;
 const z=+p.zoom||1;f.style.transform=`scale(${z})`;f.style.width=f.style.height=(100/z)+'%';
 if(force||f.dataset.u!==p.url){f.dataset.u=p.url;setSt(p,{state:'loading',title:'',live:'',captcha:'',signin:false});f.src='about:blank';requestAnimationFrame(()=>f.src=p.url)}
 stamp(p);
}
function go(p,u){u=norm(u);if(!u)return;p.hist=p.hist.slice(0,p.at+1);p.hist.push(u);p.at=p.hist.length-1;p.url=u;p.force=false;save();render(p,true)}
function arm(p){clearInterval(timers[p.id]);const s=+p.every;if(s)timers[p.id]=setInterval(()=>p.url&&!document.hidden&&render(p,true),s*1000)}
function fit(){
 const V=S.p.filter(p=>!p.min),n=V.length,l=S.layout;main.className=l+(main.querySelector('.big')?' max':'');
 main.style.gridTemplateColumns=main.style.gridTemplateRows='';
 S.p.forEach(p=>{els[p.id].style.gridColumn='';els[p.id].classList.toggle('lead',p===V[0])});
 const mob=innerWidth<=800,act=S.p[S.active];
 document.body.classList.toggle('board',n===0||(mob&&(!act||act.min)));
 $('allMin').hidden=true;
 if(l==='cols'||innerWidth<=800)return;
 const W=main.clientWidth||innerWidth,H=main.clientHeight||innerHeight,cells=l==='focus'&&n>1?n+3:n;
 let c=Math.max(1,Math.min(cells,Math.round(Math.sqrt(cells*W/H/1.1))));if(l==='focus'&&n>1)c=Math.max(c,3);
 const r=Math.ceil(cells/c);
 main.style.gridTemplateColumns=`repeat(${c},minmax(0,1fr))`;main.style.gridTemplateRows=`repeat(${r},minmax(0,1fr))`;
 // stretch the last row so there are no holes
 if(l==='grid'){const rem=n%c;if(rem){const last=V.slice(n-rem);main.style.gridTemplateColumns=`repeat(${c*rem},minmax(0,1fr))`;V.forEach(p=>els[p.id].style.gridColumn='span '+rem);last.forEach(p=>els[p.id].style.gridColumn='span '+c)}}
}
function enlarge(p){Object.values(els).forEach(e=>{e.classList.remove('big');e.querySelector('[data-a=max]').title='Enlarge this pane'});if(p){els[p.id].classList.add('big');els[p.id].querySelector('[data-a=max]').title='Back to all panes'}fit()}
function layout(l){S.layout=l;document.querySelectorAll('.seg button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.l===l));save();fit()}
function tab(i){S.active=Math.max(0,Math.min(i,S.p.length-1));S.p.forEach((p,j)=>els[p.id].classList.toggle('on',j===S.active));tabs.querySelectorAll('[role=tab]').forEach((b,j)=>{b.setAttribute('aria-selected',j===S.active);if(j===S.active&&innerWidth<=800)b.scrollIntoView({block:'nearest',inline:'nearest'})});save();if(typeof fit==='function'&&els[S.p[S.active]?.id])fit()}
function drawTabs(){
 tabs.innerHTML=S.p.map(p=>`<button role="tab" id="tab-${p.id}"><span class="dot" style="background:${COLORS[p.c]}"></span>${esc(p.name)}</button>`).join('')+`<button id="tabAdd" title="Add a pane">+ Add</button>`;
 tabs.querySelectorAll('[role=tab]').forEach((b,i)=>b.onclick=()=>tab(i));
 $('tabAdd').onclick=add;
 const full=S.p.length>=MAX;$('add').disabled=$('tabAdd').disabled=$('sideAdd').disabled=full;
 $('add').title=full?`You can have up to ${MAX} tasks`:'Add a task';
 $('count').textContent=S.p.length+(S.p.length===1?' task':' tasks');
 tab(S.active);drawSide();
}
function add(){
 if(S.p.length>=MAX)return;
 const used=new Set(S.p.map(p=>p.name));let k=S.p.length+1;while(used.has('Task '+k))k++;
 const p=fresh(k);p.st={};p.hist=[];p.at=-1;S.p.push(p);main.appendChild(build(p));render(p);
 save();enlarge(null);drawTabs();tab(S.p.length-1);els[p.id].querySelector('.url').focus();
}
let undoT,undone;
function close(p){
 const i=idx(p);if(i<0)return;
 clearInterval(timers[p.id]);els[p.id].remove();delete els[p.id];S.p.splice(i,1);
 if(!S.p.length){const q=fresh(1);q.st={};q.hist=[];q.at=-1;S.p.push(q);main.appendChild(build(q));render(q)}
 if(S.active>=i&&S.active>0)S.active--;
 save();enlarge(null);drawTabs();
 undone={p,i};$('undoText').textContent=`Closed ${p.name}`;$('undo').classList.add('on');
 clearTimeout(undoT);undoT=setTimeout(()=>$('undo').classList.remove('on'),6000);
}
$('undoBtn').onclick=()=>{
 if(!undone||S.p.length>=MAX)return;const {p,i}=undone;undone=null;$('undo').classList.remove('on');
 if(S.p.length===1&&!S.p[0].url){els[S.p[0].id].remove();delete els[S.p[0].id];S.p=[]}
 const at=Math.min(i,S.p.length);S.p.splice(at,0,p);const el=build(p);main.insertBefore(el,main.children[at]||null);
 render(p,true);arm(p);save();drawTabs();tab(at);fit();
};
S.p.forEach(p=>{main.appendChild(build(p));render(p);arm(p)});
document.querySelectorAll('.seg button').forEach(b=>b.onclick=()=>layout(b.dataset.l));
$('reloadAll').onclick=()=>S.p.forEach(p=>p.url&&render(p,true));
$('add').onclick=add;
$('allForm').onsubmit=e=>{e.preventDefault();const v=$('allUrl').value;if(!norm(v))return;S.p.forEach(p=>go(p,v));$('allUrl').blur()};

// ---- minimize, status and sidebar ----
function minimize(p,on){p.min=on;if(!on)S.active=idx(p);if(!on)tab(idx(p));els[p.id].classList.toggle('min',on);if(on&&els[p.id].classList.contains('big'))enlarge(null);save();fit();drawSide()}
function ago(t){if(!t)return'';const s=Math.round((Date.now()-t)/1000);return s<60?'just now':s<3600?Math.floor(s/60)+' min ago':Math.floor(s/3600)+' h ago'}
var alertsOn=false,actx;
function setSt(p,o){
 const was=!!p.st.captcha;Object.assign(p.st,o);
 const now=!!p.st.captcha,el=els[p.id];
 if(el)el.classList.toggle('alert',now);
 if(now&&!was)alarm(p);
 drawSide();
}
function alarm(p){
 if(p.min)minimize(p,false);side(true);
 const n=S.p.filter(q=>q.st.captcha).length;document.title=n?`(${n}) Needs you - Multi-site monitor`:'Multi-site monitor';
 if(!alertsOn)return;
 try{actx=actx||new AudioContext();const o=actx.createOscillator(),g=actx.createGain();o.frequency.value=880;g.gain.value=.08;o.connect(g).connect(actx.destination);o.start();o.stop(actx.currentTime+.25)}catch(e){}
 try{if(window.Notification&&Notification.permission==='granted'&&(document.hidden||p.min))new Notification(p.name+' needs you',{body:(p.st.captcha||'A robot check')+' is waiting to be solved.'})}catch(e){}
}
function label(p){
 const s=p.st;
 if(s.captcha)return['bad','Needs you: '+s.captcha];
 if(s.err)return['bad','Error: '+s.err];
 if(s.signin)return['warn','Asking you to sign in'];
 if(s.state==='blocked')return['warn','Blocked from embedding'];
 if(s.state==='loading')return['','Loading...'];
 if(s.state==='loaded')return['ok',p.min?'Running':'Open'];
 return['','Empty'];
}
function drawSide(){
 const L=$('list');if(!L)return;
 const need=S.p.filter(p=>p.st.captcha).length;
 $('needCount').textContent=need?need+' need you':'';
 document.title=need?`(${need}) Needs you - Multi-site monitor`:'Multi-site monitor';
 L.innerHTML=S.p.map(p=>{const [k,t]=label(p),s=p.st,u=s.live||p.url;let h='';try{h=u?new URL(u).hostname.replace(/^www\./,''):''}catch(e){}
  return `<li class="item ${s.captcha||s.err?'alert':''} ${p.min?'':'open'}" data-id="${esc(p.id)}" tabindex="0" title="${p.min?'Click to open':'Click to minimize'}">
   <div class="it"><span class="dot" style="background:${COLORS[p.c]}"></span><b>${esc(p.name)}</b><span class="st ${k}">${esc(t)}</span><button data-s="close" title="Close this pane" aria-label="Close ${esc(p.name)}">×</button></div>
   ${s.title?`<div class="ttl">${esc(s.title)}</div>`:''}
   <div class="meta">${esc(h)}${s.at?' · loaded '+ago(s.at):''}${p.every?' · refresh every '+(p.every<60?p.every+'s':p.every/60+'m'):''}</div>
   <div class="acts"><button data-s="${p.min?'show':'min'}">${p.min?'Open':'Minimize'}</button>${s.captcha?'<button data-s="focus">Solve it</button>':''}<button data-s="re">Reload</button></div>
  </li>`}).join('');
}
$('list').addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&e.target.classList.contains('item')){e.preventDefault();e.target.click()}});
$('list').addEventListener('click',e=>{
 const it=e.target.closest('.item');if(!it)return;const p=S.p.find(q=>q.id===it.dataset.id);if(!p)return;
 const b=e.target.closest('[data-s]');
 const a=b?b.dataset.s:(p.min?'show':'min');
 if(a==='min')minimize(p,true);
 if(a==='show')minimize(p,false);
 if(a==='re')render(p,true);
 if(a==='close')close(p);
 if(a==='focus'){if(p.min)minimize(p,false);if(innerWidth>800)enlarge(p)}
});
function side(on){S.side=on;document.body.classList.toggle('noside',!on);$('sideBtn').setAttribute('aria-pressed',on);save();fit()}
$('sideBtn').onclick=()=>side(!(S.side!==false&&!document.body.classList.contains('noside')));
$('sideClose').onclick=()=>side(false);
$('alertBtn').onclick=async()=>{
 alertsOn=!alertsOn;
 if(alertsOn){try{actx=actx||new AudioContext();await actx.resume()}catch(e){}try{if(window.Notification&&Notification.permission==='default')await Notification.requestPermission()}catch(e){}}
 $('alertBtn').setAttribute('aria-pressed',alertsOn);$('alertBtn').textContent=alertsOn?'Alerts on':'Turn on alerts';
};
$('sideNote').textContent=HELPER?'Tasks keep running while minimized. Click a task to open it.':'Install the unblocker to see page titles here and get an alert when a pane shows a CAPTCHA or "are you a robot" check.';
// reports from the unblocker running inside each pane
function owner(src){
 const has=(w,d)=>{if(w===src)return true;if(d>3)return false;try{for(let i=0;i<w.frames.length;i++)if(has(w.frames[i],d+1))return true}catch(e){}return false};
 return S.p.find(p=>{const f=els[p.id]?.querySelector('iframe');return f&&f.contentWindow&&has(f.contentWindow,0)});
}
addEventListener('message',e=>{
 const d=e.data;if(!d||d.msm!=='v1')return;const p=owner(e.source);if(!p)return;
 const o={};
 if(d.top&&/^https?:/.test(d.url||'')&&d.url!==p.st.live){
  // the page moved within the pane: remember it so Back/Forward and reopening follow along
  const f=els[p.id].querySelector('iframe');
  if(p.st.live&&d.url!==p.hist[p.at]){p.hist=p.hist.slice(0,p.at+1);p.hist.push(d.url);p.at=p.hist.length-1}
  if(f)f.dataset.u=d.url;p.url=d.url;save();
  els[p.id].querySelector('[data-a=back]').disabled=p.at<=0;els[p.id].querySelector('[data-a=fwd]').disabled=p.at>=p.hist.length-1;
 }
 if(d.top){o.err='';o.title=String(d.title||'').slice(0,200);o.live=String(d.url||'');o.signin=!!d.signin;if(o.live){const u=els[p.id].querySelector('.url');if(document.activeElement!==u)u.value=o.live;els[p.id].querySelectorAll('[data-a=out],[data-a=out2]').forEach(a=>a.href=o.live)}}
 if(d.captcha){p.capSeen=Date.now();o.captcha=String(d.captcha).slice(0,40)}
 setSt(p,o);
});
setInterval(()=>{S.p.forEach(p=>{if(p.st.captcha&&Date.now()-(p.capSeen||0)>8000)setSt(p,{captcha:''})});drawSide()},4000);
$('sideAdd').onclick=add;
$('allMin').querySelector('button').onclick=()=>S.p.forEach(p=>minimize(p,false));
const ro=new ResizeObserver(()=>fit());ro.observe(main);
drawTabs();layout(S.layout||'grid');side(S.side!==undefined?S.side:innerWidth>800);
}
