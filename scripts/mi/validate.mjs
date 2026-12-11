// Prüft config/mi: genau 36 Teilmärkte, eindeutige IDs, Prompts ≤ 500 Zeichen, keine Zieldomain/Marke im Prompt.
// Aufruf: npm run mi:validate   (kostenlos, ohne Netzwerk und Datenbank)
import { validateMarkets } from "../../lib/mi-core.mjs";
import { marketConfig, settings, status } from "./common.mjs";

const errors = validateMarkets(marketConfig, settings);
if (errors.length) {
  console.error(`config/mi ungültig:\n- ${errors.join("\n- ")}`);
  process.exit(1);
}
const approved = marketConfig.markets.filter((m) => m.prompt_status === "freigegeben").length;
status(`config/mi OK: ${marketConfig.markets.length} Teilmärkte in ${marketConfig.main_markets.length} Hauptmärkten, ${approved} Prompts freigegeben.`);
