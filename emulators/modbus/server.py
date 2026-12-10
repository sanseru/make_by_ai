"""Emulator Modbus slave/server: TCP, RTU dan ASCII.

Transport dan framing bebas dikombinasikan:
  python run.py modbus                               # Modbus TCP di :5020
  python run.py modbus --mode rtu --serial /dev/ttyUSB0 --baud 9600
  python run.py modbus --mode ascii --serial COM3
  python run.py modbus --mode rtu --port 5021         # RTU-over-TCP

Fungsi yang didukung: 01, 02, 03, 04, 05, 06, 08 (echo), 15, 16, 22, 23.
Peta alamat: bool -> coil & discrete input; numerik -> holding & input register
(alamat sama di kedua tabel). Lihat `python run.py map`.
"""
from __future__ import annotations

import argparse
import struct
import sys
import os

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from common.addressing import modbus_map  # noqa: E402
from common.memory import DeviceMemory  # noqa: E402
from common.streams import add_transport_args, run_forever, serve_from_args  # noqa: E402
from common.tagdb import TagDB  # noqa: E402

ILLEGAL_FUNCTION, ILLEGAL_ADDRESS, ILLEGAL_VALUE = 1, 2, 3


def crc16(data: bytes) -> int:
    crc = 0xFFFF
    for b in data:
        crc ^= b
        for _ in range(8):
            crc = (crc >> 1) ^ 0xA001 if crc & 1 else crc >> 1
    return crc


def lrc(data: bytes) -> int:
    return (-sum(data)) & 0xFF


class ModbusError(Exception):
    def __init__(self, code):
        self.code = code


