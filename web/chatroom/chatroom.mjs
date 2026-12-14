import { client, formats, checkFile } from "./client.mjs";
import { icon, esc, identity, bubble, day, recent, video } from "./view.mjs";
const $ = (id) => document.getElementById(id);
document
  .querySelectorAll("[data-icon]")
  .forEach((el) => (el.innerHTML = icon(el.dataset.icon)));
const api = client(() => {
  try {
    sessionStorage.setItem("chat-login-message", "Sesi berakhir. Silakan masuk kembali.");
  } catch {}
  location.reload();
});
let me,
  people = [],
  rooms = [],
  version,
  thread,
  filter = "all",
  flashTimer,
  timer;
let queue = Promise.resolve();
const names = new Map(),
  modal = $("modal"),
  scroll = $("scroll"),
  text = $("body");
const name = (id) => names.get(id) || "Karyawan nonaktif";
const title = (r) => r.title || name(r.members.find((id) => id !== me));
const here = () => rooms.find((r) => r.id === thread?.id);
const matches = (s, query) =>
  s.toLocaleLowerCase("id").includes(query.trim().toLocaleLowerCase("id"));
const notice = (message) => {
  clearTimeout(flashTimer);
  $("notice").textContent = message;
  $("notice").hidden = false;
  flashTimer = setTimeout(() => ($("notice").hidden = true), 4200);
};
function showError(err) {
  if (modal.open) $("dialog-error").textContent = err.message;
  else notice(err.message);
}
function dialog(label, html, viewer = false) {
  $("dialog-title").textContent = label;
  $("dialog-content").innerHTML = html;
  $("dialog-error").textContent = "";
  modal.classList.toggle("viewer", viewer);
  if (!modal.open) modal.showModal();
}
$("close").onclick = () => modal.close();
modal.onclose = () => {
  $("dialog-content").replaceChildren();
};
function confirmAction(label, message, action) {
  dialog(
    label,
    `<p>${esc(message)}</p><button id="yes" class="primary">${esc(label)}</button>`,
  );
  $("yes").onclick = () => guard($("yes"), action);
}
async function guard(button, action) {
  button.disabled = true;
  $("dialog-error").textContent = "";
  try {
    await action();
  } catch (err) {
    showError(err);
  } finally {
    button.disabled = false;
  }
}
function contact(person) {
  return `<button class="row" data-person="${person.id}">${identity(person.name)}</button>`;
}
function renderList() {
  const q = $("filter").value;
  const items = rooms.filter(
    (r) =>
      (filter === "all" || (filter === "unread" ? r.unread : r.title)) &&
      matches(title(r), q),
  );
  const hidden = new Set(rooms.filter((r) => !r.title).flatMap((r) => r.members));
  const suggestions =
    filter === "all" && (q || !rooms.length)
      ? people.filter((p) => p.id !== me && !hidden.has(p.id) && matches(p.name, q))
      : [];
  $("room-list").innerHTML =
    items
      .map((r) => {
        const last = r.last;
        const body = last
          ? (last.sender === me
              ? "Anda · "
              : r.title
                ? name(last.sender).split(" ")[0] + " · "
                : "") +
            (last.attachment
              ? (video(last.attachment) ? "Video" : "Foto") + (last.body ? " · " : "")
              : "") +
            last.body
          : r.title
            ? r.members.length + " anggota"
            : "Mulai percakapan";
        return `<button class="row${thread?.id === r.id ? " current" : ""}" data-room="${r.id}">
      ${identity(title(r), body, !!r.title)}
      <span class="meta">${recent(r.updated)}${r.unread ? `<span class="count">${r.unread}</span>` : ""}</span></button>`;
      })
      .join("") +
    (suggestions.length
      ? '<div class="label">Karyawan</div>' + suggestions.map(contact).join("")
      : "") +
    (!items.length && !suggestions.length
      ? `<p class="empty">${q ? "Tidak ada hasil." : filter === "unread" ? "Semua chat sudah dibaca." : filter === "groups" ? "Belum ada grup." : "Belum ada percakapan."}</p>`
      : "");
}
$("filter").oninput = renderList;
document.querySelectorAll("[data-filter]").forEach(
  (button) =>
    (button.onclick = () => {
      filter = button.dataset.filter;
      document
        .querySelectorAll("[data-filter]")
        .forEach((b) => b.setAttribute("aria-pressed", String(button === b)));
      renderList();
    }),
);
function renderHeader() {
  const room = here();
  if (!room) return;
  $("info").innerHTML = identity(
    title(room),
    room.title ? room.members.length + " anggota" : "Chat pribadi",
    !!room.title,
  );
}
function revoke(view) {
  if (!view) return;
  view.observer.disconnect();
  view.urls.forEach((url) => URL.revokeObjectURL(url));
  if (view.preview) URL.revokeObjectURL(view.preview);
}
function closeThread() {
  revoke(thread);
  thread = null;
  $("thread").hidden = true;
  $("welcome").hidden = false;
  $("messages").replaceChildren();
  $("info").replaceChildren();
  $("preview").hidden = true;
  $("thumb").replaceChildren();
  $("filename").textContent = "";
  $("send-state").textContent = "";
  $("file").value = text.value = "";
  $("older").hidden = $("latest").hidden = true;
  if (modal.open) modal.close();
  renderList();
}
$("back").onclick = () => {
  if (history.state?.chat) history.back();
  else closeThread();
};
window.onpopstate = () => {
  if (thread) closeThread();
};
function openThread(id) {
  if (!rooms.some((r) => r.id === id)) return;
  if (thread?.id === id) {
    modal.close();
    return;
  }
  if (!thread && !history.state?.chat) history.pushState({ chat: true }, "");
  closeThread();
  const view = { id, urls: new Set(), tail: 0, first: 0, seen: 0, busy: false };
  view.observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries)
        if (entry.isIntersecting && view === thread) {
          view.observer.unobserve(entry.target);
          entry.target.click();
        }
    },
    { root: scroll, rootMargin: "180px" },
  );
  thread = view;
  $("thread").hidden = false;
  $("welcome").hidden = true;
  $("messages").innerHTML = '<p class="empty">Memuat pesan…</p>';
  renderHeader();
  renderList();
  composer();
  sync();
  if (matchMedia("(min-width:761px)").matches) text.focus();
}
function nearEnd() {
  return scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 90;
}
function toEnd() {
  scroll.scrollTop = scroll.scrollHeight;
  $("latest").hidden = true;
}
$("latest").onclick = toEnd;
async function markRead(view) {
  if (
    view !== thread ||
    !view.tail ||
    view.reading ||
    view.seen >= view.tail ||
    document.hidden ||
    !nearEnd()
  )
    return;
  const seq = view.tail;
  view.reading = true;
  try {
    await api.rpc("seen", { room: view.id, after: seq });
    view.seen = seq;
    if (view === thread && here()?.last?.seq <= seq) {
      here().unread = 0;
      renderList();
    }
  } catch {
    /* The next sync retries the receipt. */
  } finally {
    view.reading = false;
  }
}
scroll.onscroll = () => {
  if (!thread) return;
  $("latest").hidden = nearEnd();
  if (nearEnd()) markRead(thread);
};
function mediaButton(view, button, path) {
  const movie = video(path);
  button.onclick = async () => {
    if (button.disabled || view !== thread) return;
    button.disabled = true;
    button.textContent = "Memuat…";
    try {
      const blob = await api.download(path);
      if (view !== thread) return;
      const url = URL.createObjectURL(blob);
      view.urls.add(url);
      const stay = nearEnd();
      const el = document.createElement(movie ? "video" : "img");
      if (movie) {
        el.controls = true;
        el.playsInline = true;
        el.autoplay = true;
        el.onloadedmetadata = () => {
          if (view === thread && stay) toEnd();
        };
        el.onerror = () => {
          const a = document.createElement("a");
          a.href = url;
          a.download = path.split("/").at(-1);
          a.textContent = "Unduh video";
          el.replaceWith(a);
        };
        button.replaceWith(el);
      } else {
        el.alt = "Foto";
        el.onload = () => {
          if (view === thread && stay) toEnd();
        };
        button.className = "photo";
        button.replaceChildren(el);
        button.disabled = false;
        button.onclick = () => {
          dialog("Foto", '<img alt="Foto ukuran penuh">', true);
          $("dialog-content").querySelector("img").src = url;
        };
      }
      el.src = url;
    } catch (err) {
      button.disabled = false;
      button.textContent = "Coba lagi";
      if (view === thread) notice(err.message);
    }
  };
  if (!movie) view.observer.observe(button);
}
function draw(view, list, older) {
  const priorHeight = scroll.scrollHeight;
  const bottom = nearEnd() || !view.tail || view.forceEnd;
  const fragment = document.createDocumentFragment();
  if (!view.tail) $("messages").replaceChildren();
  let heading = older ? "" : view.lastDay;
  for (const msg of list) {
    const d = day(msg.sent_at);
    if (d !== heading) {
      const label = document.createElement("span");
      label.className = "day";
      label.textContent = d;
      fragment.append(label);
      heading = d;
    }
    const row = bubble(
      msg,
      msg.sender === me,
      here()?.title && msg.sender !== me ? name(msg.sender) : "",
    );
    if (msg.attachment) mediaButton(view, row.querySelector("button"), msg.attachment);
    fragment.append(row);
  }
  if (!view.first || older) {
    $("older").hidden = list.length < 40;
    if (list.length) view.first = list[0].seq;
  }
  if (older) {
    const first = $("messages").firstElementChild;
    if (first?.classList.contains("day") && first.textContent === heading) first.remove();
    $("messages").prepend(fragment);
    scroll.scrollTop += scroll.scrollHeight - priorHeight;
  } else {
    $("messages").append(fragment);
    view.lastDay = heading;
    if (list.length) view.tail = list.at(-1).seq;
    if (!view.tail)
      $("messages").innerHTML =
        '<p class="empty">Belum ada pesan. Kirim sapaan pertama.</p>';
    if (bottom) toEnd();
    else $("latest").hidden = false;
    view.forceEnd = false;
  }
  view.loaded = true;
}
$("older").onclick = () =>
  guard($("older"), async () => {
    const view = thread;
    const list = await api.rpc("history", { room: view.id, before: view.first });
    if (thread === view) draw(view, list, true);
  });
