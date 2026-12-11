-- Legacy clients may still edit/cancel, but cannot create a sale without
-- financial terms or silently change a sale's total after payments exist.
begin;
alter function public.save_sale_atomic(uuid,uuid,uuid,integer,jsonb,numeric,text,text,text) rename to save_sale_atomic_core;
revoke all on function public.save_sale_atomic_core(uuid,uuid,uuid,integer,jsonb,numeric,text,text,text) from public, anon, authenticated;
create function public.save_sale_atomic(
  p_store_id uuid, p_sale_id uuid, p_request_id uuid, p_revision integer,
  p_items jsonb, p_total numeric, p_payment_method text, p_customer_name text, p_status text
) returns public.sales language plpgsql security definer set search_path = '' as $$
declare existing public.sales;
begin
  if auth.uid() is null or not public.owns_store(p_store_id) then raise exception 'Acesso negado.'; end if;
  perform 1 from public.stores where id=p_store_id for update;
  select * into existing from public.sales where id=p_sale_id for update;
  if not found then raise exception 'Atualize o sistema antes de criar novas vendas.'; end if;
  if existing.store_id <> p_store_id then raise exception 'Acesso negado.'; end if;
  if p_total is distinct from existing.total then
    raise exception 'Não é possível alterar o total de uma venda registrada. Cancele e registre novamente após conferir os pagamentos.';
  end if;
  return public.save_sale_atomic_core(p_store_id,p_sale_id,p_request_id,p_revision,p_items,p_total,p_payment_method,p_customer_name,p_status);
end;
$$;
revoke all on function public.save_sale_atomic(uuid,uuid,uuid,integer,jsonb,numeric,text,text,text) from public, anon;
grant execute on function public.save_sale_atomic(uuid,uuid,uuid,integer,jsonb,numeric,text,text,text) to authenticated;
notify pgrst, 'reload schema';
commit;
