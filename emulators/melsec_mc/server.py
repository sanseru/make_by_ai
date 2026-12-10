"""Emulator Mitsubishi MELSEC MC protocol (SLMP) - frame 3E/4E, binary & ASCII, TCP/UDP.

  python run.py melsec                    # TCP 5007 (binary & ASCII terdeteksi otomatis)
  python run.py melsec --udp              # juga listen UDP di port yang sama

Perintah: 0401 batch read (word/bit), 1401 batch write (word/bit),
0403 random read (word), 1402 random write (word/bit), 0101 read CPU model.
Device: D (word) & M (bit) dipetakan ke tag (lihat `python run.py map`);
X, Y, B, L (bit) dan W, R (word) tersedia sebagai memori bebas.
Nilai 32/64-bit disimpan word rendah dulu (gaya Mitsubishi).
"""
from __future__ import annotations

import argparse
import asyncio
import os
import struct
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from common.addressing import word_device_map  # noqa: E402
from common.memory import DeviceMemory  # noqa: E402
from common.streams import run_forever, serve_tcp  # noqa: E402
from common.tagdb import TagDB  # noqa: E402

DEV_CODES = {0xA8: "D", 0x90: "M", 0x9C: "X", 0x9D: "Y", 0xA0: "B", 0x92: "L", 0xB4: "W", 0xAF: "R"}
ASCII_DEV = {"D*": "D", "M*": "M", "X*": "X", "Y*": "Y", "B*": "B", "L*": "L", "W*": "W", "R*": "R"}
HEX_DEVICES = {"X", "Y", "B", "W"}
BIT_DEVICES = {"M", "X", "Y", "B", "L"}
ERR_DEVICE, ERR_RANGE, ERR_CMD, ERR_PROTECT = 0xC056, 0xC051, 0xC059, 0xC05B


class McError(Exception):
    def __init__(self, code):
        self.code = code


class Plc:
    def __init__(self, db: TagDB):
        mem = DeviceMemory(db, word_device_map(db, "melsec", "M", "D"), "melsec", word_order="little",
                           words=12288, bits=8192)
        self.mem = mem
        self.scratch_bits = {d: [False] * 8192 for d in ("X", "Y", "B", "L")}
        self.scratch_words = {d: [0] * 32768 for d in ("W", "R")}

    # --------------------------------------------------------- access
    def read_bits(self, dev, addr, n):
        if dev == "M":
            return self.mem.read_bits(addr, n)
        if dev in self.scratch_bits:
            if addr + n > 8192:
                raise McError(ERR_RANGE)
            return self.scratch_bits[dev][addr:addr + n]
        raise McError(ERR_DEVICE)

    def write_bits(self, dev, addr, vals):
        if dev == "M":
            return self.mem.write_bits(addr, vals)
        if dev in self.scratch_bits:
            self.scratch_bits[dev][addr:addr + len(vals)] = [bool(v) for v in vals]
            return
        raise McError(ERR_DEVICE)

    def read_words(self, dev, addr, n):
        if dev == "D":
            return self.mem.read_words(addr, n)
        if dev in self.scratch_words:
            return self.scratch_words[dev][addr:addr + n]
        if dev in BIT_DEVICES:  # word access ke device bit: 16 bit per word
            bits = self.read_bits(dev, addr, n * 16)
            return [sum(1 << i for i in range(16) if bits[w * 16 + i]) for w in range(n)]
        raise McError(ERR_DEVICE)

    def write_words(self, dev, addr, vals):
        if dev == "D":
            return self.mem.write_words(addr, vals)
        if dev in self.scratch_words:
            self.scratch_words[dev][addr:addr + len(vals)] = [v & 0xFFFF for v in vals]
            return
        if dev in BIT_DEVICES:
            self.write_bits(dev, addr, [bool(v >> i & 1) for v in vals for i in range(16)])
            return
        raise McError(ERR_DEVICE)


def _binary_dev(b: bytes):
    addr = int.from_bytes(b[0:3], "little")
    dev = DEV_CODES.get(b[3])
    if dev is None:
        raise McError(ERR_DEVICE)
    return dev, addr


