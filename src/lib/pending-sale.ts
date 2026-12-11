import type { Sale } from '@/types'

export type SaleInput = Pick<Sale, 'id' | 'items' | 'total' | 'payment_method' | 'customer_name' | 'status' | 'revision'> & {
  finance?: { paymentType: 'avista' | 'aprazo'; entry: number; due: string | null; tradeDevice: string; tradeValue: number }
}
export interface PendingSale { requestId: string; sale: SaleInput }

/** Move an old tab-scoped recovery without replacing a different pending sale. */
export function migratePendingSaleJournal(legacy: Storage, persistent: Storage, storeId: string): PendingSale | null {
  const key = `modus:pending-sale:v1:${storeId}`
  const old = pendingSaleJournal(legacy, storeId).read()
  const current = pendingSaleJournal(persistent, storeId).read()
  if (old && current && JSON.stringify(old) !== JSON.stringify(current)) {
    throw new Error('Há duas vendas pendentes diferentes. Confira os registros antes de continuar.')
  }
  if (old && !current) persistent.setItem(key, JSON.stringify(old))
  if (old) legacy.removeItem(key)
  return current ?? old
}

// Browser-persistent recovery; the database remains the source of truth.
export function pendingSaleJournal(storage: Storage, storeId: string) {
  const key = `modus:pending-sale:v1:${storeId}`
  return {
    read(): PendingSale | null {
      const raw = storage.getItem(key)
      if (!raw) return null
      const value = JSON.parse(raw) as PendingSale
      if (!value.requestId || !value.sale?.id || !Array.isArray(value.sale.items)) {
        throw new Error('O registro de recuperação está inválido. Confira a venda antes de continuar.')
      }
      return value
    },
    begin(sale: SaleInput): PendingSale {
      const previous = this.read()
      if (previous) return previous
      const pending = { requestId: crypto.randomUUID(), sale }
      storage.setItem(key, JSON.stringify(pending))
      return pending
    },
    clear() { storage.removeItem(key) },
  }
}
