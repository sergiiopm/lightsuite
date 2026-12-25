import {readFileSync} from 'node:fs'
const T='../'
const {startSession}=await import(T+'browser.ts')
const s=await startSession();const j=JSON.parse(readFileSync(import.meta.dirname+'/json/60-300-pages-en.json','utf8')),ref=JSON.parse(readFileSync(import.meta.dirname+'/../../../../../tests/docx-corpus/reference/60-300-pages-en.json','utf8'))
const g=await s.page.evaluate(async([d,p])=>{await harness.open(d,p);harness.layout.flush();const L=harness.layout,v=harness.view;
 const starts=L.pages.map((pg,i)=>{const q=pg.placed[0];const st=pg.start;return [i+1,q?.box.index,q?.box.node.textContent.slice(0,20),st.pending?1:0]});const dump=pn=>L.pages[pn-1].placed.map(q=>`#${q.box.index} ${q.box.kind} ${(q.y*.75).toFixed(1)}-${(q.bottom*.75).toFixed(1)} n${q.box.lines?.().length} ${q.box.notes} "${q.box.node.textContent.slice(0,16)}"`).concat(JSON.stringify(L.pages[pn-1].notes));
 return{starts,audit:L.audit(),d:[55,56,57].map(dump)}},[j.body,j.parts])
console.log(JSON.stringify(g.audit).slice(0,600));console.log(JSON.stringify(g.d,null,0).replaceAll('","','\n'))
const first={};for(const r of ref.paragraphs)first[r.page]??=r
for(let p=50;p<62;p++)console.log(p,ref.breaks.find(b=>b.page===p),first[p]?.i,first[p]?.text,'| mine',g.starts[p-1].slice(1).join(' '))
await s.close()
