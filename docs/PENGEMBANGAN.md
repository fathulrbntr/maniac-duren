# Panduan pembaruan kode

Gunakan branch utama terbaru sebagai dasar pembaruan. Struktur source aktif
tercantum pada `STRUKTUR-PROYEK.md`; hasil audit terbaru ada pada
`AUDIT-SISTEM-20261205.md`. Nomor audit bukan migrasi database. Aturan untuk asisten coding
dan pengembang berada di `AGENTS.md` di root proyek.

## Peta tanggung jawab

| Perubahan                               | Tempat utama                                                        | Hindari                                    |
| --------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------ |
| Startup, login, pergantian halaman      | `pos/app.js`, `pos/sistem/session.mjs`, `pos/sistem/navigation.mjs` | Menambah entry point POS kedua             |
| Memilih RPC dan mengolah respons mutasi | `pos/data/mutations.mjs`                                            | Fetch transaksi langsung dari komponen     |
| Retry dan rekonsiliasi                  | `pos/sistem/retry.mjs`                                              | ID baru untuk pengiriman yang belum pasti  |
| Perhitungan/validasi fitur              | Modul fitur yang sudah terdaftar di `STRUKTUR-PROYEK.md`            | Menyalin rumus di UI dan laporan           |
| Tampilan dan event                      | `pos/<fitur>/*-ui.mjs` dan CSS fitur                                | Menambah logika fitur besar ke `app.js`    |
| Fitur baru dengan beberapa file         | Folder fitur pada `STRUKTUR-PROYEK.md`                              | Membuat struktur paralel untuk fitur lama  |
| Backend HTTP                            | `pos/server/`, adapter `api/`                                       | Memasukkan service role ke browser         |
| Aturan database                         | Ikuti `database/README.md`                                          | Menjalankan ulang seluruh patch historis   |
| Fungsi lintas POS/menu                  | `shared/`                                                           | Mengimpor aplikasi dari shared             |
| Tes dan fixture                         | `tests/`, `tests/helpers/`                                          | Fixture di folder runtime                  |
| Pemeriksaan proyek                      | `scripts/`, `scripts/lib/`                                          | Script sekali pakai di root                |
| Panduan terbaru/riwayat                 | `docs/`, riwayat Git                                                | Dua panduan aktif yang saling bertentangan |

Source sudah dipisahkan ke `web/` dan folder fitur `pos/`. Build memetakan source
ke URL publik lama agar perangkat terpasang tetap kompatibel. Perubahan lokasi
harus memperbarui impor source, HTML, tes dan referensi aset; build menolak
URL publik yang bertabrakan. Jalankan `npm run shell:build` setelah perubahan
runtime PWA. Vercel menjalankan `npm run build` untuk menyiapkan rilis.
Output `dist/` tidak diedit atau disimpan di Git. Implementasi server berada
di `pos/server/`; adapter root `api/` diperlukan Vercel.

## Urutan mengerjakan pembaruan

1. Mulai dari sumber terbaru dan periksa `git status --short`. Simpan pekerjaan
   lokal sebelum menimpa file dari paket pembaruan.
2. Cari komponen atau fitur yang diubah. Telusuri hanya bagian alur yang
   terdampak. Gunakan handler dan perhitungan yang sudah ada.
3. Perbarui satu jalur logika. Jika membutuhkan endpoint baru, daftarkan rute
   pada dispatcher dan uji payload, retry, hak akses, serta mode demo.
4. Untuk proses async, simpan identitas sesi/operasi sebelum `await` dan abaikan
   respons yang sudah kedaluwarsa. Jangan memakai satu promise global untuk
   operasi milik akun berbeda.
5. Periksa tampilan atau tes fitur terkait. Perbarui panduan yang berubah dan tinjau diff sebelum
   commit. Pembaruan bisnis memerlukan pengujian staging/perangkat sesuai fitur.

## Pengujian lengkap untuk debugging atau audit sistem

