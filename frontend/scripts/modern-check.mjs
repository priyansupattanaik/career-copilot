import { spawn } from "node:child_process";
import { mkdirSync,openSync,writeFileSync } from "node:fs";
const [pass,ids]=process.argv.slice(2);
if(!/^[0-9]+[abc]?$/.test(pass)|| !/^[0-9,]+$/.test(ids)) throw Error("Expected pass and routes");
const dir="../audit-output/modern/"+pass;
mkdirSync(dir,{recursive:true});
async function run(name,command){
 const file=openSync(dir+"/"+name+".log","w");
 return new Promise((resolve,reject)=>{
 const child=spawn(command,{shell:true,windowsHide:true,stdio:["ignore",file,file]});
 child.on("error",reject);
 child.on("exit",exit=>{console.log(command,exit);resolve({command,exit})});
 });
}
const results=await Promise.all([
 run("typecheck","npm run typecheck"),
 run("lint","npm run lint -- --cache --cache-location ../audit-output/modern/eslintcache"),
 run("test","npm run test"),
 run("capture","node scripts/pop-capture.mjs modern"+pass+" "+ids)
]);
writeFileSync(dir+"/results.json", JSON.stringify(results,null,2));
if(results.some(x=>x.exit!==0))process.exitCode=1;