async function refresh() {
  const state = await api.rpc("sync", { version });
  if (state.rooms) {
    me = state.me;
    people = state.people;
    rooms = state.rooms;
    version = state.version;
    names.clear();
    for (const p of people) names.set(p.id, p.name);
    $("profile").innerHTML = identity(name(me), "Akun karyawan");
    $("greeting").textContent = "Halo, " + name(me).split(" ")[0] + "!";
    if (thread && !here()) {
      closeThread();
      notice("Akses percakapan berakhir.");
    }
    renderList();
    renderHeader();
    $("entry").hidden = true;
    $("app").hidden = false;
  }
  const view = thread;
  if (!view) return;
  const last = here()?.last?.seq || 0;
  if (!view.loaded || view.tail < last) {
    const list = await api.rpc("history", {
      room: view.id,
      after: view.tail || undefined,
    });
    if (thread !== view) return;
    draw(view, list, false);
    if (view.tail < last && list.length === 40) return true;
  }
  markRead(view);
}
function schedule(delay) {
  clearTimeout(timer);
  if (!document.hidden && api.active()) timer = setTimeout(sync, delay);
}
function sync() {
  clearTimeout(timer);
  const job = queue.then(refresh);
  queue = job
    .catch((err) => {
      version = null;
      if (err.denied && thread) closeThread();
      if (!me) $("login-error").textContent = err.message;
      else $("profile").innerHTML = identity(name(me), "Menghubungkan kembali…");
    })
    .then((catchUp) => schedule(catchUp ? 50 : thread ? 3000 : 5000));
  return queue;
}
window.addEventListener("online", () => schedule(0));
document.addEventListener("visibilitychange", () => schedule(0));
window.addEventListener("pageshow", (event) => {
  if (event.persisted) location.reload();
});
$("eye").onclick = () => {
  const input = $("password"),
    show = input.type === "password";
  input.type = show ? "text" : "password";
  $("eye").innerHTML = icon(show ? "hidden" : "eye");
  $("eye").setAttribute(
    "aria-label",
    show ? "Sembunyikan kata sandi" : "Tampilkan kata sandi",
  );
};
$("login").onsubmit = async (event) => {
  event.preventDefault();
  const button = $("login").querySelector('[type="submit"]');
  if (button.disabled) return;
  button.disabled = true;
  $("login-error").textContent = "";
  try {
    await api.login($("identifier").value.trim(), $("password").value);
    $("password").value = "";
    await sync();
  } catch (err) {
    $("login-error").textContent = err.message;
  } finally {
    button.disabled = false;
  }
};
$("logout").onclick = () =>
  confirmAction("Keluar", "Keluar dari Chatroom di perangkat ini?", () => {
    clearTimeout(timer);
    api.logout();
    closeThread();
    $("app").hidden = true;
    location.replace("/chatroom/");
  });
