import {useState} from 'react'
const example={id:'sale-test',status:'aprovado',created_at:'2026-12-11T12:00:00Z',items:[{product_id:'device-test',product_name:'iPhone 14 Plus 128 GB',quantity:1,unit_price:2600}],total:2600,payment_method:'pix',payment_type:'avista',customer_name:'Cliente Exemplo'}
export const useAdminStore=()=>({storeId:'store-test',_loaded:true,_error:null})
export const useStoreConfig=()=>({store_name:'Loja Exemplo',whatsapp:'98999999999',phone:'',address:'',logo_url:''})
export const useSales=()=>useState([example])
