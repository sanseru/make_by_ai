"""Codec IEC 60870-5-101: frame FT1.2 (link layer) dan ASDU (application layer).

Parameter default (umum dipakai di PLN/gardu): link address 1 byte,
COT 1 byte, common address 1 byte, IOA 2 byte. Bisa diubah lewat Params.
"""
from __future__ import annotations

import datetime as _dt
import struct
from dataclasses import dataclass
from typing import Any, List, Optional, Tuple

# Type ID
M_SP_NA_1, M_ME_NB_1, M_ME_NC_1, M_IT_NA_1 = 1, 11, 13, 15
M_SP_TB_1, M_ME_TE_1, M_ME_TF_1, M_IT_TB_1 = 30, 35, 36, 37
C_SC_NA_1, C_SE_NB_1, C_SE_NC_1 = 45, 49, 50
M_EI_NA_1 = 70
C_IC_NA_1, C_CI_NA_1, C_RD_NA_1, C_CS_NA_1 = 100, 101, 102, 103

# Cause of transmission
COT_PER, COT_SPONT, COT_INIT, COT_REQ, COT_ACT, COT_ACTCON, COT_DEACT = 1, 3, 4, 5, 6, 7, 8
COT_ACTTERM, COT_INROGEN, COT_REQCOGEN = 10, 20, 37
COT_UNKNOWN_TYPE, COT_UNKNOWN_COT, COT_UNKNOWN_CA, COT_UNKNOWN_IOA = 44, 45, 46, 47

TYPE_NAMES = {v: k for k, v in globals().items() if k[:2] in ("M_", "C_") and isinstance(v, int)}


@dataclass
class Params:
    link_addr_size: int = 1
    cot_size: int = 1
    ca_size: int = 1
    ioa_size: int = 2


# ------------------------------------------------------------------ CP56Time2a
def cp56(ts: Optional[float] = None) -> bytes:
    d = _dt.datetime.fromtimestamp(ts if ts is not None else _dt.datetime.now().timestamp())
    ms = d.second * 1000 + d.microsecond // 1000
    return struct.pack("<HBBBBB", ms, d.minute, d.hour, ((d.isoweekday() % 8) << 5) | d.day, d.month, d.year % 100)