if (api.active()) sync();
else {
  try {
    $("login-error").textContent = sessionStorage.getItem("chat-login-message") || "";
    sessionStorage.removeItem("chat-login-message");
  } catch {}
}
async function startDirect(button, id) {
  await guard(button, async () => {
    const result = await api.rpc("direct", { peer: id });
    await sync();
    if (!rooms.some((r) => r.id === result.id))
      throw Error("Percakapan belum dimuat. Coba lagi.");
    openThread(result.id);
  });
}
$("room-list").onclick = (event) => {
  const row = event.target.closest("button");
  if (row?.dataset.person) startDirect(row, row.dataset.person);
  if (row?.dataset.room) openThread(row.dataset.room);
};
function picker(mode) {
  const room = here();
  const direct = mode === "direct",
    adding = mode === "add";
  const label = direct ? "Chat baru" : adding ? "Tambah anggota" : "Buat grup";
  const choices = people.filter(
    (p) => p.id !== me && (!adding || !room.members.includes(p.id)),
  );
  dialog(
    label,
    `<form id="group-form">
    ${mode === "group" ? '<label for="group-title">Nama grup</label><div class="control"><input id="group-title" placeholder="Contoh, Tim Jababeka" maxlength="80" required></div>' : ""}
    <label class="search">${icon("search")}<input type="search" aria-label="Cari karyawan" placeholder="Cari karyawan" id="find"></label>
    <div class="contacts">${choices.map((p) => (direct ? contact(p) : `<label class="contact">${identity(p.name)}<input type="checkbox" name="member" value="${p.id}"></label>`)).join("")}
    <p id="no-match" ${choices.length ? "hidden" : ""}>Tidak ada karyawan yang cocok.</p></div>
    ${direct ? "" : `<button type="submit" class="primary" id="save-group" disabled>${label}</button>`}
  </form>`,
  );
  const form = $("group-form");
  const selected = () =>
    [...form.querySelectorAll("input:checked")].map((el) => el.value);
  const request = crypto.randomUUID();
  $("find").oninput = () => {
    const rows = form.querySelectorAll(".row,.contact");
    for (const row of rows) row.hidden = !matches(row.textContent, $("find").value);
    $("no-match").hidden = [...rows].some((row) => !row.hidden);
  };
  if (direct) {
    form.onsubmit = (event) => event.preventDefault();
    form
      .querySelectorAll("[data-person]")
      .forEach(
        (button) => (button.onclick = () => startDirect(button, button.dataset.person)),
      );
  } else {
    form.onchange = () => {
      const count = selected().length;
      $("save-group").disabled = !count;
      $("save-group").textContent = label + (count ? " (" + count + ")" : "");
    };
    form.onsubmit = (event) => {
      event.preventDefault();
      const button = $("save-group");
      if (button.disabled) return;
      guard(button, async () => {
        const result = await api.rpc(adding ? "add" : "create", {
          request,
          room: adding ? room.id : undefined,
          title: $("group-title")?.value.trim(),
          members: selected(),
        });
        await sync();
        if (!rooms.some((r) => r.id === result.id))
          throw Error("Grup belum dimuat. Coba lagi.");
        if (adding) info();
        else openThread(result.id);
      });
    };
  }
}
document
  .querySelectorAll("[data-start]")
  .forEach((b) => (b.onclick = () => picker(b.dataset.start)));
