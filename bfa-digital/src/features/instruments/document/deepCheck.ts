import type {
  Dimension,
  OptionScore,
  ScoringRule,
} from "../../../api/schemas/instruments";
import { collectPendingImageUploads } from "./diff";
import {
  strategyUsesAnswerKeys,
  type ValidateDocumentStrategy,
  validateVersionDocument,
} from "./schema";
import {
  isActiveDraftNode,
  nodeKeyOf,
  OPTION_RESPONSE_TYPES,
  type DocumentNodeRef,
  type DocumentProblem,
  type VersionDocument,
} from "./types";

export type DeepCheckStatus = "ok" | "error" | "warning";

export type DeepCheckCategory =
  | "estado"
  | "estrategia"
  | "estructura"
  | "claves"
  | "reglas"
  | "escalas"
  | "baremos";

export interface DeepCheckItem {
  id: string;
  category: DeepCheckCategory;
  status: DeepCheckStatus;
  message: string;
  node: DocumentNodeRef;
  subtestTab?: "general" | "items" | "scoring";
}

export interface DeepCheckReport {
  checkedAt: string;
  signature: string;
  passed: boolean;
  items: DeepCheckItem[];
  okItems: DeepCheckItem[];
  errors: DeepCheckItem[];
  warnings: DeepCheckItem[];
}

export interface DeepCheckDependencies {
  fetchDimensions: (versionId: number) => Promise<Dimension[]>;
  /**
   * Consulta opcional de filas de matriz opción-escala por regla.
   * Todas las reglas activas se consultan con concurrencia acotada.
   */
  fetchOptionScores?: (ruleId: number) => Promise<OptionScore[]>;
}

export interface DeepCheckInput {
  document: VersionDocument;
  hasUnsavedChanges: boolean;
  hasPendingUploads: boolean;
  reconciliationPending: boolean;
  pendingScaleCopySubtestDraftIds: readonly string[];
  strategy:
    | (ValidateDocumentStrategy & {
        name?: string;
        allowsBaremo?: boolean;
        requiresManualReview?: boolean;
      })
    | null;
  scoringRulesBySubtestId: Record<number, readonly ScoringRule[]>;
  deps: DeepCheckDependencies;
}

const OPTION_SCORE_CONCURRENCY = 4;

async function runWithConcurrency<T>(
  tasks: readonly T[],
  concurrency: number,
  worker: (task: T) => Promise<void>,
): Promise<void> {
  if (tasks.length === 0) return;
  let nextIndex = 0;
  const workerCount = Math.min(Math.max(1, concurrency), tasks.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < tasks.length) {
        const currentIndex = nextIndex;
        nextIndex += 1;
        await worker(tasks[currentIndex]!);
      }
    }),
  );
}

const SCALE_REQUIRED_STRATEGIES = new Set([
  "MATRIZ_DIMENSIONAL",
  "LIKERT_ESCALA",
]);

const KEY_ERROR_CODES = new Set([
  "MISSING_ANSWER_KEY",
  "MISSING_CORRECT_OPTION",
  "MISSING_EXPECTED_NUMBER",
  "MISSING_EXPECTED_TEXT",
  "INVALID_ANSWER_KEY",
  "ANSWER_KEY_UNKNOWN_OPTION_CODE",
]);

const STRUCTURE_ERROR_CODES = new Set([
  "NO_ACTIVE_SUBTESTS",
  "SUBTEST_WITHOUT_ITEMS",
  "INSUFFICIENT_OPTIONS",
]);

const BAREMO_ERROR_CODES = new Set([
  "BAREMO_CODE_REQUIRED",
  "BAREMO_NAME_REQUIRED",
  "BAREMO_AGE_OUT_OF_RANGE",
  "BAREMO_AGE_RANGE_INVERTED",
  "BAREMO_INVALID_DATE",
  "BAREMO_VALIDITY_INVERTED",
  "BAREMO_RANGE_INVERTED",
  "BAREMO_RANGE_CATEGORY_REQUIRED",
  "BAREMO_RANGE_PERCENTILE_OUT_OF_RANGE",
  "BAREMO_RANGES_OVERLAP",
]);

