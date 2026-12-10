"""Emulator Siemens S7comm (S7-300/400/1200/1500 akses PUT/GET) berbasis python-snap7.

  python run.py s7                        # ISO-on-TCP port 102 (butuh root/CAP_NET_BIND_SERVICE)
  python run.py s7 --port 1102            # port non-privileged untuk uji lokal

Semua tag di DB1 (bisa diubah per tag lewat addr.s7.db/byte/bit):
  bool -> DBX<byte>.<bit>, INT/WORD -> 2 byte, DINT/DWORD/REAL -> 4 byte, LREAL -> 8 byte (big-endian)
Area tambahan bebas: M (merker) 256 byte, I (PE) 256 byte, Q (PA) 256 byte, DB2 1024 byte.
Tulisan client ke tag writable diteruskan ke tag bersama; tulisan ke tag read-only dikembalikan.
"""
from __future__ import annotations

import argparse
import logging
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from snap7.server import Server  # noqa: E402
from snap7.type import SrvArea  # noqa: E402

from common.addressing import BYTES, s7_map  # noqa: E402
from common.codec import from_bytes_be, to_bytes_be  # noqa: E402
from common.tagdb import TagDB  # noqa: E402


class S7Plc:
    def __init__(self, db: TagDB):
        self.db = db
        self.rows = s7_map(db)
        self.dbs = {}
        for r in self.rows:
            size = r["byte"] + (1 if r["tag"].is_bool else BYTES[r["tag"].type])
            self.dbs[r["db"]] = max(self.dbs.get(r["db"], 256), size + 16)
        self.areas = {n: bytearray(sz) for n, sz in self.dbs.items()}
        self.shadow = {}
        for r in self.rows:
            self._store(r, r["tag"].value)

    def _encode(self, r, value, buf: bytearray):
        t = r["tag"]
        if t.is_bool:
            b = buf[r["byte"]]
            buf[r["byte"]] = (b | (1 << r["bit"])) if value else (b & ~(1 << r["bit"]))
        else:
            raw = to_bytes_be(t.type, value)
            buf[r["byte"]:r["byte"] + len(raw)] = raw

    def _decode(self, r, buf: bytearray):
        t = r["tag"]
        if t.is_bool:
            return bool(buf[r["byte"]] >> r["bit"] & 1)
        return from_bytes_be(t.type, bytes(buf[r["byte"]:r["byte"] + BYTES[t.type]]))

    def _store(self, r, value):
        self._encode(r, value, self.areas[r["db"]])
        self.shadow[r["tag"].name] = self._decode(r, self.areas[r["db"]])

    def sync(self, locks):
        """Deteksi tulisan client, lalu salin nilai simulasi terbaru ke memori DB."""
        for r in self.rows:
            t = r["tag"]
            lock = locks.get(r["db"])
            with lock:
                cur = self._decode(r, self.areas[r["db"]])
                if cur != self.shadow[t.name]:
                    if self.db.write(t.name, cur, "s7"):
                        print(f"[s7] client menulis {t.name} = {cur}")
                if t.value != self.shadow[t.name] or cur != self.shadow[t.name]:
                    self._store(r, t.value)


def main(argv=None):
    p = argparse.ArgumentParser(description="Emulator Siemens S7comm")
    p.add_argument("--port", type=int, default=102)
    p.add_argument("--tags", default=None)
    p.add_argument("--scan-ms", type=int, default=100)
    args = p.parse_args(argv)
    logging.basicConfig(level=logging.WARNING)

    db = TagDB.load(args.tags)
    plc = S7Plc(db)
    server = Server(log=False)
    for n, buf in plc.areas.items():
        server.register_area(SrvArea.DB, n, buf)
    if 2 not in plc.areas:
        server.register_area(SrvArea.DB, 2, bytearray(1024))
    for area in (SrvArea.MK, SrvArea.PE, SrvArea.PA):
        server.register_area(area, 0, bytearray(256))
    server.start(tcp_port=args.port)
    from snap7.type import Area as _A  # noqa: F401

    locks = {}
    for (area, idx), lock in server.area_locks.items():
        if getattr(area, "name", "") == "DB":
            locks[idx] = lock
    print(f"[s7] server S7comm di port {args.port}; DB: {', '.join(f'DB{n}({len(b)} byte)' for n, b in plc.areas.items())}")
    db.start()
    try:
        while True:
            time.sleep(args.scan_ms / 1000)
            plc.sync(locks)
    except KeyboardInterrupt:
        server.stop()


if __name__ == "__main__":
    main()
