// Midlertidig: prøver reglene på de ekte dataene. Skriver bare ja eller nei.
import { execSync } from "node:child_process";
import { analyse, history } from "../docs/beregn.js";
import { importPassphrase, lasOpp } from "../docs/las_opp.js";
const phrase = process.env.DASHBOARD_PASSPHRASE; delete process.env.DASHBOARD_PASSPHRASE;
const say = (name, ok) => console.log(`${name}: ${ok ? "ja" : "nei"}`);
try {
  const box = JSON.parse(execSync("git show FETCH_HEAD:garmin.json", { maxBuffer: 1e8 }));
  const data = await lasOpp(box, await importPassphrase(phrase));
  const h = history(data);
  const between = (n, low, high) => (n ?? 0) / h.dager >= low && (n ?? 0) / h.dager <= high;
  const sum = (o, ...keys) => keys.reduce((t, k) => t + (o[k] ?? 0), 0);
  say("Minst 50 dager kan vurderes", h.dager >= 50);
  say("Hoy belastning slår ut passe ofte", between(h.belastning.hoy, 0.005, 0.2));
  say("Mye trening slår ut passe ofte", between(sum(h.belastning, "hoy", "taales"), 0.1, 0.45));
  say("Lav HRV slår ut passe ofte", between(sum(h.form, "under", "hrvLav", "nattLav"), 0.05, 0.4));
  say("Uvanlig hoy HRV slår ut passe ofte", between(h.form.hrvHoy, 0.005, 0.2));
  say("Hard okt anbefales passe ofte", between(h.raad.hard, 0.1, 0.65));
  say("Hvile anbefales passe ofte", between(h.raad.hvile, 0.005, 0.25));
  const a = analyse(data, new Date(data.fetchedAt));
  say("Styrke og klatring har egne normaluker", a.train.muscle.normal !== null);
  say("Pulsokter har egne normaluker", a.train.pulse.normal !== null);
} catch (e) { console.log(`Feilet (${e?.name})`); process.exit(1); }
