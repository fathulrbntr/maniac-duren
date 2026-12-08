import { confirmAction } from "../../shared/confirmation.mjs";
const { MenuLogic } = globalThis;
const store = MenuLogic.localStore("maniac-duren-menu-draft-v1");
const form = document.querySelector("#product-form");
const status = document.querySelector("#status");
const fields = [
  "name",
  "category",
  "price",
  "description",
  "image",
  "unit",
  "group",
  "menuType",
];
let activeType = "durian";
document.querySelectorAll("[data-menu-type]").forEach((button) => {
  button.onclick = () => {
    activeType = button.dataset.menuType;
    if (!editing) form.elements.menuType.value = activeType;
    render();
  };
});
let cartEnabled = true;
const cartSwitch = document.querySelector("#cart-enabled");
const snapshot = () => ({ cartEnabled, products: items });
function loadDocument(data) {
  const parsed = MenuLogic.documentData(data);
  return {
    cartEnabled: parsed.cartEnabled,
    products: validate(MenuLogic.migrate(parsed.products)),
  };
}
function adopt(draft) {
  items = draft.products;
  cartEnabled = draft.cartEnabled;
}
cartSwitch.onchange = () => {
  const enabled = cartSwitch.checked;
  save((latest) => ({ ...latest, cartEnabled: enabled }));
};
let items = [],
  editing = null,
  ready = false,
  saving = false,
  lastRead = null;
const say = (message) => {
  status.textContent = message;
};
const validImage = (value) =>
  !value || /^(https?:\/\/|\/(?!\/)|data:image\/(png|jpeg|webp);base64,)/i.test(value);
