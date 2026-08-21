(function (root) {
  "use strict";

  const SLOT_BOUNDS = [
    [0x00000310, 0x00280310],
    [0x00280320, 0x00500320],
    [0x00500330, 0x00780330],
    [0x00780340, 0x00a00340],
    [0x00a00350, 0x00c80350],
    [0x00c80360, 0x00f00360],
    [0x00f00370, 0x01180370],
    [0x01180380, 0x01400380],
    [0x01400390, 0x01680390],
    [0x016803a0, 0x019003a0],
  ];
  const NAME_OFFSETS = [
    0x1901d0e, 0x1901f5a, 0x19021a6, 0x19023f2, 0x190263e,
    0x190288a, 0x1902ad6, 0x1902d22, 0x1902f6e, 0x19031ba,
  ];
  const PATTERN = new Uint8Array([0xb0, 0xad, 0x01, 0x00, 0x01, 0xff, 0xff, 0xff]);
  const DLC_PATTERN = new Uint8Array([0xb0, 0xad, 0x01, 0x00, 0x01]);
  const ZERO_RUN = new Uint8Array(50);
  const ITEM_CATEGORIES = new Set([
    "weapon", "consumable", "armor", "talisman", "spirit", "ash", "spell", "golden",
    "tear", "crystal", "greatrune", "larval", "memory", "whetblade",
  ]);

  const data = () => root.APOLLO_SAVE_DATA || { ids: {}, eventflagBst: {} };
  const pickupData = () => root.APOLLO_PICKUP_FLAGS || { markerFlags: {}, allCategoryFlags: {}, unknownWhenEmpty: [] };

  function findBytes(haystack, needle, start = 0) {
    outer: for (let i = start; i <= haystack.length - needle.length; i += 1) {
      for (let j = 0; j < needle.length; j += 1) {
        if (haystack[i + j] !== needle[j]) continue outer;
      }
      return i;
    }
    return -1;
  }

  function readNames(bytes) {
    const decoder = new TextDecoder("utf-16le");
    return NAME_OFFSETS.map((offset) => {
      if (offset + 32 > bytes.length) return "";
      return decoder.decode(bytes.subarray(offset, offset + 32)).replace(/\0/g, "").trim();
    });
  }

  function getSlots(bytes) {
    return SLOT_BOUNDS.map(([start, end]) => bytes.subarray(start, end));
  }

  function getInventoryBytes(slot) {
    let index = findBytes(slot, PATTERN);
    let chunkSize = 16;
    if (index >= 0) {
      index += PATTERN.length + 8;
    } else {
      index = findBytes(slot, DLC_PATTERN);
      if (index < 0) throw new Error("Could not find this slot's inventory table.");
      index += DLC_PATTERN.length + 3;
      chunkSize = 8;
    }
    const endRun = findBytes(slot, ZERO_RUN, index);
    if (endRun < 0) throw new Error("Could not find the end of this slot's inventory table.");
    return { bytes: slot.subarray(index, endRun + 6), chunkSize };
  }

  function itemIdFromChunk(chunk) {
    let result = "";
    for (let i = 3; i >= 0; i -= 1) result += chunk[i].toString(16).padStart(2, "0");
    return result.toUpperCase();
  }

  function decodeInventory(slot) {
    const inventory = getInventoryBytes(slot);
    const owned = new Map();
    const categoryCounts = {};
    for (let i = 0; i + 4 <= inventory.bytes.length; i += inventory.chunkSize) {
      const id = itemIdFromChunk(inventory.bytes.subarray(i, i + 4));
      const item = data().ids[id];
      if (!item) continue;
      owned.set(normalizeName(item.name), item.name);
      categoryCounts[item.category] = (categoryCounts[item.category] || 0) + 1;
    }
    return { owned, categoryCounts };
  }

  function getEventFlags(slot) {
    let offset = 0;
    const view = new DataView(slot.buffer, slot.byteOffset, slot.byteLength);
    offset += 4 + 4 + 0x18;
    for (let i = 0; i < 0x1400; i += 1) {
      if (offset + 8 > slot.length) throw new Error("The save slot ended while reading item handles.");
      const itemId = view.getUint32(offset + 4, true);
      offset += 8;
      if (itemId !== 0 && (itemId & 0xf0000000) === 0) offset += 13;
      else if (itemId !== 0 && (itemId & 0xf0000000) === 0x10000000) offset += 8;
    }
    offset += 432 + 0xd0 + 88 + 116 + 88;
    offset += 4 + (0xa80 * 12) + 4 + (0x180 * 12) + 4 + 4;
    offset += 116 + 140 + 24;
    const projectileCount = view.getInt32(offset, true);
    offset += 4 + (projectileCount * 8);
    offset += 156 + 8 + 4 + 0x12f;
    offset += 4 + (0x780 * 12) + 4 + (0x80 * 12) + 4 + 4;
    offset += 256;
    const regionsCount = view.getUint32(offset, true);
    offset += 4 + (regionsCount * 4);
    offset += 40 + 77 + 0x1008 + 0x34;
    offset += 4 + 4 + (0x1b58 * 16);
    offset += 0x408 + 0x1d;
    const end = offset + 0x1bf99f;
    if (end > slot.length) throw new Error("This save version has an unfamiliar event-flag layout.");
    return slot.subarray(offset, end);
  }

  function getFlag(eventFlags, eventId) {
    const block = Math.floor(eventId / 1000);
    const bst = data().eventflagBst[String(block)];
    if (bst === undefined) return false;
    const bytePos = (bst * 125) + Math.floor((eventId % 1000) / 8);
    const bitIndex = 7 - (eventId % 8);
    return bytePos < eventFlags.length && (eventFlags[bytePos] & (1 << bitIndex)) !== 0;
  }

  function normalizeName(value) {
    return String(value || "")
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[’‘]/g, "'")
      .replace(/^ash of war:\s*/i, "ash of war: ")
      .replace(/\s*\+\d+$/, "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  function validateSave(bytes) {
    return bytes.length >= 0x19003a0 && String.fromCharCode(...bytes.subarray(0, 4)) === "BND4";
  }

  function inspect(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    if (!validateSave(bytes)) throw new Error("That is not a valid Elden Ring .sl2/.co2 save.");
    return { bytes, names: readNames(bytes), slots: getSlots(bytes) };
  }

  function parseSlot(inspected, slotIndex, markers) {
    if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex > 9) throw new Error("Choose a character slot.");
    const slot = inspected.slots[slotIndex];
    const inventory = decodeInventory(slot);
    const eventFlags = getEventFlags(slot);
    const exact = new Set();
    const ambiguous = new Set();
    const markerNames = new Map();
    const categoryFlagCounts = {};

    for (const marker of markers) {
      if (!ITEM_CATEGORIES.has(marker.cat)) continue;
      const key = normalizeName(marker.name);
      if (!markerNames.has(key)) markerNames.set(key, []);
      markerNames.get(key).push(marker);
    }

    for (const marker of markers) {
      const markerEventFlags = pickupData().markerFlags[marker.id];
      const flagList = Array.isArray(markerEventFlags)
        ? markerEventFlags
        : (markerEventFlags ? [markerEventFlags] : []);
      if (flagList.some((eventId) => getFlag(eventFlags, Number(eventId)))) {
        exact.add(marker.id);
        continue;
      }
      if (marker.cat === "grace" && /^g\d+$/.test(marker.id)) {
        if (getFlag(eventFlags, Number(marker.id.slice(1)))) exact.add(marker.id);
        continue;
      }
      if (marker.cat === "boss" && /^b\d+$/.test(marker.id)) {
        if (getFlag(eventFlags, Number(marker.id.slice(1)))) exact.add(marker.id);
        continue;
      }
      if (!ITEM_CATEGORIES.has(marker.cat)) continue;
      const key = normalizeName(marker.name);
      if (!inventory.owned.has(key)) continue;
      const sameName = markerNames.get(key) || [];
      if (sameName.length === 1) exact.add(marker.id);
      else ambiguous.add(marker.id);
    }

    for (const [category, flagIds] of Object.entries(pickupData().allCategoryFlags || {})) {
      categoryFlagCounts[category] = flagIds.reduce(
        (count, eventId) => count + (getFlag(eventFlags, Number(eventId)) ? 1 : 0),
        0,
      );
    }

    // Memory Stones persist as progress flags, but the seven flags do not
    // identify which matching map pin supplied the stack. The user chose to
    // treat those duplicate/ambiguous locations as cleared and hide them.
    if ((categoryFlagCounts.memory || 0) > 0) {
      for (const marker of markers) {
        if (marker.cat === "memory" && !exact.has(marker.id)) ambiguous.add(marker.id);
      }
    }

    const inventoryCategories = new Set();
    for (const item of data().ids ? Object.values(data().ids) : []) {
      if (item && item.category && inventory.owned.has(normalizeName(item.name))) inventoryCategories.add(item.category);
    }
    const unknownCategories = new Set();
    for (const category of pickupData().unknownWhenEmpty || []) {
      if ((categoryFlagCounts[category] || 0) === 0 && !inventoryCategories.has(category)) unknownCategories.add(category);
    }

    return {
      character: inspected.names[slotIndex] || `Slot ${slotIndex + 1}`,
      slotIndex,
      exact,
      ambiguous,
      ownedNames: inventory.owned,
      categoryCounts: inventory.categoryCounts,
      categoryFlagCounts,
      unknownCategories,
    };
  }

  root.ApolloSaveReader = { inspect, parseSlot, normalizeName, getFlag };
  if (typeof module !== "undefined" && module.exports) module.exports = root.ApolloSaveReader;
})(typeof window !== "undefined" ? window : globalThis);
