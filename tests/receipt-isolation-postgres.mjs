import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {startDatabase} from './local-postgres.mjs'
const db=await startDatabase(55539,'full'),clients=[]
try {
  const a=randomUUID(),b=randomUUID(),saleA=randomUUID(),saleB=randomUUID(),cancelled=randomUUID()
  await db.client.query("insert into stores(id,slug,plan_id,is_active,admin_email) values($1,'qa-a','master',true,'a@example.test'),($2,'qa-b','master',true,'b@example.test')",[a,b])
  await db.client.query(await readFile(new URL('../supabase/migrations/20260906_store_staff.sql',import.meta.url),'utf8'))
  await db.client.query("insert into store_staff(store_id,email) values($1,'equipe@example.test')",[a])
  for(const name of ['20260926_financeiro.sql','20260926_troca_de_aparelho.sql']) await db.client.query(await readFile(new URL(`../supabase/migrations/${name}`,import.meta.url),'utf8'))
  await db.client.query("insert into sales(id,store_id,total,payment_method,status,items) values($1,$2,2600,'pix','aprovado','[{\"product_name\":\"Aparelho\",\"quantity\":1}]'),($3,$4,100,'pix','aprovado','[]'),($5,$2,100,'pix','cancelado','[]')",[saleA,a,saleB,b,cancelled])
  await db.client.query(await readFile(new URL('../supabase/migrations/20261211011200_sale_receipts.sql',import.meta.url),'utf8'))
  const snapshot=(await db.client.query("select jsonb_build_object('items',items,'total',total,'payment_method',payment_method,'payment_type',payment_type,'trade_in_value',coalesce(trade_in_value,0),'trade_in_device',trade_in_device,'customer_name',customer_name) as v from sales where id=$1",[saleA])).rows[0].v
  async function identity(email,role='authenticated') {const c=await db.connect();clients.push(c);await c.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify(email?{sub:randomUUID(),email,role}:{role})]);await c.query(`set role ${role}`);return c}
  const owner=await identity('a@example.test'),other=await identity('b@example.test'),staff=await identity('equipe@example.test'),anon=await identity(null,'anon')
  const id=randomUUID(),doc={customerName:'Cliente QA',imei:'123456789012345',warrantyTerms:'Condições informadas pela loja',amount:2600,itemDescription:'Aparelho (1x)'}
  await owner.query('insert into sale_receipts(id,store_id,sale_id,document,sale_snapshot) values($1,$2,$3,$4,$5)',[id,a,saleA,doc,snapshot])
  await staff.query('insert into sale_receipts(id,store_id,sale_id,document,sale_snapshot) values($1,$2,$3,$4,$5)',[randomUUID(),a,saleA,doc,snapshot])
  assert.equal((await owner.query('select * from sale_receipts where id=$1',[id])).rows[0].document.imei,doc.imei)
  assert.equal((await other.query('select * from sale_receipts where id=$1',[id])).rowCount,0)
  await assert.rejects(anon.query('select * from sale_receipts'),/permission denied/)
  await assert.rejects(owner.query('insert into sale_receipts(id,store_id,sale_id,document) values($1,$2,$3,$4)',[randomUUID(),a,saleB,doc]),/indisponível|row-level security/)
  await assert.rejects(owner.query('insert into sale_receipts(id,store_id,sale_id,document) values($1,$2,$3,$4)',[randomUUID(),a,cancelled,doc]),/indisponível|row-level security/)
  await assert.rejects(owner.query('insert into sale_receipts(id,store_id,sale_id,document,sale_snapshot) values($1,$2,$3,$4,$5)',[randomUUID(),a,saleA,{...doc,amount:1},snapshot]),/Dados da venda mudaram/)
  await db.client.query("update sales set payment_method='dinheiro' where id=$1",[saleA])
  await assert.rejects(owner.query('insert into sale_receipts(id,store_id,sale_id,document,sale_snapshot) values($1,$2,$3,$4,$5)',[randomUUID(),a,saleA,doc,snapshot]),/Dados da venda mudaram/)
  await assert.rejects(db.client.query('delete from sales where id=$1',[saleA]),/foreign key/)
  await db.client.query("update stores set plan_id='vitrine' where id=$1",[a])
  await assert.rejects(owner.query('insert into sale_receipts(id,store_id,sale_id,document) values($1,$2,$3,$4)',[randomUUID(),a,null,doc]),/plano/)
  await assert.rejects(owner.query('update sale_receipts set document=$2 where id=$1',[id,{}]),/permission denied/)
  assert.equal((await db.client.query('select status,total from sales where id=$1',[saleA])).rows[0].status,'aprovado')
  console.log('PASS comprovante isolado por loja, venda cancelada e dados imutáveis')
} finally {for(const c of clients)await c.end();await db.stop()}
