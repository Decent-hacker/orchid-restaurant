// Fails if a password or key could leak through source control or the files sent to browsers.
// It names the file, the line and the kind of secret. It never prints the secret itself.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join } from "node:path";

const SKIP = new Set(["node_modules", ".git", ".wrangler", ".vinext", ".next", "test-results", "coverage"]);
const BINARY = new Set([".jpg", ".jpeg", ".png", ".webp", ".ico", ".pdf", ".woff", ".woff2", ".tar", ".zip"]);
/** Settings a visitor may see. Everything else in .dev.vars is treated as private. */
const PUBLIC = new Set(["ENVIRONMENT", "GUEST_USE_APPROVED", "RAZORPAY_KEY_ID", "LIVE_PAYMENTS_APPROVED", "TURNSTILE_SITE_KEY", "RECEIPT_FROM", "WIFI_NETWORK", "OPERATIONS_FEATURES", "NO_SHOW_GRACE_MINUTES", "GUEST_DATA_DAYS"]);
const SHAPES = [
  ["a live Razorpay key", /\brzp_live_[A-Za-z0-9]{12,}/],
  ["a Razorpay test key", /\brzp_test_[A-Za-z0-9]{14}\b/],
  ["a Resend key", /\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{12,}/],
  ["an AI provider key", /\bsk-(?:ant|proj|live|or)-[A-Za-z0-9_-]{16,}/],
  ["a Stripe key", /\b[sr]k_live_[A-Za-z0-9]{16,}/],
  ["an AWS key", /\bAKIA[0-9A-Z]{16}\b/],
  ["a GitHub token", /\bgh[pousr]_[A-Za-z0-9]{30,}/],
  ["a private key", /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/],
];

const problems = [];
const isSettings = (name) => /^\.(dev\.vars|env)(\.|$)/.test(name) && !name.endsWith(".example");

const values = [];
for (const name of readdirSync(".").filter(isSettings))
  for (const line of readFileSync(name, "utf8").split(/\r?\n/)) {
    const [, key, value] = /^([A-Z_]+)=["']?(.*?)["']?\s*$/.exec(line) ?? [];
    if (key && !PUBLIC.has(key) && value.length >= 6) values.push([`the value of ${key}`, value]);
    // Live money belongs in `wrangler secret put`, never on a computer used for testing.
    if (value?.startsWith("rzp_live_")) problems.push(`${name} holds a live Razorpay key. Use a test key here`);
  }

function* files(folder) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name).replaceAll("\\", "/");
    // dist/server holds a local copy of .dev.vars for `npm start`. It is ignored by Git and never uploaded.
    if (SKIP.has(entry.name) || path === "dist/server") continue;
    if (entry.isDirectory()) yield* files(path);
    else if (entry.isFile() && !BINARY.has(extname(entry.name).toLowerCase()) && !(folder === "." && isSettings(entry.name))) yield path;
  }
}
let checked = 0;
for (const path of files(".")) {
  if (statSync(path).size > 5_000_000) continue;
  checked++;
  const content = readFileSync(path, "utf8");
  const lineOf = (index) => content.slice(0, index).split("\n").length;
  for (const [what, value] of values) if (content.includes(value)) problems.push(`${path}:${lineOf(content.indexOf(value))} contains ${what}`);
  for (const [what, shape] of SHAPES) {
    const found = shape.exec(content);
    if (found) problems.push(`${path}:${lineOf(found.index)} contains ${what}`);
  }
  if (path.startsWith("dist/client/") && (path.endsWith(".map") || isSettings(path.split("/").at(-1)))) problems.push(`${path} would be public`);
}

const ignored = existsSync(".gitignore") ? readFileSync(".gitignore", "utf8").split(/\r?\n/) : [];
for (const rule of [".dev.vars*", ".env*", ".wrangler/", "dist/"]) if (!ignored.includes(rule)) problems.push(`.gitignore is missing "${rule}"`);

if (problems.length) {
  console.error(`Secrets check failed:\n${problems.map((line) => `  ${line}`).join("\n")}`);
  process.exit(1);
}
console.log(`Secrets check passed: ${checked} files, ${values.length} private setting(s) looked for.`);