/**
 * Firma del contenido editable del borrador: excluye `version.status` y `version.metaDirty`
 * para que una transición intermedia de estado (p. ej. BORRADOR → APROBADO al publicar) no
 * invalide por sí sola una verificación recién ejecutada.
 */
export function deepCheckContentSignature(doc: VersionDocument): string {
  return JSON.stringify([
    {
      versionId: doc.version.versionId,
      testId: doc.version.testId,
      number: doc.version.number,
      strategyId: doc.version.strategyId,
      instructions: doc.version.instructions,
      timeLimitSeconds: doc.version.timeLimitSeconds,
      randomizeSubtests: doc.version.randomizeSubtests,
      randomizeItems: doc.version.randomizeItems,
    },
    doc.subtests,
    doc.baremos,
  ]);
}

function classifyProblemCategory(problem: DocumentProblem): DeepCheckCategory {
  if (
    problem.code === "VERSION_STRATEGY_REQUIRED" ||
    problem.code === "VERSION_STRATEGY_NOT_IMPLEMENTED"
  ) {
    return "estrategia";
  }
  if (problem.code === "PENDING_SCALE_COPY") return "escalas";
  if (KEY_ERROR_CODES.has(problem.code) || problem.code === "NEGATIVE_KEY_SCORE") {
    return "claves";
  }
  if (BAREMO_ERROR_CODES.has(problem.code) || problem.node.kind === "baremos") {
    return "baremos";
  }
  if (problem.node.kind === "version") return "estado";
  return "estructura";
}

function resolveProblemSubtestTab(
  problem: DocumentProblem,
): DeepCheckItem["subtestTab"] {
  if (problem.node.kind === "item") return "items";
  if (problem.node.kind === "subtest") {
    if (problem.code === "PENDING_SCALE_COPY") return "scoring";
    if (problem.field === "items") return "items";
    return "general";
  }
  return undefined;
}

function errorMessageOf(cause: unknown): string {
  return cause instanceof Error && cause.message.trim() !== ""
    ? cause.message
    : "error de red inesperado";
}

/**
 * Reglas elegibles para aprobar y publicar en el backend
 * (`ScoringContextLoader.ConfigurationScope.PUBLICATION_CANDIDATE` y `ClaveRespuestaLookupRepository`):
 * activas (`activa = true`) y en estado distinto de `RETIRADO`.
 */
function isEligibleScoringRule(rule: ScoringRule): boolean {
  return rule.active && rule.status !== "RETIRADO";
}

/**
 * Ejecuta una verificación profunda end-to-end de la versión para comprobar que
 * puede aplicarse y calificarse automáticamente antes de publicar.
 */
