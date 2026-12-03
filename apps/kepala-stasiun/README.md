# Kepala Stasiun Nusantara 🚆

Game Android (orisinal) tentang mengatur stasiun kereta api di Indonesia: atur wesel & sinyal,
masukkan kereta ke jalur yang tepat, berangkatkan tepat waktu, upgrade stasiun, lalu pindah tugas
ke stasiun yang lebih besar. Progres tidak ada akhirnya.

## Cara main singkat
1. Kereta berhenti di **sinyal masuk** (merah). Ketuk keretanya / kartunya di bawah layar.
2. Jalur yang bisa dipakai menyala **hijau**. Ketuk jalurnya: wesel berpindah, sinyal kuning → hijau.
3. Setelah naik-turun penumpang selesai, ketuk kereta untuk memberi **sinyal berangkat**.
4. Interlocking menolak rute yang **bersilangan** dengan rute lain di wesel yang sama.

## Isi game (v1.0)
- **Stasiun & karier:** Halte (2 jalur) → Stasiun Kecil → Kelas II → Kelas I → Stasiun Besar → Hub Koridor (8 jalur),
  lalu koridor baru dibuat otomatis tanpa batas. Pindah tugas memberi Reputasi (+10% pendapatan permanen).
- **Level stasiun:** jumlah kereta per dinas = dasar × 1,07^(level−1) (maks ×1,6) × faktor event; gangguan makin sering.
- **Jenis kereta:** Komuter, Lokal, Barang (langsung), Antarkota (butuh peron panjang), Kilat (langsung, paling ketat).
- **Upgrade (biaya = dasar × 1,5^level):** tambah jalur, perpanjang peron, interlocking elektrik, gerbang e-money,
  fasilitas (kanopi/eskalator/toilet), kios UMKM (pendapatan pasif & offline), Asisten PPKA (otomatis), CCTV & perawatan.
- **Skor:** tepat waktu (≤ 2 menit), kepuasan penumpang, pendapatan; 1–3 bintang per dinas.
- **Tantangan (bisa dimatikan di menu utama):** gangguan & krisis (wesel macet, banjir, sinyal rusak, kereta mogok) serta
  susulan Kilat & persilangan di lintas jalur tunggal. Konsep fitur berikutnya ada di [KONSEP.md](KONSEP.md).
- **Fitur harian:** misi harian, prestasi, rekor skor, event musiman (Nataru, mudik Lebaran, libur sekolah, akhir pekan),
  pendapatan offline dari kios.

## Struktur
| Path | Isi |
|---|---|
| `web/` | Game HTML5 (canvas). `js/sim.js` = logika murni, `js/ui.js` = tampilan & menu, `js/audio.js` = efek suara |
| `app/` | Pembungkus Android (WebView, Java, tanpa library tambahan). Folder `web/` dibundel sebagai asset |
| `tests/sim.test.js` | Test logika (jadwal, interlocking, bebas deadlock, ekonomi, progres) |

## Menjalankan
- **Di browser:** buka `web/index.html` (paling enak mode landscape / jendela lebar).
- **Test:** `node tests/sim.test.js`
- **APK lokal:** `./gradlew assembleRelease` → `app/build/outputs/apk/release/app-release.apk`
- **APK via GitHub Actions:** workflow `Build Kepala Stasiun APK` jalan otomatis setiap ada perubahan di folder ini.
  APK ada di bagian *Artifacts* (`KepalaStasiun-apk`) pada halaman run. Saat masuk ke branch utama, APK juga
  dipublikasikan sebagai pre-release di halaman *Releases*.

APK ditandatangani dengan keystore tetap di repo (`app/kepala-stasiun-debug.keystore`) supaya update bisa di-install
menimpa versi lama tanpa kehilangan progres. Ganti dengan kunci sendiri sebelum rilis ke Play Store.
