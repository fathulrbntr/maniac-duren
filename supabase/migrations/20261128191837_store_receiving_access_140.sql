-- Inventory visibility and permission to post a delivery are separate.
begin;
set local lock_timeout = '5s';

create or replace function public.pos_allowed(permission text, store uuid default null)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  emp public.md_pos_employees%rowtype;
  permissions text[];
begin
  select * into emp from public.md_pos_employees where user_id = auth.uid() and active;
  if not found then return false; end if;
  if emp.role = 'owner' then return true; end if;
  if permission = 'employees' then return emp.role = 'admin'; end if;
  if emp.role = 'admin' then
    return permission = any(array['backoffice','stock','viewStock','produce','waste','sell','kitchen','reports','finance','trace','master','attendance','cancel','receive','dispatch','serve','cut']);
  end if;
  if permission in ('master','finance','backoffice') then return false; end if;
  if store is not null and not (store = any(emp.store_ids)) then return false; end if;

  permissions := case emp.role
    when 'manager' then array['stock','produce','waste','sell','kitchen','reports','trace','attendance','cancel','serve','cut']
    when 'cashier' then array['sell','attendance']
    when 'kitchen' then array['produce','waste','kitchen','trace','attendance']
    when 'warehouse' then array['stock','waste','trace','dispatch','attendance']
    when 'waitress' then array['serve','attendance']
    when 'cutter' then array['cut','waste','trace','attendance']
    else array['attendance'] end || emp.permissions;

  if permission = 'viewStock' then
    return emp.role = 'cashier' or permissions && array['stock','produce'];
  end if;
  if permission in ('stock','receive') then
    return emp.role <> 'cashier' and 'stock' = any(permissions);
  end if;
  return permission = any(permissions);
end$$;

-- Extend the existing filtered state without exposing its private read function.
do $migration$
declare
  definition text := pg_get_functiondef('public.pos_read_before_112()'::regprocedure);
  original text := $old$array['backoffice','dispatch','receive','serve','cut']$old$;
  updated text := $new$array['backoffice','dispatch','receive','serve','cut','viewStock']$new$;
begin
  if strpos(definition, updated) > 0 then return; end if;
  if cardinality(string_to_array(definition, original)) <> 2 then
    raise exception 'Definisi pembacaan izin POS tidak sesuai untuk patch 140';
  end if;
  execute replace(definition, original, updated);
end $migration$;
commit;
