import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID as id } from "node:crypto";
import { chatFixture } from "./helpers/chatroom-db.mjs";
test("Employee chat permissions, media and delivery", async (t) => {
  const {
    users: [a, b, c, d],
    db,
    as,
    rpc,
    upload,
    read,
  } = await chatFixture();
  t.after(() => db.close());
  const room = (await rpc(a, "direct", { peer: b.id })).id;
  await t.test("restrict to active employees with a live session", async () => {
    const directory = await rpc(a, "sync");
    assert.equal(directory.me, a.id);
    assert.deepEqual(Object.keys(directory.people[0]).sort(), ["id", "name"]);
    assert.deepEqual(await rpc(a, "sync", { version: directory.version }), {
      version: directory.version,
    });
    await assert.rejects(
      as(a, (x) => x.query("select * from md_chat.messages")),
      /permission denied/,
    );
    await assert.rejects(
      db.transaction(async (tx) => {
        await tx.exec("set local role anon");
        await tx.query("select public.md_chatroom('sync','{}')");
      }),
      /permission denied/,
    );
    await assert.rejects(rpc({ ...a, session: b.session }, "sync"), /tidak aktif/);
    await assert.rejects(rpc(a, "direct", { peer: a.id }), /Pilih/);
    await assert.rejects(rpc(a, "direct", { peer: id() }), /Pilih/);
    await db.query("update public.md_pos_employees set active=false where id=$1", [d.id]);
    await assert.rejects(rpc(d, "sync"), /tidak aktif/);
    assert.equal((await rpc(a, "sync")).people.length, 3);
    await assert.rejects(
      rpc(a, "create", { title: "Team", request: id(), members: [d.id] }),
      /Pilih/,
    );
  });
  await t.test(
    "one direct room and one message on retries, immutable sender and unread count",
    async () => {
      assert.equal((await rpc(b, "direct", { peer: a.id })).id, room);
      assert.equal((await rpc(c, "sync")).rooms.length, 0);
      for (const op of ["history", "send", "add", "seen", "remove"])
        await assert.rejects(
          rpc(c, op, { room, members: [a.id], request: id(), body: "Tidak bisa" }),
          /tidak tersedia/,
        );
      await assert.rejects(rpc(a, "add", { room, members: [c.id] }), /ditolak/);
      const post = { request: id(), room, sender: b.id, body: "  Halo!  " };
      const first = await rpc(a, "send", post);
      assert.deepEqual(await rpc(a, "send", post), first);
      await assert.rejects(rpc(a, "send", { ...post, body: "Berbeda" }), /berbeda/);
      await assert.rejects(
        rpc(a, "send", { room, body: "  ", request: id() }),
        /tidak valid/,
      );
      const list = await rpc(b, "history", { room });
      assert.equal(list.length, 1);
      assert.equal(list[0].body, "Halo!");
      assert.equal(list[0].sender, a.id);
      assert.equal((await rpc(b, "sync")).rooms[0].unread, 1);
      await rpc(b, "seen", { room, after: first.seq });
      assert.equal((await rpc(b, "sync")).rooms[0].unread, 0);
    },
  );
  await t.test(
    "private photo and video, only uploader may attach, revocation applies immediately",
    async () => {
      const req = { request: id(), members: [b.id], title: "Tim Toko" };
      const group = (await rpc(a, "create", req)).id;
      assert.equal((await rpc(a, "create", req)).id, group);
      await assert.rejects(rpc(b, "add", { room: group, members: [c.id] }), /ditolak/);
      await rpc(a, "add", { room: group, members: [c.id] });
      for (const [ext, mime] of [
        ["jpg", "image/jpeg"],
        ["mp4", "video/mp4"],
      ]) {
        const request = id(),
          file = [group, a.id, request + "." + ext].join("/");
        const post = { room: group, request, file };
        await assert.rejects(rpc(a, "send", post), /Lampiran/);
        await assert.rejects(upload(c, file, mime), /security/);
        await assert.rejects(upload(a, file + ".html", mime), /security/);
        await upload(a, file, mime);
        assert.equal(await read(b, file), 0);
        await assert.rejects(rpc(b, "send", post), /Lampiran/);
        await rpc(a, "send", post);
        assert.equal(await read(b, file), 1);
        assert.equal(await read(c, file), 1);
        assert.equal((await rpc(c, "history", { room: group })).at(-1).attachment, file);
        await rpc(a, "remove", { room: group, peer: c.id });
        assert.equal(await read(c, file), 0);
        await assert.rejects(rpc(c, "history", { room: group }), /tidak tersedia/);
        await rpc(a, "add", { room: group, members: [c.id] });
      }
      await rpc(c, "leave", { room: group });
      assert.equal((await rpc(c, "sync")).rooms.length, 0);
      await db.query("update public.md_pos_employees set active=false where id=$1", [
        c.id,
      ]);
      await assert.rejects(rpc(c, "sync"), /tidak aktif/);
    },
  );
  await t.test(
    "messages are paged in order, including catch-up after going offline",
    async () => {
      for (let n = 0; n < 42; n++)
        await rpc(a, "send", { room, request: id(), body: String(n) });
      const latest = await rpc(b, "history", { room });
      assert.equal(latest.length, 40);
      assert.equal(latest.at(-1).body, "41");
      const older = await rpc(b, "history", { room, before: latest[0].seq });
      assert.equal(older.length, 3);
      assert.deepEqual(
        await rpc(b, "history", { room, after: older.at(-1).seq }),
        latest,
      );
    },
  );
});
