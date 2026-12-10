import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildMarketLines } from "./market-lines-core.mjs";
export { buildMarketLines };

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const DATA = path.join(ROOT, "website/data");
const read = name => JSON.parse(fs.readFileSync(path.join(DATA, `${name}.json`), "utf8"));

function main() {
  const output = buildMarketLines(read("nba_games_today"), read("nba_player_pool"), read("odds_nba"));
  fs.writeFileSync(path.join(DATA, "nba_market_lines.json"), `${JSON.stringify(output, null, 2)}\n`);
  console.log(`NBA PROP LINES: ${output.status}; ${output.lines.length} paired prices`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
