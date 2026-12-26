/** What moves and what sounds while presenting: clicks, videos and sounds. `--keep <folder>` leaves the deck, for PowerPoint. */
import assert from "node:assert/strict";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { decks, hands, pack, parts, place, run, screen, until } from "./harness.mjs";

const option = async (name) => {
  const at = process.argv.indexOf(name);
  if (at < 0) return null;
  const folder = path.resolve(process.argv[at + 1]);
  await mkdir(folder, { recursive: true });
  return folder;
};
const shots = await option("--shots");
const keep = await option("--keep");
const p = await place();

// ---------------------------------------------------------------- the deck, as PowerPoint writes it

const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const target = (id, more = "") => `<p:tgtEl><p:spTgt spid="${id}">${more}</p:spTgt></p:tgtEl>`;
let time = 100;
/** One effect in its three times. `starts`: "click" or "alone". */
const effect = (starts, inside, { wait = 0, preset = "" } = {}) => `<p:par><p:cTn id="${++time}" fill="hold"><p:stCondLst><p:cond delay="indefinite"/>${starts === "alone" ? '<p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond>' : ""}</p:stCondLst><p:childTnLst><p:par><p:cTn id="${++time}" fill="hold"><p:stCondLst><p:cond delay="${wait}"/></p:stCondLst><p:childTnLst><p:par><p:cTn id="${++time}" ${preset} fill="hold" nodeType="${starts === "click" ? "clickEffect" : "afterEffect"}"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>${inside()}</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>`;
const seen = (id, way, filter) => () => `<p:set><p:cBhvr><p:cTn id="${++time}" dur="1" fill="hold"><p:stCondLst><p:cond delay="${way === "in" ? 0 : 499}"/></p:stCondLst></p:cTn>${target(id)}<p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="${way === "in" ? "visible" : "hidden"}"/></p:to></p:set><p:animEffect transition="${way}" filter="${filter}"><p:cBhvr><p:cTn id="${++time}" dur="500"/>${target(id)}</p:cBhvr></p:animEffect>`;
const playFrom = (id) => () => `<p:cmd type="call" cmd="playFrom(0.0)"><p:cBhvr><p:cTn id="${++time}" dur="1000" fill="hold"/>${target(id)}</p:cBhvr></p:cmd>`;
const node = (id, { kind = "video", vol = 80000, mute = false, loop = false, hides = false } = {}) => `<p:${kind}><p:cMediaNode vol="${vol}"${mute ? ' mute="1"' : ""}${hides ? ' showWhenStopped="0"' : ""}><p:cTn id="${++time}"${loop ? ' repeatCount="indefinite"' : ""} fill="hold" display="0"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst></p:cTn>${target(id)}</p:cMediaNode></p:${kind}>`;
const timing = (main, nodes = "") => `<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>${main && `<p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>${main}</p:childTnLst></p:cTn><p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst><p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq>`}${nodes}</p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>`;
const film = (id, name, x, trim = "", kind = "video") => `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="${name}"><a:hlinkClick r:id="" action="ppaction://media"/></p:cNvPr><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr><a:${kind}File r:link="rIdL${id}"/>${trim === null ? "" : `<p:extLst><p:ext uri="{DAA4B4D4-6D71-4841-9C94-3DE7FCFB9230}"><p14:media xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" r:embed="rIdM${id}">${trim}</p14:media></p:ext></p:extLst>`}</p:nvPr></p:nvPicPr><p:blipFill><a:blip r:embed="rIdP"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="${x}" y="3300000"/><a:ext cx="3200000" cy="1800000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
const rel = (id, kind, to, out = false) => `<Relationship Id="${id}" Type="${kind === "media" ? "http://schemas.microsoft.com/office/2007/relationships/media" : `${REL}/${kind}`}" Target="${to}"${out ? ' TargetMode="External"' : ""}/>`;