class ModbusDevice:
    """Logika PDU Modbus (tidak tergantung framing)."""

    def __init__(self, mem: DeviceMemory, verbose: bool = False):
        self.mem = mem
        self.verbose = verbose

    def handle_pdu(self, pdu: bytes) -> bytes:
        fc = pdu[0]
        try:
            return bytes([fc]) + self._dispatch(fc, pdu[1:])
        except ModbusError as e:
            return bytes([fc | 0x80, e.code])
        except (IndexError, struct.error, PermissionError):
            return bytes([fc | 0x80, ILLEGAL_ADDRESS])

    def _dispatch(self, fc: int, d: bytes) -> bytes:
        m = self.mem
        if fc in (1, 2):
            addr, qty = struct.unpack(">HH", d[:4])
            if not 1 <= qty <= 2000:
                raise ModbusError(ILLEGAL_VALUE)
            bits = m.read_bits(addr, qty)
            out = bytearray((qty + 7) // 8)
            for i, b in enumerate(bits):
                if b:
                    out[i // 8] |= 1 << (i % 8)
            return bytes([len(out)]) + bytes(out)
        if fc in (3, 4):
            addr, qty = struct.unpack(">HH", d[:4])
            if not 1 <= qty <= 125:
                raise ModbusError(ILLEGAL_VALUE)
            regs = m.read_words(addr, qty)
            return bytes([qty * 2]) + struct.pack(f">{qty}H", *regs)
        if fc == 5:
            addr, val = struct.unpack(">HH", d[:4])
            if val not in (0x0000, 0xFF00):
                raise ModbusError(ILLEGAL_VALUE)
            m.write_bits(addr, [val == 0xFF00])
            return d[:4]
        if fc == 6:
            addr, val = struct.unpack(">HH", d[:4])
            m.write_words(addr, [val])
            return d[:4]
        if fc == 8:
            return d  # diagnostics: echo
        if fc == 15:
            addr, qty, bc = struct.unpack(">HHB", d[:5])
            data = d[5:5 + bc]
            bits = [bool(data[i // 8] >> (i % 8) & 1) for i in range(qty)]
            m.write_bits(addr, bits)
            return d[:4]
        if fc == 16:
            addr, qty, bc = struct.unpack(">HHB", d[:5])
            if bc != qty * 2:
                raise ModbusError(ILLEGAL_VALUE)
            m.write_words(addr, list(struct.unpack(f">{qty}H", d[5:5 + bc])))
            return d[:4]
        if fc == 22:
            addr, and_mask, or_mask = struct.unpack(">HHH", d[:6])
            cur = m.read_words(addr, 1)[0]
            m.write_words(addr, [(cur & and_mask) | (or_mask & ~and_mask & 0xFFFF)])
            return d[:6]
        if fc == 23:
            ra, rq, wa, wq, bc = struct.unpack(">HHHHB", d[:9])
            m.write_words(wa, list(struct.unpack(f">{wq}H", d[9:9 + bc])))
            regs = m.read_words(ra, rq)
            return bytes([rq * 2]) + struct.pack(f">{rq}H", *regs)
        raise ModbusError(ILLEGAL_FUNCTION)


def rtu_request_length(buf: bytes) -> int | None:
    """Panjang frame request RTU (sisi slave) dari header-nya, None jika belum cukup data."""
    if len(buf) < 2:
        return None
    fc = buf[1]
    if fc in (1, 2, 3, 4, 5, 6, 8):
        return 8
    if fc in (15, 16):
        return None if len(buf) < 7 else 9 + buf[6]
    if fc == 22:
        return 10
    if fc == 23:
        return None if len(buf) < 11 else 13 + buf[10]
    return -1  # tidak dikenal


class ModbusSession:
    def __init__(self, send, device: ModbusDevice, mode: str, unit: int):
        self.send = send
        self.dev = device
        self.mode = mode
        self.unit = unit
        self.buf = bytearray()

    def _accept(self, uid: int) -> bool:
        return self.unit == 0 or uid in (self.unit, 0)

    def data_received(self, data: bytes):
        self.buf += data
        if self.mode == "tcp":
            self._tcp()
        elif self.mode == "rtu":
            self._rtu()
        else:
            self._ascii()

    def _tcp(self):
        while len(self.buf) >= 7:
            tid, pid, length, uid = struct.unpack(">HHHB", self.buf[:7])
            if len(self.buf) < 6 + length:
                return
            pdu = bytes(self.buf[7:6 + length])
            del self.buf[:6 + length]
            if pid != 0 or not pdu:
                continue
            resp = self.dev.handle_pdu(pdu)
            self.send(struct.pack(">HHHB", tid, 0, len(resp) + 1, uid) + resp)

    def _rtu(self):
        while True:
            n = rtu_request_length(self.buf)
            if n is None:
                return
            if n < 0:
                # fungsi tidak dikenal: cari CRC valid di buffer agar tetap sinkron
                for end in range(4, len(self.buf) + 1):
                    fr = self.buf[:end]
                    if crc16(fr[:-2]) == struct.unpack("<H", fr[-2:])[0]:
                        uid, fc = fr[0], fr[1]
                        del self.buf[:end]
                        if self._accept(uid) and uid != 0:
                            body = bytes([uid, fc | 0x80, ILLEGAL_FUNCTION])
                            self.send(body + struct.pack("<H", crc16(body)))
                        break
                else:
                    if len(self.buf) > 260:
                        self.buf.clear()
                    return
                continue
            if len(self.buf) < n:
                return
            frame = bytes(self.buf[:n])
            if crc16(frame[:-2]) != struct.unpack("<H", frame[-2:])[0]:
                del self.buf[:1]  # resync byte demi byte
                continue
            del self.buf[:n]
            uid = frame[0]
            if not self._accept(uid):
                continue
            resp = self.dev.handle_pdu(frame[1:-2])
            if uid == 0:
                continue  # broadcast: tanpa balasan
            body = bytes([uid]) + resp
            self.send(body + struct.pack("<H", crc16(body)))

    def _ascii(self):
        while True:
            start = self.buf.find(b":")
            if start < 0:
                self.buf.clear()
                return
            end = self.buf.find(b"\r\n", start)
            if end < 0:
                del self.buf[:start]
                return
            text = bytes(self.buf[start + 1:end])
            del self.buf[:end + 2]
            try:
                raw = bytes.fromhex(text.decode())
            except ValueError:
                continue
            if len(raw) < 3 or lrc(raw[:-1]) != raw[-1]:
                continue
            uid = raw[0]
            if not self._accept(uid):
                continue
            resp = self.dev.handle_pdu(raw[1:-1])
            if uid == 0:
                continue
            body = bytes([uid]) + resp
            self.send(b":" + (body + bytes([lrc(body)])).hex().upper().encode() + b"\r\n")


def main(argv=None):
    p = argparse.ArgumentParser(description="Emulator Modbus TCP/RTU/ASCII")
    add_transport_args(p, default_port=5020)
    p.add_argument("--mode", choices=["tcp", "rtu", "ascii"], default=None,
                   help="framing (default: tcp untuk TCP, rtu untuk serial)")
    p.add_argument("--unit", type=int, default=1, help="unit/slave id (0 = jawab semua id)")
    p.add_argument("--word-order", choices=["big", "little"], default="big",
                   help="urutan word untuk nilai 32/64-bit (big=ABCD, little=CDAB)")
    args = p.parse_args(argv)
    mode = args.mode or ("rtu" if args.serial else "tcp")

    db = TagDB.load(args.tags)
    mem = DeviceMemory(db, modbus_map(db), source="modbus", word_order=args.word_order, words=65536, bits=65536)
    device = ModbusDevice(mem)
    db.start()

    async def setup():
        await serve_from_args(args, lambda send: ModbusSession(send, device, mode, args.unit), f"modbus-{mode}")

    run_forever(setup)


if __name__ == "__main__":
    main()
