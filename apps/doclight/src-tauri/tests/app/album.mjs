/** Documents full of photographs, for the tests that look at time and memory. */
import { open, zip } from "./document.mjs";

/** A document with each of these JPEG files in a paragraph, two in each page. */
export function album(pictures) {
  const type = (name) => `http://schemas.openxmlformats.org/officeDocument/2006/relationships/${name}`;
  const relations = (items) => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.join("")}</Relationships>`;
  const size = 'cx="5400000" cy="4050000"';
  const paragraph = (_, index) => `<w:p><w:r><w:drawing><wp:inline><wp:extent ${size}/><wp:docPr id="${index + 1}" name="p"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic><pic:nvPicPr><pic:cNvPr id="${index + 1}" name="p"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="r${index}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${size}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
  return zip({
    "[Content_Types].xml": '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    "_rels/.rels": relations([`<Relationship Id="d" Type="${type("officeDocument")}" Target="word/document.xml"/>`]),
    "word/_rels/document.xml.rels": relations(pictures.map((_, index) => `<Relationship Id="r${index}" Type="${type("image")}" Target="media/p${index}.jpg"/>`)),
    "word/document.xml": '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
      'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
      `<w:body>${pictures.map(paragraph).join("")}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1000" w:right="1000" w:bottom="1000" w:left="1000" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    ...Object.fromEntries(pictures.map((bytes, index) => [`word/media/p${index}.jpg`, bytes])),
  });
}

/** Photographs of 12 megapixels, with grain so that they take what a real one does. */
export async function photographs(count) {
  const t = await open();
  const made = await t.page.evaluate(async () => {
    const canvas = new OffscreenCanvas(4000, 3000);
    const pen = canvas.getContext("2d");
    const grain = new ImageData(500, 500);
    for (let index = 0; index < grain.data.length; index += 1) grain.data[index] = index % 4 === 3 ? 255 : 90 + Math.random() * 70;
    for (let x = 0; x < 4000; x += 500) for (let y = 0; y < 3000; y += 500) pen.putImageData(grain, x, y);
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg", quality: 0.7 })).arrayBuffer());
    let text = "";
    for (let index = 0; index < bytes.length; index += 8192) text += String.fromCharCode(...bytes.subarray(index, index + 8192));
    return btoa(text);
  });
  await t.stop();
  await t.at.clean();
  const jpeg = Buffer.from(made, "base64");
  // Another file each time: a comment with its number after the first mark.
  return Array.from({ length: count }, (_, index) => Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff, 0xfe, 0, 4, index >> 8, index & 255]), jpeg.subarray(2)]));
}
