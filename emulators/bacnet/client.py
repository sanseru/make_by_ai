"""Test client BACnet/IP (implementasi sendiri, memakai bacnet/codec.py).

  python run.py bacnet-client                                  # Who-Is lalu baca semua tag (RPM)
  python run.py bacnet-client whois                            # broadcast Who-Is, tampilkan I-Am
  python run.py bacnet-client write Plant.Tank1.LevelSetpoint 55 --priority 8
  python run.py bacnet-client relinquish Plant.Tank1.LevelSetpoint --priority 8
  python run.py bacnet-client read AV:1 priority-array
  python run.py bacnet-client cov Plant.Tank1.Level --seconds 5
"""
from __future__ import annotations

import argparse
import os
import socket
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from bacnet import codec as C  # noqa: E402
from bacnet.codec import ObjectId  # noqa: E402
from common.addressing import bacnet_map  # noqa: E402
from common.tagdb import TagDB  # noqa: E402

TYPE_CODE = {"AI": 0, "AO": 1, "AV": 2, "BI": 3, "BO": 4, "BV": 5}


class BacnetError(Exception):
    pass


class Client:
    def __init__(self, host, port, timeout=2.0, dnet=None, dadr=None):
        self.addr = (host, port)
        self.s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        self.s.bind(("0.0.0.0", 0))
        self.s.settimeout(timeout)
        self.invoke = 0
        self.dnet, self.dadr = dnet, dadr

    def _npdu(self, expecting_reply):
        n = C.Npdu(expecting_reply=expecting_reply)
        if self.dnet is not None:
            n.dnet, n.dadr = self.dnet, self.dadr
        return C.npdu_encode(n)

    def _recv(self):
        data, src = self.s.recvfrom(2048)
        _, payload, _ = C.bvlc_unwrap(data)
        npdu, apdu = C.npdu_decode(payload)
        return C.apdu_decode(apdu), src

    def who_is(self, low=None, high=None, wait=1.5, broadcast_addr=None):
        apdu = C.unconfirmed_request(C.USVC_WHO_IS, C.encode_who_is(low, high))
        n = C.Npdu()
        if self.dnet is not None:
            n.dnet, n.dadr = self.dnet, b""
        target = broadcast_addr or self.addr
        func = C.BVLC_ORIGINAL_BROADCAST if broadcast_addr else C.BVLC_ORIGINAL_UNICAST
        self.s.sendto(C.bvlc_wrap(func, C.npdu_encode(n) + apdu), target)
        found = []
        end = time.time() + wait
        while time.time() < end:
            self.s.settimeout(max(0.05, end - time.time()))
            try:
                a, src = self._recv()
            except (socket.timeout, C.DecodeError):
                continue
            if a.type == C.PDU_UNCONFIRMED and a.service == C.USVC_I_AM:
                info = C.decode_i_am(a.data)
                info["address"] = f"{src[0]}:{src[1]}"
                found.append(info)
        self.s.settimeout(2.0)
        return found

    def request(self, service, data):
        self.invoke = (self.invoke + 1) & 0xFF
        frame = C.bvlc_wrap(C.BVLC_ORIGINAL_UNICAST, self._npdu(True) + C.confirmed_request(self.invoke, service, data))
        for _ in range(3):
            self.s.sendto(frame, self.addr)
            end = time.time() + 2
            while time.time() < end:
                try:
                    a, _ = self._recv()
                except socket.timeout:
                    break
                if a.type == C.PDU_UNCONFIRMED or a.invoke_id != self.invoke:
                    continue
                if a.type in (C.PDU_SIMPLE_ACK, C.PDU_COMPLEX_ACK):
                    return a.data
                if a.type == C.PDU_ERROR:
                    raise BacnetError(f"Error class={a.error[0]} code={a.error[1]}")
                if a.type == C.PDU_REJECT:
                    raise BacnetError(f"Reject reason={a.reason}")
                if a.type == C.PDU_ABORT:
                    raise BacnetError(f"Abort reason={a.reason}")
        raise TimeoutError("tidak ada respons")

    def read(self, oid, prop, index=None):
        _, _, _, vals = C.decode_read_property_ack(self.request(C.SVC_READ_PROPERTY, C.encode_read_property(oid, prop, index)))
        return vals

    def rpm(self, reqs):
        return C.decode_rpm_ack(self.request(C.SVC_READ_PROPERTY_MULTIPLE, C.encode_rpm(reqs)))

    def write(self, oid, prop, values, priority=None, index=None):
        self.request(C.SVC_WRITE_PROPERTY, C.encode_write_property(oid, prop, values, index, priority))


