# Migrasi historis 017–019

Folder ini menyimpan migrasi awal penerimaan buah. Urutan patch aktif,
prasyarat, dan status pemasangan dicatat di [panduan database](../README.md).
Salinan CLI untuk patch yang menggunakannya berada di
[`supabase/migrations`](../../supabase/migrations/).

Untuk database operasional, periksa versi dan definisi fungsi yang sudah
terpasang, lalu ikuti langkah pemasangan pada panduan patch yang diperlukan.
`database/pos.sql` adalah fondasi instalasi baru dan tidak dijalankan ulang
untuk memperbarui database aktif.

- **017** — timbang parsial dan pemisahan harga beli dari ongkir.
- **018** — catatan timbang parsial, riwayat berat dan butir, serta konfirmasi penurunan selesai.
- **019** — hasil penerimaan langsung menjadi stok siap jual, dengan riwayat
  stok sebelumnya tetap tersimpan.
