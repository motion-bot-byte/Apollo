import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const thirdParty = path.join(root, "third-party", "automatic-checklist");
const readJson = (name) => JSON.parse(fs.readFileSync(path.join(thirdParty, name), "utf8"));

const base = readJson("all_items.json");
const dlc = readJson("dlc_items.json");
const alteredArmor = readJson("altered_armor.json");
const eventflagBst = readJson("eventflag_bst.json");
const extraInventory = {
  tools: readJson("tools.json").tools,
  gestures: readJson("gestures.json").gestures,
  crystal_tears: readJson("crystal_tears.json").crystal_tears,
};

const categories = [
  "armament",
  "armor",
  "talisman",
  "ashesOfWar",
  "magic",
  "spiritAshes",
  "tools",
  "gestures",
  "crystal_tears",
];

const categoryNames = {
  armament: "weapon",
  armor: "armor",
  talisman: "talisman",
  ashesOfWar: "ash",
  magic: "spell",
  spiritAshes: "spirit",
  tools: "consumable",
  gestures: "gesture",
  crystal_tears: "crystal",
};

const ids = {};
const addItems = (category, values) => {
  if (!values || Array.isArray(values)) return;
  for (const [id, item] of Object.entries(values)) {
    if (!item || !item.name) continue;
    ids[id.toUpperCase()] = { name: item.name, category };
  }
};

for (const category of categories) {
  addItems(categoryNames[category], base[category]);
  addItems(categoryNames[category], dlc[category]);
  addItems(categoryNames[category], extraInventory[category]);
}
addItems("armor", alteredArmor);

// Permanent upgrades and key items omitted by the achievement-focused source
// database. These IDs are the raw EquipParamGoods IDs used by the save.
const permanentItems = {
  "4000271A": { name: "Golden Seed", category: "golden" },
  "40002724": { name: "Sacred Tear", category: "tear" },
  "4000272E": { name: "Memory Stone", category: "memory" },
  "40001FF9": { name: "Larval Tear", category: "larval" },
  "401EA3E1": { name: "Larval Tear", category: "larval" },
  "4000230A": { name: "Iron Whetblade", category: "whetblade" },
  "4000230B": { name: "Red-Hot Whetblade", category: "whetblade" },
  "4000230C": { name: "Sanctified Whetblade", category: "whetblade" },
  "4000230D": { name: "Glintstone Whetblade", category: "whetblade" },
  "4000230E": { name: "Black Whetblade", category: "whetblade" },
};
Object.assign(ids, permanentItems);

const payload = {
  generated: new Date().toISOString(),
  ids,
  eventflagBst,
};

const output = `/* Generated from the MIT-licensed Elden Ring Automatic Checklist data. */\nwindow.APOLLO_SAVE_DATA=${JSON.stringify(payload)};\n`;
fs.writeFileSync(path.join(root, "save-data.js"), output, "utf8");
console.log(`Generated save-data.js with ${Object.keys(ids).length} item IDs.`);