const media = new Map(await parts(path.join(decks, "06-media.pptx")));
const made = new Map(await parts(path.join(decks, "07-motion.pptx")));
const slide = (number, { shapes = "", play = "", rels = "" }) => {
  const name = `ppt/slides/slide${number}.xml`;
  let xml = made.get(name).replace(/<mc:AlternateContent[^>]*>\s*<mc:Choice[^>]*>\s*<p:transition.*?<\/mc:AlternateContent>/s, "").replace(/<p:transition.*?(<\/p:transition>|\/>)/s, "").replace(/<p:timing>.*<\/p:timing>/s, "");
  xml = xml.replace(' show="0"', "").replace("</p:spTree>", `${shapes}</p:spTree>`).replace(/<\/p:clrMapOvr>/, `</p:clrMapOvr>${play}`);
  made.set(name, xml);
  const relations = `ppt/slides/_rels/slide${number}.xml.rels`;
  made.set(relations, made.get(relations).replace("</Relationships>", `${rels}${rel("rIdP", "image", "../media/poster.png")}</Relationships>`));
};
made.set("ppt/media/poster.png", media.get("ppt/media/image1.png"));
made.set("ppt/media/clip.mp4", media.get("ppt/media/media1.mp4"));
made.set("ppt/media/tone.wav", media.get("ppt/media/media2.wav"));
made.set("ppt/media/old.wmv", "not a film");
made.set("ppt/media/broken.mp4", "neither");
made.set("[Content_Types].xml", made.get("[Content_Types].xml").replace(/<Default Extension="(png|mp4|wav|wmv)"[^>]*>/g, "").replace(/(<Types[^>]*>)/, '$1<Default Extension="png" ContentType="image/png"/><Default Extension="mp4" ContentType="video/mp4"/><Default Extension="wav" ContentType="audio/x-wav"/><Default Extension="wmv" ContentType="video/x-ms-wmv"/>'));
const both = (id, file, kind = "video") => rel(`rIdL${id}`, kind, `../media/${file}`) + rel(`rIdM${id}`, "media", `../media/${file}`);
// The second: a shape comes by itself, a click plays the film without its first third, another takes the shape away.
slide(2, {
  shapes: film(90, "Clip", 600000, '<p14:trim st="300" end="200"/>') + film(91, "Tone", 4400000, "", "audio"),
  play: timing(effect("alone", seen(4, "in", "wipe(left)"), { preset: 'presetID="22" presetClass="entr" presetSubtype="8"' }) + effect("click", playFrom(90), { preset: 'presetID="1" presetClass="mediacall" presetSubtype="0"' }) + effect("click", seen(4, "out", "fade"), { preset: 'presetID="10" presetClass="exit" presetSubtype="0"' }), node(90, { vol: 30000 }) + node(91, { kind: "audio" })),
  rels: both(90, "clip.mp4") + both(91, "tone.wav", "audio"),
});
// The third begins as it comes, muted and again and again.
slide(3, { shapes: film(92, "Loop", 600000), play: timing(effect("alone", playFrom(92), { preset: 'presetID="1" presetClass="mediacall" presetSubtype="0"' }), node(92, { mute: true, loop: true })), rels: both(92, "clip.mp4") });
slide(4, {
  shapes: film(93, "Old", 600000) + film(94, "Broken", 4400000),
  play: timing("", node(93) + node(94)), rels: both(93, "old.wmv") + both(94, "broken.mp4"),
});
slide(5, {
  shapes: film(95, "Beside", 600000, null) + film(96, "Gone", 4400000, null) + film(97, "Far", 8200000, null),
  play: timing("", node(95) + node(96) + node(97)),
  rels: rel("rIdL95", "video", "beside.mp4", true) + rel("rIdL96", "video", "gone.mp4", true) + rel("rIdL97", "video", "file://nowhere.invalid/share/far.mp4", true),
});
const deck = p.file("obra.pptx");
await pack(deck, [...made]);
await writeFile(p.file("beside.mp4"), Buffer.from(media.get("ppt/media/media1.mp4"), "latin1"));
if (keep) await copyFile(deck, path.join(keep, "play.pptx"));

// ---------------------------------------------------------------- the tests

