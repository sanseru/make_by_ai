"""Launcher semua emulator.

  python run.py list                 # daftar emulator & client
  python run.py map                  # peta alamat tag untuk semua protokol
  python run.py <nama> [opsi...]     # mis. python run.py modbus --port 502
  python run.py all                  # jalankan semua server TCP sekaligus (port default)
"""
from __future__ import annotations

import importlib
import os
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

SERVERS = {
    "modbus": ("modbus.server", "Modbus TCP/RTU/ASCII slave (TCP 5020)"),
    "opcua": ("opcua.server", "OPC UA server + historical access (opc.tcp://:4840)"),
    "mqtt": ("mqtt_sparkplug.edge_node", "MQTT + Sparkplug B edge node (butuh broker, atau --embedded-broker)"),
    "broker": ("mqtt_sparkplug.broker", "Broker MQTT sederhana (amqtt, TCP 1883)"),
    "iec104": ("iec60870.iec104_server", "IEC 60870-5-104 controlled station (TCP 2404)"),
    "iec101": ("iec60870.iec101_server", "IEC 60870-5-101 slave (serial / TCP 2405)"),
    "dnp3": ("dnp3.outstation", "DNP3 outstation (TCP 20000 / serial)"),
    "enip": ("ethernetip.server", "EtherNet/IP CIP Logix tag server (TCP 44818)"),
    "melsec": ("melsec_mc.server", "Mitsubishi MELSEC MC protocol 3E (TCP 5007)"),
    "fins": ("omron_fins.server", "Omron FINS UDP/TCP (9600)"),
    "s7": ("s7comm.server", "Siemens S7comm (TCP 102)"),
    "bacnet": ("bacnet.server", "BACnet/IP device (UDP 47808)"),
}
CLIENTS = {
    "modbus-client": "modbus.client",
    "opcua-client": "opcua.client",
    "mqtt-client": "mqtt_sparkplug.host_app",
    "iec104-client": "iec60870.iec104_client",
    "iec101-client": "iec60870.iec101_client",
    "dnp3-client": "dnp3.master",
    "enip-client": "ethernetip.client",
    "melsec-client": "melsec_mc.client",
    "fins-client": "omron_fins.client",
    "s7-client": "s7comm.client",
    "bacnet-client": "bacnet.client",
}
ALL_DEFAULT = ["modbus", "opcua", "broker", "mqtt", "iec104", "iec101", "dnp3", "enip", "melsec", "fins", "s7", "bacnet"]


def main():
    if len(sys.argv) < 2 or sys.argv[1] in ("-h", "--help", "list"):
        print(__doc__)
        print("Server:")
        for k, (_, d) in SERVERS.items():
            print(f"  {k:<14} {d}")
        print("Client uji:")
        for k in CLIENTS:
            print(f"  {k}")
        return
    name, rest = sys.argv[1], sys.argv[2:]
    if name == "map":
        from common.addressing import print_maps
        from common.tagdb import TagDB

        print_maps(TagDB.load(rest[0] if rest else None))
        return
    if name == "all":
        procs = []
        for n in ALL_DEFAULT:
            procs.append(subprocess.Popen([sys.executable, os.path.join(HERE, "run.py"), n, *rest]))
            time.sleep(0.3 if n != "broker" else 1.5)
        try:
            for pr in procs:
                pr.wait()
        except KeyboardInterrupt:
            for pr in procs:
                pr.terminate()
        return
    mod = SERVERS.get(name, (CLIENTS.get(name),))[0]
    if mod is None:
        raise SystemExit(f"emulator '{name}' tidak dikenal. Lihat: python run.py list")
    importlib.import_module(mod).main(rest)


if __name__ == "__main__":
    main()
