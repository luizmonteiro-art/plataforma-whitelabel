-- Aplicar somente depois da migração 20261211010100_private_storefront.sql.
-- A operação afeta apenas o slug nomeado e não desativa o painel administrativo.
do $$
begin
  if not exists (select 1 from public.stores where slug = 'monarq-imports') then
    raise exception 'Loja monarq-imports não encontrada; nenhuma mudança aplicada.';
  end if;
  insert into public.private_storefronts(store_id)
  select id from public.stores where slug = 'monarq-imports'
  on conflict (store_id) do nothing;
end
$$;
