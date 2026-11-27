/**
 * P51 跨会话图形配方持久层（`form_figure_recipes`）。
 *
 * 规则：
 * - 以 `(form_id, item_id)` 为主键幂等覆盖写，绝不触碰追加式 `form_versions`；
 * - 归属条件 `teacher_id = ?` 直接进入 SQL；
 * - 读取时对单行 JSON / Schema 损坏做隔离容错：坏行优雅跳过，绝不拖垮其它配方或整份表单展示。
 */

import {
  figureAnnotationSchema,
  figureLegendItemSchema,
  figureSpecSchema,
  isFigureAnyTemplateId,
  validateFigureSpec,
  type FigureAnnotation,
  type FigureLegendItem,
  type FigureRecipeRecord,
} from "@intentform/schema";

import type { Db } from "./index.ts";

export interface FigureRecipeRow {
  readonly form_id: string;
  readonly item_id: string;
  readonly teacher_id: string;
  readonly asset_id: string;
  readonly template_id: string;
  readonly template_version: string;
  readonly spec_json: string;
  readonly alt: string;
  readonly legend_json: string;
  readonly annotations_json: string;
  readonly updated_at: string;
}

export function upsertFigureRecipe(db: Db, row: FigureRecipeRow): void {
  db.prepare(
    `INSERT INTO form_figure_recipes (
       form_id, item_id, teacher_id, asset_id, template_id, template_version,
       spec_json, alt, legend_json, annotations_json, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(form_id, item_id) DO UPDATE SET
       teacher_id = excluded.teacher_id,
       asset_id = excluded.asset_id,
       template_id = excluded.template_id,
       template_version = excluded.template_version,
       spec_json = excluded.spec_json,
       alt = excluded.alt,
       legend_json = excluded.legend_json,
       annotations_json = excluded.annotations_json,
       updated_at = excluded.updated_at`,
  ).run(
    row.form_id,
    row.item_id,
    row.teacher_id,
    row.asset_id,
    row.template_id,
    row.template_version,
    row.spec_json,
    row.alt,
    row.legend_json,
    row.annotations_json,
    row.updated_at,
  );
}

function parseLegendArray(rawJson: string): readonly FigureLegendItem[] | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(rawJson);
  } catch {
    return undefined;
  }
  if (!Array.isArray(raw)) return undefined;
  const items: FigureLegendItem[] = [];
  for (const entry of raw) {
    const parsed = figureLegendItemSchema.safeParse(entry);
    if (!parsed.success) return undefined;
    items.push(parsed.data);
  }
  return items;
}

function parseAnnotationArray(rawJson: string): readonly FigureAnnotation[] | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(rawJson);
  } catch {
    return undefined;
  }
  if (!Array.isArray(raw)) return undefined;
  const items: FigureAnnotation[] = [];
  for (const entry of raw) {
    const parsed = figureAnnotationSchema.safeParse(entry);
    if (!parsed.success) return undefined;
    items.push(parsed.data);
  }
  return items;
}

function parseRecipeRow(row: FigureRecipeRow): FigureRecipeRecord | undefined {
  if (!isFigureAnyTemplateId(row.template_id)) return undefined;

  let rawSpec: unknown;
  try {
    rawSpec = JSON.parse(row.spec_json);
  } catch {
    return undefined;
  }
  const specParsed = figureSpecSchema.safeParse(rawSpec);
  if (!specParsed.success) return undefined;
  if (specParsed.data.templateId !== row.template_id) return undefined;
  if (!validateFigureSpec(specParsed.data).ok) return undefined;

  const legend = parseLegendArray(row.legend_json);
  if (legend === undefined) return undefined;

  const annotations = parseAnnotationArray(row.annotations_json);
  if (annotations === undefined) return undefined;

  return {
    itemId: row.item_id,
    assetId: row.asset_id,
    templateId: row.template_id,
    templateVersion: row.template_version,
    spec: specParsed.data,
    alt: row.alt,
    legend,
    annotations,
    updatedAt: row.updated_at,
  };
}

export function listFigureRecipesByForm(
  db: Db,
  formId: string,
  teacherId: string,
): readonly FigureRecipeRecord[] {
  const rows = db
    .prepare<[string, string], FigureRecipeRow>(
      `SELECT form_id, item_id, teacher_id, asset_id, template_id, template_version,
              spec_json, alt, legend_json, annotations_json, updated_at
         FROM form_figure_recipes
        WHERE form_id = ? AND teacher_id = ?
        ORDER BY updated_at DESC, item_id ASC`,
    )
    .all(formId, teacherId);

  const records: FigureRecipeRecord[] = [];
  for (const row of rows) {
    const parsed = parseRecipeRow(row);
    if (parsed !== undefined) {
      records.push(parsed);
    }
  }
  return records;
}

export function deleteFigureRecipe(
  db: Db,
  formId: string,
  teacherId: string,
  itemId: string,
): boolean {
  const result = db
    .prepare(
      `DELETE FROM form_figure_recipes
        WHERE form_id = ? AND teacher_id = ? AND item_id = ?`,
    )
    .run(formId, teacherId, itemId);
  return result.changes > 0;
}
