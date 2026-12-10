"""Test client OPC UA: baca semua tag, tulis tag, dan HistoryRead.

  python run.py opcua-client
  python run.py opcua-client write Plant.Tank1.LevelSetpoint 42
  python run.py opcua-client history Plant.Tank1.Level --minutes 5
"""
from __future__ import annotations

import argparse
import asyncio
import os
import sys
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from asyncua import Client, ua  # noqa: E402

from common.tagdb import TagDB, coerce  # noqa: E402
from opcua.server import NS_URI, VTYPE  # noqa: E402


async def run(args):
    db = TagDB.load(args.tags)
    async with Client(args.url) as c:
        idx = await c.get_namespace_index(NS_URI)
        node = lambda name: c.get_node(ua.NodeId(name, idx))  # noqa: E731
        if args.action == "write":
            t = db.by_name[args.name]
            await node(t.name).write_value(ua.DataValue(ua.Variant(coerce(t.type, args.value), VTYPE[t.type])))
            print(f"OK tulis {t.name} = {args.value}")
        if args.action == "history":
            end = datetime.now(timezone.utc)
            vals = await node(args.name).read_raw_history(end - timedelta(minutes=args.minutes), end)
            for dv in vals:
                print(f"{dv.SourceTimestamp.isoformat()}  {dv.Value.Value}")
            print(f"{len(vals)} sampel histori")
            return
        for t in db:
            print(f"{t.name:<32} {await node(t.name).read_value()}")


def main(argv=None):
    p = argparse.ArgumentParser(description="Test client OPC UA")
    p.add_argument("--url", default="opc.tcp://127.0.0.1:4840/emulator/")
    p.add_argument("--tags", default=None)
    p.add_argument("--minutes", type=float, default=10)
    p.add_argument("action", nargs="?", default="read", choices=["read", "write", "history"])
    p.add_argument("name", nargs="?")
    p.add_argument("value", nargs="?")
    asyncio.run(run(p.parse_args(argv)))


if __name__ == "__main__":
    main()
