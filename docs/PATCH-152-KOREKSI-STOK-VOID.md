# Koreksi kondisi barang setelah void

Kasir tetap mengajukan void, lalu owner menyetujui dan menyelesaikannya. Form
pengajuan mewajibkan pilihan kondisi barang; pilihan awal tidak langsung mengarah
ke waste. Owner dapat memperbaiki pilihan **Masih layak jual — kembali ke stok**
atau **Tidak layak jual / sudah terpakai — waste** sebelum menyetujui. Pilihan asli
kasir tetap tersimpan dalam catatan permintaan.

Untuk salah pilih yang sudah terlanjur selesai, owner membuka detail/struk
transaksi void, lalu memilih **Koreksi stok void**. Pilih kondisi yang benar,
tulis alasan, dan konfirmasi bahwa kondisi serta keberadaan barang sudah
diperiksa. Koreksi berlaku pada seluruh barang siap jual dalam transaksi tersebut.
Bahan menu resep yang telah dipakai kitchen tetap menjadi waste.

## Pembukuan

Koreksi memakai jumlah, barcode, batch, supplier dan modal konsumsi transaksi
asal. Stok serta nilai waste diperbaiki atomik. Pembayaran, refund, poin member
dan jurnal laci kasir tidak dijalankan ulang. Riwayat mencatat owner, alasan,
kondisi sebelum/sesudah, dan nomor revisi koreksi.

Barcode hanya dapat dikoreksi bila status dan kejadian terakhirnya masih cocok
dengan void/koreksi tersebut. Buah yang sudah dijual lagi, diolah, atau disiapkan
untuk pengiriman ditolak. Barang tanpa barcode yang hendak dipindahkan kembali
ke waste tidak boleh sudah memiliki mutasi berikutnya. Pengembalian dari waste
ditolak jika batch tanpa barcode sudah mendapat tambahan stok sesudah void,
misalnya melalui stock opname atau retur lain. Periksa jejak batch saat pesan
tersebut muncul agar penyesuaian fisik sebelumnya tidak dihitung dua kali.

ID operasi, akun, payload, epoch data, referensi void dan revisi koreksi diperiksa
di server. Kirim ulang memakai ID/payload asli. Respons yang terputus tetap
disimpan pada jurnal perangkat; retry tidak mengulang stok ataupun refund.
Perubahan akun atau penutupan dialog saat menunggu respons tidak merender ulang
halaman pengguna berikutnya.

## Pemasangan

Pasang `database/void-stock-correction-152.sql` setelah patch 151, atau gunakan
salinan CLI `supabase/migrations/20261204190848_void_stock_correction_152.sql`
melalui riwayat migrasi proyek. Gunakan satu jalur. Migrasi tidak mereset data,
menjalankan koreksi transaksi lama, atau mengubah jumlah stok.

Frontend hanya menampilkan kontrol koreksi jika server mengiklankan
`voidStockVersion: 152`. Aplikasi lama tetap memakai pilihan kondisi yang
disimpan pada pengajuan. Wrapper pembacaan mempertahankan penghematan snapshot
penerimaan pada patch 151.

## Pengujian

`tests/void-stock-correction-db.test.mjs` menjalankan rantai SQL produksi pada
fixture terisolasi, termasuk otorisasi, rollback lintas barang, modal, retry,
revisi, epoch, perubahan barcode, penggunaan batch lanjutan, dan stock opname.
`tests/void-stock-correction.test.mjs` memeriksa kontrak respons, pemulihan jurnal
dan catatan riwayat. `tests/void-owner-ui.test.mjs` memeriksa pilihan eksplisit,
pergantian akun/dialog dan payload retry. `tests/void-owner-approval-browser.mjs`
memakai dua sesi browser dengan database fixture untuk pengajuan, persetujuan,
koreksi dari struk dan pengiriman ulang. Tes performa penerimaan juga memasang
152 untuk memastikan penyelesaian tetap menghasilkan satu snapshot lengkap.
