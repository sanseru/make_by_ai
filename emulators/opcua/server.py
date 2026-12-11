"""Emulator OPC UA server (asyncua) dengan Historical Access (HA).

  python run.py opcua                                   # opc.tcp://0.0.0.0:4840/emulator/
  python run.py opcua --history-db history.sqlite       # simpan histori ke SQLite

Address space: Objects/<segmen tag>/... ; NodeId string ns=2;s=<nama tag>.
Setiap variabel di-historize (HistoryRead raw) dan writable sesuai tags.yaml.
Security: None (anonymous) untuk kemudahan pengujian.
"""
from __future__ import annotations

import argparse
import asyncio
import logging
import os
import sys
import dataclasses
import re
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from asyncua import Server, ua  # noqa: E402
from asyncua.server.history import HistoryDict  # noqa: E402

from common.tagdb import TagDB  # noqa: E402

NS_URI = "urn:emulator:ot"
VTYPE = {
    "bool": ua.VariantType.Boolean, "int16": ua.VariantType.Int16, "uint16": ua.VariantType.UInt16,
    "int32": ua.VariantType.Int32, "uint32": ua.VariantType.UInt32, "float": ua.VariantType.Float,
    "double": ua.VariantType.Double,
}


def _stamped(cls):
    """Storage histori yang mengisi SourceTimestamp kosong (mis. write dari client)."""

    class Stamped(cls):
        async def save_node_value(self, node_id, datavalue):
            if datavalue.SourceTimestamp is None:
                now = datavalue.ServerTimestamp or datetime.now(timezone.utc)
                datavalue = dataclasses.replace(datavalue, SourceTimestamp=now)
            await super().save_node_value(node_id, datavalue)

    return Stamped


def _dv(value, vtype):
    now = datetime.now(timezone.utc)
    return ua.DataValue(ua.Variant(value, vtype), SourceTimestamp=now, ServerTimestamp=now)


def _same(a, b) -> bool:
    if isinstance(a, float) or isinstance(b, float):
        try:
            return abs(float(a) - float(b)) < 1e-6 * max(1.0, abs(float(a)))
        except (TypeError, ValueError):
            return False
    return a == b


async def build(args):
    db = TagDB.load(args.tags)
    server = Server()
    if args.history_db:
        from asyncua.server.history_sql import HistorySQLite

        class SafeSQLite(HistorySQLite):
            # asyncua >= 2 menolak nama tabel berisi tanda kutip (default: repr(identifier)).
            def _get_table_name(self, node_id):
                ident = re.sub(r"[^0-9A-Za-z_.:/-]", "_", str(node_id.Identifier))
                return f"{node_id.NamespaceIndex}_{ident}"

        server.iserver.history_manager.set_storage(_stamped(SafeSQLite)(args.history_db))
    else:
        server.iserver.history_manager.set_storage(_stamped(HistoryDict)())
    await server.init()
    endpoint = f"opc.tcp://{args.host}:{args.port}/emulator/"
    server.set_endpoint(endpoint)
    server.set_server_name("OT Protocol Emulator - OPC UA")
    server.set_security_policy([ua.SecurityPolicyType.NoSecurity])
    idx = await server.register_namespace(NS_URI)

    folders = {}
    nodes = {}
    objects = server.nodes.objects
    for t in db:
        parts = t.name.split(".")
        parent = objects
        path = ""
        for seg in parts[:-1]:
            path = f"{path}.{seg}" if path else seg
            if path not in folders:
                folders[path] = await parent.add_folder(ua.NodeId(path + "/", idx), seg)
            parent = folders[path]
        var = await parent.add_variable(ua.NodeId(t.name, idx), parts[-1], ua.Variant(t.value, VTYPE[t.type]))
        if t.writable:
            await var.set_writable()
        if t.description or t.unit:
            await var.write_attribute(
                ua.AttributeIds.Description,
                ua.DataValue(ua.Variant(ua.LocalizedText(f"{t.description} [{t.unit}]".strip()))),
            )
        nodes[t.name] = var

    await server.historize_node_data_change(list(nodes.values()), period=timedelta(hours=args.history_hours), count=0)
    return db, server, nodes, endpoint


async def run(args):
    db, server, nodes, endpoint = await build(args)
    last = {t.name: t.value for t in db}
    async with server:
        print(f"[opcua] server jalan di {endpoint} (ns={NS_URI})")
        db.start()
        while True:
            await asyncio.sleep(args.scan_ms / 1000)
            for t in db:
                node = nodes[t.name]
                if t.writable:
                    cur = await node.read_value()
                    if not _same(cur, last[t.name]):  # ditulis client
                        db.write(t.name, cur, "opcua")
                        last[t.name] = t.value
                        print(f"[opcua] client menulis {t.name} = {cur}")
                        continue
                if not _same(t.value, last[t.name]):
                    await node.write_value(_dv(t.value, VTYPE[t.type]))
                    last[t.name] = t.value


def main(argv=None):
    p = argparse.ArgumentParser(description="Emulator OPC UA server")
    p.add_argument("--host", default="0.0.0.0")
    p.add_argument("--port", type=int, default=4840)
    p.add_argument("--tags", default=None)
    p.add_argument("--history-db", default=None, help="file SQLite untuk histori (default: memori)")
    p.add_argument("--history-hours", type=float, default=24, help="lama histori disimpan")
    p.add_argument("--scan-ms", type=int, default=200)
    args = p.parse_args(argv)
    logging.basicConfig(level=logging.WARNING)
    try:
        asyncio.run(run(args))
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
