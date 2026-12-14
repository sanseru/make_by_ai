"""Encoder/decoder BACnet/IP (ASHRAE 135 Annex J + klausul 20) tanpa library luar.

Lapisan:
  BVLC  : 0x81, function, length(2)          -> bvlc_wrap / bvlc_unwrap
  NPDU  : version 1, control, [DNET/SNET]    -> npdu_encode / npdu_decode
  APDU  : confirmed / unconfirmed / ack / error / reject / abort
  Tag   : application tag (Null..ObjectIdentifier) dan context tag (klausul 20.2)

Nilai aplikasi direpresentasikan sebagai objek Python biasa:
  None (Null), bool, Unsigned(int), int (Signed), Real(float), float (Double),
  bytes (OctetString), str (CharacterString UTF-8), BitString, Enumerated,
  Date, Time, ObjectId.
"""
from __future__ import annotations

import struct
from dataclasses import dataclass, field
from typing import Any, List, Optional, Tuple

# ---------------------------------------------------------------- konstanta
BVLC_TYPE = 0x81
BVLC_RESULT = 0x00
BVLC_FORWARDED_NPDU = 0x04
BVLC_REGISTER_FOREIGN_DEVICE = 0x05
BVLC_DISTRIBUTE_BROADCAST = 0x09
BVLC_ORIGINAL_UNICAST = 0x0A
BVLC_ORIGINAL_BROADCAST = 0x0B

PDU_CONFIRMED, PDU_UNCONFIRMED, PDU_SIMPLE_ACK, PDU_COMPLEX_ACK = 0, 1, 2, 3
PDU_SEGMENT_ACK, PDU_ERROR, PDU_REJECT, PDU_ABORT = 4, 5, 6, 7

# service choice
SVC_SUBSCRIBE_COV, SVC_READ_PROPERTY, SVC_READ_PROPERTY_MULTIPLE = 5, 12, 14
SVC_WRITE_PROPERTY, SVC_WRITE_PROPERTY_MULTIPLE = 15, 16
USVC_I_AM, USVC_I_HAVE, USVC_COV_NOTIFICATION = 0, 1, 2
USVC_TIME_SYNC, USVC_WHO_HAS, USVC_WHO_IS, USVC_UTC_TIME_SYNC = 6, 7, 8, 9
SVC_CONFIRMED_COV_NOTIFICATION = 1

OBJECT_TYPES = {
    "analog-input": 0, "analog-output": 1, "analog-value": 2,
    "binary-input": 3, "binary-output": 4, "binary-value": 5,
    "device": 8, "multi-state-input": 13, "multi-state-output": 14, "multi-state-value": 19,
}
OBJECT_TYPE_NAMES = {v: k for k, v in OBJECT_TYPES.items()}
SHORT_TYPES = {"AI": 0, "AO": 1, "AV": 2, "BI": 3, "BO": 4, "BV": 5, "DEV": 8, "MSI": 13, "MSO": 14, "MSV": 19}

PROP = {
    "active-text": 4, "apdu-timeout": 11, "application-software-version": 12, "cov-increment": 22,
    "description": 28, "device-address-binding": 30, "event-state": 36, "firmware-revision": 44,
    "inactive-text": 46, "local-date": 56, "local-time": 57, "max-apdu-length-accepted": 62,
    "model-name": 70, "number-of-apdu-retries": 73, "object-identifier": 75, "object-list": 76,
    "object-name": 77, "object-type": 79, "out-of-service": 81, "polarity": 84, "present-value": 85,
    "priority-array": 87, "protocol-object-types-supported": 96, "protocol-services-supported": 97,
    "protocol-version": 98, "reliability": 103, "relinquish-default": 104, "segmentation-supported": 107,
    "status-flags": 111, "system-status": 112, "units": 117, "vendor-identifier": 120, "vendor-name": 121,
    "protocol-revision": 139, "database-revision": 155, "property-list": 371,
    "all": 8, "optional": 80, "required": 105,
}
PROP_NAMES = {v: k for k, v in PROP.items()}

