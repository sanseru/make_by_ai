"""Emulator IEC 60870-5-104 controlled station (slave/server) berbasis c104 (lib60870).

  python run.py iec104 --port 2404 --ca 1

Monitoring (spontan saat berubah + General Interrogation):
  bool    -> M_SP_TB_1 (single point + CP56Time2a)     IOA 1001..
  analog  -> M_ME_TF_1 (short float) / M_ME_TE_1 (scaled)  IOA 3001..
  counter -> M_IT_TB_1 (integrated totals, counter interrogation) IOA 5001..
Command untuk tag writable (IOA status + 1000):
  C_SC_NA_1 (single command), C_SE_NC_1 (setpoint float), C_SE_NB_1 (setpoint scaled)
Clock sync (C_CS_NA_1) diterima dan dicatat.
"""

import argparse
import datetime
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import c104  # noqa: E402

from common.addressing import iec_map  # noqa: E402
from common.tagdb import TagDB  # noqa: E402

MON_TYPE = {"single": c104.Type.M_SP_TB_1, "float": c104.Type.M_ME_TF_1,
            "scaled": c104.Type.M_ME_TE_1, "counter": c104.Type.M_IT_TB_1}
CMD_TYPE = {"C_SC_NA_1": c104.Type.C_SC_NA_1, "C_SE_NC_1": c104.Type.C_SE_NC_1,
            "C_SE_NB_1": c104.Type.C_SE_NB_1}


def to_iec(kind: str, value):
    if kind == "single":
        return bool(value)
    if kind == "scaled":
        return c104.Int16(max(-32768, min(32767, int(value))))
    if kind == "counter":
        v = int(value) & 0xFFFFFFFF
        return v - (1 << 32) if v >= 1 << 31 else v  # BCR 32-bit signed
    return float(value)


def from_iec(value):
    if isinstance(value, bool):
        return value
    try:
        return float(value)
    except TypeError:
        return int(value)


def make_handler(db, tag):
    def on_cmd(point: c104.Point, previous_info: c104.Information,
               message: c104.IncomingMessage) -> c104.ResponseState:
        value = from_iec(point.value)
        ok = db.write(tag.name, value, "iec104")
        print(f"[iec104] command IOA {point.io_address} -> {tag.name} = {value} ({'OK' if ok else 'gagal'})")
        return c104.ResponseState.SUCCESS if ok else c104.ResponseState.FAILURE

    return on_cmd


def main(argv=None):
    p = argparse.ArgumentParser(description="Emulator IEC 60870-5-104 server")
    p.add_argument("--host", default="0.0.0.0")
    p.add_argument("--port", type=int, default=2404)
    p.add_argument("--ca", type=int, default=1, help="common address (ASDU address)")
    p.add_argument("--tags", default=None)
    args = p.parse_args(argv)

    db = TagDB.load(args.tags)
    server = c104.Server(ip=args.host, port=args.port, tick_rate_ms=100)
    station = server.add_station(common_address=args.ca)
    points = {}

    for row in iec_map(db, "iec104"):
        t = row["tag"]
        pt = station.add_point(io_address=row["ioa"], type=MON_TYPE[row["kind"]])
        pt.value = to_iec(row["kind"], t.value)
        points[t.name] = (pt, row["kind"])
        if "cmd_ioa" in row:
            cmd = station.add_point(io_address=row["cmd_ioa"], type=CMD_TYPE[row["cmd_type"]],
                                    related_io_address=row["ioa"], related_io_autoreturn=True)

            cmd.on_receive(callable=make_handler(db, t))

    def on_clock(server: c104.Server, ip: str, date_time: datetime.datetime) -> c104.ResponseState:
        print(f"[iec104] clock sync dari {ip}: {date_time}")
        return c104.ResponseState.SUCCESS

    server.on_clock_sync(callable=on_clock)

    def on_change(tag, value, source):
        pt, kind = points[tag.name]
        pt.value = to_iec(kind, value)
        if kind != "counter":  # counter dikirim lewat counter interrogation
            pt.transmit(cause=c104.Cot.SPONTANEOUS)

    db.subscribe(on_change)
    server.start()
    print(f"[iec104] server listen {args.host}:{args.port} CA={args.ca} ({len(points)} titik)")
    db.start()
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        server.stop()


if __name__ == "__main__":
    main()
