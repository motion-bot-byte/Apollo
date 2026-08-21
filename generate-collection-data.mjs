import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const project = path.dirname(fileURLToPath(import.meta.url));
const forge = path.join(project, "..", "_atlas_research", "EldenRing-SaveForge-main");
const forgeData = path.join(forge, "backend", "db", "data");
const forgePublic = path.join(forge, "frontend", "public");

function loadWindowScript(name, exportedName) {
  const context = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(project, name), "utf8"), context, { filename: name });
  return context.window[exportedName];
}

const saveData = loadWindowScript("save-data.js", "APOLLO_SAVE_DATA");
const itemData = loadWindowScript("itemdata.js", "ITEMDATA");
const markerContext = {};
vm.runInNewContext(
  `${fs.readFileSync(path.join(project, "markers.js"), "utf8")}\n;globalThis.__markers=MARKERS;`,
  markerContext,
);
const markers = markerContext.__markers;

const weaponSources = [
  ["melee_armaments.go", "Melee"],
  ["ranged_and_catalysts.go", "Ranged & Catalysts"],
  ["shields.go", "Shields"],
];

const itemsById = new Map();
const itemsByName = new Map();
for (const [file, tab] of weaponSources) {
  const source = fs.readFileSync(path.join(forgeData, file), "utf8");
  const linePattern = /^\s*0x([0-9A-Fa-f]+):\s*\{Name:\s*"((?:\\.|[^"\\])*)"[^\n]*?IconPath:\s*"([^"]+)"[^\n]*\},?$/gm;
  for (const match of source.matchAll(linePattern)) {
    const id = match[1].toUpperCase().padStart(8, "0");
    const name = match[2].replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    const item = { id, name, tab, iconPath: match[3] };
    itemsById.set(id, item);
    if (!itemsByName.has(name.toLowerCase())) itemsByName.set(name.toLowerCase(), item);
  }
}

const typeLabels = {
  1: "Dagger", 3: "Straight Sword", 5: "Greatsword", 7: "Colossal Sword",
  9: "Curved Sword", 11: "Curved Greatsword", 13: "Katana", 14: "Twinblade",
  15: "Thrusting Sword", 16: "Heavy Thrusting Sword", 17: "Axe", 19: "Greataxe",
  21: "Hammer", 23: "Great Hammer", 24: "Flail", 25: "Spear", 28: "Great Spear",
  29: "Halberd", 31: "Reaper", 35: "Fist", 37: "Claw", 39: "Whip",
  41: "Colossal Weapon", 50: "Light Bow", 51: "Bow", 53: "Greatbow",
  55: "Crossbow", 56: "Ballista", 57: "Glintstone Staff", 61: "Sacred Seal",
  65: "Small Shield", 67: "Medium Shield", 69: "Greatshield", 87: "Torch",
  88: "Hand-to-Hand", 89: "Perfume Bottle", 90: "Thrusting Shield",
  91: "Throwing Blade", 92: "Backhand Blade", 93: "Light Greatsword",
  94: "Great Katana", 95: "Beast Claw",
};

