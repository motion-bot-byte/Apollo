/*
  AtlasFromSouls — Full Snapshot Export Override

  Drop this file beside index.html.
  It replaces the existing Export button behaviour with a richer snapshot.
  It is read-only: it never writes to ER0000.sl2.
*/
(function () {
  "use strict";

  function jsonClone(value, fallback) {
    try {
      return JSON.parse(JSON.stringify(value));
    } catch (_) {
      return fallback;
    }
  }

  function truthyKeys(obj) {
    return Object.keys(obj || {}).filter(key => !!obj[key]);
  }

  function getMarker(id) {
    try {
      const list = (typeof MARKERS !== "undefined" && Array.isArray(MARKERS)) ? MARKERS : [];
      const m = list.find(x => x.id === id);
      if (!m) return { id };
      return {
        id: m.id,
        category: m.cat || null,
        name: m.name || null,
        map: m.master || null,
        px: m.px ?? null,
        py: m.py ?? null,
        description: m.desc || ""
      };
    } catch (_) {
      return { id };
    }
  }

  function getCharacter() {
    let slotIndex = null;
    let name = null;

    try {
      if (typeof saveSlot !== "undefined" && saveSlot) {
        const parsed = Number(saveSlot.value);
        if (Number.isFinite(parsed)) slotIndex = parsed;

        const option =
          saveSlot.options && saveSlot.selectedIndex >= 0
            ? saveSlot.options[saveSlot.selectedIndex]
            : null;

        if (option) {
          const text = String(option.textContent || "").trim();
          name = text.replace(/\s+—\s+slot\s+\d+\s*$/i, "").trim() || null;
        }
      }

      if (
        !name &&
        typeof inspectedSave !== "undefined" &&
        inspectedSave &&
        slotIndex !== null &&
        inspectedSave.names
      ) {
        name = inspectedSave.names[slotIndex] || null;
      }
    } catch (_) {}

    return {
      saveLinked: !!(typeof inspectedSave !== "undefined" && inspectedSave),
      name,
      slotIndex,
      slotNumber: slotIndex === null ? null : slotIndex + 1
    };
  }

  function getOwnedItems() {
    try {
      if (
        typeof linkedOwnedNames === "undefined" ||
        !(linkedOwnedNames instanceof Map)
      ) return [];

      return Array.from(linkedOwnedNames.entries())
        .map(([normalizedName, name]) => ({ normalizedName, name }))
        .sort((a, b) => String(a.name).localeCompare(String(b.name)));
    } catch (_) {
      return [];
    }
  }

  function getQuestData() {
    const raw =
      typeof qsave !== "undefined"
        ? jsonClone(qsave, { shown: {}, done: {} })
        : { shown: {}, done: {} };

    const defs =
      typeof QL !== "undefined" && Array.isArray(QL)
        ? QL
        : (window.QUESTLINES || []);

    const summary = defs.map(q => {
      const doneMap = (raw.done && raw.done[q.id]) || {};
      const completedSteps = Object.keys(doneMap)
        .filter(n => !!doneMap[n])
        .map(Number)
        .sort((a, b) => a - b);

      const next = (q.steps || []).find(
        step => !completedSteps.includes(Number(step.n))
      );

      return {
        id: q.id,
        name: q.name,
        phase: q.phase ?? null,
        shown: !!(raw.shown && raw.shown[q.id]),
        completedSteps,
        completedCount: completedSteps.length,
        totalSteps: (q.steps || []).length,
        nextStep: next
          ? {
              n: next.n,
              title: next.title,
              kind: next.kind || "",
              map: next.master || "",
              description: next.desc || "",
              warning: next.warn || "",
              reward: next.reward || ""
            }
          : null
      };
    });

    return { raw, summary };
  }

  function buildSnapshot() {
    const manualFound =
      typeof found !== "undefined" ? jsonClone(found, {}) : {};

    const manualCollection =
      typeof collectionFound !== "undefined"
        ? jsonClone(collectionFound, {})
        : {};

    const exactIds =
      typeof saveDetected !== "undefined"
        ? truthyKeys(saveDetected)
        : [];

    const ambiguousIds =
      typeof saveAmbiguous !== "undefined"
        ? truthyKeys(saveAmbiguous)
        : [];

    const unknownCategories =
      typeof saveUnknownCategories !== "undefined"
        ? truthyKeys(saveUnknownCategories)
        : [];

    const manualIds = truthyKeys(manualFound);

    return {
      schema: "atlasfromsouls-full-snapshot-v1",
      generatedAt: new Date().toISOString(),

      app: {
        name: "AtlasFromSouls",
        title: document.title,
        readOnly: true
      },

      character: getCharacter(),

      progress: {
        manual: {
          foundMarkerIds: manualIds,
          foundMarkers: manualIds.map(getMarker),
          collectionOverrides: manualCollection
        },

        automatic: {
          exactMarkerIds: exactIds,
          exactMarkers: exactIds.map(getMarker),
          ambiguousMarkerIds: ambiguousIds,
          ambiguousMarkers: ambiguousIds.map(getMarker),
          unknownCategories,
          ownedItems: getOwnedItems()
        },

        quests: getQuestData()
      },

      view: {
        activeMap:
          typeof activeBase !== "undefined" ? activeBase : null,
        hideFound:
          typeof hideFound !== "undefined" ? !!hideFound : null
      },

      counts: {
        manualMarkers: manualIds.length,
        exactDetectedMarkers: exactIds.length,
        ambiguousDetectedMarkers: ambiguousIds.length,
        recognizedOwnedItems: getOwnedItems().length
      },

      // Kept so the old manual-progress structure is still recoverable.
      compatibility: {
        legacyFound: manualFound
      }
    };
  }

  function downloadSnapshot() {
    try {
      const snapshot = buildSnapshot();
      const safeCharacter = snapshot.character.name
        ? snapshot.character.name.replace(/[^\w.-]+/g, "_")
        : "progress";

      const filename = `AtlasFromSouls-${safeCharacter}-snapshot.json`;

      const blob = new Blob(
        [JSON.stringify(snapshot, null, 2)],
        { type: "application/json" }
      );

      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();

      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      console.error("AtlasFromSouls full export failed:", err);
      alert("Full export failed: " + (err && err.message ? err.message : err));
    }
  }

  function install() {
    const btn = document.getElementById("exportBtn");
    if (!btn) {
      console.warn("AtlasFromSouls exporter: exportBtn not found.");
      return;
    }

    // index.html's own handler was registered first; this replaces it.
    btn.onclick = downloadSnapshot;
    btn.title = "Export full AtlasFromSouls snapshot";
    console.info("AtlasFromSouls full snapshot exporter active.");
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", install, { once: true });
  } else {
    install();
  }
})();
