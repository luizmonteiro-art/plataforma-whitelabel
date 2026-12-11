import {test} from 'node:test'
import assert from 'node:assert/strict'
import {warrantyEnd,formatReceiptDate,saleSnapshot,sameSaleSnapshot} from '../src/lib/receipt.ts'

test('garantia conta dias de calendário em virada de ano e fevereiro',()=>{
  assert.equal(warrantyEnd('2026-12-11',90),'2027-03-11')
  assert.equal(warrantyEnd('2024-02-28',2),'2024-03-01')
  assert.equal(formatReceiptDate('2027-03-11'),'11/03/2027')
})
test('datas inválidas e prazos impróprios não geram validade',()=>{
  assert.equal(warrantyEnd('2026-02-30',90),'')
  assert.equal(warrantyEnd('2026-12-11',-1),'')
  assert.equal(warrantyEnd('sem-data',90),'')
})
test('compara os dados congelados da venda independentemente da ordem das chaves',()=>{
  const sale = {items:[{name:'iPhone',quantity:1}],total:2600,payment_method:'PIX'}
  const original = saleSnapshot(sale)
  assert.equal(sameSaleSnapshot(original,saleSnapshot({...sale,items:[{quantity:1,name:'iPhone'}]})),true)
  assert.equal(sameSaleSnapshot(original,saleSnapshot({...sale,payment_method:'Cartão'})),false)
  assert.equal(sameSaleSnapshot(original,saleSnapshot({...sale,total:2500})),false)
})
