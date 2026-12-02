import { describe, expect, it, vi } from "vitest";

import type { Dimension, OptionScore, ScoringRule } from "../../../../api/schemas/instruments";
import { createCleanDocument } from "../../document/__tests__/fixtures";
import {
  deepCheckContentSignature,
  deepCheckVersionDocument,
} from "../deepCheck";

const CLAVE_SIMPLE_STRATEGY = {
  code: "CLAVE_SIMPLE",
  name: "Clave Simple",
  strategyType: "CLAVE_SIMPLE",
  implemented: true,
};

const ACTIVE_RULE: ScoringRule = {
  id: 80,
  versionId: 10,
  subtestId: 20,
  itemId: null,
  strategyId: 1,
  ruleType: "CLAVE_ITEM",
  priority: 1,
  active: true,
  status: "BORRADOR",
  parametersJson: "{}",
  observation: null,
  createdById: "u1",
  createdAt: "2026-06-26T10:30:00.000Z",
  approvedById: null,
  approvedAt: null,
};

const MATRIX_RULE: ScoringRule = {
  ...ACTIVE_RULE,
  id: 81,
  ruleType: "OPCION_DIMENSION",
};

const DIMENSION_1: Dimension = {
  id: 501,
  versionId: 10,
  subtestId: null,
  code: "MEM",
  name: "Memoria",
  description: null,
  order: 1,
  minScore: 0,
  maxScore: 20,
  active: true,
  createdAt: "2026-06-26T10:00:00.000Z",
};

