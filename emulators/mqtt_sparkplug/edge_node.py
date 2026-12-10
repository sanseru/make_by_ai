"""Emulator MQTT Sparkplug B edge node (+ opsi topik JSON biasa).

  python run.py mqtt --broker 127.0.0.1                 # broker eksternal (Mosquitto, EMQX, HiveMQ)
  python run.py mqtt --embedded-broker                  # sekalian jalankan broker amqtt di :1883

Topik Sparkplug B (namespace spBv1.0):
  spBv1.0/<group>/NBIRTH|NDEATH|NDATA|NCMD/<edge_node>
  spBv1.0/<group>/DBIRTH|DDEATH|DDATA|DCMD/<edge_node>/<device>
Device = segmen pertama nama tag (mis. "Plant"), metric = sisa nama ("Tank1/Level").
Report-by-exception: DDATA hanya berisi metric yang berubah (pakai alias).
NCMD "Node Control/Rebirth" = true memicu NBIRTH/DBIRTH ulang. DCMD menulis tag writable.

Opsi --json-prefix emulator juga mem-publish retained JSON di
emulator/<Plant>/<Tank1>/<Level> dan menerima tulisan di .../set.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import paho.mqtt.client as mqtt  # noqa: E402

from common.tagdb import TagDB  # noqa: E402
from mqtt_sparkplug.sparkplug import DATATYPE_OF, BOOLEAN, INT64, Metric, Payload  # noqa: E402

NS = "spBv1.0"


def split_name(name: str, default_device: str = "Device1"):
    dev, _, metric = name.partition(".")
    if not metric:
        return default_device, dev
    return dev, metric.replace(".", "/")


class EdgeNode:
    def __init__(self, db: TagDB, args):
        self.db = db
        self.args = args
        self.group, self.node = args.group, args.edge_node
        self.seq = 0
        self.bdseq = 0
        self.lock = threading.Lock()
        self.devices = {}
        self.alias = {}
        for i, t in enumerate(db):
            dev, metric = split_name(t.name)
            self.devices.setdefault(dev, []).append((t, metric, i + 1))
            self.alias[t.name] = i + 1
        self.by_dev_metric = {(dev, m): t for dev, lst in self.devices.items() for t, m, _ in lst}
        self.by_alias = {a: t for t in db for n, a in self.alias.items() if n == t.name}
        self.last = {}
        self.born = False
        self.client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=f"{self.group}-{self.node}")
        self.client.on_connect = self.on_connect
        self.client.on_message = self.on_message
        self.client.on_disconnect = lambda *a: print("[mqtt] terputus dari broker")
        if args.username:
            self.client.username_pw_set(args.username, args.password)

    def topic(self, kind: str, device: str | None = None) -> str:
        t = f"{NS}/{self.group}/{kind}/{self.node}"
        return f"{t}/{device}" if device else t

    def next_seq(self) -> int:
        s = self.seq
        self.seq = (self.seq + 1) % 256
        return s

    def _death_payload(self) -> bytes:
        return Payload([Metric("bdSeq", datatype=INT64, value=self.bdseq)]).encode()

    # ------------------------------------------------------------- lifecycle
    def connect(self):
        self.client.will_set(self.topic("NDEATH"), self._death_payload(), qos=1, retain=False)
        while True:
            try:
                self.client.connect(self.args.broker, self.args.broker_port, keepalive=30)
                break
            except OSError as exc:
                print(f"[mqtt] broker {self.args.broker}:{self.args.broker_port} belum siap ({exc}); coba lagi...")
                time.sleep(2)
        self.client.loop_start()

    def on_connect(self, client, userdata, flags, reason_code, properties=None):
        print(f"[mqtt] terhubung ke broker {self.args.broker}:{self.args.broker_port} ({reason_code})")
        client.subscribe(self.topic("NCMD"), qos=1)
        client.subscribe(self.topic("DCMD") + "/+", qos=1)
        if self.args.json_prefix:
            client.subscribe(f"{self.args.json_prefix}/#", qos=1)
        self.birth()

    def birth(self):
        with self.lock:
            self.seq = 0
            nb = [Metric("bdSeq", datatype=INT64, value=self.bdseq),
                  Metric("Node Control/Rebirth", datatype=BOOLEAN, value=False),
                  Metric("Properties/Emulator", datatype=12, value="OT Protocol Emulator")]
            self.client.publish(self.topic("NBIRTH"), Payload(nb, seq=self.next_seq()).encode(), qos=0)
            for dev, lst in self.devices.items():
                metrics = [Metric(m, alias=a, datatype=DATATYPE_OF[t.type], value=t.value) for t, m, a in lst]
                self.client.publish(self.topic("DBIRTH", dev), Payload(metrics, seq=self.next_seq()).encode(), qos=0)
                for t, _, _ in lst:
                    self.last[t.name] = t.value
            self.born = True
        print(f"[mqtt] NBIRTH + DBIRTH terkirim (group={self.group}, node={self.node}, device={list(self.devices)})")
        if self.args.json_prefix:
            for t in self.db:
                self.publish_json(t)

    def publish_json(self, t):
        topic = f"{self.args.json_prefix}/" + t.name.replace(".", "/")
        self.client.publish(topic, json.dumps({"value": t.value, "ts": int(t.timestamp * 1000), "unit": t.unit}),
                            qos=0, retain=True)

    def publish_changes(self):
        if not self.born:
            return
        with self.lock:
            for dev, lst in self.devices.items():
                changed = [(t, a) for t, _, a in lst if self.last.get(t.name) != t.value]
                if not changed:
                    continue
                metrics = [Metric(alias=a, datatype=DATATYPE_OF[t.type], value=t.value,
                                  timestamp=int(t.timestamp * 1000)) for t, a in changed]
                self.client.publish(self.topic("DDATA", dev), Payload(metrics, seq=self.next_seq()).encode(), qos=0)
                for t, _ in changed:
                    self.last[t.name] = t.value
                    if self.args.json_prefix:
                        self.publish_json(t)

    # ------------------------------------------------------------- commands
    def on_message(self, client, userdata, msg):
        topic = msg.topic
        if self.args.json_prefix and topic.startswith(self.args.json_prefix + "/"):
            if not topic.endswith("/set"):
                return
            name = topic[len(self.args.json_prefix) + 1:-4].replace("/", ".")
            try:
                data = json.loads(msg.payload)
                value = data["value"] if isinstance(data, dict) else data
            except ValueError:
                value = msg.payload.decode()
            ok = self.db.write(name, value, "mqtt-json") if name in self.db.by_name else False
            print(f"[mqtt] JSON set {name} = {value} -> {'OK' if ok else 'ditolak'}")
            return
        if not topic.startswith(f"{NS}/{self.group}/"):
            return
        try:
            payload = Payload.decode(msg.payload)
        except Exception as exc:
            print(f"[mqtt] payload tidak valid di {topic}: {exc!r}")
            return
        parts = topic.split("/")
        if parts[2] == "NCMD":
            for m in payload.metrics:
                if m.name == "Node Control/Rebirth" and m.value:
                    print("[mqtt] NCMD rebirth diminta")
                    self.birth()
        elif parts[2] == "DCMD" and len(parts) >= 5:
            dev = parts[4]
            for m in payload.metrics:
                t = self.by_dev_metric.get((dev, m.name)) if m.name else self.by_alias.get(m.alias)
                if t is None:
                    print(f"[mqtt] DCMD metric tidak dikenal: {m.name or m.alias}")
                    continue
                ok = self.db.write(t.name, m.value, "sparkplug")
                print(f"[mqtt] DCMD {t.name} = {m.value} -> {'OK' if ok else 'ditolak (read-only)'}")


def main(argv=None):
    p = argparse.ArgumentParser(description="Emulator MQTT Sparkplug B edge node")
    p.add_argument("--broker", default=os.environ.get("MQTT_BROKER", "127.0.0.1"))
    p.add_argument("--broker-port", type=int, default=1883)
    p.add_argument("--username", default=None)
    p.add_argument("--password", default=None)
    p.add_argument("--group", default="Emulator", help="Sparkplug group_id")
    p.add_argument("--edge-node", default="EdgeNode1", help="Sparkplug edge_node_id")
    p.add_argument("--json-prefix", default=None, help="juga publish JSON biasa di <prefix>/...")
    p.add_argument("--embedded-broker", action="store_true", help="jalankan broker amqtt di proses ini")
    p.add_argument("--tags", default=None)
    args = p.parse_args(argv)

    db = TagDB.load(args.tags)

    async def run():
        if args.embedded_broker:
            from mqtt_sparkplug.broker import start_broker

            await start_broker("0.0.0.0", args.broker_port)
        node = EdgeNode(db, args)
        await asyncio.get_running_loop().run_in_executor(None, node.connect)
        db.start()
        while True:
            await asyncio.sleep(db.update_s / 2)
            node.publish_changes()

    try:
        asyncio.run(run())
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
