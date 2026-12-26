/** Pictures of the real window, on a hidden desktop: `node tests/app/looks.mjs <folder>`. Not a test. */
import path from "node:path";
import { place } from "./harness.mjs";

const at = await place();
await at.install("Doclight", "1.0.0-beta.6");
await at.install("Sheetlight");
await at.documents("Doclight", [["C:\\Pruebas\\Propuesta de colaboración con el Ayuntamiento, versión 3.docx", 4], ["C:\\Pruebas\\Notas de la reunión.md", 200]]);
await at.documents("Sheetlight", [["C:\\Pruebas\\Cuentas\\Presupuesto 2027.xlsx", 52]]);
const t = await at.start();
t.page.on("console", (message) => console.log(message.text()));
for (const colorScheme of ["light", "dark"]) {
  await t.page.emulateMedia({ colorScheme });
  await t.page.waitForTimeout(200);
  await t.page.screenshot({ path: path.join(process.argv[2], `real ${colorScheme}.png`) });
}
console.log(await t.page.locator(".app-mark").evaluateAll((all) => all.every((one) => one.naturalWidth > 0)), await t.ask("window"));
await t.stop();
await at.clean();
