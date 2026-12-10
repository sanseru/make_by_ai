"""Broker MQTT 3.1.1 ringan (amqtt) untuk pengujian lokal.

  python run.py broker --port 1883

Untuk produksi/benchmark lebih baik pakai Mosquitto/EMQX (lihat docker-compose).
"""
from __future__ import annotations

import argparse
import asyncio
import logging


def broker_config(host: str, port: int) -> dict:
    return {
        "listeners": {"default": {"type": "tcp", "bind": f"{host}:{port}"}},
        "plugins": {
            "amqtt.plugins.authentication.AnonymousAuthPlugin": {"allow_anonymous": True},
        },
    }


async def start_broker(host: str = "0.0.0.0", port: int = 1883):
    from amqtt.broker import Broker

    broker = Broker(broker_config(host, port))
    await broker.start()
    print(f"[broker] MQTT broker listen {host}:{port}")
    return broker


def main(argv=None):
    p = argparse.ArgumentParser(description="Broker MQTT (amqtt)")
    p.add_argument("--host", default="0.0.0.0")
    p.add_argument("--port", type=int, default=1883)
    args = p.parse_args(argv)
    logging.basicConfig(level=logging.WARNING)

    async def run():
        await start_broker(args.host, args.port)
        await asyncio.Event().wait()

    try:
        asyncio.run(run())
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
