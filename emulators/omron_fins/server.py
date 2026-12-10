"""Emulator Omron FINS (UDP dan FINS/TCP) untuk PLC CS/CJ/CP/NJ.

  python run.py fins                      # UDP 9600 + TCP 9600
  python run.py fins --node 1             # node address PLC

Perintah: 0101 memory area read, 0102 memory area write, 0104 multiple read,
0501 controller data read, 0601 controller status read.
Area: DM (0x82 word / 0x02 bit), WR (0xB1 / 0x31), CIO (0xB0 / 0x30), HR (0xB2 / 0x32).
Tag numerik -> DM (D0..), tag bool -> bit di WR (W0.00..). Nilai 32/64-bit word rendah dulu.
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

WORD_AREAS = {0x82: "DM", 0xB1: "WR", 0xB0: "CIO", 0xB2: "HR"}
BIT_AREAS = {0x02: "DM", 0x31: "WR", 0x30: "CIO", 0x32: "HR"}
OK, ERR_AREA, ERR_RANGE, ERR_CMD, ERR_PROTECT = 0x0000, 0x1101, 0x1103, 0x0401, 0x2101


class FinsError(Exception):
    def __init__(self, code):
        self.code = code


class Plc:
    def __init__(self, db: TagDB, model: str):
        self.model = model
        # WR: bit-addressed; tag bool i -> bit i (W i//16 . i%16)
        self.mem = DeviceMemory(db, word_device_map(db, "fins", "W", "D"), "fins", word_order="little",
                                words=32768, bits=512 * 16)
        self.cio = [0] * 6144
        self.hr = [0] * 512

    def read_words(self, area, addr, n):
        if area == "DM":
            return self.mem.read_words(addr, n)
        if area == "WR":
            bits = self.mem.read_bits(addr * 16, n * 16)
            return [sum(1 << i for i in range(16) if bits[w * 16 + i]) for w in range(n)]
        arr = self.cio if area == "CIO" else self.hr
        if addr + n > len(arr):
            raise FinsError(ERR_RANGE)
        return arr[addr:addr + n]

    def write_words(self, area, addr, vals):
        if area == "DM":
            return self.mem.write_words(addr, vals)
        if area == "WR":
            return self.mem.write_bits(addr * 16, [bool(v >> i & 1) for v in vals for i in range(16)])
        arr = self.cio if area == "CIO" else self.hr
        if addr + len(vals) > len(arr):
            raise FinsError(ERR_RANGE)
        arr[addr:addr + len(vals)] = [v & 0xFFFF for v in vals]

    def read_bits(self, area, addr, bit, n):
        out = []
        for k in range(n):
            b = bit + k
            w = self.read_words(area, addr + b // 16, 1)[0]
            out.append(w >> (b % 16) & 1)
        return out

    def write_bits(self, area, addr, bit, vals):
        for k, v in enumerate(vals):
            b = bit + k
            wa = addr + b // 16
            if area == "WR":
                self.mem.write_bits(wa * 16 + b % 16, [bool(v)])
                continue
            w = self.read_words(area, wa, 1)[0]
            w = (w | (1 << (b % 16))) if v else (w & ~(1 << (b % 16)))
            self.write_words(area, wa, [w])

    # ------------------------------------------------------------- FINS command
    def command(self, mrc, src, data: bytes) -> bytes:
        cmd = (mrc << 8) | src
        if cmd == 0x0101:
            code, addr, bit, n = struct.unpack(">BHBH", data[:6])
            if code in WORD_AREAS:
                return struct.pack(f">{n}H", *self.read_words(WORD_AREAS[code], addr, n))
            if code in BIT_AREAS:
                return bytes(self.read_bits(BIT_AREAS[code], addr, bit, n))
            raise FinsError(ERR_AREA)
        if cmd == 0x0102:
            code, addr, bit, n = struct.unpack(">BHBH", data[:6])
            payload = data[6:]
            if code in WORD_AREAS:
                self.write_words(WORD_AREAS[code], addr, list(struct.unpack(f">{n}H", payload[:2 * n])))
                return b""
            if code in BIT_AREAS:
                self.write_bits(BIT_AREAS[code], addr, bit, list(payload[:n]))
                return b""
            raise FinsError(ERR_AREA)
        if cmd == 0x0104:  # multiple memory area read
            out = bytearray()
            for i in range(0, len(data), 4):
                code, addr, bit = struct.unpack(">BHB", data[i:i + 4])
                out.append(code)
                if code in WORD_AREAS:
                    out += struct.pack(">H", self.read_words(WORD_AREAS[code], addr, 1)[0])
                elif code in BIT_AREAS:
                    out += bytes(self.read_bits(BIT_AREAS[code], addr, bit, 1))
                else:
                    raise FinsError(ERR_AREA)
            return bytes(out)
        if cmd == 0x0501:
            return self.model.encode().ljust(20, b" ") + b"V1.00".ljust(20, b" ") + bytes(40)
        if cmd == 0x0601:
            return bytes([0x01, 0x02]) + bytes(8)  # status RUN, mode MONITOR
        raise FinsError(ERR_CMD)

    def handle(self, frame: bytes):
        """Frame FINS lengkap -> frame response (atau None)."""
        if len(frame) < 12:
            return None
        icf, rsv, gct, dna, da1, da2, sna, sa1, sa2, sid, mrc, src = frame[:12]
        if icf & 0x40:  # ini response, abaikan
            return None
        try:
            data = self.command(mrc, src, frame[12:])
            end = OK
        except FinsError as e:
            data, end = b"", e.code
        except (IndexError, struct.error):
            data, end = b"", ERR_RANGE
        except PermissionError:
            data, end = b"", ERR_PROTECT
        if icf & 0x01:  # response tidak diminta
            return None
        hdr = bytes([0xC0 | (icf & 0x80), 0x00, 0x02, sna, sa1, sa2, dna, da1, da2, sid, mrc, src])
        return hdr + struct.pack(">H", end) + data


class FinsUdp(asyncio.DatagramProtocol):
    def __init__(self, plc):
        self.plc = plc

    def connection_made(self, transport):
        self.transport = transport

    def datagram_received(self, data, addr):
        resp = self.plc.handle(data)
        if resp:
            self.transport.sendto(resp, addr)


class FinsTcpSession:
    """FINS/TCP: header 'FINS' + length + command + error code."""

    next_client_node = 0xEF

    def __init__(self, send, plc, node):
        self.send, self.plc, self.node = send, plc, node
        self.buf = bytearray()

    def data_received(self, data):
        self.buf += data
        while len(self.buf) >= 16:
            if self.buf[:4] != b"FINS":
                del self.buf[:1]
                continue
            length = struct.unpack(">I", self.buf[4:8])[0]
            if len(self.buf) < 8 + length:
                return
            cmd = struct.unpack(">I", self.buf[8:12])[0]
            body = bytes(self.buf[16:8 + length])
            del self.buf[:8 + length]
            if cmd == 0:  # node address data send (client -> server)
                client = struct.unpack(">I", body[:4])[0] if len(body) >= 4 else 0
                if client == 0:
                    client = FinsTcpSession.next_client_node
                    FinsTcpSession.next_client_node = max(2, FinsTcpSession.next_client_node - 1)
                payload = struct.pack(">II", client, self.node)
                self.send(b"FINS" + struct.pack(">III", 16, 1, 0) + payload)
            elif cmd == 2:
                resp = self.plc.handle(body)
                if resp:
                    self.send(b"FINS" + struct.pack(">III", 8 + len(resp), 2, 0) + resp)


def main(argv=None):
    p = argparse.ArgumentParser(description="Emulator Omron FINS")
    p.add_argument("--host", default="0.0.0.0")
    p.add_argument("--port", type=int, default=9600)
    p.add_argument("--node", type=int, default=1, help="node address PLC (FINS/TCP)")
    p.add_argument("--model", default="CJ2M-CPU33")
    p.add_argument("--no-tcp", action="store_true")
    p.add_argument("--tags", default=None)
    args = p.parse_args(argv)
    db = TagDB.load(args.tags)
    plc = Plc(db, args.model)
    db.start()

    async def setup():
        await asyncio.get_running_loop().create_datagram_endpoint(lambda: FinsUdp(plc),
                                                                  local_addr=(args.host, args.port))
        print(f"[fins] listen UDP {args.host}:{args.port}")
        if not args.no_tcp:
            await serve_tcp(lambda send: FinsTcpSession(send, plc, args.node), args.host, args.port, "fins-tcp")

    run_forever(setup)


if __name__ == "__main__":
    main()
