import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw";

import { useStaffAuth } from "../../../../store/staffAuth";
import { server } from "../../../../test/msw/server";
import { createCleanDocument } from "../../document/__tests__/fixtures";
import type { DocumentSubtest } from "../../document/types";
import { copySubtestScaleConfiguration } from "../copyScaleConfiguration";

const API = "http://localhost:8080";
const SOURCE_VERSION = 5;
const SOURCE_SUBTEST = 200;
const TARGET_VERSION = 10;
const TARGET_SUBTEST = 20;
const NOW = "2026-11-28T06:00:00.000Z";

const ok = <T,>(data: T) => ({
  success: true,
  data,
  message: "OK",
  error: null,
  correlationId: "cid-copy-test",
});

function dimensionWire(
  overrides: Partial<Record<string, unknown>> & { id: number; codigoDimension: string },
) {
  return {
    versionTestId: SOURCE_VERSION,
    subtestId: null,
    nombreDimension: `Escala ${overrides.codigoDimension}`,
    descripcion: null,
    ordenPresentacion: 1,
    puntajeMinimo: null,
    puntajeMaximo: null,
    activa: true,
    creadoEn: NOW,
    ...overrides,
  };
}

function ruleWire(overrides: Partial<Record<string, unknown>> & { id: number }) {
  return {
    versionTestId: SOURCE_VERSION,
    subtestId: SOURCE_SUBTEST,
    itemId: null,
    estrategiaCalificacionId: 2,
    tipoRegla: "OPCION_DIMENSION",
    prioridad: 1,
    activa: true,
    estado: "BORRADOR",
    parametros: "{}",
    observacion: null,
    creadoPorId: "u1",
    creadoEn: NOW,
    aprobadoPorId: null,
    aprobadoEn: null,
    ...overrides,
  };
}

function scoreWire(
  id: number,
  opcionId: number,
  dimensionResultadoId: number,
  puntaje: number,
  peso: number | null = 1,
  activa = true,
) {
  return { id, reglaCalificacionId: 88, opcionId, dimensionResultadoId, puntaje, peso, activa };
}

function baremoWire(overrides: Partial<Record<string, unknown>> & { id: number; codigoBaremo: string }) {
  return {
    versionTestId: SOURCE_VERSION,
    dimensionResultadoId: null,
    nombre: `Baremo ${overrides.codigoBaremo}`,
    descripcion: null,
    grupoNormativo: null,
    criterioEdadMinima: null,
    criterioEdadMaxima: null,
    criterioSexoId: null,
    criterioCarreraId: null,
    vigenteDesde: null,
    vigenteHasta: null,
    estado: "BORRADOR",
    creadoPorId: "u1",
    creadoEn: NOW,
    aprobadoPorId: null,
    aprobadoEn: null,
    ...overrides,
  };
}

function rangeWire(id: number, baremoId: number, orden: number, min: number, max: number) {
  return {
    id,
    baremoId,
    puntajeMinimo: min,
    puntajeMaximo: max,
    percentil: orden * 10,
    categoria: `Cat ${orden}`,
    interpretacion: `Interp ${orden}`,
    recomendacion: null,
    orden,
  };
}

function optionTemplate(sourceOptionId: number, code: string, order: number) {
  return {
    sourceOptionId,
    code,
    text: `Opción ${code}`,
    order,
    ordinalValue: null,
    estado: "ACTIVO",
    images: [],
  };
}

function itemTemplate(sourceItemId: number, code: string, options: ReturnType<typeof optionTemplate>[]) {
  return {
    sourceItemId,
    code,
    itemType: "SOLO_TEXTO",
    responseType: "OPCION_UNICA",
    prompt: "Enunciado",
    instruction: null,
    order: sourceItemId,
    baseScore: 1,
    timeLimitSeconds: null,
    required: true,
    confidential: true,
    estado: "ACTIVO",
    images: [],
    options,
    answerKey: null,
  };
}

