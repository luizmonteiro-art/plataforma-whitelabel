-- Stores in this table remain operational for their owner but have no public catalog.
begin;
create table if not exists public.private_storefronts (
  store_id uuid primary key references public.stores(id) on delete cascade
);
alter table public.private_storefronts enable row level security;
revoke all on public.private_storefronts from anon, authenticated;

create or replace function public.store_is_available(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.stores s
    where s.id = p_store_id
      and (s.is_active or s.trial_expires_at > now())
      and not exists (select 1 from public.private_storefronts p where p.store_id = s.id)
  )
$$;
revoke all on function public.store_is_available(uuid) from public;
grant execute on function public.store_is_available(uuid) to anon, authenticated;
-- Reassert policies even on projects whose earlier visibility migration drifted.
drop policy if exists products_public_read on public.products;
create policy products_public_read on public.products for select using (is_active and public.store_is_available(store_id));
drop policy if exists services_public_read on public.services;
create policy services_public_read on public.services for select using (is_active and public.store_is_available(store_id));
drop policy if exists banners_public_read on public.banners;
create policy banners_public_read on public.banners for select using (is_active and public.store_is_available(store_id));
drop policy if exists posts_public_read on public.posts;
create policy posts_public_read on public.posts for select using (is_active and public.store_is_available(store_id));
drop policy if exists config_public_read on public.store_config;
create policy config_public_read on public.store_config for select using (public.store_is_available(store_id));
-- A private storefront must also reject anonymous booking submissions.
drop policy if exists appointments_public_insert on public.appointments;
create policy appointments_public_insert on public.appointments for insert
  with check (public.store_is_available(store_id));
notify pgrst, 'reload schema';
commit;
