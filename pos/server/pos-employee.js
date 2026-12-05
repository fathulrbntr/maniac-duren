// Service role stays on the server. Every operation must pass the employee-management target RPC.
const { createHash } = require("node:crypto");
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const validUuid = (value) => typeof value === "string" && uuid.test(value);
function linkOperationId(employeeId, userId, actorId, dataEpoch) {
  // Retries can recover an Auth user even when its first response was lost.
  // The same employee/user/actor/epoch must keep the same database operation.
  const hash = createHash("sha256")
    .update(
      JSON.stringify([
        "pos-employee-link-v1",
        employeeId.toLowerCase(),
        userId.toLowerCase(),
        actorId.toLowerCase(),
        dataEpoch?.toLowerCase() || null,
      ]),
    )
    .digest();
  hash[6] = (hash[6] & 0x0f) | 0x80;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.toString("hex").slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "Gunakan POST" });
  const url = process.env.POS_SUPABASE_URL,
    key = process.env.POS_SUPABASE_PUBLISHABLE_KEY,
    secret = process.env.POS_SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key || !secret)
    return res
      .status(503)
      .json({ error: "Konfigurasi akun belum lengkap. Hubungi owner." });
  const auth = req.headers.authorization || "";
  if (!auth.startsWith("Bearer "))
    return res.status(401).json({ error: "Login diperlukan" });
  let body;
  try {
    body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
  } catch {
    return res.status(400).json({ error: "Data akun tidak valid" });
  }
  if (!body || typeof body !== "object" || Array.isArray(body))
    return res.status(400).json({ error: "Data akun tidak valid" });
  const { employeeId, password, action = "create" } = body;
  if (
    !["create", "reset"].includes(action) ||
    !validUuid(employeeId) ||
    typeof password !== "string" ||
    password.length < 6 ||
    password.length > 128
  )
    return res
      .status(400)
      .json({ error: "ID karyawan dan password 6–128 karakter wajib diisi." });
  const api = async (path, payload, admin = false, method = "POST") => {
    const response = await fetch(url + path, {
      method,
      headers: {
        apikey: admin ? secret : key,
        Authorization: admin ? "Bearer " + secret : auth,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20000),
    });
    const data = await response.json();
    if (!response.ok)
      throw Error(
        data.message || data.msg || data.error_description || "Permintaan akun gagal",
      );
    return data;
  };
  try {
    const target = await api("/rest/v1/rpc/pos_account_target", {
      employee_id: employeeId,
    });
    if (
      !target ||
      typeof target !== "object" ||
      Array.isArray(target) ||
      typeof target.linked !== "boolean" ||
      ((target.linked || target.userId != null) && !validUuid(target.userId))
    )
      throw Error("Respons akun tidak lengkap. Coba lagi.");
    if (action === "reset") {
      if (!target.linked || !target.userId)
        throw Error("Karyawan belum memiliki akun login. Buat akun terlebih dahulu.");
    } else {
      if (target.linked) return res.status(200).json({ ok: true });
      if (!target.active) throw Error("Aktifkan karyawan sebelum membuat akun.");
      if (target.existingUnrelated)
        throw Error("Email sudah digunakan akun lain. Gunakan email berbeda.");
    }
    // Read with the caller's credentials, before any Auth side effects. Older
    // open pages need no new request fields. A reset during this attempt must
    // still reject the captured epoch; never fetch a new one to retry the link.
    const snapshot = await api("/rest/v1/rpc/pos_read", {});
    if (
      !validUuid(snapshot?.me?.userId) ||
      !(snapshot?.dataEpoch === null || validUuid(snapshot?.dataEpoch))
    )
      throw Error("Respons data akun belum lengkap. Muat ulang lalu coba lagi.");
    if (action === "reset") {
      await api("/auth/v1/admin/users/" + target.userId, { password }, true, "PUT");
      return res.status(200).json({ ok: true });
    }
    // A recovered Auth user keeps its original password. Only explicit reset
    // may change it; a concurrent create retry must not alter a linked account.
    let userId = target.userId;
    if (!userId) {
      const user = await api(
        "/auth/v1/admin/users",
        {
          email: target.email,
          password,
          email_confirm: true,
          app_metadata: { employee_id: employeeId },
        },
        true,
      );
      userId = user.id || user.user?.id;
      if (!validUuid(userId)) throw Error("Respons pembuatan akun tidak valid");
    }
    await api("/rest/v1/rpc/pos_mutate", {
      action: "employee_link",
      payload: {
        id: linkOperationId(employeeId, userId, snapshot.me.userId, snapshot.dataEpoch),
        employeeId,
        userId,
        dataEpoch: snapshot.dataEpoch,
      },
    });
    return res.status(200).json({ ok: true });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
};
