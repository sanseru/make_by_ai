"""Test client DNP3 master (Python) untuk outstation emulator.

  python run.py dnp3-client                         # integrity poll (class 1/2/3/0)
  python run.py dnp3-client write Plant.Pump1.Start 1          # CROB direct operate
  python run.py dnp3-client --sbo write Plant.Tank1.LevelSetpoint 40   # select-before-operate g41v3
"""
from __future__ import annotations

import argparse
import os
import socket
import struct
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from common.addressing import dnp3_map  # noqa: E402
from common.tagdb import TagDB, coerce  # noqa: E402
from dnp3.protocol import *  # noqa: E402,F401,F403

# ukuran objek di response (tanpa prefix)
RESP_SIZE = {(1, 2): 1, (10, 2): 1, (20, 1): 5, (30, 1): 5, (30, 2): 3, (30, 3): 4, (30, 4): 2, (30, 5): 5,
             (30, 6): 9, (40, 1): 5, (40, 2): 3, (40, 3): 5, (40, 4): 9, (2, 1): 1, (2, 2): 7, (32, 7): 11,
             (32, 5): 5, (22, 5): 11, (22, 1): 5, (12, 1): 11, (41, 1): 5, (41, 2): 3, (41, 3): 5, (41, 4): 9,
             (52, 2): 2}


def decode_value(g, v, b):
    if g in (1, 2, 10):
        return bool(b[0] & 0x80)
    if g in (20, 22):
        return struct.unpack("<I", b[1:5])[0]
    if (g, v) in ((30, 1), (40, 1)):
        return struct.unpack("<i", b[1:5])[0]
    if (g, v) in ((30, 2), (40, 2)):
        return struct.unpack("<h", b[1:3])[0]
    if (g, v) == (30, 3):
        return struct.unpack("<i", b[0:4])[0]
    if (g, v) == (30, 4):
        return struct.unpack("<h", b[0:2])[0]
    if (g, v) in ((30, 5), (40, 3), (32, 5), (32, 7)):
        return struct.unpack("<f", b[1:5])[0]
    if (g, v) in ((30, 6), (40, 4)):
        return struct.unpack("<d", b[1:9])[0]
    if g == 12:
        return f"status={b[10]}"
    if g == 41:
        return f"status={b[-1]}"
    return b.hex()


