"""Test client MELSEC MC protocol berbasis pymcprotocol (3E frame).

  python run.py melsec-client
  python run.py melsec-client --ascii write Plant.Valve1.Position 25
"""
from __future__ import annotations

import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import pymcprotocol  # noqa: E402

from common.addressing import word_device_map  # noqa: E402
from common.codec import from_words, to_words  # noqa: E402
from common.tagdb import TagDB, coerce  # noqa: E402


def main(argv=None):
    p = argparse.ArgumentParser(description="Test client MELSEC MC")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=5007)
    p.add_argument("--ascii", action="store_true")
    p.add_argument("--tags", default=None)
    p.add_argument("action", nargs="?", default="read", choices=["read", "write"])
    p.add_argument("name", nargs="?")
    p.add_argument("value", nargs="?")
    args = p.parse_args(argv)
    db = TagDB.load(args.tags)
    rows = word_device_map(db, "melsec", "M", "D")
    m = pymcprotocol.Type3E(plctype="Q")
    m.setaccessopt(commtype="ascii" if args.ascii else "binary")
    m.connect(args.host, args.port)
    if args.action == "write":
        r = next(r for r in rows if r["tag"].name == args.name)
        t = r["tag"]
        v = coerce(t.type, args.value)
        dev = f"{r['device']}{r['address']}"
        if t.is_bool:
            m.batchwrite_bitunits(dev, [1 if v else 0])
        else:
            m.batchwrite_wordunits(dev, to_words(t.type, v, "little"))
        print(f"OK tulis {dev} ({t.name}) = {v}")
    for r in rows:
        t = r["tag"]
        dev = f"{r['device']}{r['address']}"
        if t.is_bool:
            v = bool(m.batchread_bitunits(dev, 1)[0])
        else:
            v = from_words(t.type, m.batchread_wordunits(dev, r["count"]), "little")
        print(f"{dev:<7} {t.name:<32} {v}")
    m.close()


if __name__ == "__main__":
    main()
