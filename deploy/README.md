# Lab OT di VPS (Docker)

Menjalankan semua emulator Linux dari `emulators/` + **OpcFusion** sebagai demo (sudah terhubung ke
emulator OPC UA dan Modbus) + **Caddy** sebagai reverse proxy HTTPS (sertifikat Let's Encrypt otomatis).

OPC DA / HDA **tidak** ikut: keduanya COM/DCOM Windows (lihat `emulators/opc-da`, `emulators/opc-hda`).
OpcFusion di Linux berjalan tanpa driver DA/HDA; OPC UA, Modbus, Calc, historian, alarm, analytics dan web UI tetap ada.

## Cara cepat

Di VPS (Ubuntu/Debian, user dengan sudo):

```bash
curl -fsSL https://raw.githubusercontent.com/sanseru/make_by_ai/ccr-7eedc327-qj691w/deploy/setup-vps.sh -o setup-vps.sh
bash setup-vps.sh
```

Skrip ini: memasang Docker, membuat swap bila RAM < 3 GB, clone kedua repo ke `~/otlab/`, membuat deploy key
read-only untuk repo privat OpcFusion (Anda menempelkannya di GitHub → Settings → Deploy keys), menulis `.env`
(password admin awal acak), memasang firewall port emulator, lalu `docker compose up -d --build`.
Jalankan ulang skrip yang sama untuk update.

Bila port 80/443 sudah dipakai **nginx** di VPS, skrip tidak memakai Caddy: OpcFusion dipasang sebagai site nginx
baru (`nginx-opcfusion.conf`, upstream `127.0.0.1:5080`) dan sertifikat dibuat dengan `certbot --nginx`.
Port emulator yang sudah dipakai program lain (mis. Mosquitto di 1883) otomatis dipindah ke port bebas berikutnya
dan dicatat di `.env` (`MQTT_PORT=1884`, dst.); ringkasan di akhir skrip menampilkan port yang dipakai.

Sebelumnya: arahkan record **A** domain (mis. `opfusion.harislukman.my.id`) ke IP VPS, dan buka port 80 + 443
di firewall penyedia VPS (Let's Encrypt butuh keduanya).

## Isi folder

| File | Fungsi |
|---|---|
| `docker-compose.yml` | Menggabungkan `../emulators/docker-compose.yml` + OpcFusion + Caddy (proyek compose `otlab`) |
| `Caddyfile` | HTTPS untuk `$DOMAIN` → `opcfusion:5080` (profil `caddy`) |
| `nginx-opcfusion.conf` | Site nginx bila VPS sudah memakai nginx di 80/443 |
| `opcfusion-demo.json` | Konfigurasi awal OpcFusion: koneksi `Emulator-OPCUA` dan `Emulator-Modbus`, 17 tag masing-masing. Hanya dipakai saat start pertama (volume data kosong) |
| `.env.example` | Domain, admin awal, port, IP yang diizinkan |
| `firewall.sh` | Membatasi port emulator ke IP tertentu lewat chain `DOCKER-USER` |
| `setup-vps.sh` | Instalasi otomatis di VPS |

## Port

| Port | Layanan |
|---|---|
| 80, 443 | Web OpcFusion (Caddy, HTTPS) |
| 502 / 5021 | Modbus TCP / RTU-over-TCP |
| 4840 | OPC UA emulator (`opc.tcp://<ip>:4840/emulator/`) |
| 4841 | OPC UA server milik OpcFusion (semua tag gateway) |
| 1883 | MQTT (Mosquitto) + Sparkplug B |
| 2404 / 2405 | IEC 60870-5-104 / 101 (lewat TCP) |
| 20000 | DNP3 |
| 44818 tcp+udp | EtherNet/IP |
| 5007 tcp+udp | MELSEC MC 3E |
| 9600 tcp+udp | Omron FINS |
| 102 | Siemens S7comm |

Protokol industri ini **tidak punya login** dan sebagian tag bisa ditulis. Port yang dipublish Docker
**melewati ufw**, jadi gunakan `firewall.sh` (dipasang sebagai service `otlab-firewall`):

```bash
sudo nano /etc/default/otlab-firewall      # EMU_ALLOW_IPS="1.2.3.4 10.0.0.0/8"  (kosong = terbuka)
sudo systemctl restart otlab-firewall
```

Atau set `EMU_BIND=127.0.0.1` di `.env` agar emulator hanya bisa diakses dari VPS sendiri (OpcFusion tetap
bisa, karena lewat jaringan internal Docker).

## Login OpcFusion

Admin pertama dibuat dari `OPCFUSION_ADMIN_USER` / `OPCFUSION_ADMIN_PASSWORD` di `.env` saat start pertama,
dan password wajib diganti saat login pertama. Untuk reset admin:

```bash
cd ~/otlab/make_by_ai/deploy
docker compose stop opcfusion
docker compose run --rm opcfusion --reset-admin admin 'PasswordBaru123!'
docker compose start opcfusion
```

## Perintah berguna

```bash
cd ~/otlab/make_by_ai/deploy
docker compose ps                       # status
docker compose logs -f opcfusion caddy  # log
docker compose restart modbus           # restart satu emulator
docker compose down                     # stop semua (data tetap di volume)
docker compose down -v                  # stop + HAPUS data (OpcFusion akan di-seed ulang)
```

Tag simulasi diatur di `emulators/common/tags.yaml` (di-mount ke semua emulator; restart setelah mengubah).

## Uji tanpa VPS

Di PC dengan Docker: `cp .env.example .env`, isi `DOMAIN=localhost` dan password, lalu
`docker compose up -d --build` dan buka https://localhost (sertifikat lokal Caddy, browser akan memperingatkan).
