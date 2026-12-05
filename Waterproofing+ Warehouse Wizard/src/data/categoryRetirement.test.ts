/**
 * Retiring three inventory categories.
 *
 * Tara, 3 December 2026: "Please remove the following categories from
 * inventory: Drainage, Termination and fasteners, Shop".
 *
 * The chips were built straight from categoryLabels, so the obvious way to do
 * this is to delete the three entries - and that breaks the Inventory tab. A
 * product's row prints categoryLabels[material.category] and calls .slice() on
 * it, and fifteen products are still filed under Shop. Deleting the label
 * renders undefined and throws, taking the whole tab with it, for archived
 * products as much as live ones.
 *
 * So a retired category keeps its label and loses its place in the lists, the
 * same way an archived job or a sold truck does. These pin both halves, and
 * the <select> trap in the middle of them.
 */
import { describe, expect, it } from "vitest";
import { categoryChoices, categoryLabels } from "./seed";
import { validateMaterialsCsv } from "./csvImport";
import type { Category } from "../types";

const RETIRED: Category[] = ["drainage", "termination_fasteners", "shop"];

describe("the categories on offer", () => {
  it("no longer offers the three she asked to remove", () => {
    for (const retired of RETIRED) expect(categoryChoices()).not.toContain(retired);
  });

  it("still offers the other seven", () => {
    expect(categoryChoices()).toEqual([
      "waterproofing", "caulking", "insulation", "crack_injection",
      "traffic_coatings", "consumables", "ppe",
    ]);
  });

  it("keeps every label, so a product still filed under one can be drawn", () => {
    // The Inventory tab does categoryLabels[material.category].slice(0, 2).
    for (const retired of RETIRED) {
      expect(categoryLabels[retired]).toBeTruthy();
      expect(() => categoryLabels[retired].slice(0, 2)).not.toThrow();
    }
  });
});

describe("editing a product that is still in a retired category", () => {
  it("offers its own category, so saving cannot silently re-file it", () => {
    // A <select> whose value matches no option shows the first one instead -
    // Waterproofing - and the next Save writes that. Fifteen archived Shop
    // products would have walked into Waterproofing one edit at a time.
    expect(categoryChoices("shop")).toContain("shop");
  });

  it("puts it in its place in the list rather than on the end", () => {
    expect(categoryChoices("shop")).toEqual([...categoryChoices(), "shop"]);
    expect(categoryChoices("drainage")).toEqual(["waterproofing", "drainage", ...categoryChoices().slice(1)]);
  });

  it("does not drag a retired category in for an unrelated product", () => {
    expect(categoryChoices("waterproofing")).toEqual(categoryChoices());
  });
});

describe("importing her workbook after the change", () => {
  const csv = (category: string) => [
    "Inventory,Category,Unit (locked),Unit Cost ($),On Hand (current quantity),Reorder At (3 remaining in inventory),Warehouse Location",
    `Drainstar drain mat,${category},Roll,$180.00,4,3,Yard 2`,
  ].join("\n");

  it("files a Drainage row under Waterproofing instead of skipping it", () => {
    // Her sheet still names the old categories. Dropping the alias would have
    // turned every one of those rows into "Unknown category 'Drainage'".
    const report = validateMaterialsCsv(csv("Drainage"), []);
    expect(report.skipped).toEqual([]);
    expect(report.materials[0].category).toBe("waterproofing");
  });

  it("does the same for Termination & Fasteners", () => {
    const report = validateMaterialsCsv(csv("Termination & Fasteners"), []);
    expect(report.skipped).toEqual([]);
    expect(report.materials[0].category).toBe("waterproofing");
  });

  it("sends a Shop row to Consumables", () => {
    const report = validateMaterialsCsv(csv("Shop"), []);
    expect(report.skipped).toEqual([]);
    expect(report.materials[0].category).toBe("consumables");
  });

  it("never imports a product into a category that is no longer offered", () => {
    for (const label of ["Drainage", "Drainage & Protection", "Termination & Fasteners", "Fasteners", "Shop"]) {
      const report = validateMaterialsCsv(csv(label), []);
      expect(categoryChoices()).toContain(report.materials[0].category);
    }
  });

  it("still reports a category it has never heard of", () => {
    const report = validateMaterialsCsv(csv("Scaffolding"), []);
    expect(report.skipped[0].reason).toMatch(/Unknown category 'Scaffolding'/);
  });
});
