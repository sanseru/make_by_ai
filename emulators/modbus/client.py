"""Test client Modbus (master) berbasis pymodbus.

  python run.py modbus-client                         # baca semua tag dari TCP :5020
  python run.py modbus-client --mode rtu --serial /dev/ttyUSB1
  python run.py modbus-client write Plant.Tank1.LevelSetpoint 60
"""
from __future__ import annotations

import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from pymodbus import FramerType  # noqa: E402
from pymodbus.client import ModbusSerialClient, ModbusTcpClient  # noqa: E402

from common.addressing import modbus_map  # noqa: E402
from common.codec import from_words, to_words  # noqa: E402
from common.tagdb import TagDB, coerce  # noqa: E402


def connect(args):
    framer = {"tcp": FramerType.SOCKET, "rtu": FramerType.RTU, "ascii": FramerType.ASCII}[args.mode]
    if args.serial:
        c = ModbusSerialClient(port=args.serial, framer=framer, baudrate=args.baud, timeout=2)
    else:
        c = ModbusTcpClient(args.host, port=args.port, framer=framer, timeout=2)
    if not c.connect():
        raise SystemExit("gagal konek ke server Modbus")
    return c


def read_all(c, db, unit, word_order, table="holding"):
    out = {}
    for r in modbus_map(db):
        t = r["tag"]
        if t.is_bool:
            rr = (c.read_coils if table == "holding" else c.read_discrete_inputs)(r["address"], count=1, device_id=unit)
            if rr.isError():
                raise RuntimeError(f"{t.name}: {rr}")
            out[t.name] = bool(rr.bits[0])
        else:
            fn = c.read_holding_registers if table == "holding" else c.read_input_registers
            rr = fn(r["address"], count=r["count"], device_id=unit)
            if rr.isError():
                raise RuntimeError(f"{t.name}: {rr}")
            out[t.name] = from_words(t.type, rr.registers, word_order)
    return out


def write_tag(c, db, unit, word_order, name, value):
    row = next(r for r in modbus_map(db) if r["tag"].name == name)
    t = row["tag"]
    v = coerce(t.type, value)
    if t.is_bool:
        rr = c.write_coil(row["address"], v, device_id=unit)
    else:
        rr = c.write_registers(row["address"], to_words(t.type, v, word_order), device_id=unit)
    if rr.isError():
        raise RuntimeError(str(rr))


def main(argv=None):
    p = argparse.ArgumentParser(description="Test client Modbus")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=5020)
    p.add_argument("--serial", default=None)
    p.add_argument("--baud", type=int, default=9600)
    p.add_argument("--mode", choices=["tcp", "rtu", "ascii"], default=None)
    p.add_argument("--unit", type=int, default=1)
    p.add_argument("--word-order", choices=["big", "little"], default="big")
    p.add_argument("--table", choices=["holding", "input"], default="holding")
    p.add_argument("--tags", default=None)
    p.add_argument("action", nargs="?", default="read", choices=["read", "write"])
    p.add_argument("name", nargs="?")
    p.add_argument("value", nargs="?")
    args = p.parse_args(argv)
    args.mode = args.mode or ("rtu" if args.serial else "tcp")
    db = TagDB.load(args.tags)
    c = connect(args)
    try:
        if args.action == "write":
            write_tag(c, db, args.unit, args.word_order, args.name, args.value)
            print(f"OK tulis {args.name} = {args.value}")
        for k, v in read_all(c, db, args.unit, args.word_order, args.table).items():
            print(f"{k:<32} {v}")
    finally:
        c.close()


if __name__ == "__main__":
    main()
