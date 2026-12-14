import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

export async function chatFixture() {
  const db = new PGlite();
  const users = ["Alya Putri", "Bagas Aditya", "Citra Lestari", "Dimas Rahman"].map(
    (name) => ({
      name,
      id: randomUUID(),
      uid: randomUUID(),
      session: randomUUID(),
    }),
  );
  await db.exec(`
    create role authenticated; create role anon;
    create schema auth; create schema storage;
    create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
    create function auth.jwt() returns jsonb language sql stable as $$ select jsonb_build_object('session_id',current_setting('test.sid',true)) $$;
    create table public.md_pos_employees(id uuid primary key,user_id uuid unique,name text,active boolean default true);
    create table public.md_pos_staff(user_id uuid primary key);
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(bucket_id text,name text,owner_id text,metadata jsonb,primary key(bucket_id,name));
    alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated;
    grant select,insert on storage.objects to authenticated;
  `);
  for (const u of users) {
    await db.query("insert into auth.sessions values($1,$2,null)", [u.session, u.uid]);
    await db.query(
      "insert into public.md_pos_employees(id,user_id,name) values($1,$2,$3)",
      [u.id, u.uid, u.name],
    );
    await db.query("insert into public.md_pos_staff values($1)", [u.uid]);
  }
  await db.exec(readFileSync("database/employee-chatroom-171.sql", "utf8"));
  const as = (u, fn) =>
    db.transaction(async (tx) => {
      await tx.query(
        "select set_config('test.uid',$1,true),set_config('test.sid',$2,true)",
        [u.uid, u.session],
      );
      await tx.exec("set local role authenticated");
      return fn(tx);
    });
  const rpc = (u, op, payload = {}) =>
    as(
      u,
      async (tx) =>
        (
          await tx.query("select public.md_chatroom($1,$2) result", [
            op,
            JSON.stringify(payload),
          ])
        ).rows[0].result,
    );
  const upload = (u, path, type, size = 100) =>
    as(u, (tx) =>
      tx.query("insert into storage.objects values('md-chatroom',$1,$2,$3)", [
        path,
        u.uid,
        JSON.stringify({ mimetype: type, size }),
      ]),
    );
  const read = (u, path) =>
    as(
      u,
      async (tx) =>
        (await tx.query("select name from storage.objects where name=$1", [path])).rows
          .length,
    );
  return { users, db, as, rpc, upload, read };
}
