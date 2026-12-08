# Maniac Duren

Satu repository untuk website pelanggan dan POS seluruh cabang. Source website berada
pada `web/`; source POS berada pada `pos/` dan dikelompokkan menurut pekerjaan.

| Kebutuhan                                                | Panduan                                                          |
| -------------------------------------------------------- | ---------------------------------------------------------------- |
| Peta folder dan pemilik fitur                            | [Struktur proyek](docs/STRUKTUR-PROYEK.md)                       |
| Hasil audit, perbaikan, bukti uji, dan pekerjaan tersisa | [Audit sistem 5 Desember 2026](docs/AUDIT-SISTEM-20261205.md)    |
| Alur operasional                                         | [Alur pengguna](docs/ALUR-PENGGUNA.md)                           |
| Kontrak coding dan pengujian                             | [AGENTS.md](AGENTS.md), [Pengembangan](docs/PENGEMBANGAN.md)     |
| Dua kasir online, antrean dan koneksi putus              | [Pembayaran dan pemulihan koneksi](docs/POS-KONEKSI-TERPUTUS.md) |
| Urutan SQL, migrasi, dan larangan reset saat update      | [Database](database/README.md)                                   |

## Pemeriksaan dan build

Gunakan Node.js >=22.13.0, disarankan Node.js24 LTS. Dependensi dikunci di
`package-lock.json`. Untuk pembaruan rutin, periksa tampilan atau jalankan tes
fitur yang terdampak. Jalankan `npm ci` saat menyiapkan lingkungan pengembangan.

Hanya jika pengguna meminta debugging atau audit sistem, pilih **GitHub Actions
→ POS quality gate → Run workflow** atau jalankan pengujian lengkap secara lokal.

```bash
npm run verify
npx playwright install chromium
npm run test:browser
```

`verify` memeriksa sintaks, batas impor, ekspor, siklus, URL, aset, format, ESLint,
serta unit/DOM dan database PostgreSQL melalui fixture PGlite. Browser suite
melayani **isi `dist/` yang sama dengan deployment**, termasuk pengujian putus
koneksi, retry, pembaruan kasir, penerimaan, reject, permission dan cetak PDF.
`BROWSER_EXECUTABLE` dapat menunjuk instalasi Chromium yang tersedia.

Setelah mengubah runtime atau aset, jalankan `npm run shell:build`. Build akan
menolak manifest offline yang tertinggal. `dist/` dihasilkan otomatis dan tidak
di-commit. Tidak ada bundler atau framework frontend baru: HTML dan ES modules
menggunakan satu tahap penyalinan serta penyesuaian URL yang diperiksa otomatis.

## URL tetap, source rapi

Website tetap pada `/`, katalog pada `/menu/`, POS pada `/pos/`, dan endpoint pada
`/api/pos-*`. `scripts/lib/public-build.mjs` memetakan source per fitur ke URL
publik yang sudah dipakai perangkat. Contoh `pos/cashier/checkout-outbox.mjs`
diterbitkan sebagai `/pos/checkout-outbox.mjs`. Nama publik yang bertabrakan,
impor putus, atau impor browser ke server menghentikan build.

Vercel memasang dependensi melalui `npm ci --include=dev`, menjalankan
`npm run build`, dan hanya menyajikan `dist/`
sebagai file statis. `api/` berisi adapter singkat untuk implementasi server di
`pos/server/`; kode server dan SQL tidak disalin ke output publik.

## Konfigurasi server

Environment Vercel: `POS_SUPABASE_URL`, `POS_SUPABASE_PUBLISHABLE_KEY`, dan
`POS_SUPABASE_SERVICE_ROLE_KEY`. Service role hanya boleh dipakai server.
Jangan memasukkan `.env`, token, data produksi, atau laporan yang memuat data
karyawan/pelanggan ke Git.

Editor katalog berada di `web/menu/`. Draf menu tetap lokal di browser dan diekspor
sebagai JSON; tidak otomatis mengubah master POS. Keranjang dan draf menu
disinkronkan antartab dalam profil browser yang sama. Editor menggabungkan
perubahan pada kolom berbeda dan meminta konfirmasi jika kolom yang sama
sudah diedit di tab lain. Jika penyimpanan lokal penuh atau diblokir, segera
unduh draf sebelum menutup tab. Uji dua tab menggunakan aplikasi hasil build
dengan `node tests/public-browser.mjs`.

SQL fondasi dan patch historis
masih menjadi dependensi rantai fungsi aktif. Jangan menghapus atau menjalankan
ulang SQL lama untuk memasang pembaruan. Baca panduan database sebelum migrasi.

Script staging/push patch lama dan panduan pemasangan yang telah digantikan sudah
dihapus dari tree aktif. Riwayatnya tetap tersedia melalui Git. Gunakan satu
alur branch → verifikasi → tinjau perubahan → integrasi untuk pembaruan berikutnya.
