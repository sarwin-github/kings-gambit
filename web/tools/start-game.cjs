const {spawn,spawnSync}=require("node:child_process");
const path=require("node:path");
const fs=require("node:fs");
const root=path.resolve(__dirname,"..");
const vite=path.join(root,"node_modules/vite/bin/vite.js");
const dist=path.join(root,"dist");
// The optimized build is served on its own port so the live dev server on 5186
// (used while editing) keeps running untouched.
const prodUrl="http://127.0.0.1:5187/";
const devUrl="http://127.0.0.1:5186/";
const stamp=path.join(dist,".launcher-build");
async function ready(url){
 try {
  const r=await fetch(url,{signal:AbortSignal.timeout(1100),redirect:"error"});
  return r.ok&&(await r.text()).includes("King's Gambit");
 }catch{return false;}
}
async function waitFor(url){
 for(let i=0;i<60&&!await ready(url);i++)await new Promise(r=>setTimeout(r,350));
 return ready(url);
}
// Newest change to anything that goes into the build.
function newest(p){
 let t=0;
 try {
  const s=fs.statSync(p);
  if(!s.isDirectory())return s.mtimeMs;
  t=s.mtimeMs;
  for(const e of fs.readdirSync(p)) if(e!=="node_modules")t=Math.max(t,newest(path.join(p,e)));
 }catch{}
 return t;
}
// Rebuild the optimized game when the source changed since the last launcher
// build (a build takes a few seconds). The stamp also tells a launcher build
// apart from one made for another base path, such as the Pages deploy.
function buildIfStale(){
 const built=fs.existsSync(stamp)?fs.statSync(stamp).mtimeMs:0;
 const inputs=["src","public","index.html","vite.config.ts","package.json","tsconfig.json"].map(p=>newest(path.join(root,p)));
 if(built&&built>=Math.max(...inputs))return true;
 console.log("Optimizing the game...");
 const r=spawnSync(process.execPath,[vite,"build"],{cwd:root,stdio:"inherit",env:{...process.env,PUBLIC_BASE:"/"}});
 if(r.status!==0)return false;
 fs.writeFileSync(stamp,new Date().toISOString());
 return true;
}
async function serve(url,args){
 if(await ready(url))return true;
 spawn(process.execPath,[vite,...args],{cwd:root,windowsHide:true,stdio:"ignore",detached:true}).unref();
 return waitFor(url);
}
(async()=>{
 let url=prodUrl;
 const optimized=!process.argv.includes("--dev")&&buildIfStale()&&await serve(prodUrl,["preview","--host","127.0.0.1","--port","5187","--strictPort"]);
 if(!optimized){
  // Fall back to the dev server if the optimized build could not be made.
  url=devUrl;
  if(!await serve(devUrl,["--host","127.0.0.1","--port","5186","--strictPort"]))throw Error("Could not start the chess game on port 5186.");
 }
 const hidden={windowsHide:true,stdio:"ignore",detached:true};
 const home=path.join(process.env.LOCALAPPDATA,"KingsGambit");
 const runtime=path.join(home,"Runtime","chrome.exe");
 if(fs.existsSync(path.join(home,"mobile.enabled")) && fs.existsSync(path.join(dist,"index.html"))){
   const active=await fetch("http://127.0.0.1:4187/",{signal:AbortSignal.timeout(900)}).catch(()=>null);
   if(!active) spawn(process.execPath,[path.join(__dirname,"private-game.cjs")],hidden).unref();
 }
 if(!process.argv.includes("--check")){
   // Windows' graphics settings pin this runtime to the high-performance GPU;
   // the flag asks Chromium for it too.
   if(fs.existsSync(runtime)) spawn(runtime,["--app="+url,"--user-data-dir="+path.join(home,"Profile"),"--no-first-run","--no-default-browser-check","--start-maximized","--use-angle=d3d11","--force_high_performance_gpu"],{detached:true,stdio:"ignore"}).unref();
   else spawn("explorer.exe",[url],hidden).unref();
 }
 console.log("King's Gambit ready"+(optimized?"":" (dev build)"));
})().catch(e=>{console.error(e);process.exitCode=1;spawn("msg.exe",[process.env.USERNAME,e.message],{windowsHide:true});});
