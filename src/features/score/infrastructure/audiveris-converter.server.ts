import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, mkdir, mkdtemp, readdir, readFile, rm, stat, statfs, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { MAX_SCORE_FILE_BYTES, SCORE_CONVERSION_TIMEOUT_MS, ScoreImportError, type ScanFormat } from "./score-file-format";

const MAX_TEMPORARY_BYTES = 512 * 1024 * 1024;
const MIN_FREE_BYTES = 512 * 1024 * 1024;

async function checkTemporarySpace(workspace: string): Promise<void> {
  const disk = await statfs(workspace);
  if (disk.bavail * disk.bsize < MIN_FREE_BYTES) {
    throw new ScoreImportError("CONVERSION_STORAGE_LIMIT", "Queda poco espacio temporal para convertir. Libera espacio o utiliza un PDF más pequeño.");
  }
  let bytes = 0;
  async function visit(directory: string): Promise<void> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const item = join(directory, entry.name);
      if (entry.isDirectory()) await visit(item);
      else if (entry.isFile()) bytes += (await stat(item)).size;
      if (bytes > MAX_TEMPORARY_BYTES) throw new ScoreImportError("CONVERSION_STORAGE_LIMIT", "La conversión supera 512 MB temporales. Divide el PDF en menos páginas e inténtalo de nuevo.");
    }
  }
  await visit(workspace);
}

async function converterExecutable(): Promise<string> {
  if (process.env.AUDIVERIS_BIN) return process.env.AUDIVERIS_BIN;
  for (const path of [resolve(".tools/audiveris/opt/audiveris/bin/Audiveris"), "/opt/audiveris/bin/Audiveris"]) {
    try {
      await access(path, constants.X_OK);
      return path;
    } catch { /* Try the next installation, then PATH. */ }
  }
  return "audiveris";
}

async function findExports(directory: string): Promise<string[]> {
  const result: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) result.push(...await findExports(path));
    else if (entry.isFile() && /\.(mxl|musicxml|xml)$/i.test(entry.name)) result.push(path);
  }
  return result;
}

function runConverter(executable: string, input: string, output: string, workspace: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolveRun, reject) => {
    let storageError: Error | undefined;
    let checking = false;
    const child = execFile(executable, ["-batch", "-transcribe", "-export", "-output", output, "--", input], {
      cwd: workspace,
      timeout: SCORE_CONVERSION_TIMEOUT_MS,
      killSignal: "SIGKILL",
      signal,
      maxBuffer: 2 * 1024 * 1024,
      env: {
        ...process.env,
        XDG_CACHE_HOME: join(workspace, "cache"),
        XDG_CONFIG_HOME: join(workspace, "config"),
        XDG_DATA_HOME: join(workspace, "data"),
        _JAVA_OPTIONS: `-Xmx2g -Djava.awt.headless=true -Djava.io.tmpdir=${workspace} -Dorg.bytedeco.javacpp.cachedir=${join(workspace, "native")}`,
      },
    }, (error) => {
      clearInterval(monitor);
      if (storageError) return reject(storageError);
      if (signal.aborted) return reject(new DOMException("Conversion cancelled", "AbortError"));
      if (error === null) return resolveRun();
      if (error.code === "ENOENT") {
        return reject(new ScoreImportError("CONVERTER_NOT_INSTALLED", "Para convertir PDF e imágenes falta instalar el motor local. Ejecuta npm run setup:omr en la carpeta del proyecto y vuelve a intentarlo."));
      }
      if (error.killed) {
        return reject(new ScoreImportError("CONVERSION_TIMEOUT", "La conversión tardó demasiado. Prueba con menos páginas o una imagen más nítida."));
      }
      reject(new ScoreImportError("CONVERSION_FAILED", "No pudimos reconocer la partitura. Usa un PDF o una imagen nítida, con los pentagramas completos y derechos."));
    });
    const monitor = setInterval(async () => {
      if (checking) return;
      checking = true;
      try { await checkTemporarySpace(workspace); }
      catch (error) {
        // A converter can remove a transient cache while the monitor traverses it.
        if (error instanceof ScoreImportError) { storageError = error; child.kill("SIGKILL"); }
      } finally { checking = false; }
    }, 1000);
    monitor.unref();
  });
}

/** Temporary files and native caches are deleted on success, error and cancellation. */
export async function convertScanToMusicXml(bytes: Uint8Array, format: ScanFormat, signal: AbortSignal): Promise<Uint8Array> {
  signal.throwIfAborted();
  const executable = await converterExecutable();
  const workspace = await mkdtemp(join(tmpdir(), "piano-omr-"));
  try {
    await checkTemporarySpace(workspace);
    const input = join(workspace, `partitura.${format}`);
    const output = join(workspace, "output");
    await mkdir(output);
    await writeFile(input, bytes, { mode: 0o600 });
    await runConverter(executable, input, output, workspace, signal);
    await checkTemporarySpace(workspace);
    signal.throwIfAborted();
    const exports = await findExports(output);
    if (exports.length === 0) {
      throw new ScoreImportError("NO_SCORE_FOUND", "No se reconocieron notas en el archivo. Usa una partitura impresa nítida, sin recortes ni inclinación.");
    }
    if (exports.length !== 1) {
      throw new ScoreImportError("MULTIPLE_SCORES", "El archivo contiene varias partituras independientes. Divide el PDF e importa una partitura cada vez.");
    }
    const path = exports[0]!;
    if ((await stat(path)).size > MAX_SCORE_FILE_BYTES) {
      throw new ScoreImportError("FILE_TOO_LARGE", "La partitura convertida es demasiado grande. Divide el PDF e inténtalo de nuevo.");
    }
    return new Uint8Array(await readFile(path));
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}
