import {chromium} from "playwright";
const browser=await chromium.launch();
const root="../audit-output/landing-revamp/gallery/";
const base=process.env.PLAYWRIGHT_BASE_URL;
async function capture(width,theme,video=false){
 const height=width===320?568:width===390?844:width===768?1024:980;
 const viewport={width,height};
 const ctx=await browser.newContext({viewport,recordVideo:video?{dir:root,size:viewport}:undefined});
 await ctx.addInitScript(t=>localStorage.setItem("career-copilot-theme",t),theme);
 const p=await ctx.newPage();
 p.on("pageerror",e=>console.log("ERROR",e.message));
 async function open(path){
   await p.goto(base+path);
   await p.addStyleTag({content:"html{scroll-behavior:auto!important}"});
   await p.locator("h1").first().waitFor();
   await p.evaluate(()=>document.fonts.ready);
   await p.waitForTimeout(1500);
   console.log(width,theme,path,await p.evaluate(()=>[document.documentElement.dataset.theme,document.documentElement.scrollWidth-innerWidth]));
 }
 const shot=key=>p.screenshot({path:root+width+"-"+theme+"-"+key+".jpg",quality:86});
 await open("/");
 if(video){
   for(const i of [1,2,3]){
     await p.locator(".requirements button").nth(i).click();
     await p.waitForTimeout(240);await shot("trace"+i);
   }
   for(const name of ["Data","Marketing","Software"]) {
     await p.getByRole("button",{name,exact:true}).click();await p.waitForTimeout(420);
   }
   await p.mouse.move(2,2);
   for(const selector of ["#system","#practice",".features",".promise",".finish","footer"]){
     const end=await p.locator(selector).evaluate(e=>e.getBoundingClientRect().top+scrollY-80);
     await p.evaluate(async y=>{
       const start=scrollY, t=performance.now(), duration=Math.max(900,(y-start)*1.7);
       await new Promise(done=>requestAnimationFrame(function tick(now){
         const f=Math.min(1,(now-t)/duration);scrollTo(0,start+(y-start)*f);if(f<1)requestAnimationFrame(tick);else done();
       }));
     },end);
     if(selector==="#practice")await p.locator(".lp-scene-card").evaluate(el=>el.scrollIntoView({block:"center"}));await p.waitForTimeout(selector==="#practice"?13000:700);
     await shot("mid-"+selector.replace(/[.#]/,""));
   }
 }else{
   for(const selector of [".proof","#system","#practice",".features",".promise",".finish","footer"]){
     await p.locator(selector).evaluate(e=>scrollTo(0,Math.max(0,e.getBoundingClientRect().top+scrollY-(e.matches("#system")?0:80))));
     await p.waitForTimeout(selector==="#practice"?1700:950);
     await shot(selector.replace(/[.#]/,""));
     if(selector==="#practice"){
       await p.locator(".lp-scene-card").evaluate(e=>e.scrollIntoView({block:"center"}));
       await p.waitForTimeout(600);
       await shot("candidate");
     }
     if(selector==="#system"){
       for(let i=1;i<4;i++){
         await p.locator("#system").evaluate((el,n)=>{
           if(innerWidth>=1024)scrollTo(0,scrollY+el.getBoundingClientRect().top+(el.offsetHeight-innerHeight)*n/3);
           else el.querySelectorAll("article")[n].scrollIntoView({block:"center"});
         },i);
         await p.waitForTimeout(650);
         await shot("step"+i);
       }
     }
   }
 }
 await open("/teams");await p.locator(".teams-photo").evaluateAll(images=>Promise.all(images.map(img=>{img.loading="eager";return img.decode()})));await shot("team");
 if(video){await p.evaluate(()=>scrollTo(0,document.body.scrollHeight));await p.waitForTimeout(900)}
 const recording=p.video();await ctx.close();
 if(recording){await recording.saveAs(root+width+"-tour.webm");await recording.delete()}
}
try{
 const widths=process.argv[2]==="desktop"?[1440,1920]:[320,390,768,1440,1920];
 if(process.argv[2]!=="video")for(const theme of ["dark","light"])await Promise.all(widths.map(w=>capture(w,theme)));
 if(process.argv[2]==="video")for(const w of [390,1440])await capture(w,"dark",true);
}finally{await browser.close()}
