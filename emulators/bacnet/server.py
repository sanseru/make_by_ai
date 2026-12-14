"""Emulator perangkat BACnet/IP (B-ASC: controller dengan object AI/AV/BI/BO).

  python run.py bacnet                          # UDP 47808, device instance 1234
  python run.py bacnet --port 47809 --device-id 2001
  python run.py bacnet --network 5 --mac 7      # perangkat "di belakang router" (DNET 5, MAC 7)

Object dari tags.yaml (lihat `python run.py map`):
  bool read-only -> binary-input,  bool writable -> binary-output (commandable, priority array)
  numerik R      -> analog-input,  numerik W     -> analog-value  (commandable, priority array)

Layanan: Who-Is/I-Am, ReadProperty, ReadPropertyMultiple (termasuk ALL/REQUIRED/OPTIONAL),
WriteProperty (priority 1..16, NULL = relinquish), SubscribeCOV (confirmed/unconfirmed),
Time/UTC-TimeSynchronization (diterima), Register-Foreign-Device (di-ACK).
Segmentasi tidak didukung: respons yang melebihi max-APDU client dijawab Abort
segmentation-not-supported (client harus membaca array per index).
"""
from __future__ import annotations

import argparse
import asyncio
import os
import socket
import sys
import time
from typing import Any, Dict, List, Optional, Tuple

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from bacnet import codec as C  # noqa: E402
from bacnet.codec import BitString, Enumerated, ObjectId, Real, Unsigned  # noqa: E402
from common.addressing import bacnet_map  # noqa: E402
from common.tagdb import TagDB  # noqa: E402

TYPE_CODE = {"AI": 0, "AO": 1, "AV": 2, "BI": 3, "BO": 4, "BV": 5}
P = C.PROP
STATUS_OK = BitString((False, False, False, False))  # in-alarm, fault, overridden, out-of-service
SERVICES_SUPPORTED = {5, 12, 14, 15, 26, 32, 34, 36}
OBJECT_TYPES_SUPPORTED = {0, 1, 2, 3, 4, 5, 8}


class BacnetError(Exception):
    def __init__(self, error_class: int, code: int):
        super().__init__(f"class={error_class} code={code}")
        self.error_class, self.code = error_class, code


def bits(n: int, on: set) -> BitString:
    return BitString(tuple(i in on for i in range(n)))


# ---------------------------------------------------------------- object model
class BObject:
    def __init__(self, oid: ObjectId, name: str):
        self.oid, self.name = oid, name

    def required(self) -> List[int]:
        return [P["object-identifier"], P["object-name"], P["object-type"], P["property-list"]]

    def optional(self) -> List[int]:
        return []

    def read(self, prop: int) -> Any:
        if prop == P["object-identifier"]:
            return self.oid
        if prop == P["object-name"]:
            return self.name
        if prop == P["object-type"]:
            return Enumerated(self.oid.type)
        if prop == P["property-list"]:
            skip = {P["object-identifier"], P["object-name"], P["object-type"], P["property-list"]}
            return [Enumerated(p) for p in self.required() + self.optional() if p not in skip]
        raise BacnetError(C.EC_PROPERTY, C.E_UNKNOWN_PROPERTY)


