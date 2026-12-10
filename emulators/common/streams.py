"""Transport byte-stream bersama: TCP server atau port serial (asyncio).

Emulator cukup menyediakan factory `make_session(send)` yang mengembalikan objek
dengan method `data_received(bytes)` dan (opsional) `connection_lost()`.
`send(bytes)` mengirim balasan ke peer.

Serial: pakai port fisik (/dev/ttyUSB0, COM3) atau port virtual (socat /
com0com). Bisa juga URL pyserial seperti `socket://host:port` atau `rfc2217://`.
"""
from __future__ import annotations

import asyncio
import threading
from typing import Callable, Optional


class _TcpProto(asyncio.Protocol):
    def __init__(self, factory, label):
        self.factory = factory
        self.label = label
        self.session = None
        self.transport = None

    def connection_made(self, transport):
        self.transport = transport
        peer = transport.get_extra_info("peername")
        print(f"[{self.label}] koneksi dari {peer}")
        self.session = self.factory(self._send)
        if hasattr(self.session, "connection_made"):
            self.session.connection_made()

    def _send(self, data: bytes):
        if self.transport and not self.transport.is_closing():
            self.transport.write(data)

    def data_received(self, data):
        try:
            self.session.data_received(data)
        except Exception as exc:
            print(f"[{self.label}] error memproses frame: {exc!r}")

    def connection_lost(self, exc):
        print(f"[{self.label}] koneksi ditutup")
        if self.session and hasattr(self.session, "connection_lost"):
            self.session.connection_lost()


async def serve_tcp(factory: Callable, host: str, port: int, label: str):
    loop = asyncio.get_running_loop()
    server = await loop.create_server(lambda: _TcpProto(factory, label), host, port, reuse_address=True)
    print(f"[{label}] listen TCP {host}:{port}")
    return server


async def serve_serial(factory: Callable, url: str, label: str, baudrate: int = 9600,
                       bytesize: int = 8, parity: str = "N", stopbits: int = 1):
    """Jalankan session di atas port serial. Pembacaan dilakukan di thread terpisah."""
    import serial  # pyserial

    ser = serial.serial_for_url(url, baudrate=baudrate, bytesize=bytesize, parity=parity,
                                stopbits=stopbits, timeout=0.05)
    loop = asyncio.get_running_loop()
    wlock = threading.Lock()

    def send(data: bytes):
        with wlock:
            ser.write(data)
            ser.flush()

    session = factory(send)
    print(f"[{label}] serial {url} {baudrate} {bytesize}{parity}{stopbits}")

    def reader():
        while True:
            try:
                data = ser.read(256)
            except Exception as exc:
                print(f"[{label}] serial error: {exc!r}")
                return
            if data:
                loop.call_soon_threadsafe(_feed, data)

    def _feed(data):
        try:
            session.data_received(data)
        except Exception as exc:
            print(f"[{label}] error memproses frame: {exc!r}")

    threading.Thread(target=reader, daemon=True, name=f"{label}-serial").start()
    return ser


def add_transport_args(parser, default_port: int, serial: bool = True, default_host: str = "0.0.0.0"):
    parser.add_argument("--host", default=default_host, help="alamat bind TCP")
    parser.add_argument("--port", type=int, default=default_port, help="port TCP")
    if serial:
        parser.add_argument("--serial", default=None,
                            help="port serial (mis. /dev/ttyUSB0, COM3, socket://h:p). Jika diisi, TCP dimatikan")
        parser.add_argument("--baud", type=int, default=9600)
        parser.add_argument("--parity", default="N", choices=["N", "E", "O"])
        parser.add_argument("--bytesize", type=int, default=8)
        parser.add_argument("--stopbits", type=int, default=1)
    parser.add_argument("--tags", default=None, help="path tags.yaml (default common/tags.yaml)")


async def serve_from_args(args, factory: Callable, label: str):
    if getattr(args, "serial", None):
        return await serve_serial(factory, args.serial, label, args.baud, args.bytesize, args.parity, args.stopbits)
    return await serve_tcp(factory, args.host, args.port, label)


def run_forever(coro_factory: Callable):
    """Helper: jalankan coroutine setup lalu tunggu selamanya (Ctrl+C untuk berhenti)."""

    async def main():
        await coro_factory()
        await asyncio.Event().wait()

    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
