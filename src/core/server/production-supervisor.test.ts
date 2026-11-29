// @vitest-environment node
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

const script = path.resolve("scripts/production-start.mjs");
function environment(root: string): NodeJS.ProcessEnv {
  return {...process.env, NODE_ENV:"production",RENDER:"true",PIANO_LOCAL_ONLY:"",PIANO_SERVER_PROFILE:"web-only",PORT:"10000",
    PIANO_PUBLIC_ORIGIN:"https://piano.example",PIANO_SESSION_SECRET:"public-test-fixture-not-a-secret-123456789",
    PIANO_ACCESS_PASSWORD_HASH:`scrypt:${"a".repeat(32)}:${"b".repeat(128)}`,
    PIANO_PYTHON:path.join(root,"absent-python"),PIANO_AUDIO_DATA:path.join(root,"audio"),TMPDIR:path.join(root,"temporary")};
}
describe("production supervisor profile", () => {
  // Windows terminates processes without POSIX signal forwarding; exercise this in Linux/container CI.
  it.skipIf(process.platform === "win32")("starts only web without Python or data directories and forwards SIGTERM", async () => {
    const root=await mkdtemp(path.join(tmpdir(),"piano-web-supervisor-"));
    await writeFile(path.join(root,"server.js"),`process.on("SIGTERM",()=>{console.log("WEB_STOPPED");process.exit(0)});console.log("WEB_STARTED:"+process.env.HOSTNAME+":"+process.env.PORT);setInterval(()=>{},1000);`);
    const child=spawn(process.execPath,[script],{cwd:root,env:environment(root),stdio:["ignore","pipe","pipe"]});
    const exited=once(child,"exit");let output="";let errors="";
    child.stdout.on("data",chunk=>{output+=String(chunk);});child.stderr.on("data",chunk=>{errors+=String(chunk);});
    try {
      await vi.waitFor(()=>expect(output).toContain("WEB_STARTED:0.0.0.0:10000"),{timeout:2500});
      await expect(readFile(path.join(root,"audio","token"))).rejects.toThrow();
      await expect(import("node:fs/promises").then(fs=>fs.stat(path.join(root,"audio")))).rejects.toThrow();
      child.kill("SIGTERM");expect(await exited).toEqual([0,null]);
      expect(output).toContain("WEB_STOPPED");expect(errors).toBe("");
    } finally {
      if(child.exitCode===null && child.signalCode===null){child.kill("SIGTERM");await exited;}
      await rm(root,{recursive:true,force:true});
    }
  });
  it.each(["missing-access","invalid-profile","local-bypass"])("refuses %s before starting web", async failure => {
    const root=await mkdtemp(path.join(tmpdir(),"piano-web-guard-"));
    try {
      await writeFile(path.join(root,"server.js"),'console.log("MUST_NOT_START")');
      const env=environment(root);
      if(failure==="missing-access")env.PIANO_SESSION_SECRET="";
      if(failure==="invalid-profile")env.PIANO_SERVER_PROFILE="web";
      if(failure==="local-bypass")env.PIANO_LOCAL_ONLY="1";
      const result=spawnSync(process.execPath,[script],{cwd:root,env,encoding:"utf8",timeout:3000});
      expect(result.status).toBe(1);expect(result.stdout).not.toContain("MUST_NOT_START");
      expect(result.stderr).not.toContain(env.PIANO_ACCESS_PASSWORD_HASH!);
      if(env.PIANO_SESSION_SECRET)expect(result.stderr).not.toContain(env.PIANO_SESSION_SECRET);
    } finally {await rm(root,{recursive:true,force:true});}
  });
  it.each([
    ["PIANO_ACCESS_PASSWORD_HASH", "INVALID_HASH_PRIVATE_SENTINEL"],
    ["PIANO_SESSION_SECRET", "SHORT_PRIVATE_SENTINEL"],
    ["PIANO_PUBLIC_ORIGIN", "INVALID_ORIGIN_PRIVATE_SENTINEL"],
    ["PIANO_ACCESS_PASSWORD_HASH", undefined],
    ["PIANO_SESSION_SECRET", undefined],
    ["PIANO_PUBLIC_ORIGIN", undefined],
  ] as const)("identifies only the invalid %s without disclosing its value", async (name,value) => {
    const root=await mkdtemp(path.join(tmpdir(),"piano-web-access-"));
    try {
      const env=environment(root);
      if(value===undefined)delete env[name];else env[name]=value;
      const result=spawnSync(process.execPath,[script],{cwd:root,env,encoding:"utf8",timeout:3000});
      expect(result.status).toBe(1);
      const error=result.stderr.split("\n").find(line=>line.startsWith("Error:"));
      expect(error).toContain(`Variables ausentes o inválidas: ${name}.`);
      for(const key of ["PIANO_ACCESS_PASSWORD_HASH","PIANO_SESSION_SECRET","PIANO_PUBLIC_ORIGIN"]){
        if(key!==name)expect(error).not.toContain(key);
        if(env[key])expect(result.stderr+result.stdout).not.toContain(env[key]);
      }
    } finally {await rm(root,{recursive:true,force:true});}
  });

});
