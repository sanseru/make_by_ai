#!/usr/bin/env bash
# Pasang lab OT (emulator + OpcFusion demo + HTTPS) di VPS Ubuntu/Debian dengan Docker.
# Jalankan sebagai user biasa yang punya sudo (bukan root), di VPS:
#
#   curl -fsSL https://raw.githubusercontent.com/sanseru/make_by_ai/ccr-7eedc327-qj691w/deploy/setup-vps.sh -o setup-vps.sh
#   bash setup-vps.sh
#
# Aman dijalankan ulang: repo di-update (git pull), .env yang sudah ada tidak ditimpa, data OpcFusion tetap.
# Variabel opsional: OTLAB_DIR (default ~/otlab), EMU_BRANCH, OF_BRANCH, DOMAIN, EMU_ALLOW_IPS.
set -euo pipefail
trap 'echo "GAGAL di baris $LINENO: $BASH_COMMAND (exit $?)" >&2' ERR

OTLAB_DIR="${OTLAB_DIR:-$HOME/otlab}"
EMU_REPO="https://github.com/sanseru/make_by_ai.git"
EMU_BRANCH="${EMU_BRANCH:-ccr-7eedc327-qj691w}"
OF_REPO="git@github-opcfusion:sanseru/OpcFusion.git"   # repo privat: dibaca lewat deploy key (read-only)
OF_BRANCH="${OF_BRANCH:-main}"
DEFAULT_DOMAIN="opfusion.harislukman.my.id"

say() { printf '\n\033[1;36m== %s\033[0m\n' "$*"; }
SUDO=""; [ "$(id -u)" = 0 ] || SUDO="sudo"

# ---------------------------------------------------------------- 1. paket dasar + Docker
say "1/7 Docker"
$SUDO apt-get update -qq
$SUDO apt-get install -y -qq git curl ca-certificates openssl iproute2 iptables >/dev/null
if ! command -v docker >/dev/null || ! docker compose version >/dev/null 2>&1; then
  # Skrip resmi Docker (Docker Engine + compose plugin, open source).
  curl -fsSL https://get.docker.com | $SUDO sh
fi
$SUDO systemctl enable --now docker >/dev/null
DOCKER="docker"; docker info >/dev/null 2>&1 || DOCKER="$SUDO docker"
$DOCKER compose version

# ---------------------------------------------------------------- 2. swap (build .NET butuh RAM)
mem_mb=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
if [ "$mem_mb" -lt 3000 ] && [ "$(swapon --show | wc -l)" -eq 0 ]; then
  say "2/7 RAM ${mem_mb} MB: membuat swap 2 GB untuk proses build"
  $SUDO fallocate -l 2G /swapfile && $SUDO chmod 600 /swapfile && $SUDO mkswap /swapfile >/dev/null && $SUDO swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' | $SUDO tee -a /etc/fstab >/dev/null
else
  say "2/7 RAM ${mem_mb} MB, swap OK"
fi

# ---------------------------------------------------------------- 3. repo emulator (publik)
say "3/7 Repo emulator (make_by_ai, branch $EMU_BRANCH)"
mkdir -p "$OTLAB_DIR"
if [ -d "$OTLAB_DIR/make_by_ai/.git" ]; then
  git -C "$OTLAB_DIR/make_by_ai" fetch -q origin "$EMU_BRANCH" && git -C "$OTLAB_DIR/make_by_ai" checkout -q -B "$EMU_BRANCH" FETCH_HEAD
else
  git clone -q -b "$EMU_BRANCH" "$EMU_REPO" "$OTLAB_DIR/make_by_ai"
fi

