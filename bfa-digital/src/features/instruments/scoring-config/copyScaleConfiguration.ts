import {
  createBaremo,
  createBaremoRange,
  createDimension,
  createScoringRule,
  listBaremoRanges,
  listBaremos,
  listDimensions,
  listOptionScores,
  listScoringRules,
  replaceOptionScores,
} from "../../../api/endpoints/instruments";
import type {
  Baremo,
  BaremoRange,
  Dimension,
  OptionScore,
  OptionScoreRowPayload,
  ScoringRule,
} from "../../../api/schemas/instruments";
import type { AccountScope } from "../../../store/accountScope";
import { normalizeCode } from "../document/adapters";

/**
 * Identidad de un ítem importado: ítem de origen ↔ ítem real del subtest destino. `targetItemId`
 * es null si aún no se conoce el id guardado (guardado parcial); `removed` indica que el usuario lo
 * eliminó del borrador antes de guardar (omisión intencional, no conflicto).
 */
export interface ScaleCopyItemMapping {
  sourceItemId: number;
  targetItemId: number | null;
  removed?: boolean;
}

export interface ScaleCopyOptionMapping {
  sourceOptionId: number;
  targetOptionId: number | null;
  removed?: boolean;
}

export interface CopySubtestScaleConfigurationInput {
  sourceVersionId: number;
  sourceSubtestId: number;
  targetVersionId: number;
  /** Id real del subtest destino (ya guardado). */
  targetSubtestId: number;
  /** Nombre para los mensajes. */
  targetSubtestLabel: string;
  /** Mapeo por identidad de ítems y opciones (no por código). */
  itemMap: readonly ScaleCopyItemMapping[];
  optionMap: readonly ScaleCopyOptionMapping[];
  /** Estrategia de la versión destino (estrategia de las reglas que se crean). */
  strategyId: number | null;
  canConfigureScoring: boolean;
  canConfigureBaremos: boolean;
  scope?: AccountScope;
}

export interface CopySubtestScaleConfigurationResult {
  createdDimensions: number;
  copiedRules: number;
  /** Filas de matriz nuevas o modificadas en esta ejecución. */
  copiedRows: number;
  copiedBaremos: number;
  copiedRanges: number;
  warnings: string[];
  /** Situaciones que el usuario debe resolver antes de reintentar. */
  conflicts: string[];
  /** Errores de red/API: la copia quedó a medias y se puede reanudar. */
  errors: string[];
  /** true solo si no hubo errores ni conflictos: únicamente entonces se retira el pendiente. */
  complete: boolean;
}

const codeKey = (value: string): string => normalizeCode(value);
const rowKey = (optionId: number, dimensionId: number): string => `${optionId}:${dimensionId}`;
const textKey = (value: string | null | undefined): string => (value ?? "").trim().toLowerCase();
/**
 * Identidad EXACTA de un rango: null y "" son equivalentes, la categoría se normaliza. Incluye el
 * orden porque (baremo, orden) es único en la base: un rango igual con otro orden haría fallar la
 * inserción de los faltantes.
 */
const rangeKey = (
  range: Pick<
    BaremoRange,
    "minScore" | "maxScore" | "category" | "percentile" | "interpretation" | "recommendation" | "order"
  >,
): string =>
  [
    range.order,
    range.minScore,
    range.maxScore,
    textKey(range.category),
    range.percentile ?? "",
    (range.interpretation ?? "").trim(),
    (range.recommendation ?? "").trim(),
  ].join("|");
/** Criterios normativos de un baremo: grupo, edades, sexo, carrera y vigencia. */
const baremoCriteriaKey = (baremo: Baremo): string =>
  [
    textKey(baremo.normativeGroup),
    baremo.minAgeCriteria ?? "",
    baremo.maxAgeCriteria ?? "",
    baremo.sexCriteriaId ?? "",
    baremo.careerCriteriaId ?? "",
    baremo.validFrom ?? "",
    baremo.validTo ?? "",
  ].join("|");

function emptyResult(warnings: string[] = []): CopySubtestScaleConfigurationResult {
  return {
    createdDimensions: 0,
    copiedRules: 0,
    copiedRows: 0,
    copiedBaremos: 0,
    copiedRanges: 0,
    warnings,
    conflicts: [],
    errors: [],
    complete: true,
  };
}

