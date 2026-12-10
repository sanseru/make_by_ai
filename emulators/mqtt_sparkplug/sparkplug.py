"""Encoder/decoder minimal payload Sparkplug B (protobuf) tanpa perlu protoc.

Mengikuti sparkplug_b.proto (Eclipse Tahu): Payload{timestamp=1, metrics=2, seq=3}
Metric{name=1, alias=2, timestamp=3, datatype=4, is_null=7, int_value=10,
long_value=11, float_value=12, double_value=13, boolean_value=14, string_value=15}
"""
from __future__ import annotations

import struct
import time
from dataclasses import dataclass
from typing import Any, List, Optional, Tuple

# DataType Sparkplug B
INT8, INT16, INT32, INT64 = 1, 2, 3, 4
UINT8, UINT16, UINT32, UINT64 = 5, 6, 7, 8
FLOAT, DOUBLE, BOOLEAN, STRING = 9, 10, 11, 12
DATATYPE_OF = {"bool": BOOLEAN, "int16": INT16, "uint16": UINT16, "int32": INT32, "uint32": UINT32,
               "float": FLOAT, "double": DOUBLE}


def now_ms() -> int:
    return int(time.time() * 1000)


# ------------------------------------------------------------------ protobuf wire
def _varint(n: int) -> bytes:
    n &= (1 << 64) - 1
    out = bytearray()
    while True:
        b = n & 0x7F
        n >>= 7
        if n:
            out.append(b | 0x80)
        else:
            out.append(b)
            return bytes(out)


def _key(field: int, wt: int) -> bytes:
    return _varint((field << 3) | wt)


def _read_varint(buf: bytes, i: int) -> Tuple[int, int]:
    shift = result = 0
    while True:
        b = buf[i]
        i += 1
        result |= (b & 0x7F) << shift
        if not b & 0x80:
            return result, i
        shift += 7


def _fields(buf: bytes):
    i = 0
    while i < len(buf):
        key, i = _read_varint(buf, i)
        f, wt = key >> 3, key & 7
        if wt == 0:
            v, i = _read_varint(buf, i)
        elif wt == 1:
            v = buf[i:i + 8]
            i += 8
        elif wt == 2:
            ln, i = _read_varint(buf, i)
            v = buf[i:i + ln]
            i += ln
        elif wt == 5:
            v = buf[i:i + 4]
            i += 4
        else:
            raise ValueError(f"wire type {wt} tidak didukung")
        yield f, wt, v


# ------------------------------------------------------------------ model
@dataclass
class Metric:
    name: Optional[str] = None
    alias: Optional[int] = None
    datatype: int = DOUBLE
    value: Any = None
    timestamp: Optional[int] = None

    def encode(self) -> bytes:
        out = bytearray()
        if self.name is not None:
            b = self.name.encode()
            out += _key(1, 2) + _varint(len(b)) + b
        if self.alias is not None:
            out += _key(2, 0) + _varint(self.alias)
        out += _key(3, 0) + _varint(self.timestamp or now_ms())
        out += _key(4, 0) + _varint(self.datatype)
        v, dt = self.value, self.datatype
        if v is None:
            out += _key(7, 0) + _varint(1)
        elif dt in (INT8, INT16, INT32, UINT8, UINT16, UINT32):
            out += _key(10, 0) + _varint(int(v) & 0xFFFFFFFF)
        elif dt in (INT64, UINT64):
            out += _key(11, 0) + _varint(int(v))
        elif dt == FLOAT:
            out += _key(12, 5) + struct.pack("<f", float(v))
        elif dt == DOUBLE:
            out += _key(13, 1) + struct.pack("<d", float(v))
        elif dt == BOOLEAN:
            out += _key(14, 0) + _varint(1 if v else 0)
        elif dt == STRING:
            b = str(v).encode()
            out += _key(15, 2) + _varint(len(b)) + b
        return bytes(out)

    @classmethod
    def decode(cls, buf: bytes) -> "Metric":
        m = cls()
        for f, wt, v in _fields(buf):
            if f == 1:
                m.name = v.decode()
            elif f == 2:
                m.alias = v
            elif f == 3:
                m.timestamp = v
            elif f == 4:
                m.datatype = v
            elif f == 7 and v:
                m.value = None
            elif f == 10:
                m.value = v
            elif f == 11:
                m.value = v
            elif f == 12:
                m.value = struct.unpack("<f", v)[0]
            elif f == 13:
                m.value = struct.unpack("<d", v)[0]
            elif f == 14:
                m.value = bool(v)
            elif f == 15:
                m.value = v.decode()
        # tanda untuk tipe signed (disimpan sebagai uint32 two's complement)
        if m.datatype in (INT8, INT16, INT32) and isinstance(m.value, int):
            bits = {INT8: 8, INT16: 16, INT32: 32}[m.datatype]
            m.value &= (1 << bits) - 1
            if m.value >= 1 << (bits - 1):
                m.value -= 1 << bits
        if m.datatype == INT64 and isinstance(m.value, int) and m.value >= 1 << 63:
            m.value -= 1 << 64
        return m


@dataclass
class Payload:
    metrics: List[Metric]
    seq: Optional[int] = None
    timestamp: Optional[int] = None

    def encode(self) -> bytes:
        out = bytearray(_key(1, 0) + _varint(self.timestamp or now_ms()))
        for m in self.metrics:
            b = m.encode()
            out += _key(2, 2) + _varint(len(b)) + b
        if self.seq is not None:
            out += _key(3, 0) + _varint(self.seq)
        return bytes(out)

    @classmethod
    def decode(cls, buf: bytes) -> "Payload":
        p = cls(metrics=[])
        for f, wt, v in _fields(buf):
            if f == 1:
                p.timestamp = v
            elif f == 2:
                p.metrics.append(Metric.decode(v))
            elif f == 3:
                p.seq = v
        return p
