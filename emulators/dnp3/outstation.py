"""Emulator DNP3 outstation (slave) murni Python, TCP atau serial.

  python run.py dnp3                                 # TCP :20000, outstation 10, master 1
  python run.py dnp3 --serial /dev/ttyUSB0 --baud 9600
  python run.py dnp3 --unsolicited                   # izinkan unsolicited response

Data (lihat `python run.py map`):
  bool     -> Binary Input g1v2 (static, class 0), event g2v2 (class 1)
  writable -> juga Binary Output Status g10v2, kontrol via CROB g12v1
  analog   -> Analog Input g30v5 float (default, bisa --analog-var 1/2/3/4/5/6), event g32v7 (class 2)
  writable -> juga Analog Output Status g40v3, kontrol via g41v1/v2/v3/v4
  counter  -> Counter g20v1, event g22v5 (class 3)
Function: READ (class 0/1/2/3 & per grup), WRITE (g80v1 IIN, g50v1 waktu), SELECT/OPERATE,
DIRECT_OPERATE(_NR), ENABLE/DISABLE_UNSOLICITED, DELAY_MEASURE, COLD/WARM_RESTART, CONFIRM.
Event mode: "most recent" (satu event terbaru per titik disimpan sampai dikonfirmasi master).
"""
from __future__ import annotations

import argparse
import asyncio
import os
import struct
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from common.addressing import dnp3_map  # noqa: E402
from common.streams import add_transport_args, run_forever, serve_from_args  # noqa: E402
from common.tagdb import TagDB  # noqa: E402
from dnp3.protocol import *  # noqa: E402,F401,F403

ONLINE = 0x01
EV_CLASS = {"binary": 1, "analog": 2, "counter": 3}
CLASS_IIN = {1: IIN1_CLASS1, 2: IIN1_CLASS2, 3: IIN1_CLASS3}


def enc_analog(var: int, v) -> bytes:
    iv = int(max(-2**31, min(2**31 - 1, round(float(v)))))
    sv = int(max(-32768, min(32767, round(float(v)))))
    return {1: lambda: struct.pack("<Bi", ONLINE, iv), 2: lambda: struct.pack("<Bh", ONLINE, sv),
            3: lambda: struct.pack("<i", iv), 4: lambda: struct.pack("<h", sv),
            5: lambda: struct.pack("<Bf", ONLINE, float(v)), 6: lambda: struct.pack("<Bd", ONLINE, float(v))}[var]()


def enc_aout(var: int, v) -> bytes:
    iv = int(max(-2**31, min(2**31 - 1, round(float(v)))))
    return {1: lambda: struct.pack("<Bi", ONLINE, iv), 2: lambda: struct.pack("<Bh", ONLINE, max(-32768, min(32767, iv))),
            3: lambda: struct.pack("<Bf", ONLINE, float(v)), 4: lambda: struct.pack("<Bd", ONLINE, float(v))}[var]()


def enc_bin(v) -> bytes:
    return bytes([ONLINE | (0x80 if v else 0)])


def enc_counter(v) -> bytes:
    return struct.pack("<BI", ONLINE, int(v) & 0xFFFFFFFF)


