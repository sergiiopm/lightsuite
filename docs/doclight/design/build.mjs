// Embeds the font and marks.js into the two mockup pages: node docs/doclight/design/build.mjs
import fs from "node:fs";
const dir = new URL("./", import.meta.url);
const font = fs.readFileSync(new URL("../../../apps/doclight/src/assets/schibsted-grotesk.woff2", dir)).toString("base64");
const face = `@font-face{font-family:"Schibsted Grotesk";src:url(data:font/woff2;base64,${font}) format("woff2");font-weight:400 900;font-display:block}`;
const marks = fs.readFileSync(new URL("marks.js", dir), "utf8");
for (const name of ["mockup", "marca"]) {
  const source = fs.readFileSync(new URL(`${name}.src.html`, dir), "utf8");
  fs.writeFileSync(new URL(`${name}.html`, dir), source.replace("/*@@FACES@@*/", () => face).replace("/*@@MARKS@@*/", () => marks));
}
