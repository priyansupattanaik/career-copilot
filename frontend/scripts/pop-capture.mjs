import { chromium } from '@playwright/test'
import { createServer } from 'vite'
import { mkdirSync, appendFileSync, readFileSync } from 'node:fs'
const stage = process.argv[2] || 'before'
const dir = '../audit-output/pop-' + stage
mkdirSync(dir, {recursive:true})
const routes = Array.from(readFileSync('src/App.tsx','utf8').matchAll(/path="([^"]+)"/g), m=>m[1])
const ids = {username:'ada-lovelace',jobId:'demo-job-1',pathId:'demo-path-1',topicId:'demo-item-1',sessionId:'demo-interview-1',reportId:'demo-ats-1'}
const server = await createServer({server:{port:3176,host:'127.0.0.1',strictPort:true},logLevel:'silent'})
await server.listen()
const browser = await chromium.launch()
try {
const queue = routes.flatMap((pattern,i)=>['light','dark'].map(theme=>({pattern,i,theme})))
await Promise.all(Array.from({length:4},async()=>{
while(queue.length){
 const {pattern,i,theme}=queue.shift()
 const route=pattern==='*'?'/missing/page':pattern.replace(/:(\w+)/g,(_,key)=>ids[key])
 if(process.argv[3] && !process.argv[3].split(',').includes(String(i))) continue
 const page=await browser.newPage({colorScheme:theme})
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,150))})
 await page.route('**/*',r=>r.request().url().startsWith('http://127.0.0.1:3176/')?r.continue():r.abort())
 await page.addInitScript(({theme,demo})=>{
 localStorage.setItem('career-copilot-theme',theme)
 if(demo)document.cookie='career_copilot_demo=1; path=/'
 },{theme,demo:i>=9})
 await page.setViewportSize({width:390,height:844})
 await page.goto('http://127.0.0.1:3176'+route,{waitUntil:'domcontentloaded'})
 await page.waitForTimeout(1400)
 for(const [width,height] of [[390,844],[768,1024],[1440,900],...(stage!=='after'?[]:[[320,568],[1366,768],[1920,1080]])]){
 await page.setViewportSize({width,height})
 await page.waitForTimeout(350)
 if(stage==='shell' && width===1440){
   await page.keyboard.press('Control+k')
   const search=page.getByRole('textbox',{name:'Find a page or action'})
   await search.fill('saved jobs',{timeout:5000})
   await page.screenshot({path:dir+'/search-'+theme+'.jpg'})
   await page.keyboard.press('Enter')
   await page.waitForURL('**/jobs/saved',{timeout:5000})
 }
 const file=[i,theme,width].join('-')+'.jpg'
 await page.screenshot({path:dir+'/'+file,quality:82,animations:'disabled',timeout:10000})
 const data=await page.evaluate(()=>({path:location.pathname,title:document.querySelector('h1')?.textContent,overflow:document.documentElement.scrollWidth-innerWidth,actual:document.documentElement.dataset.theme}))
 appendFileSync(dir+'/routes.jsonl',JSON.stringify({file,pattern,theme,width,...data,errors})+'\n')
 }
 await page.close()
}
}))
} finally {await browser.close();await server.close()}
