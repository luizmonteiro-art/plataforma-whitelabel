-- Comprovantes são registros independentes por loja e não têm valor fiscal.
begin;
create table public.sale_receipts (
  id uuid primary key,
  store_id uuid not null references public.stores(id) on delete cascade,
  sale_id uuid references public.sales(id) on delete restrict,
  document jsonb not null check (jsonb_typeof(document) = 'object'),
  sale_snapshot jsonb,
  created_at timestamptz not null default now()
);
create index sale_receipts_store_created on public.sale_receipts(store_id,created_at desc);
alter table public.sale_receipts enable row level security;
revoke all on public.sale_receipts from public,anon,authenticated;
grant select,insert on public.sale_receipts to authenticated;
create policy sale_receipts_owner on public.sale_receipts for select to authenticated
  using (public.owns_store(store_id));
create policy sale_receipts_insert on public.sale_receipts for insert to authenticated
  with check (public.owns_store(store_id) and (sale_id is null or exists (
    select 1 from public.sales s where s.id=sale_receipts.sale_id and s.store_id=sale_receipts.store_id and s.status='aprovado'
  )));

create function public.snapshot_sale_receipt() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare s public.sales; description text; current_snapshot jsonb;
begin
  if auth.uid() is null or not public.owns_store(new.store_id) then raise exception 'Acesso negado'; end if;
  if not exists(select 1 from public.stores st join public.plans p on p.id=st.plan_id where st.id=new.store_id and 'VENDAS'=any(p.modules)) then
    raise exception 'O plano não permite comprovantes de venda';
  end if;
  if new.sale_id is null then new.sale_snapshot := null; return new; end if;
  select * into s from public.sales where id=new.sale_id and store_id=new.store_id for share;
  if not found or s.status is distinct from 'aprovado' then raise exception 'Venda indisponível ou não aprovada'; end if;
  select string_agg((item->>'product_name')||' ('||(item->>'quantity')||'x)', '; ' order by ord)
    into description from jsonb_array_elements(s.items) with ordinality as parts(item,ord);
  if (new.document->>'amount')::numeric is distinct from s.total or new.document->>'itemDescription' is distinct from description then
    raise exception 'Dados da venda mudaram. Atualize antes de emitir o comprovante';
  end if;
  current_snapshot := jsonb_build_object('items',s.items,'total',s.total,'payment_method',s.payment_method,'payment_type',s.payment_type,
    'trade_in_value',coalesce(s.trade_in_value,0),'trade_in_device',s.trade_in_device,'customer_name',s.customer_name);
  if new.sale_snapshot is distinct from current_snapshot then raise exception 'Dados da venda mudaram. Atualize antes de emitir o comprovante'; end if;
  new.sale_snapshot := current_snapshot;
  return new;
end $$;
create trigger sale_receipt_snapshot before insert on public.sale_receipts for each row execute function public.snapshot_sale_receipt();
notify pgrst,'reload schema';
commit;
