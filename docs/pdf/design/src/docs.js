/* The three documents. `kb` is what the page weighs in the real file, measured by make/paper.py: the scans at 300 dpi and quality 85, with 20 KB for the
   rest of the page. Page 3 carries that same picture. The others carry a lighter one, so that the mockup stays under 5 MB. */
const KB = [731, 844, 951, 766, 783, 763, 863, 1042, 794, 786, 774, 778];
const ANEXO = KB.map((kb, i) => ({ kb: kb + 20, w: 794, h: 1123, html: `<div class="sc"><img data-pic="a${i + 1}" alt="Página escaneada ${i + 1}"></div>` }));
return {
  pliego: { name: "Pliego del mercado de Abastos", pages: PLIEGO, seal: "Ayuntamiento de Villaluz" },
  anexo: { name: "Anexo fotográfico", pages: ANEXO },
  contrato: { name: "Contrato de obra", pages: CONTRATO },
};