# error class / code (klausul 18 & 21)
EC_DEVICE, EC_OBJECT, EC_PROPERTY, EC_RESOURCES, EC_SECURITY, EC_SERVICES = 0, 1, 2, 3, 4, 5
E_OTHER, E_INVALID_DATA_TYPE, E_SERVICE_REQUEST_DENIED = 0, 9, 29
E_UNKNOWN_OBJECT, E_UNKNOWN_PROPERTY, E_VALUE_OUT_OF_RANGE = 31, 32, 37
E_WRITE_ACCESS_DENIED, E_INVALID_ARRAY_INDEX, E_PROPERTY_IS_NOT_AN_ARRAY = 40, 42, 50
REJECT_OTHER, REJECT_INVALID_TAG, REJECT_MISSING_PARAMETER, REJECT_UNRECOGNIZED_SERVICE = 0, 4, 5, 9
ABORT_OTHER, ABORT_BUFFER_OVERFLOW, ABORT_SEGMENTATION_NOT_SUPPORTED = 0, 1, 4

MAX_APDU_CODES = [50, 128, 206, 480, 1024, 1476]


def max_apdu_code(n: int) -> int:
    code = 0
    for i, v in enumerate(MAX_APDU_CODES):
        if n >= v:
            code = i
    return code


# ---------------------------------------------------------------- tipe nilai
class Unsigned(int):
    pass


class Enumerated(int):
    pass


class Real(float):
    """Real 32-bit (application tag 4). float biasa = Double (tag 5)."""


@dataclass(frozen=True)
class ObjectId:
    type: int
    instance: int

    def __str__(self):
        return f"{OBJECT_TYPE_NAMES.get(self.type, self.type)}:{self.instance}"


@dataclass(frozen=True)
class BitString:
    bits: Tuple[bool, ...]


@dataclass(frozen=True)
class Date:
    year: int
    month: int
    day: int
    dow: int


@dataclass(frozen=True)
class Time:
    hour: int
    minute: int
    second: int
    hundredths: int


class DecodeError(Exception):
    pass


# ---------------------------------------------------------------- tag primitif
def _tag(number: int, context: bool, length: int) -> bytes:
    first = 0x08 if context else 0x00
    ext = b""
    if number <= 14:
        first |= number << 4
    else:
        first |= 0xF0
        ext = bytes([number])
    if length <= 4:
        return bytes([first | length]) + ext
    first |= 5
    if length <= 253:
        return bytes([first]) + ext + bytes([length])
    if length <= 65535:
        return bytes([first]) + ext + bytes([254]) + struct.pack(">H", length)
    return bytes([first]) + ext + bytes([255]) + struct.pack(">I", length)


