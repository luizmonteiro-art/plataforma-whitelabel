export interface ReceiptDocument {
  storeName: string; storePhone: string; storeAddress: string; storeLogo: string
  issuedDate: string; customerName: string; customerPhone: string; customerEmail: string
  itemDescription: string; imei: string; amount: number; paymentDescription: string
  warrantyDays: number; warrantyTerms: string; notes: string
}

export interface SaleReceipt {
  id: string; store_id: string; sale_id: string | null; document: ReceiptDocument; sale_snapshot: SaleSnapshot | null; created_at: string
}

export interface SaleSnapshot {items: unknown; total: number; payment_method: string; payment_type: string | null; trade_in_value: number; trade_in_device: string | null; customer_name: string | null}
export function saleSnapshot(sale: {items:unknown;total:number;payment_method:string;payment_type?:string|null;trade_in_value?:number|null;trade_in_device?:string|null;customer_name?:string|null}): SaleSnapshot {
  return {items:sale.items,total:Number(sale.total),payment_method:sale.payment_method,payment_type:sale.payment_type??null,trade_in_value:Number(sale.trade_in_value??0),trade_in_device:sale.trade_in_device??null,customer_name:sale.customer_name??null}
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') return `{${Object.entries(value as Record<string,unknown>).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`
  return JSON.stringify(value) ?? 'null'
}
export function sameSaleSnapshot(a:SaleSnapshot,b:SaleSnapshot):boolean { return canonical(a)===canonical(b) }

/** Calendar dates stay in the same day regardless of browser time zone. */
export function warrantyEnd(date: string, days: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isInteger(days) || days < 0) return ''
  const [year,month,day] = date.split('-').map(Number)
  const result = new Date(Date.UTC(year,month-1,day))
  if (result.toISOString().slice(0,10) !== date) return ''
  result.setUTCDate(result.getUTCDate()+days)
  return result.toISOString().slice(0,10)
}

export function formatReceiptDate(date: string): string {
  const [year,month,day] = date.split('-')
  return year && month && day ? `${day}/${month}/${year}` : '—'
}