const t = hands(await p.start([deck]));
await t.page.waitForSelector(".live .slide");
await t.page.setViewportSize({ width: 1440, height: 900 });
const at = (number) => t.page.waitForSelector(`.present[data-view][data-at="${number}"]`, { timeout: 5000 }).catch(async () => assert.fail(`not at ${number} but ${await t.page.evaluate(() => document.querySelector(".present")?.cloneNode().outerHTML ?? document.body.innerText)}`));
const audience = () => t.page.context().pages().find((page) => page.url().includes("show.html"));
/** Paragraphs and shapes that are on the slide, as the eye has them. */
const paras = (page, host = ".scene > .slide:last-child") => page.evaluate((selector) => [...(document.querySelector(selector)?.shadowRoot.querySelectorAll('.s[data-id="3"] .p') ?? [])].map((one) => (getComputedStyle(one).visibility === "hidden" ? "-" : one.style.opacity ? "~" : "+")).join(""), host);
const parasAre = (want, page = t.page, host) => until(async () => (await paras(page, host)) === want, `not ${want}`).catch(async (error) => { throw new Error(`${error.message} but ${await paras(page, host)}`); });
const shape = (id, page = t.page) => page.evaluate((id) => { const one = document.querySelector(".scene > .slide:last-child")?.shadowRoot.querySelector(`.s[data-id="${id}"]`); return one && getComputedStyle(one).visibility; }, id);
const filmOf = (id, page = t.page) => page.evaluate((id) => {
  const one = document.querySelector(".scene > .slide:last-child")?.shadowRoot.querySelector(`.s[data-id="${id}"] :is(video, audio)`);
  return one && { plays: !one.paused, at: one.currentTime, volume: one.volume, muted: one.muted, seen: getComputedStyle(one).visibility === "visible", box: [one, one.parentElement].map((node) => { const { x, y, width, height } = node.getBoundingClientRect(); return [x, y, width, height].map(Math.round).join(); }) };
}, id);
const press = (id, page = t.page) => page.evaluate((id) => { const { x, y, width, height } = document.querySelector(".scene > .slide:last-child").shadowRoot.querySelector(`.s[data-id="${id}"]`).getBoundingClientRect(); return [x + width / 2, y + height / 2]; }, id).then(([x, y]) => page.mouse.click(x, y));
const leave = async () => { await t.press("Escape"); await t.page.waitForSelector(".present", { state: "detached" }); };
/** Every film that played, with how far. Played, it is over before anybody can ask. */
const watch = (page) => page.evaluate(() => {
  const real = HTMLMediaElement.prototype.play;
  if (window.played) return void (window.played.length = 0);
  window.played = [];
  HTMLMediaElement.prototype.play = function () {
    window.played.push([this.closest(".s").dataset.id, Math.round(this.currentTime * 10) / 10]);
    this.playbackRate = 0.25;
    return real.call(this);
  };
});
const played = (page = t.page) => page.evaluate(() => window.played.map(([id, from]) => `${id}@${from}`).join());