function validate(data) {
  if (!Array.isArray(data) || data.length > 200)
    throw new Error("File harus berisi daftar maksimal 200 produk.");
  const ids = new Set();
  return data.map((item) => {
    if (!item || typeof item.name !== "string" || !item.name.trim())
      throw new Error("Setiap produk harus memiliki nama.");
    const clean = {};
    fields
      .filter((key) => key !== "price")
      .forEach((key) => {
        if (item[key] != null && typeof item[key] !== "string")
          throw new Error("Format data produk tidak sesuai.");
        clean[key] = (item[key] || "").trim();
      });
    if (typeof item.group === "string") clean.group = item.group.trim();
    clean.menuType = MenuLogic.menuType(item.menuType);
    clean.price = MenuLogic.price(item.price);
    clean.unit = ["porsi", "kg", "paket", "box", "buah"].includes(clean.unit)
      ? clean.unit
      : "porsi";
    if (!validImage(clean.image))
      throw new Error(
        "Gunakan tautan foto http/https, lokasi /assets/, atau unggahan foto.",
      );
    let id =
      typeof item.id === "string" && /^[a-zA-Z0-9_-]+$/.test(item.id)
        ? item.id
        : crypto.randomUUID();
    if (ids.has(id)) id = crypto.randomUUID();
    ids.add(id);
    clean.id = id;
    return clean;
  });
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function syncDraft() {
  const raw = store.read();
  if (raw === lastRead) return;
  if (!raw)
    throw Error(
      "Draf di browser telah dihapus. Muat ulang menu publik sebelum menyimpan.",
    );
  adopt(loadDocument(JSON.parse(raw)));
  lastRead = raw;
  render();
  say(
    "Daftar menu diperbarui dari tab lain. Isian yang sedang Anda edit tetap dipertahankan.",
  );
}
async function save(update, replaceVersion) {
  if (saving || !ready) return false;
  saving = true;
  document.querySelector("#submit").disabled = true;
  document.querySelector("#download").disabled = true;
  cartSwitch.disabled = true;
  try {
    return await store.exclusive(() => {
      if (replaceVersion === undefined) syncDraft();
      else if (store.read() !== replaceVersion)
        throw Error(
          "Draf berubah di tab lain. Periksa versi terbaru sebelum mengganti seluruh menu.",
        );
      const next = update(snapshot());
      if (!next) return false;
      const saved = store.write(next);
      lastRead = JSON.stringify(next);
      adopt(next);
      say(
        saved
          ? "Draf tersimpan di browser. Unduh menu.json untuk memperbarui website."
          : "Penyimpanan browser tidak tersedia atau penuh. Draf hanya ada di tab ini. Unduh menu.json sebelum menutupnya.",
      );
      return true;
    });
  } catch (error) {
    say(error.message);
    return false;
  } finally {
    saving = false;
    document.querySelector("#submit").disabled = false;
    document.querySelector("#download").disabled = false;
    render();
  }
}
function clearForm() {
  editing = null;
  form.reset();
  form.elements.menuType.value = activeType;
  document.querySelector("#form-title").textContent = "Tambah produk";
  document.querySelector("#submit").textContent = "Tambah menu";
  document.querySelector("#cancel").hidden = true;
  preview();
}
function preview() {
  const img = document.querySelector("#photo-preview");
  const src = form.elements.image.value.trim();
  img.hidden = !src || !validImage(src);
  if (!img.hidden) img.src = src;
  else img.removeAttribute("src");
}
document.querySelector("#photo-preview").addEventListener("error", () => {
  document.querySelector("#photo-preview").hidden = true;
  say("Foto tidak dapat dimuat. Periksa lokasi atau tautan gambar.");
});
function render() {
  cartSwitch.checked = cartEnabled;
  cartSwitch.disabled = !ready || saving;
  document.querySelector("#cart-mode").textContent = cartEnabled ? "ON" : "OFF";
  const list = document.querySelector("#items");
  list.replaceChildren();
  document
    .querySelectorAll("[data-menu-type]")
    .forEach((button) =>
      button.setAttribute("aria-pressed", String(button.dataset.menuType === activeType)),
    );
  const visible = items.filter((item) => item.menuType === activeType);
  document.querySelector("#count").textContent = `(${visible.length} / ${items.length})`;
  if (!visible.length) {
    const p = document.createElement("p");
    p.textContent = `Belum ada menu ${MenuLogic.types[activeType].toLowerCase()}. Tambahkan produk pertama Anda.`;
    list.append(p);
  }
  visible.forEach((item) => {
    const row = document.createElement("article");
    row.className = "item";
    const image = document.createElement("img");
    image.alt = item.name;
    if (item.image) image.src = item.image;
    image.addEventListener("error", () => {
      image.hidden = true;
    });
    const info = document.createElement("div");
    const name = document.createElement("h3");
    name.textContent = item.name;
    const price = document.createElement("p");
    price.textContent =
      item.price === null
        ? "Stok Habis"
        : MenuLogic.money(item.price) + " / " + item.unit;
    const actions = document.createElement("div");
    actions.className = "actions";
    const edit = document.createElement("button");
    edit.textContent = "Edit";
    edit.setAttribute("aria-label", `Edit ${item.name}`);
    edit.onclick = async () => {
      if (
        editing &&
        !(await confirmAction(
          "Ganti produk yang sedang diedit? Isian yang belum disimpan akan dibuang.",
        ))
      )
        return;
      editing = item;
      fields.forEach((key) => {
        form.elements[key].value = item[key] ?? "";
      });
      document.querySelector("#photo").value = "";
      document.querySelector("#form-title").textContent = "Edit produk";
      document.querySelector("#submit").textContent = "Simpan perubahan";
      document.querySelector("#cancel").hidden = false;
      preview();
      form.elements.name.focus();
    };
    const remove = document.createElement("button");
    remove.textContent = "Hapus";
    remove.className = "delete";
    remove.setAttribute("aria-label", `Hapus ${item.name}`);
    remove.onclick = async () => {
      if (!(await confirmAction(`Hapus ${item.name} dari draf menu?`))) return;
      const removed = await save((latest) => {
        if (
          !same(
            item,
            latest.products.find((x) => x.id === item.id),
          )
        )
          throw Error(
            "Produk sudah berubah di tab lain. Periksa kembali sebelum menghapus.",
          );
        return { ...latest, products: latest.products.filter((x) => x.id !== item.id) };
      });
      if (removed && editing?.id === item.id) clearForm();
    };
    actions.append(edit, remove);
    info.append(name, price, actions);
    row.append(image, info);
    list.append(row);
  });
}
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!ready || saving) return;
  try {
    const before = editing;
    const entry = Object.fromEntries(
      fields.map((key) => [key, form.elements[key].value.trim()]),
    );
    entry.id = before?.id || crypto.randomUUID();
    const cleaned = validate([entry])[0];
    let conflict;
    const apply = (latest, override = false) => {
      if (!before) {
        if (latest.products.length >= 200) throw Error("Maksimal 200 produk.");
        return { ...latest, products: [...latest.products, cleaned] };
      }
      const current = latest.products.find((item) => item.id === before.id);
      if (!current)
        throw Error(
          "Produk sudah dihapus di tab lain. Isian tetap tersedia untuk disalin.",
        );
      if (override && !same(current, conflict))
        throw Error(
          "Produk berubah lagi. Periksa versi terbaru dan coba simpan kembali.",
        );
      const merged = MenuLogic.mergeProduct(before, cleaned, current, override);
      if (!merged) {
        conflict = current;
        return null;
      }
      return {
        ...latest,
        products: latest.products.map((item) => (item.id === before.id ? merged : item)),
      };
    };
    let saved = await save(apply);
    if (conflict) {
      if (
        !(await confirmAction(
          `Produk ${before.name} berubah di tab lain pada kolom yang sama. Gunakan isian Anda untuk kolom tersebut? Pilih Batal untuk mempertahankan versi tersimpan dan tetap melihat isian Anda.`,
        ))
      ) {
        say("Perubahan belum disimpan. Isian Anda tetap tersedia.");
        return;
      }
      saved = await save((latest) => apply(latest, true));
    }
    if (saved) {
      activeType = items.find((item) => item.id === cleaned.id).menuType;
      clearForm();
      render();
    }
  } catch (error) {
    say(error.message);
  }
});
document.querySelector("#cancel").onclick = clearForm;
form.elements.image.addEventListener("input", preview);
document.querySelector("#download").onclick = () => {
  if (!ready || saving) return;
  try {
    syncDraft();
  } catch (error) {
    say(error.message);
    return;
  }
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(snapshot(), null, 2)], {
      type: "application/json",
    }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "menu.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  say(
    "File menu.json diunduh. Ganti web/menu/menu.json di proyek, lalu deploy agar pengunjung melihat perubahan.",
  );
};
document.querySelector("#import").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  if (!file || !ready || saving) return;
  const expected = store.read();
  try {
    if (file.size > 25 * 1024 * 1024)
      throw new Error("File terlalu besar. Maksimal 25 MB.");
    const parsed = MenuLogic.documentData(JSON.parse(await file.text()));
    const imported = validate(MenuLogic.migrate(parsed.products));
    if (!(await confirmAction("Ganti seluruh draf dengan menu dari file ini?"))) return;
    if (
      await save(
        () => ({ products: imported, cartEnabled: parsed.cartEnabled }),
        expected,
      )
    )
      clearForm();
  } catch (error) {
    say(`Impor gagal: ${error.message}`);
  } finally {
    event.target.value = "";
  }
});
async function published() {
  const response = await fetch("/menu/menu.json", { cache: "no-cache" });
  if (!response.ok) throw new Error("Gagal memuat menu publik.");
  return loadDocument(await response.json());
}
document.querySelector("#reset").onclick = async () => {
  const expected = store.read();
  if (!(await confirmAction("Buang draf dan muat ulang menu yang sudah dipublikasikan?")))
    return;
  try {
    const next = await published();
    ready = true;
    if (await save(() => next, expected)) clearForm();
  } catch (error) {
    say(error.message);
  }
};
store.subscribe(() => {
  if (!ready) return;
  try {
    syncDraft();
  } catch (error) {
    say(error.message);
  }
});
(async () => {
  try {
    lastRead = store.read();
    if (lastRead) {
      try {
        adopt(loadDocument(JSON.parse(lastRead)));
        say("Draf browser dimuat. Perubahan belum dipublikasikan.");
      } catch {
        adopt(await published());
        say("Draf lama tidak valid. Menu publik dimuat.");
      }
    } else {
      adopt(await published());
      say("Menu publik dimuat. Siap menambah atau mengedit produk.");
    }
    ready = true;
    render();
    syncDraft();
  } catch {
    say(
      "Menu gagal dimuat. Pastikan web/menu/menu.json tersedia, lalu klik Muat ulang menu publik.",
    );
  }
})();
