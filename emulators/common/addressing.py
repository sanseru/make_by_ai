"""Pembagian alamat otomatis per protokol dari daftar tag bersama.

Setiap fungsi mengembalikan list dict {tag, ...alamat...}. Alamat bisa dipaksa
lewat `addr: {<protokol>: {...}}` di tags.yaml; tag lain diberi alamat
berurutan setelahnya.
"""
from __future__ import annotations

from typing import Dict, List

from .tagdb import Tag, TagDB

WORDS = {"bool": 1, "int16": 1, "uint16": 1, "int32": 2, "uint32": 2, "float": 2, "double": 4}
BYTES = {"bool": 1, "int16": 2, "uint16": 2, "int32": 4, "uint32": 4, "float": 4, "double": 8}


def _alloc(tags: List[Tag], proto: str, key: str, start: int, size_fn) -> Dict[str, int]:
    """Alokasi alamat berurutan, menghormati override `addr.<proto>.<key>`."""
    out: Dict[str, int] = {}
    nxt = start
    for t in tags:
        ov = (t.addr.get(proto) or {}).get(key)
        if ov is not None:
            out[t.name] = int(ov)
            nxt = max(nxt, int(ov) + size_fn(t))
    for t in tags:
        if t.name in out:
            continue
        out[t.name] = nxt
        nxt += size_fn(t)
    return out


# ---------------------------------------------------------------- Modbus
def modbus_map(db: TagDB) -> List[dict]:
    """bool -> coil & discrete input (alamat sama), numerik -> holding & input register."""
    bools = [t for t in db if t.is_bool]
    nums = [t for t in db if not t.is_bool]
    bit = _alloc(bools, "modbus", "address", 0, lambda t: 1)
    reg = _alloc(nums, "modbus", "address", 0, lambda t: WORDS[t.type])
    rows = []
    for t in db:
        if t.is_bool:
            rows.append({"tag": t, "table": "coil/discrete", "address": bit[t.name], "count": 1})
        else:
            rows.append({"tag": t, "table": "holding/input", "address": reg[t.name], "count": WORDS[t.type]})
    return rows


# ---------------------------------------------------------------- IEC 60870-5-101/104
def iec_map(db: TagDB, proto: str = "iec104") -> List[dict]:
    """bool -> single point (IOA 1001..), command single (IOA 2001..)
    analog -> short float / scaled (IOA 3001..), setpoint (IOA 4001..)
    counter -> integrated totals (IOA 5001..)"""
    bools = [t for t in db if t.is_bool]
    counters = [t for t in db if not t.is_bool and t.is_counter]
    analogs = [t for t in db if not t.is_bool and not t.is_counter]
    ioa = {}
    ioa.update(_alloc(bools, proto, "ioa", 1001, lambda t: 1))
    ioa.update(_alloc(analogs, proto, "ioa", 3001, lambda t: 1))
    ioa.update(_alloc(counters, proto, "ioa", 5001, lambda t: 1))
    rows = []
    for t in db:
        if t.is_bool:
            kind, cmd = "single", "C_SC_NA_1"
        elif t.is_counter:
            kind, cmd = "counter", None
        elif t.type in ("int16", "uint16"):
            kind, cmd = "scaled", "C_SE_NB_1"
        else:
            kind, cmd = "float", "C_SE_NC_1"
        row = {"tag": t, "kind": kind, "ioa": ioa[t.name]}
        if t.writable and cmd:
            row["cmd_ioa"] = ioa[t.name] + 1000
            row["cmd_type"] = cmd
        rows.append(row)
    return rows