Jalankan hanya jika pengguna meminta debugging atau audit sistem. Gunakan
**GitHub Actions → POS quality gate → Run workflow** atau perintah lokal berikut.

```powershell
npm.cmd ci
if ($LASTEXITCODE -ne 0) { throw "Instalasi gagal." }
npm.cmd run verify
if ($LASTEXITCODE -ne 0) { throw "Verifikasi gagal. Periksa error sebelum melanjutkan." }
```

`verify` mencakup pemeriksaan struktur/sintaks/aset, lint, format, unit/simulasi DOM,
dan database fixture PGlite. `npm run check:architecture` dapat dijalankan sendiri
untuk pemeriksaan impor yang lebih cepat.

| Pemeriksaan otomatis                                          | Contoh masalah yang ditolak                            |
| ------------------------------------------------------------- | ------------------------------------------------------ |
| Resolusi impor JavaScript, termasuk side-effect dan re-export | File dihapus tetapi masih diimpor                      |
| Kecocokan named/default export                                | `import { simpan }` dari file yang tidak mengekspornya |
| Siklus dependensi                                             | A mengimpor B, B kembali mengimpor A                   |
| Identitas URL modul lintas HTML/JS                            | Satu modul dimuat dengan `?v=1` dan tanpa query        |
| Huruf besar/kecil nama file                                   | Import lolos di Windows tetapi gagal di Linux          |
| Batas kode browser                                            | UI mengimpor fixture tes atau file backend             |
| Dependensi shared                                             | Shared mengimpor aplikasi POS                          |
| Lockfile portabel                                             | Link package ke folder `/tmp` mesin lain               |
| Lint duplikasi                                                | Deklarasi, import, key, atau cabang yang bertabrakan   |

Pemeriksaan statis tidak memahami semua URL yang dibentuk saat runtime, seluruh
perilaku CSS, atau kebenaran aturan bisnis. Tambahkan tes perilaku untuk fitur yang
diubah. Kode vendor tidak dianalisis sebagai modul aplikasi.

Untuk bagian browser dari pengujian lengkap, gunakan perintah berikut.

```powershell
npx.cmd playwright install chromium
if ($LASTEXITCODE -ne 0) { throw "Instalasi browser gagal." }
npm.cmd run test:browser
if ($LASTEXITCODE -ne 0) { throw "Tes browser gagal. Periksa log." }
```

Browser memakai instalasi Playwright. `BROWSER_EXECUTABLE` hanya untuk override
opsional ke executable yang benar-benar ada di komputer tersebut.

Tombol sidebar dan dock dapat mempunyai `data-view` yang sama. Tes yang memilih
menu sidebar harus menggunakan `#pos-navigation [data-view=...]`; tes dock memakai
`.system-dock [data-view=...]`. Selector `nav [data-view=...]` terlalu luas untuk
operasi klik tunggal. `tests/navigation-targets.test.mjs` memeriksa bentrokan ini
pada markup yang dihasilkan modul navigasi dan dock sebenarnya.

Kolom member, meja, catatan, dan diskon ada di panel `<details>` checkout yang
tertutup secara bawaan. Gunakan `openCheckoutOptions` dari
`tests/helpers/browser-checkout.mjs` sebelum mengisi kolom tersebut, termasuk
setelah pembayaran atau navigasi merender ulang checkout. Helper mengeklik
`summary` hanya jika panel tertutup dan menunggu kolom terlihat.

`page.goto()` dan `page.reload()` dapat selesai sebelum aplikasi memulihkan sesi.
Pada tes pergantian akun, tunggu `#login-form` atau `#pos-main` terlihat, lalu
logout lewat UI bila sesi lama sudah dipulihkan. Jangan memutuskan status login
berdasarkan `count()` atau `isVisible()` segera setelah navigasi. Untuk membuka
menu sesudah reload, tunggu shell/sidebar siap dan periksa atribut `open` grup
navigasinya; elemen yang belum dirender tidak berarti grupnya tertutup.

