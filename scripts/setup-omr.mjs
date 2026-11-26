import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// Official Audiveris release, with its bundled Java runtime. No sudo required.
const destination = resolve(process.env.PIANO_OMR_DEST ?? ".tools/audiveris");
const executable = join(destination, "opt/audiveris/bin/Audiveris");
const version = "5.11.0";
try {
  await access(executable);
  console.log(`El motor de partituras ya está instalado: ${executable}`);
} catch {
  if (process.platform !== "linux" || process.arch !== "x64") {
    throw new Error("Instala Audiveris para tu sistema y define AUDIVERIS_BIN en .env.local. Consulta https://audiveris.github.io/audiveris/_pages/tutorials/install/binaries/");
  }
  const osRelease = await readFile("/etc/os-release", "utf8");
  const ubuntuVersion = process.env.PIANO_OMR_PLATFORM ?? (/VERSION_ID="22\.04"/.test(osRelease) ? "22.04" : "24.04");
  if (!["22.04", "24.04"].includes(ubuntuVersion)) throw new Error("Plataforma de Audiveris no compatible.");
  const expectedHash = ubuntuVersion === "22.04"
    ? "ae714594f40e54b1a4951fc3f914f08ae38fe5d07b7f2283b1a904fdb6e0a318"
    : "f20113aaa33b3149ec8d6a09b2a7963360e65fafd92d69389987a85bbc3ec7a3";
  const filename = `Audiveris-${version}-ubuntu${ubuntuVersion}-x86_64.deb`;
  console.log(`Descargando Audiveris ${version} con Java (~78 MB)…`);
  const response = await fetch(`https://github.com/Audiveris/audiveris/releases/download/${version}/${filename}`, {
    signal: AbortSignal.timeout(300_000),
  });
  if (!response.ok) throw new Error(`No se pudo descargar Audiveris: HTTP ${response.status}`);
  const archive = Buffer.from(await response.arrayBuffer());
  if (createHash("sha256").update(archive).digest("hex") !== expectedHash) {
    throw new Error("La verificación SHA-256 de Audiveris falló. No se instaló la descarga.");
  }
  const temporary = await mkdtemp(join(tmpdir(), "piano-omr-install-"));
  try {
    const packagePath = join(temporary, filename);
    await writeFile(packagePath, archive);
    await mkdir(destination, { recursive: true });
    execFileSync("dpkg-deb", ["-x", packagePath, destination], { stdio: "inherit" });
    console.log("Motor instalado. Ya puedes arrastrar PDF e imágenes de partituras.");
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