class PointDB:
    """Model data outstation + buffer event (dibagi semua koneksi)."""

    def __init__(self, db: TagDB, analog_var: int = 5):
        self.db = db
        self.analog_var = analog_var
        self.lock = threading.RLock()
        self.rows = dnp3_map(db)
        self.points = {"binary": {}, "analog": {}, "counter": {}, "bout": {}, "aout": {}}
        self.kind_of = {}
        for r in self.rows:
            t = r["tag"]
            self.points[r["kind"]][r["index"]] = t
            self.kind_of[t.name] = (r["kind"], r["index"])
            if "output_index" in r:
                self.points["bout" if r["kind"] == "binary" else "aout"][r["output_index"]] = t
        self.events = {}  # (kind, index) -> (tag, value, ts)
        self.restart = True
        db.subscribe(self.on_change)

    def on_change(self, tag, value, source):
        kind, idx = self.kind_of[tag.name]
        with self.lock:
            self.events[(kind, idx)] = (value, tag.timestamp)

    def iin1_classes(self) -> int:
        with self.lock:
            bits = 0
            for (kind, _) in self.events:
                bits |= CLASS_IIN[EV_CLASS[kind]]
            return bits

    # ----------------------------------------------------------- encoders
    def static(self, kind: str, var: int, rng=None) -> bytes:
        pts = self.points[kind]
        if not pts:
            return b""
        idxs = sorted(pts)
        lo, hi = (idxs[0], idxs[-1]) if rng is None else (max(rng.start, idxs[0]), min(rng.stop - 1, idxs[-1]))
        if lo > hi:
            return b""
        group = {"binary": 1, "bout": 10, "counter": 20, "analog": 30, "aout": 40}[kind]
        if kind in ("binary", "bout") and var == 1:  # packed format
            n = hi - lo + 1
            bits = bytearray((n + 7) // 8)
            for i in range(lo, hi + 1):
                t = pts.get(i)
                if t is not None and t.value:
                    bits[(i - lo) // 8] |= 1 << ((i - lo) % 8)
            return range_header(group, 1, lo, hi) + bytes(bits)
        out = bytearray(range_header(group, var, lo, hi))
        for i in range(lo, hi + 1):
            t = pts.get(i)
            v = t.value if t is not None else 0
            if kind in ("binary", "bout"):
                out += enc_bin(v)
            elif kind == "counter":
                out += enc_counter(v)
            elif kind == "analog":
                out += enc_analog(var, v)
            else:
                out += enc_aout(var, v)
        return bytes(out)

    def class0(self) -> bytes:
        return (self.static("binary", 2) + self.static("bout", 2) + self.static("counter", 1)
                + self.static("analog", self.analog_var) + self.static("aout", 3))

    def take_events(self, classes) -> tuple:
        """Kembalikan (bytes, snapshot) event untuk kelas yang diminta. Snapshot dipakai saat confirm."""
        with self.lock:
            snap = {k: v for k, v in self.events.items() if EV_CLASS[k[0]] in classes}
        out = bytearray()
        for kind, g, v in (("binary", 2, 2), ("analog", 32, 7), ("counter", 22, 5)):
            items = sorted((idx, val) for (k, idx), val in snap.items() if k == kind)
            if not items:
                continue
            out += prefixed_header(g, v, len(items))
            for idx, (val, ts) in items:
                out += struct.pack("<H", idx)
                if kind == "binary":
                    out += enc_bin(val) + dnp_time(ts)
                elif kind == "analog":
                    out += struct.pack("<Bf", ONLINE, float(val)) + dnp_time(ts)
                else:
                    out += enc_counter(val) + dnp_time(ts)
        return bytes(out), snap

    def confirm(self, snap):
        with self.lock:
            for k, v in snap.items():
                if self.events.get(k) == v:  # belum diganti event yang lebih baru
                    del self.events[k]


class Session:
    """Satu koneksi master: link + transport + application layer."""

    def __init__(self, send, pdb: PointDB, addr: int, master: int, allow_unsol: bool):
        self.send_raw = send
        self.pdb = pdb
        self.addr = addr
        self.master = master
        self.allow_unsol = allow_unsol
        self.link = LinkParser()
        self.reasm = Reassembler()
        self.tseq = 0
        self.pending = None  # (app seq, snapshot) menunggu CONFIRM
        self.unsol_pending = None
        self.unsol_seq = 0
        self.unsol_classes = set()
        self.selected = None
        self.alive = True
        self.null_unsol_done = False

    # ------------------------------------------------------------- lower layers
    def connection_made(self):
        if self.allow_unsol:
            asyncio.get_running_loop().create_task(self._unsol_loop())

    def connection_lost(self):
        self.alive = False

    def send_apdu(self, apdu: bytes):
        segs, self.tseq = segment(apdu, self.tseq)
        for s in segs:
            self.send_raw(LinkFrame(PRM | L_UNCONFIRMED_DATA, self.master, self.addr, s).encode())

    def data_received(self, data: bytes):
        for fr in self.link.feed(data):
            if fr.dest != self.addr and fr.dest < 0xFFFD:
                continue
            if not fr.control & PRM:
                continue  # frame sekunder (ACK dari master), abaikan
            self.master = fr.src
            f = fr.func
            if f == L_REQUEST_STATUS:
                self.send_raw(LinkFrame(L_LINK_STATUS, fr.src, self.addr).encode())
            elif f in (L_RESET_LINK, L_TEST_LINK):
                self.send_raw(LinkFrame(L_ACK, fr.src, self.addr).encode())
            elif f in (L_CONFIRMED_DATA, L_UNCONFIRMED_DATA):
                if f == L_CONFIRMED_DATA:
                    self.send_raw(LinkFrame(L_ACK, fr.src, self.addr).encode())
                apdu = self.reasm.feed(fr.data)
                if apdu:
                    self.on_apdu(apdu, broadcast=fr.dest >= 0xFFFD)
            else:
                self.send_raw(LinkFrame(L_NOT_SUPPORTED, fr.src, self.addr).encode())

    # ------------------------------------------------------------- application
    def iin(self, iin2: int = 0) -> bytes:
        iin1 = self.pdb.iin1_classes() | (IIN1_DEVICE_RESTART if self.pdb.restart else 0)
        return bytes([iin1, iin2])

    def respond(self, seq: int, body: bytes = b"", iin2: int = 0, con: bool = False):
        ac = AC_FIR | AC_FIN | (AC_CON if con else 0) | (seq & 0x0F)
        self.send_apdu(bytes([ac, FC_RESPONSE]) + self.iin(iin2) + body)

    def on_apdu(self, apdu: bytes, broadcast: bool = False):
        if len(apdu) < 2:
            return
        ac, fc = apdu[0], apdu[1]
        seq = ac & 0x0F
        if fc == FC_CONFIRM:
            if ac & AC_UNS:
                if self.unsol_pending and self.unsol_pending[0] == seq:
                    self.pdb.confirm(self.unsol_pending[1])
                    self.unsol_pending = None
                self.null_unsol_done = True
            elif self.pending and self.pending[0] == seq:
                self.pdb.confirm(self.pending[1])
                self.pending = None
            return
        try:
            headers = parse_headers(apdu[2:])
        except Exception:
            self.respond(seq, iin2=IIN2_PARAM_ERROR)
            return
        if fc == FC_READ:
            self.on_read(seq, headers)
        elif fc == FC_WRITE:
            iin2 = 0
            for h in headers:
                if h.group == 80 and h.var == 1 and h.start is not None and h.start <= 7 <= h.stop:
                    bit = (h.objects[0][(7 - h.start) // 8] >> ((7 - h.start) % 8)) & 1
                    if not bit:
                        self.pdb.restart = False
                elif h.group == 50 and h.var in (1, 3):
                    pass  # sinkronisasi waktu diterima
                else:
                    iin2 |= IIN2_OBJ_UNKNOWN
            self.respond(seq, iin2=iin2)
        elif fc in (FC_SELECT, FC_OPERATE, FC_DIRECT_OPERATE, FC_DIRECT_OPERATE_NR):
            self.on_control(seq, fc, headers, apdu[2:])
        elif fc in (FC_ENABLE_UNSOL, FC_DISABLE_UNSOL):
            classes = {h.var - 1 for h in headers if h.group == 60 and h.var in (2, 3, 4)}
            if fc == FC_ENABLE_UNSOL:
                self.unsol_classes |= classes
            else:
                self.unsol_classes -= classes
            self.respond(seq, iin2=0 if self.allow_unsol else IIN2_NO_FUNC)
        elif fc == FC_DELAY_MEASURE:
            self.respond(seq, bytes([52, 2, 0x07, 1]) + struct.pack("<H", 0))
        elif fc in (FC_COLD_RESTART, FC_WARM_RESTART):
            self.respond(seq, bytes([52, 2, 0x07, 1]) + struct.pack("<H", 1000))
            self.pdb.restart = True
        elif fc == FC_RECORD_TIME:
            self.respond(seq)
        else:
            if not broadcast:
                self.respond(seq, iin2=IIN2_NO_FUNC)

    def on_read(self, seq: int, headers):
        body = bytearray()
        iin2 = 0
        classes = set()
        p = self.pdb
        for h in headers:
            g, v, rng = h.group, h.var, h.range()
            if g == 60:
                if v == 1:
                    body += p.class0()
                elif v in (2, 3, 4):
                    classes.add(v - 1)
                continue
            if g in (2, 32, 22):
                classes.add({2: 1, 32: 2, 22: 3}[g])
                continue
            spec = {1: ("binary", 2, (1, 2)), 10: ("bout", 2, (1, 2)), 20: ("counter", 1, (1,)),
                    30: ("analog", p.analog_var, (1, 2, 3, 4, 5, 6)), 40: ("aout", 3, (1, 2, 3, 4))}.get(g)
            if spec is None or (v != 0 and v not in spec[2]):
                iin2 |= IIN2_OBJ_UNKNOWN
                continue
            body += p.static(spec[0], v or spec[1], rng)
        snap = None
        if classes:
            ev, snap = p.take_events(classes)
            if snap:
                body = bytearray(ev) + body
        if snap:
            self.pending = (seq, snap)
        self.respond(seq, bytes(body), iin2, con=bool(snap))

    def on_control(self, seq: int, fc: int, headers, raw: bytes):
        now = time.time()
        if fc == FC_SELECT:
            self.selected = (raw, now)
            self.respond(seq, self._echo(headers, execute=False))
            return
        if fc == FC_OPERATE:
            ok = self.selected and self.selected[0] == raw and now - self.selected[1] < 10
            self.selected = None
            self.respond(seq, self._echo(headers, execute=bool(ok), status_override=None if ok else ST_NO_SELECT))
            return
        body = self._echo(headers, execute=True)
        if fc == FC_DIRECT_OPERATE:
            self.respond(seq, body)

    def _echo(self, headers, execute: bool, status_override=None) -> bytes:
        out = bytearray()
        for h in headers:
            q = h.qual
            prefix = (q >> 4) & 0x07
            psize = {0: 0, 1: 1, 2: 2}.get(prefix, 0)
            n = len(h.objects)
            out += bytes([h.group, h.var, q])
            code = q & 0x0F
            if code == 0x07:
                out += bytes([n])
            elif code == 0x08:
                out += struct.pack("<H", n)
            elif code == 0x00:
                out += bytes([h.start, h.stop])
            elif code == 0x01:
                out += struct.pack("<HH", h.start, h.stop)
            for idx, obj in zip(h.indexes, h.objects):
                status = self._apply(h.group, h.var, idx, obj, execute)
                if status_override is not None:
                    status = status_override
                if psize:
                    out += idx.to_bytes(psize, "little")
                out += obj[:-1] + bytes([status])
        return bytes(out)

    def _apply(self, g, v, idx, obj, execute) -> int:
        p = self.pdb
        if g == 12 and v == 1:
            t = p.points["bout"].get(idx)
            if t is None:
                return ST_NOT_SUPPORTED
            code = obj[0]
            op, tcc = code & 0x0F, (code >> 6) & 0x03
            if tcc == 1:
                value = True
            elif tcc == 2:
                value = False
            elif op in (1, 3):  # PULSE_ON / LATCH_ON
                value = True
            elif op in (2, 4):  # PULSE_OFF / LATCH_OFF
                value = False
            else:
                return ST_NOT_SUPPORTED
            if execute:
                p.db.write(t.name, value, "dnp3")
                print(f"[dnp3] CROB idx {idx} -> {t.name} = {value}")
            return ST_SUCCESS
        if g == 41:
            t = p.points["aout"].get(idx)
            if t is None:
                return ST_NOT_SUPPORTED
            value = {1: lambda: struct.unpack("<i", obj[:4])[0], 2: lambda: struct.unpack("<h", obj[:2])[0],
                     3: lambda: struct.unpack("<f", obj[:4])[0], 4: lambda: struct.unpack("<d", obj[:8])[0]}[v]()
            if execute:
                p.db.write(t.name, value, "dnp3")
                print(f"[dnp3] analog output idx {idx} -> {t.name} = {value}")
            return ST_SUCCESS
        return ST_NOT_SUPPORTED

    # ------------------------------------------------------------- unsolicited
    async def _unsol_loop(self):
        await asyncio.sleep(0.5)
        while self.alive:
            if not self.null_unsol_done and self.unsol_pending is None:
                self._send_unsol(b"", {})  # null unsolicited saat startup
            elif self.null_unsol_done and self.unsol_classes and self.unsol_pending is None and not self.pending:
                ev, snap = self.pdb.take_events(self.unsol_classes)
                if snap:
                    self._send_unsol(ev, snap)
            elif self.unsol_pending and time.time() - self.unsol_pending[2] > 5:
                self.unsol_pending = None  # timeout konfirmasi, coba lagi
            await asyncio.sleep(1)

    def _send_unsol(self, body: bytes, snap):
        seq = self.unsol_seq
        self.unsol_seq = (self.unsol_seq + 1) % 16
        self.unsol_pending = (seq, snap, time.time())
        ac = AC_FIR | AC_FIN | AC_CON | AC_UNS | seq
        self.send_apdu(bytes([ac, FC_UNSOLICITED]) + self.iin() + body)


def main(argv=None):
    p = argparse.ArgumentParser(description="Emulator DNP3 outstation")
    add_transport_args(p, default_port=20000)
    p.add_argument("--address", type=int, default=10, help="alamat link outstation")
    p.add_argument("--master", type=int, default=1, help="alamat master (default untuk unsolicited)")
    p.add_argument("--analog-var", type=int, default=5, choices=[1, 2, 3, 4, 5, 6], help="variasi g30 untuk class 0")
    p.add_argument("--unsolicited", action="store_true", help="izinkan unsolicited response")
    args = p.parse_args(argv)
    db = TagDB.load(args.tags)
    pdb = PointDB(db, args.analog_var)
    db.start()

    async def setup():
        await serve_from_args(args, lambda send: Session(send, pdb, args.address, args.master, args.unsolicited),
                              "dnp3")

    run_forever(setup)


if __name__ == "__main__":
    main()
