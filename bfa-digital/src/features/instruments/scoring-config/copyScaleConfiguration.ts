import {
  createBaremo,
  createBaremoRange,
  createDimension,
  createScoringRule,
  getSubtestCloneTemplate,
  listBaremoRanges,
  listBaremos,
  listDimensions,
  listOptionScores,
  listScoringRules,
  replaceOptionScores,
} from "../../../api/endpoints/instruments";
import type {
  Baremo,
  Dimension,
  OptionScore,
  OptionScoreRowPayload,
  ScoringRule,
} from "../../../api/schemas/instruments";
import type { AccountScope } from "../../../store/accountScope";
import { normalizeCode } from "../document/adapters";
import { isActiveDraftNode, type DocumentSubtest } from "../document/types";

export interface CopySubtestScaleConfigurationInput {
  sourceVersionId: number;
  sourceSubtestId: number;
  targetVersionId: number;
  /** Subtest destino ya guardado: debe tener id y sus opciones también. */
  targetSubtest: DocumentSubtest;
  /** Estrategia de la versión destino (estrategia de las reglas que se crean). */
  strategyId: number | null;
  canConfigureScoring: boolean;
  canConfigureBaremos: boolean;
  scope?: AccountScope;
}

export interface CopySubtestScaleConfigurationResult {
  createdDimensions: number;
  copiedRules: number;
  copiedRows: number;
  copiedBaremos: number;
  warnings: string[];
}

const codeKey = (value: string): string => normalizeCode(value);

function emptyResult(warnings: string[] = []): CopySubtestScaleConfigurationResult {
  return { createdDimensions: 0, copiedRules: 0, copiedRows: 0, copiedBaremos: 0, warnings };
}

function summarize(reasons: readonly string[]): string {
  const unique = Array.from(new Set(reasons));
  const shown = unique.slice(0, 3).join("; ");
  return unique.length > 3 ? `${shown}; …` : shown;
}

/**
 * Copia las escalas, la matriz opción-escala y los baremos por escala de un subtest de origen al
 * subtest destino, que ya debe estar guardado (se necesitan los ids reales de subtest y opciones).
 * Las escalas se emparejan por código, las opciones por (código de ítem, código de opción).
 * Es idempotente: no vuelve a copiar la matriz si el destino ya tiene una regla OPCION_DIMENSION y
 * omite los baremos cuyo código ya existe en la versión destino.
 */
