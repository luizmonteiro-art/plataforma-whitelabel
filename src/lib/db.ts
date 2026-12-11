/**
 * db.ts — Camada de acesso ao Supabase multi-tenant.
 * Todas as funções recebem storeId explicitamente.
 * Server Components usam getStoreIdFromHeaders() para obtê-lo.
 * Client Components recebem storeId via props/context (do AdminStoreProvider).
 */

import { cache } from 'react'
import { supabase as anonClient } from './supabase'
import { getSupabaseBrowser } from './supabase-browser'
import { compressImage } from './image'
import type {
  Product, Service, Appointment, ServiceOrder, Sale, Banner, Quote,
  Expense, DashboardPeriod, SalePaymentType,
} from '@/types'
import type { SaleInput } from '@/lib/pending-sale'
import type { SaleReceipt, ReceiptDocument, SaleSnapshot } from '@/lib/receipt'

/**
 * Seletor de cliente Supabase, ciente do contexto (RLS):
 *  - No browser → cliente com sessão (cookies). As políticas RLS usam o e-mail
 *    do usuário autenticado (owns_store) para liberar leitura/escrita da loja.
 *  - No server → cliente anon (sem sessão). Cobre as leituras públicas da
 *    vitrine, liberadas por políticas RLS de SELECT público.
 */
function db() {
  if (typeof window !== 'undefined') return getSupabaseBrowser() ?? anonClient
  return anonClient
}

// ─── store_config ──────────────────────────────────────────────────

export interface StoreConfig {
  id: string
  store_id: string
  store_name: string
  whatsapp: string
  phone: string
  address: string
  instagram: string
  hours_weekday: string
  hours_saturday: string
  accent_color: string
  about: string
  logo_url: string
}

// cache() deduplica chamadas simultâneas no mesmo request de servidor.
export const getStoreConfig = cache(async (storeId: string): Promise<StoreConfig | null> => {
  if (!storeId) return null
  const { data } = await db()
    .from('store_config')
    .select('*')
    .eq('store_id', storeId)
    .single()
  return data
})

export async function updateStoreConfig(storeId: string, config: Partial<Omit<StoreConfig, 'id' | 'store_id'>>) {
  const { data, error } = await db()
    .from('store_config')
    .update({ ...config, updated_at: new Date().toISOString() })
    .eq('store_id', storeId)
    .select()
    .single()
  if (error) throw error
  return data as StoreConfig
}

// ─── products ─────────────────────────────────────────────────────

export async function getProductImeis(storeId: string): Promise<Record<string, string>> {
  const { data, error } = await db().from('product_imeis').select('product_id, imei').eq('store_id', storeId)
  if (error) throw error
  return Object.fromEntries((data ?? []).map(row => [row.product_id, row.imei]))
}

export async function saveProductImei(storeId: string, productId: string, imei: string) {
  const normalized = imei.trim()
  if (normalized && !/^\d{15}$/.test(normalized)) throw new Error('O IMEI deve conter exatamente 15 números.')
  if (!normalized) {
    const { error } = await db().from('product_imeis').delete().eq('store_id', storeId).eq('product_id', productId)
    if (error) throw error
    return
  }
  const { error } = await db().from('product_imeis').upsert({ store_id: storeId, product_id: productId, imei: normalized })
  if (error) throw error
}

export async function saveProductWithImei(storeId: string, requestId: string, product: Partial<Product>, imei: string, expectedStock: number | null, expectedProduct: Product | null, expectedImei: string | null) {
  const { data, error } = await db().rpc('save_product_with_imei', {
    p_store: storeId, p_request: requestId, p_product: product, p_imei: imei, p_expected_stock: expectedStock, p_expected_product: expectedProduct, p_expected_imei: expectedImei,
  })
  if (error) throw error
  return data as Product
}

export async function getProducts(storeId: string): Promise<Product[]> {
  const { data, error } = await db()
    .from('products')
    .select('*')
    .eq('store_id', storeId)
    .order('created_at', { ascending: false })
  if (error) throw error
  return (data ?? []) as Product[]
}