# ---------------------------------------------------------------- DNP3
def dnp3_map(db: TagDB) -> List[dict]:
    """bool -> Binary Input (g1/g2), writable bool juga Binary Output (g10/g12)
    numerik -> Analog Input (g30/g32), writable juga Analog Output (g40/g41)
    counter -> Counter (g20/g22)"""
    bools = [t for t in db if t.is_bool]
    counters = [t for t in db if not t.is_bool and t.is_counter]
    analogs = [t for t in db if not t.is_bool and not t.is_counter]
    bi = _alloc(bools, "dnp3", "index", 0, lambda t: 1)
    ai = _alloc(analogs, "dnp3", "index", 0, lambda t: 1)
    ci = _alloc(counters, "dnp3", "index", 0, lambda t: 1)
    bo = _alloc([t for t in bools if t.writable], "dnp3", "output_index", 0, lambda t: 1)
    ao = _alloc([t for t in analogs if t.writable], "dnp3", "output_index", 0, lambda t: 1)
    rows = []
    for t in db:
        if t.is_bool:
            row = {"tag": t, "kind": "binary", "index": bi[t.name]}
            if t.name in bo:
                row["output_index"] = bo[t.name]
        elif t.is_counter:
            row = {"tag": t, "kind": "counter", "index": ci[t.name]}
        else:
            row = {"tag": t, "kind": "analog", "index": ai[t.name]}
            if t.name in ao:
                row["output_index"] = ao[t.name]
        rows.append(row)
    return rows


