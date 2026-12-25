const r=c.report(230);await h.open(r.doc,r.parts);h.layout.flush();const L=h.layout;const a=L.audit();
// error along the document
const out=[];for(let i=0;i<L.boxes.length;i+=250){const b=L.boxes[i];const el=L.elementOf(b);const pg=L.pagesOf(i)[0];const pl=L.pages[pg].placed.find(p=>p.box===b);out.push([i,pg+1,+((el.getBoundingClientRect().top-h.view.dom.getBoundingClientRect().top)-(L.tops[pg]+pl.y)).toFixed(3)])}return {a,out}