class Codec:
    """Encode/decode isi request untuk binary atau ASCII."""

    def __init__(self, ascii_mode: bool):
        self.a = ascii_mode

    def dev(self, buf, i):
        if self.a:
            name = buf[i:i + 2].decode()
            dev = ASCII_DEV.get(name) or ASCII_DEV.get(name[0] + "*")
            if dev is None:
                raise McError(ERR_DEVICE)
            num = buf[i + 2:i + 8].decode()
            addr = int(num, 16) if dev in HEX_DEVICES else int(num)
            return dev, addr, i + 8
        dev, addr = _binary_dev(buf[i:i + 4])
        return dev, addr, i + 4

    def u16(self, buf, i):
        if self.a:
            return int(buf[i:i + 4], 16), i + 4
        return struct.unpack("<H", buf[i:i + 2])[0], i + 2

    def u8(self, buf, i):
        if self.a:
            return int(buf[i:i + 2], 16), i + 2
        return buf[i], i + 1

    def words_out(self, words):
        if self.a:
            return "".join(f"{w & 0xFFFF:04X}" for w in words).encode()
        return struct.pack(f"<{len(words)}H", *words)

    def bits_out(self, bits):
        if self.a:
            return "".join("1" if b else "0" for b in bits).encode()
        out = bytearray((len(bits) + 1) // 2)
        for i, b in enumerate(bits):
            if b:
                out[i // 2] |= 0x10 if i % 2 == 0 else 0x01
        return bytes(out)

    def words_in(self, buf, i, n):
        if self.a:
            return [int(buf[i + 4 * k:i + 4 * k + 4], 16) for k in range(n)], i + 4 * n
        return list(struct.unpack(f"<{n}H", buf[i:i + 2 * n])), i + 2 * n

    def bits_in(self, buf, i, n):
        if self.a:
            return [buf[i + k:i + k + 1] == b"1" for k in range(n)], i + n
        out = []
        for k in range(n):
            byte = buf[i + k // 2]
            out.append(bool(byte & (0x10 if k % 2 == 0 else 0x01)))
        return out, i + (n + 1) // 2


def process(plc: Plc, cmd: int, sub: int, body: bytes, c: Codec) -> bytes:
    if cmd == 0x0101:  # read CPU model
        name = b"Q03UDECPU       "
        return name + (b"0263" if c.a else struct.pack("<H", 0x0263))
    if cmd == 0x0401:  # batch read
        dev, addr, i = c.dev(body, 0)
        n, i = c.u16(body, i)
        if sub & 0x0F == 0x01:
            return c.bits_out(plc.read_bits(dev, addr, n))
        return c.words_out(plc.read_words(dev, addr, n))
    if cmd == 0x1401:  # batch write
        dev, addr, i = c.dev(body, 0)
        n, i = c.u16(body, i)
        if sub & 0x0F == 0x01:
            vals, _ = c.bits_in(body, i, n)
            plc.write_bits(dev, addr, vals)
        else:
            vals, _ = c.words_in(body, i, n)
            plc.write_words(dev, addr, vals)
        return b""
    if cmd == 0x0403:  # random read (word & dword)
        nw, i = c.u8(body, 0)
        nd, i = c.u8(body, i)
        out = b""
        for _ in range(nw):
            dev, addr, i = c.dev(body, i)
            out += c.words_out(plc.read_words(dev, addr, 1))
        for _ in range(nd):
            dev, addr, i = c.dev(body, i)
            lo, hi = plc.read_words(dev, addr, 2)
            out += f"{(hi << 16) | lo:08X}".encode() if c.a else struct.pack("<HH", lo, hi)
        return out
    if cmd == 0x1402:  # random write
        if sub & 0x0F == 0x01:
            n, i = c.u8(body, 0)
            for _ in range(n):
                dev, addr, i = c.dev(body, i)
                v, i = c.u8(body, i)
                plc.write_bits(dev, addr, [bool(v)])
            return b""
        nw, i = c.u8(body, 0)
        nd, i = c.u8(body, i)
        for _ in range(nw):
            dev, addr, i = c.dev(body, i)
            v, i = c.u16(body, i)
            plc.write_words(dev, addr, [v])
        for _ in range(nd):
            dev, addr, i = c.dev(body, i)
            if c.a:
                v, i = int(body[i:i + 8], 16), i + 8
                lo, hi = v & 0xFFFF, v >> 16
            else:
                lo, i = c.u16(body, i)
                hi, i = c.u16(body, i)
            plc.write_words(dev, addr, [lo, hi])
        return b""
    raise McError(ERR_CMD)


def handle_frame(plc: Plc, buf: bytes):
    """Proses satu frame lengkap di awal buf. Return (response, consumed) atau (None, 0) jika belum lengkap."""
    if len(buf) < 2:
        return None, 0
    if buf[:2] in (b"\x50\x00", b"\x54\x00"):  # binary 3E / 4E
        four = buf[0] == 0x54
        hlen = 13 if four else 9
        if len(buf) < hlen:
            return None, 0
        dlen = struct.unpack("<H", buf[hlen - 2:hlen])[0]
        total = hlen + dlen
        if len(buf) < total:
            return None, 0
        route = buf[6:11] if four else buf[2:7]
        serial = buf[2:4] if four else b""
        cmd, sub = struct.unpack("<HH", buf[hlen + 2:hlen + 6])
        try:
            data = process(plc, cmd, sub, bytes(buf[hlen + 6:total]), Codec(False))
            end = 0
        except McError as e:
            data, end = b"", e.code
        except (IndexError, PermissionError, struct.error, ValueError):
            data, end = b"", ERR_RANGE
        payload = struct.pack("<H", end) + data
        head = (b"\xd4\x00" + serial + b"\x00\x00") if four else b"\xd0\x00"
        return head + route + struct.pack("<H", len(payload)) + payload, total
    if buf[:4] in (b"5000", b"5400"):  # ASCII 3E / 4E
        four = buf[:4] == b"5400"
        hlen = 26 if four else 18
        if len(buf) < hlen:
            return None, 0
        dlen = int(buf[hlen - 4:hlen], 16)
        total = hlen + dlen
        if len(buf) < total:
            return None, 0
        route = buf[12:22] if four else buf[4:14]
        serial = buf[4:8] if four else b""
        cmd, sub = int(buf[hlen + 4:hlen + 8], 16), int(buf[hlen + 8:hlen + 12], 16)
        try:
            data = process(plc, cmd, sub, bytes(buf[hlen + 12:total]), Codec(True))
            end = 0
        except McError as e:
            data, end = b"", e.code
        except (IndexError, PermissionError, ValueError):
            data, end = b"", ERR_RANGE
        payload = f"{end:04X}".encode() + data
        head = (b"D400" + serial + b"0000") if four else b"D000"
        return head + route + f"{len(payload):04X}".encode() + payload, total
    return b"", 1  # byte sampah, buang


class McSession:
    def __init__(self, send, plc):
        self.send, self.plc, self.buf = send, plc, bytearray()

    def data_received(self, data):
        self.buf += data
        while self.buf:
            resp, used = handle_frame(self.plc, bytes(self.buf))
            if used == 0:
                return
            del self.buf[:used]
            if resp:
                self.send(resp)


class McUdp(asyncio.DatagramProtocol):
    def __init__(self, plc):
        self.plc = plc

    def connection_made(self, transport):
        self.transport = transport

    def datagram_received(self, data, addr):
        resp, used = handle_frame(self.plc, data)
        if resp:
            self.transport.sendto(resp, addr)


def main(argv=None):
    p = argparse.ArgumentParser(description="Emulator MELSEC MC protocol (3E/4E)")
    p.add_argument("--host", default="0.0.0.0")
    p.add_argument("--port", type=int, default=5007)
    p.add_argument("--udp", action="store_true", help="juga layani UDP di port yang sama")
    p.add_argument("--tags", default=None)
    args = p.parse_args(argv)
    db = TagDB.load(args.tags)
    plc = Plc(db)
    db.start()

    async def setup():
        await serve_tcp(lambda send: McSession(send, plc), args.host, args.port, "melsec")
        if args.udp:
            await asyncio.get_running_loop().create_datagram_endpoint(lambda: McUdp(plc),
                                                                      local_addr=(args.host, args.port))
            print(f"[melsec] listen UDP {args.host}:{args.port}")

    run_forever(setup)


if __name__ == "__main__":
    main()
