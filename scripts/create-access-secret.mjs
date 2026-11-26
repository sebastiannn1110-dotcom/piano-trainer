import { randomBytes, scryptSync } from 'node:crypto';
import readline from 'node:readline';
// Password never appears in argv, shell history, repository, or terminal echo.
if (!process.stdin.isTTY) { console.error('Ejecuta este comando en una terminal interactiva.'); process.exit(1); }
process.stdout.write('Contraseña personal (mínimo 12 caracteres; entrada oculta): ');
readline.emitKeypressEvents(process.stdin); process.stdin.setRawMode(true); process.stdin.resume();
let password = '';
process.stdin.on('keypress', (text, key) => {
  if (key.ctrl && key.name === 'c') process.exit(130);
  if (key.name === 'backspace') password = password.slice(0,-1);
  else if (key.name === 'return') {
    process.stdin.setRawMode(false); process.stdout.write('\n');
    if (password.length < 12) {console.error('Usa al menos 12 caracteres.'); process.exit(1);}
    const salt = randomBytes(16);
    console.log('Guarda estos valores únicamente en las variables privadas del servicio:');
    console.log(`PIANO_ACCESS_PASSWORD_HASH=scrypt:${salt.toString('hex')}:${scryptSync(password,salt,64).toString('hex')}`);
    console.log(`PIANO_SESSION_SECRET=${randomBytes(48).toString('base64url')}`);
    process.exit(0);
  } else if (!key.ctrl && !key.meta && text) password += text;
});
