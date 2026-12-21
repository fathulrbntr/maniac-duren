# Struktur proyek

Repository `fathulrbntr/maniac-duren` memuat dua aplikasi. Website dan POS mempunyai
pemilik source yang jelas, sedangkan database, pengujian, dan tooling disimpan
sebagai infrastruktur bersama. Tidak ada repository baru atau salinan aplikasi.

## Folder utama

| Folder                 | Isi dan tanggung jawab                                                    |
| ---------------------- | ------------------------------------------------------------------------- |
| `web/`                 | Halaman publik, CSS/JS website, katalog `menu/`, dan foto website         |
| `web/manualbackup/`    | Timbangan, invoice, surat jalan, dan pengeluaran lokal tanpa koneksi POS  |
| `web/rejectrecord/`    | Rekap reject lokal, bukti foto, riwayat, laporan dan cadangan             |
| `web/chatroom/`        | Chat karyawan, grup dan media privat melalui RPC `md_chatroom`            |
| `pos/`                 | Aplikasi operasional, modul per fungsi, aset POS, dan implementasi server |
| `shared/`              | Konfirmasi bersama serta logo yang digunakan website dan POS              |
| `api/`                 | Adapter endpoint Vercel yang meneruskan ke `pos/server/`                  |
| `database/`            | Fondasi SQL, patch, pemeriksaan dan panduan urutan pemasangan             |
| `supabase/migrations/` | Identitas migrasi CLI; salinan patch tertentu diperiksa kesamaannya       |
| `tests/`               | Regresi perilaku, database fixture, browser, dan helper pengujian         |
| `scripts/`             | Build, pemeriksaan arsitektur, dan runner pengujian yang masih aktif      |
| `docs/`                | Panduan aktif serta hasil audit terbaru                                   |
| `dist/`                | Output publik otomatis; tidak diedit atau di-commit                       |

## Folder POS menurut pekerjaan

| Folder               | Contoh pekerjaan                                                             | Pemilik kode utama                                                                        |
| -------------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `pos/cashier/`       | POS cashier, keranjang, pembayaran, shift, void, settlement, antrean offline | `operations-ui.mjs`, `cashier-ui.mjs`, `checkout-outbox.mjs`, `checkout-sync.mjs`         |
| `pos/barang-masuk/`  | Nota supplier, bukti nota, penerimaan, timbang dan antrean scan              | `supplier-notes-ui.mjs`, `receiving-session-ui.mjs`, `scan-queue.mjs`, `scan-session.mjs` |
| `pos/barang-keluar/` | Nota transfer, penyiapan, wholesale, surat jalan dan penyerahan              | `branch-notes-ui.mjs`, `outbound-ui.mjs`, `receipt-shipment.mjs`                          |
| `pos/inventory/`     | Stok tersedia/dikirim, jejak batch, stok awal, opname dan modal batch        | `inventory-ui.mjs`, `office-inventory.mjs`, `stock-opname.mjs`, `opening-stock.mjs`       |
| `pos/reject/`        | Scan buah reject, bukti foto, hasil Durpas/Coral, waste dan modal hasil      | `waste-ui.mjs`, `reject-flow.mjs`, `waste-evidence.mjs`                                   |
| `pos/transaksi/`     | Arus kas, setoran, petty cash, pengeluaran dan riwayat                       | `cash-flow.mjs`, `cash-deposits.mjs`, `petty-cash-ui.mjs`, `history-ui.mjs`               |
| `pos/produk/`        | Master SKU, kategori, varian, foto dan harga jual/modal                      | `catalog-ui.mjs`, `product-dialog.mjs`, `branch-prices.mjs`, `cost-prices.mjs`            |
| `pos/kitchen/`       | Resep dan produksi                                                           | `production.mjs`, `production-ui.mjs`                                                     |
| `pos/laporan/`       | Dashboard analisis, laporan, dokumen dan ekspor                              | `reports.mjs`, `reports-ui.mjs`, `dashboard-report.mjs`, `report-export.mjs`              |
| `pos/karyawan/`      | Akun karyawan, absensi dan jadwal                                            | `employees-ui.mjs`                                                                        |
| `pos/crm/`           | Member dan poin                                                              | `crm.mjs`, `crm-ui.mjs`                                                                   |
| `pos/perangkat/`     | Scanner, timbangan, struk, printer dan layar pelanggan                       | `barcode-scanner.mjs`, `receipt-printer.mjs`, `customer-display.mjs`                      |
| `pos/pengaturan/`    | Profil toko dan metode pembayaran                                            | `store-settings.mjs`, `payment-methods.mjs`                                               |
| `pos/sistem/`        | Sesi, permission tampilan, navigasi, sinkronisasi dan penghubung stok        | `session.mjs`, `workspaces.mjs`, `live-data.mjs`, `warehouse-flow.mjs`                    |
| `pos/data/`          | Satu dispatcher mutasi ke RPC                                                | `mutations.mjs`                                                                           |
| `pos/ui/`            | Token, komponen visual, dock dan beranda                                     | `ui-tokens.css`, `ui-system.css`, `system-dock.mjs`, `home-ui.mjs`                        |
| `pos/pemeliharaan/`  | Pemulihan cache, pemeliharaan foto dan kompresi                              | `pos-recovery.mjs`, `photo-maintenance.mjs`                                               |
| `pos/demo/`          | Latihan yang masih digunakan dan terisolasi dari produksi                    | `stock-demo.mjs`, `fruit-tracking-demo.mjs`                                               |
| `pos/server/`        | Login, akun karyawan, konfigurasi dan layar pelanggan di server              | `pos-login.js`, `pos-employee.js`, `pos-display.js`                                       |

