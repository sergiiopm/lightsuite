// Builds the self-contained pages: node docs/pdf/design/build.mjs
import fs from "node:fs";
const dir = new URL("./", import.meta.url), read = p => fs.readFileSync(new URL(p, dir), "utf8"), has = p => fs.existsSync(new URL(p, dir));
const b64 = p => fs.readFileSync(new URL(p, dir)).toString("base64");
const face = (name, p, more) => `@font-face{font-family:"${name}";src:url(data:font/woff2;base64,${b64(p)}) format("woff2");${more};font-display:block}`;
const faces = face("Schibsted Grotesk", "../../../apps/doclight/src/assets/schibsted-grotesk.woff2", "font-weight:400 900") + face("Archivo", "src/fonts/archivo.woff2", "font-weight:400 700;font-stretch:75% 100%")
  + face("Source Serif 4", "src/fonts/source-serif-4.woff2", "font-weight:400 700") + face("STIX Two Text", "src/fonts/stix-two-text.woff2", "font-weight:400 700");
const pics = `const PICS={${fs.readdirSync(new URL("src/pictures/", dir)).filter(f => f.endsWith(".jpg")).map(f => `${f.slice(0, -4)}:"data:image/jpeg;base64,${b64(`src/pictures/${f}`)}"`).join(",\n")}};\n`;
/* The documents live in a function of their own, so that their short names do not meet the ones of the interface. */
const paper = `const PAPER=(()=>{${["planos", "pliego", "contrato", "docs"].map(n => read(`src/${n}.js`)).join("\n")}})();\n`;
const page = (css, js) => `<!DOCTYPE html>\n<html lang="es" data-theme="light">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1">\n<title>PDF</title>\n<style>\n${css}</style>\n</head>\n<body><script>\n${js}</script></body>\n</html>\n`;
for (const n of ["pagina", "mesa", "receta"]) if (has(`src/${n}.js`)) {
  const html = page((read("src/core.css") + read("src/docs.css") + read(`src/${n}.css`)).replace("/*@@FACES@@*/", () => faces), pics + paper + read("src/marks.js") + read("src/ink.js") + read("src/core.js") + read(`src/${n}.js`));
  fs.writeFileSync(new URL(`${n}.html`, dir), html); const mb = Buffer.byteLength(html) / 1e6; console.log(n, mb.toFixed(2), "MB"); if (mb > 5) { console.error("over 5 MB"); process.exitCode = 1; }
}
/* The index carries a picture of each mockup, taken before by shoot.mjs, for the two widths and the two themes. */
if (has("src/index.html")) {
  const shot = (page, name, href, alt) => `<a class="shot" data-maqueta href="${href}">${["", "-oscuro"].map((t, i) => `<picture class="${"ld"[i]}"><source media="(max-width:1100px)" srcset="data:image/webp;base64,${b64(`shots/${page}-${name}-820${t}.webp`)}"><img src="data:image/webp;base64,${b64(`shots/${page}-${name}-1440${t}.webp`)}" alt="${alt}"></picture>`).join("")}</a>`;
  const html = read("src/index.html").replace("/*@@FACES@@*/", () => face("Schibsted Grotesk", "../../../apps/doclight/src/assets/schibsted-grotesk.woff2", "font-weight:400 900")).replace("/*@@CSS@@*/", () => read("src/index.css") + read("src/marca.css"))
    .replace("<!--@@MARCA@@-->", () => read("src/marca.html")).replace("/*@@JS@@*/", () => read("src/marks.js") + read("src/index.js") + read("src/marca.js")).replace(/@@SHOT (\w+) (\w+) \| (.+?) \| (.+?)@@/g, (_, ...a) => shot(...a));
  fs.writeFileSync(new URL("index.html", dir), html); console.log("index", (Buffer.byteLength(html) / 1e6).toFixed(2), "MB");
}