class PointObject(BObject):
    """AI/AV/BI/BO yang terhubung ke satu tag di TagDB."""

    def __init__(self, oid: ObjectId, tag, db: TagDB, units: int):
        super().__init__(oid, tag.name)
        self.tag, self.db, self.units = tag, db, units
        self.binary = oid.type in (3, 4, 5)
        self.commandable = oid.type in (1, 2, 4, 5) and tag.writable
        self.priority: List[Any] = [None] * 16
        self.relinquish_default = self._native(tag.initial if tag.initial is not None else 0)
        self.cov_increment = 0.0 if tag.type in ("int16", "uint16", "int32", "uint32") and tag.is_counter else 0.1

    def _native(self, v: Any) -> Any:
        return Enumerated(1 if v else 0) if self.binary else Real(float(v))

    def present_value(self) -> Any:
        return self._native(self.db.get(self.tag.name))

    def required(self) -> List[int]:
        r = super().required() + [P["present-value"], P["status-flags"], P["event-state"], P["out-of-service"]]
        if self.binary:
            if self.oid.type == 4:
                r.append(P["polarity"])
        else:
            r.append(P["units"])
        if self.commandable:
            r += [P["priority-array"], P["relinquish-default"]]
        return r

    def optional(self) -> List[int]:
        o = [P["description"], P["reliability"]]
        o += [P["active-text"], P["inactive-text"]] if self.binary else [P["cov-increment"]]
        return o

    def read(self, prop: int) -> Any:
        t = self.tag
        if prop == P["present-value"]:
            return self.present_value()
        if prop == P["description"]:
            return t.description or t.name
        if prop == P["status-flags"]:
            return STATUS_OK
        if prop == P["event-state"]:
            return Enumerated(0)  # normal
        if prop == P["reliability"]:
            return Enumerated(0)  # no-fault-detected
        if prop == P["out-of-service"]:
            return False
        if prop == P["units"] and not self.binary:
            return Enumerated(self.units)
        if prop == P["cov-increment"] and not self.binary:
            return Real(self.cov_increment)
        if prop == P["polarity"] and self.oid.type == 4:
            return Enumerated(0)
        if prop == P["active-text"] and self.binary:
            return "ON"
        if prop == P["inactive-text"] and self.binary:
            return "OFF"
        if self.commandable and prop == P["priority-array"]:
            return list(self.priority)
        if self.commandable and prop == P["relinquish-default"]:
            return self.relinquish_default
        return super().read(prop)

    def write(self, prop: int, values: List[Any], index: Optional[int], priority: Optional[int]) -> None:
        if prop == P["cov-increment"] and not self.binary:
            if len(values) != 1 or not isinstance(values[0], (int, float)) or isinstance(values[0], bool):
                raise BacnetError(C.EC_PROPERTY, C.E_INVALID_DATA_TYPE)
            self.cov_increment = max(0.0, float(values[0]))
            return
        if prop == P["relinquish-default"] and self.commandable:
            self.relinquish_default = self._coerce(values)
            self._apply()
            return
        if prop != P["present-value"]:
            if prop in self.required() + self.optional():
                raise BacnetError(C.EC_PROPERTY, C.E_WRITE_ACCESS_DENIED)
            raise BacnetError(C.EC_PROPERTY, C.E_UNKNOWN_PROPERTY)
        if not self.commandable:
            # AI/BI: present-value hanya bisa ditulis saat out-of-service (tidak didukung di emulator)
            raise BacnetError(C.EC_PROPERTY, C.E_WRITE_ACCESS_DENIED)
        if index is not None:
            raise BacnetError(C.EC_PROPERTY, C.E_PROPERTY_IS_NOT_AN_ARRAY)
        prio = 16 if priority is None else priority
        if not 1 <= prio <= 16:
            raise BacnetError(C.EC_SERVICES, C.E_VALUE_OUT_OF_RANGE)
        self.priority[prio - 1] = None if values == [None] else self._coerce(values)
        self._apply()

    def _coerce(self, values: List[Any]) -> Any:
        if len(values) != 1:
            raise BacnetError(C.EC_PROPERTY, C.E_INVALID_DATA_TYPE)
        v = values[0]
        if self.binary:
            if isinstance(v, (bool, int)) and int(v) in (0, 1):
                return Enumerated(int(v))
            raise BacnetError(C.EC_PROPERTY, C.E_INVALID_DATA_TYPE if not isinstance(v, int) else C.E_VALUE_OUT_OF_RANGE)
        if isinstance(v, bool) or not isinstance(v, (int, float)):
            raise BacnetError(C.EC_PROPERTY, C.E_INVALID_DATA_TYPE)
        return Real(float(v))

    def _apply(self) -> None:
        active = next((v for v in self.priority if v is not None), self.relinquish_default)
        self.db.write(self.tag.name, bool(active) if self.binary else float(active), "bacnet")


