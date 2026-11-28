import { afterEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
const temporary: string[] = [];
afterEach(() => temporary.splice(0).forEach(path => rmSync(path, { recursive: true, force: true })));
describe("local standalone environment", () => {
  it("loads the root private production environment without printing values", () => {
    const directory = mkdtempSync(join(tmpdir(), "piano-env-test-")); temporary.push(directory);
    writeFileSync(join(directory, ".env.local"), "PIANO_ENV_FIXTURE=synthetic-private-value\n", { mode: 0o600 });
    const source = `import {loadLocalProductionEnvironment} from ${JSON.stringify(pathToFileURL(resolve("scripts/load-local-env.mjs")).href)}; loadLocalProductionEnvironment(${JSON.stringify(directory)}); console.log(process.env.PIANO_ENV_FIXTURE === "synthetic-private-value");`;
    const output = execFileSync(process.execPath, ["--input-type=module", "-e", source], { encoding: "utf8", env: { PATH: process.env.PATH, NODE_ENV: "production" } });
    expect(output.trim()).toBe("true");
    expect(output).not.toContain("synthetic-private-value");
  });
  it("preserves explicit environment values above the local file", () => {
    const directory = mkdtempSync(join(tmpdir(), "piano-env-test-")); temporary.push(directory);
    writeFileSync(join(directory, ".env.local"), "PIANO_ENV_FIXTURE=local-fixture\n", { mode: 0o600 });
    const source = `import {loadLocalProductionEnvironment} from ${JSON.stringify(pathToFileURL(resolve("scripts/load-local-env.mjs")).href)}; loadLocalProductionEnvironment(${JSON.stringify(directory)}); console.log(process.env.PIANO_ENV_FIXTURE === "runtime-fixture");`;
    const output = execFileSync(process.execPath, ["--input-type=module", "-e", source], { encoding: "utf8", env: { PATH: process.env.PATH, NODE_ENV: "production", PIANO_ENV_FIXTURE: "runtime-fixture" } });
    expect(output.trim()).toBe("true");
  });
});
