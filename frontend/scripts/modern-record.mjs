import { chromium } from "@playwright/test"
import { createServer } from "vite"
import { mkdirSync } from "node:fs"
const dir="../audit-output/modern/recordings"
mkdirSync(dir,{recursive:true})
const server=await createServer({server:{host:"127.0.0.1",port:3179,strictPort:true},logLevel:"silent"})
await server.listen()
const browser=await chromium.launch()
try {
for(const [name,path] of Object.entries({Today:"/dashboard",Interview:"/mock-interview",Landing:"/"})){
 const viewport={width:1280,height:800}
 const context=await browser.newContext({viewport,recordVideo:{dir,size:viewport}})
 const page=await context.newPage()
 const base="http://127.0.0.1:3179"
 await page.route("**/*",r=>r.request().url().startsWith(base+"/")?r.continue():r.abort())
 if(name!=="Landing")await page.addInitScript(()=>{document.cookie="career_copilot_demo=1; path=/"})
 let route=path
 if(name==="Interview"){
   const id='local-33333333-3333-3333-3333-333333333333'
   route='/mock-interview/session/'+id
   await page.addInitScript(id=>{
     const ownerId='demo-user'
     const questions=['Walk me through a production incident you owned end to end. What did you change?', 'How would you isolate a slow query?', 'How did you resolve a disagreement?'].map((question,index)=>({id:'q'+index,position:index+1,question,question_type:'technical'}))
     sessionStorage.setItem('career-copilot-live-interview:'+ownerId,JSON.stringify({id,ownerId,createdAt:new Date().toISOString(),setup:{mode:'mixed',target_role:'Product engineer',question_count:3},questions,responses:[],answerDraft:''}))
   },id)
 }
 await page.goto(base+route)
 await page.locator(name==="Interview"?".mi-answer-form":"h1").first().waitFor()
 await page.waitForTimeout(1800)
 if(name==="Landing"){
   await page.locator(".match-prompt button").click()
   await page.waitForTimeout(500)
   const top=await page.locator(".lp-stages").evaluate(el=>el.getBoundingClientRect().top+scrollY)
   for(let i=0;i<100;i++){
     await page.evaluate(y=>window.scrollTo({top:y,behavior:"instant"}),top*i/100)
     await page.waitForTimeout(32)
   }
 }else if(name==="Interview"){
   await page.locator(".mi-answer-form textarea").first().pressSequentially("I started by checking the logs.",{delay:65})
 }else await page.reload()
 await page.waitForTimeout(1700)
 console.log(name,await page.title())
 const video=page.video()
 await context.close()
 await video.saveAs(dir+"/"+name+".webm")
 await video.delete()
}
}finally{await browser.close();await server.close()}
