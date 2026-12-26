# Boarding Kereta

Game Android tentang melancarkan boarding di stasiun kereta: penumpang mencetak boarding pass, diperiksa tiketnya,
menunggu, lewat gate, lalu naik. Kereta yang berangkat penuh dan tepat waktu memberi uang paling banyak.
Versi 0.2: satu stasiun, satu jalur, sampai tiga gerbong, dengan ruang tambahan, biaya operasional, dan risiko bangkrut.

## Cara main
1. Ruang dengan antrean panjang diberi bingkai merah. Kartu berbingkai oranye adalah upgrade yang paling membantu.
2. Gate dibuka 45 detik sebelum berangkat. Ketuk kereta atau **Atur boarding** untuk memperbesar peron.
3. Geser antrean dari satu pintu ke pintu lain supaya semua gerbong terisi merata.
4. Kereta berangkat sendiri sesuai jadwal. Boleh ditahan 10 detik (lebih dari 20 detik dihitung telat), atau diberangkatkan
   lebih awal.

Mode **Santai** membagi penumpang ke pintu secara otomatis, dengan bonus kereta penuh 10%, bukan 25%.

## Logika
- **Seimbang:** semua tahap (promo, cetak, periksa, ruang tunggu, gate) memakai tabel kapasitas yang sama, dalam satuan
  orang per kereta (`CAP` di `sim.js`). Level yang sama berarti seimbang. Meja ke-2 dibuka di level 6, ke-3 di level 11.
- **Laba** = tiket + kios − gaji ruang − biaya gerbong − ganti rugi. Gaji mengikuti kapasitas ruang, jadi ruang yang
  terlalu besar atau gerbong kosong membuat rugi.
- **Bangkrut:** uang minus harus lunas dalam 3 keberangkatan. Kalau tidak, pemain memilih bantuan pusat (sekali saja) atau
  mulai dari awal. Bisa dimatikan di menu; di mode Santai awalnya mati.
- **Hemat:** level ruang bisa diturunkan dari laporan laba, dengan 40% harga kembali.
- Penumpang sabar mengantre 60 detik, lalu kuning, merah (90 detik), dan pulang (120 detik).
- **Pindai wajah** melewati cetak dan periksa; 8% gagal dan tetap harus diperiksa. **VIP** membayar tiket 3×.
- `Game.suggest()` memilih tahap terlemah, lalu gerbong, lalu ruang tambahan.
- Simpanan v0.1 diubah otomatis ke level setara (`fromV1`).

## Struktur
| Path | Isi |
|---|---|
| `web/js/sim.js` | Logika murni, tanpa tampilan |
| `web/js/art.js` | Gambar stasiun dan kereta (SVG) |
| `web/js/ui.js` | Kamera, penumpang (canvas), panel, sentuhan |
| `web/fonts/` | Baloo 2 dan Nunito (SIL Open Font License 1.1), hanya huruf Latin |
| `app/` | Pembungkus Android (WebView), sama seperti Kepala Stasiun |
| `tests/sim.test.js` | Test logika |

## Menjalankan
- **Di browser:** buka `web/index.html` di jendela tegak.
- **Test:** `node tests/sim.test.js`
- **APK:** workflow `Build Boarding Kereta APK` jalan setiap ada perubahan di folder ini. APK ada di *Artifacts*
  (`BoardingKereta-apk`), dan terbit di *Releases* setelah masuk ke branch utama.

APK ditandatangani dengan keystore debug di repo supaya update bisa dipasang menimpa versi lama. Ganti dengan kunci
sendiri sebelum rilis ke Play Store.
