# Emulator Protokol OT / SCADA

Emulator perangkat lapangan (PLC, RTU, IED, edge gateway) untuk pengujian SCADA, HMI,
historian dan gateway **tanpa hardware**. Semua emulator membaca **satu konfigurasi tag
bersama** ([`common/tags.yaml`](common/tags.yaml)), jadi nilai simulasi yang sama
(level tangki, pompa, meter energi, valve, breaker) bisa dibaca dari protokol mana pun.

| Protokol | Folder | Peran | Port default | Basis | Diuji dengan |
|---|---|---|---|---|---|
| Modbus TCP / RTU / ASCII | [`modbus/`](modbus) | slave | TCP 5020, serial | implementasi sendiri | pymodbus (TCP, RTU, ASCII, serial pty) |
| OPC UA + Historical Access | [`opcua/`](opcua) | server | 4840 | asyncua | asyncua client (read, write, HistoryRead) |
| MQTT + Sparkplug B | [`mqtt_sparkplug/`](mqtt_sparkplug) | edge node | broker 1883 | paho-mqtt + encoder protobuf sendiri | host app Sparkplug (BIRTH, DDATA, DCMD, rebirth) |
| IEC 60870-5-104 | [`iec60870/`](iec60870) | controlled station | 2404 | c104 (lib60870) | c104 client (GI, counter interrogation, command) |
| IEC 60870-5-101 | [`iec60870/`](iec60870) | slave (unbalanced) | serial / TCP 2405 | implementasi sendiri (FT1.2) | master 101 bawaan |
| DNP3 | [`dnp3/`](dnp3) | outstation | 20000 / serial | implementasi sendiri | **master OpenDNP3** (integrity poll, SBO CROB, unsolicited) + master bawaan |
| EtherNet/IP (CIP, Logix) | [`ethernetip/`](ethernetip) | adapter/PLC | 44818 | cpppo | pylogix |
| MELSEC MC (SLMP) 3E/4E | [`melsec_mc/`](melsec_mc) | PLC | 5007 TCP/UDP | implementasi sendiri | pymcprotocol (binary & ASCII) |
| Omron FINS | [`omron_fins/`](omron_fins) | PLC | 9600 UDP & TCP | implementasi sendiri | library `fins` (UDP & TCP) |
| Siemens S7comm | [`s7comm/`](s7comm) | PLC | 102 | python-snap7 | snap7 client |

OPC Classic DA/HDA (Windows/DCOM) dibuat terpisah di `opc-da/` dan `opc-hda/`.
PROFINET IO / PROFIBUS DP / BSAP sengaja tidak dibuat (butuh timing real-time / hardware
fieldbus / dokumentasi tertutup); untuk data PLC Siemens gunakan emulator S7comm.

## Mulai cepat

```bash
cd emulators
python -m venv .venv && . .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install -r requirements.txt

python run.py list            # daftar emulator & client uji
python run.py map             # peta alamat semua tag di semua protokol
python run.py modbus          # jalankan satu emulator
python run.py all             # jalankan semua emulator (port default)
```

Setiap emulator punya client uji, misalnya:

```bash
python run.py modbus-client                                   # baca semua tag
python run.py modbus-client write Plant.Tank1.LevelSetpoint 60
python run.py opcua-client history Plant.Tank1.Level --minutes 5
python run.py dnp3-client --sbo write Plant.Pump1.Start 1
```

Uji otomatis semua emulator: `python -m pytest -q tests` (11 test, sekitar 30 detik).

### Docker

```bash
cd emulators
docker compose up --build
```

`docker-compose.yml` menjalankan semua emulator plus Mosquitto sebagai broker MQTT,
dengan port standar (Modbus 502, S7 102, IEC 104 2404, DNP3 20000, dst.). `common/tags.yaml`
di-mount ke setiap container, jadi cukup edit file itu lalu restart.
Sudah diuji: 12 container jalan dan semua client uji (`run.py *-client`) membaca nilai dari container.
`EMU_BIND=127.0.0.1 docker compose up -d` membatasi port ke mesin lokal.

Untuk VPS (emulator + OpcFusion demo + HTTPS dengan domain) lihat [`../deploy/README.md`](../deploy/README.md).

## Konfigurasi tag (`common/tags.yaml`)

```yaml
settings:
  update_ms: 1000            # interval simulasi
tags:
  - name: Plant.Tank1.Level  # titik = hirarki folder (OPC UA, Sparkplug, JSON MQTT)
    type: float              # bool | int16 | uint16 | int32 | uint32 | float | double
    unit: "%"
    writable: false          # true = client boleh menulis (coil, setpoint, command)
    initial: 50
    sim: {kind: sine, min: 10, max: 90, period: 120}
    addr:                    # opsional: paksa alamat per protokol
      modbus: {address: 100}
      iec104: {ioa: 3100}
```

Jenis simulasi: `constant`, `sine`, `ramp`, `random` (random walk, opsi `step`),
`square` (bool berganti tiap `period/2`), `counter` (tambah `step` tiap `period` detik).

