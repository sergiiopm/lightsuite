import {readFileSync,readdirSync} from 'node:fs'
const {startSession}=await import('../browser.ts')
const S=import.meta.dirname+'/json/',R=import.meta.dirname+'/../../../../../tests/docx-corpus/reference/'
const s=await startSession();const only=process.argv[2],css=process.argv[3]??''
if(css)await s.page.addStyleTag({content:css});let T=0,B=0
for(const f of readdirSync(S)){if(f.startsWith('60')||only&&!f.startsWith(only))continue
 const j=JSON.parse(readFileSync(S+f,'utf8')),ref=JSON.parse(readFileSync(R+f,'utf8'))
 const got=await s.page.evaluate(async([d,p])=>{await harness.open(d,p);harness.layout.flush();const o=[];const v=harness.view;v.state.doc.descendants((n,pos)=>{if(!n.isTextblock)return;const el=v.nodeDOM(pos);const r=document.createRange();r.selectNodeContents(el);const ys=[];for(const q of r.getClientRects())if(q.width>0&&!ys.some(y=>Math.abs(y-q.bottom)<7))ys.push(q.bottom);const cs=getComputedStyle(el);o.push({text:n.textContent,n:ys.length,j:cs.textAlign,f:cs.fontFamily.slice(0,20)+cs.fontSize,w:el.clientWidth});return false});return o},[j.body,j.parts])
 let k=0,bad=[],t=0;for(const r of ref.paragraphs){const h=r.text.trim().slice(0,12);if(!h||!r.lines)continue;let q=k;while(q<got.length&&!got[q].text.trim().startsWith(h))q++;if(q>=got.length)continue;k=q+1;t++;if(got[q].n!==(r.lines.length??r.lines))bad.push(`#${r.i} w${r.lines.length??r.lines} g${got[q].n} ${got[q].j} ${got[q].f}`)}
 T+=t;B+=bad.length;if(bad.length)console.log(f,t,bad.length,bad.slice(0,8).join(' | '))}
console.log('total',T,'bad',B);await s.close()