function info() {
  const room = here();
  if (!room) return;
  const admin = room.admin === me,
    group = !!room.title;
  dialog(
    title(room),
    `<p>${group ? room.members.length + " anggota" : "Chat pribadi"}</p>
    <div class="contacts">${room.members
      .map(
        (id) => `<div class="member">${identity(name(id) + (id === me ? " (Anda)" : ""))}
      ${group && id === room.admin ? "<small>Admin</small>" : group && admin ? `<button data-remove="${id}" class="remove">Keluarkan</button>` : ""}</div>`,
      )
      .join("")}</div>
    ${group ? (admin ? '<button class="secondary" id="add">Tambah anggota</button>' : '<button id="leave">Keluar grup</button>') : ""}`,
  );
  if (!group) return;
  if (admin) {
    $("add").onclick = () => picker("add");
    modal.querySelectorAll("[data-remove]").forEach(
      (button) =>
        (button.onclick = () => {
          const peer = button.dataset.remove;
          confirmAction(
            "Keluarkan",
            `Keluarkan ${name(peer)} dari ${room.title}?`,
            async () => {
              await api.rpc("remove", { room: room.id, peer });
              await sync();
              info();
            },
          );
        }),
    );
  } else
    $("leave").onclick = () =>
      confirmAction("Keluar grup", "Keluar dari " + room.title + "?", async () => {
        await api.rpc("leave", { room: room.id });
        closeThread();
        await sync();
      });
}
$("info").onclick = $("show-info").onclick = info;
function composer() {
  const busy = thread.busy;
  for (const id of ["body", "file", "attach", "clear-file"]) $(id).disabled = busy;
  $("send").disabled = busy || (!text.value.trim() && !thread.file);
  $("send-state").dataset.feedback = thread.failed ? "error" : "neutral";
  $("send-state").textContent = busy
    ? thread.file
      ? "Mengirim lampiran…"
      : "Mengirim…"
    : thread.failed
      ? "Pengiriman belum dikonfirmasi. Tekan kirim untuk mencoba lagi."
      : "";
}
function fileChange(file) {
  if (thread.preview) URL.revokeObjectURL(thread.preview);
  thread.file = file;
  thread.preview = null;
  thread.failed = false;
  thread.request = null;
  $("file").value = "";
  $("thumb").replaceChildren();
  $("preview").hidden = !file;
  if (file) {
    const el = document.createElement(file.type.startsWith("video/") ? "video" : "img");
    thread.preview = URL.createObjectURL(file);
    el.src = thread.preview;
    el.muted = true;
    el.playsInline = true;
    $("filename").textContent =
      file.name + " · " + (file.size / 1048576).toFixed(2) + " MB";
    $("thumb").append(el);
  }
  composer();
}
$("clear-file").onclick = () => fileChange(null);
$("attach").onclick = () => $("file").click();
$("file").onchange = () => {
  const file = $("file").files[0];
  if (!file) return;
  try {
    checkFile(file);
    fileChange(file);
  } catch (err) {
    $("file").value = "";
    notice(err.message);
  }
};
text.oninput = () => {
  thread.failed = false;
  thread.request = null;
  composer();
};
text.onkeydown = (e) => {
  if (
    e.key === "Enter" &&
    !e.shiftKey &&
    !e.isComposing &&
    matchMedia("(pointer:fine)").matches
  ) {
    e.preventDefault();
    $("composer").requestSubmit();
  }
};
$("composer").onsubmit = async (e) => {
  e.preventDefault();
  const view = thread;
  if (!view || view.busy || (!text.value.trim() && !view.file)) return;
  view.busy = true;
  view.failed = false;
  view.request ??= crypto.randomUUID();
  composer();
  try {
    const file = view.file,
      body = text.value.trim();
    const path = file
      ? [view.id, me, view.request + "." + formats.get(file.type)].join("/")
      : undefined;
    if (file && view.uploaded !== path) {
      await api.upload(path, file);
      view.uploaded = path;
    }
    if (!api.active()) return;
    await api.rpc("send", {
      room: view.id,
      request: view.request,
      body,
      file: path,
    });
    if (view !== thread) return;
    view.forceEnd = true;
    text.value = "";
    fileChange(null);
    await sync();
  } catch (err) {
    if (thread !== view && api.active())
      notice("Pesan belum terkonfirmasi. Periksa percakapan asal.");
    if (thread === view) {
      view.failed = true;
      notice(err.message);
    }
  } finally {
    view.busy = false;
    if (thread === view) {
      composer();
      if (matchMedia("(min-width:761px)").matches) text.focus();
    }
  }
};