/**
 * Colunas de produto que a vitrine pode mostrar. `cost` fica de fora de
 * propósito: é a margem do lojista.
 *
 * Precisa ser lista explícita, e não `*`: o papel `anon` perdeu o SELECT de
 * tabela e só tem privilégio nestas colunas, então `select('*')` viria com
 * "permission denied for column cost". A lista aqui e o GRANT no banco andam
 * juntos — mexeu em um, mexa no outro.
 */
const COLUNAS_PUBLICAS_PRODUTO =
  'id, store_id, name, slug, description, price, promo_price, stock_qty, ' +
  'category, brand, condition, images, is_featured, is_active, specs, created_at'

/** Leitura de catálogo para a vitrine — nunca expõe o custo. */
export async function getPublicProducts(storeId: string): Promise<Product[]> {
  const { data, error } = await db()
    .from('products')
    .select(COLUNAS_PUBLICAS_PRODUTO)
    .eq('store_id', storeId)
    .order('created_at', { ascending: false })
  if (error) throw error
  return (data ?? []) as unknown as Product[]
}

export async function countProducts(storeId: string): Promise<number> {
  const { count, error } = await db()
    .from('products')
    .select('*', { count: 'exact', head: true })
    .eq('store_id', storeId)
  if (error) throw error
  return count ?? 0
}

export async function upsertProduct(storeId: string, product: Partial<Product> & { id?: string }, expectedStock?: number) {
  if (product.stock_qty !== undefined && (!Number.isInteger(product.stock_qty) || product.stock_qty < 0)) {
    throw new Error('O estoque deve ser um número inteiro igual ou maior que zero.')
  }
  // Compare-and-set: an old edit form must not overwrite a sale's new balance.
  if (product.id && product.stock_qty !== undefined && expectedStock === undefined) {
    throw new Error('Reabra o produto para conferir o estoque antes de salvar.')
  }
  let query = product.id
    ? db().from('products').update({ ...product, store_id: storeId }).eq('id', product.id).eq('store_id', storeId)
    : db().from('products').insert({ ...product, store_id: storeId })
  if (product.id && expectedStock !== undefined) query = query.eq('stock_qty', expectedStock)
  const { data, error } = await query.select().single()
  if (error?.code === 'PGRST116') throw new Error('O estoque mudou ou o produto não está mais disponível. Atualize a página e reabra o produto.')
  if (error) throw error
  return data as Product
}

export async function deleteProduct(storeId: string, id: string) {
  const { error } = await db()
    .from('products').delete().eq('id', id).eq('store_id', storeId)
  if (error) throw error
}

/** Liga/ajusta/remove a promoção de um produto. promoPrice = null remove a promo. */
export async function updateProductPromo(storeId: string, id: string, promoPrice: number | null) {
  const { error } = await db()
    .from('products').update({ promo_price: promoPrice }).eq('id', id).eq('store_id', storeId)
  if (error) throw error
}

// ─── services ─────────────────────────────────────────────────────

export async function getServices(storeId: string): Promise<Service[]> {
  const { data, error } = await db()
    .from('services')
    .select('*')
    .eq('store_id', storeId)
    .order('created_at', { ascending: true })
  if (error) throw error
  return (data ?? []) as Service[]
}

export async function upsertService(storeId: string, service: Partial<Service> & { id?: string }) {
  const { data, error } = await db()
    .from('services')
    .upsert({ ...service, store_id: storeId })
    .select()
    .single()
  if (error) throw error
  return data as Service
}

export async function deleteService(storeId: string, id: string) {
  const { error } = await db()
    .from('services').delete().eq('id', id).eq('store_id', storeId)
  if (error) throw error
}

// ─── appointments ─────────────────────────────────────────────────

export async function getAppointments(storeId: string): Promise<Appointment[]> {
  const { data, error } = await db()
    .from('appointments')
    .select('*')
    .eq('store_id', storeId)
    .order('scheduled_at', { ascending: false })
  if (error) throw error
  return (data ?? []) as Appointment[]
}

