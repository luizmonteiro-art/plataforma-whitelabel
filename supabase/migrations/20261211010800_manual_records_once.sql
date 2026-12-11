-- Durable request ledger prevents a retry from recreating an entry that was
-- saved and subsequently deleted after a lost response.
begin;
create table public.manual_record_requests (
  request_id uuid primary key,
  store_id uuid not null references public.stores(id) on delete cascade,
  kind text not null check (kind in ('expense','appointment')),
  payload jsonb not null
);
alter table public.manual_record_requests enable row level security;
revoke all on public.manual_record_requests from public, anon, authenticated;
grant select, insert on public.manual_record_requests to authenticated;
create policy manual_record_requests_owner on public.manual_record_requests for all
  using (public.owns_store(store_id)) with check (public.owns_store(store_id));

create function public.create_manual_record_once(p_store uuid,p_kind text,p_record jsonb)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_id uuid := (p_record->>'id')::uuid; v_previous public.manual_record_requests; v_result jsonb;
begin
  if not public.owns_store(p_store) or v_id is null or p_kind not in ('expense','appointment') then raise exception 'Acesso ou dados inválidos'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_id::text,0));
  select * into v_previous from public.manual_record_requests where request_id=v_id;
  if found then
    if v_previous.store_id <> p_store or v_previous.kind <> p_kind or v_previous.payload <> p_record then raise exception 'Identificador já utilizado'; end if;
    if p_kind='expense' then select to_jsonb(e) into v_result from public.expenses e where e.id=v_id and e.store_id=p_store;
    else select to_jsonb(a) into v_result from public.appointments a where a.id=v_id and a.store_id=p_store; end if;
    if v_result is null then raise exception using errcode='P0002', message='Registro foi excluído após o salvamento'; end if;
    return v_result;
  end if;
  if p_kind='expense' then
    insert into public.expenses(id,store_id,description,amount,category,payment_method,date,notes,affects_cash)
    values(v_id,p_store,p_record->>'description',(p_record->>'amount')::numeric,p_record->>'category',p_record->>'payment_method',
      (p_record->>'date')::date,coalesce(p_record->>'notes',''),(p_record->>'affects_cash')::boolean)
    returning to_jsonb(expenses.*) into v_result;
  else
    insert into public.appointments(id,store_id,customer_name,customer_phone,service_name,scheduled_at,status,device_info,problem)
    values(v_id,p_store,p_record->>'customer_name',coalesce(p_record->>'customer_phone',''),p_record->>'service_name',
      (p_record->>'scheduled_at')::timestamptz,p_record->>'status',coalesce(p_record->>'device_info',''),coalesce(p_record->>'problem',''))
    returning to_jsonb(appointments.*) into v_result;
  end if;
  insert into public.manual_record_requests(request_id,store_id,kind,payload) values(v_id,p_store,p_kind,p_record);
  return v_result;
end $$;
revoke all on function public.create_manual_record_once(uuid,text,jsonb) from public,anon;
grant execute on function public.create_manual_record_once(uuid,text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
