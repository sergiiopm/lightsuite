/* Names, marks and colors proposed for the PDF app. Name, mark and color are chosen apart.
   Same system as packages/brand: paper strips 11 wide on a 64 grid, about 3 apart, one flat color,
   overlaps are cut and never shaded. `small` is for 24 px and below and sits on the 16 px grid. */
const BRAND = {
  names: [
    { id: "prooflight", name: "Prooflight", idea: "Proof es la prueba de imprenta, la versión que ya no cambia. También es una prueba, como un contrato firmado.",
      found: "Dos proyectos muy pequeños en GitHub que hacen otra cosa. Ninguna app en las tiendas. El dominio .com está en venta." },
    { id: "foliolight", name: "Foliolight", idea: "El folio de toda la vida. Es el único que se entiende igual en español y en inglés.",
      found: "Hay un proyecto en GitHub con ese nombre desde noviembre, y también es un visor de documentos. El dominio .com está cogido." },
    { id: "stamplight", name: "Stamplight", idea: "Stamp es el sello que se pone en un papel cuando está terminado.",
      found: "No he encontrado nada con ese nombre en GitHub ni en las tiendas. El dominio .com está cogido, sin web." },
  ],
  marks: [
    { id: "cinta", name: "Cinta", idea: "La hoja doblada de Doclight, abierta por abajo. Es la P de PDF y termina como un marcapáginas.",
      big: "M9 4H34.4L29.84 15H20V60L14.5 54.5 9 60ZM37 4 55 22V46H22.6V35H44V26.56L32.44 15Z",
      small: "M12 4H32L27.5 16H24V60L18 54 12 60ZM36 4 52 20V48H28V36H40V25L31 16Z" },
    { id: "pliego", name: "Pliego", idea: "Una hoja larga plegada en cuatro. Muchas páginas que son un solo documento.",
      big: "M4 6 15 15V60L4 51ZM19 15 30 6V51L19 60ZM34 6 45 15V60L34 51ZM49 15 60 6V51L49 60Z",
      small: "M0 6 12 15V60L0 51ZM16 15 28 6V51L16 60ZM32 6 44 15V60L32 51ZM48 15 60 6V51L48 60Z" },
    { id: "enlace", name: "Enlace", idea: "Dos hojas enganchadas. Cuenta que aquí los PDF se unen y se separan.",
      big: "M5.5 4H44.5V46H33.5V15H16.5V46H5.5ZM19.5 18H30.5V49H47.5V18H58.5V60H19.5Z",
      small: "M0 4H44V44H32V16H12V44H0ZM16 20H28V48H48V20H60V60H16Z" },
  ],
  /* `apart` is the smallest distance to the blue, green and orange of the suite, in OKLab x100, for normal
     sight and for the three kinds of color blindness together. More is better. */
  colors: [
    { id: "magenta", name: "Magenta", value: "#c2189b", apart: 10.2, idea: "El que mejor se distingue de los otros tres, también con daltonismo." },
    { id: "rojo", name: "Rojo", value: "#d01334", apart: 5.5, idea: "El color que todo el mundo asocia a un PDF. Queda cerca del naranja de Slidelight." },
    { id: "purpura", name: "Púrpura", value: "#a826d2", apart: 6.4, idea: "Tranquilo junto a los demás. Se acerca al azul de Doclight con daltonismo." },
  ],
  first: { name: "prooflight", mark: "cinta", color: "magenta" },
  siblings: [
    { id: "doclight", name: "Doclight", color: "#2456f5",
      big: "M9 4H34.4L29.84 15H20V49H44V29.16L55 24.6V60H9ZM37 4 55 22 44 26.56 32.44 15Z",
      small: "M12 4H32L27.5 16H24V48H40V29.5L52 24.5V60H12ZM36 4 52 20 40 25 31 16Z" },
    { id: "sheetlight", name: "Sheetlight", color: "#00965a",
      big: "M15.5 4H26.5V34.9H15.5ZM15.5 51.1H26.5V60H15.5ZM37.5 4H48.5V12.9H37.5ZM37.5 29.1H48.5V60H37.5ZM4 15.5H12.9V26.5H4ZM29.1 15.5H60V26.5H29.1ZM4 37.5H34.9V48.5H4ZM51.1 37.5H60V48.5H51.1Z",
      small: "M16 4H28V32H16ZM16 52H28V60H16ZM36 4H48V12H36ZM36 32H48V60H36ZM4 16H12V28H4ZM32 16H60V28H32ZM4 36H32V48H4ZM52 36H60V48H52Z" },
    { id: "slidelight", name: "Slidelight", color: "#f4511e",
      big: "M3 21.6H47.4V57H3ZM14 32.6V46H36.4V32.6ZM16.6 8H61V43.4H50V19H16.6Z",
      small: "M4 24H44V56H4ZM16 36V44H32V36ZM16 8H60V44H48V20H16Z" },
  ],
};
/* The choice comes in the address: ?nombre=foliolight&marca=pliego&color=rojo */
const brandChoice = (q = new URLSearchParams(location.search)) => {
  const pick = (list, key, first) => list.find(x => x.id === q.get(key)) || list.find(x => x.id === first);
  return { name: pick(BRAND.names, "nombre", BRAND.first.name), mark: pick(BRAND.marks, "marca", BRAND.first.mark), color: pick(BRAND.colors, "color", BRAND.first.color) };
};
const markSvg = (m, color, size) => `<svg viewBox="0 0 64 64" width="${size}" height="${size}" aria-hidden="true"><path fill="${color}" fill-rule="evenodd" d="${size <= 24 ? m.small : m.big}"/></svg>`;
