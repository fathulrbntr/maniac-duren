import { setFeedback } from "../ui/feedback.mjs";
import { uploadField } from "../ui/workflow-ui.mjs";
import { uiIcon } from "../ui/ui-icons.mjs";
import { escape as e, id } from "../sistem/core.mjs";
import { compressPhoto } from "../pemeliharaan/photo-compression.mjs";
import { storeProfile, receiptHeader, loadStoreLogo } from "./store-profile.mjs";
const isWarehouse = (location) => location?.locationType === "warehouse";
export const locationTypeLabel = (location) =>
  isWarehouse(location) ? "Gudang" : "Cabang";
export const locationLabel = (location) =>
  location ? `${locationTypeLabel(location)} · ${location.name}` : "—";
export function locationOptions(locations, selected) {
  return [false, true]
    .map((warehouse) => {
      const rows = locations.filter((location) => isWarehouse(location) === warehouse);
      if (!rows.length) return "";
      return `<optgroup label="${warehouse ? "Gudang" : "Cabang"}">${rows.map((location) => `<option value="${e(location.id)}" ${location.id === selected ? "selected" : ""}>${e(locationLabel(location))}</option>`).join("")}</optgroup>`;
    })
    .join("");
}
const nameKey = (location) =>
  String(location.name || "")
    .normalize("NFKC")
    .toLocaleLowerCase("id-ID")
    .replace(/[^\p{L}\p{N}]/gu, "");
const sameNameAcrossTypes = (location, locations) =>
  nameKey(location) &&
  locations.some(
    (other) =>
      other.id !== location.id &&
      isWarehouse(other) !== isWarehouse(location) &&
      nameKey(other) === nameKey(location),
  );
