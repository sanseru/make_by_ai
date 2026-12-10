"""Test client IEC 60870-5-104 (master) berbasis c104.

  python run.py iec104-client                         # GI + tampilkan semua titik
  python run.py iec104-client write Plant.Tank1.LevelSetpoint 33
"""
from __future__ import annotations

import argparse
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import c104  # noqa: E402

from common.addressing import iec_map  # noqa: E402
from common.tagdb import TagDB, coerce  # noqa: E402
from iec60870.iec104_server import CMD_TYPE, MON_TYPE, to_iec  # noqa: E402


def main(argv=None):
    p = argparse.ArgumentParser(description="Test client IEC 104")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=2404)
    p.add_argument("--ca", type=int, default=1)
    p.add_argument("--tags", default=None)
    p.add_argument("action", nargs="?", default="read", choices=["read", "write"])
    p.add_argument("name", nargs="?")
    p.add_argument("value", nargs="?")
    args = p.parse_args(argv)
    db = TagDB.load(args.tags)
    rows = iec_map(db, "iec104")

    client = c104.Client()
    conn = client.add_connection(ip=args.host, port=args.port, init=c104.Init.ALL)
    st = conn.add_station(common_address=args.ca)
    pts = {}
    for r in rows:
        pts[r["tag"].name] = st.add_point(io_address=r["ioa"], type=MON_TYPE[r["kind"]])
    client.start()
    for _ in range(50):
        if conn.is_connected:
            break
        time.sleep(0.1)
    if not conn.is_connected:
        raise SystemExit("gagal konek ke server IEC 104")
    conn.interrogation(common_address=args.ca, cause=c104.Cot.ACTIVATION, qualifier=c104.Qoi.STATION)
    conn.counter_interrogation(common_address=args.ca, cause=c104.Cot.ACTIVATION,
                               qualifier=c104.Rqt.GENERAL, freeze=c104.Frz.READ)
    time.sleep(1)
    if args.action == "write":
        r = next(r for r in rows if r["tag"].name == args.name)
        if "cmd_ioa" not in r:
            raise SystemExit(f"{args.name} tidak writable")
        cmd = st.add_point(io_address=r["cmd_ioa"], type=CMD_TYPE[r["cmd_type"]])
        cmd.value = to_iec(r["kind"], coerce(r["tag"].type, args.value))
        ok = cmd.transmit(cause=c104.Cot.ACTIVATION)
        print(f"command IOA {r['cmd_ioa']} {r['cmd_type']} = {args.value}: {'OK' if ok else 'GAGAL'}")
        time.sleep(1)
    for r in rows:
        v = pts[r["tag"].name].value
        print(f"IOA {r['ioa']:>5} {r['tag'].name:<32} {v}")
    client.stop()


if __name__ == "__main__":
    main()