def fmt(v):
    if isinstance(v, C.Real):
        return f"{float(v):.6g}"
    if isinstance(v, list):
        return "[" + ", ".join(fmt(x) for x in v) + "]"
    return str(v)


def main(argv=None):
    p = argparse.ArgumentParser(description="Client uji BACnet/IP")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=47808)
    p.add_argument("--device-id", type=int, default=None, help="kosong = cari lewat Who-Is")
    p.add_argument("--dnet", type=int, default=None, help="network tujuan (perangkat di belakang router)")
    p.add_argument("--dadr", type=int, default=None, help="MAC tujuan di network itu (1 byte)")
    p.add_argument("--priority", type=int, default=None)
    p.add_argument("--seconds", type=float, default=5)
    p.add_argument("--tags", default=None)
    p.add_argument("cmd", nargs="*")
    a = p.parse_args(argv)
    cli = Client(a.host, a.port, dnet=a.dnet, dadr=bytes([a.dadr]) if a.dadr is not None else None)
    db = TagDB.load(a.tags)
    rows = {r["tag"].name: r for r in bacnet_map(db)}
    oid_of = {n: ObjectId(TYPE_CODE[r["type"]], r["instance"]) for n, r in rows.items()}
    cmd = a.cmd[0] if a.cmd else "read-all"

    if cmd == "whois":
        for d in cli.who_is():
            print(f"I-Am device {d['device']} di {d['address']} max-apdu {d['max_apdu']} "
                  f"segmentation {d['segmentation']} vendor {d['vendor']}")
        return

    dev = a.device_id
    if dev is None:
        found = cli.who_is(wait=1.0)
        if not found:
            raise SystemExit("tidak ada I-Am")
        dev = found[0]["device"]
    dev_oid = ObjectId(8, dev)
    name = cli.read(dev_oid, C.PROP["object-name"])[0]
    print(f"device {dev} '{name}'")

    if cmd in ("write", "relinquish"):
        tag = a.cmd[1]
        oid = oid_of[tag]
        if cmd == "write":
            raw = a.cmd[2]
            val = C.Enumerated(1 if raw.lower() in ("1", "true", "on", "active") else 0) if oid.type in (3, 4, 5) \
                else C.Real(float(raw))
        else:
            val = None
        cli.write(oid, C.PROP["present-value"], [val], priority=a.priority)
        print(f"tulis {tag} ({oid}) = {val} prio={a.priority} OK")
        time.sleep(0.2)
        pv = cli.read(oid, C.PROP["present-value"])[0]
        print(f"{tag} {fmt(pv)}")
        return

    if cmd == "read":
        oid = C.parse_object(a.cmd[1])
        prop_txt = a.cmd[2] if len(a.cmd) > 2 else "present-value"
        prop = C.PROP.get(prop_txt, None)
        prop = int(prop_txt) if prop is None else prop
        print(f"{oid} {prop_txt} = {fmt(cli.read(oid, prop))}")
        return

    if cmd == "cov":
        tag = a.cmd[1]
        oid = oid_of[tag]
        body = C.ctx_unsigned(0, 7) + C.ctx_objid(1, oid) + C.ctx_bool(2, False) + C.ctx_unsigned(3, 60)
        cli.request(C.SVC_SUBSCRIBE_COV, body)
        print(f"SubscribeCOV {tag} OK")
        end = time.time() + a.seconds
        n = 0
        while time.time() < end:
            try:
                ap, _ = cli._recv()
            except socket.timeout:
                continue
            if ap.type == C.PDU_UNCONFIRMED and ap.service == C.USVC_COV_NOTIFICATION:
                r = C.Reader(ap.data)
                r.ctx_unsigned(0), r.ctx_objid(1), r.ctx_objid(2), r.ctx_unsigned(3)
                r.expect_opening(4)
                prop = r.ctx_unsigned(0)
                r.expect_opening(2)
                v = r.values_until_closing(2)
                n += 1
                print(f"COV {tag} {C.PROP_NAMES.get(prop)} {fmt(v[0])}")
        cli.request(C.SVC_SUBSCRIBE_COV, C.ctx_unsigned(0, 7) + C.ctx_objid(1, oid))
        print(f"{n} notifikasi COV")
        return

    # read-all: satu RPM untuk semua object (present-value + units/status)
    names = list(oid_of)
    res = cli.rpm([(oid_of[n], [(C.PROP["present-value"], None)]) for n in names])
    by_oid = {o: v for o, _, _, v in res}
    for n in names:
        v = by_oid.get(oid_of[n])
        print(f"{oid_of[n]!s:<22} {n:<32} {fmt(v[0]) if isinstance(v, list) else v}")
    _ = rows


if __name__ == "__main__":
    main()
