-- Create a sale, its stock movement and its payment/trade terms in one transaction.
begin;
create or replace function public.create_sale_with_finance(
  p_store_id uuid, p_sale_id uuid, p_request_id uuid, p_items jsonb,
  p_total numeric, p_payment_method text, p_customer_name text,
  p_payment_type text, p_entry numeric, p_due date, p_trade_device text, p_trade_value numeric
) returns public.sales
language plpgsql security definer set search_path = '' as $$
declare
  existing public.sales;
  saved public.sales;
  trade numeric := coalesce(p_trade_value, 0);
  entry_amount numeric := coalesce(p_entry, 0);
begin
  if auth.uid() is null or not public.owns_store(p_store_id) then raise exception 'Acesso negado.'; end if;
  if p_request_id is null or p_sale_id is null then raise exception 'Identificação ausente.'; end if;
  -- Same lock order as save_sale_atomic; serialize duplicate concurrent retries.
  perform 1 from public.stores where id = p_store_id for update;
  select * into existing from public.sales where id = p_sale_id for update;
  if found then
    if existing.store_id <> p_store_id then raise exception 'Acesso negado.'; end if;
    if existing.last_request_id = p_request_id then return existing; end if;
    raise exception 'Venda já existente. Confira antes de continuar.';
  end if;
  if p_payment_type is null or p_payment_type not in ('avista','aprazo') then raise exception 'Condição de pagamento inválida.'; end if;
  if (p_payment_type = 'aprazo' or trade > 0) and not exists (
    select 1 from public.stores s join public.plans p on p.id=s.plan_id
    where s.id=p_store_id and 'FINANCEIRO'=any(p.modules)
  ) then raise exception 'O plano não permite venda a prazo ou troca.'; end if;
  if trade < 0 or trade::text in ('NaN','Infinity','-Infinity') then raise exception 'Valor da troca inválido.'; end if;
  if trade > 0 and coalesce(btrim(p_trade_device),'') = '' then raise exception 'Descreva o aparelho recebido.'; end if;
  if entry_amount < 0 or entry_amount::text in ('NaN','Infinity','-Infinity') then raise exception 'Entrada inválida.'; end if;
  if p_payment_type = 'aprazo' and round(entry_amount,2) > greatest(round(p_total,2)-round(trade,2),0) then
    raise exception 'A entrada ultrapassa o saldo após a troca.';
  end if;
  select * into saved from public.save_sale_atomic_core(p_store_id,p_sale_id,p_request_id,0,p_items,p_total,p_payment_method,p_customer_name,'aprovado');
  update public.sales set
    payment_type = p_payment_type,
    valor_pago = case when p_payment_type = 'avista' then greatest(total-round(trade,2),0) else round(entry_amount,2) end,
    vencimento = case when p_payment_type = 'aprazo' then p_due else null end,
    trade_in_device = case when trade > 0 then btrim(p_trade_device) else null end,
    trade_in_value = round(trade,2)
  where id = p_sale_id and store_id = p_store_id returning * into saved;
  return saved;
end;
$$;
revoke all on function public.create_sale_with_finance(uuid,uuid,uuid,jsonb,numeric,text,text,text,numeric,date,text,numeric) from public, anon;
grant execute on function public.create_sale_with_finance(uuid,uuid,uuid,jsonb,numeric,text,text,text,numeric,date,text,numeric) to authenticated;
-- The old separate mutations can create incomplete or inconsistent sales.
revoke all on function public.set_sale_payment_terms(uuid,uuid,text,numeric,date) from public, anon, authenticated;
revoke all on function public.set_sale_trade_in(uuid,uuid,text,numeric) from public, anon, authenticated;
notify pgrst, 'reload schema';
commit;
