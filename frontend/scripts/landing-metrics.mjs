import { chromium } from "playwright";
const browser = await chromium.launch();
try {
  const page = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate",{rate:4});
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions",{offline:false,latency:150,downloadThroughput:200000,uploadThroughput:93750});
  await page.addInitScript(()=>{
    const m=window.metrics={lcp:0,cls:0,events:[],long:[],frames:[]};
    for(const type of ["largest-contentful-paint","layout-shift","event","longtask"]){
      new PerformanceObserver(list=>{
        for(const entry of list.getEntries()){
          if(type==="largest-contentful-paint")m.lcp=entry.startTime;
          if(type==="layout-shift"&&!entry.hadRecentInput)m.cls+=entry.value;
          if(type==="event"&&entry.interactionId)m.events.push(entry.duration);
          if(type==="longtask")m.long.push([entry.startTime,entry.duration]);
        }
      }).observe({type,buffered:true,...(type==="event"?{durationThreshold:16}:{})});
    }
  });
  await page.goto(process.env.PLAYWRIGHT_BASE_URL);
  await page.locator(".requirements").waitFor();
  await page.waitForTimeout(3500);
  await page.evaluate(()=>{
    const m=window.metrics;
    m.start=performance.now();
    requestAnimationFrame(function frame(t){m.frames.push(t);if(t<m.start+3000)requestAnimationFrame(frame)});
  });
  for(const i of [1,2,3,0]){
    await page.locator(".requirements button").nth(i).tap();
    await page.waitForTimeout(800);
  }
  console.log(JSON.stringify(await page.evaluate(()=>{
    const {lcp,cls,events,long,frames,start}=window.metrics;
    return {lcp,cls,events,inp:events.length?Math.max(...events):null,long,animationTasks:long.filter(([time])=>time>=start&&time<=start+3000),fps:1000*(frames.length-1)/(frames.at(-1)-frames[0])};
  })));
}finally{await browser.close()}
