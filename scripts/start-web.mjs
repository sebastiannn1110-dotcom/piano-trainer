import { cp } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { loadLocalProductionEnvironment } from './load-local-env.mjs';
loadLocalProductionEnvironment();
const args = process.argv.slice(2);
const option = name => {const index=args.indexOf(name);return index < 0 ? undefined : args[index+1];};
const hostname = option('--hostname') ?? '127.0.0.1';
const port = option('--port') ?? process.env.PORT ?? '3000';
if (process.env.PIANO_LOCAL_ONLY === '1' && !['127.0.0.1','localhost','::1'].includes(hostname)) throw Error('El modo local solo puede escuchar en loopback.');
const output = path.resolve('.next/standalone');
// Next standalone intentionally omits these assets. This local runner mirrors
// the copies performed by Docker, without depending on next start's unsupported mode.
await cp('public',path.join(output,'public'),{recursive:true});
await cp('.next/static',path.join(output,'.next/static'),{recursive:true});
const environment={...process.env,NODE_ENV:'production',HOSTNAME:hostname,PORT:port,PIANO_AUDIO_DATA:path.resolve(process.env.PIANO_AUDIO_DATA ?? '.local/audio')};
const localOmr=path.resolve('.tools/audiveris/opt/audiveris/bin/Audiveris');
if (!environment.AUDIVERIS_BIN && existsSync(localOmr)) environment.AUDIVERIS_BIN=localOmr;
const server=spawn(process.execPath,[path.join(output,'server.js')],{stdio:'inherit',env:environment});
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>server.kill(signal));
server.on('error',error=>{console.error(error.message);process.exitCode=1;});
server.on('exit',(code,signal)=>{process.exitCode=code ?? (signal==='SIGTERM'||signal==='SIGINT' ? 0 : 1);});
