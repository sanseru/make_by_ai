"""Test client EtherNet/IP (Logix) berbasis pylogix.

  python run.py enip-client
  python run.py enip-client write Plant.Pump1.Start 1
"""
from __future__ import annotations

import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from pylogix import PLC  # noqa: E402

from common.addressing import logix_name  # noqa: E402
from common.tagdb import TagDB, coerce  # noqa: E402


def main(argv=None):
    p = argparse.ArgumentParser(description="Test client EtherNet/IP")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=44818)
    p.add_argument("--tags", default=None)
    p.add_argument("action", nargs="?", default="read", choices=["read", "write"])
    p.add_argument("name", nargs="?")
    p.add_argument("value", nargs="?")
    args = p.parse_args(argv)
    db = TagDB.load(args.tags)
    with PLC(args.host) as c:
        c.Port = args.port
        if args.action == "write":
            t = db.by_name[args.name]
            r = c.Write(logix_name(t), coerce(t.type, args.value))
            print(f"tulis {logix_name(t)} = {args.value}: {r.Status}")
        for t in db:
            r = c.Read(logix_name(t))
            print(f"{logix_name(t):<30} {r.Value}  ({r.Status})")


if __name__ == "__main__":
    main()
