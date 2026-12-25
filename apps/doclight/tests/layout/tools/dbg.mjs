import {readFileSync} from 'node:fs'
const {startSession}=await import('../browser.ts')
const s=await startSession();const [,,f,a,b]=process.argv
const j=JSON.parse(readFileSync(import.meta.dirname+'/json/'+f+'.json','utf8'))
console.log(await s.page.evaluate(async([d,p,a,b])=>{await harness.open(d,p);harness.layout.flush();const L=harness.layout;const t=[];L.pages.forEach((pg,i)=>pg.placed.forEach(q=>{const x=q.box;if(x.index>=a&&x.index<=b)t.push(`p${i+1} #${x.index} ${x.kind} y${(q.y*.75).toFixed(1)}-${(q.bottom*.75).toFixed(1)} fit${(x.fit*.75).toFixed(2)} lead${(x.fitLead*.75).toFixed(1)} before${x.before} after${x.after} kn${x.keepNext} kl${x.keepLines} w${x.widow} sec${x.sectionEnd} notes${x.notes.length} n${x.kind==='text'?x.lines().length:x.rows?.length} u${x.uniform} "${x.node.textContent.slice(0,25)}" lim${(pg.bodyBottom*.75).toFixed(1)}`)}));return t.join('\n')},[j.body,j.parts,+a,+b]))
await s.page.evaluate(n=>{harness.layout.scrollToPage(n)},+(process.argv[5]??1));await s.page.waitForTimeout(150);await s.page.screenshot({path:import.meta.dirname+'/dbg.png'})
await s.close()