Setelah perubahan viewport, layout CSS dapat berubah sebelum callback
`matchMedia` memperbarui ARIA. Gunakan `openSidebar` dari
`tests/helpers/browser-sidebar.mjs`: helper menunggu kesesuaian breakpoint,
atribut shell, `inert`, dan ARIA, lalu menggunakan `aria-expanded` untuk
menentukan apakah toggle perlu diklik. Keterlihatan picker bukan status buka:
transisi `visibility` mempertahankan elemen terlihat ketika panel sedang menutup.
Jumlah frame render juga bukan jaminan animasi selesai. Controller menerapkan perubahan
breakpoint sebelum toggle, sehingga event media yang terlambat tidak membatalkan
pilihan membuka menu.

`npm run test:browser` menjalankan semua suite independen meskipun satu suite gagal.
Konsumen fixture laporan hanya dijalankan setelah pembuat fixture SQL lulus.
Hasil dan log per suite berada di `test-results/browser-suite/`; proses tetap
mengembalikan exit code gagal jika ada suite gagal atau tertahan prasyarat.
Audit UI mencetak tema/ukuran layar. Jika gagal, `test-results/ui-audit/failure.json`
mencatat langkah, menu, viewport, status sidebar/grup dan posisi tombol;
`failure.png` menyimpan tampilan kegagalan bila browser masih dapat mengambil gambar.

## Berkas yang dikirim untuk audit selanjutnya

Sertakan source, aset aplikasi, `package.json`, `package-lock.json`, `AGENTS.md`,
tes, script, dan dokumentasi. Kecualikan dependensi terpasang, direktori Git,
file environment, laporan tes sementara, dan cadangan foto. Kirim revisi terbaru;
jangan menggabungkan beberapa folder `final` atau ZIP patch lama ke source aktif.

## Pengujian struk termal

Gunakan **Printer & Scanner → Uji cetak struk** di komputer kasir. Pilih lebar roll
58 atau 80 mm yang sama di POS dan driver. Ukuran huruf bawaan 16 px. Untuk printer
dengan panjang kertas tetap, mode kontinu atau hemat kertas pada driver menentukan
posisi potong setelah baris pembayaran.

`tests/thermal-receipt-browser.mjs` menjalankan jalur cetak kasir, menguji posisi
nominal, serta membuat PDF sesuai panjang isi dan simulasi roll 327 mm. Bila
`pdftotext` tersedia, tes juga memeriksa posisi teks tercetak dan header/footer.

Pengaturan printer sekarang memakai dua salinan bawaan: **Salinan pelanggan**
dan **Arsip kasir**. Keduanya berada dalam satu dokumen dan satu pemanggilan cetak,
dengan pemisah halaman antarsalinan. Jumlah salinan pada dialog/driver tetap **1**;
pilihan satu atau dua salinan dikelola di **Printer & Scanner**. Cetak ulang hanya
membaca struk yang sudah tersimpan dan tidak mengirim transaksi baru. Browser
menunggu logo di dokumen cetak maksimal 700 ms; logo rusak atau belum siap
dilewati pada salinan cetak agar nominal dan rincian tetap dapat dicetak. Browser
biasa tetap memakai dialog cetak; pembuka khusus Windows mengaktifkan mode kiosk
untuk komputer kasir. Posisi potong dan keluaran fisik tetap perlu diuji pada
printer yang dipakai toko.

