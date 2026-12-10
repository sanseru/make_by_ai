"""Emulator IEC 60870-5-101 slave (controlled station), mode unbalanced.

  python run.py iec101 --serial /dev/ttyUSB0 --baud 9600 --parity E
  python run.py iec101 --port 2405                      # serial-over-TCP (untuk uji/terminal server)

Link layer FT1.2: reset link, request link status, request class 1/2,
user data confirm, FCB/FCV (retransmisi jika FCB tidak berganti).
Application layer (alamat sama dengan IEC 104, lihat `python run.py map`):
  General Interrogation (C_IC_NA_1) -> M_SP_NA_1 / M_ME_NC_1 / M_ME_NB_1 (COT 20)
  Counter Interrogation (C_CI_NA_1) -> M_IT_NA_1 (COT 37)
  Spontan (class 1)                 -> M_SP_TB_1 / M_ME_TF_1 / M_ME_TE_1 (COT 3)
  Command: C_SC_NA_1, C_SE_NC_1, C_SE_NB_1, clock sync C_CS_NA_1, read C_RD_NA_1
"""
from __future__ import annotations

import argparse
import os
import sys
import threading
from collections import OrderedDict, deque

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from common.addressing import iec_map  # noqa: E402
from common.streams import add_transport_args, run_forever, serve_from_args  # noqa: E402
from common.tagdb import TagDB  # noqa: E402
from iec60870.iec101_codec import *  # noqa: E402,F401,F403

GI_TYPE = {"single": M_SP_NA_1, "float": M_ME_NC_1, "scaled": M_ME_NB_1, "counter": M_IT_NA_1}
SPONT_TYPE = {"single": M_SP_TB_1, "float": M_ME_TF_1, "scaled": M_ME_TE_1}
CMD_TYPE = {"C_SC_NA_1": C_SC_NA_1, "C_SE_NC_1": C_SE_NC_1, "C_SE_NB_1": C_SE_NB_1}


class Station:
    """Model data + antrian class 1 (dibagi semua sesi)."""

    def __init__(self, db: TagDB, ca: int):
        self.db = db
        self.ca = ca
        self.rows = iec_map(db, "iec101")
        self.by_tag = {r["tag"].name: r for r in self.rows}
        self.by_ioa = {r["ioa"]: r for r in self.rows}
        self.by_cmd = {r["cmd_ioa"]: r for r in self.rows if "cmd_ioa" in r}
        self.lock = threading.Lock()
        self.responses: deque = deque()  # ASDU balasan command (prioritas)
        self.spont: "OrderedDict[int, tuple]" = OrderedDict()  # ioa -> (asdu) terbaru
        self.initialized = False
        db.subscribe(self.on_change)

    def on_change(self, tag, value, source):
        r = self.by_tag[tag.name]
        if r["kind"] == "counter":
            return
        asdu = Asdu(SPONT_TYPE[r["kind"]], COT_SPONT, self.ca, [(r["ioa"], value)], ts=tag.timestamp)
        with self.lock:
            self.spont.pop(r["ioa"], None)
            self.spont[r["ioa"]] = asdu

    def class1_pending(self) -> bool:
        with self.lock:
            return bool(self.responses or self.spont)

    def pop_class1(self):
        with self.lock:
            if self.responses:
                return self.responses.popleft()
            if self.spont:
                return self.spont.popitem(last=False)[1]
        return None

    def queue(self, asdus):
        with self.lock:
            self.responses.extend(asdus)

    # -------------------------------------------------------------- application
    def _group(self, kinds, type_map, cot):
        out = []
        for kind in kinds:
            objs = [(r["ioa"], r["tag"].value) for r in self.rows if r["kind"] == kind]
            for i in range(0, len(objs), 20):  # maks. 20 objek per ASDU
                out.append(Asdu(type_map[kind], cot, self.ca, objs[i:i + 20]))
        return out

    def handle_asdu(self, a: Asdu):
        def mirror(cot, neg=False):
            return Asdu(a.type_id, cot, a.ca, a.objects, negative=neg, originator=a.originator)

        if a.ca not in (self.ca, 0xFF, 0xFFFF):
            self.queue([mirror(COT_UNKNOWN_CA, True)])
            return
        t = a.type_id
        if t == C_IC_NA_1:
            print("[iec101] general interrogation")
            self.queue([mirror(COT_ACTCON)] + self._group(["single", "float", "scaled"], GI_TYPE, COT_INROGEN)
                       + [mirror(COT_ACTTERM)])
        elif t == C_CI_NA_1:
            print("[iec101] counter interrogation")
            self.queue([mirror(COT_ACTCON)] + self._group(["counter"], GI_TYPE, COT_REQCOGEN) + [mirror(COT_ACTTERM)])
        elif t == C_CS_NA_1:
            print(f"[iec101] clock sync: {a.objects[0][1] if a.objects else '?'}")
            self.queue([Asdu(C_CS_NA_1, COT_ACTCON, self.ca, [(0, None)])])
        elif t == C_RD_NA_1:
            ioa = a.objects[0][0] if a.objects else -1
            r = self.by_ioa.get(ioa)
            if r is None:
                self.queue([mirror(COT_UNKNOWN_IOA, True)])
            else:
                self.queue([Asdu(GI_TYPE[r["kind"]], COT_REQ, self.ca, [(ioa, r["tag"].value)])])
        elif t in (C_SC_NA_1, C_SE_NC_1, C_SE_NB_1):
            ioa, value = a.objects[0]
            r = self.by_cmd.get(ioa)
            if r is None or CMD_TYPE[r["cmd_type"]] != t:
                self.queue([mirror(COT_UNKNOWN_IOA, True)])
                return
            if a.cot != COT_ACT:
                self.queue([mirror(COT_UNKNOWN_COT, True)])
                return
            ok = self.db.write(r["tag"].name, value, "iec101")
            print(f"[iec101] command IOA {ioa} -> {r['tag'].name} = {value} ({'OK' if ok else 'gagal'})")
            self.queue([mirror(COT_ACTCON, not ok), mirror(COT_ACTTERM, not ok)])
        else:
            self.queue([mirror(COT_UNKNOWN_TYPE, True)])