def parse_response(data: bytes):
    """-> list (group, var, index, value)."""
    i, out = 0, []
    while i + 3 <= len(data):
        g, v, q = data[i:i + 3]
        i += 3
        code, prefix = q & 0x0F, (q >> 4) & 7
        if code == 0:
            start, stop = data[i], data[i + 1]
            i += 2
            idxs = list(range(start, stop + 1))
        elif code == 1:
            start, stop = struct.unpack("<HH", data[i:i + 4])
            i += 4
            idxs = list(range(start, stop + 1))
        elif code == 7:
            n = data[i]
            i += 1
            idxs = [None] * n
        elif code == 8:
            n = struct.unpack("<H", data[i:i + 2])[0]
            i += 2
            idxs = [None] * n
        else:
            raise ValueError(f"qualifier 0x{q:02x}")
        psize = {0: 0, 1: 1, 2: 2}.get(prefix, 0)
        if (g, v) == (1, 1) or (g, v) == (10, 1):
            nb = (len(idxs) + 7) // 8
            bits = data[i:i + nb]
            i += nb
            for k, idx in enumerate(idxs):
                out.append((g, v, idx, bool(bits[k // 8] >> (k % 8) & 1)))
            continue
        size = RESP_SIZE[(g, v)]
        for idx in idxs:
            if psize:
                idx = int.from_bytes(data[i:i + psize], "little")
                i += psize
            out.append((g, v, idx, decode_value(g, v, data[i:i + size])))
            i += size
    return out


class Master:
    def __init__(self, host, port, local=1, remote=10, timeout=3.0):
        self.sock = socket.create_connection((host, port), timeout=timeout)
        self.local, self.remote = local, remote
        self.parser = LinkParser()
        self.reasm = Reassembler()
        self.tseq = 0
        self.aseq = 0

    def request(self, fc: int, body: bytes = b"", expect_response=True):
        seq = self.aseq
        self.aseq = (self.aseq + 1) % 16
        apdu = bytes([AC_FIR | AC_FIN | seq, fc]) + body
        segs, self.tseq = segment(apdu, self.tseq)
        for s in segs:
            self.sock.sendall(LinkFrame(DIR | PRM | L_UNCONFIRMED_DATA, self.remote, self.local, s).encode())
        if not expect_response:
            return None
        end = time.time() + 3
        while time.time() < end:
            for fr in self.parser.feed(self.sock.recv(4096)):
                if not fr.control & PRM or fr.func != L_UNCONFIRMED_DATA:
                    continue
                apdu = self.reasm.feed(fr.data)
                if not apdu:
                    continue
                ac, rfc = apdu[0], apdu[1]
                if ac & AC_CON:  # konfirmasi event / unsolicited
                    cac = AC_FIR | AC_FIN | (ac & 0x0F) | (ac & AC_UNS)
                    tpdu, self.tseq = segment(bytes([cac, FC_CONFIRM]), self.tseq)
                    self.sock.sendall(LinkFrame(DIR | PRM | L_UNCONFIRMED_DATA, self.remote, self.local,
                                                tpdu[0]).encode())
                if rfc == FC_RESPONSE and (ac & 0x0F) == seq:
                    return apdu[2], apdu[3], apdu[4:]
        raise TimeoutError("tidak ada response dari outstation")


def main(argv=None):
    p = argparse.ArgumentParser(description="Test client DNP3 master")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=20000)
    p.add_argument("--local", type=int, default=1)
    p.add_argument("--remote", type=int, default=10)
    p.add_argument("--sbo", action="store_true", help="select-before-operate (default direct operate)")
    p.add_argument("--tags", default=None)
    p.add_argument("action", nargs="?", default="read", choices=["read", "write"])
    p.add_argument("name", nargs="?")
    p.add_argument("value", nargs="?")
    args = p.parse_args(argv)
    db = TagDB.load(args.tags)
    rows = dnp3_map(db)
    m = Master(args.host, args.port, args.local, args.remote)

    # hapus bit DEVICE_RESTART: write g80v1 idx7 = 0
    m.request(FC_WRITE, bytes([80, 1, 0x00, 7, 7, 0x00]))

    if args.action == "write":
        r = next((r for r in rows if r["tag"].name == args.name), None)
        if r is None or "output_index" not in r:
            raise SystemExit(f"{args.name} tidak ada atau tidak writable")
        t, oi = r["tag"], r["output_index"]
        v = coerce(t.type, args.value)
        if t.is_bool:
            code = 0x03 if v else 0x04  # LATCH_ON / LATCH_OFF
            body = bytes([12, 1, 0x28]) + struct.pack("<HH", 1, oi) + struct.pack("<BBIIB", code, 1, 100, 100, 0)
        else:
            body = bytes([41, 3, 0x28]) + struct.pack("<HH", 1, oi) + struct.pack("<fB", float(v), 0)
        if args.sbo:
            _, _, resp = m.request(FC_SELECT, body)
            print("SELECT  ->", parse_response(resp))
            _, _, resp = m.request(FC_OPERATE, body)
            print("OPERATE ->", parse_response(resp))
        else:
            _, _, resp = m.request(FC_DIRECT_OPERATE, body)
            print("DIRECT_OPERATE ->", parse_response(resp))

    iin1, iin2, data = m.request(FC_READ, bytes([60, 2, 6, 60, 3, 6, 60, 4, 6, 60, 1, 6]))
    print(f"IIN1=0x{iin1:02x} IIN2=0x{iin2:02x}")
    items = parse_response(data)
    names = {(r["kind"], r["index"]): r["tag"].name for r in rows}
    for r in rows:
        if "output_index" in r:
            names[("bout" if r["kind"] == "binary" else "aout", r["output_index"])] = r["tag"].name
    kind = {1: "binary", 2: "binary", 10: "bout", 20: "counter", 22: "counter", 30: "analog", 32: "analog",
            40: "aout"}
    events = 0
    for g, v, idx, val in items:
        if g in (2, 22, 32):
            events += 1
            continue
        print(f"g{g}v{v:<2} idx {idx:>3}  {names.get((kind[g], idx), '?'):<32} {val}")
    print(f"({events} event diterima & dikonfirmasi)")


if __name__ == "__main__":
    main()
