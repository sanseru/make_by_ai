"""Test client Sparkplug B (primary host sederhana): subscribe & decode, kirim DCMD.

  python run.py mqtt-client                      # tampilkan BIRTH/DATA selama 10 detik
  python run.py mqtt-client --seconds 0 write Plant.Tank1.LevelSetpoint 55
  python run.py mqtt-client rebirth
"""
from __future__ import annotations

import argparse
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import paho.mqtt.client as mqtt  # noqa: E402

from common.tagdb import TagDB, coerce  # noqa: E402
from mqtt_sparkplug.edge_node import NS, split_name  # noqa: E402
from mqtt_sparkplug.sparkplug import BOOLEAN, DATATYPE_OF, Metric, Payload  # noqa: E402


def main(argv=None):
    p = argparse.ArgumentParser(description="Sparkplug B host app (client uji)")
    p.add_argument("--broker", default="127.0.0.1")
    p.add_argument("--broker-port", type=int, default=1883)
    p.add_argument("--group", default="Emulator")
    p.add_argument("--edge-node", default="EdgeNode1")
    p.add_argument("--seconds", type=float, default=10)
    p.add_argument("--tags", default=None)
    p.add_argument("action", nargs="?", default="watch", choices=["watch", "write", "rebirth"])
    p.add_argument("name", nargs="?")
    p.add_argument("value", nargs="?")
    args = p.parse_args(argv)

    values = {}
    aliases = {}

    def on_message(c, u, msg):
        if not mqtt.topic_matches_sub(f"{NS}/{args.group}/#", msg.topic):
            return  # beberapa broker (amqtt) mengirim retained message yang tidak cocok
        parts = msg.topic.split("/")
        try:
            pl = Payload.decode(msg.payload)
        except Exception as exc:
            print(f"payload tidak valid di {msg.topic}: {exc!r}")
            return
        kind = parts[2]
        dev = parts[4] if len(parts) > 4 else ""
        for m in pl.metrics:
            if m.name and m.alias is not None:
                aliases[(dev, m.alias)] = m.name
            name = m.name or aliases.get((dev, m.alias), f"alias{m.alias}")
            values[f"{dev}/{name}" if dev else name] = m.value
        print(f"{kind:<7} {'/'.join(parts[3:]):<22} seq={pl.seq} metrics={len(pl.metrics)}")

    c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=f"host-{os.getpid()}")
    c.on_message = on_message
    c.connect(args.broker, args.broker_port)
    c.subscribe(f"{NS}/{args.group}/#")
    c.loop_start()
    time.sleep(0.5)
    if args.action == "rebirth":
        c.publish(f"{NS}/{args.group}/NCMD/{args.edge_node}",
                  Payload([Metric("Node Control/Rebirth", datatype=BOOLEAN, value=True)]).encode(), qos=1)
    elif args.action == "write":
        t = TagDB.load(args.tags).by_name[args.name]
        dev, metric = split_name(t.name)
        c.publish(f"{NS}/{args.group}/DCMD/{args.edge_node}/{dev}",
                  Payload([Metric(metric, datatype=DATATYPE_OF[t.type], value=coerce(t.type, args.value))]).encode(),
                  qos=1)
        print(f"DCMD terkirim: {dev}/{metric} = {args.value}")
    time.sleep(max(args.seconds, 1.0))
    c.loop_stop()
    for k in sorted(values):
        print(f"  {k:<32} {values[k]}")


if __name__ == "__main__":
    main()
