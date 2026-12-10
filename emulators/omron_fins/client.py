"""Test client Omron FINS (UDP atau FINS/TCP).

  python run.py fins-client
  python run.py fins-client --tcp write Plant.Tank1.LevelSetpoint 20
"""
from __future__ import annotations

import argparse
import os
import socket
import struct
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from common.addressing import word_device_map  # noqa: E402
from common.codec import from_words, to_words  # noqa: E402
from common.tagdb import TagDB, coerce  # noqa: E402

DM_WORD, WR_BIT = 0x82, 0x31


class FinsClient:
    def __init__(self, host, port, tcp=False, dest_node=1, src_node=0xFE):
        self.tcp = tcp
        self.sid = 0
        self.dest_node, self.src_node = dest_node, src_node
        if tcp:
            self.s = socket.create_connection((host, port), timeout=2)
            self.s.sendall(b"FINS" + struct.pack(">IIII", 12, 0, 0, 0))
            resp = self._recv_tcp()
            self.src_node, self.dest_node = struct.unpack(">II", resp[16:24])
        else:
            self.s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            self.s.settimeout(2)
            self.addr = (host, port)

    def _recv_tcp(self):
        hdr = b""
        while len(hdr) < 8:
            hdr += self.s.recv(8 - len(hdr))
        n = struct.unpack(">I", hdr[4:8])[0]
        body = b""
        while len(body) < n:
            body += self.s.recv(n - len(body))
        return hdr + body

    def command(self, mrc, src, data=b""):
        self.sid = (self.sid + 1) % 256
        frame = bytes([0x80, 0, 0x02, 0, self.dest_node, 0, 0, self.src_node, 0, self.sid, mrc, src]) + data
        if self.tcp:
            self.s.sendall(b"FINS" + struct.pack(">III", 8 + len(frame), 2, 0) + frame)
            resp = self._recv_tcp()[16:]
        else:
            self.s.sendto(frame, self.addr)
            resp, _ = self.s.recvfrom(4096)
        end = struct.unpack(">H", resp[12:14])[0]
        if end != 0:
            raise RuntimeError(f"FINS end code 0x{end:04x}")
        return resp[14:]

    def read_words(self, area, addr, n):
        d = self.command(1, 1, struct.pack(">BHBH", area, addr, 0, n))
        return list(struct.unpack(f">{n}H", d))

    def write_words(self, area, addr, vals):
        self.command(1, 2, struct.pack(">BHBH", area, addr, 0, len(vals)) + struct.pack(f">{len(vals)}H", *vals))

    def read_bit(self, area, word, bit):
        return bool(self.command(1, 1, struct.pack(">BHBH", area, word, bit, 1))[0])

    def write_bit(self, area, word, bit, v):
        self.command(1, 2, struct.pack(">BHBH", area, word, bit, 1) + bytes([1 if v else 0]))


def main(argv=None):
    p = argparse.ArgumentParser(description="Test client Omron FINS")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=9600)
    p.add_argument("--tcp", action="store_true")
    p.add_argument("--tags", default=None)
    p.add_argument("action", nargs="?", default="read", choices=["read", "write", "info"])
    p.add_argument("name", nargs="?")
    p.add_argument("value", nargs="?")
    args = p.parse_args(argv)
    db = TagDB.load(args.tags)
    rows = word_device_map(db, "fins", "W", "D")
    c = FinsClient(args.host, args.port, args.tcp)
    if args.action == "info":
        print(c.command(5, 1)[:20].decode().strip())
        return
    if args.action == "write":
        r = next(r for r in rows if r["tag"].name == args.name)
        t = r["tag"]
        v = coerce(t.type, args.value)
        if t.is_bool:
            c.write_bit(WR_BIT, r["address"] // 16, r["address"] % 16, v)
        else:
            c.write_words(DM_WORD, r["address"], to_words(t.type, v, "little"))
        print(f"OK tulis {t.name} = {v}")
    for r in rows:
        t = r["tag"]
        if t.is_bool:
            a = f"W{r['address'] // 16}.{r['address'] % 16:02d}"
            v = c.read_bit(WR_BIT, r["address"] // 16, r["address"] % 16)
        else:
            a = f"D{r['address']}"
            v = from_words(t.type, c.read_words(DM_WORD, r["address"], r["count"]), "little")
        print(f"{a:<8} {t.name:<32} {v}")


if __name__ == "__main__":
    main()
