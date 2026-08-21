import fs from "node:fs";
import vm from "node:vm";

globalThis.window = globalThis;
const root = new URL("./", import.meta.url);
for (const name of ["markers.js", "save-data.js", "pickup-flags.js", "save-reader.js"]) {
  let source = fs.readFileSync(new URL(name, root), "utf8");
  if (name === "markers.js") source += "\n;globalThis.__markers = MARKERS;";
  vm.runInThisContext(source, { filename: name });
}

const savePath = process.argv[2];
if (!savePath) throw new Error("Pass an ER0000.sl2 path.");
const file = fs.readFileSync(savePath);
const arrayBuffer = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
const inspected = ApolloSaveReader.inspect(arrayBuffer);
const slotIndex = inspected.names.findIndex((name) => name.toLowerCase() === "apollo");
if (slotIndex < 0) throw new Error(`Apollo was not found. Slots: ${inspected.names.filter(Boolean).join(", ")}`);
const result = ApolloSaveReader.parseSlot(inspected, slotIndex, globalThis.__markers);
const byCategory = {};
for (const marker of globalThis.__markers) {
  if (!result.exact.has(marker.id) && !result.ambiguous.has(marker.id)) continue;
  byCategory[marker.cat] ||= { exact: 0, ambiguous: 0, total: 0, names: [] };
  byCategory[marker.cat][result.exact.has(marker.id) ? "exact" : "ambiguous"] += 1;
  byCategory[marker.cat].names.push(marker.name);
}
for (const marker of globalThis.__markers) {
  byCategory[marker.cat] ||= { exact: 0, ambiguous: 0, total: 0, names: [] };
  byCategory[marker.cat].total += 1;
}
console.log(JSON.stringify({
  character: result.character,
  slot: slotIndex + 1,
  exact: result.exact.size,
  ambiguous: result.ambiguous.size,
  recognizedNames: result.ownedNames.size,
  categoryFlagCounts: result.categoryFlagCounts,
  unknownCategories: [...result.unknownCategories],
  permanent: Object.fromEntries(Object.entries(byCategory).filter(([key]) => ["golden", "tear", "crystal", "greatrune", "larval", "memory", "whetblade"].includes(key))),
}, null, 2));
