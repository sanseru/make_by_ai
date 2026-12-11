#!/usr/bin/env bash
# Batasi siapa yang boleh mengakses port emulator (Modbus, S7, DNP3, ...) dari internet.
#
# PENTING: port yang dipublish Docker MELEWATI ufw. Skrip ini memasang aturan di chain DOCKER-USER
# (dibaca Docker sebelum aturannya sendiri). Port 80/443 (web OpcFusion) dan SSH tidak disentuh.
#
#   sudo ./firewall.sh "1.2.3.4 5.6.7.0/24"   # hanya IP/CIDR ini yang boleh
#   sudo ./firewall.sh off                     # buka lagi untuk semua (hapus pembatasan)
#
# Dipanggil ulang otomatis setelah Docker start oleh unit systemd otlab-firewall.service (dipasang setup-vps.sh).
set -euo pipefail
ALLOW="${1:-${EMU_ALLOW_IPS:-}}"
CHAIN=OTLAB-EMU
# port host  proto   (OpcFusion OPC UA server = 4841)
PORTS="${EMU_PORTS:-502/tcp 5021/tcp 4840/tcp 4841/tcp 1883/tcp 2404/tcp 2405/tcp 20000/tcp 44818/tcp 44818/udp 5007/tcp 5007/udp 9600/tcp 9600/udp 102/tcp}"

[ "$(id -u)" = 0 ] || { echo "Jalankan dengan sudo." >&2; exit 1; }
IF="${FW_IF:-}"; [ -n "$IF" ] || IF="$(ip route show default | awk '/default/ {print $5; exit}')"
[ -n "$IF" ] || { echo "Interface internet tidak ditemukan." >&2; exit 1; }

iptables -N DOCKER-USER 2>/dev/null || true
iptables -N "$CHAIN" 2>/dev/null || true
iptables -F "$CHAIN"
while iptables -D DOCKER-USER -j "$CHAIN" 2>/dev/null; do :; done

if [ -z "$ALLOW" ] || [ "$ALLOW" = off ]; then
  echo "Port emulator terbuka untuk semua IP (tanpa pembatasan)."
  exit 0
fi

for pp in $PORTS; do
  port="${pp%/*}"; proto="${pp#*/}"
  for src in $ALLOW; do
    iptables -A "$CHAIN" -i "$IF" -p "$proto" -s "$src" -m conntrack --ctorigdstport "$port" --ctdir ORIGINAL -j RETURN
  done
  iptables -A "$CHAIN" -i "$IF" -p "$proto" -m conntrack --ctorigdstport "$port" --ctdir ORIGINAL -j DROP
done
iptables -I DOCKER-USER 1 -j "$CHAIN"
echo "Port emulator hanya untuk: $ALLOW (interface $IF)."
