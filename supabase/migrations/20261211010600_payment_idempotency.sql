begin;
create table public.sale_payment_requests (
  store_id uuid not null references public.stores(id),
  request_id uuid not null,
  sale_id uuid not null references public.sales(id),
  amount numeric(10,2) not null,
  primary key(store_id, request_id)
);
alter table public.sale_payment_requests enable row level security;
revoke all on public.sale_payment_requests from public, anon, authenticated;
create function public.register_sale_payment_once(p_store_id uuid,p_sale_id uuid,p_valor numeric,p_request_id uuid,p_revision integer)
returns public.sales language plpgsql security definer set search_path = '' as $$
declare saved public.sales; previous public.sale_payment_requests;
begin
  if auth.uid() is null or not public.owns_store(p_store_id) then raise exception 'Acesso negado.'; end if;
  if p_request_id is null or p_valor is null or p_valor <= 0 or p_valor::text in ('NaN','Infinity','-Infinity') or round(p_valor,2) <= 0 then raise exception 'Valor ou identificação inválida.'; end if;
  -- Serialize retries, including reuse of a request ID for a different sale.
  perform 1 from public.stores where id=p_store_id for update;
  select * into previous from public.sale_payment_requests where store_id=p_store_id and request_id=p_request_id;
  if found then
    if previous.sale_id <> p_sale_id or previous.amount <> round(p_valor,2) then raise exception 'Identificação de pagamento já utilizada.'; end if;
    select * into saved from public.sales where id=p_sale_id and store_id=p_store_id;
    if not found then raise exception 'Venda não encontrada.'; end if;
    return saved;
  end if;
  select * into saved from public.sales where id=p_sale_id and store_id=p_store_id for update;
  if not found then raise exception 'Venda não encontrada.'; end if;
  if p_revision is null or saved.revision <> p_revision then raise exception 'A venda mudou em outro acesso. Atualize antes de receber.'; end if;
  select * into saved from public.register_sale_payment(p_store_id,p_sale_id,p_valor);
  insert into public.sale_payment_requests(store_id,request_id,sale_id,amount) values(p_store_id,p_request_id,p_sale_id,round(p_valor,2));
  return saved;
end;
$$;
revoke all on function public.register_sale_payment(uuid,uuid,numeric) from public, anon, authenticated;
revoke all on function public.register_sale_payment_once(uuid,uuid,numeric,uuid,integer) from public, anon;
grant execute on function public.register_sale_payment_once(uuid,uuid,numeric,uuid,integer) to authenticated;
notify pgrst, 'reload schema';
commit;
