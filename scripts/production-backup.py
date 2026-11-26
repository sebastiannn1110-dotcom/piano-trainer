"""Offline, consistent server backup/restore. Browser IndexedDB is exported in the UI.

Never overwrites an existing destination. The data lock is shared with the server;
stop the container before copying, then restart it. No credentials are printed.
"""
import argparse
from contextlib import closing
import fcntl
import hashlib
import json
from pathlib import Path
import shutil
import sqlite3


def digest(file):
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def backup(source, destination):
    if not (source / "jobs.sqlite3").is_file():
        raise ValueError("La carpeta no contiene una base de trabajos.")
    if source == destination or source in destination.parents:
        raise ValueError("La copia debe guardarse fuera de la carpeta de datos.")
    with (source / ".instance.lock").open("a+") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        destination.mkdir(mode=0o700, parents=False, exist_ok=False)
        with closing(sqlite3.connect(f"file:{source / 'jobs.sqlite3'}?mode=ro", uri=True)) as original:
            with closing(sqlite3.connect(destination / "jobs.sqlite3")) as copy:
                original.backup(copy)
                if copy.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                    raise ValueError("La base de datos no superó la comprobación de integridad.")
        for child in source.iterdir():
            if child.name in {"jobs.sqlite3", "jobs.sqlite3-wal", "jobs.sqlite3-shm", ".instance.lock", "numba"}:
                continue
            if child.is_symlink():
                raise ValueError("No se aceptan enlaces simbólicos en los datos.")
            if child.is_dir():
                if any(item.is_symlink() for item in child.rglob("*")):
                    raise ValueError("No se aceptan enlaces simbólicos en los datos.")
                shutil.copytree(child, destination / child.name)
            else:
                shutil.copy2(child, destination / child.name)
        files = {str(file.relative_to(destination)): digest(file)
                 for file in destination.rglob("*") if file.is_file()}
        (destination / "backup-manifest.json").write_text(json.dumps({"version": 1, "files": files}, indent=2))
        print(f"Copia coherente verificada: {len(files)} archivos. Guarda esta carpeta de forma privada.")


def restore(source, destination):
    manifest = json.loads((source / "backup-manifest.json").read_text())
    if manifest.get("version") != 1 or not isinstance(manifest.get("files"), dict):
        raise ValueError("Formato de copia no admitido.")
    for relative, expected in manifest["files"].items():
        file = source / relative
        if source not in file.resolve().parents or file.is_symlink() or digest(file) != expected:
            raise ValueError("La copia está incompleta o alterada.")
    with closing(sqlite3.connect(f"file:{source / 'jobs.sqlite3'}?mode=ro", uri=True)) as db:
        if db.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise ValueError("La copia SQLite no es íntegra.")
    destination.mkdir(mode=0o700, parents=False, exist_ok=False)
    for relative in manifest["files"]:
        target = destination / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source / relative, target)
    print("Restauración verificada en una carpeta nueva; no se sustituyeron datos existentes.")


def online_backup(source, destination):
    """Snapshot only published immutable assets; pending work remains interrupted.

    The service never mutates a ready source or completed result. Transient input
    being written by an acquisition is deliberately not treated as a valid asset.
    """
    if source == destination or source in destination.parents:
        raise ValueError("La copia debe guardarse fuera de la carpeta de datos.")
    destination.mkdir(mode=0o700, parents=False, exist_ok=False)
    with closing(sqlite3.connect(f"file:{source / 'jobs.sqlite3'}?mode=ro", uri=True)) as original:
        with closing(sqlite3.connect(destination / "jobs.sqlite3")) as copy:
            original.backup(copy)
            records = [(identity, kind, json.loads(payload)) for identity, kind, payload in
                       copy.execute("SELECT id, kind, payload FROM records")]
            for identity, kind, record in records:
                if len(identity) < 16 or any(char not in "0123456789abcdef-" for char in identity):
                    raise ValueError("Identificador no válido en la base.")
                published = (kind == "source" and record.get("status") == "ready") or (kind == "job" and record.get("status") == "completed")
                if published:
                    names = ("input", "audio.wav") if kind == "source" else ("fragment.wav", "result.json")
                    target = destination / identity
                    target.mkdir(mode=0o700)
                    for name in names:
                        asset = source / identity / name
                        if asset.is_symlink() or not asset.is_file():
                            raise ValueError("Falta un archivo publicado; no se acepta una copia incompleta.")
                        shutil.copy2(asset, target / name)
                    if kind == "source" and digest(target / "audio.wav") != record.get("hash"):
                        raise ValueError("El audio no coincide con la fuente publicada.")
                elif record.get("status") in {"queued", "running", "preparing"}:
                    record.update(status="interrupted", stage="Proceso interrumpido",
                                  error="Copia restaurada durante un trabajo. Reintenta o vuelve a importar el archivo pendiente.")
                    copy.execute("UPDATE records SET payload=? WHERE id=?", (json.dumps(record), identity))
            copy.commit()
            if copy.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                raise ValueError("La base de datos no es íntegra.")
    # The internal token is stable for the data directory and never leaves stdout.
    shutil.copy2(source / "token", destination / "token")
    files = {str(file.relative_to(destination)): digest(file)
             for file in destination.rglob("*") if file.is_file()}
    (destination / "backup-manifest.json").write_text(json.dumps({"version": 1, "mode": "published-assets", "files": files}, indent=2))
    print(f"Copia SQLite y archivos publicados verificada: {len(files)} archivos. Los archivos aún en preparación no se incluyen.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["backup", "online-backup", "restore"])
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    try:
        {"backup": backup, "online-backup": online_backup, "restore": restore}[args.action](args.source.resolve(), args.destination.resolve())
    except BlockingIOError:
        parser.exit(1, "El servicio está usando los datos. Detén el contenedor antes de copiar.\n")
