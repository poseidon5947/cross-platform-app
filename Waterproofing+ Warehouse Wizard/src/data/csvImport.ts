import { applyCostChangeFlag, id, normalizeMaterialUnit, stepForMaterialUnit } from "../domain/business";
import type { Category, ImportReport, Material } from "../types";

const categoryAliases: Record<string, Category> = {
  waterproofing: "waterproofing",
  "blindside waterproofing": "waterproofing",
  tanking: "waterproofing",
  conventional: "waterproofing",
  blindside: "waterproofing",
  // Drainage, Termination & Fasteners and Shop were retired from the chips on
  // 3 December. The aliases stay, pointed at where the live catalogue already
  // files those products, so a re-import of her workbook does not start
  // skipping rows with "Unknown category". All 12 drain products and the
  // termination bar are Waterproofing; the rags and garbage bags that used to
  // sit in Shop are Consumables.
  drainage: "waterproofing",
  "drainage & protection": "waterproofing",
  caulking: "caulking",
  "caulking & sealants": "caulking",
  insulation: "insulation",
  "crack injection": "crack_injection",
  injection: "crack_injection",
  "traffic coatings": "traffic_coatings",
  traffic: "traffic_coatings",
  "termination & fasteners": "waterproofing",
  fasteners: "waterproofing",
  consumables: "consumables",
  "consumables & prep": "consumables",
  ppe: "ppe",
  shop: "consumables",
};

function normalize(value: string) {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

export function parseCsv(text: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];
    if (char === '"' && quoted && next === '"') {
      cell += '"';
      index += 1;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === "," && !quoted) {
      row.push(cell);
      cell = "";
    } else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && next === "\n") index += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((item) => item.some((value) => value.trim()));
}

function pick(row: Record<string, string>, names: string[]) {
  for (const name of names) {
    const value = row[normalize(name)];
    if (value != null && value.trim() !== "") return value.trim();
  }
  return "";
}

function num(value: string, fallback = 0) {
  if (!value) return fallback;
  const parsed = Number(value.replace(/[$,]/g, ""));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function categoryFrom(value: string): Category | null {
  return categoryAliases[normalize(value)] ?? null;
}

export function validateMaterialsCsv(text: string, existing: Material[] = []): ImportReport {
  const rows = parseCsv(text);
  const [headers, ...body] = rows;
  if (!headers) return { imported: 0, skipped: [{ row: 1, reason: "CSV is empty" }], materials: [] };
  const normalizedHeaders = headers.map(normalize);
  const onHandAliases = ["on hand", "on hand (current quantity)", "qty", "column j"];
  const hasOnHandColumn = normalizedHeaders.some((header) => onHandAliases.includes(header));
  const hasVendorColumn = normalizedHeaders.includes("vendor");
  // A column that is not in the sheet must not overwrite what an existing
  // material already has (same rule as the materials-import edge function).
  const has = (aliases: string[]) => aliases.some((alias) => normalizedHeaders.includes(normalize(alias)));
  const unitAliases = ["unit", "unit (locked)", "locked unit"];
  const packAliases = ["pack", "units per", "vendor", "secondary supplier"];
  const palletAliases = ["units per pallet", "units_per_pallet"];
  const materials: Material[] = [];
  const skipped: ImportReport["skipped"] = [];
  const existingByName = new Map(existing.map((material) => [normalize(material.name), material]));

  body.forEach((values, index) => {
    const record = Object.fromEntries(normalizedHeaders.map((header, col) => [header, values[col] ?? ""]));
    const name = pick(record, ["name", "inventory", "material", "item"]);
    const categoryLabel = pick(record, ["category"]) || pick(record, ["service"]);
    // A sheet with no Category column can still update a material we already
    // know; only a new material has nowhere else to take its category from.
    const category = categoryFrom(categoryLabel) ?? (categoryLabel ? undefined : existingByName.get(normalize(name))?.category);
    const existingMaterial = existingByName.get(normalize(name));
    const unitInput = pick(record, unitAliases);
    const unitRaw = unitInput || existingMaterial?.unit || "Unit";
    const unit = normalizeMaterialUnit(unitRaw);

    if (!name) skipped.push({ row: index + 2, reason: "Missing material name" });
    else if (!category) skipped.push({ row: index + 2, reason: categoryLabel ? `Unknown category '${categoryLabel}'` : "New material needs a Category column" });
    else if (!unit) skipped.push({ row: index + 2, reason: `Invalid locked unit '${unitRaw}'. Use Unit, Roll, Drum, Box, or Sausage.` });
    else {
      const onHandRaw = pick(record, onHandAliases);
      materials.push(applyCostChangeFlag(existingMaterial, {
        id: existingMaterial?.id ?? (pick(record, ["inventory id", "sku", "id"]) || id("m")),
        name,
        category,
        unit,
        step: stepForMaterialUnit(unit),
        pack: has(packAliases) ? pick(record, packAliases) : existingMaterial?.pack ?? "",
        unitsPerPallet: has(palletAliases) ? num(pick(record, palletAliases), 0) : existingMaterial?.unitsPerPallet ?? 0,
        cost: num(pick(record, ["cost", "unit cost ($)", "unit cost"]), existingMaterial?.cost ?? 0),
        strictTracking: hasOnHandColumn ? Boolean(onHandRaw.trim()) : existingMaterial?.strictTracking ?? true,
        qty: existingMaterial?.qty ?? num(pick(record, ["on hand", "on hand (current quantity)", "qty"]), 0),
        reorderPoint: num(pick(record, ["reorder", "reorder point", "reorder at (3 remaining in inventory)"]), existingMaterial?.reorderPoint ?? 3),
        bin: pick(record, ["bin", "warehouse location", "location"]) || existingMaterial?.bin || "",
        isTremco: hasVendorColumn ? /tremco/i.test(pick(record, ["vendor"])) : existingMaterial?.isTremco ?? false,
      }));
    }
  });

  return { imported: materials.length, skipped, materials };
}
