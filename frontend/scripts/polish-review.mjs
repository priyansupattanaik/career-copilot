import {chromium} from 'playwright';
const b=await chromium.launch();
const out='../audit-output/landing-auth-final-polish/';
const [stage,base]=process.argv.slice(2);
try{
for(const theme of ['dark','light']){
 const p=await b.newPage();
 await p.addInitScript(t=>localStorage.setItem('career-copilot-theme',t),theme);
 p.on('pageerror',e=>console.log('pageerror',e.message));
 p.on('console',m=>{if(m.type()==='error')console.log('console error',m.text().slice(0,90))});
 for(const [route,title] of [['/','home'],['/teams','team'],['/sign-in','signin'],['/sign-up','signup']]){
 await p.goto(base+route,{waitUntil:'domcontentloaded'});
 await p.locator('h1').first().waitFor();
 await p.evaluate(()=>document.fonts.ready);
 for(const width of [1440,1024,1023,900,899,768,767,390,320]){
 await p.setViewportSize({width,height:width===320?640:900});
 await p.waitForTimeout(140);
 const overflow=await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
 if(overflow)console.log('overflow',theme,title,width,overflow);
 if([320,390,768,1440].includes(width)){
 await p.waitForTimeout(350);
 const checks=await p.evaluate(()=>{
   const lum=color=>{
     const channels=color.match(/[0-9.]+/g).slice(0,3).map(v=>Number(v)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
     return channels[0]*.2126+channels[1]*.7152+channels[2]*.0722;
   };
   const ratios=[],clipped=[];
   for(const node of document.querySelectorAll("h1, .intro p, .intro a, .requirements button, .teams-name,.teams-link,.auth-action,.auth-field label,.auth-switch,.auth-heading p,.lp-footer-links a")){
     if(!node.getClientRects().length)continue;
     const fg=getComputedStyle(node).color;
     let bg,el=node;
     while(el){bg=getComputedStyle(el).backgroundColor;if(bg.startsWith("rgb("))break;el=el.parentElement}
     if(!el||!fg.startsWith("rgb("))continue;
     const a=lum(fg),b=lum(bg);
     const ratio=(Math.max(a,b)+.05)/(Math.min(a,b)+.05);
     ratios.push(ratio);
     if(ratio<4.5||node.scrollWidth>node.clientWidth+2)clipped.push([node.className,ratio.toFixed(2),node.scrollWidth-node.clientWidth]);
   }
   return {count:ratios.length,min:Math.min(...ratios).toFixed(2),flags:clipped};
 });
 console.log(theme,title,width,JSON.stringify(checks));
 await p.screenshot({path:out+[stage,theme,title,width].join('-')+'.jpg',quality:84,fullPage:title!=='home'});
 }
 }
 console.log(stage,theme,title);
 }
 await p.close()
}
}finally{await b.close()}