class DeviceObject(BObject):
    def __init__(self, instance: int, name: str, args, objects: List[BObject]):
        super().__init__(ObjectId(8, instance), name)
        self.args, self.objects = args, objects
        self.utc_offset = 0

    def required(self) -> List[int]:
        return super().required() + [P[n] for n in (
            "system-status", "vendor-name", "vendor-identifier", "model-name", "firmware-revision",
            "application-software-version", "protocol-version", "protocol-revision", "protocol-services-supported",
            "protocol-object-types-supported", "object-list", "max-apdu-length-accepted", "segmentation-supported",
            "apdu-timeout", "number-of-apdu-retries", "device-address-binding", "database-revision")]

    def optional(self) -> List[int]:
        return [P["description"], P["local-date"], P["local-time"]]

    def read(self, prop: int) -> Any:
        a = self.args
        lt = time.localtime()
        table = {
            P["system-status"]: Enumerated(0),  # operational
            P["vendor-name"]: a.vendor_name,
            P["vendor-identifier"]: Unsigned(a.vendor_id),
            P["model-name"]: "OT-Emulator BACnet/IP",
            P["firmware-revision"]: "1.0",
            P["application-software-version"]: "make_by_ai emulators",
            P["protocol-version"]: Unsigned(1),
            P["protocol-revision"]: Unsigned(14),
            P["protocol-services-supported"]: bits(44, SERVICES_SUPPORTED),
            P["protocol-object-types-supported"]: bits(63, OBJECT_TYPES_SUPPORTED),
            P["object-list"]: [o.oid for o in self.objects],
            P["max-apdu-length-accepted"]: Unsigned(a.max_apdu),
            P["segmentation-supported"]: Enumerated(3),  # no-segmentation
            P["apdu-timeout"]: Unsigned(3000),
            P["number-of-apdu-retries"]: Unsigned(3),
            P["device-address-binding"]: [],
            P["database-revision"]: Unsigned(1),
            P["description"]: "Emulator BACnet/IP dari common/tags.yaml",
            P["local-date"]: C.Date(lt.tm_year, lt.tm_mon, lt.tm_mday, lt.tm_wday + 1),
            P["local-time"]: C.Time(lt.tm_hour, lt.tm_min, lt.tm_sec, 0),
        }
        if prop in table:
            return table[prop]
        return super().read(prop)

    def write(self, prop, values, index, priority):
        if prop in self.required() + self.optional():
            raise BacnetError(C.EC_PROPERTY, C.E_WRITE_ACCESS_DENIED)
        raise BacnetError(C.EC_PROPERTY, C.E_UNKNOWN_PROPERTY)


ARRAYS = {P["priority-array"], P["object-list"], P["property-list"]}


def read_value(obj: BObject, prop: int, index: Optional[int]) -> List[Any]:
    """-> list nilai aplikasi untuk satu property (array: semua elemen atau satu index)."""
    v = obj.read(prop)
    if isinstance(v, list) and (prop in ARRAYS):
        if index is None:
            return v
        if index == 0:
            return [Unsigned(len(v))]
        if 1 <= index <= len(v):
            return [v[index - 1]]
        raise BacnetError(C.EC_PROPERTY, C.E_INVALID_ARRAY_INDEX)
    if index is not None:
        raise BacnetError(C.EC_PROPERTY, C.E_PROPERTY_IS_NOT_AN_ARRAY)
    return v if isinstance(v, list) else [v]