# ---------------------------------------------------------------- 4. repo OpcFusion (privat, deploy key)
say "4/7 Repo OpcFusion (privat, branch $OF_BRANCH)"
KEY="$HOME/.ssh/otlab_opcfusion"
mkdir -p "$HOME/.ssh" && chmod 700 "$HOME/.ssh"
[ -f "$KEY" ] || ssh-keygen -q -t ed25519 -N "" -C "otlab-vps-deploy-key" -f "$KEY"
# GitHub lewat ssh.github.com:443 (jalan juga bila port 22 keluar diblokir penyedia VPS).
# Config SSH tersendiri, ~/.ssh/config milik Anda tidak diubah.
printf 'Host github-opcfusion\n  HostName ssh.github.com\n  Port 443\n  User git\n  IdentityFile %s\n  IdentitiesOnly yes\n  StrictHostKeyChecking accept-new\n  UserKnownHostsFile %s\n' \
  "$KEY" "$HOME/.ssh/otlab_known_hosts" > "$HOME/.ssh/otlab_config"
chmod 600 "$HOME/.ssh/otlab_config"
export GIT_SSH_COMMAND="ssh -F $HOME/.ssh/otlab_config"
until git ls-remote "$OF_REPO" >/dev/null 2>/tmp/otlab-git.err; do
  grep -v "^Warning: Permanently added" /tmp/otlab-git.err | tail -2 >&2 || true
  echo
  echo "Repo OpcFusion privat. Tambahkan deploy key (read-only) ini di:"
  echo "  https://github.com/sanseru/OpcFusion/settings/keys/new   (Title: otlab-vps, JANGAN centang write access)"
  echo
  cat "$KEY.pub"
  echo
  read -r -p "Tekan Enter setelah key ditambahkan... " _ </dev/tty
done
if [ -d "$OTLAB_DIR/OpcFusion/.git" ]; then
  git -C "$OTLAB_DIR/OpcFusion" fetch -q origin "$OF_BRANCH" && git -C "$OTLAB_DIR/OpcFusion" checkout -q -B "$OF_BRANCH" FETCH_HEAD
else
  git clone -q -b "$OF_BRANCH" "$OF_REPO" "$OTLAB_DIR/OpcFusion"
fi

# ---------------------------------------------------------------- 5. .env
DEPLOY="$OTLAB_DIR/make_by_ai/deploy"
cd "$DEPLOY"
if [ ! -f .env ]; then
  say "5/7 Konfigurasi (.env)"
  domain="${DOMAIN:-}"
  [ -n "$domain" ] || read -r -p "Domain web OpcFusion [$DEFAULT_DOMAIN]: " domain </dev/tty
  domain="${domain:-$DEFAULT_DOMAIN}"
  allow="${EMU_ALLOW_IPS-}"
  if [ -z "${EMU_ALLOW_IPS+x}" ]; then
    echo "Port emulator (502, 102, 4840, 20000, ...) tidak punya login."
    read -r -p "Batasi ke IP/CIDR tertentu? (pisahkan spasi, kosong = terbuka untuk semua): " allow </dev/tty
  fi
  pass="Of-$(openssl rand -base64 18 | tr -dc 'A-Za-z0-9' | head -c 16)"
  sed -e "s|^DOMAIN=.*|DOMAIN=$domain|" -e "s|^OPCFUSION_ADMIN_PASSWORD=.*|OPCFUSION_ADMIN_PASSWORD=$pass|" \
      -e "s|^EMU_ALLOW_IPS=.*|EMU_ALLOW_IPS=\"$allow\"|" .env.example > .env
  chmod 600 .env
else
  say "5/7 .env sudah ada, dipakai apa adanya"
fi
# Subnet Docker internal: pilih yang belum dipakai network Docker lain / route host (sekali, disimpan di .env).
if ! grep -q '^OTLAB_SUBNET=' .env; then
  used="$(ip -4 route | awk '{print $1}'; $DOCKER network inspect $($DOCKER network ls -q) --format '{{range .IPAM.Config}}{{.Subnet}} {{end}}' 2>/dev/null | grep -v '^otlab' || true)"
  for cand in 10.213.47.0/24 10.231.89.0/24 172.29.231.0/24 192.168.231.0/24; do
    prefix="${cand%.0/24}."
    if ! printf '%s\n' $used | grep -q "^${prefix}"; then echo "OTLAB_SUBNET=$cand" >> .env; break; fi
  done
