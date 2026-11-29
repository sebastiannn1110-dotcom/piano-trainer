// @vitest-environment node
import { chmod, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { convertScanToMusicXml } from "./audiveris-converter.server";

afterEach(() => vi.unstubAllEnvs());

// This fixture is a POSIX executable with a Python shebang.
test.skipIf(process.platform === "win32")("stops a converter exceeding temporary storage and removes its workspace", async () => {
  const fixture = await mkdtemp(join(tmpdir(), "piano-converter-fixture-"));
  vi.stubEnv("TMPDIR", fixture);
  const before = new Set((await readdir(tmpdir())).filter(name => name.startsWith("piano-omr-")));
  const executable = join(fixture, "oversized-converter");
  // A sparse file tests the actual process/storage boundary without consuming
  // hundreds of MB. The stand-in writes no notation; it is not an OMR accuracy test.
  await writeFile(executable, "#!/usr/bin/env python3\nimport time\nwith open('oversized.tmp', 'wb') as f:\n f.truncate(600 * 1024 * 1024)\ntime.sleep(30)\n");
  await chmod(executable, 0o700);
  vi.stubEnv("AUDIVERIS_BIN", executable);
  try {
    await expect(convertScanToMusicXml(new TextEncoder().encode("%PDF-1.7 fixture"), "pdf", new AbortController().signal))
      .rejects.toMatchObject({ code: "CONVERSION_STORAGE_LIMIT" });
    const after = (await readdir(tmpdir())).filter(name => name.startsWith("piano-omr-") && !before.has(name));
    expect(after).toEqual([]);
  } finally { await rm(fixture, { recursive: true, force: true }); }
});
