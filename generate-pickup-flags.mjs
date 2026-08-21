import fs from "node:fs";
import vm from "node:vm";

const projectRoot = new URL("./", import.meta.url);
const markersSource = fs.readFileSync(new URL("markers.js", projectRoot), "utf8");
const markerContext = {};
vm.runInNewContext(`${markersSource}\n;globalThis.__markers = MARKERS;`, markerContext);
const markers = markerContext.__markers;

const placementsPath = new URL("../_atlas_research/elden-ring-map/_data/placements.ts", projectRoot);
const placementsSource = fs.readFileSync(placementsPath, "utf8");
const parseStart = placementsSource.indexOf("JSON.parse(");
const firstQuote = placementsSource.indexOf('"', parseStart);
const lastQuote = placementsSource.lastIndexOf('"');
const encoded = placementsSource.slice(firstQuote, lastQuote + 1);
const placements = JSON.parse(JSON.parse(encoded));

const conversionSource = fs.readFileSync(
  new URL("../_atlas_research/elden-ring-map/_data/world-map-legacy-conv.ts", projectRoot),
  "utf8",
);
const conversionStart = conversionSource.indexOf("[", conversionSource.indexOf(" = "));
const conversionEnd = conversionSource.lastIndexOf("]");
const conversions = JSON.parse(conversionSource.slice(conversionStart, conversionEnd + 1).replace(/,(\s*)]$/, "$1]"));
const conversionsByBlock = new Map();
for (const conversion of conversions) {
  if (!conversionsByBlock.has(conversion.srcMapId)) conversionsByBlock.set(conversion.srcMapId, []);
  conversionsByBlock.get(conversion.srcMapId).push(conversion);
}

const flagLists = {
  10010: [
    400191, 400220, 510280, 520160, 520180,
    10007195, 10007730, 11007990, 11007993,
    12017100, 12017997, 12027040, 12057010,
    13007980, 13007990, 14007990, 15001200,
    1035467100, 1035507300, 1036447300, 1036547400,
    1037507100, 1037537400, 1038517400, 1039517400,
    1041387100, 1041547400, 1042507020, 1042517400,
    1042517410, 1042547400, 1043527400, 1043527410,
    1044327020, 1046367100, 1048577800, 1049377020,
    1049527800, 1049557800, 1050397100, 1051437020,
    1052537800, 1052577800,
  ],
  10020: [
    39207170,
    1036497000, 1037497100, 1039397000, 1039527400,
    1040517400, 1041337200, 1043357100, 1044337100,
    1046387100, 1050387020, 1051537800, 1054557800,
  ],
};

function project(placement) {
  const match = /^m(60|61)_(\d+)_(\d+)_\d(\d)$/.exec(placement.mapId);
  if (match) {
    const tier = Number(match[4]);
    if (tier > 2) return null;
    const size = 256 * (2 ** tier);
    const wx = Number(match[2]) * size + size / 2 + placement.x;
    const wz = Number(match[3]) * size + size / 2 + placement.z;
    return {
      master: match[1] === "60" ? "M00" : "M10",
      px: wx - 7168,
      py: 16640 - wz,
    };
  }
  const legacy = /^(m\d\d_\d\d_\d\d)_/.exec(placement.mapId);
  if (!legacy) return null;
  const options = conversionsByBlock.get(legacy[1]);
  if (!options || !options.length) return null;
  const best = options
    .map((entry) => ({ entry, distance: ((placement.x - entry.srcX) ** 2) + ((placement.z - entry.srcZ) ** 2) }))
    .sort((a, b) => a.distance - b.distance)[0].entry;
  return {
    master: best.master,
    px: placement.x + best.addX - 7168,
    py: 16640 - (placement.z + best.addZ),
  };
}

function mapPrefix(flag) {
  const value = String(flag);
  if (value.length === 10 && value.startsWith("10")) {
    return `m60_${value.slice(2, 4)}_${value.slice(4, 6)}`;
  }
  if (value.length >= 8) return `m${value.slice(0, 2)}_${value.slice(2, 4)}`;
  return "";
}

