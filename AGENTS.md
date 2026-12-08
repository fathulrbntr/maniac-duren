# Aturan kerja Maniac Duren

Mulai dari file dan komponen yang terkait dengan permintaan. Baca bagian yang
relevan di `README.md`, `docs/STRUKTUR-PROYEK.md`, atau `docs/PENGEMBANGAN.md`
sesuai kebutuhan. Pertahankan perubahan lokal pengguna yang belum di-commit.

## Penempatan dan kepemilikan kode

- Source website berada pada `web/`; source POS dikelompokkan menurut fitur di
  `pos/`. Build `scripts/lib/public-build.mjs` mempertahankan URL publik lama.
  Jangan mengubah URL perangkat terpasang atau mengedit `dist/` secara langsung.
- Perbaiki modul fitur yang sudah ada. Jangan menambah `app-new.js`, `fix.js`,
  `patch-111.js`, salinan `*-final`, atau monkey patch global.
- `pos/app.js` menghubungkan sesi, navigasi, render, dan konteks fitur. Aturan
  bisnis/perhitungan tetap di modul fitur; HTML dan event di `*-ui.mjs`.
- Rute mutasi aktif ada di `pos/data/mutations.mjs`; semua mutasi UI melewati
  `ctx.mutate`. Jangan membuat jalur fetch transaksi kedua atau ID baru saat retry.
- API server berada di `pos/server/` dan tetap CommonJS; `api/` hanya adapter Vercel.
  Kode browser tidak mengimpor API,
  SQL, fixture, script pengembangan, atau kredensial server.
- Utilitas lintas halaman di `shared/` tidak bergantung pada aplikasi POS/menu.
- CSS fitur ada di file CSS fitur; token bersama di `pos/ui/ui-tokens.css`.
  Jangan menumpuk override global untuk menutupi masalah satu komponen.
- Tes ada di `tests/`; helper tes di `tests/helpers/`; helper tooling di
  `scripts/lib/`. Petunjuk aktif di `docs/`; versi lama ada dalam riwayat Git.
- Tempatkan fitur pada folder pekerjaan di `docs/STRUKTUR-PROYEK.md`. Cari pemilik
  aturan yang sudah ada dahulu; jangan menyalin logika lama atau membuat folder
  paralel. Nama file harus unik pada URL output build.

## Kontrak yang wajib dipertahankan

- Barcode adalah string, termasuk seluruh nol di depan; batch/supplier/lokasi
  divalidasi oleh backend. Jangan mengubah label menjadi angka.
- Retry memakai ID operasi yang sama. Jangan menganggap timeout berarti gagal
  tersimpan atau menghapus transaksi pending untuk melewati error.
- Respons sesi lama tidak boleh menimpa login baru. Mode demo tidak boleh menulis
  ke produksi. Hak akses UI bukan pengganti otorisasi database.
- Impor memakai URL relatif/root yang konsisten tanpa versi query berbeda untuk
  modul yang sama. Hindari dependensi melingkar dan import kembali ke `app.js`.
- Ikuti `database/README.md`. Jangan menghapus wrapper SQL historis, mengedit
  migrasi terpasang untuk merapikan, atau menjalankan reset saat memasang audit.
  Bila membuat migrasi baru, uji pada fixture lokal dan catat urutan pemasangannya.
- Dependensi harus berupa versi pasti di manifest dan lockfile; jangan memasukkan
  link ke folder sementara di mesin pengembang.

## Validasi dan penyerahan

1. Reproduksi bug, buat perubahan terfokus, dan tambahkan tes regresi untuk perilaku
   yang berisiko. Jangan mengganti assertion hanya agar tes lulus.
2. Untuk pembaruan rutin, periksa hanya bagian yang terdampak. Untuk perubahan
   CSS, cek tampilan komponen terkait. Untuk perubahan fungsi, jalankan tes
   fitur terkait. Jalankan `npm run shell:build` bila aset atau runtime PWA berubah.
   Commit, push, PR, dan rilis rutin tidak memerlukan pengujian lengkap.
   Jalankan pengujian lengkap hanya saat pengguna meminta debugging atau audit
   sistem. Gunakan GitHub Actions → POS quality gate → Run workflow atau jalankan
   `npm run verify` dan `npm run test:browser` secara lokal dengan Chromium Playwright.
3. Kegagalan menjalankan browser harus dilaporkan sebagai belum teruji, bukan lulus.
   Untuk navigasi, targetkan `#pos-navigation [data-view=...]` atau
   `.system-dock [data-view=...]` secara eksplisit. Kedua area berbagi tujuan menu;
   `nav [data-view=...]` bisa cocok dengan dua tombol. Jangan memakai `.first()`
   untuk menyembunyikan selector ambigu. Buka sidebar melalui helper tes sebelum
   menggunakan pilihan outlet yang tersembunyi saat sidebar ringkas.
   Buka panel `Meja, member & diskon` melalui `openCheckoutOptions` dari
   `tests/helpers/browser-checkout.mjs` sebelum mengisi field checkout opsional.
   Panggil lagi setelah checkout atau navigasi merender ulang halaman.
   Setelah `goto`/`reload`, tunggu form login atau shell aplikasi selesai tampil
   sebelum memeriksa sesi. `count()`/`isVisible()` langsung bukan penanda startup.
4. Perbarui peta modul/panduan bila kontrak berubah. Ringkas perubahan, hasil tes,
   serta batas verifikasi produksi/perangkat.
5. Jangan menyertakan `.git`, `.env*`, `node_modules`, `test-results`,
   `playwright-report`, atau `maniac-foto-*` dalam ZIP untuk dibagikan.

Panduan ini tidak mengizinkan reset database atau deployment produksi otomatis.