fi
set_env() { if grep -q "^$1=" .env; then sed -i "s|^$1=.*|$1=$2|" .env; else echo "$1=$2" >> .env; fi; }
# Port yang dipakai program lain (bukan container lab ini, yang dihentikan dulu).
$DOCKER compose down --remove-orphans >/dev/null 2>&1 || true
busy() { $SUDO ss -Hlntu "sport = :$1" | grep -q .; }
busy_by() { $SUDO ss -Hlntup "sport = :$1" | grep -o 'users:(("[^"]*' | head -1 | sed 's/.*"//' || true; }

# Reverse proxy: Caddy di 80/443, atau nginx yang sudah ada di VPS.
PROXY=caddy
if busy 80 || busy 443; then
  holder="$(busy_by 443)"; [ -n "$holder" ] || holder="$(busy_by 80)"
  if [ "$holder" = nginx ] || command -v nginx >/dev/null; then
    PROXY=nginx; set_env COMPOSE_PROFILES ""
    echo "Port 80/443 dipakai nginx: OpcFusion dipasang sebagai site nginx baru (Caddy tidak dipakai)."
  else
    echo "Port 80/443 dipakai '$holder' (bukan nginx). Hentikan program itu, atau set HTTP_PORT/HTTPS_PORT di .env." >&2
    exit 1
  fi
elif ! grep -q '^COMPOSE_PROFILES=' .env; then
  set_env COMPOSE_PROFILES caddy
fi

# Port emulator yang bentrok dipindah ke port bebas berikutnya (disimpan di .env).
for pair in MODBUS_PORT:502 MODBUS_RTU_PORT:5021 OPCUA_PORT:4840 OPCFUSION_UA_PORT:4841 MQTT_PORT:1883 IEC104_PORT:2404 \
            IEC101_PORT:2405 DNP3_PORT:20000 ENIP_PORT:44818 MELSEC_PORT:5007 FINS_PORT:9600 S7_PORT:102 OPCFUSION_WEB_PORT:5080; do
  var="${pair%%:*}"; def="${pair#*:}"
  cur="$(grep "^$var=" .env | cut -d= -f2 || true)"; cur="${cur:-$def}"
  if busy "$cur"; then
    new=$((cur + 1)); while busy "$new"; do new=$((new + 1)); done
    echo "Port $cur ($var) dipakai '$(busy_by "$cur")' -> memakai $new"
    set_env "$var" "$new"
  fi
done
set -a; . ./.env; set +a

# ---------------------------------------------------------------- 6. firewall
say "6/7 Firewall"
$SUDO install -m 755 "$DEPLOY/firewall.sh" /usr/local/sbin/otlab-firewall
EMU_PORTS="${MODBUS_PORT:-502}/tcp ${MODBUS_RTU_PORT:-5021}/tcp ${OPCUA_PORT:-4840}/tcp ${OPCFUSION_UA_PORT:-4841}/tcp ${MQTT_PORT:-1883}/tcp ${IEC104_PORT:-2404}/tcp ${IEC101_PORT:-2405}/tcp ${DNP3_PORT:-20000}/tcp ${ENIP_PORT:-44818}/tcp ${ENIP_PORT:-44818}/udp ${MELSEC_PORT:-5007}/tcp ${MELSEC_PORT:-5007}/udp ${FINS_PORT:-9600}/tcp ${FINS_PORT:-9600}/udp ${S7_PORT:-102}/tcp"
printf 'EMU_ALLOW_IPS="%s"\nEMU_PORTS="%s"\n' "${EMU_ALLOW_IPS:-}" "$EMU_PORTS" | $SUDO tee /etc/default/otlab-firewall >/dev/null
$SUDO tee /etc/systemd/system/otlab-firewall.service >/dev/null <<'UNIT'
[Unit]
Description=OT lab: batasi akses port emulator (chain DOCKER-USER)
After=docker.service
Requires=docker.service
[Service]
Type=oneshot
RemainAfterExit=yes
EnvironmentFile=-/etc/default/otlab-firewall
ExecStart=/usr/local/sbin/otlab-firewall
[Install]
WantedBy=multi-user.target
UNIT
$SUDO systemctl daemon-reload
$SUDO systemctl enable otlab-firewall >/dev/null 2>&1
$SUDO systemctl restart otlab-firewall
if command -v ufw >/dev/null && $SUDO ufw status | grep -q "Status: active"; then
  $SUDO ufw allow 80/tcp >/dev/null; $SUDO ufw allow 443/tcp >/dev/null; $SUDO ufw allow 443/udp >/dev/null
  echo "ufw aktif: port 80/443 dibuka."