**Rekap hari ini** di panel kasir menampilkan rekap tanggal WIB dan cabang
yang dipilih: jumlah transaksi lunas, produk per SKU/satuan, berat/butir buah,
diskon, penjualan bersih, dan metode pembayaran. Akun kasir hanya melihat
penjualannya sendiri; pengelola laporan/keuangan melihat seluruh kasir cabang.
Sumber tercetak sebagai **Transaksi kasir**; pemilik/akun dengan izin laporan
juga mencakup **penjualan langsung** lama yang boleh dibaca dari server. Semua
invoice grosir (lunas/sebagian/belum dibayar) dikecualikan dari rekap kasir ini.
Penjualan langsung dengan status eksplisit belum lunas juga dikecualikan.
Void dan pesanan belum dibayar tidak masuk penjualan bersih. Laporan ini tidak
menutup shift atau mengubah settlement mesin EDC. Kas aktual dan selisih kas tetap
dicatat melalui **Tutup kasir**.

Laporan dicetak satu salinan dari snapshot yang sama, tanpa membaca server lagi
saat cetak ulang. Data yang belum berhasil diperbarui atau masih memiliki
pembayaran lokal tertunda ditandai **Sementara**. Respons baca dari akun/epoch
lama tidak boleh mengganti atau mencetak laporan pada sesi yang baru. Uji cakupan,
agregasi, snapshot, dan pengaman sesi ada di `tests/settlement.test.mjs`.

Pembayaran tunai baru dengan aturan 153 menyimpan `cash_rounding` sebagai
penyesuaian bertanda negatif dan `cash_rounding_rule: "down500"`; `total` adalah
nominal akhir setelah diskon dan pembulatan. Struk, layar pelanggan, rekap harian,
laporan A4, dan ekspor menampilkan **Pembulatan** terpisah dari diskon promosi.
Laporan membaca nilai yang tersimpan; transaksi lama tanpa field tersebut tidak
dibulatkan ulang. Total sebelum pembulatan = `total - cash_rounding`. Rekap diskon
= subtotal kotor + pembulatan − penjualan bersih. Alokasi omzet produk tetap
berjumlah sama dengan nominal akhir. Refund serta kas yang seharusnya memakai
nominal akhir tersimpan tanpa mengurangkan pembulatan untuk kedua kalinya.

## Pembuatan akun karyawan setelah reset

`pos/server/pos-employee.js` memeriksa target akun melalui `pos_account_target`, lalu
membaca `pos_read` dengan sesi pemanggil sebelum mengubah Auth. Penyambungan
`employee_link` membawa `dataEpoch` dari pembacaan tersebut. Jika reset terjadi
di tengah proses, biarkan pengaman menolak; jangan mengganti epoch otomatis.
Endpoint mengambil epoch sendiri agar formulir yang sudah terbuka tetap bekerja.

ID penyambungan tetap untuk kombinasi karyawan, akun Auth, pemanggil dan epoch.
Percobaan ulang menggunakan akun yang telah dibuat untuk karyawan tersebut,
berdasarkan metadata aplikasi tepercaya dan email pada RPC target. Password yang
tersimpan saat akun Auth pertama dibuat tetap berlaku saat pemulihan, termasuk
bila isian password pada percobaan ulang berbeda. Perubahan password memakai
tindakan **Ubah password** secara eksplisit. Tindakan pembuatan akun tidak boleh
mengubah password akun yang sudah ada, termasuk saat beberapa percobaan berjalan
bersamaan.
Password dan token tidak boleh masuk payload event atau jurnal perangkat.

Permintaan akun di `pos/app.js` terikat pada sesi saat formulir dikirim, termasuk
sesudah pemeriksaan target dan pembacaan respons. Batas waktu endpoint akun
adalah 45 detik. Timeout menyatakan status belum terkonfirmasi dan tidak memicu
pengiriman ulang otomatis. Dialog yang sudah ditutup saat berganti sesi tidak
boleh memulai refresh, menampilkan pesan, atau merender halaman akun berikutnya.

`tests/employee-account-recovery.test.mjs` memeriksa penolakan akses, kegagalan
respons, retry dan pengaman epoch. `tests/employee-account-recovery-browser.mjs`
menguji formulir asli, endpoint akun/login, serta database fixture sampai patch
142; penyedia Auth memakai pengganti lokal. Pengujian mencakup pembuatan akun,
login dari sesi baru, dan pemulihan setelah Auth berhasil tetapi link terputus.

