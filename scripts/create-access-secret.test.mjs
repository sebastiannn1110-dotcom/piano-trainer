import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdtemp, writeFile, readFile, stat, mkdir, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createAccessEnvironment, savePrivateEnvironment, validatedOrigin } from './create-access-secret.mjs';

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'piano-secret-test-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  assert.equal(spawnSync('git', ['init', '--quiet', root]).status, 0);
  await writeFile(path.join(root, '.gitignore'), '.local/\n');
  return root;
}
test('genera el formato scrypt real y un secreto aleatorio sin cambiar el origen', () => {
  const password = randomBytes(24).toString('base64url');
  const values = createAccessEnvironment(password, 'https://example.test/');
  const [algorithm, salt, digest] = values.PIANO_ACCESS_PASSWORD_HASH.split(':');
  assert.equal(algorithm, 'scrypt');
  assert.ok(/^[a-f0-9]{32}$/.test(salt));
  assert.ok(/^[a-f0-9]{128}$/.test(digest));
  assert.ok(timingSafeEqual(scryptSync(password, Buffer.from(salt, 'hex'), 64), Buffer.from(digest, 'hex')));
  assert.ok(values.PIANO_SESSION_SECRET.length >= 32);
  assert.equal(values.PIANO_PUBLIC_ORIGIN, 'https://example.test');
  const second = createAccessEnvironment(password, 'https://example.test');
  assert.ok(second.PIANO_ACCESS_PASSWORD_HASH !== values.PIANO_ACCESS_PASSWORD_HASH);
  assert.ok(second.PIANO_SESSION_SECRET !== values.PIANO_SESSION_SECRET);
});
test('rechaza orígenes inseguros o con ruta y contraseñas fuera de los límites', () => {
  for (const origin of ['http://example.test', 'https://example.test/path', 'https://example.test?x=1', 'https://user@example.test', 'https://example.test#x', '']) {
    assert.throws(() => validatedOrigin(origin));
  }
  assert.throws(() => createAccessEnvironment('x'.repeat(11), 'https://example.test'));
  assert.throws(() => createAccessEnvironment('x'.repeat(1025), 'https://example.test'));
});
test('guarda sólo tres variables en archivo 0600 ignorado y no lo sobrescribe', async t => {
  const root = await fixture(t);
  const values = createAccessEnvironment(randomBytes(24).toString('hex'), 'https://example.test');
  const file = await savePrivateEnvironment('.local/render/access.env', values, root);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.equal((await stat(path.dirname(file))).mode & 0o777, 0o700);
  const before = await readFile(file, 'utf8');
  assert.equal(before.trim().split('\n').length, 3);
  assert.ok(before.startsWith('PIANO_ACCESS_PASSWORD_HASH=scrypt:'));
  await assert.rejects(savePrivateEnvironment('.local/render/access.env', values, root), /ya existe/);
  assert.ok((await readFile(file, 'utf8')) === before);
});
test('rechaza rutas publicables, externas o que pasan por enlaces simbólicos', async t => {
  const root = await fixture(t);
  const values = createAccessEnvironment(randomBytes(24).toString('hex'), 'https://example.test');
  await assert.rejects(savePrivateEnvironment('public.env', values, root), /excluido/);
  await assert.rejects(savePrivateEnvironment('../outside.env', values, root), /privada/);
  await mkdir(path.join(root, '.local'));
  await mkdir(path.join(root, 'other'));
  await symlink(path.join(root, 'other'), path.join(root, '.local/link'));
  await assert.rejects(savePrivateEnvironment('.local/link/access.env', values, root), /enlace|excluido/);
  await assert.rejects(stat(path.join(root, 'other/access.env')), {code: 'ENOENT'});
});
test('rechaza entrada no interactiva y no imprime valores', () => {
  const result = spawnSync(process.execPath, ['scripts/create-access-secret.mjs', '--origin', 'https://example.test'], {encoding:'utf8'});
  assert.equal(result.status, 1);
  assert.ok(!result.stdout.includes('scrypt:') && !result.stderr.includes('scrypt:'));
  assert.ok(result.stderr.includes('terminal interactiva'));
});

test('terminal real: pegado rápido sin eco, sin secretos en salida y archivo privado', () => {
  const check = String.raw`
import os,pty,subprocess,secrets,select,time,pathlib
root=pathlib.Path.cwd()
target=root/'.local/render'/('test-'+secrets.token_hex(6)+'.env')
master,slave=pty.openpty()
proc=subprocess.Popen(['node','scripts/create-access-secret.mjs','--origin','https://example.test','--output',str(target)],stdin=slave,stdout=slave,stderr=slave)
os.close(slave)
password=secrets.token_urlsafe(24).encode();output=b'';stage=0;deadline=time.time()+15
try:
 while proc.poll() is None and time.time()<deadline:
  if select.select([master],[],[],0.2)[0]:
   try: chunk=os.read(master,4096)
   except OSError: break
   output+=chunk
   if stage==0 and b'entrada oculta): ' in output: os.write(master,password+b'\r');stage=1
   elif stage==1 and b'Repite la' in output: os.write(master,password+b'\r');stage=2
 proc.wait(timeout=5)
 assert proc.returncode==0 and stage==2,'Fallo de entrada interactiva'
 assert password not in output,'Eco de entrada sensible'
 content=target.read_text()
 for line in content.splitlines():
  key,value=line.split('=',1)
  if key!='PIANO_PUBLIC_ORIGIN': assert value.encode() not in output,'Salida sensible'
 assert target.stat().st_mode & 0o777==0o600
 assert password.decode() not in content
finally:
 if proc.poll() is None: proc.terminate();proc.wait(timeout=5)
 os.close(master);target.unlink(missing_ok=True)
`;
  const result = spawnSync('python3', ['-c', check], {encoding: 'utf8', timeout: 25_000});
  assert.ok(result.status === 0, 'La terminal debe ocultar el pegado y guardar sólo valores privados; no se reproduce su salida.');
});
