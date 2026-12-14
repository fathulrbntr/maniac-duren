import { chromium } from "playwright";
import { chatFixture } from "./helpers/chatroom-db.mjs";
import { readFileSync, mkdirSync } from "node:fs";
import assert from "node:assert/strict";

const fixture = await chatFixture();
const { users, db, upload, rpc, read } = fixture;
const browser = await chromium.launch({
  executablePath: process.env.BROWSER_EXECUTABLE || undefined,
  args: ["--no-sandbox"],
});
const root = "https://md.local",
  base = "https://chatfixture.supabase.co";
const media = new Map(),
  errors = [];
const saved = "test-results/chatroom";
mkdirSync(saved, { recursive: true });
const policy = JSON.parse(readFileSync("vercel.json", "utf8")).headers.find((item) =>
  item.source.includes("chatroom"),
).headers;
const shot = (page, file) => page.screenshot({ path: saved + "/" + file + ".png" });
const fit = async (page) =>
  assert(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
  );
const pages = [];
let lose = false;
async function login(n, width, height) {
  const user = users[n];
  const page = await browser.newPage({
    viewport: { width, height },
    colorScheme: n ? "dark" : "light",
  });
  pages.push(page);
  page.setDefaultTimeout(12000);
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error" && msg.text().includes("Security Policy"))
      errors.push(msg.text());
  });
  await page.route("**/*", async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      path = url.pathname;
    const headers = {
      "access-control-allow-origin": root,
      "access-control-allow-methods": "POST, GET, OPTIONS",
      "access-control-allow-headers": "*",
    };
    headers["access-control-allow-headers"] =
      req.headers()["access-control-request-headers"] ||
      "authorization,apikey,content-type";
    const json = (data, status = 200) => route.fulfill({ status, headers, json: data });
    try {
      if (url.origin === root) {
        if (path === "/api/pos-config")
          return json({ configured: true, url: base, key: "sb_publishable_fixture" });
        if (path === "/api/pos-login") {
          const input = req.postDataJSON();
          assert.equal(input.identifier, user.name);
          return json({
            access_token: user.uid,
            refresh_token: "mock",
            expires_in: 3600,
          });
        }
        const file = path.replace(/^\/chatroom\/?$/, "/chatroom/index.html");
        return route.fulfill({
          path: "dist" + file,
          headers: Object.fromEntries(policy.map((h) => [h.key, h.value])),
          ...(file.endsWith(".mjs") ? { contentType: "text/javascript" } : {}),
        });
      }
      assert.equal(url.origin, base);
      if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
      assert.equal(req.headers().authorization, "Bearer " + user.uid);
      if (path === "/auth/v1/logout") return json({});
      if (path === "/rest/v1/rpc/md_chatroom") {
        const { op, payload } = req.postDataJSON();
        const result = await rpc(user, op, payload);
        if (lose && op === "send") {
          lose = false;
          return route.abort("failed");
        }
        return json(result);
      }
      const key = path.split("/md-chatroom/")[1];
      assert(key);
      if (req.method() === "POST") {
        const body = req.postDataBuffer(),
          type = req.headers()["content-type"];
        await upload(user, key, type, body.length);
        media.set(key, { body, type });
        return json({ Key: key });
      }
      assert(await read(user, key));
      const { body, type } = media.get(key);
      return route.fulfill({ body, headers, contentType: type });
    } catch (err) {
      errors.push(err.message);
      console.log(err.message.slice(0, 185));
      return json({ message: err.message }, 400);
    }
  });
  await page.goto(root + "/chatroom");
  await fit(page);
  await shot(page, "login-" + n);
  await page.fill("#identifier", user.name);
  await page.fill("#password", "test");
  await page.click("#login .primary");
  await page.waitForSelector("#app:visible");
  return page;
}
const send = async (p, msg) => {
  await p.fill("#body", msg);
  await p.click("#send");
  await p.locator("#messages .bubble").filter({ hasText: msg }).waitFor();
};
try {
  const a = await login(0, 1366, 850),
    b = await login(1, 390, 844);
  await shot(a, "start");
  await fit(b);
  await a.click('.brand [data-start="direct"]');
  await a.fill("#find", "bagas");
  await a.locator("#modal .row:visible").click();
  await send(a, "Pagi, stok Monthong hari ini masih ada?");
  await b.locator("#room-list .count").waitFor();
  await b.locator("#room-list .row").filter({ hasText: "Alya" }).click();
  await b.locator("#messages").getByText(/Pagi,/).waitFor();
  await send(b, "Masih ada. Siap diterima jam 10.");
  await a
    .locator("#messages")
    .getByText(/Siap diterima/)
    .waitFor();
  await a.setInputFiles("#file", "shared/assets/logo.png");
  await send(a, "Foto logo");
  await b.locator("#messages img").waitFor();
  await b.click("#messages img");
  await b.waitForSelector("dialog.viewer img");
  await b.click("#close");
  const data = await a.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 180;
    canvas.height = 100;
    const ctx = canvas.getContext("2d"),
      stream = canvas.captureStream(10);
    const rec = new MediaRecorder(stream, { mimeType: "video/webm" }),
      parts = [];
    rec.ondataavailable = (e) => parts.push(e.data);
    const done = new Promise((r) => (rec.onstop = r));
    rec.start();
    for (let i = 0; i < 6; i++) {
      ctx.fillStyle = "#165840";
      ctx.fillRect(0, 0, 180, 100);
      ctx.fillStyle = "white";
      ctx.fillText("Maniac Duren", 20 + i * 2, 45);
      await new Promise((r) => setTimeout(r, 90));
    }
    rec.stop();
    await done;
    return Array.from(new Uint8Array(await new Blob(parts).arrayBuffer()));
  });
  await b.setInputFiles("#file", {
    name: "video.webm",
    mimeType: "video/webm",
    buffer: Buffer.from(data),
  });
  await send(b, "Video toko");
  await a.click("#messages .media-load");
  await a.waitForFunction(
    () => document.querySelector("#messages video")?.readyState >= 2,
  );
  await fit(a);
  await fit(b);
  await shot(a, "direct");
  await shot(b, "mobile");
  await a.click('.brand [data-start="group"]');
  await a.fill("#group-title", "Tim Toko");
  await a.locator("#modal .contact").filter({ hasText: "Bagas" }).click();
  await a.locator("#modal .contact").filter({ hasText: "Citra" }).click();
  await shot(a, "create");
  await a.click("#save-group");
  await a.locator("#info").getByText("Tim Toko").waitFor();
  await send(a, "Selamat pagi, tim!");
  await b.click("#back");
  await b.locator("#room-list .row").filter({ hasText: "Tim Toko" }).click();
  await b.locator("#messages").getByText("Selamat pagi, tim!").waitFor();
  await send(b, "<b>Siap!</b>");
  assert.equal(await b.locator(".bubble p b").count(), 0);
  lose = true;
  await a.fill("#body", "Tes kirim ulang");
  await a.click("#send");
  await a
    .locator("#send-state")
    .getByText(/belum dikonfirmasi/)
    .waitFor();
  assert.equal(await a.locator("#send-state").getAttribute("data-feedback"), "error");
  await a.click("#send");
  // The draft clears on acknowledgement, before the history request completes.
  await a.waitForFunction(
    () =>
      !document.querySelector("#body").value && !document.querySelector("#body").disabled,
  );
  const replayed = a.locator("#messages").getByText("Tes kirim ulang", { exact: true });
  await replayed.waitFor();
  assert.equal(await replayed.count(), 1);
  assert.equal(await a.locator("#send-state").getAttribute("data-feedback"), "neutral");
  await a.click("#info");
  await a.click("#add");
  await a.locator("#modal .contact").filter({ hasText: "Dimas" }).click();
  await a.click("#save-group");
  await a.locator(".member").filter({ hasText: "Dimas" }).waitFor();
  await a.click("#close");
  await a.reload();
  await a.locator("#room-list .row").filter({ hasText: "Tim Toko" }).click();
  await a.locator("#messages").getByText("<b>Siap!</b>").waitFor();
  await shot(a, "group");
  await a.click("#logout");
  await a.click("#yes");
  await a.waitForSelector("#login:visible");
  assert.deepEqual(errors, []);
  console.log(
    "PASS chatroom desktop/mobile, real SQL fixture, session, DM, groups, image, video playback, safe text, polling, retry, logout.",
  );
} catch (err) {
  for (const [n, p] of pages.entries()) await shot(p, "failure" + n).catch(() => {});
  console.log(errors.slice(0, 8));
  throw err;
} finally {
  await browser.close();
  await db.close();
}
