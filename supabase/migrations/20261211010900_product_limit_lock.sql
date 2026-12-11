-- Serialize the existing product-limit check per store, including old clients.
begin;
create or replace function public.enforce_product_limit()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare v_limit int; v_count int;
begin
  perform pg_advisory_xact_lock(hashtextextended('product-limit:' || new.store_id::text,0));
  select p.product_limit into v_limit from public.stores s join public.plans p on p.id=s.plan_id where s.id=new.store_id;
  if v_limit is null then return new; end if;
  select count(*) into v_count from public.products where store_id=new.store_id;
  if v_count >= v_limit then
    raise exception 'Limite de % produtos do plano atingido para esta loja.',v_limit using errcode='check_violation';
  end if;
  return new;
end $$;
commit;
