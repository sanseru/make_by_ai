"""Memori register/bit generik yang tersinkron dengan TagDB.

Dipakai emulator berbasis register (Modbus, MELSEC, FINS): tag dipetakan ke
array word 16-bit dan array bit; tulisan client ke alamat tag writable
diteruskan ke TagDB, tulisan ke tag read-only ditolak (PermissionError).
Alamat yang tidak dipetakan ke tag bebas dibaca/tulis (memori scratch).
"""
from __future__ import annotations

import threading
from typing import Dict, List, Tuple

from .codec import from_words, to_words
from .tagdb import Tag, TagDB


class DeviceMemory:
    def __init__(self, db: TagDB, rows: List[dict], source: str, word_order: str = "big",
                 words: int = 10000, bits: int = 10000):
        self.db = db
        self.source = source
        self.word_order = word_order
        self.words = [0] * words
        self.bits = [False] * bits
        self.lock = threading.RLock()
        self.word_tags: List[Tuple[int, int, Tag]] = []  # (addr, count, tag)
        self.bit_tags: Dict[int, Tag] = {}
        for r in rows:
            t = r["tag"]
            if t.is_bool:
                self.bit_tags[r["address"]] = t
            else:
                self.word_tags.append((r["address"], r["count"], t))
        self._addr_of = {t.name: (a, c) for a, c, t in self.word_tags}
        self._bit_of = {t.name: a for a, t in self.bit_tags.items()}
        for t in db:
            self._store(t, t.value)
        db.subscribe(self._on_change)

    # ------------------------------------------------------------------ sync
    def _store(self, tag: Tag, value) -> None:
        with self.lock:
            if tag.name in self._bit_of:
                self.bits[self._bit_of[tag.name]] = bool(value)
            elif tag.name in self._addr_of:
                a, c = self._addr_of[tag.name]
                self.words[a:a + c] = to_words(tag.type, value, self.word_order)

    def _on_change(self, tag: Tag, value, source: str) -> None:
        self._store(tag, value)

    # ------------------------------------------------------------------ access
    def read_words(self, addr: int, count: int) -> List[int]:
        with self.lock:
            if addr < 0 or addr + count > len(self.words):
                raise IndexError("alamat word di luar jangkauan")
            return list(self.words[addr:addr + count])

    def read_bits(self, addr: int, count: int) -> List[bool]:
        with self.lock:
            if addr < 0 or addr + count > len(self.bits):
                raise IndexError("alamat bit di luar jangkauan")
            return list(self.bits[addr:addr + count])

    def write_words(self, addr: int, values: List[int]) -> None:
        if addr < 0 or addr + len(values) > len(self.words):
            raise IndexError("alamat word di luar jangkauan")
        end = addr + len(values)
        with self.lock:
            touched = [(a, c, t) for a, c, t in self.word_tags if a < end and a + c > addr]
            if any(not t.writable for a, c, t in touched):
                raise PermissionError("tag read-only")
            self.words[addr:end] = [v & 0xFFFF for v in values]
            snapshot = {t.name: self.words[a:a + c] for a, c, t in touched}
        for a, c, t in touched:
            self.db.write(t.name, from_words(t.type, snapshot[t.name], self.word_order), self.source)
            self._store(t, t.value)

    def write_bits(self, addr: int, values: List[bool]) -> None:
        if addr < 0 or addr + len(values) > len(self.bits):
            raise IndexError("alamat bit di luar jangkauan")
        if any(not self.bit_tags[a].writable for a in range(addr, addr + len(values)) if a in self.bit_tags):
            raise PermissionError("tag read-only")
        for i, v in enumerate(values):
            a = addr + i
            t = self.bit_tags.get(a)
            with self.lock:
                self.bits[a] = bool(v)
            if t is not None:
                self.db.write(t.name, bool(v), self.source)
                self._store(t, t.value)
