import { describe, expect, it } from "vitest";
import { KEYLESS_STRATEGY_TYPES, strategyUsesAnswerKeys, validateVersionDocument } from "../schema";
import { nodeKeyOf, type DocumentAnswerKey, type VersionDocument } from "../types";
import { createCleanDocument } from "./fixtures";

describe("validateVersionDocument", () => {
  it("aprueba documento válido y calcula canApprove / canPublish según estado y opciones", () => {
    const doc = createCleanDocument();

    const rDraft = validateVersionDocument(doc);
    expect(rDraft.valid).toBe(true);
    expect(rDraft.errors).toEqual([]);
    expect(rDraft.warnings).toEqual([]);
    expect(rDraft.canApprove).toBe(true);
    expect(rDraft.canPublish).toBe(false);
    expect(rDraft.checklist.every((c) => c.passed)).toBe(true);

    const rUnsaved = validateVersionDocument(doc, { hasUnsavedChanges: true });
    expect(rUnsaved.canApprove).toBe(false);

    expect(validateVersionDocument(doc, { hasActiveScoringRules: false }).canApprove).toBe(false);

    doc.version.status = "APROBADO";
    const rApproved = validateVersionDocument(doc);
    expect(rApproved.canApprove).toBe(false);
    expect(rApproved.canPublish).toBe(true);

    const rNoRules = validateVersionDocument(doc, { hasActiveScoringRules: false });
    expect(rNoRules.canPublish).toBe(false);

    doc.version.status = "PUBLICADO";
    const rPublished = validateVersionDocument(doc);
    expect(rPublished.canApprove).toBe(false);
    expect(rPublished.canPublish).toBe(false);
  });

  it("PENDING_SCALE_COPY impide aprobar y publicar pero no bloquea el guardado", () => {
    const doc = createCleanDocument();
    const subtest = doc.subtests[0]!;

    expect(validateVersionDocument(doc, { pendingScaleCopySubtestDraftIds: [] }).canApprove).toBe(true);

    const report = validateVersionDocument(doc, { pendingScaleCopySubtestDraftIds: [subtest.draftId] });
    const problem = report.errors.find((entry) => entry.code === "PENDING_SCALE_COPY");
    expect(problem).toMatchObject({
      message: "Falta completar la copia de escalas, matriz y baremos de este subtest.",
      node: { kind: "subtest", subtestDraftId: subtest.draftId },
    });
    expect(problem?.blocksSave).not.toBe(true);
    expect(report.canSave).toBe(true);
    expect(report.canApprove).toBe(false);
    expect(report.checklist.find((entry) => entry.id === "options-keys")?.passed).toBe(false);
    expect(report.byNodeKey[nodeKeyOf({ kind: "subtest", subtestDraftId: subtest.draftId })]).toHaveLength(1);

    doc.version.status = "APROBADO";
    expect(
      validateVersionDocument(doc, { pendingScaleCopySubtestDraftIds: [subtest.draftId] }).canPublish,
    ).toBe(false);

    // Un draftId que no es de un subtest activo no genera problemas.
    expect(
      validateVersionDocument(createCleanDocument(), { pendingScaleCopySubtestDraftIds: ["sub-otro"] }).errors,
    ).toEqual([]);
  });

  it("reporta errores bloqueantes de versión, subtests, códigos/órdenes duplicados y tiempos", () => {
    const doc = createCleanDocument();
    doc.version.number = "   ";
    doc.version.strategyId = null;
    doc.version.timeLimitSeconds = 0;

    doc.subtests.push({
      ...doc.subtests[0]!,
      id: null,
      draftId: "sub-dup",
      status: "CREATED",
      code: " mem ",
      name: "  ",
      order: 1,
      timeLimitSeconds: -5,
      items: [],
    });

    // Un nodo DELETED con mismo código/orden NO debe contar como duplicado
    doc.subtests.push({
      ...doc.subtests[0]!,
      id: 999,
      draftId: "sub-del",
      status: "DELETED",
      code: "MEM",
      order: 1,
      items: [],
    });

    const report = validateVersionDocument(doc);
    expect(report.valid).toBe(false);
    const codes = new Set(report.errors.map((e) => e.code));

    expect(codes.has("VERSION_NUMBER_REQUIRED")).toBe(true);
    expect(codes.has("VERSION_STRATEGY_REQUIRED")).toBe(true);
    expect(codes.has("INVALID_VERSION_TIME_LIMIT")).toBe(true);
    expect(codes.has("DUPLICATE_CODE")).toBe(true);
    expect(codes.has("DUPLICATE_ORDER")).toBe(true);
    expect(codes.has("SUBTEST_NAME_REQUIRED")).toBe(true);
    expect(codes.has("INVALID_SUBTEST_TIME_LIMIT")).toBe(true);
    expect(codes.has("SUBTEST_WITHOUT_ITEMS")).toBe(true);
    expect(report.byNodeKey[nodeKeyOf({ kind: "version" })]?.length).toBeGreaterThan(0);
    expect(
      report.byNodeKey[nodeKeyOf({ kind: "subtest", subtestDraftId: "sub-dup" })]?.length,
    ).toBeGreaterThan(0);
  });

  it("reporta error cuando no hay subtests activos", () => {
    const doc = createCleanDocument();
    doc.subtests[0]!.status = "DELETED";
    const report = validateVersionDocument(doc);
    expect(report.valid).toBe(false);
    expect(report.errors.some((e) => e.code === "NO_ACTIVE_SUBTESTS")).toBe(true);
  });

  it("valida ítems de opciones, claves OPCION_UNICA/VF/NUMERICA, puntajes y códigos/órdenes de ítems y opciones", () => {
    const doc = createCleanDocument();
    const sub = doc.subtests[0]!;
    const item1 = sub.items[0]!;

    // Puntaje y tiempo inválidos + opción borrada que deja clave colgante
    item1.baseScore = -1;
    item1.timeLimitSeconds = 0;
    item1.options[0]!.status = "DELETED"; // Solo queda 1 opción activa y además era la correcta!
    item1.answerKey!.score = -2;

    // Segundo ítem NUMERICA sin expectedNumber y con tolerancia negativa
    sub.items.push({
      id: null,
      draftId: "item-num",
      sourceId: null,
      status: "CREATED",
      code: " it-1 ",
      itemType: "SOLO_TEXTO",
      responseType: "NUMERICA",
      prompt: "2+2?",
      instruction: "",
      order: 1,
      baseScore: 1,
      timeLimitSeconds: null,
      required: true,
      confidential: true,
      images: [],
      options: [],
      answerKey: {
        id: null,
        draftId: "key-num",
        sourceId: null,
        status: "CREATED",
        ruleId: 80,
        correctOptionDraftId: null,
        correctOptionId: null,
        expectedText: null,
        expectedNumber: null,
        numericTolerance: -0.5,
        score: 1,
        requiresManualReview: false,
      },
    });

    const report = validateVersionDocument(doc);
    const codes = new Set(report.errors.map((e) => e.code));
    expect(codes.has("NEGATIVE_ITEM_BASE_SCORE")).toBe(true);
    expect(codes.has("INVALID_ITEM_TIME_LIMIT")).toBe(true);
    expect(codes.has("INSUFFICIENT_OPTIONS")).toBe(true);
    expect(codes.has("MISSING_CORRECT_OPTION")).toBe(true);
    expect(codes.has("NEGATIVE_KEY_SCORE")).toBe(true);
    expect(codes.has("DUPLICATE_CODE")).toBe(true);
    expect(codes.has("DUPLICATE_ORDER")).toBe(true);
    expect(codes.has("MISSING_EXPECTED_NUMBER")).toBe(true);
    expect(codes.has("NEGATIVE_NUMERIC_TOLERANCE")).toBe(true);
  });

  it("valida errores de baremos y rangos invertidos, inválidos o solapados", () => {
    const doc = createCleanDocument();
    const baremo = doc.baremos[0]!;
    baremo.code = "";
    baremo.name = "";
    baremo.ranges = [
      {
        id: 1,
        draftId: "r1",
        status: "EXISTING",
        minScore: 15,
        maxScore: 10,
        percentile: 120,
        category: "",
        interpretation: "",
        recommendation: "",
        order: 1,
      },
      {
        id: 2,
        draftId: "r2",
        status: "EXISTING",
        minScore: 0,
        maxScore: 10,
        percentile: 20,
        category: "Bajo",
        interpretation: "",
        recommendation: "",
        order: 2,
      },
      {
        id: 3,
        draftId: "r3",
        status: "EXISTING",
        minScore: 10,
        maxScore: 20,
        percentile: 80,
        category: "Alto",
        interpretation: "",
        recommendation: "",
        order: 3,
      },
    ];

    const report = validateVersionDocument(doc);
    const codes = new Set(report.errors.map((e) => e.code));
    expect(codes.has("BAREMO_CODE_REQUIRED")).toBe(true);
    expect(codes.has("BAREMO_NAME_REQUIRED")).toBe(true);
    expect(codes.has("BAREMO_RANGE_INVERTED")).toBe(true);
    expect(codes.has("BAREMO_RANGE_CATEGORY_REQUIRED")).toBe(true);
    expect(codes.has("BAREMO_RANGE_PERCENTILE_OUT_OF_RANGE")).toBe(true);
    expect(codes.has("BAREMO_RANGES_OVERLAP")).toBe(true);
  });

  it("emite advertencias no bloqueantes sin invalidar el documento", () => {
    const doc = createCleanDocument();
    doc.version.instructions = "";
    doc.subtests[0]!.timeLimitSeconds = null;
    doc.subtests[0]!.instructions = "";
    doc.baremos = [];

    const item1 = doc.subtests[0]!.items[0]!;
    item1.images = []; // ítem TEXTO_E_IMAGEN sin imágenes

    // Imagen en opción sin altText
    item1.options[0]!.images = [
      {
        id: null,
        draftId: "img-opt-noalt",
        sourceId: null,
        resourceId: 123,
        pendingFileId: null,
        previewUrl: "/items/images/resources/123",
        status: "CREATED",
        order: 1,
        altText: "   ",
        role: null,
        fileName: "opt.png",
      },
    ];
    // No cuenta como estímulo si tiene imagen en opción, así que agreguemos un SOLO_IMAGEN vacío
    doc.subtests[0]!.items.push({
      id: null,
      draftId: "item-img-empty",
      sourceId: null,
      status: "CREATED",
      code: "IT-IMG",
      itemType: "SOLO_IMAGEN",
      responseType: "VERDADERO_FALSO",
      prompt: "",
      instruction: "",
      order: 2,
      baseScore: 1,
      timeLimitSeconds: null,
      required: true,
      confidential: true,
      images: [],
      options: [
        {
          id: null,
          draftId: "vf-1",
          sourceId: null,
          status: "CREATED",
          code: "V",
          text: "Verdadero",
          order: 1,
          ordinalValue: 1,
          images: [],
        },
        {
          id: null,
          draftId: "vf-2",
          sourceId: null,
          status: "CREATED",
          code: "F",
          text: "Falso",
          order: 2,
          ordinalValue: 2,
          images: [],
        },
        {
          id: null,
          draftId: "vf-3",
          sourceId: null,
          status: "CREATED",
          code: "X",
          text: "Extra",
          order: 3,
          ordinalValue: 3,
          images: [],
        },
      ],
      answerKey: {
        id: null,
        draftId: "key-vf",
        sourceId: null,
        status: "CREATED",
        ruleId: 80,
        correctOptionDraftId: "vf-1",
        correctOptionId: null,
        expectedText: null,
        expectedNumber: null,
        numericTolerance: null,
        score: 1,
        requiresManualReview: false,
      },
    });

    // Texto abierto sin revisión manual ni expectedText
    doc.subtests[0]!.items.push({
      id: null,
      draftId: "item-open",
      sourceId: null,
      status: "CREATED",
      code: "IT-OPEN",
      itemType: "SOLO_TEXTO",
      responseType: "TEXTO_ABIERTO",
      prompt: "Explique",
      instruction: "",
      order: 3,
      baseScore: 1,
      timeLimitSeconds: null,
      required: true,
      confidential: true,
      images: [],
      options: [],
      answerKey: null,
    });

    const report = validateVersionDocument(doc);
    expect(report.valid).toBe(true);
    expect(report.errors).toEqual([]);

    const warnCodes = new Set(report.warnings.map((w) => w.code));
    expect(warnCodes.has("MISSING_VERSION_INSTRUCTIONS")).toBe(true);
    expect(warnCodes.has("MISSING_SUBTEST_TIME_LIMIT")).toBe(true);
    expect(warnCodes.has("MISSING_SUBTEST_INSTRUCTIONS")).toBe(true);
    expect(warnCodes.has("NO_BAREMOS")).toBe(true);
    expect(warnCodes.has("MISSING_IMAGE_ALT_TEXT")).toBe(true);
    expect(warnCodes.has("MISSING_ITEM_IMAGES")).toBe(true);
    expect(warnCodes.has("VF_OPTION_COUNT")).toBe(true);
    // Sin clave activa no se emite problema de texto abierto (lo cubre MISSING_ANSWER_KEY con CLAVE_SIMPLE).
    expect(warnCodes.has("OPEN_TEXT_WITHOUT_REVIEW_OR_EXPECTED")).toBe(false);
  });

  it("nodeKeyOf genera claves deterministas para todos los nodos", () => {
    expect(nodeKeyOf({ kind: "version" })).toBe("version");
    expect(nodeKeyOf({ kind: "subtest", subtestDraftId: "s1" })).toBe("subtest:s1");
    expect(nodeKeyOf({ kind: "item", subtestDraftId: "s1", itemDraftId: "i1" })).toBe("item:i1");
    expect(nodeKeyOf({ kind: "baremos" })).toBe("baremos");
    expect(nodeKeyOf({ kind: "baremos", baremoDraftId: "b1" })).toBe("baremo:b1");
    expect(nodeKeyOf({ kind: "publish" })).toBe("publish");
  });

  it("MEDIO 3: bloquea guardado por colisión de código/orden con opción existente o clave vacía (ck_clave_tipo), pero permite guardar borrador incompleto persistible", () => {
    // 1. Cambiar código de opción B a "A" (opción A existente) bloquea guardado
    const dupCodeDoc = createCleanDocument();
    dupCodeDoc.subtests[0]!.items[0]!.options[1]!.code = "A";
    dupCodeDoc.subtests[0]!.items[0]!.options[1]!.status = "UPDATED";
    const dupCodeReport = validateVersionDocument(dupCodeDoc);
    expect(dupCodeReport.canSave).toBe(false);
    expect(dupCodeReport.saveErrors.some((e) => e.code === "DUPLICATE_CODE")).toBe(true);

    // 2. Cambiar orden de opción B a 1 (colisiona con orden 1 de A) bloquea guardado
    const dupOrderDoc = createCleanDocument();
    dupOrderDoc.subtests[0]!.items[0]!.options[1]!.order = 1;
    dupOrderDoc.subtests[0]!.items[0]!.options[1]!.status = "UPDATED";
    const dupOrderReport = validateVersionDocument(dupOrderDoc);
    expect(dupOrderReport.canSave).toBe(false);
    expect(dupOrderReport.saveErrors.some((e) => e.code === "DUPLICATE_ORDER")).toBe(true);

    // 3. Clave de respuesta existente que queda sin opción correcta, sin valor esperado y sin revisión manual (viola ck_clave_tipo)
    const brokenKeyDoc = createCleanDocument();
    brokenKeyDoc.subtests[0]!.items[0]!.options[0]!.status = "DELETED";
    brokenKeyDoc.subtests[0]!.items[0]!.answerKey!.correctOptionDraftId = null;
    brokenKeyDoc.subtests[0]!.items[0]!.answerKey!.correctOptionId = null;
    brokenKeyDoc.subtests[0]!.items[0]!.answerKey!.status = "UPDATED";
    const brokenKeyReport = validateVersionDocument(brokenKeyDoc);
    expect(brokenKeyReport.canSave).toBe(false);
    expect(
      brokenKeyReport.saveErrors.some(
        (e) => e.code === "MISSING_CORRECT_OPTION" && e.nodeKey === "item:item-30",
      ),
    ).toBe(true);

    // 4. Borrador incompleto pero persistible (sin strategyId, subtest vacío o ítem sin clave ni suficientes opciones) SÍ permite guardar
    const incompleteDoc = createCleanDocument();
    incompleteDoc.version.strategyId = null;
    incompleteDoc.subtests[0]!.items[0]!.answerKey = null;
    incompleteDoc.subtests[0]!.items[0]!.options = [incompleteDoc.subtests[0]!.items[0]!.options[0]!];
    const incompleteReport = validateVersionDocument(incompleteDoc);
    expect(incompleteReport.valid).toBe(false);
    expect(incompleteReport.canApprove).toBe(false);
    expect(incompleteReport.canSave).toBe(true);
    expect(incompleteReport.saveErrors).toEqual([]);
  });

  describe("claves alineadas con la calificación del backend (F1)", () => {
    const keyBase: DocumentAnswerKey = {
      id: null,
      draftId: "key-x",
      sourceId: null,
      status: "CREATED",
      ruleId: 80,
      correctOptionDraftId: null,
      correctOptionId: null,
      expectedText: null,
      expectedNumber: null,
      numericTolerance: null,
      score: 1,
      requiresManualReview: false,
    };

    function withKey(
      responseType: "OPCION_MULTIPLE" | "NUMERICA" | "TEXTO_ABIERTO",
      key: Partial<DocumentAnswerKey>,
    ) {
      const doc = createCleanDocument();
      const item = doc.subtests[0]!.items[0]!;
      item.responseType = responseType;
      item.answerKey = { ...keyBase, ...key };
      return doc;
    }

    const codesOf = (doc: ReturnType<typeof createCleanDocument>) =>
      validateVersionDocument(doc).errors.map((e) => e.code);

    it("ya no existe el código UNSUPPORTED_SCORING_KEY", () => {
      const reports = [
        validateVersionDocument(withKey("OPCION_MULTIPLE", { expectedText: "A,B" })),
        validateVersionDocument(withKey("NUMERICA", { expectedNumber: 42 })),
        validateVersionDocument(withKey("TEXTO_ABIERTO", { expectedText: "hola" })),
        validateVersionDocument(
          withKey("OPCION_MULTIPLE", { correctOptionDraftId: "opt-40", expectedText: "A,B" }),
        ),
      ];
      for (const report of reports) {
        expect(report.errors.map((e) => e.code)).not.toContain("UNSUPPORTED_SCORING_KEY");
      }
    });

    it("NUMERICA con valor esperado es válida y permite aprobar y publicar", () => {
      const doc = withKey("NUMERICA", { expectedNumber: 42 });
      const report = validateVersionDocument(doc);
      expect(report.errors).toEqual([]);
      expect(report.canApprove).toBe(true);
      doc.version.status = "APROBADO";
      expect(validateVersionDocument(doc).canPublish).toBe(true);
    });

    it("NUMERICA sin valor esperado ni revisión manual falla (no bloquea guardar si la clave es persistible)", () => {
      const report = validateVersionDocument(withKey("NUMERICA", { correctOptionDraftId: "opt-40" }));
      const problem = report.errors.find((e) => e.code === "MISSING_EXPECTED_NUMBER");
      expect(problem).toBeDefined();
      expect(problem?.blocksSave).toBeFalsy();
      expect(report.canSave).toBe(true);
      expect(report.checklist.find((c) => c.id === "options-keys")?.passed).toBe(false);
    });

    it("TEXTO_ABIERTO con texto esperado es válida; sin texto ni revisión manual es error MISSING_EXPECTED_TEXT", () => {
      const ok = validateVersionDocument(withKey("TEXTO_ABIERTO", { expectedText: "hola" }));
      expect(ok.errors).toEqual([]);
      expect(ok.canApprove).toBe(true);

      const missing = validateVersionDocument(
        withKey("TEXTO_ABIERTO", { correctOptionDraftId: "opt-40" }),
      );
      const problem = missing.errors.find((e) => e.code === "MISSING_EXPECTED_TEXT");
      expect(problem?.severity).toBe("error");
      expect(problem?.blocksSave).toBeFalsy();
      expect(missing.canSave).toBe(true);
      expect(missing.canApprove).toBe(false);
      expect(missing.checklist.find((c) => c.id === "options-keys")?.passed).toBe(false);
      expect(missing.warnings.map((w) => w.code)).not.toContain("OPEN_TEXT_WITHOUT_REVIEW_OR_EXPECTED");

      const manual = validateVersionDocument(
        withKey("TEXTO_ABIERTO", { requiresManualReview: true }),
      );
      expect(manual.errors).toEqual([]);
    });

    it("TEXTO_ABIERTO sin clave no emite MISSING_EXPECTED_TEXT", () => {
      const doc = withKey("TEXTO_ABIERTO", {});
      doc.subtests[0]!.items[0]!.answerKey = null;
      expect(codesOf(doc)).not.toContain("MISSING_EXPECTED_TEXT");
    });

    it("OPCION_MULTIPLE con códigos válidos ('A,B', con espacios y minúsculas) es válida", () => {
      for (const expectedText of ["A,B", " a , b ", "A,,B", "a"]) {
        const report = validateVersionDocument(withKey("OPCION_MULTIPLE", { expectedText }));
        expect(report.errors).toEqual([]);
        expect(report.canApprove).toBe(true);
      }
    });

    it("OPCION_MULTIPLE con código desconocido o de opción inactiva falla sin bloquear guardar", () => {
      const unknown = validateVersionDocument(withKey("OPCION_MULTIPLE", { expectedText: "A,Z" }));
      const problem = unknown.errors.find((e) => e.code === "ANSWER_KEY_UNKNOWN_OPTION_CODE");
      expect(problem?.message).toContain("Z");
      expect(problem?.blocksSave).toBeFalsy();
      expect(unknown.canSave).toBe(true);
      expect(unknown.canApprove).toBe(false);
      expect(unknown.checklist.find((c) => c.id === "options-keys")?.passed).toBe(false);

      const inactive = withKey("OPCION_MULTIPLE", { expectedText: "A,B" });
      inactive.subtests[0]!.items[0]!.options[1]!.status = "DELETED";
      expect(codesOf(inactive)).toContain("ANSWER_KEY_UNKNOWN_OPTION_CODE");
    });

    it("OPCION_MULTIPLE con solo separadores es una clave inválida que no bloquea guardar", () => {
      const report = validateVersionDocument(withKey("OPCION_MULTIPLE", { expectedText: ",," }));
      const problem = report.errors.find((e) => e.code === "INVALID_ANSWER_KEY");
      expect(problem).toBeDefined();
      expect(problem?.blocksSave).toBeFalsy();
      expect(report.canSave).toBe(true);
      expect(report.canApprove).toBe(false);

      // Con una opción correcta singular activa, el backend ignora la cadena sin códigos.
      const withOption = validateVersionDocument(
        withKey("OPCION_MULTIPLE", { expectedText: ",,", correctOptionDraftId: "opt-40" }),
      );
      expect(withOption.errors).toEqual([]);
    });

    it("OPCION_MULTIPLE con opción correcta activa o con revisión manual es válida", () => {
      expect(
        validateVersionDocument(withKey("OPCION_MULTIPLE", { correctOptionDraftId: "opt-40" })).errors,
      ).toEqual([]);
      expect(
        validateVersionDocument(
          withKey("OPCION_MULTIPLE", { expectedText: "Z", requiresManualReview: true }),
        ).errors,
      ).toEqual([]);
    });

    it("OPCION_MULTIPLE sin opción ni códigos requiere clave (MISSING_CORRECT_OPTION, no bloquea con valor numérico)", () => {
      const report = validateVersionDocument(withKey("OPCION_MULTIPLE", { expectedNumber: 3 }));
      const problem = report.errors.find((e) => e.code === "MISSING_CORRECT_OPTION");
      expect(problem).toBeDefined();
      expect(problem?.blocksSave).toBeFalsy();
      expect(report.canSave).toBe(true);

      const empty = validateVersionDocument(withKey("OPCION_MULTIPLE", {}));
      expect(empty.errors.map((e) => e.code)).toContain("INVALID_ANSWER_KEY");
      expect(empty.canSave).toBe(false);
    });

    it("OPCION_UNICA y VERDADERO_FALSO exigen opción correcta activa", () => {
      const doc = createCleanDocument();
      doc.subtests[0]!.items[0]!.answerKey!.correctOptionDraftId = null;
      doc.subtests[0]!.items[0]!.answerKey!.correctOptionId = null;
      doc.subtests[0]!.items[0]!.answerKey!.expectedText = "A";
      expect(codesOf(doc)).toContain("MISSING_CORRECT_OPTION");
      expect(validateVersionDocument(createCleanDocument()).errors).toEqual([]);
    });
  });

  describe("MISSING_ANSWER_KEY con estrategia CLAVE_SIMPLE (F2)", () => {
    const claveSimple = { code: "CLAVE_SIMPLE", strategyType: "CLAVE_SIMPLE", implemented: true };

    it("sin estrategia o con otra estrategia no emite el problema", () => {
      const doc = createCleanDocument();
      doc.subtests[0]!.items[0]!.answerKey = null;
      expect(validateVersionDocument(doc).errors.map((e) => e.code)).not.toContain("MISSING_ANSWER_KEY");
      expect(
        validateVersionDocument(doc, { strategy: null }).errors.map((e) => e.code),
      ).not.toContain("MISSING_ANSWER_KEY");
      expect(
        validateVersionDocument(doc, {
          strategy: { code: "LIKERT", strategyType: "LIKERT_ESCALA", implemented: true },
        }).errors.map((e) => e.code),
      ).not.toContain("MISSING_ANSWER_KEY");
    });

    it("con CLAVE_SIMPLE marca ítems activos sin clave activa, sin bloquear guardar", () => {
      const doc = createCleanDocument();
      doc.subtests[0]!.items[0]!.answerKey = null;
      const report = validateVersionDocument(doc, { strategy: claveSimple });
      const problem = report.errors.find((e) => e.code === "MISSING_ANSWER_KEY");
      expect(problem?.nodeKey).toBe("item:item-30");
      expect(problem?.field).toBe("answerKey");
      expect(problem?.message).toContain("IT-1");
      expect(problem?.blocksSave).toBeFalsy();
      expect(report.canSave).toBe(true);
      expect(report.canApprove).toBe(false);
      expect(report.checklist.find((c) => c.id === "options-keys")?.passed).toBe(false);
    });

    it("una clave eliminada cuenta como ausente; ítems o subtests inactivos se ignoran", () => {
      const deleted = createCleanDocument();
      deleted.subtests[0]!.items[0]!.answerKey!.status = "DELETED";
      expect(
        validateVersionDocument(deleted, { strategy: claveSimple }).errors.map((e) => e.code),
      ).toContain("MISSING_ANSWER_KEY");

      const inactiveItem = createCleanDocument();
      const item = inactiveItem.subtests[0]!.items[0]!;
      item.answerKey = null;
      item.status = "DELETED";
      expect(
        validateVersionDocument(inactiveItem, { strategy: claveSimple }).errors.map((e) => e.code),
      ).not.toContain("MISSING_ANSWER_KEY");

      const inactiveSubtest = createCleanDocument();
      inactiveSubtest.subtests[0]!.items[0]!.answerKey = null;
      inactiveSubtest.subtests[0]!.status = "DELETED";
      expect(
        validateVersionDocument(inactiveSubtest, { strategy: claveSimple }).errors.map((e) => e.code),
      ).not.toContain("MISSING_ANSWER_KEY");
    });

    it("no repite el problema específico del tipo cuando ya falta la clave", () => {
      const doc = createCleanDocument();
      doc.subtests[0]!.items[0]!.answerKey = null;
      const codes = validateVersionDocument(doc, { strategy: claveSimple }).errors.map((e) => e.code);
      expect(codes).toContain("MISSING_ANSWER_KEY");
      expect(codes).not.toContain("MISSING_CORRECT_OPTION");
      expect(codes).not.toContain("MISSING_EXPECTED_NUMBER");
    });

    it("un documento con todas las claves pasa con CLAVE_SIMPLE", () => {
      const report = validateVersionDocument(createCleanDocument(), { strategy: claveSimple });
      expect(report.errors).toEqual([]);
      expect(report.canApprove).toBe(true);
    });
  });

  describe("estrategias sin clave (MATRIZ_DIMENSIONAL)", () => {
    const matriz = { code: "MATRIZ_DIMENSIONAL", strategyType: "MATRIZ_DIMENSIONAL", implemented: true };
    const claveSimple = { code: "CLAVE_SIMPLE", strategyType: "CLAVE_SIMPLE", implemented: true };

    it("strategyUsesAnswerKeys: solo las estrategias sin clave devuelven false", () => {
      expect(KEYLESS_STRATEGY_TYPES.has("MATRIZ_DIMENSIONAL")).toBe(true);
      expect(strategyUsesAnswerKeys("MATRIZ_DIMENSIONAL")).toBe(false);
      expect(strategyUsesAnswerKeys("CLAVE_SIMPLE")).toBe(true);
      expect(strategyUsesAnswerKeys("DESCONOCIDA")).toBe(true);
      expect(strategyUsesAnswerKeys(null)).toBe(true);
      expect(strategyUsesAnswerKeys(undefined)).toBe(true);
    });

    it("un OPCION_UNICA sin clave no emite MISSING_CORRECT_OPTION con MATRIZ_DIMENSIONAL", () => {
      const doc = createCleanDocument();
      doc.subtests[0]!.items[0]!.answerKey = null;
      const report = validateVersionDocument(doc, { strategy: matriz });
      const codes = report.errors.map((e) => e.code);
      expect(codes).not.toContain("MISSING_CORRECT_OPTION");
      expect(codes).not.toContain("MISSING_ANSWER_KEY");
      expect(report.errors).toEqual([]);
    });

    it("VERDADERO_FALSO sin clave tampoco la exige con MATRIZ_DIMENSIONAL", () => {
      const doc = createCleanDocument();
      const item = doc.subtests[0]!.items[0]!;
      item.responseType = "VERDADERO_FALSO";
      item.answerKey = null;
      expect(validateVersionDocument(doc, { strategy: matriz }).errors.map((e) => e.code)).not.toContain(
        "MISSING_CORRECT_OPTION",
      );
    });

    it("una clave activa inválida (ck_clave_tipo) se sigue reportando y bloquea guardar", () => {
      const doc = createCleanDocument();
      const key = doc.subtests[0]!.items[0]!.answerKey!;
      key.correctOptionDraftId = null;
      key.correctOptionId = null;
      const problem = validateVersionDocument(doc, { strategy: matriz }).errors.find(
        (e) => e.code === "MISSING_CORRECT_OPTION",
      );
      expect(problem?.blocksSave).toBe(true);
    });

    it("una clave heredada con códigos obsoletos no impide publicar con MATRIZ_DIMENSIONAL", () => {
      const doc = createCleanDocument();
      const item = doc.subtests[0]!.items[0]!;
      item.responseType = "OPCION_MULTIPLE";
      item.answerKey!.expectedText = "A,Z";
      const codesFor = (strategy: typeof matriz) =>
        validateVersionDocument(doc, { strategy }).errors.map((e) => e.code);
      expect(codesFor(matriz)).not.toContain("ANSWER_KEY_UNKNOWN_OPTION_CODE");
      expect(codesFor(claveSimple)).toContain("ANSWER_KEY_UNKNOWN_OPTION_CODE");
    });

    it("sin estrategia, con CLAVE_SIMPLE o con una desconocida sigue exigiendo opción correcta", () => {
      const doc = createCleanDocument();
      doc.subtests[0]!.items[0]!.answerKey = null;
      expect(validateVersionDocument(doc).errors.map((e) => e.code)).toContain("MISSING_CORRECT_OPTION");
      expect(validateVersionDocument(doc, { strategy: null }).errors.map((e) => e.code)).toContain(
        "MISSING_CORRECT_OPTION",
      );
      expect(
        validateVersionDocument(doc, {
          strategy: { code: "X", strategyType: "LIKERT_ESCALA", implemented: true },
        }).errors.map((e) => e.code),
      ).toContain("MISSING_CORRECT_OPTION");
      // Con CLAVE_SIMPLE ya se reporta MISSING_ANSWER_KEY (no se repite el problema del tipo).
      expect(validateVersionDocument(doc, { strategy: claveSimple }).errors.map((e) => e.code)).toContain(
        "MISSING_ANSWER_KEY",
      );
    });
  });

  describe("estrategia sin implementación (F7)", () => {
    it("emite VERSION_STRATEGY_NOT_IMPLEMENTED en el nodo versión sin bloquear guardar", () => {
      const doc = createCleanDocument();
      const report = validateVersionDocument(doc, {
        strategy: { code: "LIKERT_ESCALA", strategyType: "LIKERT_ESCALA", implemented: false },
      });
      const problem = report.errors.find((e) => e.code === "VERSION_STRATEGY_NOT_IMPLEMENTED");
      expect(problem?.nodeKey).toBe("version");
      expect(problem?.field).toBe("strategyId");
      expect(problem?.message).toContain("LIKERT_ESCALA");
      expect(problem?.blocksSave).toBeFalsy();
      expect(report.canSave).toBe(true);
      expect(report.canApprove).toBe(false);
      expect(report.checklist.find((c) => c.id === "identity-strategy")?.passed).toBe(false);
    });

    it("no emite el problema con estrategia implementada o sin estrategia", () => {
      const doc = createCleanDocument();
      const implemented = validateVersionDocument(doc, {
        strategy: { code: "CLAVE_SIMPLE", strategyType: "CLAVE_SIMPLE", implemented: true },
      });
      expect(implemented.errors.map((e) => e.code)).not.toContain("VERSION_STRATEGY_NOT_IMPLEMENTED");
      expect(
        validateVersionDocument(doc).errors.map((e) => e.code),
      ).not.toContain("VERSION_STRATEGY_NOT_IMPLEMENTED");
    });
  });

  describe("criterios normativos de baremos (F5)", () => {
    const codesOf = (mutate: (b: VersionDocument["baremos"][number]) => void) => {
      const doc = createCleanDocument();
      const baremo = doc.baremos[0]!;
      baremo.status = "UPDATED";
      mutate(baremo);
      return validateVersionDocument(doc);
    };

    it("acepta criterios válidos", () => {
      const report = codesOf((b) => {
        b.minAge = 18; b.maxAge = 25; b.validFrom = "2026-01-01"; b.validTo = "2026-12-31";
      });
      expect(report.errors).toEqual([]);
    });

    it("rechaza edades fuera de rango o invertidas y bloquea guardar", () => {
      const out = codesOf((b) => { b.maxAge = 130; });
      expect(out.saveErrors.map((e) => e.code)).toContain("BAREMO_AGE_OUT_OF_RANGE");
      const inverted = codesOf((b) => { b.minAge = 30; b.maxAge = 20; });
      expect(inverted.saveErrors.map((e) => e.code)).toContain("BAREMO_AGE_RANGE_INVERTED");
      expect(inverted.checklist.find((c) => c.id === "baremos")?.passed).toBe(false);
    });

    it("rechaza vigencia invertida o fechas mal formadas", () => {
      const inverted = codesOf((b) => { b.validFrom = "2026-06-01"; b.validTo = "2026-01-01"; });
      expect(inverted.saveErrors.map((e) => e.code)).toContain("BAREMO_VALIDITY_INVERTED");
      const bad = codesOf((b) => { b.validFrom = "01/06/2026"; });
      expect(bad.saveErrors.map((e) => e.code)).toContain("BAREMO_INVALID_DATE");
    });
  });

  describe("opciones inactivas en la base", () => {
    it("no cuentan como opción correcta ni como código de una clave múltiple", () => {
      const single = createCleanDocument();
      const item = single.subtests[0]!.items[0]!;
      const correct = item.options.find((opt) => opt.id === item.answerKey!.correctOptionId)
        ?? item.options.find((opt) => opt.draftId === item.answerKey!.correctOptionDraftId)!;
      correct.persistedInactive = true;
      expect(validateVersionDocument(single).errors.map((e) => e.code)).toContain("MISSING_CORRECT_OPTION");

      const multi = createCleanDocument();
      const multiItem = multi.subtests[0]!.items[0]!;
      multiItem.responseType = "OPCION_MULTIPLE";
      const [first, second] = multiItem.options;
      second!.persistedInactive = true;
      multiItem.answerKey = {
        ...multiItem.answerKey!,
        correctOptionDraftId: null,
        correctOptionId: null,
        expectedText: `${first!.code},${second!.code}`,
      };
      const problem = validateVersionDocument(multi).errors.find(
        (e) => e.code === "ANSWER_KEY_UNKNOWN_OPTION_CODE",
      );
      expect(problem?.message).toContain(second!.code);
    });
  });
});
