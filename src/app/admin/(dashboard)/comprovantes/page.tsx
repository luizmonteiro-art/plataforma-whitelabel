'use client'

import { Suspense, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useRouter, useSearchParams } from 'next/navigation'
import { ArrowLeft, FileText, Printer } from 'lucide-react'
import { useAdminStore, useSales, useStoreConfig } from '@/contexts/AdminStore'
import { createSaleReceipt, getSaleReceipts, getSales } from '@/lib/db'
import { formatCurrency, paymentMethodLabel } from '@/lib/utils'
import { formatReceiptDate, warrantyEnd, saleSnapshot, sameSaleSnapshot, type ReceiptDocument, type SaleReceipt, type SaleSnapshot } from '@/lib/receipt'
import './receipt.css'

const today = () => { const d=new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}` }
const field = 'w-full rounded-xl border border-white/15 bg-[#1a1a1a] px-3 py-3 text-sm text-white focus:outline-none focus:border-[var(--accent)]'
type Draft = { issuedDate:string; customerName:string; customerPhone:string; customerEmail:string; itemDescription:string; imei:string; amount:string; paymentDescription:string; warrantyDays:string; warrantyTerms:string; notes:string }
const blank = (): Draft => ({issuedDate:today(),customerName:'',customerPhone:'',customerEmail:'',itemDescription:'',imei:'',amount:'',paymentDescription:'',warrantyDays:'',warrantyTerms:'',notes:''})

function ReceiptScreen() {
  const router=useRouter(), params=useSearchParams(), {storeId,_loaded,_error}=useAdminStore(), config=useStoreConfig(), [sales]=useSales()
  const [receipts,setReceipts]=useState<SaleReceipt[]>([]), [loading,setLoading]=useState(true), [failure,setFailure]=useState('')
  const [draft,setDraft]=useState<Draft>(blank), [saleId,setSaleId]=useState<string | null>(null), [selected,setSelected]=useState<SaleReceipt | null>(null)
  const [saving,setSaving]=useState(false), [pending,setPending]=useState(false), [showForm,setShowForm]=useState(false)
  const [printReady,setPrintReady]=useState(false)
  const [checkingPrint,setCheckingPrint]=useState(false)
  const requestId=useRef<string | null>(null), lock=useRef(false), initialized=useRef(false)
  const selectionId=useRef<string | null>(null), printing=useRef(false), mounted=useRef(false)
  const originalSale=useRef<SaleSnapshot | null>(null)
  const saleParam=params.get('venda')

  useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;selectionId.current=null}},[])
  const selectReceipt=(receipt:SaleReceipt|null)=>{selectionId.current=receipt?.id??null;setSelected(receipt)}

  // The sale arrives asynchronously from the shared admin context; initialize
  // the editable draft once when that external data becomes available.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(()=>{
    let active=true
    getSaleReceipts(storeId).then(rows=>{if(active)setReceipts(rows)}).catch(()=>{if(active)setFailure('Não foi possível carregar os comprovantes. Atualize a página.')}).finally(()=>{if(active)setLoading(false)})
    return ()=>{active=false}
  },[storeId])
  useEffect(()=>{
    if (!_loaded || initialized.current || !saleParam) return
    initialized.current=true
    const sale=sales.find(s=>s.id===saleParam)
    if (!sale || sale.status!=='aprovado') { setFailure('Apenas vendas aprovadas podem gerar comprovante. Confira a venda.'); return }
    originalSale.current=saleSnapshot(sale)
    const d=new Date(sale.created_at)
    const date=Number.isNaN(d.getTime())?today():`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
    setSaleId(sale.id)
    setDraft({...blank(), issuedDate:date, customerName:sale.customer_name??'', customerPhone:sale.customer_phone??'', itemDescription:sale.items.map(i=>`${i.product_name} (${i.quantity}x)`).join('; '), amount:String(sale.total), paymentDescription:`${paymentMethodLabel[sale.payment_method] ?? sale.payment_method} · ${sale.payment_type==='aprazo'?'A prazo':'À vista'}${sale.trade_in_value ? ` · Troca: ${formatCurrency(sale.trade_in_value)}${sale.trade_in_device ? ` (${sale.trade_in_device})` : ''}` : ''}`})
    setShowForm(true)
  },[_loaded,saleParam,sales,storeId])
  /* eslint-enable react-hooks/set-state-in-effect */

  const startNew=()=>{ if(pending||printing.current){setFailure('Confirme a operação pendente antes de iniciar outra.');return} requestId.current=null;originalSale.current=null;setSaleId(null);setDraft(blank());setShowForm(true);selectReceipt(null);setFailure('') }
  const change=(key:keyof Draft,value:string)=>setDraft(prev=>({...prev,[key]:value}))
  const save=async()=>{
    if(lock.current)return
    const amount=Number(draft.amount.replace(',','.')),days=Number(draft.warrantyDays), imei=draft.imei.trim()
    if (!config?.store_name || !_loaded || _error) {setFailure('Não foi possível confirmar os dados da loja. Atualize a página.');return}
    if (!draft.customerName.trim() || !draft.itemDescription.trim() || !Number.isFinite(amount) || Number(amount.toFixed(2))<0.01 || !warrantyEnd(draft.issuedDate,0)) {setFailure('Preencha cliente, aparelho, data e valor válido.');return}
    if (imei && !/^\d{15}$/.test(imei)) {setFailure('O IMEI deve ter 15 dígitos.');return}
    if (!draft.warrantyDays || !Number.isInteger(days) || days<1 || days>3650 || !draft.warrantyTerms.trim()) {setFailure('Informe o prazo em dias e as condições de garantia deste comprovante.');return}
    if (draft.customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.customerEmail.trim())) {setFailure('Confira o e-mail do cliente.');return}
    if (saleId && (!sales.some(s=>s.id===saleId && s.status==='aprovado'))) {setFailure('A venda não está disponível ou não está aprovada.');return}
    const document:ReceiptDocument={storeName:config.store_name,storePhone:config.whatsapp||config.phone||'',storeAddress:config.address||'',storeLogo:config.logo_url||'',issuedDate:draft.issuedDate,customerName:draft.customerName.trim(),customerPhone:draft.customerPhone.trim(),customerEmail:draft.customerEmail.trim(),itemDescription:draft.itemDescription.trim(),imei,amount:Number(amount.toFixed(2)),paymentDescription:draft.paymentDescription.trim(),warrantyDays:days,warrantyTerms:draft.warrantyTerms.trim(),notes:draft.notes.trim()}
    requestId.current ??=crypto.randomUUID(); lock.current=true;setSaving(true);setFailure('');setPending(true)
    try { const saved=await createSaleReceipt(storeId,requestId.current,saleId,document,originalSale.current);setReceipts(prev=>[saved,...prev.filter(r=>r.id!==saved.id)]);selectReceipt(saved);setShowForm(false);setPending(false);requestId.current=null }
    catch (error) {
      const code=error && typeof error==='object' && 'code' in error ? String(error.code) : ''
      if (['P0001','42501','23503','23514','22P02'].includes(code)) {setPending(false);requestId.current=null;setFailure('Comprovante não salvo. Confira a venda e as informações antes de tentar novamente.')}
      else setFailure('Não foi possível confirmar o comprovante. Tente salvar novamente sem alterar os dados; confira a lista antes de sair da página.')
    }
    finally {lock.current=false;setSaving(false)}
  }
  const linkedSale=selected?.sale_id ? sales.find(s=>s.id===selected.sale_id) : null
  const unavailable=!!selected?.sale_id && (!linkedSale || !!_error)
  const cancelled=linkedSale?.status==='cancelado'
  const doc=selected?.document
  const print=async()=>{
    if(!selected || printing.current)return
    printing.current=true;setCheckingPrint(true)
    try {
      if(selected.sale_id){
        const fresh=(await getSales(storeId)).find(s=>s.id===selected.sale_id)
        if(!fresh || fresh.status!=='aprovado' || !selected.sale_snapshot || !sameSaleSnapshot(saleSnapshot(fresh),selected.sale_snapshot)){setFailure('A venda foi alterada ou não está aprovada. Confira os dados e emita um novo comprovante.');return}
      }
      if(!mounted.current || selectionId.current!==selected.id)return
      flushSync(()=>setPrintReady(true))
      try { window.print() } finally { flushSync(()=>setPrintReady(false)) }
    } catch {if(mounted.current)setFailure('Não foi possível confirmar a situação da venda. Tente novamente.')}
    finally {printing.current=false;if(mounted.current)setCheckingPrint(false)}
  }

  return <div className="max-w-5xl space-y-6">
    <div className="receipt-screen flex flex-wrap items-end justify-between gap-3">
      <div><button onClick={()=>router.push('/admin/vendas')} className="mb-2 flex items-center gap-1 text-xs text-zinc-400"><ArrowLeft size={13}/> Vendas</button><h1 className="text-2xl font-bold text-white">Comprovantes e garantia</h1><p className="mt-1 text-sm text-zinc-400">Emita e consulte comprovantes sem valor fiscal.</p></div>
      <button onClick={startNew} disabled={pending||checkingPrint} className="min-h-11 rounded-xl bg-[var(--accent)] px-4 text-sm font-semibold text-black disabled:opacity-50">Novo comprovante</button>
    </div>
    {failure && <div role="alert" className="receipt-screen rounded-xl border border-red-400/40 bg-red-950 p-4 text-sm text-red-100">{failure}</div>}
    {showForm && <section className="receipt-screen rounded-2xl border border-white/10 bg-[#141414] p-5 space-y-4">
      <div><h2 className="text-lg font-semibold">{saleId?'Comprovante da venda':'Novo comprovante'}</h2><p className="mt-1 text-xs text-zinc-400">Este formulário não registra venda nem altera o estoque. Confira os dados antes de salvar.</p></div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="text-sm text-zinc-300">Data da venda *<input className={field} type="date" value={draft.issuedDate} disabled={!!saleId||pending} onChange={e=>change('issuedDate',e.target.value)}/></label>
        <label className="text-sm text-zinc-300">Nome do cliente *<input className={field} value={draft.customerName} disabled={pending} onChange={e=>change('customerName',e.target.value)}/></label>
        <label className="text-sm text-zinc-300">Telefone do cliente<input className={field} type="tel" value={draft.customerPhone} disabled={pending} onChange={e=>change('customerPhone',e.target.value)}/></label>
        <label className="text-sm text-zinc-300">E-mail do cliente<input className={field} type="email" value={draft.customerEmail} disabled={pending} onChange={e=>change('customerEmail',e.target.value)}/></label>
        <label className="text-sm text-zinc-300 sm:col-span-2">Aparelho ou produto *<input className={field} value={draft.itemDescription} disabled={!!saleId||pending} onChange={e=>change('itemDescription',e.target.value)}/></label>
        <label className="text-sm text-zinc-300">IMEI do aparelho<input className={field} inputMode="numeric" maxLength={15} value={draft.imei} disabled={pending} onChange={e=>change('imei',e.target.value.replace(/\D/g,''))}/><span className="text-xs text-zinc-400">Confira os 15 dígitos no aparelho.</span></label>
        <label className="text-sm text-zinc-300">Valor da venda (R$) *<input className={field} inputMode="decimal" value={draft.amount} disabled={!!saleId||pending} onChange={e=>change('amount',e.target.value)}/></label>
        <label className="text-sm text-zinc-300 sm:col-span-2">Forma e condições de pagamento<input className={field} value={draft.paymentDescription} disabled={!!saleId||pending} onChange={e=>change('paymentDescription',e.target.value)}/></label>
        <label className="text-sm text-zinc-300">Prazo de garantia em dias *<input className={field} type="number" min="1" max="3650" value={draft.warrantyDays} disabled={pending} onChange={e=>change('warrantyDays',e.target.value)}/></label>
        <label className="text-sm text-zinc-300 sm:col-span-2">Condições da garantia *<textarea className={field} rows={4} value={draft.warrantyTerms} disabled={pending} onChange={e=>change('warrantyTerms',e.target.value)} placeholder="Informe as condições acordadas com o cliente."/></label>
        <label className="text-sm text-zinc-300 sm:col-span-2">Observações<textarea className={field} rows={2} value={draft.notes} disabled={pending} onChange={e=>change('notes',e.target.value)}/></label>
      </div>
      <div className="flex flex-wrap gap-3"><button disabled={saving||pending} onClick={()=>setShowForm(false)} className="min-h-11 rounded-xl border border-white/20 px-4 disabled:opacity-50">Cancelar</button><button disabled={saving} onClick={save} className="min-h-11 rounded-xl bg-[var(--accent)] px-4 font-semibold text-black disabled:opacity-50">{saving?'Salvando...':pending?'Verificar e salvar novamente':'Salvar comprovante'}</button></div>
    </section>}
    {doc && <><div className="receipt-screen flex flex-wrap gap-3"><button disabled={unavailable||checkingPrint} onClick={print} className="flex min-h-11 items-center gap-2 rounded-xl bg-[var(--accent)] px-4 font-semibold text-black disabled:opacity-50"><Printer size={17}/> {checkingPrint?'Verificando...':'Imprimir / Salvar PDF'}</button><button disabled={checkingPrint} onClick={()=>selectReceipt(null)} className="min-h-11 rounded-xl border border-white/20 px-4 disabled:opacity-50">Fechar prévia</button><p className="w-full text-xs text-zinc-400">Na impressão, escolha “Salvar como PDF” para exportar.</p>{unavailable&&<p role="alert" className="text-red-300">Não foi possível confirmar a situação da venda. Atualize a página antes de imprimir.</p>}</div>
      <article className={`receipt-print ${printReady?'receipt-print--permitted':''} rounded-xl bg-white p-8 text-zinc-900 shadow-lg`}>
        <header className="receipt-header"><div><h2>{doc.storeName}</h2>{doc.storePhone&&<p>Contato: {doc.storePhone}</p>}{doc.storeAddress&&<p>{doc.storeAddress}</p>}</div><div className="receipt-doc"><strong>COMPROVANTE DE VENDA</strong><p>Nº {selected!.id.slice(0,8).toUpperCase()}</p><p>Venda: {formatReceiptDate(doc.issuedDate)}</p></div></header>
        {cancelled&&<p className="receipt-cancelled">VENDA CANCELADA — DOCUMENTO SEM EFEITO</p>}
        <section><h3>Cliente</h3><p><b>Nome:</b> {doc.customerName}</p>{doc.customerPhone&&<p><b>Telefone:</b> {doc.customerPhone}</p>}{doc.customerEmail&&<p><b>E-mail:</b> {doc.customerEmail}</p>}</section>
        <section><h3>Produto</h3><p><b>Descrição:</b> {doc.itemDescription}</p>{doc.imei&&<p><b>IMEI:</b> {doc.imei}</p>}<p><b>Valor da venda:</b> {formatCurrency(doc.amount)}</p>{doc.paymentDescription&&<p><b>Pagamento:</b> {doc.paymentDescription}</p>}</section>
        <section><h3>Garantia</h3><p><b>Prazo:</b> {doc.warrantyDays} dias a partir da data da venda · <b>Válida até:</b> {formatReceiptDate(warrantyEnd(doc.issuedDate,doc.warrantyDays))}</p><p className="receipt-pre">{doc.warrantyTerms}</p></section>
        {doc.notes&&<section><h3>Observações</h3><p className="receipt-pre">{doc.notes}</p></section>}
        <div className="receipt-signatures"><div>{doc.storeName}</div><div>{doc.customerName}</div></div><footer>Comprovante de venda e termo de garantia. Este documento não possui valor fiscal e não comprova quitação.</footer>
      </article>
    </>}
    <section className="receipt-screen space-y-3"><h2 className="text-lg font-semibold">Comprovantes salvos</h2>{loading?<p>Carregando...</p>:receipts.length===0?<p className="text-sm text-zinc-400">Nenhum comprovante salvo.</p>:<div className="space-y-2">{receipts.map(r=><button key={r.id} disabled={checkingPrint||pending} onClick={()=>{if(printing.current)return;selectReceipt(r);setShowForm(false)}} className="flex min-h-14 w-full items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#141414] p-4 text-left disabled:opacity-50"><span><span className="block font-medium text-white">{r.document.customerName}</span><span className="text-xs text-zinc-400">{formatReceiptDate(r.document.issuedDate)} · {r.document.itemDescription}</span></span><FileText size={18}/></button>)}</div>}</section>
  </div>
}

export default function ReceiptPage(){return <Suspense fallback={<p>Carregando...</p>}><ReceiptScreen/></Suspense>}