function summarize(reasons: readonly string[]): string {
  const unique = Array.from(new Set(reasons));
  const shown = unique.slice(0, 3).join("; ");
  return unique.length > 3 ? `${shown}; …` : shown;
}

const sameRow = (a: OptionScore, b: OptionScoreRowPayload): boolean =>
  a.score === b.score && a.weight === (b.weight ?? 1) && a.active === (b.active ?? true);

/**
 * Copia las escalas, la matriz opción-escala y los baremos por escala de un subtest de origen al
 * subtest destino ya guardado. Ítems y opciones se mapean por identidad (`itemMap`/`optionMap`),
 * las escalas por código.
 *
 * Es idempotente y reanudable: reutiliza lo que ya existe y completa lo que falte.
 *  - Escalas: se reutiliza la del mismo código solo si está activa y es global o está asociada al
 *    subtest destino; si está inactiva o asociada a otro subtest es un conflicto (sus filas y baremos
 *    no se copian). Las escalas inactivas del origen no se copian (el backend ignora sus filas): sus
 *    filas y baremos se omiten con advertencia.
 *  - Matriz: se reutiliza la regla OPCION_DIMENSION activa con el mismo alcance (ítem o global) y se
 *    reemplazan sus filas por la unión de las actuales y las mapeadas (gana el origen).
 *  - Baremos: se reutiliza el del mismo código y escala solo si tiene los mismos criterios normativos
 *    y todos sus rangos existen idénticos en el origen; entonces se crean solo los rangos que falten.
 *    Cualquier otro baremo homónimo es un conflicto, detectado antes de escribir en él.
 * `complete` es false con cualquier error de red/API o conflicto.
 */
