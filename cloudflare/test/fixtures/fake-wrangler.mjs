// Stands in for `wrangler` in the deploy script tests: records calls, answers like the real CLI.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const log = process.env.FAKE_LOG;
const state = log + ".db";
const cmd = args.slice(0, 2).join(" ");
const stdin = cmd === "secret bulk" ? readFileSync(0, "utf8") : undefined;
appendFileSync(log, JSON.stringify({ args, stdin }) + "\n");

if (args[0] === "whoami") process.exit(process.env.FAKE_LOGGED_OUT ? 1 : 0);
if (cmd === "d1 list") console.log(JSON.stringify(existsSync(state) ? [{ name: "assistant-bot", uuid: "uuid-123" }] : []));
if (cmd === "d1 create") writeFileSync(state, "1");
if (cmd === "secret list") console.log(JSON.stringify(process.env.FAKE_OLD_KEY ? [{ name: "ANTHROPIC_API_KEY", type: "secret_text" }] : []));
if (args[0] === "deploy") {
  writeFileSync(
    process.env.WRANGLER_OUTPUT_FILE_PATH,
    JSON.stringify({ type: "deploy", targets: ["https://assistant-bot.someone.workers.dev", "schedule: 0 * * * *"] }) + "\n",
  );
}
