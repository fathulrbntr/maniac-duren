# Persetujuan void dari akun owner

## Perilaku operasional

Kasir hanya mengajukan void. Di daftar transaksi, **Ajukan void** membuka alasan
dan pilihan barang masih layak dikembalikan ke stok. Setelah permintaan tersimpan,
tombol menjadi **Menunggu owner**. Membuka status ini tidak menyediakan tindakan
untuk membatalkan pesanan atau menyelesaikan refund dari akun kasir.

Owner membuka **Beranda → Perlu ditindaklanjuti → Permintaan void**, atau
**Diskon & Persetujuan → Periksa permintaan**. Detail memuat nomor transaksi,
cabang, pengaju, nominal, alasan, dan pilihan pengembalian stok. Owner memilih
**Setujui & selesaikan void** atau **Tolak permintaan**.

Untuk transaksi berbayar, checkbox konfirmasi menyatakan bahwa pembayaran memang
sudah dikembalikan kepada pelanggan. POS mencatat refund; fitur ini tidak
mengirim uang melalui bank atau penyedia pembayaran. Refund memakai metode
pembayaran asal dan shift pengaju permintaan yang masih terbuka. Owner tidak
perlu membuka shift sendiri untuk menyetujui permintaan kasir.

Pending tidak mengubah pesanan, stok, omzet, atau poin. Approve menyimpan
keputusan, pembatalan, jurnal refund, stok/barcode yang dikembalikan, dan
pembalikan poin secara atomik. Bahan resep yang sudah digunakan tetap mengikuti
aturan kerugian stok sebelumnya. Reject mempertahankan transaksi aktif.

Permintaan void berlaku 30 menit seperti sebelumnya. Permintaan approved dari
versi lama yang belum digunakan dan belum kedaluwarsa dapat dituntaskan owner.
Jika shift pengaju telah ditutup, buka shift kasir baru dan ajukan ulang. Request
pengganti menandai permintaan lama yang terikat shift tertutup sebagai kedaluwarsa;
request lama tidak dapat membebankan refund diam-diam ke shift baru.

## Kontrak dan otorisasi

Semua UI tetap melewati `ctx.mutate` dan `pos/data/mutations.mjs`.

- Pengajuan: `cashier_approval_request` dengan `id`, `storeId`, `date`, `kind: void`,
  `orderId`, `reason`, dan `returnStock`.
- Keputusan: `cashier_approval_decide` dengan `id`, `approvalId`, `decision`, `note`,
  dan `refundConfirmed`. Aplikasi menyertakan `dataEpoch`.
- Database memeriksa owner aktif melalui `auth.uid()` dan tabel karyawan.
  Identitas pengaju dan pemutus tidak diambil dari field peran di browser.
- `void`, `order_void`, dan `order_cancel` ditolak bagi akun non-owner. Guard pada
  row pesanan dan penjualan juga menolak transisi cancelled/refunded/voided dari
  jalur lama yang melewati dispatcher UI.
- Keputusan approve memanggil rantai RPC aktif dengan child ID deterministik
  `md5(decision_id || ':void')::uuid`. Pengaman FIFO, tracking barcode, CRM,
  penguncian shift, dan generasi data tetap berlaku.
- Retry harus memakai ID dan payload asli. Pemeriksaan idempotensi mengikat
  operasi pada aksi, payload, serta aktor. Tidak ada pembuatan refund kedua.

`approval.details.decisionEventId` menyimpan ID keputusan. `order.void_meta`
menyimpan `approvalId`, `decisionEventId`, `requestedBy`, `requestedName`,
`refundShiftId`, identitas owner, dan ID event void. `approval.used_by` merujuk
event void tersebut. Riwayat menampilkan tanggal keputusan, alasan, kasir pengaju,
owner yang menyetujui, dan owner yang menyelesaikan.

Respons HTTP sukses saja tidak menyelesaikan jurnal retry. Untuk approve, klien
memeriksa status request `used`, status pesanan `cancelled`, status pembayaran
tidak lagi `paid`, dan hubungan metadata terhadap keputusan serta owner yang
sama. Penolakan diperiksa terhadap ID keputusan dan pemutusnya. Respons sesi
sebelumnya tidak boleh mengubah dialog, halaman, atau akun baru.

## Pemasangan

Gunakan satu jalur migrasi setelah 149: `database/void-owner-approval-150.sql`
atau salinan CLI `supabase/migrations/20261204065742_void_owner_approval_150.sql`.
Pasang database sebelum frontend. Patch memeriksa bentuk fungsi terpasang
sebelum mengubah aturan eksekusi void; ketidakcocokan menggagalkan transaksi
pemasangan. Pemasangan ulang mempertahankan pembungkus sebelumnya.

Migrasi tidak membuat atau membatalkan penjualan, tidak mengubah stok operasional,
dan tidak menjalankan reset. Aset PWA dibangun ulang melalui
`node scripts/build-pos-shell.mjs`. UI void produksi mensyaratkan penanda
`voidApprovalVersion >= 150` agar tidak memakai semantik backend lama.

## Pengujian

`tests/void-owner-approval-db.test.mjs` menguji SQL terisolasi, pembatasan role,
request pending, keputusan owner, idempotensi, stok/barcode, jurnal uang dan
shift, persetujuan lama, serta penolakan tanpa efek pembatalan.

`tests/void-owner-ui.test.mjs` menguji dialog, mode demo, batas sesi, retry dengan
payload tetap, dan perbedaan hak kasir/owner. `tests/void-approval-contract.test.mjs`
menguji respons atomik, pemulihan setelah respons hilang, antrean Beranda menurut
cabang, dan metadata Riwayat.

`tests/void-owner-approval-browser.mjs` memakai aplikasi asli dan fixture SQL
dengan dua sesi browser terpisah. Suite ini menjadi bagian dari
`npm run test:browser`. Jalankan `npm run verify` dan suite browser sebelum merge;
pengujian lokal tidak menggantikan pemeriksaan data dan deployment produksi.
