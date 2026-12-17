const {spawn}=require("node:child_process");
const path=require("node:path");
const fs=require("node:fs");
const root=path.resolve(__dirname,"..");
const url="http://127.0.0.1:5186/";
async function ready(){
 try {
  const r=await fetch(url,{signal:AbortSignal.timeout(1100),redirect:"error"});
  return r.ok&&(await r.text()).includes("King's Gambit");
 }catch{return false;}
}
(async()=>{
 if(!await ready()){
  const server=spawn(process.execPath,[path.join(root,"node_modules/vite/bin/vite.js"),"--host","127.0.0.1","--port","5186","--strictPort"],{cwd:root,windowsHide:true,stdio:"ignore",detached:true});
  server.unref();
  for(let i=0;i<60&&!await ready();i++)await new Promise(r=>setTimeout(r,350));
 }
 if(!await ready())throw Error("Could not start the chess game on port 5186.");
 const hidden={windowsHide:true,stdio:"ignore",detached:true};
 const home=path.join(process.env.LOCALAPPDATA,"KingsGambit");
 const runtime=path.join(home,"Runtime","chrome.exe");
 if(fs.existsSync(path.join(home,"mobile.enabled")) && fs.existsSync(path.join(root,'dist','index.html'))){
   const active=await fetch("http://127.0.0.1:4187/",{signal:AbortSignal.timeout(900)}).catch(()=>null);
   if(!active) spawn(process.execPath,[path.join(__dirname,"private-game.cjs")],hidden).unref();
 }
 if(!process.argv.includes("--check")){
   if(fs.existsSync(runtime)) spawn(runtime,["--app="+url,"--user-data-dir="+path.join(home,"Profile"),"--no-first-run","--no-default-browser-check","--start-maximized","--use-angle=d3d11"],{detached:true,stdio:"ignore"}).unref();
   else spawn("explorer.exe",[url],hidden).unref();
 }
 console.log("King's Gambit ready");
})().catch(e=>{console.error(e);process.exitCode=1;spawn("msg.exe",[process.env.USERNAME,e.message],{windowsHide:true});});