const SOURCE_TEMPLATE = {
  sourceSubtestId: SOURCE_SUBTEST,
  code: "MEM",
  name: "Memoria",
  description: null,
  instructions: null,
  order: 1,
  timeLimitSeconds: null,
  randomizeItems: false,
  randomizeOptions: false,
  required: true,
  strategyId: null,
  estado: "ACTIVO",
  items: [
    itemTemplate(301, "IT-1", [optionTemplate(401, "A", 1), optionTemplate(402, "B", 2)]),
    itemTemplate(302, "IT-2", [optionTemplate(403, "A", 1), optionTemplate(404, "B", 2)]),
  ],
};

/**
 * Subtest destino ya guardado: IT-1 tiene A=40 y B=41; IT-2 solo tiene A=42 (la opción B del
 * origen no existe en el destino).
 */
function makeTargetSubtest(): DocumentSubtest {
  const base = createCleanDocument().subtests[0]!;
  const item1 = base.items[0]!;
  return {
    ...base,
    id: TARGET_SUBTEST,
    items: [
      item1,
      {
        ...item1,
        id: 31,
        draftId: "item-31",
        code: "IT-2",
        answerKey: null,
        images: [],
        options: [{ ...item1.options[0]!, id: 42, draftId: "opt-42", code: "A" }],
      },
    ],
  };
}

interface Recorder {
  calls: string[];
  createdDimensions: Array<Record<string, unknown>>;
  createdRules: Array<Record<string, unknown>>;
  replacedRows: Array<Record<string, unknown>>;
  createdBaremos: Array<Record<string, unknown>>;
  createdRanges: Array<{ baremoId: string; body: Record<string, unknown> }>;
}

interface ServerOptions {
  targetRules?: Array<ReturnType<typeof ruleWire>>;
  targetBaremos?: Array<ReturnType<typeof baremoWire>>;
}