export async function deepCheckVersionDocument(
  input: DeepCheckInput,
): Promise<DeepCheckReport> {
  const {
    document: doc,
    hasUnsavedChanges,
    hasPendingUploads,
    reconciliationPending,
    pendingScaleCopySubtestDraftIds,
    strategy,
    scoringRulesBySubtestId,
    deps,
  } = input;

  const items: DeepCheckItem[] = [];
  let seq = 0;
  const push = (entry: Omit<DeepCheckItem, "id">) => {
    seq += 1;
    items.push({ ...entry, id: `dc-${seq}` });
  };

  const activeSubtests = [...doc.subtests]
    .filter(isActiveDraftNode)
    .sort((a, b) => a.order - b.order);
  const savedActiveSubtests = activeSubtests.filter((s) => s.id !== null);
  const usesAnswerKeys = strategyUsesAnswerKeys(strategy?.strategyType);
  // Estrategia sin clave (MATRIZ_DIMENSIONAL): la matriz opción–escala es obligatoria y las opciones
  // sin fila suman 0 en lugar de ser un error.
  const strictMatrix = strategy !== null && !usesAnswerKeys;
  const hasActiveScoringRules =
    savedActiveSubtests.length > 0 &&
    savedActiveSubtests.every((subtest) =>
      (scoringRulesBySubtestId[subtest.id!] ?? []).some(isEligibleScoringRule),
    );

  const baseValidation = validateVersionDocument(doc, {
    hasUnsavedChanges,
    pendingScaleCopySubtestDraftIds,
    hasActiveScoringRules,
    strategy: strategy
      ? {
          code: strategy.code,
          strategyType: strategy.strategyType,
          implemented: strategy.implemented,
        }
      : null,
  });

  const itemErrorCodesByKey = new Map<string, Set<string>>();
  for (const problem of [...baseValidation.errors, ...baseValidation.warnings]) {
    // NO_BAREMOS en schema es advertencia genérica; en chequeo profundo (g) se emite el detalle según estrategia/rangos.
    if (problem.code === "NO_BAREMOS") continue;

    if (problem.severity === "error") {
      const existing = itemErrorCodesByKey.get(problem.nodeKey) ?? new Set<string>();
      existing.add(problem.code);
      itemErrorCodesByKey.set(problem.nodeKey, existing);
    }

    const subtestTab = resolveProblemSubtestTab(problem);
    push({
      category: classifyProblemCategory(problem),
      status: problem.severity,
      message: problem.message,
      node: problem.node,
      ...(subtestTab ? { subtestTab } : {}),
    });
  }

  // a) Estado de sincronización local
  const pendingUploads = collectPendingImageUploads(doc);
  const hasAnyPendingUpload = hasPendingUploads || pendingUploads.length > 0;

  if (hasUnsavedChanges) {
    push({
      category: "estado",
      status: "error",
      message: "Hay cambios locales sin guardar. Guarda el borrador antes de publicar.",
      node: { kind: "version" },
    });
  }
  if (hasAnyPendingUpload) {
    const firstUpload = pendingUploads[0];
    push({
      category: "estado",
      status: "error",
      message: "Hay imágenes pendientes de subir al servidor.",
      node: firstUpload
        ? {
            kind: "item",
            subtestDraftId: firstUpload.subtestDraftId,
            itemDraftId: firstUpload.itemDraftId,
          }
        : { kind: "version" },
      ...(firstUpload ? { subtestTab: "items" as const } : {}),
    });
  }
  if (reconciliationPending) {
    push({
      category: "estado",
      status: "error",
      message: "Hay un guardado parcial o reconciliación pendiente con el servidor.",
      node: { kind: "publish" },
    });
  }
  if (
    !hasUnsavedChanges &&
    !hasAnyPendingUpload &&
    !reconciliationPending &&
    pendingScaleCopySubtestDraftIds.length === 0
  ) {
    push({
      category: "estado",
      status: "ok",
      message: "Sin cambios locales, imágenes pendientes ni sincronizaciones inconclusas.",
      node: { kind: "version" },
    });
  }

  // b) Estrategia asignada e implementada
  if (doc.version.strategyId !== null) {
    if (strategy === null) {
      push({
        category: "estrategia",
        status: "warning",
        message: `No se pudo verificar el catálogo para la estrategia #${doc.version.strategyId}; el servidor la validará al publicar.`,
        node: { kind: "version" },
      });
    } else if (strategy.implemented) {
      push({
        category: "estrategia",
        status: "ok",
        message: `Estrategia de calificación «${strategy.name ?? strategy.code}» asignada e implementada.`,
        node: { kind: "version" },
      });
    }
  }

  // c) Estructura y contenido de subtests, ítems y opciones + d) Claves de respuesta
  let structureHasError = baseValidation.errors.some((e) =>
    STRUCTURE_ERROR_CODES.has(e.code),
  );
  let keysHaveError = baseValidation.errors.some((e) =>
    KEY_ERROR_CODES.has(e.code),
  );
  let totalActiveItems = 0;
  let manualReviewCount = 0;

  for (const subtest of activeSubtests) {
    const subtestLabel = subtest.name.trim() || subtest.code.trim() || subtest.draftId;
    const subtestRules =
      subtest.id !== null ? (scoringRulesBySubtestId[subtest.id] ?? []) : [];
    const subtestRulesById = new Map<number, ScoringRule>(
      subtestRules.map((rule) => [rule.id, rule]),
    );
    const activeItems = [...subtest.items]
      .filter(isActiveDraftNode)
      .sort((a, b) => a.order - b.order);

    totalActiveItems += activeItems.length;

    for (const entry of activeItems) {
      const itemNode: DocumentNodeRef = {
        kind: "item",
        subtestDraftId: subtest.draftId,
        itemDraftId: entry.draftId,
      };
      const itemKey = nodeKeyOf(itemNode);
      const itemLabel = entry.code.trim() || entry.draftId;
      const existingItemErrors = itemErrorCodesByKey.get(itemKey);

      const hasPrompt = entry.prompt.trim() !== "";
      const hasStimulusImage = entry.images.some(isActiveDraftNode);
      if (!hasPrompt && !hasStimulusImage) {
        structureHasError = true;
        push({
          category: "estructura",
          status: "error",
          message: `El ítem «${itemLabel}» del subtest «${subtestLabel}» no tiene enunciado ni imagen.`,
          node: itemNode,
          subtestTab: "items",
        });
      }

      if (OPTION_RESPONSE_TYPES.has(entry.responseType)) {
        const activeOptions = entry.options.filter(
          (opt) => isActiveDraftNode(opt) && opt.persistedInactive !== true,
        );
        for (const opt of activeOptions) {
          const hasText = opt.text.trim() !== "";
          const hasOptImage = opt.images.some(isActiveDraftNode);
          if (!hasText && !hasOptImage) {
            structureHasError = true;
            push({
              category: "estructura",
              status: "error",
              message: `La opción «${opt.code.trim() || opt.draftId}» del ítem «${itemLabel}» no tiene texto ni imagen.`,
              node: itemNode,
              subtestTab: "items",
            });
          }
        }
      }

      const activeKey =
        entry.answerKey !== null && isActiveDraftNode(entry.answerKey)
          ? entry.answerKey
          : null;
      const alreadyMissingKey =
        existingItemErrors !== undefined &&
        [...existingItemErrors].some((code) => KEY_ERROR_CODES.has(code));

      if (activeKey === null) {
        if (
          !alreadyMissingKey &&
          ((entry.responseType === "OPCION_MULTIPLE" && usesAnswerKeys) ||
            entry.responseType === "TEXTO_ABIERTO")
        ) {
          keysHaveError = true;
          push({
            category: "claves",
            status: "error",
            message:
              entry.responseType === "TEXTO_ABIERTO"
                ? `El ítem «${itemLabel}» de texto abierto no tiene clave de respuesta (texto esperado o revisión manual).`
                : `El ítem «${itemLabel}» de selección múltiple no tiene clave de respuesta configurada.`,
            node: itemNode,
            subtestTab: "items",
          });
        }
      } else if (usesAnswerKeys) {
        // Una estrategia sin clave (MATRIZ_DIMENSIONAL) ignora las claves guardadas: ni su regla ni su
        // revisión manual afectan la calificación, así que no se verifican.
        // En el backend (`ClaveRespuesta.reglaCalificacion` es @NotNull y `ClaveRespuestaLookupRepository`
        // filtra `r.activa = true` y `r.estado in PUBLICATION_CANDIDATE`, es decir distinto de RETIRADO),
        // una clave sin `ruleId` o ligada a una regla inactiva, retirada o inexistente en el subtest es
        // descartada al aprobar y provoca el rechazo de la versión.
        const boundRule =
          activeKey.ruleId !== null ? subtestRulesById.get(activeKey.ruleId) : undefined;
        const hasEligibleRule = boundRule !== undefined && isEligibleScoringRule(boundRule);

        if (!hasEligibleRule) {
          keysHaveError = true;
          let keyRuleMessage: string;
          if (activeKey.ruleId === null) {
            keyRuleMessage = `La clave de respuesta del ítem «${itemLabel}» (${subtestLabel}) no tiene regla de calificación asignada; el servidor requiere una regla activa para aprobar. Guarda o reasigna la clave a una regla activa.`;
          } else if (boundRule) {
            keyRuleMessage = `La clave de respuesta del ítem «${itemLabel}» (${subtestLabel}) está asociada a la regla #${activeKey.ruleId}, que está ${!boundRule.active ? "inactiva" : "retirada"}. El servidor la descartará al aprobar; reasigna la clave a una regla activa.`;
          } else {
            keyRuleMessage = `La clave de respuesta del ítem «${itemLabel}» (${subtestLabel}) apunta a la regla #${activeKey.ruleId}, que no existe en este subtest. Reasigna la clave a una regla activa.`;
          }
          push({
            category: "claves",
            status: "error",
            message: keyRuleMessage,
            node: itemNode,
            subtestTab: "items",
          });
        } else if (activeKey.requiresManualReview) {
          manualReviewCount += 1;
          push({
            category: "claves",
            status: "warning",
            message: `El ítem «${itemLabel}» (${subtestLabel}) requerirá revisión manual; su calificación no será automática.`,
            node: itemNode,
            subtestTab: "items",
          });
        }
      }
    }
  }

  if (activeSubtests.length > 0 && !structureHasError) {
    push({
      category: "estructura",
      status: "ok",
      message: `Estructura completa: ${activeSubtests.length} subtest(s) y ${totalActiveItems} ítem(s) con contenido y opciones válidos.`,
      node: { kind: "subtest", subtestDraftId: activeSubtests[0]!.draftId },
      subtestTab: "items",
    });
  }

  if (totalActiveItems > 0 && !keysHaveError) {
    push({
      category: "claves",
      status: "ok",
      message: !usesAnswerKeys
        ? `La estrategia «${strategy?.name ?? strategy?.code}» no usa claves de respuesta; se califica con la matriz opción–escala.`
        : manualReviewCount > 0
          ? `Claves de respuesta utilizables (${manualReviewCount} ítem(s) con revisión manual).`
          : "Todos los ítems tienen clave de respuesta automática utilizable.",
      node: { kind: "subtest", subtestDraftId: activeSubtests[0]!.draftId },
      subtestTab: "items",
    });
  }

  // e) Reglas de calificación activas por subtest guardado
  let missingRulesCount = 0;
  for (const subtest of savedActiveSubtests) {
    const rules = scoringRulesBySubtestId[subtest.id!] ?? [];
    if (!rules.some(isEligibleScoringRule)) {
      missingRulesCount += 1;
      const subtestLabel = subtest.name.trim() || subtest.code.trim() || subtest.draftId;
      push({
        category: "reglas",
        status: "error",
        message: `El subtest «${subtestLabel}» no tiene reglas de calificación activas.`,
        node: { kind: "subtest", subtestDraftId: subtest.draftId },
        subtestTab: "scoring",
      });
    }
  }
  if (savedActiveSubtests.length > 0 && missingRulesCount === 0) {
    push({
      category: "reglas",
      status: "ok",
      message: `Todos los subtests guardados (${savedActiveSubtests.length}) tienen al menos una regla de calificación activa.`,
      node: { kind: "subtest", subtestDraftId: savedActiveSubtests[0]!.draftId },
      subtestTab: "scoring",
    });
  }

  // f) Escalas (dimensiones) y matriz opción-escala
  const activeBaremos = doc.baremos.filter(isActiveDraftNode);
  let dimensions: Dimension[] | null = null;
  try {
    dimensions = await deps.fetchDimensions(doc.version.versionId);
  } catch (cause) {
    push({
      category: "escalas",
      status: "error",
      message: `No se pudieron verificar las escalas de la versión: ${errorMessageOf(cause)}.`,
      node: { kind: "dimensions" },
    });
  }

  if (dimensions !== null) {
    const activeDimensions = dimensions.filter((dim) => dim.active);
    const strategyNeedsScales =
      strategy !== null && SCALE_REQUIRED_STRATEGIES.has(strategy.strategyType);

    if (strategyNeedsScales && activeDimensions.length === 0) {
      push({
        category: "escalas",
        status: "error",
        message: `La estrategia «${strategy.name ?? strategy.code}» requiere al menos una escala activa.`,
        node: { kind: "dimensions" },
      });
    }

    if (activeDimensions.length > 0) {
      let scaleBaremoMissing = 0;
      for (const dim of activeDimensions) {
        const hasValidBaremo = activeBaremos.some(
          (baremo) =>
            baremo.dimensionId === dim.id &&
            baremo.ranges.some(isActiveDraftNode),
        );
        if (!hasValidBaremo) {
          scaleBaremoMissing += 1;
          push({
            category: "escalas",
            status: "warning",
            message: `La escala «${dim.name}» (${dim.code}) no tiene un baremo activo con rangos configurados; solo se calculará su puntaje directo.`,
            node: { kind: "baremos" },
          });
        }
      }
      if (scaleBaremoMissing === 0) {
        push({
          category: "escalas",
          status: "ok",
          message: `Todas las escalas activas (${activeDimensions.length}) tienen baremo y rangos configurados.`,
          node: { kind: "dimensions" },
        });
      }
    }
  }

  // Matriz opción-escala (reglas OPCION_DIMENSION)
  const matrixRuleEntries = savedActiveSubtests.flatMap((subtest) => {
    const rules = (scoringRulesBySubtestId[subtest.id!] ?? []).filter(
      (rule) => isEligibleScoringRule(rule) && rule.ruleType === "OPCION_DIMENSION",
    );
    return rules.map((rule) => ({ subtest, rule }));
  });

  if (strictMatrix && matrixRuleEntries.length === 0) {
    push({
      category: "escalas",
      status: "error",
      message: `La estrategia «${strategy.name ?? strategy.code}» requiere una matriz opción–escala: ningún subtest guardado tiene una regla OPCION_DIMENSION activa.`,
      node: { kind: "dimensions" },
    });
  }

  if (matrixRuleEntries.length > 0) {
    if (!deps.fetchOptionScores) {
      const affectedSubtests = new Map<string, VersionDocument["subtests"][number]>();
      for (const entry of matrixRuleEntries) {
        affectedSubtests.set(entry.subtest.draftId, entry.subtest);
      }
      for (const subtest of affectedSubtests.values()) {
        const subtestLabel = subtest.name.trim() || subtest.code.trim() || subtest.draftId;
        push({
          category: "escalas",
          status: "error",
          message: `No se pudo consultar la matriz opción–escala del subtest «${subtestLabel}»: el servicio de consulta no está disponible.`,
          node: { kind: "subtest", subtestDraftId: subtest.draftId },
          subtestTab: "scoring",
        });
      }
    } else {
      const fetchOptionScores = deps.fetchOptionScores;
      const rowsByRuleId = new Map<number, OptionScore[]>();
      const failedSubtests = new Set<string>();

      await runWithConcurrency(
        matrixRuleEntries,
        OPTION_SCORE_CONCURRENCY,
        async ({ subtest, rule }) => {
          try {
            const rows = await fetchOptionScores(rule.id);
            rowsByRuleId.set(rule.id, rows);
          } catch (cause) {
            if (!failedSubtests.has(subtest.draftId)) {
              failedSubtests.add(subtest.draftId);
              const subtestLabel = subtest.name.trim() || subtest.code.trim() || subtest.draftId;
              push({
                category: "escalas",
                status: "error",
                message: `No se pudo consultar la matriz opción–escala del subtest «${subtestLabel}»: ${errorMessageOf(cause)}.`,
                node: { kind: "subtest", subtestDraftId: subtest.draftId },
                subtestTab: "scoring",
              });
            }
          }
        },
      );

      if (dimensions !== null) {
        const activeDimensionIds = new Set(
          dimensions.filter((dim) => dim.active).map((dim) => dim.id),
        );

        let missingOptionScores = 0;
        let itemsWithMatrixCount = 0;
        for (const subtest of savedActiveSubtests) {
          if (failedSubtests.has(subtest.draftId)) continue;
          const subtestMatrixRules = (scoringRulesBySubtestId[subtest.id!] ?? []).filter(
            (rule) => isEligibleScoringRule(rule) && rule.ruleType === "OPCION_DIMENSION",
          );
          if (subtestMatrixRules.length === 0 && !strictMatrix) continue;

          const subtestLabel = subtest.name.trim() || subtest.code.trim() || subtest.draftId;
          const activeItems = [...subtest.items]
            .filter(isActiveDraftNode)
            .sort((a, b) => a.order - b.order);

          for (const entry of activeItems) {
            const itemLabel = entry.code.trim() || entry.draftId;
            if (!OPTION_RESPONSE_TYPES.has(entry.responseType)) {
              if (strictMatrix) {
                // MatrizDimensionalScoringStrategy.validateConfiguration: solo se califican ítems de opciones.
                missingOptionScores += 1;
                push({
                  category: "escalas",
                  status: "error",
                  message: `El ítem «${itemLabel}» (${subtestLabel}) no se responde con opciones y no se puede calificar con la matriz opción–escala.`,
                  node: { kind: "subtest", subtestDraftId: subtest.draftId },
                  subtestTab: "scoring",
                });
              }
              continue;
            }
            // DimensionAccumulator.addKeyed solo usa matriz cuando !manualReview() && itemHasMatrix(item).
            // MATRIZ_DIMENSIONAL ignora la revisión manual y siempre exige matriz.
            const activeKey =
              entry.answerKey !== null && isActiveDraftNode(entry.answerKey)
                ? entry.answerKey
                : null;
            if (activeKey?.requiresManualReview && !strictMatrix) continue;

            const applicableRules = subtestMatrixRules.filter(
              (rule) => rule.itemId === null || rule.itemId === entry.id,
            );
            if (applicableRules.length === 0 && !strictMatrix) continue;

            // Con MATRIZ_DIMENSIONAL solo cuentan las opciones activas en el servidor (OptionInfo::active).
            const itemOptionIds = new Set(
              entry.options
                .filter(
                  (opt) =>
                    isActiveDraftNode(opt) &&
                    opt.id !== null &&
                    (!strictMatrix || opt.persistedInactive !== true),
                )
                .map((opt) => opt.id!),
            );
            if (itemOptionIds.size === 0 && !strictMatrix) continue;

            // ScoringContextLoader descarta primero las filas inactivas o hacia escalas inactivas;
            // solo usa matriz el ítem al que le queda al menos una fila utilizable. Si no le queda
            // ninguna, el motor aplica el puntaje a la escala del subtest (no es error).
            let itemHasConfiguredMatrix = false;
            const scoredOptionIds = new Set<number>();
            for (const rule of applicableRules) {
              for (const row of rowsByRuleId.get(rule.id) ?? []) {
                if (!row.active || !itemOptionIds.has(row.optionId)) continue;
                if (!activeDimensionIds.has(row.dimensionId)) continue;
                itemHasConfiguredMatrix = true;
                scoredOptionIds.add(row.optionId);
              }
            }
            if (!itemHasConfiguredMatrix) {
              if (strictMatrix) {
                // Igual que MatrizDimensionalScoringStrategy.validateConfiguration: el ítem debe tener
                // al menos una opción activa con puntaje en la matriz.
                missingOptionScores += 1;
                push({
                  category: "escalas",
                  status: "error",
                  message: `El ítem «${itemLabel}» (${subtestLabel}) no tiene ninguna opción activa con fila utilizable en la matriz opción–escala.`,
                  node: { kind: "subtest", subtestDraftId: subtest.draftId },
                  subtestTab: "scoring",
                });
              }
              continue;
            }

            itemsWithMatrixCount += 1;
            // Con estrategia sin clave las opciones sin fila (p. ej. «Ninguna») suman 0: no es error.
            if (strictMatrix) continue;
            const activeOptions = entry.options.filter(
              (opt) => isActiveDraftNode(opt) && opt.persistedInactive !== true,
            );
            const unscored = activeOptions.filter(
              (opt) => opt.id === null || !scoredOptionIds.has(opt.id),
            );
            if (activeOptions.length > 0 && unscored.length > 0) {
              missingOptionScores += 1;
              const optionLabels = unscored
                .map((opt) => opt.code.trim() || opt.draftId)
                .join(", ");
              push({
                category: "escalas",
                status: "error",
                message: `El ítem «${itemLabel}» (${subtestLabel}) tiene opciones sin fila utilizable en la matriz opción–escala (${optionLabels}).`,
                node: { kind: "subtest", subtestDraftId: subtest.draftId },
                subtestTab: "scoring",
              });
            }
          }
        }

        if (failedSubtests.size === 0 && missingOptionScores === 0) {
          push({
            category: "escalas",
            status: "ok",
            message:
              itemsWithMatrixCount > 0
                ? `Matrices opción–escala verificadas con puntajes asignados${strictMatrix ? " (las opciones sin fila suman 0)" : ""}.`
                : "Reglas de matriz opción–escala sin ítems asociados; la calificación usará la escala del subtest.",
            node: { kind: "dimensions" },
          });
        }
      }
    }
  }

  // g) Baremos: opcionales cuando la estrategia permite puntaje directo; si existen, cada uno debe tener ≥1 rango activo
  let baremosHaveError = baseValidation.errors.some((e) =>
    BAREMO_ERROR_CODES.has(e.code),
  );
  if (activeBaremos.length === 0) {
    if (strategy === null || strategy.allowsBaremo !== false) {
      push({
        category: "baremos",
        status: "warning",
        message: "Sin baremos: solo se calculará el puntaje directo, sin interpretación normativa",
        node: { kind: "baremos" },
      });
    }
  } else {
    for (const baremo of activeBaremos) {
      if (!baremo.ranges.some(isActiveDraftNode)) {
        baremosHaveError = true;
        push({
          category: "baremos",
          status: "error",
          message: `El baremo «${baremo.name.trim() || baremo.code.trim() || baremo.draftId}» debe tener al menos un rango activo.`,
          node: { kind: "baremos", baremoDraftId: baremo.draftId },
        });
      }
    }
    if (!baremosHaveError) {
      push({
        category: "baremos",
        status: "ok",
        message: `${activeBaremos.length} baremo(s) activo(s) con rangos configurados.`,
        node: { kind: "baremos" },
      });
    }
  }

  const errors = items.filter((entry) => entry.status === "error");
  const warnings = items.filter((entry) => entry.status === "warning");
  const okItems = items.filter((entry) => entry.status === "ok");

  return {
    checkedAt: new Date().toISOString(),
    signature: deepCheckContentSignature(doc),
    passed: errors.length === 0,
    items,
    okItems,
    errors,
    warnings,
  };
}
