# OPC HDA Emulator

Server **OPC Historical Data Access 1.20** (OPC Classic, COM/DCOM) untuk simulasi historian.
Aplikasi terpisah dari [OPC DA Emulator](../opc-da), tapi memakai konfigurasi tag yang sama
([`emulators/common/tags.yaml`](../common/tags.yaml)).

| | |
|---|---|
| ProgID | `OTEmulator.OpcHda.1` (version independent: `OTEmulator.OpcHda`) |
| CLSID | `{B8E2F4D1-7C3A-4E59-A1D6-5F2C8B9E0A73}` |
| Kategori | OPC HDA 1.0 |
| Platform | Windows, .NET Framework 4.8, proses x86 (out-of-process `LocalServer32`) |

## Dari mana datanya?

Setiap tag punya fungsi simulasi terhadap waktu (sine, ramp, random, square, counter, constant), jadi
history dihitung langsung untuk rentang waktu berapa pun, tanpa database. Nilainya sama persis dengan
yang dilayani OPC DA Emulator pada waktu yang sama.

- Sampel raw ada di grid tetap tiap **10 detik** (atur dengan `settings.hda_raw_interval_s` di tags.yaml),
  sampai waktu sekarang. Waktu di masa depan menghasilkan `OPC_S_NODATA`.
- Nilai yang ditulis client ke OPC DA tidak masuk ke history (dua proses terpisah).

## Fitur

- `IOPCHDA_Server`: daftar atribut item, daftar aggregate, status historian, item handle, validasi item,
  browser dengan filter atribut (misalnya `ITEMID = *Tank*`).
- `IOPCHDA_Browser`: browse hierarkis (titik di nama tag = folder), mode Branch/Leaf/Flat/Items.
- `IOPCHDA_SyncRead`:
  - **ReadRaw**: urutan maju/mundur, `bBounds`, batas jumlah nilai (`OPC_S_MOREDATA`), maksimum 100.000 nilai per item.
  - **ReadProcessed**: 23 aggregate: Interpolative, Total, Average, Time Average, Count, Standard Deviation,
    Minimum/Maximum (dan Actual Time), Start, End, Delta, Regression Slope/Constant/Deviation, Variance,
    Range, Duration Good/Bad, Percent Good/Bad, Worst Quality.
  - **ReadAtTime**: nilai raw jika tepat di grid, selain itu interpolasi linear (atau stepped untuk bool/integer/counter).
  - **ReadAttribute**: Data Type, Description, Eng Units, Stepped, Archiving, Normal Max/Min, Item ID.
  - **ReadModified**: selalu kosong (history tidak pernah diedit).
- Waktu relatif OPC HDA: `NOW`, `SECOND`, `MINUTE`, `HOUR`, `DAY`, `WEEK`, `MONTH`, `YEAR` dengan offset
  `S`, `M` (menit), `H`, `D`, `W`, `MO`, `Y`, contoh `NOW-1H`, `DAY-1D+6H`. Juga tanggal absolut.
- `IOPCCommon` dan `IOPCShutdown`.

Belum ada: async read (`IOPCHDA_AsyncRead`), update/insert/delete data, anotasi, playback.

## Instalasi dan menjalankan

Sama seperti OPC DA Emulator:

1. Pasang **OPC Core Components** dari OPC Foundation (proxy/stub DCOM untuk antarmuka HDA).
2. Unduh artifact **opc-classic-emulators** dari tab *Actions*, taruh folder `OpcHdaEmulator` di lokasi tetap.
3. Jalankan **`register.cmd` sebagai Administrator** (`OpcHdaEmulator.exe /regserver`).
4. Jalankan `OpcHdaEmulator.exe` (atau biarkan COM yang menjalankannya saat client connect).
   `--config <file>` untuk tags.yaml lain, `--verbose` untuk log tiap panggilan.

Pengaturan DCOM untuk akses dari komputer lain sama dengan yang dijelaskan di [README OPC DA](../opc-da/README.md#akses-remote-dcom).

## Test dengan client

**Matrikon OPC HDA Explorer** (gratis):

1. Connect ke `OTEmulator.OpcHda.1`.
2. Browse `Plant` → tambahkan item, misalnya `Plant.Tank1.Level`.
3. *Read Raw* dengan Start `NOW-1H`, End `NOW` → 360 nilai (grid 10 detik).
4. *Read Processed* dengan aggregate *Average* dan resample 10 menit → 6 nilai.

[OPC Fusion](https://github.com/sanseru/OpcFusion) (driver HDA-nya) juga bisa dipakai.

## Build dari source

```
cd emulators
dotnet build opc-hda/OpcHdaEmulator.csproj -c Release
```

Hasil di `opc-hda/bin/Release/net48/`. Test ada di [`../opc-tests`](../opc-tests).
