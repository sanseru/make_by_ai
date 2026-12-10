"""Implementasi DNP3 (IEEE 1815) murni Python: link, transport, application layer.

Cakupan subset Level 1/2 yang umum dipakai master SCADA:
  link   : reset link, request link status, test link, confirmed/unconfirmed user data
  transp.: segmentasi & reassembly FIR/FIN/SEQ
  app    : header, IIN, object header dengan qualifier 0x00/01/06/07/08/17/28
"""
from __future__ import annotations

import struct
import time
from dataclasses import dataclass, field
from typing import List, Optional, Tuple

# ----------------------------------------------------------------------- CRC
_CRC_TABLE = []
for _i in range(256):
    _c = _i
    for _ in range(8):
        _c = (_c >> 1) ^ 0xA6BC if _c & 1 else _c >> 1
    _CRC_TABLE.append(_c)


def crc_dnp(data: bytes) -> int:
    crc = 0
    for b in data:
        crc = (crc >> 8) ^ _CRC_TABLE[(crc ^ b) & 0xFF]
    return (~crc) & 0xFFFF


def _with_crc(block: bytes) -> bytes:
    return block + struct.pack("<H", crc_dnp(block))


# ----------------------------------------------------------------------- link
DIR, PRM, FCB, FCV = 0x80, 0x40, 0x20, 0x10
L_RESET_LINK, L_TEST_LINK, L_CONFIRMED_DATA, L_UNCONFIRMED_DATA, L_REQUEST_STATUS = 0, 2, 3, 4, 9
L_ACK, L_NACK, L_LINK_STATUS, L_NOT_SUPPORTED = 0, 1, 11, 15


@dataclass
class LinkFrame:
    control: int
    dest: int
    src: int
    data: bytes = b""

    @property
    def func(self):
        return self.control & 0x0F

    def encode(self) -> bytes:
        hdr = struct.pack("<BBBBHH", 0x05, 0x64, 5 + len(self.data), self.control, self.dest, self.src)
        out = bytearray(_with_crc(hdr))
        for i in range(0, len(self.data), 16):
            out += _with_crc(self.data[i:i + 16])
        return bytes(out)


class LinkParser:
    def __init__(self):
        self.buf = bytearray()

    def feed(self, data: bytes) -> List[LinkFrame]:
        self.buf += data
        out = []
        while len(self.buf) >= 10:
            if self.buf[0] != 0x05 or self.buf[1] != 0x64:
                del self.buf[:1]
                continue
            hdr = bytes(self.buf[:8])
            if crc_dnp(hdr) != struct.unpack("<H", self.buf[8:10])[0]:
                del self.buf[:1]
                continue
            length = hdr[2]
            ulen = length - 5
            nblocks = (ulen + 15) // 16
            total = 10 + ulen + 2 * nblocks
            if len(self.buf) < total:
                break
            data = bytearray()
            pos, ok = 10, True
            for i in range(nblocks):
                n = min(16, ulen - i * 16)
                blk = bytes(self.buf[pos:pos + n])
                if crc_dnp(blk) != struct.unpack("<H", self.buf[pos + n:pos + n + 2])[0]:
                    ok = False
                    break
                data += blk
                pos += n + 2
            if not ok:
                del self.buf[:1]
                continue
            del self.buf[:total]
            _, _, _, ctrl, dest, src = struct.unpack("<BBBBHH", hdr)
            out.append(LinkFrame(ctrl, dest, src, bytes(data)))
        return out


# ----------------------------------------------------------------------- transport
T_FIN, T_FIR = 0x80, 0x40
MAX_TPDU = 249


def segment(apdu: bytes, seq: int) -> Tuple[List[bytes], int]:
    chunks = [apdu[i:i + MAX_TPDU - 1] for i in range(0, len(apdu), MAX_TPDU - 1)] or [b""]
    out = []
    for i, c in enumerate(chunks):
        h = seq & 0x3F
        if i == 0:
            h |= T_FIR
        if i == len(chunks) - 1:
            h |= T_FIN
        out.append(bytes([h]) + c)
        seq = (seq + 1) % 64
    return out, seq


class Reassembler:
    def __init__(self):
        self.buf: Optional[bytearray] = None

    def feed(self, tpdu: bytes) -> Optional[bytes]:
        if not tpdu:
            return None
        h, body = tpdu[0], tpdu[1:]
        if h & T_FIR:
            self.buf = bytearray()
        if self.buf is None:
            return None
        self.buf += body
        if h & T_FIN:
            apdu, self.buf = bytes(self.buf), None
            return apdu
        return None