# ---------------------------------------------------------------- device
class Device:
    def __init__(self, db: TagDB, args):
        self.db, self.args = db, args
        self.points: List[PointObject] = []
        for row in bacnet_map(db):
            oid = ObjectId(TYPE_CODE[row["type"]], row["instance"])
            self.points.append(PointObject(oid, row["tag"], db, row["units"]))
        self.objects: List[BObject] = []
        self.device = DeviceObject(args.device_id, args.device_name, args, self.objects)
        self.objects.extend([self.device, *self.points])
        self.by_oid: Dict[ObjectId, BObject] = {o.oid: o for o in self.objects}
        self.by_tag = {p.tag.name: p for p in self.points}

    def lookup(self, oid: ObjectId) -> BObject:
        # instance 4194303 di device = "device ini" (wildcard, klausul 12.11.1)
        if oid.type == 8 and oid.instance == 0x3FFFFF:
            return self.device
        obj = self.by_oid.get(oid)
        if obj is None:
            raise BacnetError(C.EC_OBJECT, C.E_UNKNOWN_OBJECT)
        return obj

    # ----------------------------------------------------- services
    def read_property(self, data: bytes) -> bytes:
        r = C.Reader(data)
        oid = r.ctx_objid(0)
        prop = r.ctx_unsigned(1)
        idx = r.opt_ctx_unsigned(2)
        obj = self.lookup(oid)
        values = read_value(obj, prop, idx)
        out = C.ctx_objid(0, obj.oid) + C.ctx_enum(1, prop)
        if idx is not None:
            out += C.ctx_unsigned(2, idx)
        return out + C.open_tag(3) + b"".join(C.encode_app(v) for v in values) + C.close_tag(3)

    def read_property_multiple(self, data: bytes) -> bytes:
        r = C.Reader(data)
        out = bytearray()
        if r.eof():
            raise C.DecodeError("RPM kosong")
        while not r.eof():
            oid = r.ctx_objid(0)
            r.expect_opening(1)
            specs = []
            while not r.is_closing(1):
                specs.append((r.ctx_unsigned(0), r.opt_ctx_unsigned(1)))
            r.expect_closing(1)
            try:
                obj = self.lookup(oid)
                real_oid = obj.oid
            except BacnetError as e:
                obj, real_oid = None, oid
                err = e
            out += C.ctx_objid(0, real_oid) + C.open_tag(1)
            for prop, idx in specs:
                if obj is not None and prop in (P["all"], P["required"], P["optional"]):
                    props = (obj.required() + obj.optional() if prop == P["all"]
                             else obj.required() if prop == P["required"] else obj.optional())
                    props = [p for p in props if not (prop == P["all"] and p == P["property-list"])]
                    expanded = [(p, None) for p in props]
                else:
                    expanded = [(prop, idx)]
                for p, i in expanded:
                    out += C.ctx_enum(2, p)
                    if i is not None:
                        out += C.ctx_unsigned(3, i)
                    try:
                        if obj is None:
                            raise err
                        vals = read_value(obj, p, i)
                        out += C.open_tag(4) + b"".join(C.encode_app(v) for v in vals) + C.close_tag(4)
                    except BacnetError as e:
                        out += C.open_tag(5) + C.encode_app(Enumerated(e.error_class)) + C.encode_app(Enumerated(e.code)) + C.close_tag(5)
            out += C.close_tag(1)
        return bytes(out)

    def write_property(self, data: bytes) -> None:
        r = C.Reader(data)
        oid = r.ctx_objid(0)
        prop = r.ctx_unsigned(1)
        idx = r.opt_ctx_unsigned(2)
        r.expect_opening(3)
        values = r.values_until_closing(3)
        prio = r.opt_ctx_unsigned(4)
        obj = self.lookup(oid)
        obj.write(prop, values, idx, prio)
        print(f"[bacnet] WriteProperty {obj.oid} {C.PROP_NAMES.get(prop, prop)} = {values!r} prio={prio}")


# ---------------------------------------------------------------- COV
class CovSub:
    def __init__(self, addr, npdu_src, pid, oid, confirmed, lifetime):
        self.addr, self.npdu_src, self.pid, self.oid = addr, npdu_src, pid, oid
        self.confirmed = confirmed
        self.expires = time.time() + lifetime if lifetime else None
        self.last: Any = None


