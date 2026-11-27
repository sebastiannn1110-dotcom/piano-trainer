import { randomBytes, scryptSync } from 'node:crypto';
import { mkdir, open, lstat } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export function validatedOrigin(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('Indica la URL HTTPS real del servicio con --origin.'); }
  if (url.protocol !== 'https:' || url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
    throw new Error('El origen debe ser HTTPS, sin rutas, parámetros ni credenciales.');
  }
  return url.origin;
}
export function createAccessEnvironment(password, origin) {
  if (password.length < 12 || password.length > 1024) throw new Error('Usa entre 12 y 1024 caracteres.');
  const publicOrigin = validatedOrigin(origin);
  const salt = randomBytes(16);
  return {
    PIANO_ACCESS_PASSWORD_HASH: `scrypt:${salt.toString('hex')}:${scryptSync(password, salt, 64).toString('hex')}`,
    PIANO_SESSION_SECRET: randomBytes(48).toString('base64url'),
    PIANO_PUBLIC_ORIGIN: publicOrigin,
  };
}
export async function savePrivateEnvironment(file, values, root = projectRoot) {
  const target = path.resolve(root, file);
  const relative = path.relative(root, target);
  if (!relative || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error('Guarda la configuración en una ruta privada dentro de este proyecto.');
  }
  const ignored = spawnSync('git', ['check-ignore', '--quiet', '--', relative], { cwd: root });
  const tracked = spawnSync('git', ['ls-files', '--error-unmatch', '--', relative], { cwd: root, stdio: 'ignore' });
  if (ignored.status !== 0 || tracked.status === 0) throw new Error('El archivo debe estar excluido de Git y sin rastrear.');
  // Refuse symlink components so a private write cannot follow an unexpected path.
  let current = root;
  for (const component of relative.split(path.sep).slice(0, -1)) {
    current = path.join(current, component);
    await mkdir(current, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
    const info = await lstat(current);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('La carpeta privada no puede ser un enlace simbólico.');
  }
  const handle = await open(target, 'wx', 0o600).catch(error => {
    if (error.code === 'EEXIST') throw new Error('El archivo ya existe. Se conserva intacto; elige otro nombre con --output.');
    throw error;
  });
  try {
    await handle.chmod(0o600);
    await handle.writeFile(Object.entries(values).map(([key, value]) => `${key}=${value}\n`).join(''));
    await handle.sync();
  } finally { await handle.close(); }
  return target;
}

function hiddenInput(prompt) {
  return new Promise((resolve, reject) => {
    let value = '';
    const previousRaw = process.stdin.isRaw;
    readline.emitKeypressEvents(process.stdin);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    const cleanup = () => {
      process.stdin.off('keypress', onKey);
      process.stdin.setRawMode(previousRaw ?? false);
      process.stdin.pause();
      process.stderr.write('\n');
    };
    const onKey = (text, key = {}) => {
      if (key.ctrl && (key.name === 'c' || key.name === 'd')) { cleanup(); reject(new Error('Cancelado. No se guardó configuración.')); }
      else if (key.name === 'backspace') value = Array.from(value).slice(0, -1).join('');
      else if (key.name === 'return' || key.name === 'enter') { cleanup(); resolve(value); }
      else if (!key.ctrl && !key.meta && text && !/[\x00-\x1f\x7f]/.test(text)) value += text;
    };
    process.stdin.on('keypress', onKey);
    // Enable raw input before showing the prompt, including fast paste.
    process.stderr.write(prompt);
  });
}

async function main() {
  const args = process.argv.slice(2);
  let origin;
  let output = '.local/render/access.env';
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--origin' && args[i + 1]) origin = args[++i];
    else if (args[i] === '--output' && args[i + 1]) output = args[++i];
    else if (args[i] === '--help') {
      console.log('node scripts/create-access-secret.mjs --origin https://TU-SERVICIO.onrender.com [--output .local/render/access.env]');
      console.log('Pide y confirma la contraseña sin eco. Guarda sólo hash, secreto y origen en un archivo privado (0600), sin imprimirlos ni sobrescribir archivos existentes.');
      return;
    } else throw new Error('Opción no válida. Consulta --help; nunca pases la contraseña como argumento.');
  }
  const publicOrigin = validatedOrigin(origin);
  if (!process.stdin.isTTY) throw new Error('Ejecuta este comando en tu terminal interactiva; la contraseña no se acepta por argumentos ni por tuberías.');
  process.umask(0o077);
  let password = await hiddenInput('Contraseña personal (12–1024 caracteres; entrada oculta): ');
  if (password.length < 12 || password.length > 1024) throw new Error('Usa entre 12 y 1024 caracteres.');
  let confirmation = await hiddenInput('Repite la contraseña (entrada oculta): ');
  if (password !== confirmation) throw new Error('Las contraseñas no coinciden. No se guardó configuración.');
  const values = createAccessEnvironment(password, publicOrigin);
  password = ''; confirmation = '';
  const file = await savePrivateEnvironment(output, values);
  // Only the path is public. Never print the generated values, even on errors.
  console.log(`Configuración guardada con permisos 0600 en: ${file}`);
  console.log('Ábrela en tu editor local y copia las tres variables a Environment del servicio. No compartas su contenido por chat.');
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    // Errors from filesystem libraries may include paths, but never env values.
    console.error(error.code ? 'No se pudo guardar el archivo privado. Comprueba ruta y permisos.' : error.message);
    process.exitCode = 1;
  });
}
