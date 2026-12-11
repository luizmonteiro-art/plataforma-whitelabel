import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import postcss from 'postcss'
import tailwind from '@tailwindcss/postcss'
const root=fileURLToPath(new URL('../',import.meta.url)), port=3037
const output=await build({entryPoints:[path.join(root,'tests/browser/receipt-entry.tsx')],bundle:true,write:false,outdir:path.join(root,'.qa-receipt'),format:'esm',jsx:'automatic',define:{'process.env.NODE_ENV':'"development"'},alias:{'@/contexts/AdminStore':path.join(root,'tests/browser/receipt-context.ts'),'@/lib/db':path.join(root,'tests/browser/receipt-db.ts'),'next/navigation':path.join(root,'tests/browser/receipt-navigation.ts')},absWorkingDir:root,loader:{'.css':'css'}})
const generated=await postcss([tailwind({base:root})]).process(await readFile(path.join(root,'src/app/globals.css'),'utf8'),{from:path.join(root,'src/app/globals.css')})
const js=output.outputFiles.find(f=>f.path.endsWith('.js')).text, css=generated.css+'\n'+output.outputFiles.filter(f=>f.path.endsWith('.css')).map(f=>f.text).join('\n')
const server=createServer((req,res)=>{
 if(req.url==='/app.js'){res.writeHead(200,{'Content-Type':'application/javascript'});return res.end(js)}
 if(req.url==='/app.css'){res.writeHead(200,{'Content-Type':'text/css'});return res.end(css)}
 res.writeHead(200,{'Content-Type':'text/html'});res.end('<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Comprovante — teste isolado</title><link rel="stylesheet" href="/app.css"><div id="root"></div><script type="module" src="/app.js"></script></html>')
})
server.listen(port,'127.0.0.1',()=>console.log(`Teste isolado http://127.0.0.1:${port}/`))
process.stdin.setEncoding('utf8');process.stdin.on('data',s=>{if(s.trim()==='stop')server.close(()=>process.exit(0))})