export async function copySubtestScaleConfiguration(
  input: CopySubtestScaleConfigurationInput,
): Promise<CopySubtestScaleConfigurationResult> {
  const {
    sourceVersionId,
    sourceSubtestId,
    targetVersionId,
    targetSubtestId,
    targetSubtestLabel: subtestLabel,
    itemMap,
    optionMap,
    strategyId,
    canConfigureScoring,
    canConfigureBaremos,
    scope,
  } = input;

  if (!canConfigureScoring) {
    return emptyResult([
      "Las escalas, la matriz opción-escala y los baremos por escala no se copiaron porque no cuentas con el permiso CALIFICACION_CONFIGURAR.",
    ]);
  }

  const result = emptyResult();
  const { warnings, conflicts } = result;
  const itemByRef = new Map(itemMap.map((entry) => [entry.sourceItemId, entry]));
  const optionByRef = new Map(optionMap.map((entry) => [entry.sourceOptionId, entry]));

  try {
    // a) Reglas OPCION_DIMENSION activas del origen y sus filas.
    scope?.assertCurrent();
    const sourceRules: ScoringRule[] = (await listScoringRules(sourceSubtestId)).filter(
      (rule) => rule.active && rule.ruleType === "OPCION_DIMENSION",
    );
    const rowsByRuleId = new Map<number, OptionScore[]>();
    for (const rule of sourceRules) {
      scope?.assertCurrent();
      rowsByRuleId.set(rule.id, await listOptionScores(rule.id));
    }

    // b) Escalas relevantes del origen.
    scope?.assertCurrent();
    const sourceDimensions = await listDimensions(sourceVersionId);
    const referencedIds = new Set<number>();
    for (const rows of rowsByRuleId.values()) {
      for (const row of rows) referencedIds.add(row.dimensionId);
    }
    const relatedDimensions = sourceDimensions
      .filter((dimension) => referencedIds.has(dimension.id) || dimension.subtestId === sourceSubtestId)
      .sort((a, b) => a.order - b.order || a.id - b.id);
    const relevantIds = new Set(relatedDimensions.map((dimension) => dimension.id));
    for (const id of referencedIds) {
      if (!relevantIds.has(id)) {
        warnings.push(`La escala #${id} usada por la matriz no existe en la versión de origen.`);
      }
    }
    // El backend ignora las escalas inactivas al calificar: no se copian (ni sus filas ni baremos).
    const inactiveSourceIds = new Set(
      relatedDimensions.filter((dimension) => !dimension.active).map((dimension) => dimension.id),
    );
    for (const dimension of relatedDimensions) {
      if (inactiveSourceIds.has(dimension.id)) {
        warnings.push(
          `La escala «${dimension.code}» está inactiva en el origen: no se copió ni tampoco sus filas de matriz y baremos.`,
        );
      }
    }
    const relevantDimensions = relatedDimensions.filter((dimension) => dimension.active);

    // c) Escalas en la versión destino: se reutilizan si son compatibles; si no, conflicto.
    const dimensionIdMap = new Map<number, number>();
    if (relevantDimensions.length > 0) {
      scope?.assertCurrent();
      const targetDimensions = await listDimensions(targetVersionId);
      const targetByCode = new Map<string, Dimension>();
      for (const dimension of targetDimensions) targetByCode.set(codeKey(dimension.code), dimension);
      let nextOrder = targetDimensions.reduce((max, dimension) => Math.max(max, dimension.order), 0);

      for (const dimension of relevantDimensions) {
        const boundToSource = dimension.subtestId === sourceSubtestId;
        const existing = targetByCode.get(codeKey(dimension.code));
        if (existing) {
          if (!existing.active) {
            conflicts.push(
              `La escala «${existing.code}» existe inactiva en esta versión: actívala o cambia su código y reintenta la copia.`,
            );
            continue;
          }
          // Una escala asociada a otro subtest no se puede reutilizar, sea la de origen global o no.
          if (existing.subtestId !== null && existing.subtestId !== targetSubtestId) {
            conflicts.push(
              `La escala «${existing.code}» de esta versión está asociada a otro subtest: cambia su código o su asociación y reintenta la copia.`,
            );
            continue;
          }
          if (boundToSource && existing.subtestId === null) {
            warnings.push(
              `La escala «${existing.code}» ya existía en esta versión sin subtest asociado: se reutilizó sin modificarla.`,
            );
          }
          dimensionIdMap.set(dimension.id, existing.id);
          continue;
        }
        nextOrder += 1;
        scope?.assertCurrent();
        const created = await createDimension(targetVersionId, {
          code: dimension.code.trim(),
          name: dimension.name,
          description: dimension.description,
          subtestId: boundToSource ? targetSubtestId : null,
          order: nextOrder,
          minScore: dimension.minScore,
          maxScore: dimension.maxScore,
          active: dimension.active,
        });
        dimensionIdMap.set(dimension.id, created.id);
        targetByCode.set(codeKey(dimension.code), created);
        result.createdDimensions += 1;
      }
    }

    // d) Matriz opción-escala: reglas reutilizadas por alcance y filas en unión.
    if (sourceRules.length > 0) {
      if (strategyId === null) {
        conflicts.push(
          "La versión no tiene estrategia de calificación: selecciona una y reintenta la copia de la matriz opción-escala.",
        );
      } else {
        scope?.assertCurrent();
        const targetMatrixRules = (await listScoringRules(targetSubtestId))
          .filter((rule) => rule.active && rule.ruleType === "OPCION_DIMENSION")
          .sort((a, b) => a.id - b.id);

        for (const sourceRule of sourceRules) {
          let targetItemId: number | null = null;
          if (sourceRule.itemId !== null) {
            const mapping = itemByRef.get(sourceRule.itemId);
            if (!mapping) {
              warnings.push(
                `La regla OPCION_DIMENSION (prioridad ${sourceRule.priority}) del ítem #${sourceRule.itemId} no se copió: el ítem no existe en el subtest de origen.`,
              );
              continue;
            }
            if (mapping.removed) {
              warnings.push(
                `La regla OPCION_DIMENSION (prioridad ${sourceRule.priority}) del ítem #${sourceRule.itemId} no se copió: eliminaste ese ítem del borrador.`,
              );
              continue;
            }
            if (mapping.targetItemId === null) {
              conflicts.push(
                `Guarda de nuevo la versión para completar la copia: la regla OPCION_DIMENSION del ítem #${sourceRule.itemId} aún no se asocia a su ítem guardado.`,
              );
              continue;
            }
            targetItemId = mapping.targetItemId;
          }

          const rows: OptionScoreRowPayload[] = [];
          const skipped: string[] = [];
          let unresolved = 0;
          for (const row of rowsByRuleId.get(sourceRule.id) ?? []) {
            const option = optionByRef.get(row.optionId);
            if (!option) {
              skipped.push(`la opción #${row.optionId} no se encontró en el subtest de origen`);
              continue;
            }
            if (option.removed) {
              skipped.push(`la opción #${row.optionId} fue eliminada del borrador`);
              continue;
            }
            if (option.targetOptionId === null) {
              unresolved += 1;
              continue;
            }
            if (inactiveSourceIds.has(row.dimensionId)) {
              skipped.push(`la escala #${row.dimensionId} está inactiva en el origen`);
              continue;
            }
            const targetDimensionId = dimensionIdMap.get(row.dimensionId);
            if (targetDimensionId === undefined) {
              skipped.push(`la escala #${row.dimensionId} no se pudo copiar a la versión destino`);
              continue;
            }
            rows.push({
              optionId: option.targetOptionId,
              dimensionId: targetDimensionId,
              score: row.score,
              weight: row.weight,
              active: row.active,
            });
          }
          if (unresolved > 0) {
            conflicts.push(
              `Guarda de nuevo la versión para completar la copia: ${unresolved} fila(s) de la matriz del subtest «${subtestLabel}» aún no se asocian a su opción guardada.`,
            );
          }

          let targetRule = targetMatrixRules.find((rule) => rule.itemId === targetItemId);
          if (!targetRule) {
            scope?.assertCurrent();
            targetRule = await createScoringRule(targetSubtestId, {
              strategyId,
              ruleType: "OPCION_DIMENSION",
              itemId: targetItemId,
              priority: sourceRule.priority,
              parametersJson: sourceRule.parametersJson.trim() ? sourceRule.parametersJson : "{}",
              observation: sourceRule.observation,
            });
            targetMatrixRules.push(targetRule);
            result.copiedRules += 1;
          }

          if (rows.length > 0) {
            scope?.assertCurrent();
            const current = await listOptionScores(targetRule.id);
            const currentByKey = new Map(
              current.map((row) => [rowKey(row.optionId, row.dimensionId), row]),
            );
            const merged = new Map<string, OptionScoreRowPayload>(
              current.map((row) => [
                rowKey(row.optionId, row.dimensionId),
                {
                  optionId: row.optionId,
                  dimensionId: row.dimensionId,
                  score: row.score,
                  weight: row.weight,
                  active: row.active,
                },
              ]),
            );
            let changed = 0;
            for (const row of rows) {
              const key = rowKey(row.optionId, row.dimensionId);
              const previous = currentByKey.get(key);
              if (!previous || !sameRow(previous, row)) changed += 1;
              merged.set(key, row);
            }
            if (changed > 0) {
              scope?.assertCurrent();
              await replaceOptionScores(targetRule.id, { rows: Array.from(merged.values()) });
              result.copiedRows += changed;
            }
          }
          if (skipped.length > 0) {
            warnings.push(
              `Matriz opción-escala del subtest "${subtestLabel}": ${skipped.length} fila(s) omitida(s) (${summarize(skipped)}).`,
            );
          }
        }
      }
    }

    // e) Baremos por escala: se reutilizan por código y se completan los rangos que falten.
    if (relevantIds.size > 0) {
      if (!canConfigureBaremos) {
        warnings.push(
          "Los baremos por escala no se copiaron porque no cuentas con el permiso BAREMO_CONFIGURAR.",
        );
      } else {
        scope?.assertCurrent();
        const sourceBaremos: Baremo[] = (await listBaremos(sourceVersionId)).filter(
          (baremo) => baremo.dimensionId !== null && relevantIds.has(baremo.dimensionId),
        );
        if (sourceBaremos.length > 0) {
          scope?.assertCurrent();
          const targetBaremos = new Map<string, Baremo>();
          for (const baremo of await listBaremos(targetVersionId)) {
            targetBaremos.set(codeKey(baremo.code), baremo);
          }
          for (const baremo of sourceBaremos) {
            const label = baremo.name || baremo.code;
            if (inactiveSourceIds.has(baremo.dimensionId!)) {
              warnings.push(
                `Baremo "${label}" (${baremo.code}) omitido: su escala está inactiva en el origen.`,
              );
              continue;
            }
            const targetDimensionId = dimensionIdMap.get(baremo.dimensionId!);
            if (targetDimensionId === undefined) {
              warnings.push(
                `Baremo "${label}" (${baremo.code}) omitido: su escala no se copió a esta versión.`,
              );
              continue;
            }

            let targetBaremo = targetBaremos.get(codeKey(baremo.code));
            if (targetBaremo && targetBaremo.dimensionId !== targetDimensionId) {
              conflicts.push(
                `El baremo «${baremo.code}» ya existe en esta versión asociado a otra escala: cambia su código y reintenta la copia.`,
              );
              continue;
            }

            scope?.assertCurrent();
            const sourceRanges = (await listBaremoRanges(baremo.id)).sort(
              (a, b) => a.order - b.order || a.id - b.id,
            );
            let existingRangeKeys = new Set<string>();
            if (targetBaremo) {
              // Solo se reutiliza un baremo con el mismo contenido (p. ej. uno que esta misma copia
              // dejó a medias); si no, conflicto antes de escribir nada en él.
              scope?.assertCurrent();
              const targetRanges = await listBaremoRanges(targetBaremo.id);
              const sourceKeys = new Set(sourceRanges.map(rangeKey));
              const sameContent =
                baremoCriteriaKey(targetBaremo) === baremoCriteriaKey(baremo) &&
                targetRanges.every((range) => sourceKeys.has(rangeKey(range)));
              if (!sameContent) {
                conflicts.push(
                  `El baremo «${baremo.code}» ya existe en esta versión con otro contenido: renómbralo en Baremos y reintenta la copia.`,
                );
                continue;
              }
              existingRangeKeys = new Set(targetRanges.map(rangeKey));
            } else {
              scope?.assertCurrent();
              targetBaremo = await createBaremo({
                versionId: targetVersionId,
                dimensionId: targetDimensionId,
                code: baremo.code.trim(),
                name: baremo.name.trim(),
                description: baremo.description?.trim() ? baremo.description : null,
                normativeGroup: baremo.normativeGroup?.trim() ? baremo.normativeGroup : null,
                ...(baremo.minAgeCriteria !== null ? { minAge: baremo.minAgeCriteria } : {}),
                ...(baremo.maxAgeCriteria !== null ? { maxAge: baremo.maxAgeCriteria } : {}),
                ...(baremo.sexCriteriaId !== null ? { sexId: baremo.sexCriteriaId } : {}),
                ...(baremo.careerCriteriaId !== null ? { careerId: baremo.careerCriteriaId } : {}),
                ...(baremo.validFrom !== null ? { validFrom: baremo.validFrom } : {}),
                ...(baremo.validTo !== null ? { validTo: baremo.validTo } : {}),
              });
              targetBaremos.set(codeKey(baremo.code), targetBaremo);
              result.copiedBaremos += 1;
            }

            for (const range of sourceRanges) {
              const key = rangeKey(range);
              if (existingRangeKeys.has(key)) continue;
              scope?.assertCurrent();
              await createBaremoRange(targetBaremo.id, {
                minScore: range.minScore,
                maxScore: range.maxScore,
                percentile: range.percentile,
                category: range.category.trim(),
                interpretation: range.interpretation?.trim() ? range.interpretation : null,
                recommendation: range.recommendation?.trim() ? range.recommendation : null,
                order: range.order,
              });
              existingRangeKeys.add(key);
              result.copiedRanges += 1;
            }
          }
        }
      }
    }
  } catch (cause) {
    // Un cambio de cuenta no es un fallo de la copia: se propaga para abandonar el flujo.
    if (scope && !scope.isCurrent()) throw cause;
    result.errors.push(cause instanceof Error ? cause.message : "error desconocido");
  }

  result.complete = result.errors.length === 0 && conflicts.length === 0;
  return result;
}