def parse_cp56(b: bytes) -> _dt.datetime:
    ms, minute, hour, day, month, year = struct.unpack("<HBBBBB", b[:7])
    return _dt.datetime(2000 + (year & 0x7F), month & 0x0F, day & 0x1F, hour & 0x1F, minute & 0x3F,
                        ms // 1000, (ms % 1000) * 1000)


# ------------------------------------------------------------------ elements
def encode_element(type_id: int, value: Any, ts: Optional[float] = None) -> bytes:
    if type_id in (M_SP_NA_1, M_SP_TB_1):
        b = bytes([1 if value else 0])
    elif type_id in (M_ME_NB_1, M_ME_TE_1):
        b = struct.pack("<hB", max(-32768, min(32767, int(value))), 0)
    elif type_id in (M_ME_NC_1, M_ME_TF_1):
        b = struct.pack("<fB", float(value), 0)
    elif type_id in (M_IT_NA_1, M_IT_TB_1):
        v = int(value) & 0xFFFFFFFF
        b = struct.pack("<IB", v, 0)
    elif type_id == C_SC_NA_1:
        b = bytes([1 if value else 0])
    elif type_id == C_SE_NB_1:
        b = struct.pack("<hB", int(value), 0)
    elif type_id == C_SE_NC_1:
        b = struct.pack("<fB", float(value), 0)
    elif type_id == C_IC_NA_1:
        b = bytes([value or 20])
    elif type_id == C_CI_NA_1:
        b = bytes([value or 5])
    elif type_id == C_CS_NA_1:
        b = cp56(ts)
    elif type_id == M_EI_NA_1:
        b = bytes([value or 0])
    elif type_id == C_RD_NA_1:
        b = b""
    else:
        raise ValueError(f"type {type_id} tidak didukung")
    if type_id in (M_SP_TB_1, M_ME_TE_1, M_ME_TF_1, M_IT_TB_1):
        b += cp56(ts)
    return b


ELEMENT_SIZE = {M_SP_NA_1: 1, M_SP_TB_1: 8, M_ME_NB_1: 3, M_ME_TE_1: 10, M_ME_NC_1: 5, M_ME_TF_1: 12,
                M_IT_NA_1: 5, M_IT_TB_1: 12, C_SC_NA_1: 1, C_SE_NB_1: 3, C_SE_NC_1: 5, C_IC_NA_1: 1,
                C_CI_NA_1: 1, C_CS_NA_1: 7, M_EI_NA_1: 1, C_RD_NA_1: 0}


def decode_element(type_id: int, b: bytes) -> Any:
    if type_id in (M_SP_NA_1, M_SP_TB_1, C_SC_NA_1):
        return bool(b[0] & 1)
    if type_id in (M_ME_NB_1, M_ME_TE_1, C_SE_NB_1):
        return struct.unpack("<h", b[:2])[0]
    if type_id in (M_ME_NC_1, M_ME_TF_1, C_SE_NC_1):
        return struct.unpack("<f", b[:4])[0]
    if type_id in (M_IT_NA_1, M_IT_TB_1):
        return struct.unpack("<i", b[:4])[0]
    if type_id == C_CS_NA_1:
        return parse_cp56(b)
    if type_id == C_RD_NA_1:
        return None
    return b[0]


# ------------------------------------------------------------------ ASDU
@dataclass
class Asdu:
    type_id: int
    cot: int
    ca: int
    objects: List[Tuple[int, Any]]  # (ioa, value)
    negative: bool = False
    test: bool = False
    originator: int = 0
    ts: Optional[float] = None

    def encode(self, p: Params) -> bytes:
        out = bytearray([self.type_id, len(self.objects) & 0x7F])
        out.append((self.cot & 0x3F) | (0x40 if self.negative else 0) | (0x80 if self.test else 0))
        if p.cot_size == 2:
            out.append(self.originator)
        out += self.ca.to_bytes(p.ca_size, "little")
        for ioa, value in self.objects:
            out += ioa.to_bytes(p.ioa_size, "little")
            out += encode_element(self.type_id, value, self.ts)
        return bytes(out)

    @classmethod
    def decode(cls, b: bytes, p: Params) -> "Asdu":
        type_id, vsq = b[0], b[1]
        n, sq = vsq & 0x7F, bool(vsq & 0x80)
        cotb = b[2]
        i = 2 + p.cot_size
        orig = b[3] if p.cot_size == 2 else 0
        ca = int.from_bytes(b[i:i + p.ca_size], "little")
        i += p.ca_size
        size = ELEMENT_SIZE.get(type_id)
        objs = []
        if size is not None:
            if sq:
                ioa = int.from_bytes(b[i:i + p.ioa_size], "little")
                i += p.ioa_size
                for k in range(n):
                    objs.append((ioa + k, decode_element(type_id, b[i:i + size])))
                    i += size
            else:
                for _ in range(n):
                    ioa = int.from_bytes(b[i:i + p.ioa_size], "little")
                    i += p.ioa_size
                    objs.append((ioa, decode_element(type_id, b[i:i + size])))
                    i += size
        return cls(type_id, cotb & 0x3F, ca, objs, bool(cotb & 0x40), bool(cotb & 0x80), orig)

    def __str__(self):
        return (f"{TYPE_NAMES.get(self.type_id, self.type_id)} cot={self.cot}{' NEG' if self.negative else ''} "
                f"ca={self.ca} {self.objects}")


# ------------------------------------------------------------------ FT1.2 frames
# Control field
PRM, FCB, FCV, ACD, DFC = 0x40, 0x20, 0x10, 0x20, 0x10
# Primary function codes
F_RESET_LINK, F_RESET_PROCESS, F_USER_DATA_CONFIRM, F_USER_DATA_NOREPLY = 0, 1, 3, 4
F_REQ_LINK_STATUS, F_REQ_CLASS1, F_REQ_CLASS2 = 9, 10, 11
# Secondary function codes
S_ACK, S_NACK, S_USER_DATA, S_NO_DATA, S_LINK_STATUS = 0, 1, 8, 9, 11


def fixed_frame(control: int, addr: int, p: Params) -> bytes:
    body = bytes([control]) + addr.to_bytes(p.link_addr_size, "little")
    return b"\x10" + body + bytes([sum(body) & 0xFF]) + b"\x16"


def variable_frame(control: int, addr: int, asdu: bytes, p: Params) -> bytes:
    body = bytes([control]) + addr.to_bytes(p.link_addr_size, "little") + asdu
    ln = len(body)
    return bytes([0x68, ln, ln, 0x68]) + body + bytes([sum(body) & 0xFF]) + b"\x16"


@dataclass
class Frame:
    control: int
    addr: int
    asdu: Optional[bytes] = None
    single_char: bool = False

    @property
    def func(self) -> int:
        return self.control & 0x0F


class FrameParser:
    """Parser stream byte -> Frame (sinkron ulang otomatis jika ada sampah)."""

    def __init__(self, p: Params):
        self.p = p
        self.buf = bytearray()

    def feed(self, data: bytes) -> List[Frame]:
        self.buf += data
        out = []
        p = self.p
        while self.buf:
            b0 = self.buf[0]
            if b0 == 0xE5:
                del self.buf[:1]
                out.append(Frame(0, 0, single_char=True))
                continue
            if b0 == 0x10:
                n = 4 + p.link_addr_size
                if len(self.buf) < n:
                    break
                fr = self.buf[:n]
                body = fr[1:1 + 1 + p.link_addr_size]
                if fr[-1] != 0x16 or (sum(body) & 0xFF) != fr[-2]:
                    del self.buf[:1]
                    continue
                del self.buf[:n]
                out.append(Frame(body[0], int.from_bytes(body[1:], "little")))
                continue
            if b0 == 0x68:
                if len(self.buf) < 4:
                    break
                ln = self.buf[1]
                if self.buf[2] != ln or self.buf[3] != 0x68:
                    del self.buf[:1]
                    continue
                n = 6 + ln
                if len(self.buf) < n:
                    break
                fr = self.buf[:n]
                body = bytes(fr[4:4 + ln])
                if fr[-1] != 0x16 or (sum(body) & 0xFF) != fr[-2]:
                    del self.buf[:1]
                    continue
                del self.buf[:n]
                a = 1 + p.link_addr_size
                out.append(Frame(body[0], int.from_bytes(body[1:a], "little"), body[a:]))
                continue
            del self.buf[:1]
        return out