const failed = await run("play", {
  async "what does not play is said when the deck opens, with its slide"() {
    const said = () => t.page.evaluate(() => [...document.querySelectorAll(".notice")].map((one) => one.innerText).join("\n"));
    await until(async () => /formato/.test(await said()), "nothing said", 20);
    const text = await said();
    assert.match(text, /La diapositiva 4 tiene un vídeo o un sonido en un formato que aquí no se reproduce/);
    assert.match(text, /La diapositiva 5 enlaza un vídeo o un sonido que no está en su sitio/);
    assert.match(text, /La diapositiva 5 enlaza un vídeo o un sonido de la red o de internet, y no se abre/);
    // Of the first, its emphasis, and of the last its transition. The rest is played.
    assert.match(text, /2 diapositivas tienen animaciones/);
    if (shots) await t.page.screenshot({ path: path.join(shots, "reel-aviso.png") });
  },
  async "each click brings a paragraph, and going back takes it away"() {
    await watch(t.page);
    await t.press("Home", "F5");
    await at(1);
    await t.page.waitForSelector(".present-faults");
    if (shots) await t.page.screenshot({ path: path.join(shots, "reel-empieza.png") });
    await parasAre("---");
    await t.press("ArrowRight");
    await parasAre("+--");
    assert.equal(await t.page.locator(".present-faults").count(), 0);
    await t.press("PageDown", " ");
    await parasAre("+++");
    await t.press("ArrowLeft");
    await parasAre("++-");
    assert.equal(await t.page.getAttribute(".present", "data-at"), "1");
    await t.press("ArrowRight", "ArrowRight");
    await at(2);
    // Back to where it was, with everything in its place.
    await t.press("ArrowLeft");
    await at(1);
    await parasAre("+++");
    await t.press("ArrowRight");
    await at(2);
  },
  async "a click plays a film with its trim and its volume, over its poster"() {
    await until(async () => (await shape(4)) === "visible", "what comes by itself does not");
    assert.equal(await played(), "");
    assert.equal((await filmOf(90)).seen, false);
    await t.press("ArrowRight");
    await until(async () => (await filmOf(90)).seen, "the film is not seen");
    const film = await filmOf(90);
    assert.equal(await played(), "90@0.3");
    assert.ok(film.plays && film.volume === 0.3 && !film.muted, JSON.stringify(film));
    assert.equal(film.box[0], film.box[1]);
    if (shots) await t.page.screenshot({ path: path.join(shots, "reel-video.png") });
    // Its end is where the trim says, and its last image stays.
    await until(async () => !(await filmOf(90)).plays, "it does not end");
    const end = await filmOf(90);
    assert.ok(end.seen && end.at >= 0.79 && end.at < 0.95, JSON.stringify(end));
    assert.equal(await shape(4), "visible");
    await t.press("ArrowRight");
    await until(async () => (await shape(4)) === "hidden", "it does not go");
    await t.press("ArrowLeft");
    assert.equal(await until(async () => (await shape(4)) === "visible", "it does not come back"), undefined);
  },
  async "a click on it plays and stops, and does not go on"() {
    await t.page.evaluate(() => { window.played.length = 0; });
    await press(91);
    await until(async () => (await filmOf(91)).plays, "the sound does not play");
    await press(91);
    await until(async () => !(await filmOf(91)).plays, "the sound does not stop");
    assert.equal(await t.page.getAttribute(".present", "data-at"), "2");
    // Nothing plays on a black screen, and it goes on after.
    await press(90);
    await until(async () => (await filmOf(90)).plays, "the film does not play again");
    await t.press("b");
    await until(async () => !(await filmOf(90)).plays, "it plays in black");
    await t.press("b");
    await until(async () => (await filmOf(90)).plays, "it does not go on");
    await t.press("ArrowRight", "ArrowRight");
    await at(3);
  },
  async "one that begins with its slide does, and stops with it"() {
    await until(async () => (await filmOf(92))?.plays, "it does not begin");
    assert.equal((await filmOf(92)).muted, true);
    await until(async () => (await played()).split("92@0").length > 2, "it does not begin again", 15);
    await t.page.evaluate(() => { window.last = document.querySelector(".scene > .slide:last-child").shadowRoot.querySelector("video"); });
    await t.press("ArrowRight");
    await at(4);
    assert.deepEqual(await t.page.evaluate(() => [window.last.paused, window.last.isConnected]), [true, false]);
    // What cannot be played has no film over its image, and a click there goes on.
    assert.equal(await filmOf(93), null);
    assert.equal(await filmOf(94), null);
    await press(93);
    await at(5);
    await until(async () => (await filmOf(95)) !== null, "the linked one is not there");
    await press(95);
    await until(async () => (await filmOf(95)).seen, "the linked one does not play");
    assert.equal(await filmOf(96), null);
    assert.equal(await filmOf(97), null);
    await leave();
  },
  async "with less movement everything is there at once"() {
    await t.page.emulateMedia({ reducedMotion: "reduce" });
    await t.press("Home", "F5");
    await at(1);
    await parasAre("---");
    await t.press("ArrowRight");
    await parasAre("+--");
    assert.equal(await t.page.evaluate(() => document.querySelector(".scene > .slide").shadowRoot.getAnimations().length), 0);
    await leave();
    await t.page.emulateMedia({ reducedMotion: null });
  },
  async "who presents sees what is still to come, and the audience does not"() {
    await writeFile(path.join(p.data, "screens"), JSON.stringify([screen(1), screen(2)]));
    await t.press("Home", "F5");
    await t.page.waitForSelector(".desk");
    const desk = ".present-small .slide";
    await parasAre("~~~", t.page, desk);
    assert.equal(await t.page.textContent(".present-left"), "Quedan 3 clics");
    await until(async () => (await audience()?.evaluate(() => !!document.querySelector(".scene > .slide")).catch(() => false)), "no audience");
    await parasAre("---", audience());
    await t.press("ArrowRight");
    await parasAre("+~~", t.page, desk);
    await parasAre("+--", audience());
    if (shots) await t.page.waitForTimeout(400).then(() => t.page.screenshot({ path: path.join(shots, "reel-guion.png") }));
    await t.press("ArrowRight", "ArrowRight", "ArrowRight");
    await at(2);
    await watch(audience());
    await until(async () => (await filmOf(90, audience())) !== null, "the audience has no film");
    // From the script, which has no other way to reach it.
    await t.page.evaluate(() => { const one = document.querySelector(".present-small .slide").shadowRoot.querySelector('.s[data-id="90"]').getBoundingClientRect(); return [one.x + one.width / 2, one.y + one.height / 2]; }).then(([x, y]) => t.page.mouse.click(x, y));
    await until(async () => (await filmOf(90, audience())).plays, "the audience does not see it play");
    assert.equal(await t.page.locator(".present video, .present audio").count(), 0);
    if (shots) await t.page.screenshot({ path: path.join(shots, "reel-guion-video.png") });
    await leave();
    await writeFile(path.join(p.data, "screens"), JSON.stringify([screen(1)]));
  },
  async "nothing of it is on the slide, on its picture or on paper"() {
    const all = await t.page.evaluate(() => [".live .slide", ".thumbs li .slide"].map((host) => [...document.querySelector(host).shadowRoot.querySelectorAll('.s[data-id="3"] .p')].every((one) => getComputedStyle(one).visibility === "visible")));
    assert.deepEqual(all, [true, true]);
    await t.press("Control+p");
    await t.page.waitForSelector(".print-paper .print-slide");
    assert.equal(await t.page.evaluate(() => [...document.querySelectorAll(".print-paper *")].filter((host) => host.shadowRoot?.querySelector('[style*="visibility"]')).length), 0);
    await t.press("Escape");
  },
}, t);
await p.clean();
process.exit(failed ? 1 : 0);
