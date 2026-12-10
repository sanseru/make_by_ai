"""Emulator EtherNet/IP (CIP) server bergaya ControlLogix, berbasis cpppo.

  python run.py enip                       # TCP/UDP 44818
  python run.py enip --port 44818 --simple # mode perangkat sederhana tanpa routing (mis. MicroLogix)

Tag Logix = nama tag dengan titik diganti '_' (Plant.Tank1.Level -> Plant_Tank1_Level).
Tipe: BOOL, INT, UINT, DINT, UDINT, REAL, LREAL. Mendukung Read/Write Tag (+Fragmented),
Multiple Service Packet, ListIdentity, Forward Open (koneksi Class 3).
Client yang bisa dipakai: pycomm3, pylogix, cpppo client, Kepware/Ignition (driver Logix).
"""
from __future__ import annotations

import argparse
import logging
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from cpppo.server.enip import device  # noqa: E402
from cpppo.server.enip.main import main as enip_main  # noqa: E402

from common.addressing import CIP_TYPE, logix_name  # noqa: E402
from common.tagdb import TagDB  # noqa: E402


class TagAttribute(device.Attribute):
    """Atribut CIP yang nilainya dibaca/ditulis langsung ke TagDB bersama."""

    DB: TagDB = None
    BY_LOGIX = {}

    @property
    def value(self):
        tag = self.BY_LOGIX.get(self.name)
        if tag is None:
            return self.default
        if tag.type == "bool":
            return 1 if tag.value else 0
        return tag.value

    @value.setter
    def value(self, v):
        tag = self.BY_LOGIX.get(self.name)
        if tag is None:
            self.default = type(self.default)(v)
            return
        if not self.DB.write(tag.name, v, "enip"):
            raise ValueError(f"tag {self.name} read-only")
        print(f"[enip] client menulis {self.name} = {v}")


def main(argv=None):
    p = argparse.ArgumentParser(description="Emulator EtherNet/IP (Logix tag server)")
    p.add_argument("--host", default="0.0.0.0")
    p.add_argument("--port", type=int, default=44818)
    p.add_argument("--simple", action="store_true", help="perangkat CIP sederhana (tanpa route path)")
    p.add_argument("--tags", default=None)
    p.add_argument("-v", "--verbose", action="count", default=0)
    args = p.parse_args(argv)

    db = TagDB.load(args.tags)
    TagAttribute.DB = db
    TagAttribute.BY_LOGIX = {logix_name(t): t for t in db}
    tag_args = [f"{logix_name(t)}={CIP_TYPE[t.type]}" for t in db]
    db.start()
    print(f"[enip] EtherNet/IP server di {args.host}:{args.port} dengan {len(tag_args)} tag")
    cargs = ["--address", f"{args.host}:{args.port}", "--no-print", "--no-config"]
    if args.simple:
        cargs.append("--simple")
    cargs += ["-v"] * args.verbose
    if not args.verbose:
        logging.getLogger().setLevel(logging.WARNING)
    try:
        enip_main(argv=cargs + tag_args, attribute_class=TagAttribute)
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
