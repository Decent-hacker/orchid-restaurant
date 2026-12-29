// Prepares a fresh checkout: local settings, database tables and the menu. Safe to run again.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const run = (label, command) => {
  const { status, stdout, stderr } = spawnSync(command, {
    shell: true,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, CI: "1" },
  });
  if (status !== 0) {
    console.error(`${label} failed.\n${stdout}\n${stderr}`);
    process.exit(status ?? 1);
  }
  console.log(`${label}: done`);
};

if (existsSync(".dev.vars")) console.log("Keeping the existing .dev.vars.");
else {
  const example = readFileSync(".dev.vars.example", "utf8");
  const key = randomBytes(24).toString("base64url");
  writeFileSync(".dev.vars", example.replace(/^STAFF_ACCESS_KEY=$/m, `STAFF_ACCESS_KEY=${key}`), { mode: 0o600 });
  console.log("Created .dev.vars with a new local staff key. Open that file to read it.");
}
run("Database tables", "npm run db:migrate");
run("Menu import", "npm run db:seed");
