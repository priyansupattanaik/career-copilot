import { chromium } from '@playwright/test'
import { createServer } from 'vite'
import { mkdirSync, appendFileSync, readFileSync } from 'node:fs'
const stage = process.argv[2] || 'before'
if (!/^[a-z0-9-]+$/.test(stage)) throw new Error('Use a simple capture name')
const dir = '../audit-output/pop-' + stage
mkdirSync(dir)
const routes = Array.from(readFileSync('src/App.tsx','utf8').matchAll(/path="([^"]+)"/g), m=>m[1])
const modern = stage.startsWith("modern")
const publicFixture = modern || stage.startsWith('after-public') || stage.startsWith('loop')
const ids = {username:publicFixture?'sample_candidate':'ada-lovelace',jobId:'demo-job-1',pathId:'demo-path-1',topicId:'demo-item-1',sessionId:'demo-interview-1',reportId:'demo-ats-1'}
const server = await createServer({server:{port:3176,host:'127.0.0.1',strictPort:true},logLevel:'silent'})
await server.listen()
const browser = await chromium.launch()
try {
const queue = routes.flatMap((pattern,i)=>['light','dark'].map(theme=>({pattern,i,theme})))
await Promise.all(Array.from({length:4},async()=>{
while(queue.length){
 const {pattern,i,theme}=queue.shift()
 let route=stage.startsWith('loop') && i===26 ? '/resume-analysis?tab=resumes' : pattern==='*'?'/missing/page':pattern.replace(/:(\w+)/g,(_,key)=>ids[key])
 if(process.argv[3] && !process.argv[3].split(',').includes(String(i))) continue
 const page=await browser.newPage({colorScheme:theme})
 const errors=[]
 const blocked=new Set()
 page.on('pageerror',e=>errors.push(e.message))
 page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,150))})
 await page.route('**/*',r=>r.request().url().startsWith('http://127.0.0.1:3176/')?r.continue():(blocked.add(new URL(r.request().url()).hostname),r.abort()))
 if(publicFixture){
   await page.route('**/api/backend/public/profiles/sample_candidate', route =>
     route.fulfill({json:{profile:{username:'sample_candidate',full_name:'Sample Candidate',current_role:'Software Engineer',target_role:'Backend Engineer',location:'Bengaluru',years_experience:4,bio:'Builds reliable services and writes the decisions down.'},sections:{links:[{label:'Portfolio',url:'https://example.com'}],skills:[{name:'Python'}],experiences:[{role:'Software Engineer',company:'Northstar Labs',start_date:'2022-01',is_current:true,highlights:['Shipped the search API.']}],projects:[{name:'Catalog search',role:'Builder',description:'Search over stored job listings.',technologies:['Python']}],education:[{institution:'Example University',degree:'B.Tech',field_of_study:'Computer Science',start_date:'2016',end_date:'2020'}]}}}))
 }
 await page.addInitScript(({theme,demo})=>{
 window.captureShift = 0
 new PerformanceObserver(list => {
   for(const entry of list.getEntries()){
     if(!entry.hadRecentInput)window.captureShift += entry.value
   }
 }).observe({type:'layout-shift',buffered:true})
 localStorage.setItem('career-copilot-theme',theme)
 if(demo)document.cookie='career_copilot_demo=1; path=/'
 },{theme,demo:i>=9 && i<33 && !stage.startsWith("after-public")})
 await page.setViewportSize({width:390,height:844})
 if(i===21 && (modern || stage.startsWith('loop'))){
   const id='local-33333333-3333-3333-3333-333333333333'
   route='/mock-interview/session/'+id
   await page.addInitScript(id=>{
     const ownerId='demo-user'
     const questions=['Walk me through a production incident you owned end to end. What did you change?', 'How would you isolate a slow query?', 'How did you resolve a disagreement?'].map((question,index)=>({id:'q'+index,position:index+1,question,question_type:'technical'}))
     sessionStorage.setItem('career-copilot-live-interview:'+ownerId,JSON.stringify({id,ownerId,createdAt:new Date().toISOString(),setup:{mode:'mixed',target_role:'Product engineer',question_count:3},questions,responses:[],answerDraft:''}))
   },id)
 }
 await page.goto('http://127.0.0.1:3176'+route,{waitUntil:'domcontentloaded'})
 await page.waitForFunction(() => {
   if (document.querySelector('[data-workspace-loading]')) return false
   const heading = document.querySelector('h1')
   return Boolean(heading && !/loading/i.test(heading.textContent || ''))
 }, { timeout: 15000 }).catch(() => {})
 if((modern || stage.startsWith('loop')) && i>=18 && i<=22) await page.locator(i===21 ? '.mi-answer-form' : i===20 ? '.mi-report-grid' : '.mi-page h1').first().waitFor({timeout:12000})
 await page.waitForTimeout(1600)
 if(modern) await page.evaluate(()=>document.fonts.ready)
 for(const [width,height] of modern ? (process.argv[3] ? [[390,844],[1440,900]] : [[390,844],[1440,900],[320,568],[768,1024]]) : [[390,844],[768,1024],[1440,900],...(!stage.startsWith('after') && !stage.startsWith('loop')?[]:[[320,568],[1920,1080]])]){
 await page.setViewportSize({width,height})
 await page.waitForTimeout(modern ? 700 : 220)
 if(modern && i===1 && width===1440) await page.evaluate(()=>Promise.all([...document.querySelectorAll(".teams-photo")].map(img=>img.decode())))
 if((stage==='shell' || stage.startsWith('loop2')) && i===10 && width===1440){
   await page.keyboard.press('Control+k')
   const search=page.getByRole('textbox',{name:'Find a page or action'})
   await search.fill('saved jobs',{timeout:5000})
   await page.screenshot({path:dir+'/search-'+theme+'.jpg'})
   await page.keyboard.press('Enter')
   await page.waitForURL('**/jobs/saved',{timeout:5000})
   await page.goto('http://127.0.0.1:3176/dashboard')
   await page.locator('.dash-root').waitFor()
 }
 if(stage.startsWith('loop5') && i===11){
   const trigger=page.locator('.jobs-title-trigger').first()
   await trigger.click({timeout:8000})
   await page.locator('.jobs-dialog').waitFor()
   await page.screenshot({path:dir+'/split-'+theme+'-'+width+'.jpg'})
   await page.keyboard.press('Escape')
   await page.locator('.jobs-dialog').waitFor({state:'hidden'})
   await page.evaluate(()=>window.scrollTo(0,0))
 }
 const file=[i,theme,width].join('-')+'.jpg'
 await page.screenshot({path:dir+'/'+file,quality:82,animations:'disabled',timeout:10000})
 const data=await page.evaluate(()=>{
   const contrast=[], clipping=[]
   const rgb=color=>color.match(/[0-9.]+/g)?.map(Number)
   function luminance(values){
     const channels=values.slice(0,3).map(value=>value/255)
       .map(c=>c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4)
     return channels[0]*.2126+channels[1]*.7152+channels[2]*.0722
   }
   for(const el of document.querySelectorAll('body *')){
     if(!el.clientWidth || el.clientWidth<3 || !el.clientHeight || !el.checkVisibility({opacityProperty:true,visibilityProperty:true})) continue
     const style=getComputedStyle(el)
     const label=el.tagName+'.'+el.classList.value
     if(el.scrollWidth>el.clientWidth+2 && style.overflowX==='hidden' && style.textOverflow!=='ellipsis') clipping.push(label)
     if(![...el.childNodes].some(node=>node.nodeType===3 && node.textContent.trim()) || el.matches(':disabled'))continue
     let background, parent=el
     while(parent){
       const layer=getComputedStyle(parent)
       if(layer.backgroundImage!=='none'||!layer.backgroundColor.startsWith('rgb'))break
       const color=rgb(layer.backgroundColor)
       if(color.length===3){background=color;break}
       if(color[3]>0)break
       parent=parent.parentElement
     }
     if(!background || !style.color.startsWith('rgb('))continue
     const fg=luminance(rgb(style.color)), bg=luminance(background)
     const ratio=(Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05)
     const large=parseFloat(style.fontSize)>=(Number(style.fontWeight)>=700?18.67:24)
     if(ratio<(large?3:4.5))contrast.push([label,ratio.toFixed(2),style.color,background])
   }
   return {contrast,clipping,shift:window.captureShift,path:location.pathname,title:document.querySelector('h1')?.textContent,overflow:document.documentElement.scrollWidth-innerWidth,actual:document.documentElement.dataset.theme}})
 appendFileSync(dir+'/routes.jsonl',JSON.stringify({file,pattern,theme,width,...data,errors,blocked:[...blocked]})+'\n')
 }
 await page.close()
}
}))
if(modern && process.argv[3]){
 const sheet=await browser.newPage({viewport:{width:1140,height:360}})
 for(const id of process.argv[3].split(',')){
   const ref=['11','12','13'].includes(id)?'jobs':'today'
   const files=[...['390','1440'].map(w=>'../audit-output/modern/reference/'+ref+'-'+w+'.png'), ...['390','1440'].map(w=>dir+'/'+id+'-light-'+w+'.jpg')]
   const tags=files.map((f,i)=>'<img style="width:'+(i%2?407:156)+'px" src="data:image/'+(i<2?'png':'jpeg')+';base64,'+readFileSync(f).toString('base64')+'">')
   await sheet.setContent('<body style="margin:0;background:#999;display:flex;gap:4px;align-items:flex-start">'+tags.join('')+'</body>')
   await sheet.screenshot({path:dir+'/'+id+'.jpg'})
 }
}
if(stage.startsWith('loop') && process.argv[3]){
 const sheet=await browser.newPage({viewport:{width:1200,height:850}})
 for(const id of process.argv[3].split(',')){
 const tiles=[]
 for(const theme of ['light','dark']) for(const width of [320,390,768,1440,1920]){
 const data=readFileSync(dir+'/'+[id,theme,width].join('-')+'.jpg').toString('base64')
 tiles.push('<img width="'+(width<400?146:width===768?208:350)+'" src="data:image/jpeg;base64,'+data+'">')
 }
 await sheet.setContent('<style>body{margin:0;background:#999;display:grid;grid-template-columns:146px 146px 208px 350px 350px}</style>'+tiles.join(''))
 await sheet.locator('body').screenshot({path:dir+'/'+id+'.jpg'})
 }
}
} finally {await browser.close();await server.close()}