## Kasir online 160 dan pemulihan antrean 149

Keputusan operasional terbaru mewajibkan pembayaran online dan membolehkan beberapa
perangkat kasir dalam satu cabang. Pembayaran baru disimpan sebagai **permintaan**
atomik di IndexedDB, kemudian dikirim melalui dispatcher. Keberhasilan, pengosongan
keranjang, dan struk hanya boleh muncul setelah server mengonfirmasi transaksi.
Saat internet terputus, hentikan pembayaran baru dan pertahankan keranjang.
Catatan 149 yang sudah menerima pembayaran tetap dipulihkan dengan payload asli.
Jangan memanggil fetch dari komponen, mengganti ID saat retry, atau menganggap
catatan lokal sebagai jurnal FIFO resmi. Konfirmasi server diperiksa terhadap akun,
ID, aksi, epoch, dan nominal asal. Timeout tetap berarti status belum pasti.

Perangkat online mempunyai ID baru serta rahasia acak di metadata IndexedDB yang
terikat pada backend dan dibagi oleh akun pada perangkat yang sama. Bukti dikirim
sebagai envelope, bukan payload immutable. Server menyimpan hash dan menghapus
bukti sebelum event/jurnal bisnis; snapshot, struk dan ekspor antrean tidak memuat
rahasia. Pelepasan mempertahankan tombstone identitas agar ID yang diketahui tidak
bisa didaftarkan ulang memakai rahasia lain. Tabel perangkat dan penolakan privat
memakai RLS tanpa grant langsung ke klien.

Penolakan bisnis yang telah di-rollback server mengembalikan konfirmasi penolakan
bersama tombstone operasi. ID yang ditolak tidak boleh berubah menjadi penjualan
saat stok bertambah atau pengiriman duplikat terlambat tiba. Status lokal `rejected`
tidak diproyeksikan sebagai lunas, tidak dicetak, tidak dikirim otomatis lagi, dan
tidak menahan pembayaran baru. Error jaringan, permission, atau respons yang tidak
lengkap tetap mempertahankan permintaan untuk pemeriksaan; jangan menyimpulkan
penolakan final hanya dari timeout. IndexedDB versi 2 mempertahankan seluruh row
versi 1 dan mengganti indeks pesanan menjadi nonunik; penjagaan atomik masih
menolak dua pembayaran untuk pesanan yang sama kecuali percobaan sebelumnya
sudah memperoleh penolakan final dari server.
Snapshot resmi dan proyeksi transaksi lokal harus tetap terpisah agar stok tidak
dikurangi dua kali. Perubahan sesi atau epoch tidak boleh diselesaikan oleh
respons jaringan lama. Pelepasan perangkat memerlukan antrean terselesaikan.

Hasil penyimpanan lokal tetap dipertahankan jika sesi berubah saat commit.
Callback dialog pembayaran yang lama tidak boleh mengosongkan keranjang,
mencetak, atau menampilkan konfirmasi pada sesi berikutnya. Kegagalan inisialisasi
jurnal dari sesi lama juga tidak boleh menonaktifkan controller sesi baru.
Selama penyimpanan, tombol tutup dan aksi cancel ditahan. Penutupan paksa tidak
menandakan transaksi batal; status tetap perlu diperiksa, dan respons yang datang
setelah dialog ditutup tidak boleh menghapus keranjang berikutnya.

Ambil token revisi snapshot sebelum membaca server atau mengirim mutasi online.
Respons terlambat tidak boleh menimpa penutupan shift atau pelepasan perangkat dari
tab lain. Mutasi yang sudah dikonfirmasi tetap diselesaikan dengan ID asal; bila
snapshot hasilnya basi, validitas checkout dihentikan sampai pembacaan baru diterima.
Gabungkan delta gudang hanya dengan snapshot resmi yang diambil bersama token,
bukan proyeksi pembayaran lokal. Delta tidak memperbarui umur data checkout atau
membuktikan bahwa pembayaran lokal sudah masuk dalam snapshot server.

