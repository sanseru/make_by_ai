"""Uji integrasi: jalankan tiap emulator lalu uji dengan client-nya.

  cd emulators && python -m pytest -q tests
"""
from __future__ import annotations

import os
import socket
import struct
import subprocess
import sys
import time

import pytest

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE)
RUN = [sys.executable, os.path.join(HERE, "run.py")]


def wait_port(port, udp=False, timeout=15.0):
    end = time.time() + timeout
    while time.time() < end:
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.5):
                return
        except OSError:
            time.sleep(0.2)
    raise TimeoutError(f"port {port} tidak terbuka")


@pytest.fixture
def server(request):
    procs = []

    def start(*args, port=None, delay=0.0):
        p = subprocess.Popen(RUN + list(args), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        procs.append(p)
        if port:
            wait_port(port)
        time.sleep(delay)
        return p

    yield start
    for p in procs:
        p.terminate()
        try:
            p.wait(5)
        except subprocess.TimeoutExpired:
            p.kill()


def client(*args, timeout=60):
    r = subprocess.run(RUN + list(args), capture_output=True, text=True, timeout=timeout)
    assert r.returncode == 0, r.stdout + r.stderr
    return r.stdout


def value_of(out: str, name: str) -> str:
    for line in reversed(out.splitlines()):  # baris terakhir = hasil baca ulang
        parts = line.split()
        if name in parts and not line.startswith(("OK", "tulis", "DCMD")):
            return parts[parts.index(name) + 1]
    raise AssertionError(f"{name} tidak ada di output:\n{out}")


def test_modbus_tcp_rtu_ascii(server):
    server("modbus", "--port", "15020", port=15020)
    server("modbus", "--mode", "rtu", "--port", "15021", port=15021)
    server("modbus", "--mode", "ascii", "--port", "15022", port=15022)
    out = client("modbus-client", "--port", "15020", "write", "Plant.Tank1.LevelSetpoint", "61.5")
    assert value_of(out, "Plant.Tank1.LevelSetpoint") == "61.5"
    out = client("modbus-client", "--mode", "rtu", "--port", "15021", "write", "Plant.Pump1.Start", "1")
    assert value_of(out, "Plant.Pump1.Start") == "True"
    out = client("modbus-client", "--mode", "ascii", "--port", "15022", "--table", "input")
    assert float(value_of(out, "Plant.Meter1.Voltage")) > 200
    # tulis ke tag read-only harus ditolak (exception 02)
    r = subprocess.run(RUN + ["modbus-client", "--port", "15020", "write", "Plant.Tank1.Level", "1"],
                       capture_output=True, text=True, timeout=30)
    assert r.returncode != 0 and "exception_code=2" in r.stderr


def test_modbus_rtu_serial_pty(server):
    from modbus.server import crc16

    master, slave = os.openpty()
    server("modbus", "--serial", os.ttyname(slave), "--baud", "19200", delay=1.5)
    req = bytes([1, 3, 0, 8, 0, 1])
    os.write(master, req + struct.pack("<H", crc16(req)))
    time.sleep(0.5)
    resp = os.read(master, 64)
    assert resp[:3] == bytes([1, 3, 2]) and crc16(resp[:-2]) == struct.unpack("<H", resp[-2:])[0]
    assert 1200 <= struct.unpack(">h", resp[3:5])[0] <= 1500  # Plant.Pump1.Speed


def test_opcua_read_write_history(server):
    server("opcua", "--port", "14840", port=14840, delay=2)
    url = "opc.tcp://127.0.0.1:14840/emulator/"
    out = client("opcua-client", "--url", url, "write", "Plant.Tank1.LevelSetpoint", "42")
    assert value_of(out, "Plant.Tank1.LevelSetpoint") == "42.0"
    time.sleep(2)
    out = client("opcua-client", "--url", url, "history", "Plant.Tank1.Level", "--minutes", "1")
    assert "sampel histori" in out and int(out.split()[-3]) >= 2


def test_mqtt_sparkplug(server):
    server("broker", "--port", "11883", port=11883)
    server("mqtt", "--broker-port", "11883", delay=2)
    out = client("mqtt-client", "--broker-port", "11883", "--seconds", "3", "rebirth")
    assert "NBIRTH" in out and "DBIRTH" in out
    out = client("mqtt-client", "--broker-port", "11883", "--seconds", "3", "write", "Plant.Tank1.LevelSetpoint", "55")
    assert value_of(out, "Plant/Tank1/LevelSetpoint") == "55.0"


def test_iec104(server):
    server("iec104", "--port", "12404", port=12404)
    out = client("iec104-client", "--port", "12404", "write", "Plant.Valve1.Position", "12")
    assert "OK" in out and value_of(out, "Plant.Valve1.Position") == "12"
    assert float(value_of(out, "Plant.Meter1.Voltage")) > 200


def test_iec101(server):
    server("iec101", "--port", "12405", port=12405)
    out = client("iec101-client", "--port", "12405", "write", "Plant.Valve1.Open", "0")
    assert "cot=10 OK" in out and value_of(out, "Plant.Valve1.Open") == "False"
    out = client("iec101-client", "--port", "12405", "write", "Plant.Tank1.LevelSetpoint", "12.5")
    assert value_of(out, "Plant.Tank1.LevelSetpoint") == "12.5"


def test_dnp3(server):
    server("dnp3", "--port", "20020", port=20020)
    out = client("dnp3-client", "--port", "20020", "write", "Plant.Pump1.Start", "1")
    assert "status=0" in out
    assert "Plant.Pump1.Start                True" in out
    out = client("dnp3-client", "--port", "20020", "--sbo", "write", "Plant.Tank1.LevelSetpoint", "40")
    assert "OPERATE -> [(41, 3, 0, 'status=0')]" in out
    assert "Plant.Tank1.LevelSetpoint        40.0" in out


def test_ethernetip(server):
    server("enip", "--port", "44828", port=44828, delay=1)
    out = client("enip-client", "--port", "44828", "write", "Plant.Tank1.LevelSetpoint", "12.5")
    assert "Success" in out and value_of(out, "Plant_Tank1_LevelSetpoint") == "12.5"


def test_melsec(server):
    server("melsec", "--port", "15007", port=15007)
    out = client("melsec-client", "--port", "15007", "write", "Plant.Valve1.Position", "25")
    assert value_of(out, "Plant.Valve1.Position") == "25"
    out = client("melsec-client", "--port", "15007", "--ascii", "write", "Plant.Pump1.Start", "1")
    assert value_of(out, "Plant.Pump1.Start") == "True"


def test_fins(server):
    server("fins", "--port", "19600", port=19600)
    out = client("fins-client", "--port", "19600", "write", "Plant.Pump1.Start", "1")
    assert value_of(out, "Plant.Pump1.Start") == "True"
    out = client("fins-client", "--port", "19600", "--tcp", "write", "Plant.Tank1.LevelSetpoint", "20")
    assert value_of(out, "Plant.Tank1.LevelSetpoint") == "20.0"


def test_s7(server):
    server("s7", "--port", "11102", port=11102)
    out = client("s7-client", "--port", "11102", "write", "Plant.Valve1.Position", "9")
    assert value_of(out, "Plant.Valve1.Position") == "9"


def wait_udp_bacnet(port, timeout=15.0):
    from bacnet.client import Client

    end = time.time() + timeout
    while time.time() < end:
        if Client("127.0.0.1", port).who_is(wait=0.3):
            return
    raise TimeoutError(f"BACnet port {port} tidak menjawab Who-Is")


def test_bacnet(server):
    server("bacnet", "--port", "47908")
    wait_udp_bacnet(47908)
    out = client("bacnet-client", "--port", "47908", "whois")
    assert "I-Am device 1234" in out
    out = client("bacnet-client", "--port", "47908", "write", "Plant.Tank1.LevelSetpoint", "42.5", "--priority", "8")
    assert value_of(out, "Plant.Tank1.LevelSetpoint") == "42.5"
    out = client("bacnet-client", "--port", "47908", "read", "AV:1", "priority-array")
    assert "None, 42.5, None" in out
    out = client("bacnet-client", "--port", "47908", "relinquish", "Plant.Tank1.LevelSetpoint", "--priority", "8")
    assert value_of(out, "Plant.Tank1.LevelSetpoint") == "75"  # kembali ke relinquish-default
    out = client("bacnet-client", "--port", "47908", "write", "Plant.Pump1.Start", "1")
    assert value_of(out, "Plant.Pump1.Start") == "1"
    out = client("bacnet-client", "--port", "47908")
    assert float(value_of(out, "Plant.Meter1.Voltage")) > 200
    r = subprocess.run(RUN + ["bacnet-client", "--port", "47908", "write", "Plant.Tank1.Level", "1"],
                       capture_output=True, text=True, timeout=30)
    assert r.returncode != 0 and "code=40" in r.stderr  # write-access-denied


def test_bacnet_routed_and_cov(server):
    server("bacnet", "--port", "47909", "--network", "5", "--mac", "7", "--device-id", "77")
    time.sleep(1.0)
    out = client("bacnet-client", "--port", "47909", "--dnet", "5", "--dadr", "7", "--device-id", "77", "read", "AI:1")
    assert "analog-input:1 present-value" in out
    # tanpa DNET/DADR perangkat di network 5 tidak menjawab
    r = subprocess.run(RUN + ["bacnet-client", "--port", "47909", "--device-id", "77", "read", "AI:1"],
                       capture_output=True, text=True, timeout=30)
    assert r.returncode != 0
    out = client("bacnet-client", "--port", "47909", "--dnet", "5", "--dadr", "7", "--device-id", "77",
                 "--seconds", "3", "cov", "Plant.Status.Heartbeat")
    assert int(out.split()[-3]) >= 2  # notifikasi awal + perubahan counter
