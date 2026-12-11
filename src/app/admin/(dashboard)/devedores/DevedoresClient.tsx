'use client'

import { useState, useEffect, useRef } from 'react'
import { Wallet, AlertTriangle, Users, X, ArrowLeft } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { formatCurrency, cn } from '@/lib/utils'
import { useSales, useAdminStore, useLoaded } from '@/contexts/AdminStore'
import { registerSalePayment } from '@/lib/db'
import { calcSaldoDevedor, isVencido } from '@/lib/period'
import type { Sale } from '@/types'

function formatarData(iso?: string | null): string {
  if (!iso) return '—'
  const [ano, mes, dia] = iso.slice(0, 10).split('-')
  return `${dia}/${mes}/${ano}`
}

type PendingPayment = { requestId: string; saleId: string; amount: number; revision: number }

export function DevedoresClient() {
  const router = useRouter()
  const { storeId } = useAdminStore()
  const loaded = useLoaded()
  const [sales, setSales] = useSales()
  const [cobrando, setCobrando] = useState<Sale | null>(null)
  const [valor, setValor] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [pendente, setPendente] = useState<PendingPayment | null>(null)
  const [storageReady, setStorageReady] = useState(false)
  const saving = useRef(false)
  const key = `modus:pending-payment:v1:${storeId}`
  const readPending = (): PendingPayment | null => {
    const raw = localStorage.getItem(key)
    if (!raw) return null
    const item = JSON.parse(raw) as PendingPayment
    if (!item.requestId || !item.saleId || !(item.amount > 0) || !Number.isInteger(item.revision)) throw new Error('invalid')
    return item
  }
  useEffect(() => {
    try {
      const raw = localStorage.getItem(key)
      if (raw) {
        const item = JSON.parse(raw) as PendingPayment
        if (!item.requestId || !item.saleId || !(item.amount > 0) || !Number.isInteger(item.revision)) throw new Error('invalid')
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setPendente(item)
      }
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setStorageReady(true)
    } catch { alert('Não foi possível verificar pagamentos pendentes. Confira os registros antes de continuar.') }
    const sync = (event: StorageEvent) => {
      if (event.key !== key) return
      try {
        if (!event.newValue) { setPendente(null); return }
        const item = JSON.parse(event.newValue) as PendingPayment
        if (!item.requestId || !item.saleId || !(item.amount > 0) || !Number.isInteger(item.revision)) throw new Error('invalid')
        setPendente(item)
      } catch { setStorageReady(false) }
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [key])

  // De propósito SEM filtro de período: uma dívida não desaparece quando um
  // período novo começa — só quando é paga.
  const devedores = sales
    .filter(s => s.status !== 'cancelado' && calcSaldoDevedor(s) > 0)
    .sort((a, b) => {
      if (a.vencimento && b.vencimento) return a.vencimento.localeCompare(b.vencimento)
      if (a.vencimento) return -1
      if (b.vencimento) return 1
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    })

  const totalAberto = devedores.reduce((a, s) => a + calcSaldoDevedor(s), 0)
  const vencidos = devedores.filter(isVencido)
  const totalVencido = vencidos.reduce((a, s) => a + calcSaldoDevedor(s), 0)

  const abrirCobranca = (s: Sale) => {
    if (!storageReady) { alert('Não foi possível verificar a recuperação de pagamentos. Atualize a página.'); return }
    if (pendente) { alert('Confira o pagamento pendente antes de iniciar outro.'); return }
    setCobrando(s); setValor('')
  }

  const enviarPagamento = async (item: PendingPayment) => {
    if (saving.current) return
    saving.current = true
    setSalvando(true)
    try {
      const atualizada = await registerSalePayment(storeId, item.saleId, item.amount, item.requestId, item.revision)
      setSales(prev => prev.map(s => s.id === atualizada.id ? atualizada : s))
      if (readPending()?.requestId === item.requestId) { localStorage.removeItem(key); setPendente(null) }
      setCobrando(null)
    } catch (e) {
      if (e && typeof e === 'object' && 'code' in e && e.code === 'P0001') {
        if (readPending()?.requestId === item.requestId) { localStorage.removeItem(key); setPendente(null) }
        alert('Pagamento não registrado: ' + ('message' in e ? String(e.message) : 'verifique os dados.'))
      } else {
        setPendente(item); setCobrando(null)
        alert('Não foi possível confirmar o resultado. Use “Verificar pagamento pendente” antes de tentar outro.')
      }
    } finally { saving.current = false; setSalvando(false) }
  }

  const exclusive = async (action: () => Promise<void>) => {
    if (!navigator.locks) { alert('Este navegador não permite registrar pagamentos com segurança. Use um navegador atualizado.'); return }
    await navigator.locks.request(`modus:payment:${storeId}`, { ifAvailable: true }, async lock => {
      if (!lock) { alert('Outro pagamento está sendo processado. Aguarde e atualize a página.'); return }
      await action()
    })
  }

  const verificarPendente = async (item: PendingPayment) => {
    await exclusive(async () => {
      const current = readPending()
      if (!current || current.requestId !== item.requestId) { setPendente(current); return }
      await enviarPagamento(current)
    })
  }

  const confirmarPagamento = async () => {
    if (!cobrando) return
    const saldo = calcSaldoDevedor(cobrando)
    const v = Number(valor.replace(',', '.'))
    if (!Number.isFinite(v) || v <= 0) { alert('Informe um valor maior que zero.'); return }
    if (v > saldo) { alert('O valor informado é maior que o saldo devedor.'); return }
    try {
      await exclusive(async () => {
        const previous = readPending()
        if (previous) { setPendente(previous); alert('Já existe um pagamento pendente de verificação.'); return }
        const item = { saleId: cobrando.id, amount: v, requestId: crypto.randomUUID(), revision: cobrando.revision ?? 0 }
        localStorage.setItem(key, JSON.stringify(item))
        setPendente(item)
        await enviarPagamento(item)
      })
    } catch { alert('Não foi possível verificar a recuperação local. Confira o pagamento antes de tentar novamente.') }
  }

  if (!loaded) {
    return <div className="h-40 rounded-2xl bg-white/[0.04] animate-pulse" />
  }

  return (
    <div className="space-y-6 max-w-7xl">
      <div className="space-y-1">
        <button onClick={() => router.back()} className="flex items-center gap-1.5 text-xs text-zinc-500 hover:text-white transition-colors">
          <ArrowLeft size={12} /> Voltar
        </button>
        <h1 className="text-2xl font-bold text-white">Devedores</h1>
        <p className="text-sm text-zinc-500">
          Vendas a prazo com saldo em aberto. Não reseta quando um período novo começa.
        </p>
      </div>

      {pendente && <div className="rounded-xl border border-yellow-500/30 p-4 text-sm text-yellow-200">
        Há um pagamento de {formatCurrency(pendente.amount)} aguardando confirmação.
        <button disabled={salvando} onClick={() => verificarPendente(pendente)} className="ml-3 underline disabled:opacity-50">Verificar pagamento pendente</button>
      </div>}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="p-5 rounded-2xl border border-yellow-500/20 bg-yellow-500/[0.06]">
          <div className="flex items-center gap-2 mb-2">
            <Wallet size={15} className="text-yellow-400" />
            <span className="text-[11px] font-semibold text-yellow-400 uppercase tracking-wider">Total em aberto</span>
          </div>
          <p className="text-2xl font-bold text-white">{formatCurrency(totalAberto)}</p>
        </div>
        <div className="p-5 rounded-2xl border border-red-500/20 bg-red-500/[0.06]">
          <div className="flex items-center gap-2 mb-2">
            <AlertTriangle size={15} className="text-red-400" />
            <span className="text-[11px] font-semibold text-red-400 uppercase tracking-wider">Vencido</span>
          </div>
          <p className="text-2xl font-bold text-white">{formatCurrency(totalVencido)}</p>
          <p className="text-xs text-zinc-500 mt-1">{vencidos.length} venda(s)</p>
        </div>
        <div className="p-5 rounded-2xl border border-white/[0.08] bg-white/[0.03]">
          <div className="flex items-center gap-2 mb-2">
            <Users size={15} className="text-zinc-400" />
            <span className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider">Devedores</span>
          </div>
          <p className="text-2xl font-bold text-white">{devedores.length}</p>
        </div>
      </div>

      {devedores.length === 0 ? (
        <div className="py-16 text-center rounded-2xl border border-white/[0.08] bg-white/[0.02]">
          <Wallet size={32} className="mx-auto text-zinc-700 mb-3" />
          <p className="text-zinc-400 font-medium">Ninguém devendo.</p>
          <p className="text-sm text-zinc-600 mt-1">Vendas marcadas como &quot;a prazo&quot; aparecem aqui até serem quitadas.</p>
        </div>
      ) : (
        <div className="rounded-2xl border border-white/[0.08] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-white/[0.03] text-zinc-400">
                <tr>
                  <th className="text-left font-medium px-4 py-3">Cliente</th>
                  <th className="text-left font-medium px-4 py-3">Venda</th>
                  <th className="text-left font-medium px-4 py-3">Vencimento</th>
                  <th className="text-right font-medium px-4 py-3">Total</th>
                  <th className="text-right font-medium px-4 py-3">Pago</th>
                  <th className="text-right font-medium px-4 py-3">Saldo</th>
                  <th className="px-4 py-3"></th>
                </tr>
              </thead>
              <tbody>
                {devedores.map(s => {
                  const saldo = calcSaldoDevedor(s)
                  const atrasado = isVencido(s)
                  return (
                    <tr key={s.id} className="border-t border-white/[0.06] hover:bg-white/[0.02]">
                      <td className="px-4 py-3 text-white font-medium">{s.customer_name || 'Sem nome'}</td>
                      <td className="px-4 py-3 text-zinc-500">{formatarData(s.created_at)}</td>
                      <td className={cn('px-4 py-3', atrasado ? 'text-red-400 font-medium' : 'text-zinc-400')}>
                        {formatarData(s.vencimento)}
                        {atrasado && <span className="ml-2 text-[10px] uppercase tracking-wide">atrasado</span>}
                      </td>
                      <td className="px-4 py-3 text-right text-zinc-400">{formatCurrency(s.total)}</td>
                      <td className="px-4 py-3 text-right text-zinc-400">
                        {formatCurrency((s.valor_pago ?? 0) + (s.trade_in_value ?? 0))}
                        {(s.trade_in_value ?? 0) > 0 && (
                          <span className="block text-[10px] text-zinc-600">
                            inclui troca: {formatCurrency(s.trade_in_value ?? 0)}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold text-white">{formatCurrency(saldo)}</td>
                      <td className="px-4 py-3 text-right">
                        <button
                          onClick={() => abrirCobranca(s)}
                          className="px-3 py-1.5 rounded-full text-xs font-semibold bg-[var(--accent)] text-black hover:opacity-90 active:scale-95 transition"
                        >
                          Receber
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {cobrando && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-sm rounded-3xl border border-white/[0.1] bg-[#0f0f0f] p-6">
            <div className="flex items-start justify-between mb-5">
              <div>
                <h2 className="text-lg font-bold text-white">Receber pagamento</h2>
                <p className="text-sm text-zinc-500">{cobrando.customer_name || 'Sem nome'}</p>
              </div>
              <button onClick={() => setCobrando(null)} className="text-zinc-500 hover:text-white">
                <X size={18} />
              </button>
            </div>

            <div className="mb-4 p-3 rounded-xl bg-white/[0.03] border border-white/[0.06]">
              <div className="flex justify-between text-sm">
                <span className="text-zinc-500">Saldo devedor</span>
                <span className="font-semibold text-white">{formatCurrency(calcSaldoDevedor(cobrando))}</span>
              </div>
            </div>

            <label className="block text-xs uppercase tracking-wider text-zinc-500 mb-2">Valor recebido</label>
            <input
              type="number" step="0.01" min="0" autoFocus
              value={valor}
              onChange={e => setValor(e.target.value)}
              placeholder="0,00"
              className="w-full px-4 py-3 rounded-xl bg-white/[0.04] border border-white/[0.1] text-white text-lg focus:outline-none focus:border-[var(--accent)]"
            />
            <button
              type="button"
              onClick={() => setValor(String(calcSaldoDevedor(cobrando)))}
              className="mt-2 text-xs text-[var(--accent)] hover:underline"
            >
              Quitar tudo
            </button>

            <div className="mt-6 flex gap-3">
              <button onClick={() => setCobrando(null)} className="flex-1 py-3 rounded-xl border border-white/[0.1] text-zinc-400 hover:bg-white/[0.04]">
                Cancelar
              </button>
              <button
                onClick={confirmarPagamento}
                disabled={salvando}
                className="flex-1 py-3 rounded-xl bg-[var(--accent)] text-black font-semibold hover:opacity-90 disabled:opacity-50 active:scale-95 transition"
              >
                {salvando ? 'Salvando...' : 'Confirmar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