# ---------------------------------------------------------------- Siemens S7
def s7_map(db: TagDB) -> List[dict]:
    """Semua tag di DB1: bool sebagai bit (DBX0.0..), numerik setelahnya rata 2 byte."""
    bools = [t for t in db if t.is_bool]
    nums = [t for t in db if not t.is_bool]
    rows = {}
    for i, t in enumerate(bools):
        o = t.addr.get("s7") or {}
        rows[t.name] = {"tag": t, "db": int(o.get("db", 1)), "byte": int(o.get("byte", i // 8)),
                        "bit": int(o.get("bit", i % 8))}
    off = (len(bools) + 7) // 8
    off += off % 2
    for t in nums:
        o = t.addr.get("s7") or {}
        if "byte" in o:
            rows[t.name] = {"tag": t, "db": int(o.get("db", 1)), "byte": int(o["byte"])}
            continue
        rows[t.name] = {"tag": t, "db": int(o.get("db", 1)), "byte": off}
        off += BYTES[t.type]
    return [rows[t.name] for t in db]


S7_TYPE = {"bool": "BOOL", "int16": "INT", "uint16": "WORD", "int32": "DINT", "uint32": "DWORD",
           "float": "REAL", "double": "LREAL"}


# ---------------------------------------------------------------- MELSEC / FINS
def word_device_map(db: TagDB, proto: str, bit_dev: str, word_dev: str) -> List[dict]:
    """bool -> bit device (M / W-bit), numerik -> word device (D / DM)."""
    bools = [t for t in db if t.is_bool]
    nums = [t for t in db if not t.is_bool]
    bit = _alloc(bools, proto, "bit", 0, lambda t: 1)
    word = _alloc(nums, proto, "word", 0, lambda t: WORDS[t.type])
    rows = []
    for t in db:
        if t.is_bool:
            rows.append({"tag": t, "device": bit_dev, "address": bit[t.name], "count": 1})
        else:
            rows.append({"tag": t, "device": word_dev, "address": word[t.name], "count": WORDS[t.type]})
    return rows


# ---------------------------------------------------------------- EtherNet/IP (Logix)
CIP_TYPE = {"bool": "BOOL", "int16": "INT", "uint16": "UINT", "int32": "DINT", "uint32": "UDINT",
            "float": "REAL", "double": "LREAL"}


def logix_name(t: Tag) -> str:
    o = t.addr.get("ethernetip") or {}
    return o.get("tag") or t.name.replace(".", "_")


# ---------------------------------------------------------------- BACnet/IP
BACNET_UNITS = {"%": 98, "degC": 62, "bar": 55, "rpm": 104, "h": 71, "V": 5, "A": 3, "kWh": 19, "kW": 48,
                "Hz": 27, "m3/h": 135, "l/s": 87, "Pa": 53, "kPa": 54, "s": 73, "min": 72}


def bacnet_map(db: TagDB) -> List[dict]:
    """bool read-only -> binary-input, bool writable -> binary-output (commandable)
    numerik read-only -> analog-input, numerik writable -> analog-value (commandable).
    Instance berurutan per object type mulai 1; bisa dipaksa `addr: {bacnet: {type: AV, instance: 7}}`."""
    def kind(t: Tag) -> str:
        o = (t.addr.get("bacnet") or {}).get("type")
        if o:
            return str(o).upper()
        if t.is_bool:
            return "BO" if t.writable else "BI"
        return "AV" if t.writable else "AI"

    groups: Dict[str, List[Tag]] = {}
    for t in db:
        groups.setdefault(kind(t), []).append(t)
    inst: Dict[str, int] = {}
    for k, tags in groups.items():
        inst.update(_alloc(tags, "bacnet", "instance", 1, lambda t: 1))
    return [{"tag": t, "type": kind(t), "instance": inst[t.name],
             "units": BACNET_UNITS.get(t.unit, 95)} for t in db]


def print_maps(db: TagDB) -> None:
    def hdr(title):
        print(f"\n=== {title} ===")

    hdr("Modbus (unit id 1; word order big-endian ABCD)")
    for r in modbus_map(db):
        t = r["tag"]
        if t.is_bool:
            print(f"  coil/DI   {r['address']:>5}            {t.name}  [{'RW' if t.writable else 'R'}]")
        else:
            print(f"  HR/IR     {r['address']:>5} (+{r['count']} reg) {t.type:<6} {t.name}  [{'RW' if t.writable else 'R'}]")
    hdr("IEC 60870-5-104/101 (CA 1)")
    for r in iec_map(db):
        c = f"  cmd IOA {r['cmd_ioa']} {r['cmd_type']}" if "cmd_ioa" in r else ""
        print(f"  IOA {r['ioa']:>5} {r['kind']:<8} {r['tag'].name}{c}")
    hdr("DNP3 (outstation 10, master 1)")
    for r in dnp3_map(db):
        o = f"  output idx {r['output_index']}" if "output_index" in r else ""
        print(f"  {r['kind']:<8} idx {r['index']:>3}  {r['tag'].name}{o}")
    hdr("Siemens S7 (rack 0 slot 1)")
    for r in s7_map(db):
        t = r["tag"]
        a = f"DB{r['db']}.DBX{r['byte']}.{r['bit']}" if t.is_bool else f"DB{r['db']}.DBB{r['byte']}"
        print(f"  {a:<16} {S7_TYPE[t.type]:<6} {t.name}")
    hdr("MELSEC MC (3E frame)")
    for r in word_device_map(db, "melsec", "M", "D"):
        print(f"  {r['device']}{r['address']:<6} {r['tag'].type:<6} {r['tag'].name}")
    hdr("Omron FINS")
    for r in word_device_map(db, "fins", "W", "D"):
        if r["device"] == "W":
            a = f"W{r['address'] // 16}.{r['address'] % 16:02d}"
        else:
            a = f"D{r['address']}"
        print(f"  {a:<8} {r['tag'].type:<6} {r['tag'].name}")
    hdr("EtherNet/IP (Logix tag)")
    for t in db:
        print(f"  {logix_name(t):<28} {CIP_TYPE[t.type]:<5} {t.name}")
    hdr("BACnet/IP (device 1234, UDP 47808)")
    for r in bacnet_map(db):
        t = r["tag"]
        print(f"  {r['type']}:{r['instance']:<5} {'RW' if t.writable else 'R ':<3} {t.name}")
    hdr("OPC UA (ns=2)")
    for t in db:
        print(f"  ns=2;s={t.name}")
    hdr("MQTT Sparkplug B")
    for t in db:
        dev, _, metric = t.name.partition(".")
        print(f"  device {dev:<8} metric {metric.replace('.', '/')}")
