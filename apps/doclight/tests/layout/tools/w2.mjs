import {readFileSync,readdirSync} from 'node:fs'
const T='../'
const {startSession}=await import(T+'browser.ts'),{compare}=await import(T+'word.ts')
const S=import.meta.dirname+'/json/',R=import.meta.dirname+'/../../../../../tests/docx-corpus/reference/'
const [,,only,n,m]=process.argv
const s=await startSession();let k=0
for(const f of readdirSync(S)){if(only?!f.startsWith(only):f.startsWith('60')||(k++%+n!==+m))continue
 const j=JSON.parse(readFileSync(S+f,'utf8')),ref=JSON.parse(readFileSync(R+f,'utf8'));const n0=s.errors.length
 const g=await s.page.evaluate(async([d,p])=>{await harness.open(d,p);harness.layout.flush();const L=harness.layout,v=harness.view,o=[];v.state.doc.descendants((n,pos,par)=>{if(!n.isTextblock)return;const page=L.pageAt(pos+1);let y=0;if(d.content.length<900)y=(L.toStage(v.coordsAtPos(pos+1).top)-L.tops[page-1])*.75;o.push({text:n.textContent,page,y,table:par.type.name==='tableCell'});return false});return{o,n:L.info.pageCount,a:L.audit().worst,w:L.info.warnings,t:harness.timings}},[j.body,j.parts])
 const c=compare(ref,g.o);console.log(f.slice(0,28).padEnd(29),'pages',ref.pages,g.n,ref.pages===g.n&&!c.wrong.length?'ok':'XX','matched',c.matched,'wrong',c.wrong.length,'drift',c.drift.toFixed(1),'audit',g.a.toFixed(2),c.wrong.slice(0,2).map(w=>`#${w.word.i} "${w.word.text.slice(0,15)}" ${w.word.page}@${w.word.y} got ${w.got.page}@${w.got.y.toFixed(1)}`).join(' | '),s.errors.slice(n0,n0+1).join('').slice(0,200),only?JSON.stringify(g.t):'')}
await s.close()