fi

# ---------------------------------------------------------------- 7. jalankan
say "7/7 Build & start (build pertama bisa 5-15 menit)"
$DOCKER compose up -d --build --remove-orphans

if [ "$PROXY" = nginx ]; then
  say "Site nginx + sertifikat HTTPS untuk $DOMAIN"
  if [ -d /etc/nginx/sites-available ]; then CONF=/etc/nginx/sites-available/otlab-opcfusion.conf; else CONF=/etc/nginx/conf.d/otlab-opcfusion.conf; fi
  if [ ! -f "$CONF" ]; then   # sekali saja: certbot menambahkan blok 443 ke file ini
    sed -e "s|__DOMAIN__|$DOMAIN|g" -e "s|__PORT__|${OPCFUSION_WEB_PORT:-5080}|g" "$DEPLOY/nginx-opcfusion.conf" | $SUDO tee "$CONF" >/dev/null
    [ -d /etc/nginx/sites-enabled ] && $SUDO ln -sf "$CONF" /etc/nginx/sites-enabled/otlab-opcfusion.conf
  fi
  $SUDO nginx -t && $SUDO systemctl reload nginx
  command -v certbot >/dev/null || $SUDO apt-get install -y -qq certbot python3-certbot-nginx >/dev/null
  if ! $SUDO certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --register-unsafely-without-email --redirect --keep-until-expiring; then
    echo "certbot gagal (record A $DOMAIN sudah ke VPS ini?). Web tetap bisa lewat http://$DOMAIN; ulangi: sudo certbot --nginx -d $DOMAIN" >&2
  fi
fi
sleep 5
$DOCKER compose ps --format 'table {{.Service}}\t{{.Status}}'

ip4=$(curl -fsS4 https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')
cat <<INFO

=====================================================================
 Web OpcFusion : https://$DOMAIN   (record A domain harus ke $ip4)
 Login pertama : $OPCFUSION_ADMIN_USER / $OPCFUSION_ADMIN_PASSWORD   (wajib ganti saat login pertama)
                 (password awal ini tersimpan di $DEPLOY/.env)
 Emulator      : Modbus TCP $ip4:${MODBUS_PORT:-502} | RTU-over-TCP :${MODBUS_RTU_PORT:-5021} | OPC UA opc.tcp://$ip4:${OPCUA_PORT:-4840}/emulator/
                 MQTT :${MQTT_PORT:-1883} | IEC 104 :${IEC104_PORT:-2404} | IEC 101 :${IEC101_PORT:-2405} | DNP3 :${DNP3_PORT:-20000}
                 EtherNet/IP :${ENIP_PORT:-44818} | MELSEC :${MELSEC_PORT:-5007} | FINS :${FINS_PORT:-9600} | S7 :${S7_PORT:-102}
                 OPC UA server OpcFusion :${OPCFUSION_UA_PORT:-4841}
 Akses emulator: ${EMU_ALLOW_IPS:-semua IP (tanpa pembatasan)}
 Log           : cd $DEPLOY && docker compose logs -f opcfusion
 Update        : bash $0   (jalankan ulang skrip ini)
=====================================================================
INFO
