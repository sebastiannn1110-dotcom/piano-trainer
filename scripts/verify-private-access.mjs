import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, scryptSync } from 'node:crypto';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
const port = 3410;
const origin = 'https://piano.test';
const password = randomBytes(24).toString('hex');
const salt = randomBytes(16);
const child = spawn(process.execPath, ['scripts/start-web.mjs','--hostname','127.0.0.1','--port',String(port)], {
  env:{...process.env,NODE_ENV:'production',PIANO_LOCAL_ONLY:'',PIANO_PUBLIC_ORIGIN:origin,PIANO_ACCESS_PASSWORD_HASH:`scrypt:${salt.toString('hex')}:${scryptSync(password,salt,64).toString('hex')}`,PIANO_SESSION_SECRET:randomBytes(48).toString('hex'),PIANO_AUDIO_PORT:'18999'},stdio:['ignore','pipe','pipe'],
});
let log=''; child.stdout.on('data',c=>{log+=c;});child.stderr.on('data',c=>{log+=c;});
// Raw HTTP emulates the HTTPS edge proxy preserving its Host header. Node's
// bundled fetch may replace Host with the transport destination in this version.
const request = (path, init={}) => new Promise((resolve,reject) => {
  const outgoing = httpRequest(`http://127.0.0.1:${port}${path}`,{method:init.method ?? 'GET',headers:{host:'piano.test',...init.headers}},incoming => {
    const chunks=[];incoming.on('data',chunk=>chunks.push(chunk));incoming.on('error',reject);
    incoming.on('end',()=>{const headers=new Headers();for(const [key,value] of Object.entries(incoming.headers)){if(value!==undefined)headers.set(key,Array.isArray(value)?value.join(', '):value);}resolve(new Response(Buffer.concat(chunks),{status:incoming.statusCode,headers}));});
  });
  outgoing.on('error',reject);outgoing.setTimeout(20_000,()=>outgoing.destroy(new Error('timeout')));
  if(init.body)outgoing.write(init.body);outgoing.end();
});
const checks=[];
try {
  for(let i=0;i<120;i++){try{await request('/access');break;}catch{if(child.exitCode!==null)throw Error('Server failed: '+log);await new Promise(r=>setTimeout(r,250));}}
  for(const path of ['/api/audio/sources','/api/audio/jobs/0123456789abcdef/audio','/api/scores/convert','/api/access/status']){
    assert.equal((await request(path)).status,401);checks.push(`unauthorized ${path}`);
  }
  const entry=await request('/'); assert.equal(entry.status,307);assert.equal(entry.headers.get('location'),origin+'/access');checks.push('UI redirects to public HTTPS origin');
  const health=await request('/api/health');assert.equal(health.status,503);assert.deepEqual(await health.json(),{status:'unavailable'});checks.push('public minimal health without worker');
  const login=await request('/api/access/login',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({password})});
  assert.equal(login.status,200);const setCookie=login.headers.get('set-cookie');for(const flag of ['HttpOnly','Secure','SameSite=strict'])assert.ok(setCookie.includes(flag));const cookie=setCookie.split(';')[0];checks.push('login + Secure HttpOnly SameSite cookie');
  const status=await request('/api/access/status',{headers:{cookie}});assert.equal(status.status,200);assert.deepEqual(await status.json(),{private:true});checks.push('authenticated endpoint');
  for(const headers of [{cookie},{cookie,origin:'https://evil.test'},{cookie,origin,'sec-fetch-site':'cross-site'}]){
    assert.equal((await request('/api/scores/convert',{method:'POST',headers:{...headers,'x-piano-import':'1'},body:'%PDF-test'})).status,403);
  }checks.push('CSRF + missing Origin rejected');
  const valid=await request('/api/scores/convert',{method:'POST',headers:{cookie,origin,'x-piano-import':'1'},body:'invalid-file'});assert.equal(valid.status,415);checks.push('authenticated upload reaches format validation');
  const localHost=await request('/api/access/status',{headers:{host:'localhost:3410'}});assert.equal(localHost.status,401);checks.push('loopback Host cannot bypass production');
  const logout=await request('/api/access/logout',{method:'POST',headers:{cookie,origin}});assert.equal(logout.status,200);assert.match(logout.headers.get('set-cookie'),/Max-Age=0/);checks.push('logout expires cookie');
  const failures=[];for(let i=0;i<8;i++)failures.push((await request('/api/access/login',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({password:'incorrect'})})).status);assert.ok(failures.includes(429));checks.push('login rate limit');
  console.log(JSON.stringify({passed:checks.length,checks},null,2));
} finally {child.kill('SIGTERM');if(child.exitCode===null)await once(child,'exit');}