Pembaruan manual, pemulihan koneksi, dan polling memakai koordinator pembacaan
di `pos/sistem/live-data.mjs`. Gabungkan seluruh proses baca sampai penerimaan snapshot
untuk sesi/revisi yang sama; jangan hanya berbagi respons HTTP dengan token
snapshot baru. Revisi setelah mutasi harus membaca ulang. Polling yang gagal
berulang memakai jeda maksimum 60 detik, sementara pembaruan manual dapat segera
dicoba. Penguncian polling dan koneksi terikat pada sesi, dan penerimaan snapshot
memeriksa kembali controller/sesi/mode setelah operasi penyimpanan async.

Struk lokal mengambil tanggal pembayaran dan member dari payload transaksi yang
telah dibekukan, termasuk untuk antrean versi lama. Ini hanya proyeksi tampilan;
jangan mengubah jurnal atau payload asal. Poin member baru dinyatakan final saat
snapshot resmi mengonfirmasinya.

Setelah perubahan aset runtime PWA, jalankan `npm run shell:build`.
Untuk perubahan antrean checkout, jalankan `npm run build` lalu
`node tests/checkout-outbox-browser.mjs` dengan aplikasi asli dan database fixture.
Alur operator dan batas offline tersedia di `POS-KONEKSI-TERPUTUS.md`.

## Konfirmasi pergantian batch waste

Scanner menyelesaikan konfirmasi pergantian batch sebelum formulir memperbarui
preview sumber dan menghapus bukti lama. Event `input`/`change` dari dropdown
tidak menandakan persetujuan pengguna. Memilih **Batal** harus mempertahankan
batch, barcode, berat, jumlah butir, dan foto; persetujuan mengganti batch
mengosongkan scan dan bukti yang terkait sumber sebelumnya.

CI membagi suite browser ke dua job paralel. Fixture laporan dan kedua konsumennya
berjalan di job yang sama. Perintah lokal tetap menjalankan seluruh suite.

## Pembaruan PWA di perangkat cabang

POS memeriksa rilis setiap menit selama layar terbuka dan online, serta saat kembali
online. Setiap rilis membawa hash SHA-256 untuk aset publik. Service worker menyalin
aset yang sama dari cache lokal dan mengunduh berkas yang berubah. Worker baru
aktif setelah paket lengkap lolos pemeriksaan integritas. Setiap jendela tetap
mengambil modul dari paket yang sesuai dengan HTML yang sedang dijalankannya.

POS membuka versi baru setelah lima detik tanpa interaksi dan setelah keranjang,
dialog, isian yang diedit, operasi simpan dan antrean yang belum dikonfirmasi selesai.
Halaman dan cabang dipulihkan untuk sesi yang sama. Perangkat dengan worker lama
memerlukan satu kali menutup semua jendela POS lalu membuka aplikasi kembali
setelah pekerjaan selesai. Pembaruan berikutnya memakai alur otomatis.

## Pilihan yang bisa dicari di POS

Nota supplier, transfer dan dropdown pilihan tunggal memakai daftar hasil yang
berubah setiap ketikan. Kata dapat dicari dalam urutan apa pun melalui nama, SKU
dan barcode yang tersedia. Klik hasil atau gunakan panah dan Enter. Fitur mengisi opsi dan membaca nilai dari `select` aslinya. Pemilih produk
menampilkan SKU dan nama, sedangkan pemilih cabang, supplier, pembayaran, dan filter
menampilkan label dari opsinya. Opsi yang dinonaktifkan tidak bisa dipilih.
Untuk mengembalikan pilihan secara asinkron setelah konfirmasi dibatalkan,
kirim event `select-sync` setelah mengatur nilai.
