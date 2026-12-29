// Макет для задачи #74, не код приложения. Данные те же, что на тестовой базе аудита; имена и суммы выдуманные.
const P=(n,r,h,owe)=>({n,r,h,owe});
const S={
 jobs:[
  {id:'m',t:'Сбор мандаринов',f:'Mandarinas, campo 3',p:[P('Ahmed Benali',12,8,192),P('Fatima Zahra Idrissi',11,0,88),P('Fernando López',12,0,96),P('Juan García',11,0,88),
   P('Mohammed Abdelkader Bouazzaoui Ziani',11.5,0,92),P('Youssef El Amrani',13,0,104),P('Богдан Шевчук',10.5,8,168),P('Оксана Мельник',11,8,176),P('Олександра Костянтинівна Білоцерківська',11.5,0,92),P('Тарас Коваленко',12.5,8,200)]},
  {id:'o',t:'Обрезка и вынос веток после обрезки к дороге',f:'Parcela grande junto a la carretera de Alcalà de Xivert, km 4',p:[P('Rachid Alaoui',11.5,0,74.75),P('Иван Петров',10,0,80),P('Марія Гончаренко',11,0,71.5),P('Наталія Кравець',11,0,77),P('Олег Иванов',10,0,80),P('Сергій Бондар',12,0,84)]},
  {id:'p',t:'Полив',f:'Naranjas, campo 2 и campo 4',p:[P('Hassan Ouazzani',12,0,108),P('José Antonio Fernández de la Cruz',12.5,0,112.5),P('Khadija Benslimane',11,0,99),P('María del Carmen Rodríguez',11,0,99)]}],
 extra:[P('Pedro Sánchez',11,0,99)],
 weeks:[{d:[30,1,2,3,4,5,6],s:12525.75,st:'paid',out:[0]},{d:[7,8,9,10,11,12,13],s:12712,st:'paid'},{d:[14,15,16,17,18,19,20],s:614,st:'owe'},{d:[21,22,23,24,25,26,27],s:8265.25,st:'owe'},{d:[28,29,30,31,1,2,3],s:0,st:'now',out:[4,5,6]}],
 // последние дни Тараса: день, часы, работа
 days:[['ср',23,8,'p'],['чт',24,0],['пт',25,7,'o'],['сб',26,10,'p'],['вс',27,0],['пн',28,8,'m'],['вт',29,8,'m']],
 step:8,paid:false};
const all=()=>S.jobs.flatMap(j=>j.p).concat(S.extra);
const week=()=>all().reduce((a,p)=>a+p.owe,0);
const eur=x=>{const s=x.toFixed(2).replace('.',',').replace(',00','');return s.replace(/\B(?=(\d{3})+(?!\d))/g,m=>'\u00A0')+'\u00A0€'};
const ppl=n=>n+' '+(n%10===1&&n%100!==11?'человек':n%10>1&&n%10<5&&(n%100<10||n%100>20)?'человека':'человек');
const has=j=>j.p.filter(p=>p.h).length;
const rnd=s=>()=>(s=(s*16807)%2147483647)/2147483647;
const $=q=>document.querySelector(q);
const ic={
 sun:'<path d="M3 11 12 3l9 8v10h-6v-6H9v6H3z"/>',jobs:'<path d="M4 4h16v16H4zM8 9h8M8 13h8M8 17h5"/>',money:'<path d="M2 6h20v12H2z"/><circle cx="12" cy="12" r="3"/>',men:'<circle cx="8.5" cy="7.5" r="3.5"/><path d="M2 20v-2a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5v2M16 4.5a3.5 3.5 0 0 1 0 6.5M18 13.5a5 5 0 0 1 4 4.500V20"/>',
 clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.500 2"/>',box:'<path d="M3 7.500 12 3l9 4.500v9L12 21l-9-4.500zM3 7.500l9 4.500 9-4.500M12 12v9"/>',back:'<path d="M15 4 7 12l8 8"/>',go:'<path d="m9 4 8 8-8 8"/>',plus:'<path d="M12 4v16M4 12h16"/>',minus:'<path d="M4 12h16"/>',ok:'<path d="m4 12.500 5.500 5.500L20 7"/>',pin:'<path d="M12 21.500s7-6.500 7-12a7 7 0 0 0-14 0c0 5.500 7 12 7 12z"/><circle cx="12" cy="9.500" r="2.500"/>',tel:'<path d="M5 3h4l2 5-2.500 1.500a11 11 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2z"/>'};
const I=(k,s=26,w=2.2)=>`<svg class="i" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${ic[k]}</svg>`;
// Адрес: a.html#today | money | person | worker | job-m
let view=(location.hash||'#today').slice(1);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
