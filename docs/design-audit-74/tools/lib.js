const crypto=require('crypto');const {chromium}=require('playwright');
const fs=require('fs');const T='12345:browser-test-token';
function initData(user){const p=[['auth_date',String(Math.floor(Date.now()/1000))],['query_id','AAFq'],['user',JSON.stringify(user)]];
 const d=p.map(([k,v])=>k+'='+v).sort().join('\n');const s=crypto.createHmac('sha256','WebAppData').update(T).digest();
 return p.map(([k,v])=>encodeURIComponent(k)+'='+encodeURIComponent(v)).join('&')+'&hash='+crypto.createHmac('sha256',s).update(d).digest('hex');}
const DARK={bg_color:'#17212b',secondary_bg_color:'#232e3c',text_color:'#f5f5f5',hint_color:'#708499',link_color:'#6ab3f3',button_color:'#5288c1',button_text_color:'#ffffff'};
function stub(id,user,scheme){return `(()=>{const b=()=>({show(){},hide(){},onClick(){},offClick(){},setText(){},setParams(){},enable(){},disable(){},showProgress(){},hideProgress(){}});
 window.Telegram={WebApp:{initData:${JSON.stringify(id)},initDataUnsafe:{user:${JSON.stringify(user)}},themeParams:${JSON.stringify(scheme==='dark'?DARK:{})},colorScheme:'${scheme}',
 viewportHeight:780,viewportStableHeight:780,isExpanded:true,platform:'android',version:'9.1',BackButton:b(),MainButton:b(),SecondaryButton:b(),
 HapticFeedback:{impactOccurred(){},notificationOccurred(){},selectionChanged(){}},ready(){},expand(){},close(){},setHeaderColor(){},setBackgroundColor(){},enableClosingConfirmation(){},disableClosingConfirmation(){},
 onEvent(){},offEvent(){},showConfirm(m,cb){setTimeout(()=>cb&&cb(false),0)},showAlert(m,cb){setTimeout(()=>cb&&cb(),0)},showPopup(p,cb){setTimeout(()=>cb&&cb(null),0)},openLink(){},openTelegramLink(){},isVersionAtLeast(){return true},requestContact(){}}}})()`;}
async function open(browser,base,tg,{w=390,h=780,lang='ru',scheme='light',hints=true,css=process.env.AUDIT_CSS}={}){
 const user={id:tg,first_name:'Test',language_code:lang};
 const ctx=await browser.newContext({viewport:{width:w,height:h},deviceScaleFactor:2,isMobile:true,hasTouch:true,locale:'ru-RU',timezoneId:'Europe/Madrid'});
 await ctx.route('**/telegram-web-app.js',r=>r.fulfill({status:200,contentType:'application/javascript',body:'/**/'}));
 await ctx.addInitScript(stub(initData(user),user,scheme));
 if(hints)await ctx.addInitScript(`try{localStorage.setItem('hintsSeen:manager','1')}catch(e){}`);
 const page=await ctx.newPage();page.setDefaultTimeout(+process.env.TMO||5000);const errs=[];page.on('pageerror',e=>errs.push(e.message));
 await page.goto(base+'/');await page.waitForFunction(()=>document.getElementById('screenLoading').hidden,null,{timeout:10000});
 if(css)await page.addStyleTag({content:css});
 await page.waitForTimeout(400);return {ctx,page,errs};}
// runs in the page: contrast, targets, text size, clipping, overflow
function measure(){
 const P=c=>{const m=/rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)/.exec(c);return m?[+m[1],+m[2],+m[3],m[4]===undefined?1:+m[4]]:[0,0,0,0]};
 const mix=(f,b)=>[0,1,2].map(i=>f[i]*f[3]+b[i]*(1-f[3])).concat(1);
 const bg=e=>{const st=[];for(let x=e;x;x=x.parentElement){const c=P(getComputedStyle(x).backgroundColor);if(c[3]>0){st.push(c);if(c[3]===1)break;}}let b=[255,255,255,1];while(st.length)b=mix(st.pop(),b);return b};
 const L=c=>{const f=v=>{v/=255;return v<=.03928?v/12.92:Math.pow((v+.055)/1.055,2.4)};return .2126*f(c[0])+.7152*f(c[1])+.0722*f(c[2])};
 const R=(a,b)=>{const x=L(a),y=L(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)};
 const sheet=document.querySelector('.sheet');const root=sheet||document.body;
 const vis=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=='hidden'};
 const name=e=>{const c=(e.className&&e.className.baseVal===undefined?String(e.className):'').trim().split(/\s+/).filter(Boolean).slice(0,3).join('.');return e.tagName.toLowerCase()+(c?'.'+c:'')};
 const out={h:document.documentElement.scrollHeight,overflowX:document.documentElement.scrollWidth-document.documentElement.clientWidth,sheet:!!sheet,sheetH:sheet?sheet.scrollHeight:0,contrast:{},size:{},targets:{},clip:[],fonts:{},faint:{}};
 const w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);let n;
 while(n=w.nextNode()){const s=n.data.trim();if(!s)continue;const e=n.parentElement;if(!e||!vis(e)||/SCRIPT|STYLE|OPTION/.test(e.tagName))continue;
  const cs=getComputedStyle(e),fs=parseFloat(cs.fontSize);out.fonts[fs]=(out.fonts[fs]||0)+1;
  let op=1;for(let x=e;x;x=x.parentElement)op*=+getComputedStyle(x).opacity;
  const b=bg(e),f=P(cs.color);f[3]*=op;const r=R(mix(f,b),b);
  if(r<7){const k=name(e)+' '+fs+'px';const c=out.contrast[k];if(!c||r<c.r)out.contrast[k]={r:+r.toFixed(2),s:s.slice(0,30)};}
  if(fs<14)out.size[name(e)+' '+fs+'px']=s.slice(0,30);
  if(cs.textOverflow==='ellipsis'&&e.scrollWidth>e.clientWidth+1)out.clip.push(name(e)+': '+s.slice(0,50));}
 root.querySelectorAll('button,a[href],input,select,textarea,summary,[data-action],[data-user-id],[data-task-id],[data-item-id],[data-mx-user],label.check-item').forEach(e=>{if(!vis(e)||e.type==='hidden')return;
  const r=e.getBoundingClientRect();if(r.height<44||r.width<44){const k=name(e);out.targets[k]=out.targets[k]||{w:Math.round(r.width),h:Math.round(r.height),n:0,s:(e.innerText||e.placeholder||'').trim().slice(0,24)};out.targets[k].n++;}
  const cs=getComputedStyle(e),b=P(cs.backgroundColor);if(/BUTTON|INPUT|SELECT/.test(e.tagName)&&b[3]>0&&e.parentElement){const x=R(bg(e),bg(e.parentElement));const bw=parseFloat(cs.borderTopWidth),bc=P(cs.borderTopColor);if(x<3&&!(bw&&bc[3]&&R(mix(bc,bg(e.parentElement)),bg(e.parentElement))>=3))out.faint[name(e)]=+x.toFixed(2);}
 });return out;}
module.exports={chromium,open,measure,fs};
