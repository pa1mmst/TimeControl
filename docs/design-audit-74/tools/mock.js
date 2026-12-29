// Картинки «было / стало» (доска #74): настоящий экран, «стало» нарисовано поверх него стилями и правкой разметки.
// Код приложения не меняется. node mock.js <папка куда> [regex имён]; AUDIT_OUT и сервер big:8174 — как у cap.js.
const {chromium,open,fs}=require('./lib');
const [,,OUT,only]=process.argv,S=process.env.AUDIT_OUT,base='http://127.0.0.1:'+(process.env.PORT||8174);
const seed=JSON.parse(fs.readFileSync(S+'/big.json','utf8').trim().split('\n').pop());
const CSS=`
:root{--line:#7C8696} :root[data-theme=dark]{--line:#7F90A3}
.screen-header h2,.screen>h2{font-size:24px;line-height:1.2;margin:4px 0}
.screen-date{font-size:16px;margin:0}
.search-field,.form input,.form select,.form-field select,.form-field input{background:var(--bg)!important;border:2px solid var(--line)!important}
input::placeholder{color:var(--muted)!important;opacity:1!important}
.btn--ghost,.btn2{background:var(--bg);color:var(--text);box-shadow:inset 0 0 0 2px var(--line)}
.btn,.btn-small{font-size:17px}
.segment{margin:12px 0}.segment__btn{font-size:16px}
.day-stepper button{border:2px solid var(--line)!important;background:var(--bg)!important}
.chev2{color:var(--muted);font-size:24px;line-height:1;flex:none}
.stick{position:fixed;left:0;right:0;bottom:0;padding:10px 16px 76px;background:var(--bg);border-top:1px solid var(--topic-line);z-index:6}
.line1{font-size:17px;margin:2px 0 14px}.line1 b{font-weight:700}
.sect{font-size:20px;font-weight:700;margin:26px 0 10px}
.li{display:flex;align-items:center;gap:12px;width:100%;min-height:60px;padding:10px 14px;background:var(--surface);border-radius:12px;margin-top:8px;font-size:18px;text-align:left}
.li b{font-weight:600}.li .m{flex:1;min-width:0;overflow-wrap:anywhere;line-height:1.3}.li .s{display:block;font-size:16px;color:var(--muted);font-weight:400}
.li .n{font-weight:700;white-space:nowrap;font-variant-numeric:tabular-nums}
.li .warn{color:var(--warn)}
.toast{top:auto!important;bottom:76px;left:16px;right:16px;transform:none;max-width:none;width:auto;display:flex;gap:12px;align-items:center;font-size:17px;font-weight:600;line-height:1.3;padding:14px;color:var(--text)!important;background:var(--bg);border:2px solid var(--danger);animation:none;border-radius:12px;box-shadow:none}
.toast svg{flex:none;color:var(--danger)}
`;
const act=(p,a,x='')=>p.locator(`[data-action="${a}"]${x}:visible`).first().click();
const tab=async(p,t)=>{await p.click(`.bottom-nav__item[data-nav-target="${t}"]`);await p.waitForTimeout(500);await p.waitForFunction(()=>!document.querySelector('.screen:not([hidden]) .skeleton'),null,{timeout:15000});if(t==='money')await p.waitForSelector('.money-actions');};
const M=seed.manager.tg_id;
const nav=()=>{document.querySelectorAll('[data-nav-target=tasks] .nav-label').forEach(e=>{e.textContent='Работы'});};
const SCREENS={
 'segodnya':{tg:M,go:async()=>{},after:()=>{
   const b=document.getElementById('managerDashBody');
   b.querySelector('.dash-tiles').outerHTML='<p class="line1">На работе <b>20 из 30</b>. Часы записаны у <b>4</b>.</p>';
   b.querySelectorAll('.day-job').forEach(j=>{const n=j.querySelectorAll('.day-row').length,ok=j.querySelectorAll('.pill--ok').length;
     const d=document.createElement('div');d.className='topic';const w=n%10>1&&n%10<5&&(n<10||n>20)?'человека':'человек';
     d.innerHTML='<div class="topic__head"><span class="topic__main"><span class="topic__title" style="font-size:20px;font-weight:700">'+j.querySelector('.card-title').innerHTML+'</span><span class="topic__sum">'+j.querySelector('.card-sub span').innerHTML.split(' · ')[0]+'</span><span class="topic__sum"><b>'+n+' '+w+'</b> · '+(ok?'часы есть у '+ok:'часов нет')+'</span></span><span class="chev">›</span></div>';j.replaceWith(d);});
   const o=b.querySelector('.day-off');if(o)o.outerHTML='<div class="topic"><div class="topic__head" style="min-height:60px"><span class="topic__main"><span class="topic__title" style="font-size:18px;font-weight:700">Не на работе: 10 человек</span></span><span class="chev">›</span></div></div>';
   const h=b.querySelector('[data-action=day-hours]');const s=document.createElement('div');s.className='stick';s.append(h);document.getElementById('app').append(s);}},
 'segodnya-otkryto':{tg:M,noBefore:true,go:async()=>{},after:()=>{
   const b=document.getElementById('managerDashBody');
   b.querySelector('.dash-tiles').outerHTML='<p class="line1">На работе <b>20 из 30</b>. Часы записаны у <b>4</b>.</p>';
   const j=b.querySelector('.day-job'),d=document.createElement('div');d.className='topic';const rows=j.querySelector('.day-rows').outerHTML;
   d.innerHTML='<div class="topic__head" style="border-bottom:2px solid var(--topic-line);border-radius:14px 14px 0 0"><span class="topic__main"><span class="topic__title" style="font-size:20px;font-weight:700">'+j.querySelector('.card-title').innerHTML+'</span><span class="topic__sum">Mandarinas, campo 3</span><span class="topic__sum"><b>10 человек</b> · часы есть у 4</span></span><span class="chev" style="transform:rotate(90deg)">›</span></div><div class="topic__body" style="padding:4px 14px 12px">'+rows+'</div>';
   d.querySelectorAll('.day-row').forEach(r=>{r.insertAdjacentHTML('beforeend','<span class="chev2">›</span>')});
   j.replaceWith(d);
   const h=b.querySelector('[data-action=day-hours]');const s=document.createElement('div');s.className='stick';s.append(h);document.getElementById('app').append(s);}},
 'dengi':{tg:M,go:p=>tab(p,'money'),after:()=>{
   const b=document.getElementById('payTable'),a=b.querySelector('.money-actions');
   a.style.cssText='display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:0 0 12px';a.querySelectorAll('.btn').forEach(e=>{e.style.padding='0 8px';e.style.margin='0'});a.children[1].textContent='Что отдали';
   b.querySelector('.pay-all').after(a);b.querySelectorAll('.pay-list .pay-item').forEach(e=>{e.style.marginTop='0'});
   b.querySelector('.cal').style.marginTop='4px';
   b.querySelectorAll('.pay-list .row-line__name').forEach(e=>{e.style.cssText='white-space:normal;overflow-wrap:anywhere;font-size:18px'});}},
 'dengi-spisok':{tg:M,go:async p=>{await tab(p,'money');},scroll:560,after:()=>{
   const b=document.getElementById('payTable'),a=b.querySelector('.money-actions');
   a.style.cssText='display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:0 0 12px';a.querySelectorAll('.btn').forEach(e=>{e.style.padding='0 8px';e.style.margin='0'});a.children[1].textContent='Что отдали';
   b.querySelector('.pay-all').after(a);b.querySelectorAll('.pay-list .pay-item').forEach(e=>{e.style.marginTop='0'});
   b.querySelectorAll('.pay-list .row-line__name').forEach(e=>{e.style.cssText='white-space:normal;overflow-wrap:anywhere;font-size:18px'});
   b.querySelectorAll('.pay-person__net').forEach(e=>{e.style.fontSize='18px'});}},
 'chto-otdali':{tg:M,go:async p=>{await tab(p,'money');await act(p,'given-open');await p.waitForSelector('[data-testid=given-row]');},after:()=>{
   const l=document.getElementById('givenList');let day='',h='';
   l.querySelectorAll('.given').forEach(g=>{const w=g.querySelector('.given__what').textContent.split(' · '),off=g.classList.contains('given--off');
     if(w[0]!==day){day=w[0];h+='<div class="sect" style="margin:'+(h?22:14)+'px 0 0;font-size:18px">'+day+'</div>';}
     const what=w.slice(1).join(' · ').replace('выплата за','за неделю').replace(/^./,c=>c.toUpperCase());
     h+='<div class="li"><span class="m"><b>'+g.querySelector('.given__name').innerHTML+'</b><span class="s">'+what+'</span></span><span class="n">'+g.querySelector('.given__sum').innerHTML+'</span><span class="chev2">›</span></div>';});
   l.innerHTML=h;document.querySelector('.sheet__title').style.fontSize='24px';}},
 'raboty':{tg:M,go:p=>tab(p,'tasks'),after:()=>{
   document.querySelector('#screenTasks h2').textContent='Работы';
   document.querySelectorAll('#tasksList .card').forEach(c=>{const s=[...c.querySelectorAll('.card-sub')].map(e=>e.innerText.trim());
     const [cl,...f]=s[0].split(' · ');const ppl=c.querySelectorAll('.card-sub')[1].innerText.trim();const n=ppl&&!/ ч$/.test(ppl)&&!/^Сегодня/.test(ppl)?ppl.split(', ').length:0;
     const today=(s.find(x=>/^Сегодня/.test(x))||'');const w=n%10>1&&n%10<5&&(n<10||n>20)?'человека':'человек';
     const t=/нет/.test(today)?'сегодня часов нет':'сегодня '+today.split(': ')[1];
     c.style.cssText='padding:0;background:none;border:2px solid var(--topic-line);border-radius:16px;overflow:hidden';
     c.innerHTML='<div style="display:flex;gap:12px;align-items:center;padding:12px 14px;background:var(--surface)"><span style="flex:1;min-width:0;overflow-wrap:anywhere"><span style="display:block;font-size:20px;font-weight:700;line-height:1.25">'+c.querySelector('.card-title').innerHTML+'</span><span style="display:block;font-size:16px;color:var(--muted);margin-top:2px">'+f.join(' · ')+'</span><span style="display:block;font-size:16px;margin-top:2px"><b style="font-weight:600">'+(n?n+' '+w:'Никого не назначили')+'</b><span style="color:var(--muted)">'+(n?' · '+t:'')+'</span></span></span><span class="chev2">›</span></div><div style="padding:10px 12px"><div class="btn btn2 btn--block">Записать часы</div></div>';});}},
 'chasy':{tg:M,go:async p=>{await tab(p,'tasks');await p.locator('[data-action="enter-hours"]:visible').first().click();},after:()=>{document.querySelectorAll('#dayHoursBody .card-title').forEach(e=>{e.style.cssText='font-size:20px;font-weight:700'});document.querySelectorAll('#dayHoursBody .card-sub').forEach(e=>{e.style.fontSize='16px'});document.querySelectorAll('.day-row').forEach(r=>r.insertAdjacentHTML('beforeend','<span class="chev2">›</span>'));document.querySelectorAll('.bottom-nav__item').forEach(e=>e.classList.toggle('is-active',e.dataset.navTarget==='tasks'));},
   // «стало» — уже существующий экран «Часы за сегодня», открытый для одной работы
   goAfter:async p=>{await act(p,'day-hours');},route:92},
 'lyudi':{tg:M,go:p=>tab(p,'team'),after:()=>{
   document.querySelectorAll('#teamList .row-line').forEach(r=>{const a=r.querySelector('.avatar');if(a)a.remove();});
   document.querySelector('#teamSearch').style.marginBottom='12px';
   document.querySelectorAll('#teamList .row-line').forEach(r=>{const n=r.querySelector('.row-line__name');const parts=n.innerText.split('\n').map(x=>x.trim()).filter(Boolean);const rate=(r.querySelector('.row-line__meta')||{innerText:''}).innerText.replace(/,00/,'').trim();
     r.outerHTML='<div class="li"><span class="m"><b>'+parts[0]+'</b><span class="s">'+[rate,parts[1]&&parts[1].toLowerCase()].filter(Boolean).join(' · ')+'</span></span><span class="chev2">›</span></div>';});
   document.querySelectorAll('#teamList .li').forEach(e=>{const c=e.parentElement;if(c.id!=='teamList')c.style.cssText='padding:0;background:none';e.style.marginTop='0';});document.getElementById('teamList').style.gap='8px';document.querySelectorAll('#teamFilter .chip').forEach(c=>{c.style.cssText='min-height:48px;font-size:16px;'+(c.classList.contains('chip--on')?'':'background:var(--bg);box-shadow:inset 0 0 0 2px var(--line)')});}},
 'chelovek':{tg:M,go:async p=>{await tab(p,'team');await p.locator(`[data-user-id="${seed.worker.id}"]:visible`).first().click();await p.waitForTimeout(700);},after:()=>{
   const h=document.querySelector('#screenUserSummary>h2');h.textContent='Тарас Коваленко';
   const a=document.querySelector('#userSummaryBody .avatar');if(a){a.closest('.row-line,.card,div').outerHTML='<p style="font-size:16px;color:var(--muted);margin:0 0 14px">Работник</p>';}
   document.querySelectorAll('.topic__title').forEach(e=>{e.style.cssText='font-size:20px;font-weight:700'});}},
 'inventar-320':{tg:M,w:320,go:async p=>{await tab(p,'team');await p.click('#teamSegment [data-team-tab="inventory"]');await p.waitForTimeout(400);await p.locator('[data-action="inv-view"]:visible').nth(1).click();await p.waitForTimeout(400);},
   scrollTo:'Иван Петров',after:()=>{document.querySelectorAll('.inv-item').forEach(i=>{const bs=[...i.querySelectorAll('button')].filter(b=>!b.classList.contains('inv-item__name'));if(bs.length<2)return;
     const n=i.querySelector('.inv-item__name'),q=[...i.children].find(c=>/шт/.test(c.textContent)&&c!==n);
     i.style.cssText='display:block;padding:12px 14px';const name=n.innerText,qty=(i.innerText.match(/\d+\s*шт\./)||[''])[0];
     i.innerHTML='<div style="display:flex;justify-content:space-between;gap:12px;font-size:18px;font-weight:600;line-height:1.3"><span>'+name+'</span><span style="white-space:nowrap">'+qty+'</span></div><div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px">'+bs.map(b=>'<div class="btn btn2" style="padding:0 6px">'+b.innerText+'</div>').join('')+'</div>';});
     document.querySelectorAll('#inventoryList .avatar').forEach(a=>a.remove());}},
 'otchety':{tg:M,go:async p=>{await tab(p,'money');await act(p,'open-reports');await p.waitForTimeout(700);},after:()=>{
   const b=document.getElementById('reportsBody');const cards=[...b.querySelectorAll('.card')].filter(c=>/К выплате сейчас/.test(c.innerText));
   b.querySelectorAll('.form-row,.form-row>*').forEach(e=>{e.style.minWidth='0'});b.querySelectorAll('input[type=date]').forEach(e=>{e.style.minWidth='0';e.style.padding='0 8px'});const btn=[...b.querySelectorAll('.btn')].find(x=>/Проверить/.test(x.innerText));if(btn){btn.style.cssText='width:100%;grid-column:1/-1;margin-top:4px;height:52px';}
   let h='<div class="sect" style="margin:20px 0 0;display:flex;justify-content:space-between"><span>Кому</span><span>К выплате сейчас</span></div>';
   cards.forEach(c=>{const t=c.innerText,g=k=>{const m=t.match(new RegExp(k+'\\s*([\\d\\s ,]+)'));return m?m[1].trim().replace(/,00$/,''):'';};
     h+='<div class="li"><span class="m"><b>'+t.split('\n')[0]+'</b><span class="s">'+g('Часы')+' ч, заработано '+g('Заработано')+' €</span></span><span class="n">'+g('К выплате сейчас')+' €</span><span class="chev2">›</span></div>';});
   const d=document.createElement('div');d.innerHTML=h;cards[0].before(d);cards.forEach(c=>c.remove());
   const seg=document.querySelectorAll('#reportsSegment .segment__btn');seg[1].textContent='Итоги';b.querySelectorAll('.li').forEach(e=>e.parentElement.style.gap='0');}},
 'net-svyazi':{tg:seed.worker.tg_id,go:async(p,c)=>{await p.click('[data-lang=ru]:visible');await p.waitForTimeout(600);await c.setOffline(true);await tab(p,'my-money');},after:()=>{
   const t=document.getElementById('toast');t.innerHTML='<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16.5v.1"/></svg><span></span>';t.lastChild.textContent='Нет связи. Проверьте интернет.';t.hidden=false;}},
};
(async()=>{const br=await chromium.launch();fs.mkdirSync(OUT,{recursive:true});
 await Promise.all(Object.entries(SCREENS).filter(([k])=>!only||k.match(only)).map(async([k,s])=>{try{
  const shot=async(o,name)=>{const p=o.page;if(s.scroll)await p.evaluate(y=>scrollTo(0,y),s.scroll);
   if(s.scrollTo)await p.evaluate(t=>{const e=[...document.querySelectorAll('#inventoryList *')].find(x=>x.children.length===0&&x.textContent.trim()===t);scrollTo(0,e.getBoundingClientRect().top+scrollY-24);},s.scrollTo);
   await p.waitForTimeout(150);await p.screenshot({path:OUT+'/'+k+'-'+name+'.png'});};
  let o=await open(br,base,s.tg,{w:+process.env.W||s.w||390,scheme:process.env.SCHEME||'light'});
  await s.go(o.page,o.ctx);await o.page.waitForTimeout(500);
  if(!s.noBefore)await shot(o,'bylo');
  if(s.goAfter){await o.ctx.close();o=await open(br,base,s.tg,{w:+process.env.W||s.w||390,scheme:process.env.SCHEME||'light'});
   if(s.route){await o.page.route('**/api/day**',async r=>{const x=await r.fetch();const j=await x.json();const f=d=>{if(d&&d.jobs)d.jobs=d.jobs.filter(z=>z.task_id===s.route)};f(j);f(j.today);await r.fulfill({response:x,json:j})});await o.page.reload();await o.page.waitForFunction(()=>document.getElementById('screenLoading').hidden);await o.page.waitForTimeout(500);}
   await s.goAfter(o.page);await o.page.waitForTimeout(400);}
  await o.page.addStyleTag({content:CSS});await o.page.evaluate(nav);if(s.after)await o.page.evaluate(s.after);
  await shot(o,'stalo');await o.ctx.close();}catch(e){console.log(k,e.message.split('\n').slice(0,3).join(' '))}}));
 await br.close();})();
