import importlib.util
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
import fcntl

spec = importlib.util.spec_from_file_location("backup", Path(__file__).with_name("production-backup.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class BackupTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.data = self.root / "data"
        self.data.mkdir()
        with sqlite3.connect(self.data / "jobs.sqlite3") as db:
            db.execute("PRAGMA journal_mode=WAL")
            db.execute("CREATE TABLE records (id TEXT, payload TEXT)")
            db.execute("INSERT INTO records VALUES ('fixture', '{\"status\":\"completed\"}')")
        (self.data / "source").mkdir()
        (self.data / "source/audio.wav").write_bytes(b"test fixture")

    def test_round_trip_with_integrity_and_no_overwrite(self):
        copy = self.root / "copy"
        restored = self.root / "restored"
        module.backup(self.data, copy)
        module.restore(copy, restored)
        self.assertEqual((restored / "source/audio.wav").read_bytes(), b"test fixture")
        with sqlite3.connect(restored / "jobs.sqlite3") as db:
            self.assertEqual(json.loads(db.execute("SELECT payload FROM records").fetchone()[0])["status"], "completed")
        with self.assertRaises(FileExistsError):
            module.restore(copy, restored)

    def test_active_server_lock_refuses_copy(self):
        with (self.data / ".instance.lock").open("a+") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            with self.assertRaises(BlockingIOError):
                module.backup(self.data, self.root / "copy")
        self.assertFalse((self.root / "copy").exists())

    def test_corrupt_file_is_refused_before_restore(self):
        copy = self.root / "copy"
        module.backup(self.data, copy)
        (copy / "source/audio.wav").write_bytes(b"corrupted")
        with self.assertRaises(ValueError):
            module.restore(copy, self.root / "restored")
        self.assertFalse((self.root / "restored").exists())

    def test_online_snapshot_only_published_assets_and_interrupts_pending_work(self):
        identity = "a" * 32
        pending = "b" * 32
        asset = self.data / identity
        asset.mkdir()
        (asset / "input").write_bytes(b"original")
        (asset / "audio.wav").write_bytes(b"decoded")
        (self.data / "token").write_text("fixture-internal-token")
        with sqlite3.connect(self.data / "jobs.sqlite3") as db:
            db.execute("DROP TABLE records")
            db.execute("CREATE TABLE records (id TEXT PRIMARY KEY, kind TEXT, payload TEXT)")
            db.execute("INSERT INTO records VALUES (?,?,?)", (identity,"source",json.dumps({"status":"ready","hash":module.digest(asset / "audio.wav")})))
            db.execute("INSERT INTO records VALUES (?,?,?)", (pending,"job",json.dumps({"status":"running"})))
        with (self.data / ".instance.lock").open("a+") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            module.online_backup(self.data,self.root / "online")
        module.restore(self.root / "online",self.root / "restored")
        with sqlite3.connect(self.root / "restored/jobs.sqlite3") as db:
            status=json.loads(db.execute("SELECT payload FROM records WHERE id=?",(pending,)).fetchone()[0])["status"]
            self.assertEqual(status,"interrupted")
        self.assertEqual((self.root / "restored" / identity / "audio.wav").read_bytes(),b"decoded")
        self.assertFalse((self.root / "restored" / pending).exists())


if __name__ == "__main__":
    unittest.main()
