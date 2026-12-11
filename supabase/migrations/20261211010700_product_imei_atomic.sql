-- A product and its private IMEI are one transaction. A durable request ID
-- prevents a retry after a lost response from creating another product.
begin;
create table public.product_save_requests (
  request_id uuid primary key,
  store_id uuid not null references public.stores(id) on delete cascade,
  product_id uuid not null,
  payload jsonb not null
);
alter table public.product_save_requests enable row level security;
revoke all on public.product_save_requests from public, anon, authenticated;
grant select, insert on public.product_save_requests to authenticated;
create policy product_save_requests_owner on public.product_save_requests for all
  using (public.owns_store(store_id)) with check (public.owns_store(store_id));

create function public.save_product_with_imei(
  p_store uuid, p_request uuid, p_product jsonb, p_imei text, p_expected_stock integer, p_expected_product jsonb, p_expected_imei text
) returns public.products language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  v_product public.products;
  v_existing public.product_save_requests;
  v_payload jsonb := jsonb_build_object('product', p_product, 'imei', coalesce(p_imei, ''), 'expected_stock', p_expected_stock, 'expected_product', p_expected_product, 'expected_imei', p_expected_imei);
  v_id uuid := nullif(p_product->>'id', '')::uuid;
  v_qty integer := (p_product->>'stock_qty')::integer;
  v_imei text;
begin
  if not public.owns_store(p_store) then raise exception 'Sem acesso à loja'; end if;
  if p_request is null or p_product is null or v_qty is null or v_qty < 0 then raise exception 'Dados de produto inválidos'; end if;
  if coalesce(p_imei,'') <> '' and (p_imei !~ '^[0-9]{15}$' or v_qty > 1) then raise exception 'Informe 15 números e uma unidade por IMEI'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request::text, 0));
  select * into v_existing from public.product_save_requests where request_id = p_request;
  if found then
    if v_existing.store_id <> p_store or v_existing.payload <> v_payload then raise exception 'Identificador de operação já utilizado'; end if;
    select * into strict v_product from public.products where id = v_existing.product_id and store_id = p_store;
    return v_product;
  end if;
  if v_id is null then
    insert into public.products(store_id,name,slug,description,price,promo_price,cost,stock_qty,category,brand,condition,images,is_featured,is_active)
    values (p_store,p_product->>'name',p_product->>'slug',coalesce(p_product->>'description',''),(p_product->>'price')::numeric,
      nullif(p_product->>'promo_price','')::numeric,nullif(p_product->>'cost','')::numeric,v_qty,p_product->>'category',
      coalesce(p_product->>'brand',''),p_product->>'condition',array(select jsonb_array_elements_text(coalesce(p_product->'images','[]'::jsonb))),
      coalesce((p_product->>'is_featured')::boolean,false),coalesce((p_product->>'is_active')::boolean,true)) returning * into v_product;
  else
    if p_expected_stock is null or p_expected_product is null then raise exception 'Reabra o produto antes de salvar'; end if;
    select * into v_product from public.products where id=v_id and store_id=p_store for update;
    if not found then raise exception 'Produto indisponível'; end if;
    select imei into v_imei from public.product_imeis where product_id=v_id and store_id=p_store;
    if v_product.stock_qty is distinct from p_expected_stock
       or v_product.name is distinct from p_expected_product->>'name'
       or v_product.description is distinct from p_expected_product->>'description'
       or v_product.price is distinct from (p_expected_product->>'price')::numeric
       or v_product.promo_price is distinct from (p_expected_product->>'promo_price')::numeric
       or v_product.cost is distinct from (p_expected_product->>'cost')::numeric
       or v_product.category is distinct from p_expected_product->>'category'
       or v_product.brand is distinct from p_expected_product->>'brand'
       or v_product.condition is distinct from p_expected_product->>'condition'
       or to_jsonb(v_product.images) is distinct from p_expected_product->'images'
       or coalesce(v_imei,'') is distinct from coalesce(p_expected_imei,'') then
      raise exception 'O produto mudou. Atualize e reabra antes de salvar';
    end if;
    update public.products set name=p_product->>'name', description=coalesce(p_product->>'description',''),
      price=(p_product->>'price')::numeric,promo_price=nullif(p_product->>'promo_price','')::numeric,
      cost=nullif(p_product->>'cost','')::numeric,stock_qty=v_qty,category=p_product->>'category',
      brand=coalesce(p_product->>'brand',''),condition=p_product->>'condition',
      images=array(select jsonb_array_elements_text(coalesce(p_product->'images','[]'::jsonb)))
    where id=v_id and store_id=p_store and stock_qty=p_expected_stock returning * into v_product;
    if not found then raise exception 'O estoque mudou. Atualize e reabra o produto'; end if;
  end if;
  if coalesce(p_imei,'') = '' then
    delete from public.product_imeis where product_id=v_product.id and store_id=p_store;
  else
    insert into public.product_imeis(product_id,store_id,imei) values(v_product.id,p_store,p_imei)
      on conflict(product_id) do update set imei=excluded.imei;
  end if;
  insert into public.product_save_requests(request_id,store_id,product_id,payload) values(p_request,p_store,v_product.id,v_payload);
  return v_product;
end $$;
revoke all on function public.save_product_with_imei(uuid,uuid,jsonb,text,integer,jsonb,text) from public, anon;
grant execute on function public.save_product_with_imei(uuid,uuid,jsonb,text,integer,jsonb,text) to authenticated;
notify pgrst, 'reload schema';
commit;