# ----------------------------------------------------------------------- application
AC_FIR, AC_FIN, AC_CON, AC_UNS = 0x80, 0x40, 0x20, 0x10
FC_CONFIRM, FC_READ, FC_WRITE, FC_SELECT, FC_OPERATE = 0, 1, 2, 3, 4
FC_DIRECT_OPERATE, FC_DIRECT_OPERATE_NR = 5, 6
FC_COLD_RESTART, FC_WARM_RESTART = 13, 14
FC_ENABLE_UNSOL, FC_DISABLE_UNSOL, FC_DELAY_MEASURE, FC_RECORD_TIME = 20, 21, 23, 24
FC_RESPONSE, FC_UNSOLICITED = 129, 130

IIN1_BROADCAST, IIN1_CLASS1, IIN1_CLASS2, IIN1_CLASS3 = 0x01, 0x02, 0x04, 0x08
IIN1_NEED_TIME, IIN1_DEVICE_RESTART = 0x10, 0x80
IIN2_NO_FUNC, IIN2_OBJ_UNKNOWN, IIN2_PARAM_ERROR = 0x01, 0x02, 0x04

# CROB status
ST_SUCCESS, ST_TIMEOUT, ST_NO_SELECT, ST_FORMAT_ERROR, ST_NOT_SUPPORTED = 0, 1, 2, 3, 4


@dataclass
class ObjHeader:
    group: int
    var: int
    qual: int
    start: Optional[int] = None
    stop: Optional[int] = None
    count: Optional[int] = None
    indexes: List[int] = field(default_factory=list)
    objects: List[bytes] = field(default_factory=list)  # data objek mentah (per index)

    def range(self) -> Optional[range]:
        if self.start is not None:
            return range(self.start, self.stop + 1)
        return None


# ukuran objek (byte) untuk group/variasi yang membawa data di request
OBJ_SIZE = {(12, 1): 11, (41, 1): 5, (41, 2): 3, (41, 3): 5, (41, 4): 9, (50, 1): 6, (50, 3): 6,
            (52, 1): 2, (52, 2): 2}


def parse_headers(data: bytes) -> List[ObjHeader]:
    """Parse object header di request master (READ, WRITE, SELECT/OPERATE, ...)."""
    i = 0
    out = []
    while i + 3 <= len(data):
        g, v, q = data[i], data[i + 1], data[i + 2]
        i += 3
        h = ObjHeader(g, v, q)
        code = q & 0x0F
        prefix = (q >> 4) & 0x07
        if code == 0x00:
            h.start, h.stop = data[i], data[i + 1]
            i += 2
        elif code == 0x01:
            h.start, h.stop = struct.unpack("<HH", data[i:i + 4])
            i += 4
        elif code == 0x06:
            pass
        elif code == 0x07:
            h.count = data[i]
            i += 1
        elif code == 0x08:
            h.count = struct.unpack("<H", data[i:i + 2])[0]
            i += 2
        else:
            raise ValueError(f"qualifier 0x{q:02x} tidak didukung")
        size = OBJ_SIZE.get((g, v))
        if g == 80 and v == 1 and h.start is not None:  # IIN bit-packed
            n = h.stop - h.start + 1
            nb = (n + 7) // 8
            h.objects = [data[i:i + nb]]
            i += nb
        elif size is not None:
            n = h.count if h.count is not None else (h.stop - h.start + 1 if h.start is not None else 0)
            psize = {0: 0, 1: 1, 2: 2}.get(prefix, 0)
            for k in range(n):
                if psize:
                    idx = int.from_bytes(data[i:i + psize], "little")
                    i += psize
                else:
                    idx = (h.start or 0) + k
                h.indexes.append(idx)
                h.objects.append(data[i:i + size])
                i += size
        out.append(h)
    return out


def dnp_time(ts: Optional[float] = None) -> bytes:
    ms = int((ts if ts is not None else time.time()) * 1000)
    return ms.to_bytes(6, "little")


def range_header(g: int, v: int, start: int, stop: int) -> bytes:
    if stop <= 255:
        return bytes([g, v, 0x00, start, stop])
    return bytes([g, v, 0x01]) + struct.pack("<HH", start, stop)


def prefixed_header(g: int, v: int, count: int) -> bytes:
    return bytes([g, v, 0x28]) + struct.pack("<H", count)
