// A separate tab-scoped login prevents a shared till from silently opening a coworker's chats.
const sessionKey = "md-chatroom-v1";
export const formats = new Map([
  ["image/jpeg", "jpg"],
  ["image/webp", "webp"],
  ["image/png", "png"],
  ["video/mp4", "mp4"],
  ["video/webm", "webm"],
  ["video/quicktime", "mov"],
]);
const limit = 25 * 1024 * 1024;
export function checkFile(file) {
  if (!formats.has(file.type)) throw Error("Pilih JPG, PNG, WebP, MP4, WebM, atau MOV.");
  if (!file.size || file.size > limit)
    throw Error("Ukuran foto atau video harus antara 1 byte dan 25 MB.");
}
export function client(expired) {
  let session, config, refreshing;
  try {
    session = JSON.parse(sessionStorage.getItem(sessionKey));
  } catch {}
  const abort = new AbortController();
  async function request(url, options = {}, timeout = 20000) {
    const timer = new AbortController();
    const cancel = () => timer.abort();
    if (abort.signal.aborted) throw Error("Sesi ditutup.");
    abort.signal.addEventListener("abort", cancel);
    const handle = setTimeout(cancel, timeout);
    try {
      return await fetch(url, { ...options, cache: "no-store", signal: timer.signal });
    } catch {
      throw Error("Koneksi terputus. Coba lagi.");
    } finally {
      clearTimeout(handle);
      abort.signal.removeEventListener("abort", cancel);
    }
  }
  async function configure() {
    if (config) return;
    const response = await request("/api/pos-config");
    const value = await response.json();
    if (
      !value.configured ||
      !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(value.url) ||
      !value.key
    )
      throw Error("Layanan chat belum tersedia.");
    config = value;
  }
  const remember = (value) => {
    if (abort.signal.aborted) return;
    if (!value.access_token || !value.refresh_token) throw Error("Sesi tidak tersedia.");
    session = {
      access: value.access_token,
      refresh: value.refresh_token,
      until: Date.now() + Number(value.expires_in || 3600) * 1000,
    };
    try {
      sessionStorage.setItem(sessionKey, JSON.stringify(session));
    } catch {}
  };
  const forget = () => {
    session = null;
    try {
      sessionStorage.removeItem(sessionKey);
    } catch {}
    abort.abort();
  };
  const invalidate = () => {
    if (!abort.signal.aborted) {
      forget();
      expired();
    }
    throw Error("Sesi berakhir. Silakan masuk kembali.");
  };
  async function refresh() {
    if (refreshing) return refreshing;
    refreshing = (async () => {
      const response = await request(
        config.url + "/auth/v1/token?grant_type=refresh_token",
        {
          method: "POST",
          headers: { apikey: config.key, "Content-Type": "application/json" },
          body: JSON.stringify({ refresh_token: session.refresh }),
        },
      );
      if ([400, 401, 403].includes(response.status)) return invalidate();
      if (!response.ok) throw Error("Tidak bisa memperbarui sesi. Coba lagi.");
      remember(await response.json());
    })().finally(() => {
      refreshing = null;
    });
    return refreshing;
  }
  async function authorized(path, options = {}, timeout) {
    await configure();
    if (!session) return invalidate();
    if (session.until < Date.now() + 60000) await refresh();
    const call = () =>
      request(
        config.url + path,
        {
          ...options,
          headers: {
            ...options.headers,
            apikey: config.key,
            Authorization: "Bearer " + session.access,
          },
        },
        timeout,
      );
    const token = session.access;
    let response = await call();
    if (response.status === 401) {
      if (token === session?.access) await refresh();
      response = await call();
      if (response.status === 401) return invalidate();
    }
    return response;
  }
  return {
    active: () => !!session?.access,
    async login(identifier, password) {
      await configure();
      const response = await request(
        "/api/pos-login",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ identifier, password }),
        },
        45000,
      );
      const value = await response.json();
      if (!response.ok) throw Error(value.error || "Tidak bisa masuk.");
      remember(value);
    },
    logout() {
      if (session && config)
        fetch(config.url + "/auth/v1/logout?scope=local", {
          method: "POST",
          keepalive: true,
          headers: { apikey: config.key, Authorization: "Bearer " + session.access },
        }).catch(() => {});
      forget();
    },
    async rpc(op, payload = {}) {
      const response = await authorized("/rest/v1/rpc/md_chatroom", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op, payload }),
      });
      const value = await response.json();
      if (!response.ok) {
        if (value.message === "Sesi karyawan tidak aktif") return invalidate();
        const known = ["P0001", "42501"].includes(value.code);
        throw Object.assign(
          Error(known ? value.message : "Chat tidak dapat dimuat. Coba lagi."),
          { denied: value.code === "42501" },
        );
      }
      return value;
    },
    async upload(path, file) {
      checkFile(file);
      const response = await authorized(
        "/storage/v1/object/md-chatroom/" + path,
        {
          method: "POST",
          headers: {
            "Content-Type": file.type,
            "cache-control": "0",
            "x-upsert": "false",
          },
          body: file,
        },
        180000,
      );
      // A retry may find an upload already committed. The send RPC independently
      // verifies the exact object, request ID, uploader, type and membership.
      if (!response.ok) {
        const detail = await response.json().catch(() => ({}));
        if (
          response.status !== 409 &&
          detail.error !== "Duplicate" &&
          detail.code !== "KeyAlreadyExists"
        )
          throw Error("Unggah gagal. Periksa koneksi dan ukuran berkas.");
      }
    },
    async download(path) {
      const response = await authorized(
        "/storage/v1/object/authenticated/md-chatroom/" + path,
        {},
        120000,
      );
      if (!response.ok) throw Error("Lampiran tidak tersedia.");
      const blob = await response.blob();
      checkFile(blob);
      if (!path.endsWith("." + formats.get(blob.type)))
        throw Error("Format lampiran tidak sesuai.");
      return blob;
    },
  };
}
