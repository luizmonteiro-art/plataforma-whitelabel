-- Payment limit must account for a device already received in the exchange.
begin;
create or replace function public.register_sale_payment(
  p_store_id uuid, p_sale_id uuid, p_valor numeric
) returns public.sales
language plpgsql security definer set search_path = '' as $$
declare
  venda public.sales;
  saldo numeric;
begin
  if auth.uid() is null or not public.owns_store(p_store_id) then
    raise exception 'Acesso negado.';
  end if;
  if p_valor is null or p_valor <= 0 or p_valor::text in ('NaN','Infinity','-Infinity') then
    raise exception 'Informe um valor de pagamento maior que zero.';
  end if;
  select * into venda from public.sales
   where id = p_sale_id and store_id = p_store_id for update;
  if not found then raise exception 'Venda não encontrada.'; end if;
  if venda.status = 'cancelado' then raise exception 'Venda cancelada não recebe pagamento.'; end if;
  saldo := greatest(venda.total - venda.valor_pago - coalesce(venda.trade_in_value, 0), 0);
  if saldo <= 0 then raise exception 'Esta venda já está quitada.'; end if;
  if round(p_valor, 2) > saldo then
    raise exception 'O valor informado é maior que o saldo devedor.';
  end if;
  update public.sales
     set valor_pago = valor_pago + round(p_valor, 2), revision = revision + 1
   where id = p_sale_id and store_id = p_store_id returning * into venda;
  return venda;
end;
$$;
revoke all on function public.register_sale_payment(uuid,uuid,numeric) from public, anon;
grant execute on function public.register_sale_payment(uuid,uuid,numeric) to authenticated;
notify pgrst, 'reload schema';
commit;
