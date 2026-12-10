import { db } from "@/lib/db";

/** Fields that use remember-value combo boxes in the auction form. */
export const COMBO_FIELDS = [
  "make",
  "model",
  "year",
  "color",
  "condition",
  "climateControl",
  "fuelType",
  "gearbox",
  "drivenAxle",
] as const;

export type ComboField = (typeof COMBO_FIELDS)[number];

/** Built-in starter values shown even before an admin has added any. */
export const DEFAULT_OPTIONS: Record<ComboField, string[]> = {
  make: [],
  model: [],
  year: [],
  color: ["Must", "Valge", "Hall", "Hõbedane", "Sinine", "Punane", "Roheline", "Pruun", "Beež"],
  condition: ["Kasutatud", "Kasutatud, avariiline", "Uus", "Korras"],
  climateControl: ["Kliimaautomaatik", "Konditsioneer", "Manuaalne kliima"],
  fuelType: ["Bensiin", "Diisel", "Elekter", "Hübriid", "Gaas"],
  gearbox: ["Manuaal", "Automaat", "Poolautomaat"],
  drivenAxle: ["Esivedu", "Tagavedu", "4x4"],
};

/** Remembered (admin-added) + default values per combo field, de-duplicated. */
export async function getFieldOptions(): Promise<Record<ComboField, string[]>> {
  let stored: { field: string; value: string }[] = [];
  try {
    stored = await db.fieldOption.findMany({
      orderBy: { value: "asc" },
      select: { field: true, value: true },
    });
  } catch {
    stored = [];
  }
  const out = {} as Record<ComboField, string[]>;
  for (const f of COMBO_FIELDS) {
    const remembered = stored.filter((s) => s.field === f).map((s) => s.value);
    out[f] = [...new Set([...DEFAULT_OPTIONS[f], ...remembered])];
  }
  return out;
}

/** Persist any new combo-field values so they appear in future dropdowns. */
export async function rememberFieldValues(
  values: Partial<Record<ComboField, string | number | null | undefined>>,
) {
  const rows: { field: string; value: string }[] = [];
  for (const f of COMBO_FIELDS) {
    const v = values[f];
    const value = v == null ? "" : String(v).trim();
    if (value) rows.push({ field: f, value });
  }
  if (rows.length === 0) return;
  await Promise.all(
    rows.map((r) =>
      db.fieldOption
        .upsert({
          where: { field_value: { field: r.field, value: r.value } },
          create: r,
          update: {},
        })
        .catch(() => null),
    ),
  );
}
