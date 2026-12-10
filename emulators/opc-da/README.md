# OPC DA Emulator

Server **OPC Data Access 2.05a** (OPC Classic, COM/DCOM) untuk simulasi. Datanya diambil dari
konfigurasi tag bersama [`emulators/common/tags.yaml`](../common/tags.yaml), jadi nilai yang sama
juga dilayani emulator protokol lain di repo ini (Modbus, OPC UA, MQTT, IEC 104, DNP3, ...).

| | |
|---|---|
| ProgID | `OTEmulator.OpcDa.1` (version independent: `OTEmulator.OpcDa`) |
| CLSID | `{6F3C1B7A-2D4E-4C8B-9E51-0A7D3E2B9C41}` |
| Kategori | OPC DA 1.0 dan 2.0 (terlihat di OPCEnum / daftar server client) |
| Platform | Windows, .NET Framework 4.8, proses x86 (out-of-process `LocalServer32`) |

## Fitur

- **Browse** hierarkis (`IOPCBrowseServerAddressSpace`): titik di nama tag = folder, contoh `Plant.Tank1.Level`.
  Filter nama (`*`, `?`, `#`), tipe data dan hak akses didukung.
- **Item properties** (`IOPCItemProperties`): tipe kanonik, nilai, quality, timestamp, hak akses,
  scan rate, satuan EU, deskripsi, High/Low EU.
- **Group** (`IOPCGroupStateMgt`, `IOPCItemMgt`): update rate (minimum 100 ms), deadband persen,
  aktif/nonaktif per group dan per item, konversi tipe data yang diminta client (`vtRequestedDataType`).
- **Sync I/O** (`IOPCSyncIO`) dan **Async I/O 2.0** (`IOPCAsyncIO2` + `IOPCDataCallback`):
  read, write, refresh, cancel, dan subscription `OnDataChange`.
- **Write**: hanya tag dengan `writable: true`. Tag tanpa simulasi menyimpan nilai yang ditulis;
  tag yang disimulasikan memakai nilai tulisan sampai tick update berikutnya lalu lanjut simulasi.
- `IOPCCommon` dan `IOPCShutdown` (client diberi tahu saat server ditutup).

Belum ada: OPC DA 3.0 (`IOPCBrowse`, `IOPCItemIO`, `IOPCSyncIO2`), public group, `IEnumOPCItemAttributes`.
Client modern biasanya otomatis fallback ke antarmuka DA 2.0.

## Instalasi

1. **Pasang OPC Core Components** (proxy/stub DCOM untuk antarmuka OPC dan OPCEnum) dari OPC Foundation.
   Biasanya sudah terpasang jika komputer pernah memasang Matrikon OPC Explorer, KEPServerEX, dll.
   Tanpa ini client di proses lain tidak bisa memanggil antarmuka OPC.
2. Ambil build: unduh artifact **opc-classic-emulators** dari tab *Actions* (workflow
   *OPC DA/HDA emulators (Windows)*), atau build sendiri (lihat di bawah).
3. Taruh foldernya di lokasi tetap (misalnya `C:\OTEmulator\OpcDaEmulator`), karena path exe dicatat di registry.
4. Jalankan **`register.cmd` sebagai Administrator** (atau `OpcDaEmulator.exe /regserver`).
   Untuk menghapus: `unregister.cmd` / `OpcDaEmulator.exe /unregserver`.

## Menjalankan

- Jalankan `OpcDaEmulator.exe` (jendela console). Client yang connect akan dilayani proses ini;
  console menampilkan status tiap 10 detik. Tekan `V` untuk log detail tiap panggilan, `Q` untuk berhenti.
- Atau biarkan COM yang menjalankannya: saat client connect, Windows menjalankan exe dengan
  `-Embedding`, dan proses keluar sendiri setelah client terakhir putus.

Opsi:

```
OpcDaEmulator.exe --config D:\path\tags.yaml   # file tag lain
OpcDaEmulator.exe --verbose                    # log setiap panggilan client
```

Urutan pencarian konfigurasi: `--config`, `tags.yaml` di folder exe, `emulators/common/tags.yaml`
(dicari ke folder atas), lalu set tag bawaan.

## Test dengan client

**Matrikon OPC Explorer** (gratis):

1. *Local* → pilih `OTEmulator.OpcDa.1` → *Connect*.
2. *Add Group* (misal update 1000 ms), lalu *Add Items* → browse `Plant` → pilih tag → *Validate* → *Add*.
3. Nilai sine/ramp/random akan berubah terus. Tag `Plant.Tank1.Setpoint`, `Plant.Tank1.InletValve`,
   `Plant.Line1.Mode` bisa ditulis (*Write Values*).

Client lain yang juga cocok: OPC Expert, KEPServerEX (driver OPC DA client), Prosys OPC Classic client,
atau [OPC Fusion](https://github.com/sanseru/OpcFusion).

## Akses remote (DCOM)

Server memanggil `CoInitializeSecurity` dengan autentikasi *None*, jadi panggilan setelah koneksi tidak
diblokir. Yang tetap perlu diatur di komputer server:

1. `dcomcnfg` → *Component Services* → *Computers* → *My Computer* → *Properties* → *COM Security*:
   tambahkan user client (atau `Everyone` / `ANONYMOUS LOGON` untuk lab) di *Access* dan *Launch and Activation*,
   **Edit Limits** dan **Edit Default**.
2. *DCOM Config* → `OT Emulator OPC DA Server` → *Identity*: pilih *The interactive user* agar console terlihat.
3. Firewall: izinkan `OpcDaEmulator.exe` dan port TCP 135, juga `OpcEnum.exe`.
4. Callback (`OnDataChange`) memanggil balik ke komputer client, jadi aturan DCOM yang sama juga perlu di sisi client,
   atau pakai mode polling (sync read) di client.

Gunakan hanya di jaringan lab/test.

## Build dari source

Butuh Windows dengan .NET SDK (6+) dan .NET Framework 4.8 Developer Pack (sudah ada di Visual Studio 2022):

```
cd emulators
dotnet build opc-da/OpcDaEmulator.csproj -c Release
dotnet build opc-tests/OpcClassic.Tests.csproj -c Release
opc-tests\bin\Release\net48\OpcClassic.Tests.exe          # test in-process
opc-tests\bin\Release\net48\OpcClassic.Tests.exe --com    # test aktivasi DCOM (setelah /regserver)
```

Hasil: `opc-da/bin/Release/net48/`. Kode bersama dengan emulator HDA ada di [`../opc-common`](../opc-common).
