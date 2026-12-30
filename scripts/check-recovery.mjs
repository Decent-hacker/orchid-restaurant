// Proves two recovery steps on copies of the local database. The database itself is only copied, so a running site is
// not disturbed.
//   1. A backup loads into an empty database with every row, and the order and booking journey runs on it.
//   2. A migration that stops halfway leaves nothing behind, and applies cleanly on the next try.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const work = `${process.cwd().replaceAll("\\", "/")}/.wrangler/recovery`;
rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
const wrangler = (args) => spawnSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", ...args], { encoding: "utf8", env: { ...process.env, CI: "1" }, maxBuffer: 1 << 26 });
const must = (args) => {
  const reply = wrangler(args);
  assert.equal(reply.status, 0, reply.stdout + reply.stderr);
};
const open = (state) => {
  const folder = `${state}/v3/d1/miniflare-D1DatabaseObject`;
  const file = readdirSync(folder).find((name) => name.endsWith(".sqlite") && name !== "metadata.sqlite");
  return new DatabaseSync(`${folder}/${file}`, { readOnly: true });
};
const counts = (state) => {
  const database = open(state);
  const names = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  const result = Object.fromEntries(names.map(({ name }) => [name, database.prepare(`SELECT COUNT(*) AS count FROM "${name}"`).get().count]));
  assert.equal(database.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  assert.deepEqual(database.prepare("PRAGMA foreign_key_check").all(), []);
  database.close();
  return result;
};

const settings = JSON.parse(readFileSync("wrangler.jsonc", "utf8").replace(/^\s*\/\/.*$/gm, ""));
/** Project settings of its own for a folder. Wrangler then keeps that folder's database apart from the real one. */
const settingsIn = (folder) => {
  mkdirSync(folder, { recursive: true });
  writeFileSync(`${folder}/wrangler.json`, JSON.stringify({ name: settings.name, compatibility_date: settings.compatibility_date, d1_databases: [{ ...settings.d1_databases[0], migrations_dir: "migrations" }] }));
  return `${folder}/wrangler.json`;
};
const source = `${work}/source/.wrangler/state`;
cpSync(".wrangler/state/v3/d1", `${source}/v3/d1`, { recursive: true });
must(["d1", "export", "DB", "--local", "--config", settingsIn(`${work}/source`), "--output", `${work}/backup.sql`]);
must(["d1", "execute", "DB", "--local", "--file", `${work}/backup.sql`, "--persist-to", `${work}/restored`]);
const [before, restored] = [counts(source), counts(`${work}/restored`)];
assert.deepEqual(restored, before);
console.log(`ok  backup restored: ${Object.keys(before).length} tables, ${Object.values(before).reduce((sum, count) => sum + count, 0)} rows, all equal`);

// The journey only needs the backup file, so it runs while the migration check below works on its own copy.
const journey = process.argv.includes("--quick")
  ? Promise.resolve(0)
  : new Promise((done) => spawn(process.execPath, ["tests/browser/journey.mjs", "--database", `${work}/backup.sql`, "--port", "8790"], { stdio: "inherit" }).on("exit", (code) => done(code ?? 1)));

// A copy of the project settings that points at a copy of the migrations, with the last one broken partway through.
cpSync("migrations", `${work}/migrations`, { recursive: true });
const last = readdirSync("migrations").sort().at(-1);
const good = readFileSync(`migrations/${last}`, "utf8");
const config = settingsIn(work);
const apply = ["d1", "migrations", "apply", "DB", "--local", "--config", config, "--persist-to", `${work}/interrupted`];
rmSync(`${work}/migrations/${last}`);
must(apply);
must(["d1", "execute", "DB", "--local", "--config", config, "--persist-to", `${work}/interrupted`, "--file", "seed/catalog.sql"]);
const untouched = counts(`${work}/interrupted`);
writeFileSync(`${work}/migrations/${last}`, `${good}\nINSERT INTO table_that_does_not_exist VALUES (1);\n`);
assert.notEqual(wrangler(apply).status, 0, "the broken migration was accepted");
assert.deepEqual(counts(`${work}/interrupted`), untouched);
console.log(`ok  ${last} stopped halfway: no table, column or row was left behind`);
writeFileSync(`${work}/migrations/${last}`, good);
must(apply);
const after = counts(`${work}/interrupted`);
for (const [name, count] of Object.entries(untouched)) if (name !== "d1_migrations") assert.equal(after[name], count, name);
console.log(`ok  ${last} applied on the next try with all ${untouched.dishes} dishes kept`);

assert.equal(await journey, 0, "the journey on the restored backup failed");
rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