const statsById = new Map();
const statsSource = fs.readFileSync(path.join(forgeData, "weapon_stats_generated.go"), "utf8");
for (const line of statsSource.split(/\r?\n/)) {
  const head = /^\s*0x([0-9A-Fa-f]+):\s*\{(.+)\},?$/.exec(line);
  if (!head) continue;
  const body = head[2];
  const number = (field) => {
    const match = new RegExp(`(?:^|, )${field}: (-?\\d+(?:\\.\\d+)?)`).exec(body);
    return match ? Number(match[1]) : 0;
  };
  const truthy = (field) => new RegExp(`(?:^|, )${field}: true(?:,|$)`).test(body);
  const passives = [...body.matchAll(/Label:\s*"([^"]+)"(?:, Value:\s*(\d+))?/g)]
    .map((match) => match[2] ? `${match[1]} ${match[2]}` : match[1])
    .filter((value) => !value.startsWith("Unknown"));
  const wepType = number("WepType");
  statsById.set(head[1].toUpperCase().padStart(8, "0"), {
    type: typeLabels[wepType] || "Armament",
    weight: number("Weight"),
    maxUpgrade: number("MaxUpgrade"),
    somber: truthy("IsSomber"),
    infusable: truthy("IsInfusable"),
    critical: number("Critical") || 100,
    requirements: {
      str: number("StatReqStr"), dex: number("StatReqDex"), int: number("StatReqInt"),
      fai: number("StatReqFai"), arc: number("StatReqArc"),
    },
    attack: {
      physical: number("AttackPhysical"), magic: number("AttackMagic"), fire: number("AttackFire"),
      lightning: number("AttackLightning"), holy: number("AttackHoly"),
    },
    guard: {
      physical: number("GuardPhysical"), magic: number("GuardMagic"), fire: number("GuardFire"),
      lightning: number("GuardLightning"), holy: number("GuardHoly"), boost: number("GuardBoost"),
    },
    passives,
  });
}

const saveWeapons = Object.entries(saveData.ids)
  .filter(([, item]) => item.category === "weapon")
  .map(([id, item]) => ({ id: id.toUpperCase(), name: item.name }));

const seenNames = new Set();
const weapons = [];
let missingIcons = 0;
for (const saveWeapon of saveWeapons) {
  const nameKey = saveWeapon.name.toLowerCase();
  if (seenNames.has(nameKey)) continue;
  seenNames.add(nameKey);
  const source = itemsById.get(saveWeapon.id) || itemsByName.get(nameKey);
  const existing = itemData.weapon?.[saveWeapon.name] || {};
  const stats = statsById.get(source?.id || saveWeapon.id) || {};
  let icon = existing.icon ? `icons/${existing.icon}.webp` : "";
  if (source?.iconPath) {
    const from = path.join(forgePublic, ...source.iconPath.split("/"));
    const to = path.join(project, "collection-icons", ...source.iconPath.split("/"));
    if (fs.existsSync(from)) {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(from, to);
      icon = `collection-icons/${source.iconPath.replace(/\\/g, "/")}`;
    }
  }
  if (!icon) missingIcons += 1;
  const itemMarkers = markers.filter((marker) => marker.name.toLowerCase() === nameKey);
  weapons.push({
    id: source?.id || saveWeapon.id,
    name: saveWeapon.name,
    tab: source?.tab || "Melee",
    icon,
    type: existing.t || stats.type || "Armament",
    summary: existing.sum || "",
    requirementsText: existing.req || "",
    scaling: existing.scl || {},
    attack: Object.keys(existing.atk || {}).length ? existing.atk : (stats.attack || {}),
    weight: existing.wt ?? stats.weight ?? 0,
    maxUpgrade: stats.maxUpgrade || (existing.som ? 10 : 25),
    somber: existing.som ?? stats.somber ?? false,
    infusable: existing.inf ?? stats.infusable ?? false,
    critical: stats.critical || 100,
    requirements: stats.requirements || {},
    guard: stats.guard || {},
    passives: stats.passives || [],
    mapPins: itemMarkers.map((marker) => ({ id: marker.id, master: marker.master, px: marker.px, py: marker.py, desc: marker.desc })),
  });
}

weapons.sort((a, b) => a.tab.localeCompare(b.tab) || a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
const payload = { weapons };
fs.writeFileSync(
  path.join(project, "collection-data.js"),
  `/* Generated from Apollo's save database + SaveForge's verified item metadata. */\nwindow.APOLLO_COLLECTION_DATA=${JSON.stringify(payload)};\n`,
);
console.log(JSON.stringify({ weapons: weapons.length, missingIcons, tabs: Object.fromEntries(Object.entries(Object.groupBy(weapons, (item) => item.tab)).map(([key, value]) => [key, value.length])) }, null, 2));