`pos/app.js` tetap menjadi penghubung startup, sesi, renderer, dan konteks fitur.
`pos/index.html`, `manifest.webmanifest`, `sw.js`, dan `shell-assets.js` merupakan
entry point dan kontrak instalasi. Aset/fonts/icon/vendor tetap di subfoldernya.
Akhiran `-ui.mjs` berisi presentasi dan event; aturan/perhitungan berada pada modul
fitur tanpa akhiran UI. Seluruh penyimpanan melalui `ctx.mutate` dan dispatcher.

## Source dan URL deployment

Browser menggunakan URL publik yang sudah ada. Build mengubah referensi impor,
CSS, HTML, dan aset `new URL(..., import.meta.url)` berdasarkan lokasi source.
Tidak ada wrapper JavaScript duplikat untuk setiap modul.

| Source                                          | URL yang dipakai browser                                                                       |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `web/index.html`                                | `/`                                                                                            |
| `web/menu/index.html`                           | `/menu/`                                                                                       |
| `pos/cashier/checkout-sync.mjs`                 | `/pos/checkout-sync.mjs`                                                                       |
| `pos/barang-keluar/outbound-ui.mjs`             | `/pos/outbound-ui.mjs`                                                                         |
| `pos/ui/workspace-editor.mjs`                   | `/pos/workspace-editor.mjs` · editor daftar di desktop/tablet dan dialog tengah di ponsel      |
| `pos/ui/record-preview.mjs`                     | Pemilihan detail pertama pada daftar POS, tab aktif, dan penanda baris terpilih                |
| `pos/ui/list-scroll.mjs`                        | Gulir daftar POS, ruang untuk filter dan navigasi, serta pemulihan posisi saat data diperbarui |
| `pos/ui/feedback.mjs`                           | Warna pesan POS dan pemindaian sesuai hasil tindakan                                           |
| `pos/ui/home-ui.mjs`                            | Beranda, grafik penjualan sesuai akses dan pilihan cabang                                      |
| `pos/ui/ui-tokens.css`                          | `/pos/ui-tokens.css`                                                                           |
| `shared/assets/logo.png`                        | `/assets/logo.png`                                                                             |
| `pos/pemeliharaan/pos-recover.html`             | `/pos-recover.html`                                                                            |
| `pos/perangkat/Maniac-Duren-Cetak-Otomatis.cmd` | `/pos/downloads/Maniac-Duren-Cetak-Otomatis.cmd`                                               |
| `pos/server/pos-login.js`                       | `/api/pos-login` melalui adapter server                                                        |

Nama file publik harus unik. Menambahkan `pos/cashier/example.mjs` dan
`pos/inventory/example.mjs` sekaligus akan ditolak karena keduanya mempunyai URL
publik yang sama. Pilih nama fitur yang jelas, lalu daftarkan folder baru pada
`featureDirectories` bila diperlukan.

## Pengaman pembaruan