function installServer(options: ServerOptions = {}): Recorder {
  const rec: Recorder = {
    calls: [],
    createdDimensions: [],
    createdRules: [],
    replacedRows: [],
    createdBaremos: [],
    createdRanges: [],
  };
  const track = (label: string) => rec.calls.push(label);

  const sourceDimensions = [
    dimensionWire({ id: 101, codigoDimension: "EXT", subtestId: SOURCE_SUBTEST, ordenPresentacion: 1, puntajeMinimo: 0, puntajeMaximo: 40 }),
    dimensionWire({ id: 102, codigoDimension: "neu ", ordenPresentacion: 2 }),
    dimensionWire({ id: 103, codigoDimension: "AJENA", subtestId: 999, ordenPresentacion: 3 }),
  ];
  const targetDimensions = [
    dimensionWire({ id: 900, versionTestId: TARGET_VERSION, codigoDimension: "NEU", ordenPresentacion: 7 }),
  ];
  const sourceBaremos = [
    baremoWire({
      id: 70,
      codigoBaremo: "EXT-JOV",
      dimensionResultadoId: 101,
      descripcion: "Jóvenes",
      grupoNormativo: "Universitarios",
      criterioEdadMinima: 18,
      criterioEdadMaxima: 30,
      criterioSexoId: 1,
      criterioCarreraId: 4,
      vigenteDesde: "2026-01-01",
      vigenteHasta: "2026-12-31",
    }),
    baremoWire({ id: 71, codigoBaremo: "TOTAL", dimensionResultadoId: null }),
    baremoWire({ id: 72, codigoBaremo: "DUP", dimensionResultadoId: 102 }),
    baremoWire({ id: 73, codigoBaremo: "AJENO", dimensionResultadoId: 103 }),
  ];
  const targetBaremos = options.targetBaremos ?? [
    baremoWire({ id: 950, versionTestId: TARGET_VERSION, codigoBaremo: "dup" }),
  ];

  server.use(
    http.get(`${API}/subtests/${SOURCE_SUBTEST}/scoring-rules`, () => {
      track("GET source rules");
      return HttpResponse.json(
        ok([
          ruleWire({ id: 88, prioridad: 2, parametros: '{"k":1}', observacion: "Nota" }),
          ruleWire({ id: 89, tipoRegla: "CLAVE_ITEM" }),
          ruleWire({ id: 90, activa: false }),
        ]),
      );
    }),
    http.get(`${API}/scoring-rules/88/option-scores`, () =>
      HttpResponse.json(
        ok([
          scoreWire(1, 401, 101, 2),
          scoreWire(2, 402, 102, 1, 2, false),
          scoreWire(3, 404, 101, 3),
        ]),
      ),
    ),
    http.get(`${API}/test-versions/${SOURCE_VERSION}/dimensions`, () => HttpResponse.json(ok(sourceDimensions))),
    http.get(`${API}/test-versions/${TARGET_VERSION}/dimensions`, () => HttpResponse.json(ok(targetDimensions))),
    http.post(`${API}/test-versions/${TARGET_VERSION}/dimensions`, async ({ request }) => {
      track("POST dimension");
      const body = (await request.json()) as Record<string, unknown>;
      rec.createdDimensions.push(body);
      return HttpResponse.json(
        ok(
          dimensionWire({
            id: 800 + rec.createdDimensions.length,
            versionTestId: TARGET_VERSION,
            codigoDimension: body.code as string,
            subtestId: body.subtestId ?? null,
          }),
        ),
      );
    }),
    http.get(`${API}/subtests/${SOURCE_SUBTEST}/clone-template`, () => HttpResponse.json(ok(SOURCE_TEMPLATE))),
    http.get(`${API}/subtests/${TARGET_SUBTEST}/scoring-rules`, () => {
      track("GET target rules");
      return HttpResponse.json(ok(options.targetRules ?? []));
    }),
    http.post(`${API}/subtests/${TARGET_SUBTEST}/scoring-rules`, async ({ request }) => {
      track("POST rule");
      const body = (await request.json()) as Record<string, unknown>;
      rec.createdRules.push(body);
      return HttpResponse.json(ok(ruleWire({ id: 500, versionTestId: TARGET_VERSION, subtestId: TARGET_SUBTEST })));
    }),
    http.put(`${API}/scoring-rules/500/option-scores`, async ({ request }) => {
      track("PUT rows");
      const body = (await request.json()) as { rows: Array<Record<string, unknown>> };
      rec.replacedRows.push(body);
      return HttpResponse.json(ok(body.rows.map((row, index) => ({ id: index + 1, reglaCalificacionId: 500, opcionId: row.optionId, dimensionResultadoId: row.dimensionId, puntaje: row.score, peso: row.weight ?? 1, activa: row.active ?? true }))));
    }),
    http.get(`${API}/test-versions/${SOURCE_VERSION}/baremos`, () => HttpResponse.json(ok(sourceBaremos))),
    http.get(`${API}/test-versions/${TARGET_VERSION}/baremos`, () => HttpResponse.json(ok(targetBaremos))),
    http.get(`${API}/baremos/70/ranges`, () =>
      // Fuera de orden: la copia debe respetar `orden`.
      HttpResponse.json(ok([rangeWire(2, 70, 2, 11, 20), rangeWire(1, 70, 1, 0, 10)])),
    ),
    http.post(`${API}/baremos`, async ({ request }) => {
      track("POST baremo");
      const body = (await request.json()) as Record<string, unknown>;
      rec.createdBaremos.push(body);
      return HttpResponse.json(ok(baremoWire({ id: 960, versionTestId: TARGET_VERSION, codigoBaremo: body.code as string, dimensionResultadoId: body.dimensionId })));
    }),
    http.post(`${API}/baremos/960/ranges`, async ({ request }) => {
      track("POST range");
      const body = (await request.json()) as Record<string, unknown>;
      rec.createdRanges.push({ baremoId: "960", body });
      return HttpResponse.json(ok(rangeWire(1000 + rec.createdRanges.length, 960, 1, 0, 1)));
    }),
  );
  return rec;
}

const baseInput = () => ({
  sourceVersionId: SOURCE_VERSION,
  sourceSubtestId: SOURCE_SUBTEST,
  targetVersionId: TARGET_VERSION,
  targetSubtest: makeTargetSubtest(),
  strategyId: 1 as number | null,
  canConfigureScoring: true,
  canConfigureBaremos: true,
});

