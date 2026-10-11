-- Preços e limites dos planos definidos pelo dono em 12/10/2026 (mesmos do site usemods.com.br).
-- APLICADO em produção em 12/10/2026 via API (PATCH na tabela plans). Backup das linhas anteriores:
-- C:\Dev\backups\plataforma-plans-antes-2026-10-12.json  (antes: 99,90/30, 179,90/150, 299/300).
-- Só product_limit é lido pelo banco (trigger enforce_product_limit); price_brl e modules alinhados ao src/lib/plans.ts.
update plans set price_brl = 49.90, product_limit = 30,
  modules = ARRAY[VITRINE_PUBLICA,ESTOQUE,CONFIGURACOES,PROMOCOES] where id = vitrine;
update plans set price_brl = 79.90, product_limit = 60,
  modules = ARRAY[VITRINE_PUBLICA,ESTOQUE,CONFIGURACOES,PROMOCOES,DASHBOARD,VENDAS,ORDENS_SERVICO,ORCAMENTOS,AGENDAMENTOS] where id = loja;
update plans set price_brl = 199.90, product_limit = 300,
  modules = ARRAY[VITRINE_PUBLICA,ESTOQUE,CONFIGURACOES,DASHBOARD,VENDAS,ORDENS_SERVICO,ORCAMENTOS,AGENDAMENTOS,PROMOCOES,RELATORIOS,FINANCEIRO] where id = master;
