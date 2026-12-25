// Builds the self-contained pages: node docs/slidelight/design/build.mjs
import fs from "node:fs";
const dir = new URL("./", import.meta.url), read = p => fs.readFileSync(new URL(p, dir), "utf8");
const b64 = p => fs.readFileSync(new URL(p, dir)).toString("base64");
const face = (name, p, more) => `@font-face{font-family:"${name}";src:url(data:font/woff2;base64,${b64(p)}) format("woff2");${more};font-display:block}`;
const ui = face("Schibsted Grotesk", "../../../apps/doclight/src/assets/schibsted-grotesk.woff2", "font-weight:400 900");
const deck = face("Archivo", "src/fonts/archivo.woff2", "font-weight:400 900;font-stretch:62% 100%");
const page = (title, css, js, body = "") => `<!DOCTYPE html>\n<html lang="es" data-theme="light">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1">\n<title>${title}</title>\n<style>\n${css}</style>\n</head>\n<body>${body}<script>\n${js}</script></body>\n</html>\n`;
for (const n of ["escena", "guion", "mural"]) fs.writeFileSync(new URL(`${n}.html`, dir), page("Slidelight", (read("src/core.css") + read(`src/${n}.css`)).replace("/*@@FACES@@*/", () => ui + deck), read("src/deck.js") + read("src/core.js") + read(`src/${n}.js`)));
if (fs.existsSync(new URL("src/index.html", dir))) fs.writeFileSync(new URL("index.html", dir), read("src/index.html").replace("/*@@FACES@@*/", () => ui).replace(/@@SHOT:([\w-]+)@@/g, (_, n) => `data:image/webp;base64,${b64(`shots/${n}.webp`)}`));