export async function copySubtestScaleConfiguration(
  input: CopySubtestScaleConfigurationInput,
): Promise<CopySubtestScaleConfigurationResult> {
  const {
    sourceVersionId,
    sourceSubtestId,
    targetVersionId,
    targetSubtest,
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
  const targetSubtestId = targetSubtest.id;
  if (targetSubtestId === null) {
    return emptyResult([
      `El subtest "${targetSubtest.code}" aún no está guardado; no se pueden copiar sus escalas.`,
    ]);
  }

  const result = emptyResult();
  const warnings = result.warnings;
  const subtestLabel = targetSubtest.name || targetSubtest.code;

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
  const relevantDimensions = sourceDimensions
    .filter((dimension) => referencedIds.has(dimension.id) || dimension.subtestId === sourceSubtestId)
    .sort((a, b) => a.order - b.order || a.id - b.id);
  const relevantIds = new Set(relevantDimensions.map((dimension) => dimension.id));
  for (const id of referencedIds) {
    if (!relevantIds.has(id)) {
      warnings.push(`La escala #${id} usada por la matriz no existe en la versión de origen.`);
    }
  }

  // c) Mapeo a la versión destino: por código, creando las que falten.
  const dimensionIdMap = new Map<number, number>();
  if (relevantDimensions.length > 0) {
    scope?.assertCurrent();
    const targetDimensions = await listDimensions(targetVersionId);
    const targetByCode = new Map<string, Dimension>();
    for (const dimension of targetDimensions) targetByCode.set(codeKey(dimension.code), dimension);
    let nextOrder = targetDimensions.reduce((max, dimension) => Math.max(max, dimension.order), 0);

    for (const dimension of relevantDimensions) {
      const existing = targetByCode.get(codeKey(dimension.code));
      if (existing) {
        dimensionIdMap.set(dimension.id, existing.id);
        continue;
      }
      nextOrder += 1;
      scope?.assertCurrent();
      const created = await createDimension(targetVersionId, {
        code: dimension.code.trim(),
        name: dimension.name,
        description: dimension.description,
        subtestId: dimension.subtestId === sourceSubtestId ? targetSubtestId : null,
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

  // d) Matriz opción-escala.
  if (sourceRules.length > 0) {
    scope?.assertCurrent();
    const targetRules = await listScoringRules(targetSubtestId);
    const targetHasMatrix = targetRules.some(
      (rule) => rule.active && rule.ruleType === "OPCION_DIMENSION",
    );
    if (targetHasMatrix) {
      warnings.push(
        `El subtest "${subtestLabel}" ya tiene una regla OPCION_DIMENSION: no se copió la matriz opción-escala.`,
      );
    } else if (strategyId === null) {
      warnings.push(
        "La versión no tiene estrategia de calificación: no se copió la matriz opción-escala.",
      );
    } else {
      scope?.assertCurrent();
      const sourceTemplate = await getSubtestCloneTemplate(sourceSubtestId);

      const sourceItemCodeById = new Map<number, string>();
      const sourceOptionRefById = new Map<number, { itemCode: string; optionCode: string }>();
      for (const item of sourceTemplate.items) {
        sourceItemCodeById.set(item.sourceItemId, item.code);
        for (const option of item.options) {
          sourceOptionRefById.set(option.sourceOptionId, {
            itemCode: item.code,
            optionCode: option.code,
          });
        }
      }

      const targetItemIdByCode = new Map<string, number>();
      const targetOptionIdByRef = new Map<string, number>();
      for (const item of targetSubtest.items.filter(isActiveDraftNode)) {
        if (item.id === null) continue;
        targetItemIdByCode.set(codeKey(item.code), item.id);
        for (const option of item.options.filter(isActiveDraftNode)) {
          if (option.id === null || option.persistedInactive === true) continue;
          targetOptionIdByRef.set(`${codeKey(item.code)}\u0000${codeKey(option.code)}`, option.id);
        }
      }

      for (const sourceRule of sourceRules) {
        let targetItemId: number | null = null;
        if (sourceRule.itemId !== null) {
          const itemCode = sourceItemCodeById.get(sourceRule.itemId);
          targetItemId = itemCode ? (targetItemIdByCode.get(codeKey(itemCode)) ?? null) : null;
          if (targetItemId === null) {
            warnings.push(
              `La regla OPCION_DIMENSION (prioridad ${sourceRule.priority}) del ítem #${sourceRule.itemId} no se copió: el ítem no existe en el subtest destino.`,
            );
            continue;
          }
        }

        const rows: OptionScoreRowPayload[] = [];
        const skipped: string[] = [];
        for (const row of rowsByRuleId.get(sourceRule.id) ?? []) {
          const ref = sourceOptionRefById.get(row.optionId);
          const targetOptionId = ref
            ? targetOptionIdByRef.get(`${codeKey(ref.itemCode)}\u0000${codeKey(ref.optionCode)}`)
            : undefined;
          const targetDimensionId = dimensionIdMap.get(row.dimensionId);
          if (targetOptionId === undefined) {
            skipped.push(
              ref
                ? `la opción "${ref.optionCode}" del ítem "${ref.itemCode}" no existe o está inactiva en el destino`
                : `la opción #${row.optionId} no se encontró en el subtest de origen`,
            );
            continue;
          }
          if (targetDimensionId === undefined) {
            skipped.push(`la escala #${row.dimensionId} no se pudo copiar a la versión destino`);
            continue;
          }
          rows.push({
            optionId: targetOptionId,
            dimensionId: targetDimensionId,
            score: row.score,
            weight: row.weight,
            active: row.active,
          });
        }

        scope?.assertCurrent();
        const createdRule = await createScoringRule(targetSubtestId, {
          strategyId,
          ruleType: "OPCION_DIMENSION",
          itemId: targetItemId,
          priority: sourceRule.priority,
          parametersJson: sourceRule.parametersJson.trim() ? sourceRule.parametersJson : "{}",
          observation: sourceRule.observation,
        });
        result.copiedRules += 1;

        if (rows.length > 0) {
          scope?.assertCurrent();
          await replaceOptionScores(createdRule.id, { rows });
          result.copiedRows += rows.length;
        }
        if (skipped.length > 0) {
          warnings.push(
            `Matriz opción-escala del subtest "${subtestLabel}": ${skipped.length} fila(s) omitida(s) (${summarize(skipped)}).`,
          );
        }
      }
    }
  }

  // e) Baremos por escala.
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
        const targetCodes = new Set(
          (await listBaremos(targetVersionId)).map((baremo) => codeKey(baremo.code)),
        );
        for (const baremo of sourceBaremos) {
          const label = baremo.name || baremo.code;
          if (targetCodes.has(codeKey(baremo.code))) {
            warnings.push(
              `Baremo "${label}" (${baremo.code}) omitido: ya existe un baremo con ese código en esta versión.`,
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

          scope?.assertCurrent();
          const ranges = (await listBaremoRanges(baremo.id)).sort(
            (a, b) => a.order - b.order || a.id - b.id,
          );
          scope?.assertCurrent();
          const created = await createBaremo({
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
          targetCodes.add(codeKey(baremo.code));
          result.copiedBaremos += 1;

          for (const range of ranges) {
            scope?.assertCurrent();
            await createBaremoRange(created.id, {
              minScore: range.minScore,
              maxScore: range.maxScore,
              percentile: range.percentile,
              category: range.category.trim(),
              interpretation: range.interpretation?.trim() ? range.interpretation : null,
              recommendation: range.recommendation?.trim() ? range.recommendation : null,
              order: range.order,
            });
          }
        }
      }
    }
  }

  return result;
}
