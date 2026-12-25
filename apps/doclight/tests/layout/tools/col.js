const parts=c.plainParts();const one={...parts.sections.final};
parts.sections={a:{...one,id:'a'},b:{...one,id:'b',type:'continuous',columns:{count:2,space:708,separator:true}},final:{...one,type:'continuous'}};
const para=(n,extra)=>c.p('P'+n+' '+'some words that wrap over lines '.repeat(9),extra);
await h.open(c.doc(c.p('Intro one'),c.p('Intro end',{sectionId:'a'}),...Array.from({length:21},(_,i)=>para(i)),para('end',{sectionId:'b'}),c.p('After columns'),...c.lines(20)),parts);
return {a:h.layout.audit(),n:h.layout.info.pageCount,x:0}