# ---------------------------------------------------------------- UDP endpoint
class BacnetProtocol(asyncio.DatagramProtocol):
    def __init__(self, dev: Device, args):
        self.dev, self.args = dev, args
        self.transport: Optional[asyncio.DatagramTransport] = None
        self.subs: Dict[Tuple, CovSub] = {}
        self.invoke = 0
        self.loop = asyncio.get_running_loop()
        dev.db.subscribe(lambda tag, value, src: self.loop.call_soon_threadsafe(self._on_change, tag.name))

    def connection_made(self, transport):
        self.transport = transport
        sock = transport.get_extra_info("socket")
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)

    # -- kirim
    def _npdu_for(self, src: Optional[Tuple[int, bytes]], expecting_reply=False) -> bytes:
        n = C.Npdu(expecting_reply=expecting_reply)
        if src is not None:  # balasan ke perangkat di network lain (via router)
            n.dnet, n.dadr = src
        if self.args.network:
            n.snet, n.sadr = self.args.network, bytes([self.args.mac])
        return C.npdu_encode(n)

    def send(self, addr, apdu: bytes, src=None, broadcast=False, expecting_reply=False):
        frame = C.bvlc_wrap(C.BVLC_ORIGINAL_BROADCAST if broadcast else C.BVLC_ORIGINAL_UNICAST,
                            self._npdu_for(src, expecting_reply) + apdu)
        self.transport.sendto(frame, addr)

    # -- terima
    def datagram_received(self, data: bytes, addr):
        try:
            func, payload, fwd = C.bvlc_unwrap(data)
        except C.DecodeError:
            return
        if func == C.BVLC_REGISTER_FOREIGN_DEVICE:
            self.transport.sendto(C.bvlc_wrap(C.BVLC_RESULT, b"\x00\x00"), addr)
            return
        if func not in (C.BVLC_ORIGINAL_UNICAST, C.BVLC_ORIGINAL_BROADCAST, C.BVLC_FORWARDED_NPDU,
                        C.BVLC_DISTRIBUTE_BROADCAST):
            return
        reply_to = fwd or addr
        try:
            npdu, apdu_bytes = C.npdu_decode(payload)
        except (C.DecodeError, IndexError):
            return
        if npdu.network_message is not None:
            return
        # alamat tujuan: lokal, broadcast global, atau network virtual kita
        if self.args.network:
            if npdu.dnet not in (self.args.network, 0xFFFF):
                return
            if npdu.dnet == self.args.network and npdu.dadr not in (b"", bytes([self.args.mac])):
                return
        elif npdu.dnet not in (None, 0xFFFF):
            return
        src = (npdu.snet, npdu.sadr) if npdu.snet is not None else None
        try:
            apdu = C.apdu_decode(apdu_bytes)
        except (C.DecodeError, IndexError):
            return
        if apdu.type == C.PDU_UNCONFIRMED:
            self._unconfirmed(apdu, reply_to, src)
        elif apdu.type == C.PDU_CONFIRMED:
            self._confirmed(apdu, reply_to, src)

    def _unconfirmed(self, apdu: C.Apdu, addr, src):
        if apdu.service == C.USVC_WHO_IS:
            r = C.Reader(apdu.data)
            lo = r.opt_ctx_unsigned(0)
            hi = r.opt_ctx_unsigned(1)
            inst = self.args.device_id
            if lo is not None and hi is not None and not lo <= inst <= hi:
                return
            body = C.encode_i_am(inst, self.args.max_apdu, 3, self.args.vendor_id)
            self.send(addr, C.unconfirmed_request(C.USVC_I_AM, body), src)
            print(f"[bacnet] Who-Is dari {addr} -> I-Am device {inst}")

    def _confirmed(self, apdu: C.Apdu, addr, src):
        inv, svc = apdu.invoke_id, apdu.service
        if apdu.segmented:
            self.send(addr, C.abort_pdu(inv, C.ABORT_SEGMENTATION_NOT_SUPPORTED), src)
            return
        dev = self.dev
        try:
            if svc == C.SVC_READ_PROPERTY:
                resp = C.complex_ack(inv, svc, dev.read_property(apdu.data))
            elif svc == C.SVC_READ_PROPERTY_MULTIPLE:
                resp = C.complex_ack(inv, svc, dev.read_property_multiple(apdu.data))
            elif svc == C.SVC_WRITE_PROPERTY:
                dev.write_property(apdu.data)
                resp = C.simple_ack(inv, svc)
            elif svc == C.SVC_SUBSCRIBE_COV:
                self._subscribe_cov(apdu.data, addr, src)
                resp = C.simple_ack(inv, svc)
            else:
                resp = C.reject_pdu(inv, C.REJECT_UNRECOGNIZED_SERVICE)
        except BacnetError as e:
            resp = C.error_pdu(inv, svc, e.error_class, e.code)
        except (C.DecodeError, IndexError, ValueError):
            resp = C.reject_pdu(inv, C.REJECT_INVALID_TAG)
        limit = min(apdu.max_apdu, self.args.max_apdu)
        if len(resp) > limit:
            resp = C.abort_pdu(inv, C.ABORT_SEGMENTATION_NOT_SUPPORTED)
        self.send(addr, resp, src)
        if svc == C.SVC_SUBSCRIBE_COV and resp[0] == 0x20:
            self._notify_initial()

    # -- COV
    def _subscribe_cov(self, data, addr, src):
        r = C.Reader(data)
        pid = r.ctx_unsigned(0)
        oid = r.ctx_objid(1)
        confirmed = r.ctx_bool(2) if r.is_context(2) else None
        lifetime = r.opt_ctx_unsigned(3)
        obj = self.dev.lookup(oid)
        if not isinstance(obj, PointObject):
            raise BacnetError(C.EC_OBJECT, 46)  # optional-functionality-not-supported
        key = (addr, src, pid, oid)
        if confirmed is None and lifetime is None:
            self.subs.pop(key, None)
            print(f"[bacnet] COV cancel {oid} dari {addr}")
            return
        self.subs[key] = CovSub(addr, src, pid, oid, bool(confirmed), lifetime or 0)
        print(f"[bacnet] SubscribeCOV {oid} dari {addr} pid={pid} lifetime={lifetime}")
        self._pending_initial = key

    def _notify_initial(self):
        key = getattr(self, "_pending_initial", None)
        self._pending_initial = None
        if key in self.subs:
            self._notify(self.subs[key], force=True)

    def _on_change(self, tag_name: str):
        obj = self.dev.by_tag.get(tag_name)
        if obj is None:
            return
        now = time.time()
        for key, sub in list(self.subs.items()):
            if sub.expires and sub.expires < now:
                del self.subs[key]
                continue
            if sub.oid == obj.oid:
                self._notify(sub)

    def _notify(self, sub: CovSub, force=False):
        obj = self.dev.by_oid[sub.oid]
        pv = obj.present_value()
        if not force and sub.last is not None:
            if isinstance(pv, Real) and abs(float(pv) - float(sub.last)) < obj.cov_increment:
                return
            if not isinstance(pv, Real) and pv == sub.last:
                return
        sub.last = pv
        remaining = max(0, int(sub.expires - time.time())) if sub.expires else 0
        body = (C.ctx_unsigned(0, sub.pid) + C.ctx_objid(1, self.dev.device.oid) + C.ctx_objid(2, sub.oid)
                + C.ctx_unsigned(3, remaining) + C.open_tag(4)
                + C.ctx_enum(0, P["present-value"]) + C.open_tag(2) + C.encode_app(pv) + C.close_tag(2)
                + C.ctx_enum(0, P["status-flags"]) + C.open_tag(2) + C.encode_app(STATUS_OK) + C.close_tag(2)
                + C.close_tag(4))
        if sub.confirmed:
            self.invoke = (self.invoke + 1) & 0xFF
            apdu = C.confirmed_request(self.invoke, C.SVC_CONFIRMED_COV_NOTIFICATION, body)
            self.send(sub.addr, apdu, sub.npdu_src, expecting_reply=True)
        else:
            self.send(sub.addr, C.unconfirmed_request(C.USVC_COV_NOTIFICATION, body), sub.npdu_src)


