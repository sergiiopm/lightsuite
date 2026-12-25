/* The three documents. `kb` is what the page would weigh in the real file. The scans of the file would have 300 dpi;
   the ones inside this page are lighter, so that the mockup stays under 5 MB. */
const KB = [1.9, 2.1, 4.3, 3.9, 1.9, 3.6, 3.1, 2.4, 1.9, 3.0, 2.2, 1.5];
const ANEXO = KB.map((mb, i) => ({ kb: mb * 1000, w: 794, h: 1123, html: `<div class="sc"><img data-pic="a${i + 1}" alt="Página escaneada ${i + 1}"></div>` }));
return {
  pliego: { name: "Pliego del mercado de Abastos", pages: PLIEGO, seal: "Ayuntamiento de Villaluz" },
  anexo: { name: "Anexo fotográfico", pages: ANEXO },
  contrato: { name: "Contrato de obra", pages: CONTRATO },
};
