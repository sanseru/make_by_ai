"""Konversi nilai tag <-> register 16-bit / byte."""
from __future__ import annotations

import struct
from typing import Any, List

FMT = {"int16": "h", "uint16": "H", "int32": "i", "uint32": "I", "float": "f", "double": "d", "bool": "H"}


def to_bytes_be(dtype: str, value: Any) -> bytes:
    if dtype == "bool":
        return struct.pack(">H", 1 if value else 0)
    return struct.pack(">" + FMT[dtype], value)


def from_bytes_be(dtype: str, data: bytes) -> Any:
    if dtype == "bool":
        return bool(struct.unpack(">H", data[:2])[0])
    return struct.unpack(">" + FMT[dtype], data[: struct.calcsize(FMT[dtype])])[0]


def to_words(dtype: str, value: Any, word_order: str = "big") -> List[int]:
    """Nilai -> list register 16-bit. word_order 'big' = word tinggi dulu (ABCD),
    'little' = word rendah dulu (CDAB, gaya Mitsubishi/Omron)."""
    raw = to_bytes_be(dtype, value)
    words = [int.from_bytes(raw[i:i + 2], "big") for i in range(0, len(raw), 2)]
    return words[::-1] if word_order == "little" else words


def from_words(dtype: str, words: List[int], word_order: str = "big") -> Any:
    words = list(words)
    if word_order == "little":
        words = words[::-1]
    raw = b"".join(int(w & 0xFFFF).to_bytes(2, "big") for w in words)
    return from_bytes_be(dtype, raw)
