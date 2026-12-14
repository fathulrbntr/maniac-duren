-- Isolated employee chat. No dependency from POS transactions to chat history.
create schema md_chat;
revoke all on schema md_chat from public, anon, authenticated;
grant usage on schema md_chat to authenticated;

create table md_chat.rooms (
  id uuid primary key default gen_random_uuid(),
  title text,
  direct_pair text unique,
  admin_id uuid not null,
  request_id uuid unique,
  updated_at timestamptz not null default clock_timestamp(),
  check ((title is null) <> (direct_pair is null)),
  check (title is null or length(title) between 1 and 80)
);
create table md_chat.members (
  room_id uuid not null references md_chat.rooms on delete cascade,
  employee_id uuid not null,
  seen bigint not null default 0,
  primary key(room_id, employee_id)
);
create index chat_members_employee on md_chat.members(employee_id,room_id);
create table md_chat.messages (
  seq bigint generated always as identity primary key,
  room_id uuid not null references md_chat.rooms on delete cascade,
  sender uuid not null,
  request_id uuid not null,
  body text not null check(length(body)<=4000),
  attachment text unique,
  sent_at timestamptz not null default clock_timestamp(),
  check (length(body)>0 or attachment is not null),
  unique(sender,request_id)
);
create index chat_messages_page on md_chat.messages(room_id,seq desc);
alter table md_chat.rooms enable row level security;
alter table md_chat.members enable row level security;
alter table md_chat.messages enable row level security;
revoke all on all tables in schema md_chat from public, anon, authenticated;

-- The session must still be valid and linked to an active employee on every request.
create function md_chat.actor() returns uuid language sql stable security invoker
set search_path = '' as $$
  select e.id from public.md_pos_employees e
  join public.md_pos_staff st on st.user_id=e.user_id
  join auth.sessions s on s.user_id=e.user_id and s.id=(auth.jwt()->>'session_id')::uuid
  where e.user_id=auth.uid() and e.active and (s.not_after is null or s.not_after>now())
$$;
revoke all on function md_chat.actor() from public, anon, authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('md-chatroom','md-chatroom',false,26214400,
  array['image/jpeg','image/png','image/webp','video/mp4','video/webm','video/quicktime']);
-- Object paths have three segments, room / employee / unique message request.
-- No UPDATE, replacement or public links. Reads require a published message
-- or the uploader's own pending file, plus current membership in either case.
create function md_chat.media_allowed(path text, writing boolean) returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (
    select 1 from md_chat.members m
    where m.employee_id=md_chat.actor() and m.room_id::text=split_part(path,'/',1)
      and path ~ '^[a-f0-9-]{36}/[a-f0-9-]{36}/[a-f0-9-]{36}[.](jpg|png|webp|mp4|webm|mov)$'
      and (split_part(path,'/',2)=m.employee_id::text or
          (not writing and exists (select 1 from md_chat.messages x
           where x.room_id=m.room_id and x.attachment=path)))
  )
$$;
revoke all on function md_chat.media_allowed(text,boolean) from public, anon, authenticated;
grant execute on function md_chat.media_allowed(text,boolean) to authenticated;
create policy chat_upload on storage.objects for insert to authenticated
  with check (bucket_id='md-chatroom' and md_chat.media_allowed(name,true));
create policy chat_download on storage.objects for select to authenticated
  using (bucket_id='md-chatroom' and md_chat.media_allowed(name,false));

