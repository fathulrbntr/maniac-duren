"use strict";
const { MenuLogic } = globalThis;
(async () => {
  const catalog = document.querySelector("#catalog"),
    status = document.querySelector("#cart-status"),
    checkout = document.querySelector("#checkout"),
    dialog = document.querySelector("#cart-dialog"),
    dock = document.querySelector(".cart-dock");
  const store = MenuLogic.localStore("maniac-duren-cart-v1");
  let products = [],
    cart = [],
    cartEnabled = true;
  const cards = new Map();
  let activeType = "durian";
  function filterMenu() {
    document
      .querySelectorAll("[data-menu-type]")
      .forEach((button) =>
        button.setAttribute(
          "aria-pressed",
          String(button.dataset.menuType === activeType),
        ),
      );
    products.forEach((product) => {
      cards.get(product.id).hidden = product.menuType !== activeType;
    });
    catalog.querySelectorAll(".menu-group").forEach((section) => {
      section.hidden = ![...section.querySelectorAll(".product-card")].some(
        (card) => !card.hidden,
      );
    });
    let empty = catalog.querySelector(".category-empty");
    if (!empty) {
      empty = el("p", "category-empty");
      catalog.append(empty);
    }
    empty.textContent = `Menu ${MenuLogic.types[activeType].toLowerCase()} belum tersedia.`;
    empty.hidden = products.some((product) => product.menuType === activeType);
  }
  document.querySelectorAll("[data-menu-type]").forEach((button) => {
    button.onclick = () => {
      activeType = button.dataset.menuType;
      filterMenu();
    };
  });
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const say = (text) => {
    status.textContent = text;
  };
  const detail = el("dialog", "product-sheet");
  detail.id = "product-detail";
  detail.setAttribute("aria-labelledby", "detail-title");
  detail.innerHTML =
    '<div class="sheet-top"><button type="button" class="sheet-handle" aria-label="Tutup detail produk"></button><button type="button" class="sheet-close" aria-label="Tutup">×</button></div><div class="sheet-content"><div class="sheet-image"></div><h2 id="detail-title"></h2><p class="sheet-description"></p><p class="sheet-price"></p></div><div class="sheet-footer"><button type="button" class="sheet-add">Tambah ke keranjang</button></div>';
  document.body.append(detail);
  let detailProduct = null,
    detailClosing = false;
  function closeDetail() {
    if (!detail.open || detailClosing) return;
    detailClosing = true;
    detail.classList.add("is-closing");
    const finish = () => {
      clearTimeout(timer);
      detail.removeEventListener("animationend", ended);
      detail.close();
      detail.classList.remove("is-closing");
      detailClosing = false;
    };
    const ended = (event) => {
      if (event.target === detail && event.animationName === "sheet-out") finish();
    };
    const timer = setTimeout(
      finish,
      matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 320,
    );
    detail.addEventListener("animationend", ended);
  }
  function openDetail(product) {
    if (detailClosing) return;
    detailProduct = product;
    detail.querySelector("#detail-title").textContent = product.name;
    detail.querySelector(".sheet-description").textContent = product.description || "";
    detail.querySelector(".sheet-price").textContent =
      product.price === null
        ? "Stok Habis"
        : `${MenuLogic.money(product.price)} / ${product.unit}`;
    const visual = detail.querySelector(".sheet-image"),
      source = cards.get(product.id).querySelector(".product-image img");
    visual.replaceChildren();
    if (source) {
      const img = source.cloneNode();
      img.loading = "eager";
      img.onerror = () => visual.replaceChildren(el("span", "", product.name));
      visual.append(img);
    } else visual.append(el("span", "", product.name));
    const add = detail.querySelector(".sheet-add"),
      qty = cart.find((line) => line.id === product.id)?.qty || 0;
    add.disabled = !cartEnabled || product.price === null || qty >= 99;
    add.textContent =
      product.price === null
        ? "Stok Habis"
        : !cartEnabled
          ? "Ready"
          : qty >= 99
            ? "Maksimal 99 per produk"
            : "Tambah ke keranjang";
    if (!detail.open) detail.showModal();
  }
  detail.querySelector(".sheet-add").onclick = () => {
    if (detailClosing || !detailProduct) return;
    change(detailProduct, 1);
    closeDetail();
  };
  detail
    .querySelectorAll(".sheet-close,.sheet-handle")
    .forEach((button) => (button.onclick = closeDetail));
  detail.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeDetail();
  });
  detail.addEventListener("click", (event) => {
    if (event.target === detail) {
      const r = detail.getBoundingClientRect();
      if (
        event.clientX < r.left ||
        event.clientX > r.right ||
        event.clientY < r.top ||
        event.clientY > r.bottom
      )
        closeDetail();
    }
  });
  let dragStart = null;
  const handle = detail.querySelector(".sheet-top");
  handle.addEventListener("pointerdown", (event) => {
    dragStart = { x: event.clientX, y: event.clientY };
    handle.setPointerCapture(event.pointerId);
  });
  handle.addEventListener("pointerup", (event) => {
    if (
      dragStart &&
      event.clientY - dragStart.y > 60 &&
      Math.abs(event.clientX - dragStart.x) < 100
    )
      closeDetail();
    dragStart = null;
  });
  handle.addEventListener("pointercancel", () => {
    dragStart = null;
  });
  function readCart() {
    try {
      return MenuLogic.reconcile(JSON.parse(store.read() || "[]"), products);
    } catch {
      return [];
    }
  }
  function syncCart() {
    const latest = readCart();
    if (JSON.stringify(cart) === JSON.stringify(latest)) return false;
    cart = latest;
    refresh();
    if (detail.open && !detailClosing) openDetail(detailProduct);
    return true;
  }
  let pending = 0;
  async function updateCart(product, modify, noteOnly = false) {
    if (!cartEnabled || product.price === null) return;
    pending++;
    checkout.disabled = true;
    try {
      await store.exclusive(() => {
        const latest = readCart();
        const changedElsewhere = JSON.stringify(cart) !== JSON.stringify(latest);
        const line = latest.find((item) => item.id === product.id);
        modify(latest, line);
        cart = latest.filter((item) => item.qty > 0);
        const saved = store.write(cart);
        if (noteOnly && !changedElsewhere) drawCard(product);
        else refresh();
        if (!saved)
          say(
            "Keranjang hanya tersimpan di tab ini. Selesaikan pesanan sebelum menutupnya.",
          );
        else if (!noteOnly) {
          const qty = cart.find((item) => item.id === product.id)?.qty || 0;
          say(`${product.name}: ${qty} ${product.unit} di keranjang.`);
        }
      });
    } catch {
      say("Keranjang belum diperbarui. Coba lagi.");
    } finally {
      pending--;
      checkout.disabled = !cartEnabled || !cart.length || pending > 0;
    }
  }
  function openCart() {
    syncCart();
    if (cartEnabled && !dialog.open) dialog.showModal();
  }
  document.querySelector("#open-cart").onclick = openCart;
  document.querySelector("#close-cart").onclick = () => dialog.close();
  document.querySelector("#add-more").onclick = () => dialog.close();
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) {
      const r = dialog.getBoundingClientRect();
      if (
        event.clientX < r.left ||
        event.clientX > r.right ||
        event.clientY < r.top ||
        event.clientY > r.bottom
      )
        dialog.close();
    }
  });
  dialog.addEventListener("close", () => {
    if (!cart.length) document.querySelector(".add-button:not(:disabled)")?.focus();
  });
  function quantity(product, context) {
    const line = cart.find((x) => x.id === product.id),
      controls = el("div", "qty-controls");
    for (const [delta, label] of [
      [-1, "Kurangi"],
      [1, "Tambah"],
    ]) {
      const button = el("button", "", delta === 1 ? "+" : "−");
      button.type = "button";
      button.dataset.focus = `${context}-${product.id}-${delta}`;
      button.setAttribute("aria-label", `${label} ${product.name}`);
      button.disabled = delta === 1 && line.qty >= 99;
      button.onclick = async () => {
        const token = button.dataset.focus;
        await change(product, delta);
        const replacement = [...document.querySelectorAll("[data-focus]")].find(
          (n) => n.dataset.focus === token && !n.disabled,
        );
        (
          replacement ||
          (dialog.open
            ? document.querySelector("#close-cart")
            : cards.get(product.id)?.querySelector("button"))
        )?.focus();
      };
      if (delta === 1) controls.append(el("span", "", `${line.qty}`));
      controls.append(button);
    }
    return controls;
  }
  function change(product, delta) {
    return updateCart(product, (latest, line) => {
      if (line) line.qty = Math.min(99, line.qty + delta);
      else if (delta > 0) latest.push({ id: product.id, qty: 1, note: "" });
    });
  }
  function drawCard(product) {
    const card = cards.get(product.id),
      bottom = card.querySelector(".product-bottom"),
      line = cart.find((x) => x.id === product.id);
    card.classList.toggle("selected", !!line);
    bottom.replaceChildren();
    if (product.price === null) {
      bottom.append(el("span", "stock-label", "Stok Habis"));
      const b = el("button", "add-button", "Tambah");
      b.disabled = true;
      bottom.append(b);
      return;
    }
    if (!cartEnabled) {
      bottom.append(el("span", "product-badge", product.category || ""));
      const readyButton = el("button", "add-button ready-button", "Ready");
      readyButton.type = "button";
      readyButton.disabled = true;
      bottom.append(readyButton);
      return;
    }
    if (line) {
      const note = el("button", "note-button", line.note ? "Edit catatan" : "＋ Catatan");
      note.type = "button";
      note.onclick = () => {
        openCart();
        document.getElementById(`note-${product.id}`)?.focus();
      };
      bottom.append(note, quantity(product, "card"));
    } else {
      bottom.append(el("span", "product-badge", product.category || ""));
      const add = el("button", "add-button", "Tambah");
      add.type = "button";
      add.setAttribute("aria-label", `Tambah ke keranjang: ${product.name}`);
      add.onclick = async () => {
        await change(product, 1);
        card.querySelector(".qty-controls button:last-child")?.focus();
      };
      bottom.append(add);
    }
  }
  function refresh() {
    const active = document.activeElement;
    const note = active?.matches("#cart-items textarea")
      ? {
          id: active.id,
          start: active.selectionStart,
          end: active.selectionEnd,
          value: active.value,
        }
      : null;
    const scroll = dialog.scrollTop;
    document.querySelector("#cart-feedback").textContent = "";
    products.forEach(drawCard);
    const count = cart.reduce((n, l) => n + l.qty, 0),
      total = MenuLogic.money(MenuLogic.total(cart, products));
    dock.hidden = !cartEnabled || !count;
    document.querySelector("#dock-count").textContent = `${count} item`;
    document.querySelector("#dock-total").textContent = total;
    document.querySelector("#cart-total").textContent = total;
    checkout.disabled = !cartEnabled || !count || pending > 0;
    const list = document.querySelector("#cart-items");
    list.replaceChildren();
    if (!count)
      list.append(el("p", "", "Keranjang masih kosong. Tambahkan menu favoritmu."));
    cart.forEach((line) => {
      const product = products.find((p) => p.id === line.id),
        row = el("article", "cart-row"),
        top = el("div", "cart-row-top"),
        info = el("div", "");
      info.append(
        el("h3", "", product.name),
        el(
          "span",
          "line-price",
          `${line.qty} ${product.unit} · ${MenuLogic.money(product.price * line.qty)}`,
        ),
      );
      const thumb = el("div", "cart-thumbnail"),
        source = cards.get(product.id)?.querySelector(".product-image img");
      const fallback = () => {
        thumb.replaceChildren(el("span", "", "Foto belum tersedia"));
      };
      if (source) {
        const img = source.cloneNode();
        img.alt = "";
        img.loading = "lazy";
        img.onerror = fallback;
        thumb.append(img);
      } else fallback();
      info.classList.add("cart-product-info");
      top.append(thumb, info, quantity(product, "dialog"));
      const label = el("label", "", "Catatan produk"),
        input = el("textarea", "");
      input.id = `note-${product.id}`;
      label.htmlFor = input.id;
      input.maxLength = 300;
      input.rows = 2;
      input.placeholder = "Contoh: pilih yang manis";
      input.value = line.note || "";
      input.oninput = () => {
        const text = input.value;
        updateCart(
          product,
          (_, latestLine) => {
            if (latestLine) latestLine.note = text;
          },
          true,
        );
      };
      row.append(top, label, input);
      list.append(row);
    });
    if (note) {
      const field = document.getElementById(note.id);
      if (field) {
        if (pending) field.value = note.value;
        field.focus({ preventScroll: true });
        field.setSelectionRange(note.start, note.end);
      }
    }
    dialog.scrollTop = scroll;
  }
  try {
    const response = await fetch("/menu/menu.json", { cache: "no-cache" });
    if (!response.ok) throw Error("fetch");
    const menuDocument = MenuLogic.documentData(await response.json());
    cartEnabled = menuDocument.cartEnabled;
    const data = menuDocument.products;
    const ids = new Set();
    products = data.map((item) => {
      if (
        !item ||
        typeof item.id !== "string" ||
        !item.id ||
        ids.has(item.id) ||
        typeof item.name !== "string"
      )
        throw Error("product");
      ids.add(item.id);
      return {
        ...item,
        menuType: MenuLogic.menuType(item.menuType),
        price: MenuLogic.price(item.price),
        unit: ["kg", "porsi", "paket", "box", "buah"].includes(item.unit)
          ? item.unit
          : "porsi",
      };
    });
    catalog.replaceChildren();
    const groups = new Map();
    products.forEach((product) => {
      const group =
        typeof product.group === "string" && product.group.trim()
          ? product.group.trim()
          : "Pilihan " + MenuLogic.types[product.menuType];
      if (!groups.has(group)) {
        const section = el("section", "menu-group"),
          grid = el("div", "product-grid");
        section.append(el("h2", "", group), grid);
        catalog.append(section);
        groups.set(group, grid);
      }
      const card = el(
        "article",
        `product-card${product.price === null ? " sold-out" : ""}`,
      );
      card.id = product.id;
      const info = el("div", "product-info");
      info.append(
        el("h3", "", product.name),
        el("p", "product-description", product.description || ""),
      );
      if (product.price !== null)
        info.append(
          el("p", "menu-price", `${MenuLogic.money(product.price)} / ${product.unit}`),
        );
      const visual = el("div", "product-image");
      if (
        typeof product.image === "string" &&
        /^(https?:\/\/|\/(?!\/)|data:image\/(png|jpeg|webp);base64,)/i.test(product.image)
      ) {
        const img = el("img", "");
        img.src = product.image;
        img.alt = product.name;
        img.loading = "lazy";
        img.onerror = () => visual.replaceChildren(el("span", "", product.name));
        visual.append(img);
      } else visual.textContent = product.name;
      const detailButton = el("button", "product-detail-trigger");
      detailButton.type = "button";
      detailButton.setAttribute("aria-label", `Lihat detail ${product.name}`);
      detailButton.setAttribute("aria-haspopup", "dialog");
      detailButton.setAttribute("aria-controls", "product-detail");
      detailButton.onclick = () => openDetail(product);
      card.append(info, visual, detailButton, el("div", "product-bottom"));
      groups.get(group).append(card);
      cards.set(product.id, card);
    });
    if (!products.length) catalog.append(el("p", "", "Menu sedang diperbarui."));
    store.subscribe(syncCart);
    await store.exclusive(() => {
      const stored = store.read();
      cart = readCart();
      // Prune unavailable items only from a fresh, locked snapshot.
      if (stored && JSON.stringify(cart) !== stored) store.write(cart);
    });
    refresh();
    const inquiry = document.querySelector(".package-inquiry");
    function showLinkedProduct() {
      let id;
      try {
        id = decodeURIComponent(location.hash.slice(1));
      } catch {
        id = "";
      }
      const target = products.find((item) => item.id === id);
      if (target) activeType = target.menuType;
      // Keep earlier shared links useful until a real package SKU exists.
      inquiry.hidden = id !== "paket-durian" || !!target;
      if (!inquiry.hidden) {
        inquiry.id = id;
        activeType = "durian";
      }
      filterMenu();
      const destination = target ? cards.get(id) : !inquiry.hidden ? inquiry : null;
      destination?.scrollIntoView();
    }
    showLinkedProduct();
    window.addEventListener("hashchange", showLinkedProduct);
  } catch {
    catalog.replaceChildren(
      el("p", "", "Menu belum dapat dimuat. Muat ulang halaman untuk mencoba kembali."),
    );
    checkout.disabled = true;
  } finally {
    catalog.setAttribute("aria-busy", "false");
  }
  checkout.onclick = () => {
    if (!cartEnabled || pending) return;
    // Checkout is read-only. Never persist a stale tab over a newer order.
    if (syncCart()) {
      document.querySelector("#cart-feedback").textContent =
        "Keranjang berubah di tab lain. Periksa kembali sebelum memesan.";
      return;
    }
    if (!cart.length) return;
    window.open(
      "https://wa.me/628133331105?text=" +
        encodeURIComponent(MenuLogic.message(cart, products)),
      "_blank",
      "noopener,noreferrer",
    );
  };
})();
