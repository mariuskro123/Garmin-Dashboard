// Oppdiktede data med samme form som den ekte filen. Ingen tall her er målt.
// tilfelle: «normal», «sliten», «hoyhrv» (uvanlig høy HRV) eller «mangler» (siste natt mangler).
import { osloText } from "./beregn.js";

const DAY = 86_400_000;

export function demoData(tilfelle = "normal", now = new Date()) {
  let seed = 7;
  const random = () => { // samme «tilfeldige» tall hver gang
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const around = (middle, spread) => middle + (random() + random() + random() - 1.5) * spread;
  const today = Date.parse(osloText(now).slice(0, 10));
  const day = (back) => new Date(today - back * DAY).toISOString().slice(0, 10);

  const days = {};
  for (let back = 120; back >= 0; back--) {
    days[day(back)] = {
      sleep: {
        sleepTimeSeconds: Math.round(around(7.2, 1.3) * 3600),
        sleepScores: { overall: { value: Math.round(around(78, 14)) } },
      },
      hrv: { lastNightAvg: Math.round(around(62, 13)) },
      restingHeartRate: Math.round(around(51, 4)),
      summary: { bodyBattery: { maxValue: Math.round(around(82, 18)) } },
      bodyBattery: null, stress: null, vo2Max: null,
    };
  }
  // Siste uke: hrv og hvilepuls flyttes litt, så sjunetterssnittet blir som ønsket.
  const lastWeek = (hours, score, hrv, pulse, battery) => {
    for (let back = 6; back >= 0; back--) {
      const d = days[day(back)];
      d.hrv = { lastNightAvg: Math.round(around(hrv, 6)) };
      d.restingHeartRate = Math.round(around(pulse, 2));
    }
    Object.assign(days[day(0)], { summary: { bodyBattery: { maxValue: battery } },
      sleep: { sleepTimeSeconds: hours * 3600, sleepScores: { overall: { value: score } } } });
  };
  if (tilfelle === "sliten") lastWeek(5.8, 52, 53, 55, 58);
  else if (tilfelle === "hoyhrv") lastWeek(7.5, 82, 76, 50, 86);
  else lastWeek(7.6, 84, 63, 51, 88);
  if (tilfelle === "mangler") {
    days[day(0)] = { sleep: null, hrv: null, restingHeartRate: null, summary: null,
      bodyBattery: null, stress: null, vo2Max: null };
  }

  const activities = [];
  const add = (back, time, typeKey, minutes, load) => activities.push({
    activityId: activities.length + 1, activityType: { typeKey },
    duration: Math.round(around(minutes, minutes * 0.2)) * 60,
    startTimeLocal: `${day(back)} ${time}:00`, activityTrainingLoad: load });
  for (let week = 16; week >= 0; week--) {
    const extra = tilfelle === "sliten" && week === 0 ? 1.15 : week === 0 ? 0.95 : 1;
    const load = (middle) => around(middle, middle * 0.3) * extra;
    add(week * 7 + 6, "17:30", "strength_training", 65, load(38));
    add(week * 7 + 5, "18:00", "road_biking", 95, load(125));
    add(week * 7 + 4, "19:00", "indoor_climbing", 110, load(42));
    add(week * 7 + 3, "20:00", "paddelball", 90, load(105));
    if (extra > 1) add(week * 7 + 1, "18:15", "road_biking", 120, load(140));
    else add(week * 7 + 2, "17:30", "strength_training", 60, load(35));
  }

  const morning = `${day(0)} 08:17:00`;
  const fetched = osloText(now) > morning ? new Date(now - (Date.parse(`${osloText(now).replace(" ", "T")}Z`)
    - Date.parse(`${morning.replace(" ", "T")}Z`))) : now;
  return { version: 1, fetchedAt: fetched.toISOString(), days, activities,
    heartRateZones: [{ sport: "DEFAULT", zone3Floor: 140 }] };
}
