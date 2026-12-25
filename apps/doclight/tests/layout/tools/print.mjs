import {tmpdir} from 'node:os';import {execFileSync} from 'node:child_process';import {writeFileSync} from 'node:fs'
const {startSession}=await import('../browser.ts')
const S=tmpdir()+'/'
const s=await startSession();const p=s.page
try{const starts=await p.evaluate(async()=>{const c=harness.content;const r=c.report(20);await harness.open(r.doc,r.parts);void harness.print();return harness.starts()})
await p.waitForFunction(()=>document.documentElement.dataset.print==='ready')
const t=Date.now();const pdf=await p.pdf({preferCSSPageSize:true,printBackground:true});writeFileSync(S+'out.pdf',pdf);console.log('pdf ms',Date.now()-t,pdf.length)
const txt=execFileSync('C:/Program Files/Git/mingw64/bin/pdftotext.exe',['-layout',S+'out.pdf','-']).toString().split('\f').slice(0,-1)
console.log(starts.length,txt.length);txt.forEach((t,i)=>{const l=t.split('\n').map(x=>x.trim()).filter(Boolean);console.log(i+1,'|',l[0],'|',l[1]?.slice(0,40),'|',starts[i],'|',l.at(-1))})
}finally{console.log(s.errors.slice(0,3).join('\n'));await s.close()}
