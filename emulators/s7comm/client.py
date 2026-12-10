"""Test client S7comm berbasis python-snap7.

  python run.py s7-client --port 1102
  python run.py s7-client --port 1102 write Plant.Valve1.Open 0
"""
from __future__ import annotations

import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import snap7  # noqa: E402

from common.addressing import BYTES, S7_TYPE, s7_map  # noqa: E402
from common.codec import from_bytes_be, to_bytes_be  # noqa: E402
from common.tagdb import TagDB, coerce  # noqa: E402


def main(argv=None):
    p = argparse.ArgumentParser(description="Test client S7comm")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=102)
    p.add_argument("--rack", type=int, default=0)
    p.add_argument("--slot", type=int, default=1)
    p.add_argument("--tags", default=None)
    p.add_argument("action", nargs="?", default="read", choices=["read", "write"])
    p.add_argument("name", nargs="?")
    p.add_argument("value", nargs="?")
    args = p.parse_args(argv)
    db = TagDB.load(args.tags)
    rows = s7_map(db)
    c = snap7.Client()
    c.connect(args.host, args.rack, args.slot, args.port)
    if args.action == "write":
        r = next(r for r in rows if r["tag"].name == args.name)
        t = r["tag"]
        v = coerce(t.type, args.value)
        if t.is_bool:
            buf = c.db_read(r["db"], r["byte"], 1)
            buf[0] = (buf[0] | (1 << r["bit"])) if v else (buf[0] & ~(1 << r["bit"]))
            c.db_write(r["db"], r["byte"], buf)
        else:
            c.db_write(r["db"], r["byte"], bytearray(to_bytes_be(t.type, v)))
        print(f"OK tulis {t.name} = {v}")
    for r in rows:
        t = r["tag"]
        if t.is_bool:
            v = bool(c.db_read(r["db"], r["byte"], 1)[0] >> r["bit"] & 1)
            a = f"DB{r['db']}.DBX{r['byte']}.{r['bit']}"
        else:
            v = from_bytes_be(t.type, bytes(c.db_read(r["db"], r["byte"], BYTES[t.type])))
            a = f"DB{r['db']}.DBB{r['byte']}"
        print(f"{a:<16} {S7_TYPE[t.type]:<6} {t.name:<32} {v}")
    c.disconnect()


if __name__ == "__main__":
    main()
