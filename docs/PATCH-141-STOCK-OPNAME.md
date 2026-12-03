# Stock opname dan reset operasional

## Alur petugas

Menu **Stock Opname** tersedia pada Back Office serta area stok toko/gudang untuk
akun dengan izin stok. Back Office memilih cabang di halaman ini; petugas toko
mengikuti cabang aktif yang boleh diaksesnya.

1. Pilih **Buat opname**. Sistem menyimpan posisi stok per batch saat sesi dibuat.
   Satu cabang hanya boleh memiliki satu sesi aktif.
2. Buka batch yang akan dihitung. Untuk buah, pindai label pada setiap buah yang
   ditemukan. Berat dan butir dihitung dari barcode yang sudah terdaftar. Untuk
   barang satuan, masukkan jumlah fisik sesuai satuan batch.
3. Simpan setiap hitungan. Kolom kosong berarti **belum dihitung**; angka **0**
   berarti petugas sudah menghitung dan tidak menemukan barang. Isi alasan bila
   jumlah atau identitas barcode berbeda dari catatan sistem.
4. Setelah semua batch dihitung, ajukan ke Back Office. Owner atau admin memeriksa
   selisih dan menyetujui hasilnya. Penyimpanan hitungan dan pengajuan belum
   mengubah stok.
5. Persetujuan menyesuaikan saldo batch, mencatat jurnal stok/nilai persediaan,
   dan menyimpan sesi sebagai **Selesai**. Dokumen selesai tidak dapat diedit.

Sesi draf atau menunggu persetujuan dapat dibatalkan dengan alasan. Riwayat tetap
tersimpan. Mulai sesi baru bila ada mutasi sejak penghitungan dimulai.

## Kontrak stok

- Buah memakai barcode lengkap sebagai teks. Label ganda, batch/cabang yang salah,
  serta label yang terjual atau sedang dikirim tidak dapat dihitung sebagai stok
  tersedia. Barang yang masih disiapkan untuk pengiriman harus diselesaikan atau
  dibatalkan penyiapannya sebelum stock opname.
- Buah yang tidak ditemukan menjadi **Tidak ditemukan saat stock opname**.
  Status ini terpisah dari penjualan, reject, dan waste. Label yang kemudian
  ditemukan kembali dapat dipulihkan melalui sesi opname berikutnya pada batch
  dan cabang yang sama, mengikuti kondisi asalnya.
- Barang satuan tetap memakai batch penerimaan yang sudah ada. Jumlah fisik tidak
  boleh melebihi jumlah awal penerimaan batch; pcs dan porsi harus bilangan bulat.
- Modal dan asal supplier tetap mengikuti batch. Stock opname tidak membuat
  batch pembelian tanpa nota. Bila stok baru selesai direset, buka nota supplier
  dan selesaikan penerimaan untuk memasukkan barang awal.
- Server memeriksa snapshot saat pengajuan dan persetujuan, termasuk identitas
  barcode, reservasi, biaya batch, dan jurnal mutasi. Mutasi yang sempat terjadi
  lalu dibalik juga menyebabkan sesi perlu diulang.
- Seluruh perubahan melalui `ctx.mutate` dan dispatcher bersama. ID operasi dan
  payload yang sama dipakai saat koneksi terputus; persetujuan tidak boleh
  menggandakan penyesuaian.

## Pemasangan

Pasang rantai database sampai 140, lalu **141** (`stock-opname-141.sql`) dan **142**
(`operation-epoch-142.sql`). Gunakan satu jalur pemasangan: SQL sumber atau salinan
migrasi CLI yang identik. Jangan memasang ulang wrapper historis di atas patch
baru. Pemasangan fitur ini tidak mengosongkan data operasional.

Deploy frontend yang cocok dengan kedua patch. Pengaman reset pada patch 142
belum aktif sampai nomor generasi data diubah oleh prosedur pemeliharaan reset.

`database/reset-operasional-current.sql` adalah prosedur pemeliharaan destruktif
terpisah, hanya untuk reset seluruh operasional yang diminta pemilik. File ini
bukan migrasi dan tidak dijalankan oleh startup, pengujian produksi, atau
deployment otomatis. Script mengunci transaksi, menolak tabel yang belum
ditinjau, mengosongkan tabel operasional dengan `RESTRICT`, dan membandingkan
seluruh nilai master/karyawan/konfigurasi sebelum commit. Akun Auth tidak diubah.
Kegagalan pemeriksaan membatalkan seluruh reset. Nomor generasi data diputar
secara atomik agar pengiriman perangkat sebelum reset tidak dapat masuk kembali.

## Pengiriman perangkat sebelum reset

Frontend menyertakan generasi data ketika pertama kali menyimpan pengiriman ke
jurnal perangkat. Pengiriman ulang tetap memakai generasi awalnya. Setelah
server mengonfirmasi generasi baru, pengiriman lama dipindahkan ke catatan
**sebelum reset** di perangkat. Payload asli disimpan, tidak dikirim ulang, dan
tidak dianggap sebagai pembayaran berhasil atau gagal. Catatan dapat dilihat
dan diunduh dari indikator koneksi untuk diperiksa bersama Back Office.

## Pemilik kode dan validasi

Model dan validasi form berada di `pos/stock-opname.mjs`; halaman, dialog dan
handler berada di `pos/stock-opname-ui.mjs`, dengan CSS fitur sendiri. SQL 141
memiliki sesi, otorisasi, snapshot, penyesuaian dan audit. SQL 142 serta modul
retry/warehouse workflow memiliki pengaman generasi data.

Jalankan `npm run verify` dan `npm run test:browser`. Pengujian stock opname
memakai database fixture lokal untuk penerimaan sebenarnya, hitungan kosong/nol,
barcode ganda dan lintas cabang, izin petugas/persetujuan, perubahan stok saat
menghitung, retry, jurnal biaya, serta pembatalan. Pengujian reset memeriksa
master/karyawan/Auth yang tetap identik, rollback pada dependensi tak dikenal,
dan penolakan replay pengiriman sebelum reset.
