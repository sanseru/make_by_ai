"""Test client IEC 60870-5-101 master (unbalanced, polling).

  python run.py iec101-client                         # via TCP 127.0.0.1:2405
  python run.py iec101-client --serial /dev/ttyUSB1 --baud 9600 --parity E
  python run.py iec101-client write Plant.Valve1.Open 0
"""
from __future__ import annotations

import argparse
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import serial  # noqa: E402

from common.addressing import iec_map  # noqa: E402
from common.tagdb import TagDB, coerce  # noqa: E402
from iec60870.iec101_codec import *  # noqa: E402,F401,F403
from iec60870.iec101_server import CMD_TYPE, add_params_args, params_from  # noqa: E402


class Master:
    def __init__(self, port, addr: int, p: Params, verbose=False):
        self.port = port
        self.addr = addr
        self.p = p
        self.fcb = True
        self.parser = FrameParser(p)
        self.verbose = verbose

    def _xfer(self, data: bytes, timeout=1.0) -> Frame:
        self.port.write(data)
        end = time.time() + timeout
        while time.time() < end:
            frames = self.parser.feed(self.port.read(256))
            if frames:
                return frames[0]
        raise TimeoutError("tidak ada balasan dari slave")

    def fixed(self, func, fcv=False):
        c = PRM | func
        if fcv:
            c |= FCV | (FCB if self.fcb else 0)
            self.fcb = not self.fcb
        return self._xfer(fixed_frame(c, self.addr, self.p))

    def send_asdu(self, asdu: Asdu):
        c = PRM | FCV | (FCB if self.fcb else 0) | F_USER_DATA_CONFIRM
        self.fcb = not self.fcb
        return self._xfer(variable_frame(c, self.addr, asdu.encode(self.p), self.p))

    def start(self):
        self.fixed(F_REQ_LINK_STATUS)
        self.fixed(F_RESET_LINK)
        self.fcb = True

    def poll_class1(self, max_frames=200):
        out = []
        for _ in range(max_frames):
            fr = self.fixed(F_REQ_CLASS1, fcv=True)
            if fr.asdu:
                a = Asdu.decode(fr.asdu, self.p)
                if self.verbose:
                    print("  <-", a)
                out.append(a)
            if fr.single_char or not fr.control & ACD:
                if not fr.asdu:
                    break
        return out


def main(argv=None):
    ap = argparse.ArgumentParser(description="Test client IEC 101 master")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=2405)
    ap.add_argument("--serial", default=None)
    ap.add_argument("--baud", type=int, default=9600)
    ap.add_argument("--parity", default="N")
    ap.add_argument("--tags", default=None)
    ap.add_argument("-v", "--verbose", action="store_true")
    add_params_args(ap)
    ap.add_argument("action", nargs="?", default="read", choices=["read", "write"])
    ap.add_argument("name", nargs="?")
    ap.add_argument("value", nargs="?")
    args = ap.parse_args(argv)
    p = params_from(args)
    url = args.serial or f"socket://{args.host}:{args.port}"
    port = serial.serial_for_url(url, baudrate=args.baud, parity=args.parity, timeout=0.05)
    db = TagDB.load(args.tags)
    rows = iec_map(db, "iec101")
    m = Master(port, args.link_addr, p, args.verbose)
    m.start()
    m.poll_class1()  # buang end-of-init & event lama

    if args.action == "write":
        r = next((r for r in rows if r["tag"].name == args.name), None)
        if r is None or "cmd_ioa" not in r:
            raise SystemExit(f"{args.name} tidak ada atau tidak writable")
        v = coerce(r["tag"].type, args.value)
        m.send_asdu(Asdu(CMD_TYPE[r["cmd_type"]], COT_ACT, args.ca, [(r["cmd_ioa"], v)]))
        for a in m.poll_class1():
            if a.type_id == CMD_TYPE[r["cmd_type"]]:
                print(f"command {r['cmd_type']} IOA {r['cmd_ioa']}: cot={a.cot} {'NEGATIF' if a.negative else 'OK'}")

    values = {}
    m.send_asdu(Asdu(C_IC_NA_1, COT_ACT, args.ca, [(0, 20)]))
    m.send_asdu(Asdu(C_CI_NA_1, COT_ACT, args.ca, [(0, 5)]))
    for a in m.poll_class1():
        if a.cot in (COT_INROGEN, COT_REQCOGEN, COT_SPONT):
            for ioa, v in a.objects:
                values[ioa] = v
    for r in rows:
        print(f"IOA {r['ioa']:>5} {r['tag'].name:<32} {values.get(r['ioa'])}")


if __name__ == "__main__":
    main()