describe("copySubtestScaleConfiguration", () => {
  beforeEach(() => {
    useStaffAuth.getState().setSession({
      token: "staff-jwt",
      expiresAt: null,
      user: {
        id: "u1",
        username: "psicologo",
        roles: ["PSICOLOGO"],
        permissions: ["TEST_CREAR", "CALIFICACION_CONFIGURAR", "BAREMO_CONFIGURAR"],
      },
    });
  });

  afterEach(() => {
    useStaffAuth.getState().clear();
  });

  it("copia escalas, regla con matriz mapeada y baremos con criterios y rangos", async () => {
    const rec = installServer();

    const result = await copySubtestScaleConfiguration(baseInput());

    // Escala EXT se crea (asociada al subtest destino); NEU (código con espacios y minúsculas) se reutiliza; AJENA no se copia.
    expect(rec.createdDimensions).toEqual([
      {
        code: "EXT",
        name: "Escala EXT",
        description: null,
        subtestId: TARGET_SUBTEST,
        order: 8,
        minScore: 0,
        maxScore: 40,
        active: true,
      },
    ]);
    expect(result.createdDimensions).toBe(1);

    // Solo la regla OPCION_DIMENSION activa, con los mismos priority/parametros/observación.
    expect(rec.createdRules).toEqual([
      {
        strategyId: 1,
        ruleType: "OPCION_DIMENSION",
        itemId: null,
        priority: 2,
        parametersJson: '{"k":1}',
        observation: "Nota",
      },
    ]);
    expect(result.copiedRules).toBe(1);

    // Opciones por (ítem, opción) y escalas por código; la fila de IT-2/B no tiene destino.
    expect(rec.replacedRows).toEqual([
      {
        rows: [
          { optionId: 40, dimensionId: 801, score: 2, weight: 1, active: true },
          { optionId: 41, dimensionId: 900, score: 1, weight: 2, active: false },
        ],
      },
    ]);
    expect(result.copiedRows).toBe(2);
    expect(result.warnings.some((w) => w.includes("1 fila(s) omitida(s)") && w.includes("IT-2"))).toBe(true);

    // Baremo por escala con criterios normativos y rangos en orden; el total y el de otra escala no se copian;
    // el que ya existe por código (sin distinguir mayúsculas) se omite con advertencia.
    expect(rec.createdBaremos).toEqual([
      {
        versionId: TARGET_VERSION,
        dimensionId: 801,
        code: "EXT-JOV",
        name: "Baremo EXT-JOV",
        description: "Jóvenes",
        normativeGroup: "Universitarios",
        minAge: 18,
        maxAge: 30,
        sexId: 1,
        careerId: 4,
        validFrom: "2026-01-01",
        validTo: "2026-12-31",
      },
    ]);
    expect(rec.createdRanges.map((r) => r.body)).toEqual([
      { minScore: 0, maxScore: 10, percentile: 10, category: "Cat 1", interpretation: "Interp 1", recommendation: null, order: 1 },
      { minScore: 11, maxScore: 20, percentile: 20, category: "Cat 2", interpretation: "Interp 2", recommendation: null, order: 2 },
    ]);
    expect(result.copiedBaremos).toBe(1);
    expect(result.warnings.some((w) => w.includes("DUP") && w.includes("ya existe"))).toBe(true);
  });

  it("es idempotente: si el destino ya tiene una regla OPCION_DIMENSION no copia la matriz", async () => {
    const rec = installServer({
      targetRules: [ruleWire({ id: 501, versionTestId: TARGET_VERSION, subtestId: TARGET_SUBTEST })],
    });

    const result = await copySubtestScaleConfiguration(baseInput());

    expect(rec.createdRules).toEqual([]);
    expect(rec.replacedRows).toEqual([]);
    expect(result.copiedRules).toBe(0);
    expect(result.copiedRows).toBe(0);
    expect(result.warnings.some((w) => w.includes("ya tiene una regla OPCION_DIMENSION"))).toBe(true);
    // Escalas y baremos siguen su curso.
    expect(result.copiedBaremos).toBe(1);
  });

  it("segunda ejecución: reutiliza escalas por código y omite baremos existentes", async () => {
    const rec = installServer({
      targetRules: [ruleWire({ id: 501, versionTestId: TARGET_VERSION, subtestId: TARGET_SUBTEST })],
      targetBaremos: [
        baremoWire({ id: 950, versionTestId: TARGET_VERSION, codigoBaremo: "DUP" }),
        baremoWire({ id: 951, versionTestId: TARGET_VERSION, codigoBaremo: "EXT-JOV" }),
      ],
    });
    server.use(
      http.get(`${API}/test-versions/${TARGET_VERSION}/dimensions`, () =>
        HttpResponse.json(
          ok([
            dimensionWire({ id: 900, versionTestId: TARGET_VERSION, codigoDimension: "NEU", ordenPresentacion: 7 }),
            dimensionWire({ id: 901, versionTestId: TARGET_VERSION, codigoDimension: "ext", ordenPresentacion: 8 }),
          ]),
        ),
      ),
    );

    const result = await copySubtestScaleConfiguration(baseInput());

    expect(rec.calls.filter((call) => call.startsWith("POST"))).toEqual([]);
    expect(result).toMatchObject({ createdDimensions: 0, copiedRules: 0, copiedRows: 0, copiedBaremos: 0 });
    expect(result.warnings.length).toBeGreaterThanOrEqual(3);
  });

  it("sin CALIFICACION_CONFIGURAR no hace nada y advierte", async () => {
    const rec = installServer();

    const result = await copySubtestScaleConfiguration({ ...baseInput(), canConfigureScoring: false });

    expect(rec.calls).toEqual([]);
    expect(result).toMatchObject({ createdDimensions: 0, copiedRules: 0, copiedRows: 0, copiedBaremos: 0 });
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain("CALIFICACION_CONFIGURAR");
  });

  it("sin BAREMO_CONFIGURAR copia escalas y matriz pero omite baremos con advertencia", async () => {
    const rec = installServer();

    const result = await copySubtestScaleConfiguration({ ...baseInput(), canConfigureBaremos: false });

    expect(rec.createdBaremos).toEqual([]);
    expect(result.copiedBaremos).toBe(0);
    expect(result.copiedRules).toBe(1);
    expect(result.warnings.some((w) => w.includes("BAREMO_CONFIGURAR"))).toBe(true);
  });

  it("sin estrategia en la versión destino omite la matriz con advertencia", async () => {
    const rec = installServer();

    const result = await copySubtestScaleConfiguration({ ...baseInput(), strategyId: null });

    expect(rec.createdRules).toEqual([]);
    expect(result.copiedRules).toBe(0);
    expect(result.warnings.some((w) => w.includes("estrategia"))).toBe(true);
    expect(result.createdDimensions).toBe(1);
  });

  it("omite la regla de un ítem que no existe en el destino en lugar de volverla global", async () => {
    const rec = installServer();
    server.use(
      http.get(`${API}/subtests/${SOURCE_SUBTEST}/scoring-rules`, () =>
        HttpResponse.json(ok([ruleWire({ id: 88, itemId: 999 })])),
      ),
    );

    const result = await copySubtestScaleConfiguration(baseInput());

    expect(rec.createdRules).toEqual([]);
    expect(result.copiedRules).toBe(0);
    expect(result.warnings.some((w) => w.includes("ítem"))).toBe(true);
  });

  it("no usa opciones inactivas del destino y mapea la regla de ítem por código", async () => {
    const rec = installServer();
    const target = makeTargetSubtest();
    target.items[0]!.options[1] = { ...target.items[0]!.options[1]!, persistedInactive: true };
    server.use(
      http.get(`${API}/subtests/${SOURCE_SUBTEST}/scoring-rules`, () =>
        HttpResponse.json(ok([ruleWire({ id: 88, itemId: 301 })])),
      ),
    );

    const result = await copySubtestScaleConfiguration({ ...baseInput(), targetSubtest: target });

    expect(rec.createdRules[0]).toMatchObject({ itemId: 30 });
    // Solo IT-1/A llega al destino: B está inactiva e IT-2/B no existe.
    expect(rec.replacedRows).toEqual([
      { rows: [{ optionId: 40, dimensionId: 801, score: 2, weight: 1, active: true }] },
    ]);
    expect(result.copiedRows).toBe(1);
  });
});
