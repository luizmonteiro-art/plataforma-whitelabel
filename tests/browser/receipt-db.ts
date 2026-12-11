import {saleSnapshot,type ReceiptDocument,type SaleReceipt} from '../../src/lib/receipt'
const key='qa-receipts'
export async function getSaleReceipts(){return JSON.parse(localStorage.getItem(key)||'[]') as SaleReceipt[]}
export async function getProductImeis(){return {'device-test':'123456789012345'}}
export async function getSales(){return [{id:'sale-test',status:'aprovado',items:[{product_id:'device-test',product_name:'iPhone 14 Plus 128 GB',quantity:1,unit_price:2600}],total:2600,payment_method:'pix',payment_type:'avista',customer_name:'Cliente Exemplo'}]}
export async function createSaleReceipt(storeId:string,id:string,saleId:string|null,document:ReceiptDocument){
  const rows=await getSaleReceipts(),old=rows.find(r=>r.id===id)
  if(old)return old
  const sale=(await getSales()).find(s=>s.id===saleId)
  const row={id,store_id:storeId,sale_id:saleId,document,sale_snapshot:sale?saleSnapshot(sale):null,created_at:new Date().toISOString()}
  localStorage.setItem(key,JSON.stringify([row,...rows]));return row
}
