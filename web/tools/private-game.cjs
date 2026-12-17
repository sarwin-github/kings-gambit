// Only Tailscale Serve proxies this loopback endpoint. Serve strips client identity headers.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const root = path.resolve(__dirname, '../dist');
const ts = path.join(process.env.ProgramFiles,'Tailscale','tailscale.exe');
const state = JSON.parse(execFileSync(ts,['status','--json'],{windowsHide:true,encoding:'utf8'}));
const login = state.User?.[state.Self?.UserID]?.LoginName;
if (!login || state.BackendState !== 'Running') process.exit(1);
const types = {'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg','.svg':'image/svg+xml','.glb':'model/gltf-binary','.wasm':'application/wasm','.woff2':'font/woff2','.mp3':'audio/mpeg'};
http.createServer((req,res)=>{
  const fail = code => {res.writeHead(code);res.end();};
  if (req.headers['tailscale-user-login'] !== login) return fail(403);
  if (!['GET','HEAD'].includes(req.method)) return fail(405);
  let name;
  try { name=decodeURIComponent(new URL(req.url,'http://localhost').pathname); }
  catch {return fail(400);}
  if (name === '/') name='/index.html';
  if (!/^\/[a-z0-9_ .\/-]+$/i.test(name) || name.includes('..')) return fail(404);
  const file=path.resolve(root,'.'+name);
  if (!file.startsWith(root+path.sep)) return fail(404);
  fs.stat(file,(err,stat)=>{
    if (err || !stat.isFile()) return fail(404);
    res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Content-Length':stat.size,'Cache-Control':name.startsWith('/assets/')?'private, max-age=31536000, immutable':'no-cache','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'});
    if(req.method==='HEAD') return res.end();
    fs.createReadStream(file).on('error',()=>res.destroy()).pipe(res);
  });
}).listen(4187,'127.0.0.1');