1. Baca `AGENTS.md` dan `PENGEMBANGAN.md`; periksa perubahan lokal sebelum mengedit.
2. Temukan pemilik komponen dan telusuri hanya alur yang terdampak.
3. Barcode tetap string; retry mempertahankan ID, payload, akun dan epoch asal.
4. Perubahan async memeriksa sesi/snapshot sebelum memengaruhi akun berikutnya.
5. Periksa komponen atau fitur terkait. Setelah perubahan runtime PWA, jalankan
   `npm run shell:build`. Uji lengkap hanya atas permintaan debugging atau audit sistem.
6. Migrasi tambahan diperiksa tanpa reset. Jangan menghapus wrapper SQL historis
   yang masih dipanggil; nama serupa tidak berarti fungsi itu tidak dipakai.
7. Browser suite memeriksa output `dist/`, bukan file sumber dengan URL berbeda.

Semua modul runtime lama masih terjangkau dari entry point aplikasi pada audit
ini. Penghapusan difokuskan pada script sekali pakai, panduan yang telah
digantikan, serta fixture dan font yang tidak digunakan. Modul aktif, tes
perilaku, SQL, font yang digunakan beserta lisensinya, serta aset aplikasi
dipertahankan. Rincian perbaikan dan batas verifikasi tersedia pada
[AUDIT-SISTEM-20261205.md](AUDIT-SISTEM-20261205.md).

## Manual Backup

Buka `/manualbackup`. Alamat lama `/timbangan` dialihkan ke sana. Semua isian
manual. Sesi lama yang masih ada di tab yang sama dipindahkan sekali saat dibuka.
Data tersimpan di IndexedDB `md-manualbackup` per browser dan perangkat.
Pada invoice, barang dalam kg atau g dapat mencantumkan jumlah butir per baris.
Subtotal tetap dihitung dari berat dikali harga satuan. Kolom butir bersifat
opsional sehingga invoice dan cadangan lama tetap dapat dibuka.

Simpan salinan berkala melalui **Cadangan → Ekspor JSON**. Pulihkan dari file
akan menampilkan jumlah dokumen dan meminta konfirmasi sebelum mengganti data
lokal. File memuat data pelanggan dan transaksi dalam teks biasa.

Buka saat online dan tunggu **Siap offline** sebelum memutus koneksi.
Service worker dibatasi ke `/manualbackup`. Naikkan versi cache di
`web/manualbackup/sw.js` jika mengubah aset aplikasi. Tidak ada sinkronisasi
dengan stok, kas, atau akun POS. Uji fitur dengan `node --test tests/manualbackup.test.mjs`.

## Reject manual

Buka `/rejectrecord`, pilih cabang dan isi pengolah. Scan dengan Enter atau Tab,
atau tekan **Tambah**. Label CAS 92 dan 21 mengisi berat serta kode barang.
Nama produk bisa dikoreksi atau diisi sendiri. Kode lainnya memerlukan berat
manual. Pisahkan proses per jenis dan tanggal buah masuk. Tanggal masuk
opsional dan tidak boleh melewati tanggal reject. Kode batch lama tetap
tersedia pada detail dan laporan. Lampirkan foto buah serta foto
setiap hasil yang jumlahnya positif. Hasil nol perlu konfirmasi waste total.

Entri dan foto tersimpan di IndexedDB `md-rejectrecord` pada browser dan
perangkat ini. Draf bertahan saat tab dimuat ulang. Tidak ada akses ke API
atau stok POS. Pemindaian label dengan nomor seri yang sama dicegah oleh
indeks unik. Pembatalan menyimpan riwayat dan melepaskan nomor seri.
Di **Laporan → Filter**, pilih atau ketik supplier dan jenis durian. Rentang
tanggal buah masuk dan tanggal reject dapat digunakan sendiri atau bersamaan
dengan filter cabang. Ketika periode masuk dipilih, catatan tanpa tanggal
masuk tidak dihitung. Filter berlaku pada riwayat, Excel dan cetak A4. Laporan hanya
menghitung proses selesai. Gunakan **Cadangan** untuk ekspor dan pulihkan
JSON berisi seluruh riwayat dan foto. Pemulihan menambahkan catatan baru,
melewati ID yang sudah ada dan membatalkan impor bila nomor seri bentrok.

Untuk pemakaian offline, buka saat online dan tunggu **Siap offline**.
Perbarui versi cache dan daftar aset di `web/rejectrecord/sw.js` saat
dependensi berubah. Uji dengan `node --test tests/rejectrecord.test.mjs`.