Alamat dibagi otomatis berurutan per protokol; jalankan `python run.py map` untuk melihatnya.
Ringkasnya:

| Protokol | bool | numerik | counter | tulis |
|---|---|---|---|---|
| Modbus | coil & discrete input (alamat sama) | holding & input register (alamat sama), 32-bit = 2 register ABCD | sama dengan numerik | FC05/06/15/16/22/23 ke tag writable; tag read-only dijawab exception 02 |
| IEC 104/101 | M_SP (IOA 1001..) | M_ME_NC float / M_ME_NB scaled (IOA 3001..) | M_IT (IOA 5001..) | C_SC / C_SE_NC / C_SE_NB di IOA status + 1000 |
| DNP3 | g1 (+ g10/g12 jika writable) | g30 (+ g40/g41) | g20 | CROB, analog output (direct operate & SBO) |
| S7 | DB1.DBX0.0.. | DB1.DBB.. (INT/WORD/DINT/DWORD/REAL/LREAL, big-endian) | | db_write |
| MELSEC | M0.. | D0.. (32-bit word rendah dulu) | | batch/random write |
| FINS | W0.00.. | D0.. (32-bit word rendah dulu) | | memory area write |
| EtherNet/IP | `Plant_Pump1_Start` BOOL | `Plant_Tank1_Level` REAL, dst. | | Write Tag |
| OPC UA | `ns=2;s=Plant.Pump1.Start` | `ns=2;s=Plant.Tank1.Level` | | Write attribute Value |
| Sparkplug B | metric `Pump1/Start` di device `Plant` | | | DCMD |

## Catatan per protokol

**Modbus**: framing (`--mode tcp|rtu|ascii`) dan transport (`--port` TCP atau `--serial`)
bisa dikombinasikan, termasuk RTU-over-TCP. `--unit` untuk slave id, `--word-order little`
untuk urutan CDAB.

**OPC UA**: endpoint `opc.tcp://<host>:4840/emulator/`, security None/anonymous. Semua
variabel di-historize; `--history-db file.sqlite` agar histori tetap ada setelah restart.

**MQTT Sparkplug B**: namespace `spBv1.0/<group>/{NBIRTH,DBIRTH,DDATA,NCMD,DCMD}/<edge_node>/<device>`,
report-by-exception dengan alias, `bdSeq` + NDEATH sebagai Last Will. `--json-prefix emulator`
juga mem-publish JSON retained (`emulator/Plant/Tank1/Level`) dan menerima `.../set`.
`--embedded-broker` menjalankan broker amqtt di proses yang sama; untuk pemakaian serius
gunakan Mosquitto/EMQX (amqtt sempat mengirim retained message ke subscriber yang tidak cocok).

**IEC 60870-5-104**: CA default 1, data spontan bertimestamp (M_SP_TB, M_ME_TF, M_ME_TE),
GI, counter interrogation, clock sync.

**IEC 60870-5-101**: mode unbalanced (master polling class 1/2), FCB/FCV dengan retransmisi.
Default: link address 1 byte, COT 1 byte, CA 1 byte, IOA 2 byte (bisa diubah:
`--link-addr-size --cot-size --ca-size --ioa-size`). Mode balanced belum didukung.

**DNP3**: subset Level 2: class 0/1/2/3 poll, event "most recent" dengan konfirmasi,
SELECT/OPERATE/DIRECT_OPERATE(_NR), unsolicited (`--unsolicited`), clear restart IIN,
time sync. Alamat outstation 10, master 1. Belum ada Secure Authentication dan file transfer.

**EtherNet/IP**: Read/Write Tag (termasuk multi-read), ListIdentity, Forward Open.
Upload daftar tag (symbol object) tidak didukung cpppo, jadi client yang wajib
browse tag di awal (mis. pycomm3 `LogixDriver` default) perlu dimatikan fitur browse-nya;
pylogix, Kepware/Ignition dengan nama tag manual berjalan normal.

**S7comm**: rack 0 slot 1. Port 102 butuh root (Linux) atau gunakan `--port 1102` saat uji.

## Port serial virtual

- Linux: `socat -d -d pty,raw,echo=0 pty,raw,echo=0` lalu pakai dua path `/dev/pts/N`
  (satu untuk emulator `--serial`, satu untuk master SCADA).
- Windows: com0com (pasangan COM virtual), mis. emulator di `COM10`, SCADA di `COM11`.
- Gateway serial-over-TCP: jalankan emulator dengan `--port` (tanpa `--serial`) dan pakai
  mode RTU/101/DNP3 di sisi master lewat terminal server.

## Struktur

```
emulators/
  run.py                 launcher (list, map, all, <emulator>, <emulator>-client)
  common/                tagdb (simulasi), addressing (peta alamat), memory, codec, streams (TCP/serial)
  modbus/ opcua/ mqtt_sparkplug/ iec60870/ dnp3/ ethernetip/ melsec_mc/ omron_fins/ s7comm/
  tests/                 uji integrasi semua emulator
  Dockerfile docker-compose.yml docker/mosquitto.conf
```