def _uint_bytes(v: int) -> bytes:
    if v < 0:
        raise ValueError("unsigned negatif")
    n = max(1, (v.bit_length() + 7) // 8)
    return v.to_bytes(n, "big")


def _sint_bytes(v: int) -> bytes:
    for n in (1, 2, 3, 4, 8):
        lo, hi = -(1 << (8 * n - 1)), (1 << (8 * n - 1)) - 1
        if lo <= v <= hi:
            return v.to_bytes(n, "big", signed=True)
    raise ValueError("signed terlalu besar")


def _open_close(n: int, lvt: int) -> bytes:
    if n <= 14:
        return bytes([(n << 4) | 0x08 | lvt])
    return bytes([0xF8 | lvt, n])


def open_tag(n: int) -> bytes:
    return _open_close(n, 6)


def close_tag(n: int) -> bytes:
    return _open_close(n, 7)


def ctx_unsigned(n: int, v: int) -> bytes:
    b = _uint_bytes(int(v))
    return _tag(n, True, len(b)) + b


def ctx_enum(n: int, v: int) -> bytes:
    return ctx_unsigned(n, v)


def ctx_bool(n: int, v: bool) -> bytes:
    return _tag(n, True, 1) + bytes([1 if v else 0])


def ctx_objid(n: int, oid: ObjectId) -> bytes:
    return _tag(n, True, 4) + struct.pack(">I", (oid.type << 22) | (oid.instance & 0x3FFFFF))


def encode_app(v: Any) -> bytes:
    """Satu nilai Python -> application-tagged bytes."""
    if v is None:
        return b"\x00"
    if isinstance(v, bool):
        return bytes([0x10 | (1 if v else 0)])
    if isinstance(v, Enumerated):
        b = _uint_bytes(int(v))
        return _tag(9, False, len(b)) + b
    if isinstance(v, Unsigned):
        b = _uint_bytes(int(v))
        return _tag(2, False, len(b)) + b
    if isinstance(v, int):
        b = _sint_bytes(v)
        return _tag(3, False, len(b)) + b
    if isinstance(v, Real):
        return _tag(4, False, 4) + struct.pack(">f", v)
    if isinstance(v, float):
        return _tag(5, False, 8) + struct.pack(">d", v)
    if isinstance(v, (bytes, bytearray)):
        return _tag(6, False, len(v)) + bytes(v)
    if isinstance(v, str):
        b = b"\x00" + v.encode("utf-8")
        return _tag(7, False, len(b)) + b
    if isinstance(v, BitString):
        nbytes = (len(v.bits) + 7) // 8
        unused = nbytes * 8 - len(v.bits)
        data = bytearray(nbytes)
        for i, bit in enumerate(v.bits):
            if bit:
                data[i // 8] |= 0x80 >> (i % 8)
        b = bytes([unused]) + bytes(data)
        return _tag(8, False, len(b)) + b
    if isinstance(v, Date):
        return _tag(10, False, 4) + bytes([v.year - 1900 if v.year != 255 else 255, v.month, v.day, v.dow])
    if isinstance(v, Time):
        return _tag(11, False, 4) + bytes([v.hour, v.minute, v.second, v.hundredths])
    if isinstance(v, ObjectId):
        return _tag(12, False, 4) + struct.pack(">I", (v.type << 22) | (v.instance & 0x3FFFFF))
    raise TypeError(f"tidak bisa encode {type(v).__name__}")


# ---------------------------------------------------------------- reader
@dataclass
class TagHeader:
    number: int
    context: bool
    lvt: int          # panjang data, atau nilai boolean aplikasi
    opening: bool = False
    closing: bool = False


class Reader:
    def __init__(self, data: bytes, pos: int = 0):
        self.data = data
        self.pos = pos

    def eof(self) -> bool:
        return self.pos >= len(self.data)

    def _byte(self) -> int:
        if self.pos >= len(self.data):
            raise DecodeError("data terpotong")
        b = self.data[self.pos]
        self.pos += 1
        return b

    def peek(self) -> Optional[TagHeader]:
        if self.eof():
            return None
        save = self.pos
        try:
            return self.header()
        finally:
            self.pos = save

    def header(self) -> TagHeader:
        first = self._byte()
        number = first >> 4
        context = bool(first & 0x08)
        lvt = first & 0x07
        if number == 15:
            number = self._byte()
        if context and lvt == 6:
            return TagHeader(number, True, 0, opening=True)
        if context and lvt == 7:
            return TagHeader(number, True, 0, closing=True)
        if lvt == 5:
            n = self._byte()
            if n == 254:
                n = struct.unpack(">H", self.take(2))[0]
            elif n == 255:
                n = struct.unpack(">I", self.take(4))[0]
            lvt = n
        return TagHeader(number, context, lvt)

    def take(self, n: int) -> bytes:
        if self.pos + n > len(self.data):
            raise DecodeError("data terpotong")
        b = self.data[self.pos:self.pos + n]
        self.pos += n
        return b

    # -- context helpers
    def is_context(self, n: int) -> bool:
        h = self.peek()
        return h is not None and h.context and h.number == n and not h.opening and not h.closing

    def is_opening(self, n: int) -> bool:
        h = self.peek()
        return h is not None and h.opening and h.number == n

    def is_closing(self, n: int) -> bool:
        h = self.peek()
        return h is not None and h.closing and h.number == n

    def expect_opening(self, n: int):
        h = self.header()
        if not (h.opening and h.number == n):
            raise DecodeError(f"harap opening tag {n}")

    def expect_closing(self, n: int):
        h = self.header()
        if not (h.closing and h.number == n):
            raise DecodeError(f"harap closing tag {n}")

    def ctx_unsigned(self, n: int) -> int:
        h = self.header()
        if not (h.context and h.number == n):
            raise DecodeError(f"harap context tag {n}")
        return int.from_bytes(self.take(h.lvt), "big") if h.lvt else 0

    def ctx_bool(self, n: int) -> bool:
        return self.ctx_unsigned(n) != 0

    def ctx_objid(self, n: int) -> ObjectId:
        h = self.header()
        if not (h.context and h.number == n and h.lvt == 4):
            raise DecodeError(f"harap object identifier di context tag {n}")
        raw = struct.unpack(">I", self.take(4))[0]
        return ObjectId(raw >> 22, raw & 0x3FFFFF)

    def opt_ctx_unsigned(self, n: int) -> Optional[int]:
        return self.ctx_unsigned(n) if self.is_context(n) else None

    def app(self) -> Any:
        """Baca satu application-tagged value."""
        h = self.header()
        if h.context:
            raise DecodeError("harap application tag")
        t, ln = h.number, h.lvt
        if t == 0:
            return None
        if t == 1:
            return bool(ln)
        data = self.take(ln)
        if t == 2:
            return Unsigned(int.from_bytes(data, "big") if data else 0)
        if t == 3:
            return int.from_bytes(data, "big", signed=True) if data else 0
        if t == 4:
            return Real(struct.unpack(">f", data)[0])
        if t == 5:
            return struct.unpack(">d", data)[0]
        if t == 6:
            return bytes(data)
        if t == 7:
            charset = data[0] if data else 0
            if charset == 0:
                return data[1:].decode("utf-8", "replace")
            if charset == 4:  # UCS-2
                return data[1:].decode("utf-16-be", "replace")
            return data[1:].decode("latin-1")
        if t == 8:
            unused = data[0] if data else 0
            bits = []
            for i in range((len(data) - 1) * 8 - unused):
                bits.append(bool(data[1 + i // 8] & (0x80 >> (i % 8))))
            return BitString(tuple(bits))
        if t == 9:
            return Enumerated(int.from_bytes(data, "big") if data else 0)
        if t == 10:
            return Date(data[0] + 1900 if data[0] != 255 else 255, data[1], data[2], data[3])
        if t == 11:
            return Time(*data[:4])
        if t == 12:
            raw = struct.unpack(">I", data)[0]
            return ObjectId(raw >> 22, raw & 0x3FFFFF)
        raise DecodeError(f"application tag {t} tidak dikenal")

    def values_until_closing(self, n: int) -> List[Any]:
        out = []
        while not self.is_closing(n):
            if self.eof():
                raise DecodeError(f"closing tag {n} tidak ada")
            out.append(self.app())
        self.expect_closing(n)
        return out


# ---------------------------------------------------------------- BVLC / NPDU
@dataclass
class Npdu:
    expecting_reply: bool = False
    priority: int = 0
    dnet: Optional[int] = None
    dadr: bytes = b""
    snet: Optional[int] = None
    sadr: bytes = b""
    hop_count: int = 255
    network_message: Optional[int] = None


def bvlc_wrap(function: int, payload: bytes) -> bytes:
    return struct.pack(">BBH", BVLC_TYPE, function, 4 + len(payload)) + payload


def bvlc_unwrap(data: bytes) -> Tuple[int, bytes, Optional[Tuple[str, int]]]:
    """-> (function, payload, original source untuk Forwarded-NPDU)."""
    if len(data) < 4 or data[0] != BVLC_TYPE:
        raise DecodeError("bukan frame BVLC")
    func, length = data[1], struct.unpack(">H", data[2:4])[0]
    payload = data[4:length]
    if func == BVLC_FORWARDED_NPDU:
        ip = ".".join(str(b) for b in payload[:4])
        port = struct.unpack(">H", payload[4:6])[0]
        return func, payload[6:], (ip, port)
    return func, payload, None


def npdu_encode(n: Npdu) -> bytes:
    ctrl = (0x04 if n.expecting_reply else 0) | (n.priority & 0x03)
    out = bytearray([1, 0])
    if n.dnet is not None:
        ctrl |= 0x20
        out += struct.pack(">HB", n.dnet, len(n.dadr)) + n.dadr
    if n.snet is not None:
        ctrl |= 0x08
        out += struct.pack(">HB", n.snet, len(n.sadr)) + n.sadr
    if n.dnet is not None:
        out.append(n.hop_count)
    if n.network_message is not None:
        ctrl |= 0x80
        out.append(n.network_message)
    out[1] = ctrl
    return bytes(out)


def npdu_decode(data: bytes) -> Tuple[Npdu, bytes]:
    if len(data) < 2 or data[0] != 1:
        raise DecodeError("NPDU version bukan 1")
    ctrl = data[1]
    n = Npdu(expecting_reply=bool(ctrl & 0x04), priority=ctrl & 0x03)
    p = 2
    if ctrl & 0x20:
        n.dnet, dlen = struct.unpack(">HB", data[p:p + 3])
        p += 3
        n.dadr = data[p:p + dlen]
        p += dlen
    if ctrl & 0x08:
        n.snet, slen = struct.unpack(">HB", data[p:p + 3])
        p += 3
        n.sadr = data[p:p + slen]
        p += slen
    if ctrl & 0x20:
        n.hop_count = data[p]
        p += 1
    if ctrl & 0x80:
        n.network_message = data[p]
        p += 1
    return n, data[p:]


# ---------------------------------------------------------------- APDU
@dataclass
class Apdu:
    type: int
    service: int = 0
    invoke_id: int = 0
    data: bytes = b""
    segmented: bool = False
    more_follows: bool = False
    segmented_response_accepted: bool = False
    max_apdu: int = 1476
    reason: int = 0          # reject / abort
    from_server: bool = False  # abort SRV bit
    error: Tuple[int, int] = (0, 0)
    sequence: int = 0
    window: int = 0


def apdu_decode(data: bytes) -> Apdu:
    if not data:
        raise DecodeError("APDU kosong")
    t = data[0] >> 4
    if t == PDU_CONFIRMED:
        seg, mor, sa = bool(data[0] & 0x08), bool(data[0] & 0x04), bool(data[0] & 0x02)
        max_resp = MAX_APDU_CODES[min(data[1] & 0x0F, 5)]
        invoke = data[2]
        p = 3
        seq = win = 0
        if seg:
            seq, win = data[3], data[4]
            p = 5
        return Apdu(t, data[p], invoke, data[p + 1:], seg, mor, sa, max_resp, sequence=seq, window=win)
    if t == PDU_UNCONFIRMED:
        return Apdu(t, data[1], data=data[2:])
    if t == PDU_SIMPLE_ACK:
        return Apdu(t, data[2], data[1])
    if t == PDU_COMPLEX_ACK:
        seg, mor = bool(data[0] & 0x08), bool(data[0] & 0x04)
        p = 2
        seq = win = 0
        if seg:
            seq, win = data[2], data[3]
            p = 4
        return Apdu(t, data[p], data[1], data[p + 1:], seg, mor, sequence=seq, window=win)
    if t == PDU_ERROR:
        r = Reader(data, 3)
        ec, code = int(r.app()), int(r.app())
        return Apdu(t, data[2], data[1], error=(ec, code))
    if t in (PDU_REJECT, PDU_ABORT):
        return Apdu(t, invoke_id=data[1], reason=data[2], from_server=bool(data[0] & 0x01))
    if t == PDU_SEGMENT_ACK:
        return Apdu(t, invoke_id=data[1], sequence=data[2], window=data[3])
    raise DecodeError(f"jenis PDU {t} tidak dikenal")


def confirmed_request(invoke_id: int, service: int, data: bytes, max_apdu: int = 1476) -> bytes:
    return bytes([0x00, max_apdu_code(max_apdu), invoke_id & 0xFF, service]) + data


def unconfirmed_request(service: int, data: bytes) -> bytes:
    return bytes([0x10, service]) + data


def simple_ack(invoke_id: int, service: int) -> bytes:
    return bytes([0x20, invoke_id, service])


def complex_ack(invoke_id: int, service: int, data: bytes) -> bytes:
    return bytes([0x30, invoke_id, service]) + data


def error_pdu(invoke_id: int, service: int, error_class: int, error_code: int) -> bytes:
    return bytes([0x50, invoke_id, service]) + encode_app(Enumerated(error_class)) + encode_app(Enumerated(error_code))


def reject_pdu(invoke_id: int, reason: int) -> bytes:
    return bytes([0x60, invoke_id, reason])


def abort_pdu(invoke_id: int, reason: int, server: bool = True) -> bytes:
    return bytes([0x70 | (1 if server else 0), invoke_id, reason])


# ---------------------------------------------------------------- service bodies
def encode_who_is(low: Optional[int] = None, high: Optional[int] = None) -> bytes:
    if low is None or high is None:
        return b""
    return ctx_unsigned(0, low) + ctx_unsigned(1, high)


def encode_i_am(device: int, max_apdu: int, segmentation: int, vendor: int) -> bytes:
    return (encode_app(ObjectId(8, device)) + encode_app(Unsigned(max_apdu))
            + encode_app(Enumerated(segmentation)) + encode_app(Unsigned(vendor)))


def decode_i_am(data: bytes) -> dict:
    r = Reader(data)
    oid, max_apdu, seg, vendor = r.app(), r.app(), r.app(), r.app()
    return {"device": oid.instance, "max_apdu": int(max_apdu), "segmentation": int(seg), "vendor": int(vendor)}


def encode_read_property(oid: ObjectId, prop: int, index: Optional[int] = None) -> bytes:
    out = ctx_objid(0, oid) + ctx_enum(1, prop)
    if index is not None:
        out += ctx_unsigned(2, index)
    return out


def encode_write_property(oid: ObjectId, prop: int, values: List[Any], index: Optional[int] = None,
                          priority: Optional[int] = None) -> bytes:
    out = ctx_objid(0, oid) + ctx_enum(1, prop)
    if index is not None:
        out += ctx_unsigned(2, index)
    out += open_tag(3) + b"".join(encode_app(v) for v in values) + close_tag(3)
    if priority is not None:
        out += ctx_unsigned(4, priority)
    return out


def encode_rpm(requests: List[Tuple[ObjectId, List[Tuple[int, Optional[int]]]]]) -> bytes:
    out = bytearray()
    for oid, props in requests:
        out += ctx_objid(0, oid) + open_tag(1)
        for prop, idx in props:
            out += ctx_enum(0, prop)
            if idx is not None:
                out += ctx_unsigned(1, idx)
        out += close_tag(1)
    return bytes(out)


def decode_rpm_ack(data: bytes) -> List[Tuple[ObjectId, int, Optional[int], Any]]:
    """-> list (object, property, index, values|('error', class, code))."""
    r = Reader(data)
    out = []
    while not r.eof():
        oid = r.ctx_objid(0)
        r.expect_opening(1)
        while not r.is_closing(1):
            prop = r.ctx_unsigned(2)
            idx = r.opt_ctx_unsigned(3)
            if r.is_opening(4):
                r.expect_opening(4)
                out.append((oid, prop, idx, r.values_until_closing(4)))
            else:
                r.expect_opening(5)
                ec, code = int(r.app()), int(r.app())
                r.expect_closing(5)
                out.append((oid, prop, idx, ("error", ec, code)))
        r.expect_closing(1)
    return out


def decode_read_property_ack(data: bytes) -> Tuple[ObjectId, int, Optional[int], List[Any]]:
    r = Reader(data)
    oid = r.ctx_objid(0)
    prop = r.ctx_unsigned(1)
    idx = r.opt_ctx_unsigned(2)
    r.expect_opening(3)
    return oid, prop, idx, r.values_until_closing(3)


def parse_object(text: str) -> ObjectId:
    """'AI:1', 'analog-input:1', 'analog-input,1' -> ObjectId."""
    t = text.replace(",", ":").strip()
    kind, _, inst = t.partition(":")
    key = kind.strip()
    if key.upper() in SHORT_TYPES:
        typ = SHORT_TYPES[key.upper()]
    elif key.lower() in OBJECT_TYPES:
        typ = OBJECT_TYPES[key.lower()]
    else:
        typ = int(key)
    return ObjectId(typ, int(inst))