-- The entry point resolves the actor server-side. It never accepts a sender ID.
create function md_chat.run(op text, payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := md_chat.actor();
  rid uuid := (payload->>'room')::uuid;
  req uuid := (payload->>'request')::uuid;
  peer uuid := (payload->>'peer')::uuid;
  targets uuid[];
  pair text;
  label text := btrim(payload->>'title');
  content text := btrim(coalesce(payload->>'body',''), E' \t\r\n');
  media text := nullif(payload->>'file','');
  channel md_chat.rooms%rowtype;
  msg md_chat.messages%rowtype;
  result jsonb;
  people jsonb;
  stamp text;
  older bigint := (payload->>'before')::bigint;
  newer bigint := (payload->>'after')::bigint;
begin
  if auth.uid() is null or me is null then
    raise exception 'Sesi karyawan tidak aktif' using errcode='42501';
  end if;
  if op='sync' then
    select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'name',e.name) order by e.name,e.id),'[]')
      into people from public.md_pos_employees e join public.md_pos_staff st on st.user_id=e.user_id
      where e.active;
    select md5(people::text || coalesce(string_agg(r.id::text||r.updated_at::text||m.seen::text,',' order by r.id),''))
      into stamp from md_chat.members m join md_chat.rooms r on r.id=m.room_id where m.employee_id=me;
    if stamp=payload->>'version' then return jsonb_build_object('version',stamp); end if;
    select coalesce(jsonb_agg(jsonb_build_object(
        'id',r.id,'title',r.title,'admin',r.admin_id,'updated',r.updated_at,
        'members',(select jsonb_agg(mm.employee_id order by mm.employee_id)
                   from md_chat.members mm where mm.room_id=r.id),
        'last',to_jsonb(last_msg),
        'unread',(select count(*) from md_chat.messages a where a.room_id=r.id and a.seq>m.seen and a.sender<>me)
      ) order by r.updated_at desc,r.id),'[]')
      into result from md_chat.members m join md_chat.rooms r on r.id=m.room_id
      left join lateral (select a.seq,a.body,a.sender,a.sent_at,a.attachment from md_chat.messages a
                         where a.room_id=r.id order by a.seq desc limit 1) last_msg on true
      where m.employee_id=me;
    return jsonb_build_object('me',me,'people',people,'rooms',result,'version',stamp);
  end if;
  if op in ('direct','create','add') then
    if op='direct' then targets:=array[peer];
    else
      select array_agg(distinct t::uuid) into targets from jsonb_array_elements_text(payload->'members') x(t);
    end if;
    if coalesce(cardinality(targets),0) not between 1 and 100 or me=any(targets)
        or cardinality(targets)<>(select count(*) from public.md_pos_employees e
           join public.md_pos_staff st on st.user_id=e.user_id where e.active and e.id=any(targets)) then
      raise exception 'Pilih karyawan aktif';
    end if;
    if op='direct' then
      pair:=least(me,peer)::text||':'||greatest(me,peer)::text;
      insert into md_chat.rooms(admin_id,direct_pair) values(me,pair)
        on conflict (direct_pair) do nothing returning id into rid;
      if rid is null then select id into rid from md_chat.rooms where direct_pair=pair; end if;
    elsif op='create' then
      if req is null or coalesce(length(label),0) not between 1 and 80 then raise exception 'Isi nama grup'; end if;
      insert into md_chat.rooms(admin_id,title,request_id) values(me,label,req)
        on conflict (request_id) do nothing returning id into rid;
      if rid is null then
        select id into rid from md_chat.rooms where request_id=req and admin_id=me;
        if rid is null then raise exception 'Permintaan tidak valid'; end if;
        return jsonb_build_object('id',rid);
      end if;
    end if;
    if op in ('direct','create') then
      insert into md_chat.members(room_id,employee_id) select rid,unnest(targets||me) on conflict do nothing;
      return jsonb_build_object('id',rid);
    end if;
  end if;
  -- Serialize membership changes and sends in one room, including concurrent retries.
  if op in ('send','add','remove','leave') then
    select r.* into channel from md_chat.rooms r join md_chat.members m on r.id=m.room_id
      where r.id=rid and m.employee_id=me for update of r;
  end if;
  if not exists(select 1 from md_chat.members where room_id=rid and employee_id=me) then
    raise exception 'Percakapan tidak tersedia' using errcode='42501';
  end if;
  if op in ('add','remove','leave') then
    if channel.title is null or (op<>'leave' and channel.admin_id<>me) then
      raise exception 'Akses grup ditolak' using errcode='42501';
    end if;
    if op='add' then
      insert into md_chat.members(room_id,employee_id) select rid,unnest(targets) on conflict do nothing;
    else
      if op='leave' then peer:=me; end if;
      if peer=channel.admin_id then raise exception 'Admin harus tetap di grup'; end if;
      delete from md_chat.members where room_id=rid and employee_id=peer;
    end if;
    update md_chat.rooms set updated_at=clock_timestamp() where id=rid;
    return jsonb_build_object('id',rid);
  elsif op='history' then
    if newer is not null and older is not null then raise exception 'Halaman tidak valid'; end if;
    select coalesce(jsonb_agg(to_jsonb(p) order by p.seq),'[]') into result from (
      select a.seq,a.body,a.attachment,a.sender,a.sent_at from md_chat.messages a
      where a.room_id=rid and (older is null or a.seq<older) and (newer is null or a.seq>newer)
      order by case when newer is not null then a.seq end asc,a.seq desc limit 40
    ) p;
    return result;
  elsif op='seen' then
    update md_chat.members set seen=newer where room_id=rid and employee_id=me and seen<newer
      and exists(select 1 from md_chat.messages where room_id=rid and seq=newer);
    return '{}'::jsonb;
  elsif op='send' then
    if req is null or length(content)>4000 or (content='' and media is null) then raise exception 'Pesan tidak valid'; end if;
    if media is not null and (
      not md_chat.media_allowed(media,true) or
      split_part(media,'.',1)<>rid::text||'/'||me::text||'/'||req::text or
      not exists (select 1 from storage.objects o where o.bucket_id='md-chatroom' and o.name=media
        and o.owner_id=auth.uid()::text and (o.metadata->>'size')::bigint between 1 and 26214400
        and o.metadata->>'mimetype'=case split_part(media,'.',2) when 'jpg' then 'image/jpeg'
          when 'png' then 'image/png' when 'webp' then 'image/webp' when 'mp4' then 'video/mp4'
          when 'webm' then 'video/webm' when 'mov' then 'video/quicktime' end)
    ) then raise exception 'Lampiran belum tersedia atau tidak valid'; end if;
    insert into md_chat.messages(room_id,sender,request_id,body,attachment)
      values(rid,me,req,content,media) on conflict (sender,request_id) do nothing returning * into msg;
    if msg.seq is null then
      select * into msg from md_chat.messages where sender=me and request_id=req;
      if msg.room_id<>rid or msg.body<>content or msg.attachment is distinct from media then
        raise exception 'Isi pengiriman ulang berbeda';
      end if;
    else
      update md_chat.rooms set updated_at=clock_timestamp() where id=rid;
    end if;
    return jsonb_build_object('seq',msg.seq);
  end if;
  raise exception 'Tindakan tidak dikenal';
end $$;
revoke all on function md_chat.run(text,jsonb) from public, anon, authenticated;
grant execute on function md_chat.run(text,jsonb) to authenticated;

create function public.md_chatroom(op text,payload jsonb) returns jsonb
language sql security invoker set search_path = '' as $$
  select md_chat.run(op,payload)
$$;
revoke all on function public.md_chatroom(text,jsonb) from public, anon, authenticated;
grant execute on function public.md_chatroom(text,jsonb) to authenticated;
