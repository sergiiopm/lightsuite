/**
 * Publishes Lightsuite on GitHub, where the installed ones look for a newer one (`src/renewal.rs`):
 *
 *   node src-tauri/publish.mjs <folder that beta.mjs left> [notes.md]     from apps/launcher
 *   node src-tauri/publish.mjs <folder> --dry <folder for the result>     only signs and looks at it, to try it before
 *
 * The key is in no repository: `~/.lightsuite/update-key.pem`, or LIGHTSUITE_UPDATE_KEY. Without it, those that are installed cannot
 * be brought up to date any more, and with it anybody could give them what they want. It needs `gh`, and what is
 * published has to be in the main branch.
 */
import { spawnSync } from "node:child_process";
import { createHash, createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPOSITORY = "sergiiopm/lightsuite";
/** Without blanks, so that GitHub leaves them as they are. They never change, because the links to them are for ever. */
const SETUP = "Lightsuite-Beta-Setup.exe";
const FEED = "lightsuite-beta.json";

const tauri = path.dirname(fileURLToPath(import.meta.url));
const { version, productName, identifier } = JSON.parse(await readFile(path.join(tauri, "tauri.conf.json"), "utf8"));
const [folder, ...given] = process.argv.slice(2);
if (!folder) throw new Error("node src-tauri/publish.mjs <folder that beta.mjs left> [notes.md]");
const dry = given[0] === "--dry";
const tag = `v${version}`;
const at = (name, where = `releases/download/${tag}`) => `https://github.com/${REPOSITORY}/${where}/${name}`;
const run = (program, ...given) => {
  const { status, stdout, stderr } = spawnSync(program, given, { cwd: tauri, encoding: "utf8", windowsHide: true });
  if (status !== 0) throw new Error(`${program} ${given.join(" ")}\n${stderr}`);
  return stdout.trim();
};
const same = (what, seen, wanted) => { if (seen !== wanted) throw new Error(`${what}: ${seen}, and not ${wanted}`); };
const sum = (bytes) => createHash("sha256").update(bytes).digest("hex");

// What is delivered is what was built and tested, which `beta.mjs` writes at the end.
const name = `${productName}_${version}_x64-setup.exe`;
const setup = await readFile(path.join(folder, name));
const [commit, tested] = (await readFile(path.join(folder, "TESTED.txt"), "utf8").catch(() => { throw new Error(`what is in ${folder} has not passed its tests`); })).trim().split(" ");
same("the sum of the installer", sum(setup), tested);
if (!dry) {
  run("git", "fetch", "-q", "origin", "main");
  same("changes without a commit", run("git", "status", "--porcelain"), "");
  same("what is here", run("git", "rev-parse", "HEAD"), run("git", "rev-parse", "origin/main"));
  same("changed since it was tested, besides documents", run("git", "diff", "--name-only", commit, "HEAD", "--", ":/", ":(top,exclude,glob)**/*.md"), "");
}

// Signed here, and looked at as an installed one looks at it: with the key that it has inside.
const key = createPrivateKey(await readFile(process.env.LIGHTSUITE_UPDATE_KEY ?? path.join(homedir(), ".lightsuite/update-key.pem")));
const signer = Buffer.from(/const SIGNER: &str = "(.+)";/.exec(await readFile(path.join(tauri, "src/renewal.rs"), "utf8"))[1], "base64");
const [x, y] = [signer.subarray(0, 32), signer.subarray(32)].map((one) => one.toString("base64url"));
const own = createPublicKey({ key: { kty: "EC", crv: "P-256", x, y }, format: "jwk" });
const how = (key) => ({ key, dsaEncoding: "ieee-p1363" });
const release = JSON.stringify({ edition: identifier, version, url: at(SETUP), size: setup.length, sha256: sum(setup) });
const feed = JSON.stringify({ release, signature: sign("sha256", Buffer.from(release), how(key)).toString("base64") });
/** What an installed one would do with these two. */
function look(feed, setup) {
  const { release, signature } = JSON.parse(feed);
  if (!verify("sha256", Buffer.from(release), how(own), Buffer.from(signature, "base64"))) throw new Error("it is not signed with the key of the installed ones");
  const { edition, version: seen, size, sha256 } = JSON.parse(release);
  same("the edition", edition, identifier);
  same("the version", seen, version);
  same("the size", setup.length, size);
  same("the sum", sum(setup), sha256);
}
look(feed, setup);

const files = dry ? path.resolve(given[1]) : await mkdtemp(path.join(tmpdir(), "lightsuite-publish-"));
await mkdir(files, { recursive: true });
await copyFile(path.join(folder, name), path.join(files, SETUP));
await writeFile(path.join(files, FEED), feed);
if (dry) {
  console.log(`${version}, signed in ${files}`);
  process.exit();
}
try {
  const notes = given[0] ? ["--notes-file", path.resolve(given[0])] : ["--notes", ""];
  // Not seen by anybody until both files are there.
  run("gh", "release", "create", tag, path.join(files, SETUP), path.join(files, FEED), "-R", REPOSITORY, "--draft", "--target", run("git", "rev-parse", "HEAD"), "--title", `Lightsuite ${version}`, ...notes);
  run("gh", "release", "edit", tag, "-R", REPOSITORY, "--draft=false", "--latest");
} finally {
  await rm(files, { recursive: true, force: true });
}

// As anybody gets it.
const get = async (url) => {
  for (let i = 0; ; i++) {
    const answer = await fetch(url, { cache: "no-store" });
    if (answer.ok) return Buffer.from(await answer.arrayBuffer());
    if (i === 10) throw new Error(`${url} says ${answer.status}`);
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
};
const last = "releases/latest/download";
const [seen, one, other] = await Promise.all([get(at(FEED, last)), get(at(SETUP, last)), get(at(SETUP))]);
look(seen.toString("utf8"), one);
same("the last one", sum(one), sum(other));
console.log(`published ${tag}\n${at(SETUP, last)}`);