const markerFlags = {};
const markerSources = {};
const unresolvedSources = {};
for (const placement of placements) {
  const flags = flagLists[placement.itemId];
  if (!flags || placement.itemType !== "goods") continue;
  const point = project(placement);
  if (!point) continue;
  const name = placement.itemId === 10010 ? "Golden Seed" : "Sacred Tear";
  const marker = markers
    .filter((entry) => entry.name === name && entry.master === point.master)
    .map((entry) => ({ entry, distance: Math.hypot(entry.px - point.px, entry.py - point.py) }))
    .sort((a, b) => a.distance - b.distance)[0];
  if (!marker || marker.distance > 2) continue;

  let flag = flags.includes(placement.lotId + 7000) ? placement.lotId + 7000 : null;
  if (!flag) {
    const prefix = placement.mapId.slice(0, 6);
    const candidates = flags.filter((candidate) => mapPrefix(candidate) === prefix);
    if (candidates.length === 1) flag = candidates[0];
  }
  if (!flag) {
    unresolvedSources[marker.entry.id] ||= [];
    unresolvedSources[marker.entry.id].push({ mapId: placement.mapId, lotId: placement.lotId, entityId: placement.entityId, source: placement.source });
    continue;
  }
  markerFlags[marker.entry.id] ||= [];
  if (!markerFlags[marker.entry.id].includes(flag)) markerFlags[marker.entry.id].push(flag);
  markerSources[marker.entry.id] = `${placement.mapId} lot ${placement.lotId}`;
}

const permanentNameFlags = {
  "Iron Whetblade": 65610,
  "Red-Hot Whetblade": 65640,
  "Sanctified Whetblade": 65660,
  "Glintstone Whetblade": 65680,
  "Black Whetblade": 65700,
};
for (const marker of markers) {
  if (permanentNameFlags[marker.name]) markerFlags[marker.id] = [permanentNameFlags[marker.name]];
}

// Event rewards whose pickup lot does not use the normal lot+7000 convention.
markerFlags.i609 = [10007195];
markerFlags.i648 = [11007993];

const greatRuneFlags = {
  i993: 10000800, // Godrick
  i1002: 16000800, // Rykard
  i1004: 9130, // Radahn
  i1007: 11000800, // Morgott
  i1008: 12050800, // Mohg
  i1012: 15000800, // Malenia
};
for (const [markerId, flag] of Object.entries(greatRuneFlags)) markerFlags[markerId] = [flag];

const allCategoryFlags = {
  golden: flagLists[10010],
  tear: flagLists[10020],
  memory: [60400, 60410, 60420, 60430, 60440, 60450, 60460, 60470],
  whetblade: Object.values(permanentNameFlags),
  greatrune: Object.values(greatRuneFlags),
};

const payload = {
  markerFlags,
  allCategoryFlags,
  unknownWhenEmpty: ["golden", "tear", "larval", "memory", "whetblade"],
};
const output = `/* Generated from SaveForge pickup flags + Elden Ring Compass placements. */\nwindow.APOLLO_PICKUP_FLAGS = ${JSON.stringify(payload, null, 2)};\n`;
fs.writeFileSync(new URL("pickup-flags.js", projectRoot), output);

const counts = {};
for (const marker of markers) {
  if (markerFlags[marker.id]) counts[marker.cat] = (counts[marker.cat] || 0) + 1;
}
const unmappedPermanent = markers
  .filter((marker) => ["golden", "tear", "whetblade"].includes(marker.cat) && !markerFlags[marker.id])
  .map((marker) => ({ id: marker.id, cat: marker.cat, master: marker.master, px: marker.px, py: marker.py, desc: marker.desc }));
const usedFlags = new Set(Object.values(markerFlags).flat());
const unassignedFlags = Object.fromEntries(
  Object.entries(flagLists).map(([itemId, flags]) => [itemId, flags.filter((flag) => !usedFlags.has(flag))]),
);
console.log(JSON.stringify({ counts, mapped: Object.keys(markerFlags).length, unmappedPermanent, unassignedFlags, unresolvedSources, markerSources }, null, 2));