export async function upsertAppointment(storeId: string, appt: Partial<Appointment> & { id?: string }) {
  const { data, error } = await db()
    .from('appointments')
    .upsert({ ...appt, store_id: storeId })
    .select()
    .single()
  if (error) throw error
  return data as Appointment
}

export async function updateAppointmentChecked(storeId: string, before: Appointment, after: Appointment) {
  let query = db().from('appointments').update({ ...after, store_id: storeId }).eq('store_id', storeId).eq('id', before.id)
  for (const field of ['customer_name','customer_phone','service_name','scheduled_at','status','device_info','problem','notes'] as const) {
    const value = before[field]
    query = value == null ? query.is(field, null) : query.eq(field, value)
  }
  const { data, error } = await query.select().single()
  if (error?.code === 'PGRST116') throw new Error('O agendamento mudou. Atualize a página e reabra a edição.')
  if (error) throw error
  return data as Appointment
}

export async function createAppointmentOnce(storeId: string, appt: Partial<Appointment> & { id: string }) {
  const { data, error } = await db().rpc('create_manual_record_once', { p_store: storeId, p_kind: 'appointment', p_record: appt })
  if (error) throw error
  return data as Appointment
}

export async function deleteAppointment(storeId: string, id: string) {
  const { error } = await db()
    .from('appointments').delete().eq('id', id).eq('store_id', storeId)
  if (error) throw error
}

/**
 * Criação de agendamento pelo visitante público (site /agendar).
 * Sob RLS, o anon pode INSERIR mas não pode SELECIONAR a linha de volta —
 * por isso este insert NÃO usa .select() (evita erro de RETURNING bloqueado).
 */
export async function createPublicAppointment(
  storeId: string,
  appt: Omit<Appointment, 'id' | 'created_at' | 'status'> & { status?: Appointment['status'] },
) {
  const { error } = await db()
    .from('appointments')
    .insert({ ...appt, store_id: storeId })
  if (error) throw error
}

// ─── service_orders ───────────────────────────────────────────────

export async function getServiceOrders(storeId: string): Promise<ServiceOrder[]> {
  const { data, error } = await db()
    .from('service_orders')
    .select('*')
    .eq('store_id', storeId)
    .order('created_at', { ascending: false })
  if (error) throw error
  return (data ?? []) as ServiceOrder[]
}

export async function upsertServiceOrder(storeId: string, order: Partial<ServiceOrder> & { id?: string }) {
  const { data, error } = await db()
    .from('service_orders')
    .upsert({ ...order, store_id: storeId })
    .select()
    .single()
  if (error) throw error
  return data as ServiceOrder
}

export async function updateServiceOrderChecked(storeId: string, before: ServiceOrder, after: ServiceOrder) {
  if (!before.updated_at) throw new Error('Atualize a página antes de editar esta ordem.')
  const { data, error } = await db().from('service_orders')
    .update({ ...after, updated_at: new Date().toISOString(), store_id: storeId })
    .eq('store_id', storeId).eq('id', before.id).eq('updated_at', before.updated_at).select().single()
  if (error?.code === 'PGRST116') throw new Error('A ordem foi alterada. Atualize a página antes de editá-la novamente.')
  if (error) throw error
  return data as ServiceOrder
}

export async function deleteServiceOrder(storeId: string, id: string) {
  const { error } = await db()
    .from('service_orders').delete().eq('id', id).eq('store_id', storeId)
  if (error) throw error
}

export interface ServiceAttachment {
  id: string; store_id: string; order_id: string; object_path: string
  file_name: string; content_type: string; created_at: string
}
const SERVICE_ATTACHMENT_BUCKET = 'service-attachments'

export async function getServiceAttachments(storeId: string, orderId: string): Promise<ServiceAttachment[]> {
  const { data, error } = await db().from('service_order_attachments').select('*').eq('store_id', storeId).eq('order_id', orderId).order('created_at')
  if (error) throw error
  return (data ?? []) as ServiceAttachment[]
}