export function storesPage(state) {
  const locations = state.stores || [],
    branches = locations.filter((s) => !isWarehouse(s)),
    warehouses = locations.filter(isWarehouse);
  const section = (rows, warehouse) => {
    const type = warehouse ? "warehouse" : "branch",
      label = warehouse ? "Gudang" : "Cabang";
    return `<section class="panel location-section ${type}" data-location-section="${type}" aria-labelledby="location-heading-${type}"><header class="location-section-head"><div class="location-section-title"><span class="location-section-icon" aria-hidden="true">${uiIcon(warehouse ? "warehouse" : "store")}</span><div><h2 id="location-heading-${type}">${label} <span class="location-count" aria-label="${rows.length} lokasi">${rows.length}</span></h2><p>${warehouse ? "Pusat penerimaan supplier dan pengiriman barang ke cabang." : "Cabang penjualan, pelayanan pelanggan, dan penerimaan kiriman gudang."}</p></div></div></header><div class="table-wrap"><table class="location-table"><thead><tr><th>${warehouse ? "NAMA GUDANG" : "NAMA CABANG"}</th><th>ALAMAT</th><th>NOMOR TELEPON</th><th>LOGO</th><th>AKSI</th></tr></thead><tbody>${rows.map((location) => `<tr data-location-kind="${type}"><td><span class="location-type ${type}">${label}</span><b>${e(location.name)}</b>${sameNameAcrossTypes(location, locations) ? `<small class="location-name-note">Nama sama dengan ${warehouse ? "cabang" : "gudang"}.</small>` : ""}</td><td class="store-address-cell">${e(location.address || location.location || "Belum diisi")}</td><td>${e(location.phone || "Belum diisi")}</td><td>${location.hasLogo || location.logo ? "Tersimpan" : "Belum diunggah"}</td><td><button type="button" class="small" data-edit-kind="stores" data-edit-id="${e(location.id)}" title="${warehouse ? "Edit gudang" : "Edit cabang"}">Edit</button></td></tr>`).join("") || `<tr><td colspan="5" class="empty">${warehouse ? "Belum ada gudang pada daftar lokasi ini." : "Belum ada cabang."}</td></tr>`}</tbody></table></div></section>`;
  };
  return `<div class="location-directory">${locations.some((location) => sameNameAcrossTypes(location, locations)) ? '<aside class="location-name-notice" role="note"><b>Periksa nama lokasi</b><p>Ada cabang dan gudang dengan nama yang sama. Periksa nama cabang agar lokasi mudah dikenali saat dipilih.</p></aside>' : ""}${section(branches, false)}${section(warehouses, true)}${state.me?.role === "owner" ? '<footer class="page-action-row"><button type="button" class="primary" data-master="stores" title="Tambah cabang">Tambah</button></footer>' : ""}</div>`;
}
export function storeDialog(state, ctx, record) {
  if (!state.access?.master) {
    ctx.toast("Hak akses master diperlukan.", "error");
    return;
  }
  if (!state.stockDemo && Number(state.storeProfileVersion || 0) < 64) {
    ctx.toast("Jalankan SQL store-receipt-064 terlebih dahulu.", "error");
    return;
  }
  if (!record && state.me?.role !== "owner") {
    ctx.toast("Hanya owner yang dapat menambah toko.", "error");
    return;
  }
  const initial = record || {},
    creating = !record,
    requestId = id(),
    storeId = initial.id || id(),
    warehouse = isWarehouse(initial);
  const label = warehouse ? "gudang" : "cabang",
    previewTitle = warehouse ? "Pratinjau identitas gudang" : "Pratinjau header struk";
  const d = ctx.modal(
    `${creating ? "Tambah" : "Edit"} ${label}`,
    `<p class="store-kind-summary"><span class="location-type ${warehouse ? "warehouse" : "branch"}">${locationTypeLabel(initial)}</span>${warehouse ? "Pusat penerimaan dan distribusi barang." : "Cabang penjualan dan pelayanan pelanggan."}</p><div class="store-editor"><div class="store-fields"><label class="field">Nama ${label}<input name="name" required maxlength="100" autocomplete="organization" value="${e(initial.name || "")}" placeholder="${warehouse ? "PT. ALTARA RASA NUSANTARA" : "MANIAC DUREN JABABEKA"}"></label><label class="field">Alamat ${label}<textarea name="address" required maxlength="300" rows="3" autocomplete="street-address" placeholder="Alamat lengkap lokasi">${e(initial.address ?? initial.location ?? "")}</textarea></label><label class="field">Nomor telepon<input name="phone" type="tel" required maxlength="40" autocomplete="tel" value="${e(initial.phone || "")}" placeholder="08… atau +62…"></label><label class="field">${warehouse ? "Logo lokasi" : "Logo header struk"}${uploadField(warehouse ? "Unggah logo lokasi" : "Unggah logo struk", 'data-store-logo-file accept="image/png,image/jpeg,image/webp"')}</label><p class="form-help">PNG, JPG, atau WebP. Logo dikompres otomatis, maksimal 70 KB. Logo boleh dikosongkan.</p><p data-store-logo-status role="status"></p><button type="button" data-store-logo-remove title="Hapus logo">Hapus</button></div><aside class="store-preview"><b>${previewTitle}</b><div class="store-receipt-preview"></div><p class="form-help">${warehouse ? "Nama, alamat, dan telepon digunakan pada invoice dan surat jalan baru. Dokumen yang sudah terbit mempertahankan identitas saat pengiriman." : "Perubahan digunakan pada cetak berikutnya, termasuk cetak ulang transaksi lama."}</p></aside></div>`,
  );
  d.classList.add("store-dialog");
  const form = d.querySelector("form"),
    field = (name) => form.querySelector(`[name="${name}"]`),
    preview = form.querySelector(".store-receipt-preview"),
    status = form.querySelector("[data-store-logo-status]"),
    file = form.querySelector("[data-store-logo-file]"),
    remove = form.querySelector("[data-store-logo-remove]"),
    submit = form.querySelector('[type="submit"]');
  let logo = initial.logo || "",
    changed = false,
    version = 0,
    pending = false,
    saving = false,
    done = false;
  const values = () => ({
    name: field("name").value,
    address: field("address").value,
    phone: field("phone").value,
  });
  const draw = () => {
    preview.innerHTML = receiptHeader({ ...values(), logo });
    remove.hidden = !(logo || (!changed && initial.hasLogo));
  };
  for (const key of ["name", "address", "phone"])
    field(key).addEventListener("input", draw);
  const photoContext = { ...ctx, demo: !!state.stockDemo };
  if (initial.hasLogo && !logo) {
    const ticket = version;
    loadStoreLogo(initial, photoContext)
      .then((value) => {
        if (ticket !== version) return;
        logo = value;
        setFeedback(
          status,
          value
            ? "Logo tersimpan."
            : state.stockDemo
              ? "Unggah logo untuk mencoba pada mode demo."
              : "",
          value ? "success" : "neutral",
        );
        draw();
      })
      .catch(() => {
        if (ticket === version)
          setFeedback(
            status,
            "Pratinjau logo belum termuat. Logo lama tetap dipertahankan saat menyimpan.",
            "error",
          );
      });
  }
  file.onchange = async () => {
    const upload = file.files?.[0];
    if (!upload) return;
    const ticket = ++version;
    pending = true;
    setFeedback(status, "Memproses logo…", "neutral");
    try {
      const result = await compressPhoto(upload, "profile");
      if (ticket !== version) return;
      logo = result.photo;
      changed = true;
      setFeedback(
        status,
        `Logo siap disimpan · ${Math.ceil(result.bytes / 1024)} KB`,
        "success",
      );
      draw();
    } catch (error) {
      if (ticket === version)
        setFeedback(status, error.message + " Logo sebelumnya tetap digunakan.", "error");
    } finally {
      if (ticket === version) {
        pending = false;
        file.value = "";
      }
    }
  };
  remove.onclick = () => {
    version++;
    pending = false;
    logo = "";
    changed = true;
    file.value = "";
    setFeedback(status, "Logo akan dihapus setelah disimpan.", "neutral");
    draw();
  };
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    if (saving || done) return;
    const error = form.querySelector("#form-error");
    error.textContent = "";
    if (pending) {
      error.textContent = "Tunggu logo selesai diproses.";
      return;
    }
    try {
      const data = storeProfile({ ...values(), ...(changed ? { logo } : {}) });
      saving = true;
      submit.disabled = true;
      if (
        await ctx.mutate("store_save", {
          id: requestId,
          storeId,
          creating,
          baseVersion: initial.profileVersion || null,
          ...data,
        })
      ) {
        done = true;
        d.close();
        ctx.render();
        ctx.toast(
          warehouse
            ? "Profil gudang tersimpan."
            : "Data cabang dan header struk tersimpan.",
          "success",
        );
      }
    } catch (err) {
      error.textContent = err.message;
    } finally {
      saving = false;
      submit.disabled = false;
    }
  };
  draw();
  return d;
}
