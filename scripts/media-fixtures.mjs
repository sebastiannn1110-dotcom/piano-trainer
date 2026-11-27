import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";

// Original synthetic material only. No downloads and no user recordings.
const output = path.resolve(".local/media-fixtures");
mkdirSync(output, { recursive: true });
const ffmpeg = path.resolve(".tools/audio-bin/ffmpeg");
const args = ["-nostdin", "-v", "error", "-f", "lavfi", "-i", "color=c=black:s=32x32:d=4:r=5",
  "-f", "lavfi", "-i", "anullsrc=r=22050:cl=mono", "-i", path.resolve(".local/audio-quality/do-re-mi.wav"),
  "-map", "0:v", "-map", "1:a", "-map", "2:a", "-t", "4", "-c:v", "mpeg4", "-c:a", "pcm_s16le",
  "-metadata:s:a:0", "title=Silencio de control", "-metadata:s:a:1", "title=Piano original Do Re Mi", "-threads", "2", "-y", path.join(output, "two-tracks.mkv")];
const result = spawnSync(ffmpeg, args, { stdio: "inherit", shell: false });
if (result.status !== 0) throw new Error("No se pudo generar el vídeo original de prueba.");
console.log("Fixture original: vídeo con dos pistas, silencio y Do–Re–Mi.");
