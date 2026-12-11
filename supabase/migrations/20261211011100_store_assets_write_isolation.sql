-- Close cross-store writes without changing public read access to storefront images.
-- Current uploadImage places the store UUID in the first path segment.
begin;
create function public.can_write_store_asset(p_path text) returns boolean
  language sql stable security definer set search_path=public,pg_temp as $$
    select exists(select 1 from public.stores s where s.id::text=split_part(p_path,'/',1) and public.owns_store(s.id))
  $$;
revoke all on function public.can_write_store_asset(text) from public,anon;
grant execute on function public.can_write_store_asset(text) to authenticated;
drop policy if exists "store-assets escrita" on storage.objects;
create policy "store-assets escrita" on storage.objects for all to authenticated
  using (bucket_id='store-assets' and public.can_write_store_asset(name))
  with check (bucket_id='store-assets' and public.can_write_store_asset(name));
commit;
