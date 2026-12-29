const path=require('path');const {chromium}=require('playwright');const fs=require('fs');
const S=process.argv[2],dst=path.resolve('docs/design-audit-75');
const sets={dengi:['now','new'],otdali:['now','new','open'],itogi:['now','new'],raboty:['now','new'],chasy:['now','new'],kartochka:['now','new'],pole:['now','new'],moi:['now','new']};
const label={now:'СЕЙЧАС',new:'СТАНЕТ',open:'СТАНЕТ: нажали на выплату'};
(async()=>{const br=await chromium.launch();
 for(const [n,l] of Object.entries(sets)){const w=l.length*390+(l.length+1)*16;
  const p=await br.newPage({viewport:{width:w,height:840},deviceScaleFactor:1.5});
  await p.setContent('<body style="margin:0;background:#3a3f3b;font:700 22px Segoe UI,sans-serif;color:#fff;display:flex;gap:16px;padding:0 16px 16px">'+l.map(s=>'<div><div style="height:44px;line-height:44px;text-align:center">'+label[s]+'</div><img width="390" height="780" src="data:image/png;base64,'+fs.readFileSync(S+'/mock/'+n+'-'+s+'.png').toString('base64')+'"></div>').join('')+'</body>');
  await p.waitForTimeout(200);await p.screenshot({path:dst+'/'+n+'.png'});await p.close();}
 await br.close();})();
