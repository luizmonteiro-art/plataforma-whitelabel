-- IMEI is kept outside the public product catalog and never granted to anon.
begin;
create table if not exists public.product_imeis (
  product_id uuid primary key references public.products(id) on delete cascade,
  store_id uuid not null references public.stores(id) on delete cascade,
  imei text not null check (imei ~ '^[0-9]{15}$'),
  unique (store_id, imei)
);
alter table public.product_imeis enable row level security;
revoke all on public.product_imeis from anon, authenticated;
grant select, insert, update, delete on public.product_imeis to authenticated;
drop policy if exists product_imeis_owner on public.product_imeis;
create policy product_imeis_owner on public.product_imeis for all
  using (public.owns_store(store_id))
  with check (public.owns_store(store_id) and exists (
    select 1 from public.products p where p.id = product_imeis.product_id and p.store_id = product_imeis.store_id
  ));
notify pgrst, 'reload schema';
commit;
