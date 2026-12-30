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
  addNights(days, day, tilfelle);
  if (tilfelle === "mangler") {
    days[day(0)] = { sleep: null, hrv: null, restingHeartRate: null, summary: null,
      bodyBattery: null, stress: null, vo2Max: null };
  }

  // Øktene under styrer anbefalingen på «I dag». Løping og gåtur legges til i addDetails.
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

  const activityDetails = addDetails(activities, day);

  const morning = `${day(0)} 08:17:00`;
  const fetched = osloText(now) > morning ? new Date(now - (Date.parse(`${osloText(now).replace(" ", "T")}Z`)
    - Date.parse(`${morning.replace(" ", "T")}Z`))) : now;
  return { version: 1, fetchedAt: fetched.toISOString(), days, activities, activityDetails,
    heartRateZones: [{ sport: "DEFAULT", zone3Floor: 140 }] };
}

// Resten av søvn- og stressfeltene, eldre netter og noen hull. Har egne «tilfeldige» tall, som addDetails.
function addNights(days, day, tilfelle) {
  let seed = 41;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const around = (middle, spread) => middle + (random() + random() + random() - 1.5) * spread;
  for (let back = 183; back > 120; back--) {
    days[day(back)] = {
      sleep: { sleepTimeSeconds: Math.round(around(6.9, 1.4) * 3600), sleepScores: { overall: { value: Math.round(around(74, 16)) } } },
      hrv: { lastNightAvg: Math.round(around(58, 13)) }, restingHeartRate: Math.round(around(53, 4)),
      summary: { bodyBattery: { maxValue: Math.round(around(77, 20)) } }, bodyBattery: null, stress: null, vo2Max: null,
    };
  }
  for (let back = 183; back >= 0; back--) {
    const key = day(back);
    const d = days[key];
    const total = d.sleep.sleepTimeSeconds = Math.round(d.sleep.sleepTimeSeconds / 60) * 60;
    const deep = Math.round(total * around(0.18, 0.08) / 60) * 60;
    const rem = Math.round(total * around(0.22, 0.08) / 60) * 60;
    const awake = Math.round(around(22, 26)) * 60;
    const weekend = [0, 6].includes(new Date(key).getUTCDay()) ? 55 : 0;
    // Minutter etter kl. 12 dagen før. Lokal tid lagres som om den var UTC, slik Garmin gjør.
    const asleep = Date.parse(key) - DAY / 2 + Math.round(around(675 + weekend, 75)) * 60_000;
    Object.assign(d.sleep, { deepSleepSeconds: deep, remSleepSeconds: rem, lightSleepSeconds: total - deep - rem,
      awakeSleepSeconds: awake, napTimeSeconds: random() < 0.06 ? 1500 : 0, sleepNeed: { baseline: 470 },
      sleepStartTimestampLocal: asleep, sleepEndTimestampLocal: asleep + (total + awake) * 1000 });
    d.summary.bodyBattery.maxValue = Math.min(100, d.summary.bodyBattery.maxValue);
    d.stress = { overallStressLevel: Math.round(around(tilfelle === "sliten" && back < 7 ? 41 : 30, 16)) };
  }
  for (const back of [12, 38, 39, 70, 71, 72, 73, 74, 118, 150]) { // netter uten klokke
    days[day(back)] = { ...days[day(back)], sleep: null, hrv: null, restingHeartRate: null, summary: null, stress: null };
  }
}