export async function uploadServiceAttachment(storeId: string, orderId: string, file: File): Promise<ServiceAttachment> {
  if (!['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(file.type) || file.size > 10 * 1024 * 1024 || file.size === 0)
    throw new Error('Use JPG, PNG, WEBP ou PDF de até 10 MB.')
  const id = crypto.randomUUID()
  const path = `${storeId}/${orderId}/${id}`
  const bucket = db().storage.from(SERVICE_ATTACHMENT_BUCKET)
  const uploaded = await bucket.upload(path, file, { upsert: false, contentType: file.type })
  if (uploaded.error) throw uploaded.error
  const record = { id, store_id: storeId, order_id: orderId, object_path: path, file_name: file.name, content_type: file.type }
  const saved = await db().from('service_order_attachments').insert(record).select().single()
  if (!saved.error) return saved.data as ServiceAttachment
  // The insert may have committed even when its response was lost.
  const existing = await db().from('service_order_attachments').select('*').eq('store_id', storeId).eq('id', id).maybeSingle()
  if (existing.data) return existing.data as ServiceAttachment
  throw saved.error
}

export async function getServiceAttachmentUrl(path: string, fileName: string): Promise<string> {
  const { data, error } = await db().storage.from(SERVICE_ATTACHMENT_BUCKET).createSignedUrl(path, 60, { download: fileName })
  if (error) throw error
  return data.signedUrl
}

// ─── sales ────────────────────────────────────────────────────────

export async function getSales(storeId: string): Promise<Sale[]> {
  const { data, error } = await db()
    .from('sales')
    .select('*')
    .eq('store_id', storeId)
    .order('created_at', { ascending: false })
  if (error) throw error
  return (data ?? []) as Sale[]
}

export async function getSaleReceipts(storeId: string): Promise<SaleReceipt[]> {
  const { data, error } = await db().from('sale_receipts').select('*').eq('store_id',storeId).order('created_at',{ascending:false})
  if (error) throw error
  return (data ?? []) as SaleReceipt[]
}

export async function createSaleReceipt(storeId: string, id: string, saleId: string | null, document: ReceiptDocument, saleSnapshot: SaleSnapshot | null): Promise<SaleReceipt> {
  const result = await db().from('sale_receipts').insert({ id, store_id: storeId, sale_id: saleId, document, sale_snapshot: saleSnapshot }).select().single()
  if (!result.error) return result.data as SaleReceipt
  // If the response was lost, re-read the same identifier instead of creating a duplicate.
  const existing = await db().from('sale_receipts').select('*').eq('store_id',storeId).eq('id',id).maybeSingle()
  if (existing.data) return existing.data as SaleReceipt
  throw result.error
}

export async function saveSaleAtomic(storeId: string, sale: SaleInput, requestId: string) {
  const base = {
    p_store_id: storeId, p_sale_id: sale.id, p_request_id: requestId,
    p_items: sale.items, p_total: sale.total,
    p_payment_method: sale.payment_method, p_customer_name: sale.customer_name ?? null,
  }
  const { data, error } = sale.finance
    ? await db().rpc('create_sale_with_finance', { ...base, p_payment_type: sale.finance.paymentType,
      p_entry: sale.finance.entry, p_due: sale.finance.due, p_trade_device: sale.finance.tradeDevice,
      p_trade_value: sale.finance.tradeValue })
    : await db().rpc('save_sale_atomic', { ...base, p_revision: sale.revision ?? 0, p_status: sale.status ?? 'aprovado' })
  if (error?.code === 'PGRST202') throw new Error('Registro indisponível: a atualização do banco ainda não foi aplicada. Nenhuma confirmação foi emitida.')
  if (error) throw error
  if (!data?.id) throw new Error('Não foi possível confirmar a gravação. Tente novamente para verificar a mesma operação.')
  return data as Sale
}

/**
 * Registra um pagamento de venda a prazo. Vai por RPC porque `sales` tem
 * insert/update revogados desde a migração de vendas atômicas — e porque o
 * saldo precisa ser conferido com a linha travada, não no navegador.
 */
export async function registerSalePayment(storeId: string, saleId: string, valor: number, requestId: string, revision: number) {
  const { data, error } = await db().rpc('register_sale_payment_once', {
    p_store_id: storeId, p_sale_id: saleId, p_valor: valor, p_request_id: requestId, p_revision: revision,
  })
  if (error?.code === 'PGRST202') throw new Error('Recebimento indisponível: a atualização do banco ainda não foi aplicada.')
  if (error) throw error
  if (!data?.id) throw new Error('Não foi possível confirmar o pagamento. Tente novamente.')
  return data as Sale
}

/** Define se a venda é à vista ou a prazo, logo após ela ser gravada. */
export async function setSalePaymentTerms(
  storeId: string, saleId: string,
  terms: { payment_type: SalePaymentType; valor_pago?: number; vencimento?: string | null },
) {
  const { data, error } = await db().rpc('set_sale_payment_terms', {
    p_store_id: storeId, p_sale_id: saleId, p_payment_type: terms.payment_type,
    p_valor_pago: terms.valor_pago ?? 0, p_vencimento: terms.vencimento ?? null,
  })
  if (error?.code === 'PGRST202') throw new Error('Condição de pagamento indisponível: a atualização do banco ainda não foi aplicada.')
  if (error) throw error
  return data as Sale
}

/**
 * Registra o aparelho recebido na troca. Valor zero (ou descrição vazia)
 * limpa a troca da venda.
 */
export async function setSaleTradeIn(
  storeId: string, saleId: string, device: string, value: number,
) {
  const { data, error } = await db().rpc('set_sale_trade_in', {
    p_store_id: storeId, p_sale_id: saleId, p_device: device || null, p_value: value,
  })
  if (error?.code === 'PGRST202') throw new Error('Troca indisponível: a atualização do banco ainda não foi aplicada.')
  if (error) throw error
  return data as Sale
}

/**
 * Altera campos de uma linha que JÁ EXISTE.
 *
 * Não use `upsert` para isso. O upsert tenta INSERIR primeiro, e o INSERT
 * estoura nas colunas obrigatórias que o patch não traz — o `ON CONFLICT` nem
 * chega a ser avaliado. Comprovado contra produção: mudar só o status de uma
 * O.S. devolvia
 *
 *   null value in column "customer_name" violates not-null constraint
 *
 * Por isso toda alteração parcial (mudar etapa, ligar/desligar, reordenar)
 * passa por aqui, e `upsert` fica só para gravar o registro inteiro.
 */
async function alterarLinha<T>(
  tabela: string, storeId: string, id: string, campos: Record<string, unknown>,
): Promise<T> {
  const { data, error } = await db()
    .from(tabela)
    .update(campos)
    .eq('id', id)
    .eq('store_id', storeId)
    .select()
    .single()
  if (error) throw error
  return data as T
}

export const updateServiceOrder = (storeId: string, id: string, campos: Partial<ServiceOrder>) =>
  alterarLinha<ServiceOrder>('service_orders', storeId, id, campos)

export const updateQuote = (storeId: string, id: string, campos: Partial<Quote>) =>
  alterarLinha<Quote>('quotes', storeId, id, campos)

export const updateAppointment = (storeId: string, id: string, campos: Partial<Appointment>) =>
  alterarLinha<Appointment>('appointments', storeId, id, campos)

export const updateService = (storeId: string, id: string, campos: Partial<Service>) =>
  alterarLinha<Service>('services', storeId, id, campos)

export const updateBanner = (storeId: string, id: string, campos: Partial<Banner>) =>
  alterarLinha<Banner>('banners', storeId, id, campos)

// ─── expenses (despesas) ──────────────────────────────────────────

export async function getExpenses(storeId: string): Promise<Expense[]> {
  const { data, error } = await db()
    .from('expenses')
    .select('*')
    .eq('store_id', storeId)
    .order('date', { ascending: false })
  if (error) throw error
  return (data ?? []) as Expense[]
}

export async function upsertExpense(storeId: string, expense: Partial<Expense> & { id?: string }) {
  const { data, error } = await db()
    .from('expenses')
    .upsert({ ...expense, store_id: storeId })
    .select()
    .single()
  if (error) throw error
  return data as Expense
}

export async function updateExpenseChecked(storeId: string, before: Expense, after: Partial<Expense>) {
  let query = db().from('expenses').update({ ...after, updated_at: new Date().toISOString() }).eq('store_id', storeId).eq('id', before.id)
  for (const field of ['description','amount','category','payment_method','date','notes','affects_cash'] as const) {
    const value = before[field]
    query = value == null ? query.is(field, null) : query.eq(field, value)
  }
  const { data, error } = await query.select().single()
  if (error?.code === 'PGRST116') throw new Error('A despesa mudou. Atualize a página e reabra a edição.')
  if (error) throw error
  return data as Expense
}

// The server records the operation ID so a retry cannot recreate a deleted row.
export async function createExpenseOnce(storeId: string, expense: Partial<Expense> & { id: string }) {
  const { data, error } = await db().rpc('create_manual_record_once', { p_store: storeId, p_kind: 'expense', p_record: expense })
  if (error) throw error
  return data as Expense
}

export async function deleteExpense(storeId: string, id: string) {
  const { error } = await db()
    .from('expenses').delete().eq('id', id).eq('store_id', storeId)
  if (error) throw error
}

// ─── dashboard_periods (período + meta) ───────────────────────────

export async function getPeriods(storeId: string): Promise<DashboardPeriod[]> {
  const { data, error } = await db()
    .from('dashboard_periods')
    .select('*')
    .eq('store_id', storeId)
    .order('started_at', { ascending: false })
  if (error) throw error
  return (data ?? []) as DashboardPeriod[]
}

/** Cria o período inicial da loja, se ela ainda não tiver um aberto. */
export async function ensureActivePeriod(storeId: string): Promise<DashboardPeriod | null> {
  const periods = await getPeriods(storeId)
  const ativo = periods.find(p => p.ended_at === null)
  if (ativo) return ativo
  const { data, error } = await db()
    .from('dashboard_periods')
    .insert({ store_id: storeId, meta_valor: 0 })
    .select()
    .single()
  // Corrida entre duas abas: o índice único parcial barra o segundo insert e
  // quem perdeu simplesmente lê o período que o outro criou.
  if (error?.code === '23505') return (await getPeriods(storeId)).find(p => p.ended_at === null) ?? null
  if (error) throw error
  return data as DashboardPeriod
}

export async function setPeriodMeta(storeId: string, periodId: string, meta: number) {
  const { data, error } = await db()
    .from('dashboard_periods')
    .update({ meta_valor: meta })
    .eq('id', periodId).eq('store_id', storeId)
    .select()
    .single()
  if (error) throw error
  return data as DashboardPeriod
}

/**
 * Fecha o período atual e abre outro. Não apaga nem move nenhuma venda — só
 * muda a janela que o dashboard lê.
 */
export async function closePeriod(storeId: string, periodId: string) {
  const agora = new Date().toISOString()
  const { error: errFechar } = await db()
    .from('dashboard_periods')
    .update({ ended_at: agora })
    .eq('id', periodId).eq('store_id', storeId)
  if (errFechar) throw errFechar
  const { data, error } = await db()
    .from('dashboard_periods')
    .insert({ store_id: storeId, started_at: agora, meta_valor: 0 })
    .select()
    .single()
  if (error) throw error
  return data as DashboardPeriod
}

// ─── banners ──────────────────────────────────────────────────────

export async function getBanners(storeId: string): Promise<Banner[]> {
  const { data, error } = await db()
    .from('banners')
    .select('*')
    .eq('store_id', storeId)
    .order('order', { ascending: true })
  if (error) throw error
  return (data ?? []) as Banner[]
}

export async function upsertBanner(storeId: string, banner: Partial<Banner> & { id?: string }) {
  const { data, error } = await db()
    .from('banners')
    .upsert({ ...banner, store_id: storeId })
    .select()
    .single()
  if (error) throw error
  return data as Banner
}

export async function deleteBanner(storeId: string, id: string) {
  const { error } = await db()
    .from('banners').delete().eq('id', id).eq('store_id', storeId)
  if (error) throw error
}

// ─── storage (upload de imagens) ──────────────────────────────────

const STORAGE_BUCKET = 'store-assets'

/**
 * Faz upload da imagem para o Storage e retorna a URL pública.
 * Lança o erro em caso de falha — o chamador deve avisar o usuário.
 * (Antes havia fallback silencioso para base64, que gravava data URLs
 * gigantes no banco e mascarava problemas de upload/RLS.)
 */
export async function uploadImage(file: File, folder: string, storeId: string): Promise<string> {
  const compressed = await compressImage(file)
  const ext = compressed.name.split('.').pop()?.toLowerCase() || 'jpg'
  const path = `${storeId}/${folder}/${crypto.randomUUID()}.${ext}`
  const { error } = await db().storage
    .from(STORAGE_BUCKET)
    .upload(path, compressed, { upsert: true, cacheControl: '3600', contentType: compressed.type })
  if (error) throw error
  return db().storage.from(STORAGE_BUCKET).getPublicUrl(path).data.publicUrl
}

// ─── quotes ───────────────────────────────────────────────────────

export async function getQuotes(storeId: string): Promise<Quote[]> {
  const { data, error } = await db()
    .from('quotes')
    .select('*')
    .eq('store_id', storeId)
    .order('created_at', { ascending: false })
  if (error) throw error
  return (data ?? []) as Quote[]
}

export async function upsertQuote(storeId: string, quote: Partial<Quote> & { id?: string }) {
  const { data, error } = await db()
    .from('quotes')
    .upsert({ ...quote, store_id: storeId })
    .select()
    .single()
  if (error) throw error
  return data as Quote
}

export async function deleteQuote(storeId: string, id: string) {
  const { error } = await db()
    .from('quotes').delete().eq('id', id).eq('store_id', storeId)
  if (error) throw error
}

// ─── posts (Feed / Novidades) ──────────────────────────────────────

export interface Post {
  id: string
  store_id: string
  image_url: string
  caption: string
  tag: string
  link: string
  is_active: boolean
  order: number
  created_at: string
}

export async function getPosts(storeId: string): Promise<Post[]> {
  const { data, error } = await db()
    .from('posts')
    .select('*')
    .eq('store_id', storeId)
    .order('order', { ascending: true })
  if (error) throw error
  return (data ?? []) as Post[]
}

export async function upsertPost(storeId: string, post: Partial<Post> & { id?: string }) {
  const { data, error } = await db()
    .from('posts')
    .upsert({ ...post, store_id: storeId })
    .select()
    .single()
  if (error) throw error
  return data as Post
}

/** Alteração parcial de post — ver `alterarLinha` para o motivo de não usar upsert. */
export const updatePost = (storeId: string, id: string, campos: Partial<Post>) =>
  alterarLinha<Post>('posts', storeId, id, campos)

export async function deletePost(storeId: string, id: string) {
  const { error } = await db()
    .from('posts').delete().eq('id', id).eq('store_id', storeId)
  if (error) throw error
}

// ─── store_staff (logins de equipe — plano Master) ──────────────────
export interface StaffMember { id: string; email: string; created_at: string }

export async function getStaff(storeId: string): Promise<StaffMember[]> {
  const { data, error } = await db()
    .from('store_staff')
    .select('id, email, created_at')
    .eq('store_id', storeId)
    .order('created_at', { ascending: true })
  if (error) throw error
  return (data ?? []) as StaffMember[]
}

export async function deleteStaff(storeId: string, id: string) {
  const { error } = await db()
    .from('store_staff').delete().eq('id', id).eq('store_id', storeId)
  if (error) throw error
}
