"""Database tag bersama + mesin simulasi untuk semua emulator.

Dipakai oleh setiap emulator protokol:

    db = TagDB.load()            # baca common/tags.yaml (atau path lain)
    db.subscribe(cb)             # cb(tag, value, source) dipanggil saat nilai berubah
    db.start()                   # jalankan thread simulasi
    db.set("Plant.Pump1.Start", True, source="modbus")
"""
from __future__ import annotations

import math
import os
import random
import threading
import time
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional

import yaml

DEFAULT_CONFIG = os.path.join(os.path.dirname(os.path.abspath(__file__)), "tags.yaml")

TYPES = ("bool", "int16", "uint16", "int32", "uint32", "float", "double")
INT_RANGES = {
    "int16": (-(2**15), 2**15 - 1),
    "uint16": (0, 2**16 - 1),
    "int32": (-(2**31), 2**31 - 1),
    "uint32": (0, 2**32 - 1),
}
SIM_KINDS = ("constant", "sine", "ramp", "random", "square", "counter")


def coerce(dtype: str, value: Any) -> Any:
    """Ubah value ke tipe Python yang sesuai dtype (int dibungkus ke rentangnya)."""
    if dtype == "bool":
        if isinstance(value, str):
            return value.strip().lower() in ("1", "true", "on", "yes")
        return bool(value)
    if dtype in INT_RANGES:
        lo, hi = INT_RANGES[dtype]
        v = int(round(float(value)))
        span = hi - lo + 1
        return (v - lo) % span + lo  # wrap-around seperti register PLC
    return float(value)


@dataclass
class Tag:
    name: str
    type: str
    writable: bool = False
    unit: str = ""
    description: str = ""
    initial: Any = None
    sim: Dict[str, Any] = field(default_factory=dict)
    addr: Dict[str, Any] = field(default_factory=dict)
    index: int = 0  # urutan di file konfigurasi
    value: Any = None
    timestamp: float = 0.0
    _rnd: random.Random = field(default_factory=random.Random, repr=False)
    _last_counter: float = 0.0

    @property
    def is_bool(self) -> bool:
        return self.type == "bool"

    @property
    def is_counter(self) -> bool:
        return self.sim.get("kind") == "counter" and self.type in ("uint32", "int32", "uint16", "int16")

    @property
    def sim_kind(self) -> str:
        return self.sim.get("kind", "constant")

    def compute(self, t: float) -> Any:
        """Hitung nilai simulasi pada waktu t (detik sejak start). None = tidak berubah."""
        kind = self.sim_kind
        lo = float(self.sim.get("min", 0.0))
        hi = float(self.sim.get("max", 1.0 if self.is_bool else 100.0))
        period = float(self.sim.get("period", 60.0)) or 1.0
        if kind == "constant":
            return None
        if kind == "sine":
            v = lo + (hi - lo) * (0.5 + 0.5 * math.sin(2 * math.pi * t / period))
        elif kind == "ramp":
            v = lo + (hi - lo) * ((t % period) / period)
        elif kind == "random":
            step = float(self.sim.get("step", (hi - lo) / 20.0))
            cur = float(self.value) if self.value is not None else (lo + hi) / 2
            v = min(hi, max(lo, cur + self._rnd.uniform(-step, step)))
        elif kind == "square":
            high = int(t / (period / 2.0)) % 2 == 1
            if self.is_bool:
                return coerce(self.type, high)
            v = hi if high else lo
        elif kind == "counter":
            step = float(self.sim.get("step", 1))
            ticks = int(t / period)
            if ticks == self._last_counter:
                return None
            n = ticks - int(self._last_counter)
            self._last_counter = ticks
            return coerce(self.type, float(self.value or 0) + step * n)
        else:
            return None
        if self.is_bool:
            return v >= (lo + hi) / 2
        return coerce(self.type, v)


Listener = Callable[[Tag, Any, str], None]


