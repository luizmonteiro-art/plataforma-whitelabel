-- Service attachments can include personal and repair information. They live
-- in a separate private bucket and are available only to store members.
begin;
-- Abort on a pre-existing name instead of changing another bucket's audience.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
  values ('service-attachments','service-attachments',false,10485760,array['image/jpeg','image/png','image/webp','application/pdf']);

create table public.service_order_attachments (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  order_id text not null references public.service_orders(id) on delete cascade,
  object_path text not null unique,
  file_name text not null,
  content_type text not null,
  created_at timestamptz not null default now()
);
alter table public.service_order_attachments enable row level security;
revoke all on public.service_order_attachments from public,anon,authenticated;
grant select,insert on public.service_order_attachments to authenticated;
create policy service_order_attachments_member on public.service_order_attachments for all to authenticated
  using (public.owns_store(store_id))
  with check (public.owns_store(store_id)
    and split_part(object_path,'/',1)=store_id::text
    and split_part(object_path,'/',2)=order_id
    and exists (select 1 from public.service_orders o where o.id=service_order_attachments.order_id and o.store_id=service_order_attachments.store_id));

create function public.can_access_service_attachment(p_path text) returns boolean
  language sql stable security definer set search_path=public,pg_temp as $$
  select exists (select 1 from public.stores s where s.id::text=split_part(p_path,'/',1) and public.owns_store(s.id))
$$;
revoke all on function public.can_access_service_attachment(text) from public,anon;
grant execute on function public.can_access_service_attachment(text) to authenticated;

create policy service_attachments_member on storage.objects for all to authenticated
  using (bucket_id='service-attachments' and public.can_access_service_attachment(name))
  with check (bucket_id='service-attachments' and exists (
    select 1 from public.service_orders o where o.store_id::text=split_part(name,'/',1)
      and o.id=split_part(name,'/',2) and public.owns_store(o.store_id)));
notify pgrst,'reload schema';
commit;
