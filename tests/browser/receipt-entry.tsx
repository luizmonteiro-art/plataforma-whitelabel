import React from 'react'
import {createRoot} from 'react-dom/client'
import ReceiptPage from '../../src/app/admin/(dashboard)/comprovantes/page'
createRoot(document.getElementById('root')!).render(<><aside style={{background:'#3d3000',color:'white',padding:12}}>Teste local com dados fictícios</aside><main style={{padding:16}}><ReceiptPage/></main></>)