class TagDB:
    def __init__(self, tags: List[Tag], settings: Optional[Dict[str, Any]] = None):
        self.tags: List[Tag] = tags
        self.by_name: Dict[str, Tag] = {t.name: t for t in tags}
        self.settings: Dict[str, Any] = settings or {}
        self.update_s = float(self.settings.get("update_ms", 1000)) / 1000.0
        self._listeners: List[Listener] = []
        self._lock = threading.RLock()
        self._thread: Optional[threading.Thread] = None
        self._stop = threading.Event()
        self._t0 = time.time()

    # ------------------------------------------------------------ loading
    @classmethod
    def load(cls, path: Optional[str] = None) -> "TagDB":
        path = path or os.environ.get("EMU_TAGS") or DEFAULT_CONFIG
        with open(path, "r", encoding="utf-8") as f:
            raw = yaml.safe_load(f) or {}
        tags: List[Tag] = []
        seen = set()
        for i, item in enumerate(raw.get("tags") or []):
            name = str(item["name"])
            dtype = str(item.get("type", "float")).lower()
            if dtype == "real":
                dtype = "float"
            if dtype not in TYPES:
                raise ValueError(f"tag {name}: tipe '{dtype}' tidak dikenal (pilih {TYPES})")
            if name in seen:
                raise ValueError(f"tag {name} terdefinisi dua kali")
            seen.add(name)
            sim = dict(item.get("sim") or {})
            if sim.get("kind", "constant") not in SIM_KINDS:
                raise ValueError(f"tag {name}: sim.kind '{sim.get('kind')}' tidak dikenal")
            initial = item.get("initial")
            if initial is None:
                if sim.get("kind") in ("sine", "ramp", "random") and "min" in sim:
                    initial = (float(sim["min"]) + float(sim.get("max", sim["min"]))) / 2
                else:
                    initial = False if dtype == "bool" else 0
            tag = Tag(
                name=name,
                type=dtype,
                writable=bool(item.get("writable", False)),
                unit=str(item.get("unit", "") or ""),
                description=str(item.get("description", "") or ""),
                initial=initial,
                sim=sim,
                addr=dict(item.get("addr") or {}),
                index=i,
            )
            tag.value = coerce(dtype, initial)
            tag.timestamp = time.time()
            tags.append(tag)
        return cls(tags, raw.get("settings") or {})

    # ------------------------------------------------------------ access
    def get(self, name: str) -> Any:
        return self.by_name[name].value

    def __iter__(self):
        return iter(self.tags)

    def subscribe(self, listener: Listener) -> None:
        self._listeners.append(listener)

    def set(self, name: str, value: Any, source: str = "sim") -> bool:
        """Set nilai tag. Kembalikan True jika nilainya berubah."""
        tag = self.by_name[name]
        with self._lock:
            new = coerce(tag.type, value)
            if new == tag.value:
                return False
            tag.value = new
            tag.timestamp = time.time()
        for cb in list(self._listeners):
            try:
                cb(tag, new, source)
            except Exception as exc:  # listener tidak boleh mematikan simulasi
                print(f"[tagdb] listener error: {exc!r}")
        return True

    def write(self, name: str, value: Any, source: str) -> bool:
        """Tulis dari client: ditolak jika tag tidak writable."""
        tag = self.by_name.get(name)
        if tag is None or not tag.writable:
            return False
        self.set(name, value, source)
        return True

    # ------------------------------------------------------------ simulation
    def step(self, t: Optional[float] = None) -> None:
        t = (time.time() - self._t0) if t is None else t
        for tag in self.tags:
            v = tag.compute(t)
            if v is not None:
                self.set(tag.name, v, "sim")

    def _run(self) -> None:
        while not self._stop.wait(self.update_s):
            self.step()

    def start(self) -> None:
        if self._thread is None:
            self._thread = threading.Thread(target=self._run, name="tag-sim", daemon=True)
            self._thread.start()

    def stop(self) -> None:
        self._stop.set()
