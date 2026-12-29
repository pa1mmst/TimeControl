// Макет для вопроса владельцу (#75): «сейчас» это настоящий экран, «станет» тот же
// экран с переставленными через DOM блоками. Запуск описан в ../README.md.
// экран с переставленными через DOM блоками. Код приложения не меняется.
const path=require('path');
const {chromium,open,fs}=require(path.resolve('docs/design-audit-74/tools/lib'));
const S=process.argv[2],out=S+'/mock';fs.mkdirSync(out,{recursive:true});
const seed=JSON.parse(fs.readFileSync(S+'/out/a.json','utf8').trim().split('\n').pop());
const only=process.argv[3];
(async()=>{const br=await chromium.launch();const base='http://127.0.0.1:'+(process.env.PORT||8751);
 const wait=p=>p.waitForTimeout(600);
 async function run(name,who,fn){if(only&&!name.match(only))return;const o=await open(br,base,who,{});o.page.setDefaultTimeout(8000);
  const snap=async s=>{await o.page.waitForTimeout(250);await o.page.screenshot({path:out+'/'+name+'-'+s+'.png'});};
  try{await fn(o.page,snap);console.log('ok',name)}catch(e){console.log('FAIL',name,e.message.split('\n')[0])}await o.ctx.close();}
 const m=seed.manager.tg_id;
 const nav=async(p,t)=>{await p.click(`.bottom-nav__item[data-nav-target="${t}"]`);await wait(p);};
 const click=async(p,s)=>{await p.locator(s+':visible').first().click();await wait(p);};
 const toWeek=p=>p.evaluate(()=>{const e=document.querySelector('[data-testid="pay-row"]');const h=[...document.querySelectorAll('#payTable .week-head')][0];if(h)window.scrollTo(0,h.getBoundingClientRect().top+scrollY-12);});

 await run('dengi',m,async(p,snap)=>{await nav(p,'money');await p.waitForSelector('[data-testid="pay-row"]');
  await toWeek(p);await snap('now');
  await p.evaluate(()=>{const row=document.createElement('div');row.style.cssText='display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:12px 0';
   const b=[document.querySelector('[data-action="pay-advance-open"]'),document.querySelector('[data-action="given-open"]'),document.querySelector('[data-action="open-reports"]')];
   b.forEach(x=>{x.style.cssText='margin:0;padding:8px 4px;min-height:60px;width:100%';x.textContent=x.textContent.replace(' ›','');row.appendChild(x);});
   b[2].textContent='Отчёты';
   const s=document.querySelector('#paySearch');s.parentElement.insertBefore(row,s);});
  await snap('new');});

 await run('otdali',m,async(p,snap)=>{await nav(p,'money');await click(p,'[data-action="given-open"]');await snap('now');
  await p.evaluate(()=>{const rows=[...document.querySelectorAll('.sheet [data-testid="given-row"]')];const list=rows[0].parentElement;
   const items=rows.map(r=>({n:r.querySelector('.given__name').textContent,w:r.querySelector('.given__what').textContent,s:r.querySelector('.given__sum').textContent}));
   list.innerHTML='<div class="list pay-list">'+items.map(i=>'<div class="pay-item"><button type="button" class="row-line row-line--btn pay-person"><span class="pay-person__main"><span class="row-line__name">'+i.n+'</span><span class="pay-person__sub muted">'+i.w.replace('выплата ','')+'</span></span><span class="pay-person__net">'+i.s+'</span><span class="pay-person__go">›</span></button></div>').join('')+'</div>';});
  await snap('new');
  await p.evaluate(()=>{const sh=document.querySelector('.sheet');sh.innerHTML='<div class="sheet__handle"></div><h3 class="sheet__title">Lucía Moreno</h3><div class="week-head"><div class="week-head__big">440 €</div></div><p class="muted" style="text-align:center">Выплата за 21 – 27 декабря.<br>Отдали 29 декабря.</p><button type="button" class="btn btn--danger btn--block btn--big" style="margin-top:24px">Отменить выплату</button><button type="button" class="btn btn--ghost btn--block" style="margin-top:8px">Закрыть</button>';});
  await snap('open');});

 await run('itogi',m,async(p,snap)=>{await nav(p,'money');await click(p,'[data-action="open-reports"]');await p.waitForSelector('#payData .card');await snap('now');
  await p.evaluate(()=>{const cards=[...document.querySelectorAll('#payData .card')];
   const data=cards.map(c=>{const v={};c.querySelectorAll('.row-line').forEach(r=>v[r.children[0].textContent]=r.children[1].textContent);return {n:c.querySelector('.card-title').textContent,v}});
   const short=s=>s.replace(/,00(?=\s*€)/,'');
   const row=(d,open)=>'<div class="pay-item"><button type="button" class="row-line row-line--btn pay-person"><span class="pay-person__main"><span class="row-line__name">'+d.n+'</span><span class="pay-person__sub muted">'+d.v['Часы']+' · заработано '+short(d.v['Заработано'])+'</span></span><span class="pay-person__net">'+short(d.v['К выплате сейчас']||'0 €')+'</span><span class="pay-person__go">'+'›</span></button>'+(open?'<div class="week-facts">'+Object.entries(d.v).map(([k,x])=>'<div class="week-facts__row"><span>'+k+'</span><b>'+short(x)+'</b></div>').join('')+'</div>':'')+'</div>';
   document.querySelector('#payData').innerHTML='<p class="pay-note muted" style="display:flex;justify-content:space-between"><span>Нажмите на человека</span><b>К выплате сейчас</b></p><div class="list pay-list">'+data.map((d,i)=>row(d,i===0)).join('')+'</div>';
   setTimeout(()=>{const g=document.querySelector('#payData .pay-person__go');g.style.transform='rotate(135deg)';},0);
   document.querySelector('#reportsSegment [data-reports-tab="summary"]').textContent='Итоги';});
  await snap('new');});

 await run('raboty',m,async(p,snap)=>{await nav(p,'tasks');await p.waitForSelector('[data-task-id]');await snap('now');
  await p.evaluate(()=>{const names={};document.querySelectorAll('#tasksList .card[data-task-id]').forEach(c=>{const subs=[...c.querySelectorAll('.card-sub')];
     const title=c.querySelector('.card-title').textContent;let count=0;
     if(subs.length===4){count=subs[1].textContent.split(', ').length;subs[1].remove();}
     const hrs=c.querySelector('.card-hours');const today=hrs?hrs.textContent:'';
     const s=[...c.querySelectorAll('.card-sub')];s[s.length-2].remove();
     const last=s[s.length-1].querySelector('span');
     const who=count?count+' '+(count%10===1&&count%100!==11?'человек':(count%10>=2&&count%10<=4&&(count%100<10||count%100>20))?'человека':'человек'):'людей пока нет';
     last.className='';last.innerHTML='<b>'+who+'</b> · '+(today?'сегодня '+today:'сегодня часов нет');});
   document.querySelector('#screenTasks h2').textContent='Работы';
   document.querySelector('.bottom-nav__item[data-nav-target="tasks"]').lastElementChild.textContent='Работы';});
  await snap('new');});

 await run('chasy',m,async(p,snap)=>{await nav(p,'tasks');await p.locator('[data-action="enter-hours"]:visible').first().click();await wait(p);await snap('now');
  await nav(p,'manager-dash');await click(p,'[data-action="day-hours"]');
  await p.evaluate(()=>{const g=[...document.querySelectorAll('.sheet .split')];const keep=g.find(x=>x.textContent.includes('Обрезка'))||g[g.length-1];g.forEach(x=>{if(x!==keep)x.remove();});
   const note=document.querySelector('.sheet .day-note');note.textContent='0 ч — на этом поле не были. Если у кого-то часы другие, нажмите кнопку ниже.';
   note.insertAdjacentHTML('afterend','<button type="button" class="btn btn--ghost btn--block">По людям или за другой день</button>');
   document.querySelectorAll('.screen').forEach(x=>x.hidden=x.id!=='screenTasks');
   document.querySelectorAll('.bottom-nav__item').forEach(x=>x.classList.toggle('is-active',x.dataset.navTarget==='tasks'));
   const h=document.querySelector('#screenTasks h2');h.textContent='Работы';document.querySelector('.bottom-nav__item[data-nav-target="tasks"]').lastElementChild.textContent='Работы';});
  await snap('new');});

 await run('kartochka',m,async(p,snap)=>{await nav(p,'team');await p.locator(`[data-user-id="${seed.worker.id}"]:visible`).first().click();await wait(p);await snap('now');
  await p.evaluate(()=>{const sc=[...document.querySelectorAll('.screen')].find(s=>!s.hidden);const h=sc.querySelector('h2');const name='Тарас Коваленко';
   const el=[...sc.querySelectorAll('*')].find(e=>!e.children.length&&e!==h&&e.textContent.trim()===name);h.textContent=name;if(el)el.remove();});
  await snap('new');});

 await run('pole',m,async(p,snap)=>{await click(p,'[data-action="day-assign"]');await click(p,'[data-action="day-field-new"]');await snap('now');
  await p.evaluate(()=>{const chips=[...document.querySelectorAll('.sheet .chip')].filter(c=>c.closest('.chip-row'));const add=chips[chips.length-1];const all=chips.length-1;
   chips.slice(5,-1).forEach(c=>c.remove());const b=document.createElement('button');b.type='button';b.className='chip';b.textContent='Показать всех ('+all+')';add.parentElement.insertBefore(b,add);});
  await snap('new');});

 await run('moi',seed.worker.tg_id,async(p,snap)=>{await nav(p,'my-money');await p.waitForSelector('[data-testid="pay-owed"]');
  const sc=()=>p.evaluate(()=>{const h=document.querySelector('#screenMyMoney [data-testid="pay-topay"]')||document.querySelector('[data-testid="pay-topay"]');window.scrollTo(0,h.getBoundingClientRect().top+scrollY-12);});
  await sc();await snap('now');await p.evaluate(()=>document.querySelectorAll('[data-testid="pay-owed"]').forEach(e=>e.remove()));await sc();await snap('new');});
 await br.close();})();