// Øktdetaljer med samme feltnavn som Garmin bruker. Har egne «tilfeldige» tall, så «I dag» ikke endres.
function addDetails(activities, day) {
  let seed = 99;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const between = (low, high) => low + random() * (high - low);
  for (let week = 11; week >= 0; week--) {
    // Løping bare for lenge siden, så demoen viser at idretten skjules i oversikten.
    if (week > 8) activities.push(extra("running", week * 7 + 5, "07:00", between(28, 45), 30));
    activities.push(extra("walking", week * 7 + 6, "12:10", between(25, 50), 4));
  }
  function extra(typeKey, back, time, minutes, load) {
    return { activityId: activities.length + 1, activityType: { typeKey }, duration: Math.round(minutes) * 60,
      startTimeLocal: `${day(back)} ${time}:00`, activityTrainingLoad: load };
  }
  activities.sort((a, b) => (a.startTimeLocal < b.startTimeLocal ? -1 : 1));

  const details = {};
  for (const a of activities) {
    const type = a.activityType.typeKey;
    const minutes = a.duration / 60;
    const [bike, run, walk, lift, climb] = ["road_biking", "running", "walking", "strength_training", "indoor_climbing"]
      .map((key) => key === type);
    const base = bike ? 142 : run ? 154 : walk ? 98 : lift ? 112 : climb ? 116 : 138;

    // Pulskurven: oppvarming, drag og litt støy
    const count = Math.round(a.duration / 20);
    const heartRate = Array.from({ length: count }, (_, i) => Math.round(base - 28 * Math.exp(-i / 12)
      + (walk ? 4 : 13) * Math.sin(i / (lift || climb ? 5 : 14)) + between(-4, 4)));
    if (bike) heartRate.fill(null, Math.round(count * 0.55), Math.round(count * 0.55) + 8);
    const measured = heartRate.filter((v) => v !== null);
    const limits = [97, 116, 135, 154, 173, 193];
    const zone = [0, 0, 0, 0, 0];
    for (const v of measured) if (v > limits[0]) zone[limits.slice(1, 5).filter((l) => v > l).length] += 20;
    zone.forEach((seconds, i) => { a[`hrTimeInZone_${i + 1}`] = seconds; });

    a.averageHR = Math.round(measured.reduce((x, y) => x + y, 0) / measured.length);
    a.maxHR = Math.max(...measured);
    a.activityName = { road_biking: "Demotur på landeveien", running: "Demoløp", walking: "Demotur",
      strength_training: "Demoøkt styrke", indoor_climbing: "Demoøkt klatring" }[type] ?? "Demokamp";
    const speed = bike ? between(7.2, 8.4) : run ? between(2.8, 3.1) : walk ? 1.4 : 0;
    if (speed) a.distance = Math.round(speed * a.duration);
    const summary = { averageHR: a.averageHR, maxHR: a.maxHR, minHR: Math.min(...measured), calories: Math.round(minutes * (base - 60) / 9),
      trainingEffect: Math.round(a.activityTrainingLoad / 4 + 5) / 10, anaerobicTrainingEffect: lift || type === "paddelball" ? 1.2 : 0.3,
      elapsedDuration: a.duration + 240, differenceBodyBattery: -Math.round(minutes / 7) };
    const detail = { file: "ok", summary, hrZoneHighBoundary: limits, curve: { step: 20, heartRate } };
    if (speed) {
      const wave = (i) => Math.sin(i / 25);
      Object.assign(summary, { distance: a.distance, averageSpeed: speed, maxSpeed: speed * 1.7, elevationGain: Math.round(minutes * (bike ? 7 : 2)),
        elevationLoss: Math.round(minutes * (bike ? 7 : 2)), movingDuration: a.duration - 60 });
      detail.curve.speed = heartRate.map((v, i) => (v === null ? null : speed * (1 - wave(i) * 0.25 + between(-0.05, 0.05))));
      detail.curve.altitude = heartRate.map((v, i) => (v === null ? null : Math.round(90 + 60 * wave(i - 12))));
      const length = bike ? 5000 : 1000;
      detail.laps = Array.from({ length: Math.ceil(a.distance / length) }, (_, i) => {
        const meters = Math.min(length, a.distance - i * length);
        const pace = speed * between(0.88, 1.12);
        return { total_timer_time: meters / pace, total_distance: meters, enhanced_avg_speed: pace,
          avg_heart_rate: Math.round(base + between(-9, 9)), max_heart_rate: Math.round(base + between(12, 22)),
          total_ascent: Math.round(between(2, bike ? 60 : 12)), ...(run ? { avg_power: Math.round(between(255, 300)) } : {}) };
      });
    }
    if (bike || run) Object.assign(summary, { directWorkoutRpe: bike ? 60 : 50, directWorkoutFeel: 75 });
    if (run) {
      Object.assign(summary, { averagePower: 278, maxPower: 390, normalizedPower: 284, averageRunCadence: 166,
        strideLength: 106, groundContactTime: 262, verticalOscillation: 8.9, verticalRatio: 8.4 });
      detail.curve.power = heartRate.map(() => Math.round(between(255, 300)));
      [120, 540, 900, 240, 60].forEach((seconds, i) => { a[`powerTimeInZone_${i + 1}`] = seconds; });
    }
    if (lift) {
      detail.sets = Array.from({ length: 14 }, () => [{ set_type: "active", duration: between(28, 55) },
        { set_type: "rest", duration: between(80, 170) }]).flat();
    }
    if (climb) {
      detail.climbs = Array.from({ length: 11 }, () => ({ split_type: "climb_active", total_timer_time: between(70, 260),
        total_ascent: Math.round(between(8, 14)), avg_heart_rate: Math.round(between(118, 132)), max_heart_rate: Math.round(between(136, 158)) }));
    }
    details[a.activityId] = detail;
  }
  return details;
}