describe("deepCheckVersionDocument", () => {
  it("aprueba un documento completo y sincronizado", async () => {
    const doc = createCleanDocument();
    const report = await deepCheckVersionDocument({
      document: doc,
      hasUnsavedChanges: false,
      hasPendingUploads: false,
      reconciliationPending: false,
      pendingScaleCopySubtestDraftIds: [],
      strategy: CLAVE_SIMPLE_STRATEGY,
      scoringRulesBySubtestId: { 20: [ACTIVE_RULE] },
      deps: {
        fetchDimensions: vi.fn().mockResolvedValue([]),
      },
    });

    expect(report.passed).toBe(true);
    expect(report.errors).toEqual([]);
    expect(report.okItems.length).toBeGreaterThanOrEqual(5);
  });

  it("detecta cambios sin guardar, imágenes pendientes, reconciliación y copias pendientes", async () => {
    const doc = createCleanDocument();
    doc.subtests[0]!.items[0]!.images.push({
      id: null,
      draftId: "img-pending",
      sourceId: null,
      resourceId: null,
      pendingFileId: "pf-1",
      previewUrl: "blob:1",
      status: "CREATED",
      order: 2,
      altText: "Nueva",
      role: "ENUNCIADO",
      fileName: "nueva.png",
    });

    const report = await deepCheckVersionDocument({
      document: doc,
      hasUnsavedChanges: true,
      hasPendingUploads: true,
      reconciliationPending: true,
      pendingScaleCopySubtestDraftIds: ["sub-20"],
      strategy: CLAVE_SIMPLE_STRATEGY,
      scoringRulesBySubtestId: { 20: [ACTIVE_RULE] },
      deps: {
        fetchDimensions: vi.fn().mockResolvedValue([]),
      },
    });

    expect(report.passed).toBe(false);
    const messages = report.errors.map((e) => e.message);
    expect(messages.some((m) => m.includes("cambios locales sin guardar"))).toBe(true);
    expect(messages.some((m) => m.includes("imágenes pendientes"))).toBe(true);
    expect(messages.some((m) => m.includes("reconciliación pendiente"))).toBe(true);
    expect(messages.some((m) => m.includes("copia de escalas"))).toBe(true);
  });

  it("exige enunciado o imagen en cada ítem y texto o imagen en cada opción", async () => {
    const doc = createCleanDocument();
    const item = doc.subtests[0]!.items[0]!;
    item.prompt = "   ";
    item.images = [];
    item.options[1]!.text = "";
    item.options[1]!.images = [];

    const report = await deepCheckVersionDocument({
      document: doc,
      hasUnsavedChanges: false,
      hasPendingUploads: false,
      reconciliationPending: false,
      pendingScaleCopySubtestDraftIds: [],
      strategy: CLAVE_SIMPLE_STRATEGY,
      scoringRulesBySubtestId: { 20: [ACTIVE_RULE] },
      deps: {
        fetchDimensions: vi.fn().mockResolvedValue([]),
      },
    });

    expect(report.passed).toBe(false);
    expect(report.errors.some((e) => e.message.includes("no tiene enunciado ni imagen"))).toBe(true);
    expect(report.errors.some((e) => e.message.includes("no tiene texto ni imagen"))).toBe(true);
  });

  it("emite advertencia cuando un ítem requiere revisión manual", async () => {
    const doc = createCleanDocument();
    const item = doc.subtests[0]!.items[0]!;
    item.responseType = "TEXTO_ABIERTO";
    item.options = [];
    item.answerKey = {
      id: 50,
      draftId: "key-50",
      sourceId: null,
      status: "EXISTING",
      ruleId: 80,
      correctOptionDraftId: null,
      correctOptionId: null,
      expectedText: null,
      expectedNumber: null,
      numericTolerance: null,
      score: 1,
      requiresManualReview: true,
    };

    const report = await deepCheckVersionDocument({
      document: doc,
      hasUnsavedChanges: false,
      hasPendingUploads: false,
      reconciliationPending: false,
      pendingScaleCopySubtestDraftIds: [],
      strategy: CLAVE_SIMPLE_STRATEGY,
      scoringRulesBySubtestId: { 20: [ACTIVE_RULE] },
      deps: {
        fetchDimensions: vi.fn().mockResolvedValue([]),
      },
    });

    expect(report.passed).toBe(true);
    expect(
      report.warnings.some((w) =>
        w.message.includes("requerirá revisión manual; su calificación no será automática"),
      ),
    ).toBe(true);
  });

  it("H1: rechaza clave ligada a regla inactiva, retirada, inexistente o sin ruleId aunque exista otra regla activa en el subtest", async () => {
    const inactiveRule: ScoringRule = { ...ACTIVE_RULE, id: 79, active: false };
    const docInactiveRule = createCleanDocument();
    docInactiveRule.subtests[0]!.items[0]!.answerKey!.ruleId = 79;

    const reportInactive = await deepCheckVersionDocument({
      document: docInactiveRule,
      hasUnsavedChanges: false,
      hasPendingUploads: false,
      reconciliationPending: false,
      pendingScaleCopySubtestDraftIds: [],
      strategy: CLAVE_SIMPLE_STRATEGY,
      scoringRulesBySubtestId: { 20: [inactiveRule, ACTIVE_RULE] },
      deps: { fetchDimensions: vi.fn().mockResolvedValue([]) },
    });

    expect(reportInactive.passed).toBe(false);
    expect(
      reportInactive.errors.some(
        (e) =>
          e.category === "claves" &&
          e.message.includes("IT-1") &&
          e.message.includes("inactiva") &&
          e.message.includes("reasigna la clave a una regla activa"),
      ),
    ).toBe(true);

    // Incluso con requiresManualReview=true, si la regla está inactiva el backend la descarta -> error
    const docManualInactive = createCleanDocument();
    docManualInactive.subtests[0]!.items[0]!.answerKey = {
      ...docManualInactive.subtests[0]!.items[0]!.answerKey!,
      ruleId: 79,
      requiresManualReview: true,
    };
    const reportManualInactive = await deepCheckVersionDocument({
      document: docManualInactive,
      hasUnsavedChanges: false,
      hasPendingUploads: false,
      reconciliationPending: false,
      pendingScaleCopySubtestDraftIds: [],
      strategy: CLAVE_SIMPLE_STRATEGY,
      scoringRulesBySubtestId: { 20: [inactiveRule, ACTIVE_RULE] },
      deps: { fetchDimensions: vi.fn().mockResolvedValue([]) },
    });
    expect(reportManualInactive.passed).toBe(false);

    // Regla en estado RETIRADO -> error
    const retiredRule: ScoringRule = { ...ACTIVE_RULE, id: 78, active: true, status: "RETIRADO" };
    const docRetired = createCleanDocument();
    docRetired.subtests[0]!.items[0]!.answerKey!.ruleId = 78;
    const reportRetired = await deepCheckVersionDocument({
      document: docRetired,
      hasUnsavedChanges: false,
      hasPendingUploads: false,
      reconciliationPending: false,
      pendingScaleCopySubtestDraftIds: [],
      strategy: CLAVE_SIMPLE_STRATEGY,
      scoringRulesBySubtestId: { 20: [retiredRule, ACTIVE_RULE] },
      deps: { fetchDimensions: vi.fn().mockResolvedValue([]) },
    });
    expect(reportRetired.passed).toBe(false);
    expect(
      reportRetired.errors.some(
        (e) => e.category === "claves" && e.message.includes("retirada"),
      ),
    ).toBe(true);

    // ruleId inexistente en ese subtest aunque exista regla activa -> error
    const docMissingRule = createCleanDocument();
    docMissingRule.subtests[0]!.items[0]!.answerKey!.ruleId = 999;
    const reportMissing = await deepCheckVersionDocument({
      document: docMissingRule,
      hasUnsavedChanges: false,
      hasPendingUploads: false,
      reconciliationPending: false,
      pendingScaleCopySubtestDraftIds: [],
      strategy: CLAVE_SIMPLE_STRATEGY,
      scoringRulesBySubtestId: { 20: [ACTIVE_RULE] },
      deps: { fetchDimensions: vi.fn().mockResolvedValue([]) },
    });
    expect(reportMissing.passed).toBe(false);
    expect(
      reportMissing.errors.some(
        (e) =>
          e.category === "claves" &&
          e.message.includes("IT-1") &&
          e.message.includes("no existe en este subtest") &&
          /reasigna la clave a una regla activa/i.test(e.message),
      ),
    ).toBe(true);

    // ruleId nulo -> error (el backend exige regla_calificacion_id NOT NULL y activa)
    const docNullRule = createCleanDocument();
    docNullRule.subtests[0]!.items[0]!.answerKey!.ruleId = null;
    const reportNullRule = await deepCheckVersionDocument({
      document: docNullRule,
      hasUnsavedChanges: false,
      hasPendingUploads: false,
      reconciliationPending: false,
      pendingScaleCopySubtestDraftIds: [],
      strategy: CLAVE_SIMPLE_STRATEGY,
      scoringRulesBySubtestId: { 20: [ACTIVE_RULE] },
      deps: { fetchDimensions: vi.fn().mockResolvedValue([]) },
    });
    expect(reportNullRule.passed).toBe(false);
    expect(
      reportNullRule.errors.some(
        (e) =>
          e.category === "claves" &&
          e.message.includes("IT-1") &&
          e.message.includes("no tiene regla de calificación asignada"),
      ),
    ).toBe(true);
  });

  it("exige al menos una regla de calificación activa por subtest guardado", async () => {
    const doc = createCleanDocument();
    const report = await deepCheckVersionDocument({
      document: doc,
      hasUnsavedChanges: false,
      hasPendingUploads: false,
      reconciliationPending: false,
      pendingScaleCopySubtestDraftIds: [],
      strategy: CLAVE_SIMPLE_STRATEGY,
      scoringRulesBySubtestId: { 20: [{ ...ACTIVE_RULE, active: false }] },
      deps: {
        fetchDimensions: vi.fn().mockResolvedValue([]),
      },
    });

    expect(report.passed).toBe(false);
    expect(
      report.errors.some(
        (e) =>
          e.category === "reglas" &&
          e.message.includes("no tiene reglas de calificación activas") &&
          e.subtestTab === "scoring",
      ),
    ).toBe(true);
  });

  it("R1/R2: advierte cuando falta baremo en una escala y exige matriz utilizable hacia escalas activas, capturando fallos de red", async () => {
    const doc = createCleanDocument();
    // Escala activa pero el baremo no apunta a ella -> advertencia (no bloquea)
    // Opción B (id 41) sin puntaje en matriz -> error (R2)
    const reportMissingScaleBaremo = await deepCheckVersionDocument({
      document: doc,
      hasUnsavedChanges: false,
      hasPendingUploads: false,
      reconciliationPending: false,
      pendingScaleCopySubtestDraftIds: [],
      strategy: CLAVE_SIMPLE_STRATEGY,
      scoringRulesBySubtestId: { 20: [ACTIVE_RULE, MATRIX_RULE] },
      deps: {
        fetchDimensions: vi.fn().mockResolvedValue([DIMENSION_1]),
        fetchOptionScores: vi.fn().mockResolvedValue([
          { id: 1, ruleId: 81, optionId: 40, dimensionId: 501, score: 2, weight: 1, active: true },
        ] satisfies OptionScore[]),
      },
    });

    expect(reportMissingScaleBaremo.passed).toBe(false);
    expect(
      reportMissingScaleBaremo.warnings.some((w) =>
        w.message.includes("La escala «Memoria» (MEM) no tiene un baremo activo"),
      ),
    ).toBe(true);
    // Opción B (id 41) sin fila utilizable en matriz -> error nombrando ítem y opción
    expect(
      reportMissingScaleBaremo.errors.some(
        (e) =>
          e.category === "escalas" &&
          e.message.includes("IT-1") &&
          e.message.includes("B"),
      ),
    ).toBe(true);

    // Fallo de red al consultar dimensiones
    const networkFailureReport = await deepCheckVersionDocument({
      document: doc,
      hasUnsavedChanges: false,
      hasPendingUploads: false,
      reconciliationPending: false,
      pendingScaleCopySubtestDraftIds: [],
      strategy: CLAVE_SIMPLE_STRATEGY,
      scoringRulesBySubtestId: { 20: [ACTIVE_RULE] },
      deps: {
        fetchDimensions: vi.fn().mockRejectedValue(new Error("Timeout 504")),
      },
    });

    expect(networkFailureReport.passed).toBe(false);
    expect(
      networkFailureReport.errors.some((e) =>
        e.message.includes("No se pudieron verificar las escalas de la versión: Timeout 504"),
      ),
    ).toBe(true);
  });

  it("R2: ignora filas de matriz cuya escala está inactiva o eliminada y marca error nombrando ítem y opción", async () => {
    const doc = createCleanDocument();
    const inactiveDimension: Dimension = {
      ...DIMENSION_1,
      id: 502,
      code: "ATN",
      name: "Atención",
      active: false,
    };

    const report = await deepCheckVersionDocument({
      document: doc,
      hasUnsavedChanges: false,
      hasPendingUploads: false,
      reconciliationPending: false,
      pendingScaleCopySubtestDraftIds: [],
      strategy: { ...CLAVE_SIMPLE_STRATEGY, allowsBaremo: true },
      scoringRulesBySubtestId: { 20: [ACTIVE_RULE, MATRIX_RULE] },
      deps: {
        fetchDimensions: vi.fn().mockResolvedValue([DIMENSION_1, inactiveDimension]),
        fetchOptionScores: vi.fn().mockResolvedValue([
          // Opción A (40) apunta a escala activa 501
          { id: 1, ruleId: 81, optionId: 40, dimensionId: 501, score: 2, weight: 1, active: true },
          // Opción B (41) apunta solo a escala inactiva 502 -> no cuenta
          { id: 2, ruleId: 81, optionId: 41, dimensionId: 502, score: 1, weight: 1, active: true },
        ] satisfies OptionScore[]),
      },
    });

    expect(report.passed).toBe(false);
    const matrixErrors = report.errors.filter((e) => e.category === "escalas");
    expect(matrixErrors).toHaveLength(1);
    expect(matrixErrors[0]!.message).toContain("IT-1");
    expect(matrixErrors[0]!.message).toContain("B");
    expect(matrixErrors[0]!.message).not.toContain("(A");

    // Si todas las filas del ítem apuntan a escalas inactivas, el motor las descarta antes de decidir
    // si el ítem usa matriz y aplica el puntaje a la escala del subtest: no es error.
    const reportAllInactiveScale = await deepCheckVersionDocument({
      document: doc,
      hasUnsavedChanges: false,
      hasPendingUploads: false,
      reconciliationPending: false,
      pendingScaleCopySubtestDraftIds: [],
      strategy: { ...CLAVE_SIMPLE_STRATEGY, allowsBaremo: true },
      scoringRulesBySubtestId: { 20: [ACTIVE_RULE, MATRIX_RULE] },
      deps: {
        fetchDimensions: vi.fn().mockResolvedValue([DIMENSION_1, inactiveDimension]),
        fetchOptionScores: vi.fn().mockResolvedValue([
          { id: 1, ruleId: 81, optionId: 40, dimensionId: 502, score: 2, weight: 1, active: true },
          { id: 2, ruleId: 81, optionId: 41, dimensionId: 502, score: 1, weight: 1, active: true },
        ] satisfies OptionScore[]),
      },
    });
    expect(reportAllInactiveScale.passed).toBe(true);
    expect(reportAllInactiveScale.errors.filter((e) => e.category === "escalas")).toEqual([]);

    // Si B además tiene una fila activa hacia una escala activa, pasa
    const reportFixed = await deepCheckVersionDocument({
      document: doc,
      hasUnsavedChanges: false,
      hasPendingUploads: false,
      reconciliationPending: false,
      pendingScaleCopySubtestDraftIds: [],
      strategy: { ...CLAVE_SIMPLE_STRATEGY, allowsBaremo: true },
      scoringRulesBySubtestId: { 20: [ACTIVE_RULE, MATRIX_RULE] },
      deps: {
        fetchDimensions: vi.fn().mockResolvedValue([DIMENSION_1, inactiveDimension]),
        fetchOptionScores: vi.fn().mockResolvedValue([
          { id: 1, ruleId: 81, optionId: 40, dimensionId: 501, score: 2, weight: 1, active: true },
          { id: 2, ruleId: 81, optionId: 41, dimensionId: 502, score: 1, weight: 1, active: true },
          { id: 3, ruleId: 81, optionId: 41, dimensionId: 501, score: 3, weight: 1, active: true },
        ] satisfies OptionScore[]),
      },
    });

    expect(reportFixed.passed).toBe(true);
    expect(reportFixed.errors).toEqual([]);
  });

  it("H1: excluye ítems con revisión manual y permite ítems sin filas de matriz aunque otro ítem del subtest sí la use", async () => {
    const baseDoc = createCleanDocument();
    const item1 = baseDoc.subtests[0]!.items[0]!;
    const itemWithoutMatrix = {
      ...item1,
      id: 31,
      draftId: "item-31",
      code: "IT-2",
      order: 2,
      options: [
        { ...item1.options[0]!, id: 42, draftId: "opt-42", code: "A", order: 1 },
        { ...item1.options[1]!, id: 43, draftId: "opt-43", code: "B", order: 2 },
      ],
      answerKey: {
        ...item1.answerKey!,
        id: 51,
        draftId: "key-51",
        correctOptionDraftId: "opt-42",
        correctOptionId: 42,
      },
    };
    const manualItem = {
      ...item1,
      id: 32,
      draftId: "item-32",
      code: "IT-3",
      order: 3,
      options: [
        { ...item1.options[0]!, id: 44, draftId: "opt-44", code: "A", order: 1 },
        { ...item1.options[1]!, id: 45, draftId: "opt-45", code: "B", order: 2 },
      ],
      answerKey: {
        ...item1.answerKey!,
        id: 52,
        draftId: "key-52",
        correctOptionDraftId: null,
        correctOptionId: null,
        requiresManualReview: true,
      },
    };
    const doc = {
      ...baseDoc,
      subtests: [
        {
          ...baseDoc.subtests[0]!,
          items: [item1, itemWithoutMatrix, manualItem],
        },
      ],
    };

    const report = await deepCheckVersionDocument({
      document: doc,
      hasUnsavedChanges: false,
      hasPendingUploads: false,
      reconciliationPending: false,
      pendingScaleCopySubtestDraftIds: [],
      strategy: { ...CLAVE_SIMPLE_STRATEGY, allowsBaremo: true },
      scoringRulesBySubtestId: { 20: [ACTIVE_RULE, MATRIX_RULE] },
      deps: {
        fetchDimensions: vi.fn().mockResolvedValue([DIMENSION_1]),
        fetchOptionScores: vi.fn().mockResolvedValue([
          // IT-1 usa la matriz en sus dos opciones activas
          { id: 1, ruleId: 81, optionId: 40, dimensionId: 501, score: 2, weight: 1, active: true },
          { id: 2, ruleId: 81, optionId: 41, dimensionId: 501, score: 1, weight: 1, active: true },
          // IT-2 solo tiene filas desactivadas -> el motor lo trata como sin matriz (no es error)
          { id: 3, ruleId: 81, optionId: 42, dimensionId: 501, score: 1, weight: 1, active: false },
          // IT-3 requiere revisión manual -> DimensionAccumulator lo excluye aunque falte opción 45
          { id: 4, ruleId: 81, optionId: 44, dimensionId: 501, score: 1, weight: 1, active: true },
        ] satisfies OptionScore[]),
      },
    });

    expect(report.passed).toBe(true);
    expect(report.errors).toEqual([]);
  });

  describe("MATRIZ_DIMENSIONAL (estrategia sin clave)", () => {
    const MATRIZ_STRATEGY = {
      code: "MATRIZ_DIMENSIONAL",
      name: "Matriz dimensional",
      strategyType: "MATRIZ_DIMENSIONAL",
      implemented: true,
    };

    /** Ítem OPCION_UNICA sin clave con opciones A, B y NIN (esta última sin fila en la matriz). */
    function keylessDocument() {
      const doc = createCleanDocument();
      const item = doc.subtests[0]!.items[0]!;
      item.answerKey = null;
      item.options.push({
        id: 42,
        draftId: "opt-42",
        sourceId: null,
        status: "EXISTING",
        code: "NIN",
        text: "Ninguna",
        order: 3,
        ordinalValue: null,
        images: [],
      });
      return doc;
    }

    const run = (
      doc = keylessDocument(),
      rows: OptionScore[] = [
        { id: 1, ruleId: 81, optionId: 40, dimensionId: 501, score: 1, weight: 1, active: true },
        { id: 2, ruleId: 81, optionId: 41, dimensionId: 501, score: 1, weight: 1, active: true },
      ],
      rules: ScoringRule[] = [MATRIX_RULE],
      strategy: typeof MATRIZ_STRATEGY | typeof CLAVE_SIMPLE_STRATEGY = MATRIZ_STRATEGY,
    ) =>
      deepCheckVersionDocument({
        document: doc,
        hasUnsavedChanges: false,
        hasPendingUploads: false,
        reconciliationPending: false,
        pendingScaleCopySubtestDraftIds: [],
        strategy,
        scoringRulesBySubtestId: { 20: rules },
        deps: {
          fetchDimensions: vi.fn().mockResolvedValue([DIMENSION_1]),
          fetchOptionScores: vi.fn().mockResolvedValue(rows),
        },
      });

    it("pasa sin clave de respuesta y con una opción sin fila (cero implícito)", async () => {
      const report = await run();

      expect(report.errors).toEqual([]);
      expect(report.passed).toBe(true);
      const okMessages = report.okItems.map((i) => i.message);
      expect(okMessages).toContain(
        "La estrategia «Matriz dimensional» no usa claves de respuesta; se califica con la matriz opción–escala.",
      );
      expect(okMessages.some((m) => m.includes("las opciones sin fila suman 0"))).toBe(true);
      expect(okMessages.some((m) => m.includes("Todos los ítems tienen clave"))).toBe(false);
    });

    it("OPCION_MULTIPLE sin clave no es error con la estrategia sin clave", async () => {
      const doc = keylessDocument();
      doc.subtests[0]!.items[0]!.responseType = "OPCION_MULTIPLE";
      const report = await run(doc);
      expect(report.errors.filter((e) => e.category === "claves")).toEqual([]);
    });

    it("TEXTO_ABIERTO sin clave sigue siendo error de claves", async () => {
      const doc = keylessDocument();
      doc.subtests[0]!.items[0]!.responseType = "TEXTO_ABIERTO";
      const report = await run(doc);
      expect(report.errors.some((e) => e.category === "claves" && e.message.includes("texto abierto"))).toBe(true);
    });

    it("falla si un ítem de opciones no tiene ninguna opción con fila utilizable", async () => {
      const report = await run(undefined, [
        // Filas de la regla solo hacia una escala inactiva/inexistente: ninguna es utilizable.
        { id: 1, ruleId: 81, optionId: 40, dimensionId: 999, score: 1, weight: 1, active: true },
        { id: 2, ruleId: 81, optionId: 41, dimensionId: 501, score: 1, weight: 1, active: false },
      ]);

      expect(report.passed).toBe(false);
      const matrixErrors = report.errors.filter((e) => e.category === "escalas");
      expect(matrixErrors).toHaveLength(1);
      expect(matrixErrors[0]!.message).toBe(
        "El ítem «IT-1» (Memoria Visual) no tiene ninguna opción activa con fila utilizable en la matriz opción–escala.",
      );
    });

    it("falla si un ítem queda fuera de la regla OPCION_DIMENSION aplicable (regla de otro ítem)", async () => {
      const report = await run(undefined, undefined, [{ ...MATRIX_RULE, itemId: 999 }]);
      expect(report.passed).toBe(false);
      expect(
        report.errors.some((e) => e.category === "escalas" && e.message.includes("ninguna opción activa con fila utilizable")),
      ).toBe(true);
    });

    it("falla si no hay ninguna regla OPCION_DIMENSION elegible", async () => {
      const report = await run(undefined, [], [ACTIVE_RULE]);

      expect(report.passed).toBe(false);
      expect(
        report.errors.some((e) => e.category === "escalas" && e.message.includes("requiere una matriz opción–escala")),
      ).toBe(true);

      // Una regla OPCION_DIMENSION retirada/inactiva tampoco cuenta.
      const inactive = await run(undefined, [], [ACTIVE_RULE, { ...MATRIX_RULE, active: false }]);
      expect(inactive.errors.some((e) => e.message.includes("requiere una matriz opción–escala"))).toBe(true);
    });

    it("un ítem con revisión manual también exige fila utilizable (la estrategia la ignora)", async () => {
      const doc = keylessDocument();
      doc.subtests[0]!.items[0]!.answerKey = {
        ...createCleanDocument().subtests[0]!.items[0]!.answerKey!,
        requiresManualReview: true,
      };
      const report = await run(doc, []);
      expect(report.passed).toBe(false);
      expect(
        report.errors.some((e) => e.category === "escalas" && e.message.includes("ninguna opción activa con fila utilizable")),
      ).toBe(true);
    });

    it("una fila que solo pertenece a una opción inactiva no cuenta", async () => {
      const doc = keylessDocument();
      doc.subtests[0]!.items[0]!.options.find((opt) => opt.id === 40)!.persistedInactive = true;
      const report = await run(doc, [
        { id: 1, ruleId: 81, optionId: 40, dimensionId: 501, score: 1, weight: 1, active: true },
      ]);
      expect(report.passed).toBe(false);
      expect(
        report.errors.some((e) => e.category === "escalas" && e.message.includes("ninguna opción activa con fila utilizable")),
      ).toBe(true);
    });

    it("un ítem que no se responde con opciones es error de matriz", async () => {
      const doc = keylessDocument();
      doc.subtests[0]!.items[0]!.responseType = "NUMERICA";
      const report = await run(doc);
      expect(report.passed).toBe(false);
      expect(
        report.errors.some((e) => e.category === "escalas" && e.message.includes("no se responde con opciones")),
      ).toBe(true);
    });

    it("ignora una clave heredada ligada a una regla inactiva o con revisión manual", async () => {
      const doc = keylessDocument();
      doc.subtests[0]!.items[0]!.answerKey = {
        ...createCleanDocument().subtests[0]!.items[0]!.answerKey!,
        requiresManualReview: true,
      };
      const inactiveKeyRule = await run(doc, undefined, [{ ...ACTIVE_RULE, active: false }, MATRIX_RULE]);
      expect(inactiveKeyRule.errors).toEqual([]);
      expect(inactiveKeyRule.passed).toBe(true);

      const activeKeyRule = await run(doc, undefined, [ACTIVE_RULE, MATRIX_RULE]);
      expect(activeKeyRule.errors).toEqual([]);
      expect(activeKeyRule.warnings.some((w) => w.message.includes("revisión manual"))).toBe(false);
    });

    it("CLAVE_SIMPLE conserva la exigencia de clave y de fila por opción", async () => {
      // Sin clave: sigue fallando (MISSING_ANSWER_KEY / opción correcta).
      const noKey = await run(undefined, undefined, [ACTIVE_RULE, MATRIX_RULE], CLAVE_SIMPLE_STRATEGY);
      expect(noKey.passed).toBe(false);
      expect(noKey.errors.some((e) => e.category === "claves")).toBe(true);

      // Con clave: la opción sin fila (NIN) sigue siendo error de matriz y no aparece el mensaje de estrategia sin clave.
      const doc = keylessDocument();
      doc.subtests[0]!.items[0]!.answerKey = createCleanDocument().subtests[0]!.items[0]!.answerKey;
      const withKey = await run(doc, undefined, [ACTIVE_RULE, MATRIX_RULE], CLAVE_SIMPLE_STRATEGY);
      expect(withKey.errors.some((e) => e.category === "escalas" && e.message.includes("NIN"))).toBe(true);
      expect(withKey.okItems.some((i) => i.message.includes("no usa claves"))).toBe(false);

      // Con CLAVE_SIMPLE y sin ninguna regla de matriz no se exige matriz.
      const noMatrix = await run(createCleanDocument(), [], [ACTIVE_RULE], CLAVE_SIMPLE_STRATEGY);
      expect(noMatrix.errors).toEqual([]);
    });
  });

  it("H2: consulta todas las reglas de matriz (12 reglas) con concurrencia <= 4 y falla si alguna consulta falla", async () => {
    const doc = createCleanDocument();
    const twelveMatrixRules: ScoringRule[] = Array.from({ length: 12 }, (_, idx) => ({
      ...MATRIX_RULE,
      id: 200 + idx,
    }));

    let activeRequests = 0;
    let maxConcurrent = 0;
    const requestedRuleIds: number[] = [];

    const fetchOptionScores = vi.fn(async (ruleId: number): Promise<OptionScore[]> => {
      activeRequests += 1;
      maxConcurrent = Math.max(maxConcurrent, activeRequests);
      requestedRuleIds.push(ruleId);
      await new Promise((resolve) => setTimeout(resolve, 10));
      activeRequests -= 1;
      if (ruleId === 200) {
        return [
          { id: 1, ruleId: 200, optionId: 40, dimensionId: 501, score: 2, weight: 1, active: true },
          { id: 2, ruleId: 200, optionId: 41, dimensionId: 501, score: 1, weight: 1, active: true },
        ];
      }
      return [];
    });

    const report = await deepCheckVersionDocument({
      document: doc,
      hasUnsavedChanges: false,
      hasPendingUploads: false,
      reconciliationPending: false,
      pendingScaleCopySubtestDraftIds: [],
      strategy: CLAVE_SIMPLE_STRATEGY,
      scoringRulesBySubtestId: {
        20: [ACTIVE_RULE, ...twelveMatrixRules],
      },
      deps: {
        fetchDimensions: vi.fn().mockResolvedValue([DIMENSION_1]),
        fetchOptionScores,
      },
    });

    expect(fetchOptionScores).toHaveBeenCalledTimes(12);
    expect(requestedRuleIds).toHaveLength(12);
    expect(new Set(requestedRuleIds)).toEqual(new Set(twelveMatrixRules.map((r) => r.id)));
    expect(maxConcurrent).toBeGreaterThanOrEqual(2);
    expect(maxConcurrent).toBeLessThanOrEqual(4);
    expect(report.passed).toBe(true);
    expect(report.errors).toEqual([]);

    // Si una de las 12 consultas falla -> no pasa nunca por omisión
    const failingFetch = vi.fn(async (ruleId: number): Promise<OptionScore[]> => {
      if (ruleId === 206) {
        throw new Error("503 Service Unavailable");
      }
      return [];
    });

    const failedReport = await deepCheckVersionDocument({
      document: doc,
      hasUnsavedChanges: false,
      hasPendingUploads: false,
      reconciliationPending: false,
      pendingScaleCopySubtestDraftIds: [],
      strategy: CLAVE_SIMPLE_STRATEGY,
      scoringRulesBySubtestId: {
        20: [ACTIVE_RULE, ...twelveMatrixRules],
      },
      deps: {
        fetchDimensions: vi.fn().mockResolvedValue([DIMENSION_1]),
        fetchOptionScores: failingFetch,
      },
    });

    expect(failingFetch).toHaveBeenCalledTimes(12);
    expect(failedReport.passed).toBe(false);
    expect(
      failedReport.errors.some(
        (e) =>
          e.category === "escalas" &&
          e.message.includes("No se pudo consultar la matriz opción–escala") &&
          e.message.includes("503 Service Unavailable"),
      ),
    ).toBe(true);

    // Si falta fetchOptionScores existiendo reglas de matriz -> tampoco pasa por omisión
    const missingDepReport = await deepCheckVersionDocument({
      document: doc,
      hasUnsavedChanges: false,
      hasPendingUploads: false,
      reconciliationPending: false,
      pendingScaleCopySubtestDraftIds: [],
      strategy: CLAVE_SIMPLE_STRATEGY,
      scoringRulesBySubtestId: { 20: [ACTIVE_RULE, MATRIX_RULE] },
      deps: {
        fetchDimensions: vi.fn().mockResolvedValue([DIMENSION_1]),
      },
    });
    expect(missingDepReport.passed).toBe(false);
    expect(
      missingDepReport.errors.some(
        (e) =>
          e.category === "escalas" &&
          e.message.includes("el servicio de consulta no está disponible"),
      ),
    ).toBe(true);
  });

  it("R1: sin baremos emite advertencia y passed=true; si hay baremo activo sin rangos emite error", async () => {
    const docNoBaremo = createCleanDocument({ baremos: [] });
    const report1 = await deepCheckVersionDocument({
      document: docNoBaremo,
      hasUnsavedChanges: false,
      hasPendingUploads: false,
      reconciliationPending: false,
      pendingScaleCopySubtestDraftIds: [],
      strategy: { ...CLAVE_SIMPLE_STRATEGY, allowsBaremo: true },
      scoringRulesBySubtestId: { 20: [ACTIVE_RULE] },
      deps: { fetchDimensions: vi.fn().mockResolvedValue([]) },
    });
    expect(report1.passed).toBe(true);
    expect(report1.errors).toEqual([]);
    expect(
      report1.warnings.some(
        (w) =>
          w.category === "baremos" &&
          w.message === "Sin baremos: solo se calculará el puntaje directo, sin interpretación normativa",
      ),
    ).toBe(true);

    const docEmptyRanges = createCleanDocument();
    docEmptyRanges.baremos[0]!.ranges = [];
    const report2 = await deepCheckVersionDocument({
      document: docEmptyRanges,
      hasUnsavedChanges: false,
      hasPendingUploads: false,
      reconciliationPending: false,
      pendingScaleCopySubtestDraftIds: [],
      strategy: CLAVE_SIMPLE_STRATEGY,
      scoringRulesBySubtestId: { 20: [ACTIVE_RULE] },
      deps: { fetchDimensions: vi.fn().mockResolvedValue([]) },
    });
    expect(report2.passed).toBe(false);
    expect(
      report2.errors.some((e) => e.message.includes("debe tener al menos un rango activo")),
    ).toBe(true);
  });

  it("deepCheckContentSignature ignora cambios de status/metaDirty pero detecta cambios de contenido", () => {
    const doc = createCleanDocument();
    const sig1 = deepCheckContentSignature(doc);
    const sigApproved = deepCheckContentSignature({
      ...doc,
      version: { ...doc.version, status: "APROBADO", metaDirty: true },
    });
    const sigEdited = deepCheckContentSignature({
      ...doc,
      version: { ...doc.version, instructions: "Otra instrucción" },
    });

    expect(sigApproved).toBe(sig1);
    expect(sigEdited).not.toBe(sig1);
  });
});