def main(argv=None):
    p = argparse.ArgumentParser(description="Emulator BACnet/IP")
    p.add_argument("--host", default="0.0.0.0")
    p.add_argument("--port", type=int, default=47808, help="UDP port (BACnet standar 47808 = 0xBAC0)")
    p.add_argument("--device-id", type=int, default=1234, help="device object instance (0..4194302)")
    p.add_argument("--device-name", default="OT-Emulator")
    p.add_argument("--vendor-id", type=int, default=999, help="vendor-identifier yang dilaporkan")
    p.add_argument("--vendor-name", default="make_by_ai")
    p.add_argument("--max-apdu", type=int, default=1476, choices=C.MAX_APDU_CODES)
    p.add_argument("--network", type=int, default=0,
                   help="simulasikan perangkat di belakang router: network number (DNET) 1..65534")
    p.add_argument("--mac", type=int, default=1, help="MAC address 1 byte di network virtual (--network)")
    p.add_argument("--tags", default=None)
    args = p.parse_args(argv)
    if not 0 <= args.device_id <= 4194302:
        raise SystemExit("--device-id harus 0..4194302")
    db = TagDB.load(args.tags)
    dev = Device(db, args)
    db.start()

    async def run():
        loop = asyncio.get_running_loop()
        await loop.create_datagram_endpoint(lambda: BacnetProtocol(dev, args), local_addr=(args.host, args.port),
                                            allow_broadcast=True)
        where = f" network {args.network} mac {args.mac}" if args.network else ""
        print(f"[bacnet] device {args.device_id} '{args.device_name}' listen UDP {args.host}:{args.port}{where}, "
              f"{len(dev.points)} object")
        await asyncio.Event().wait()

    try:
        asyncio.run(run())
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