class LinkSession:
    """Secondary station link layer (unbalanced)."""

    def __init__(self, send, station: Station, link_addr: int, p: Params):
        self.send = send
        self.st = station
        self.addr = link_addr
        self.p = p
        self.parser = FrameParser(p)
        self.expected_fcb = None
        self.last_resp = None

    def ctrl(self, func: int) -> int:
        return func | (ACD if self.st.class1_pending() else 0)

    def reply(self, data: bytes):
        self.last_resp = data
        self.send(data)

    def data_received(self, data: bytes):
        for fr in self.parser.feed(data):
            if fr.single_char or not fr.control & PRM:
                continue
            if fr.addr not in (self.addr, (1 << (8 * self.p.link_addr_size)) - 1):
                continue
            broadcast = fr.addr != self.addr
            fcv, fcb = bool(fr.control & FCV), bool(fr.control & FCB)
            if fcv and self.expected_fcb is not None and fcb != self.expected_fcb and self.last_resp:
                self.send(self.last_resp)  # FCB tidak berganti -> ulangi balasan terakhir
                continue
            if fcv:
                self.expected_fcb = not fcb
            f = fr.func
            if f == F_RESET_LINK:
                self.expected_fcb = True
                if not self.st.initialized:
                    self.st.initialized = True
                    self.st.queue([Asdu(M_EI_NA_1, COT_INIT, self.st.ca, [(0, 0)])])
                self.reply(fixed_frame(self.ctrl(S_ACK), self.addr, self.p))
            elif f == F_RESET_PROCESS:
                self.reply(fixed_frame(self.ctrl(S_ACK), self.addr, self.p))
            elif f == F_REQ_LINK_STATUS:
                self.reply(fixed_frame(self.ctrl(S_LINK_STATUS), self.addr, self.p))
            elif f in (F_USER_DATA_CONFIRM, F_USER_DATA_NOREPLY):
                try:
                    self.st.handle_asdu(Asdu.decode(fr.asdu or b"", self.p))
                except Exception as exc:
                    print(f"[iec101] ASDU tidak valid: {exc!r}")
                if f == F_USER_DATA_CONFIRM and not broadcast:
                    self.reply(fixed_frame(self.ctrl(S_ACK), self.addr, self.p))
            elif f == F_REQ_CLASS1:
                a = self.st.pop_class1()
                if a is None:
                    self.reply(fixed_frame(self.ctrl(S_NO_DATA), self.addr, self.p))
                else:
                    self.reply(variable_frame(self.ctrl(S_USER_DATA), self.addr, a.encode(self.p), self.p))
            elif f == F_REQ_CLASS2:
                # tidak ada data class 2 terpisah: beri tahu master lewat ACD bila class 1 menunggu
                self.reply(fixed_frame(self.ctrl(S_NO_DATA), self.addr, self.p))
            else:
                self.reply(fixed_frame(self.ctrl(S_NACK), self.addr, self.p))


def add_params_args(p):
    p.add_argument("--link-addr", type=int, default=1, help="alamat link station")
    p.add_argument("--ca", type=int, default=1, help="common address ASDU")
    p.add_argument("--link-addr-size", type=int, default=1, choices=[1, 2])
    p.add_argument("--cot-size", type=int, default=1, choices=[1, 2])
    p.add_argument("--ca-size", type=int, default=1, choices=[1, 2])
    p.add_argument("--ioa-size", type=int, default=2, choices=[1, 2, 3])


def params_from(args) -> Params:
    return Params(args.link_addr_size, args.cot_size, args.ca_size, args.ioa_size)


def main(argv=None):
    p = argparse.ArgumentParser(description="Emulator IEC 60870-5-101 slave")
    add_transport_args(p, default_port=2405)
    add_params_args(p)
    args = p.parse_args(argv)
    db = TagDB.load(args.tags)
    station = Station(db, args.ca)
    params = params_from(args)
    db.start()

    async def setup():
        await serve_from_args(args, lambda send: LinkSession(send, station, args.link_addr, params), "iec101")

    run_forever(setup)


if __name__ == "__main__":
    main()
