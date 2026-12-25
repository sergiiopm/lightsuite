const rnd=c.random(+(SEED));const parts=c.plainParts();const base=c.report(14);Object.assign(parts,{footnotes:base.parts.footnotes,stories:base.parts.stories});
parts.sections.final={...base.parts.sections.final};parts.sections.s1={...base.parts.sections.final,id:'s1'};
if(SEED%2){parts.sections.s1.columns={count:2,space:708,separator:false};parts.sections.final.type='continuous'}
const d=base.doc;d.content[80].type==='paragraph'&&(d.content[80].attrs.sectionId='s1');
d.content.splice(30,0,c.p([c.text('x '.repeat(200)),{type:'pageBreak'},c.text('y '.repeat(300))]),c.table(Array.from({length:12},(_,i)=>c.row([c.cell(c.lines(1+Math.floor(rnd()*14))),c.cell([c.p('word '.repeat(rnd()*150|0))])],{cantSplit:rnd()<.2,header:i==0})),2));
await h.open(d,parts);const L=h.layout;const bad=[];let worst=0;
const S=h.view.state.schema;
for(let k=0;k<45&&bad.length<3;k++){const doc=h.view.state.doc;const i=Math.floor(rnd()*doc.childCount);let pos=0;for(let j=0;j<i;j++)pos+=doc.child(j).nodeSize;const n=doc.child(i);let tr=h.view.state.tr;const op=rnd();let name;
 if(n.isTextblock&&op<.35){name='type';tr.insertText('some more text to insert '.repeat(1+rnd()*8|0),pos+1)}
 else if(n.isTextblock&&op<.5&&n.content.size>4){name='split';tr.split(pos+1+(rnd()*n.content.size|0))}
 else if(op<.7&&i<doc.childCount-3){name='delete';const m=1+(rnd()*2|0);let end=pos;for(let j=0;j<m;j++)end+=doc.child(i+j).nodeSize;tr.delete(pos,end)}
 else if(op<.8){name='undo';h.undo();tr=null}
 else if(n.type.name==='table'){name='cell';let p=-1;n.descendants((x,r)=>{if(x.isText&&p<0&&rnd()<.2)p=pos+1+r});if(p>0)tr.insertText('cell text '.repeat(1+rnd()*20|0),p)}
 else if(n.isTextblock){name='attrs';tr.setNodeMarkup(pos,null,{...n.attrs,keepNext:rnd()<.5,spaceBefore:rnd()<.5?240:null,pageBreakBefore:rnd()<.15})}
 if(tr)h.view.dispatch(tr);await null;await null;await null;await new Promise(r=>setTimeout(r,0));L.flush();
 const a=L.audit();const inc=L.signature();worst=Math.max(worst,a.worst);
 L.invalidate();L.flush();const full=L.signature();const b=L.audit();
 const at=full.findIndex((x,j)=>x!==inc[j]);if(at>=0||full.length!==inc.length||a.worst>.6||b.worst>.6)bad.push({k,name,i,a,b,at,inc:inc[at]?.slice(0,400),full:full[at]?.slice(0,400)})}
return {bad,worst,pages:L.info.pageCount}
