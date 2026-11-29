import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw";

import { useStaffAuth } from "../../../../store/staffAuth";
import { server } from "../../../../test/msw/server";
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

const SOURCE_ROW_SCORES = [
  scoreWire(1, 401, 101, 2),
  scoreWire(2, 402, 102, 1, 2, false),
  scoreWire(3, 404, 101, 3),
];

/**
 * Mapeo por identidad: IT-1 (301→30) con A (401→40) y B (402→41); IT-2 (302→31) con A (403→42);
 * la opción 404 (IT-2/B) la eliminó el usuario del borrador.
 */
const baseItemMap = () => [
  { sourceItemId: 301, targetItemId: 30 as number | null, removed: false },
  { sourceItemId: 302, targetItemId: 31 as number | null, removed: false },
];
const baseOptionMap = () => [
  { sourceOptionId: 401, targetOptionId: 40 as number | null, removed: false },
  { sourceOptionId: 402, targetOptionId: 41 as number | null, removed: false },
  { sourceOptionId: 403, targetOptionId: 42 as number | null, removed: false },
  { sourceOptionId: 404, targetOptionId: null as number | null, removed: true },
];

type RuleWire = ReturnType<typeof ruleWire>;
type DimensionWire = ReturnType<typeof dimensionWire>;
type BaremoWire = ReturnType<typeof baremoWire>;
type RangeWire = Record<string, unknown>;

/** Backend simulado con estado: las escrituras se ven en las lecturas siguientes (reintentos). */
interface FakeBackend {
  calls: string[];
  dimensions: DimensionWire[];
  rules: RuleWire[];
  rowsByRule: Map<number, Array<ReturnType<typeof scoreWire>>>;
  baremos: BaremoWire[];
  rangesByBaremo: Map<number, RangeWire[]>;
  createdDimensionBodies: Array<Record<string, unknown>>;
  createdRuleBodies: Array<Record<string, unknown>>;
  putBodies: Array<{ ruleId: number; rows: Array<Record<string, unknown>> }>;
  createdBaremoBodies: Array<Record<string, unknown>>;
  createdRangeBodies: Array<Record<string, unknown>>;
  /** Etiquetas de llamadas que fallan con error de red la próxima vez (p. ej. "PUT rows"). */
  failNext: string[];
  /** Falla la n-ésima llamada de creación de rango (1-based, contador global). */
  failRangeCall: number | null;
}

function installServer(initial: Partial<Pick<FakeBackend, "dimensions" | "rules" | "baremos">> = {}): FakeBackend {
  const backend: FakeBackend = {
    calls: [],
    dimensions: initial.dimensions ?? [
      dimensionWire({ id: 900, versionTestId: TARGET_VERSION, codigoDimension: "NEU", ordenPresentacion: 7 }),
    ],
    rules: initial.rules ?? [],
    rowsByRule: new Map(),
    baremos: initial.baremos ?? [
      baremoWire({ id: 950, versionTestId: TARGET_VERSION, codigoBaremo: "dup", dimensionResultadoId: 900 }),
    ],
    rangesByBaremo: new Map(),
    createdDimensionBodies: [],
    createdRuleBodies: [],
    putBodies: [],
    createdBaremoBodies: [],
    createdRangeBodies: [],
    failNext: [],
    failRangeCall: null,
  };
  let rangeCalls = 0;
  const track = (label: string) => backend.calls.push(label);
  const shouldFail = (label: string) => {
    const index = backend.failNext.indexOf(label);
    if (index < 0) return false;
    backend.failNext.splice(index, 1);
    return true;
  };

  const sourceDimensions = [
    dimensionWire({ id: 101, codigoDimension: "EXT", subtestId: SOURCE_SUBTEST, ordenPresentacion: 1, puntajeMinimo: 0, puntajeMaximo: 40 }),
    dimensionWire({ id: 102, codigoDimension: "neu ", ordenPresentacion: 2 }),
    dimensionWire({ id: 103, codigoDimension: "AJENA", subtestId: 999, ordenPresentacion: 3 }),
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

  server.use(
    http.get(`${API}/subtests/${SOURCE_SUBTEST}/scoring-rules`, () =>
      HttpResponse.json(
        ok([
          ruleWire({ id: 88, prioridad: 2, parametros: '{"k":1}', observacion: "Nota" }),
          ruleWire({ id: 89, tipoRegla: "CLAVE_ITEM" }),
          ruleWire({ id: 90, activa: false }),
        ]),
      ),
    ),
    http.get(`${API}/scoring-rules/88/option-scores`, () => HttpResponse.json(ok(SOURCE_ROW_SCORES))),
    http.get(`${API}/test-versions/${SOURCE_VERSION}/dimensions`, () => HttpResponse.json(ok(sourceDimensions))),
    http.get(`${API}/test-versions/${TARGET_VERSION}/dimensions`, () => HttpResponse.json(ok(backend.dimensions))),
    http.post(`${API}/test-versions/${TARGET_VERSION}/dimensions`, async ({ request }) => {
      track("POST dimension");
      const body = (await request.json()) as Record<string, unknown>;
      backend.createdDimensionBodies.push(body);
      const created = dimensionWire({
        id: 800 + backend.createdDimensionBodies.length,
        versionTestId: TARGET_VERSION,
        codigoDimension: body.code as string,
        subtestId: body.subtestId ?? null,
      });
      backend.dimensions.push(created);
      return HttpResponse.json(ok(created));
    }),
    http.get(`${API}/subtests/${TARGET_SUBTEST}/scoring-rules`, () => HttpResponse.json(ok(backend.rules))),
    http.post(`${API}/subtests/${TARGET_SUBTEST}/scoring-rules`, async ({ request }) => {
      track("POST rule");
      const body = (await request.json()) as Record<string, unknown>;
      backend.createdRuleBodies.push(body);
      const created = ruleWire({
        id: 500 + backend.createdRuleBodies.length - 1,
        versionTestId: TARGET_VERSION,
        subtestId: TARGET_SUBTEST,
        itemId: (body.itemId as number | null) ?? null,
      });
      backend.rules.push(created);
      return HttpResponse.json(ok(created));
    }),
    http.get(`${API}/scoring-rules/:ruleId/option-scores`, ({ params }) => {
      const ruleId = Number(params.ruleId);
      if (ruleId === 88) return HttpResponse.json(ok(SOURCE_ROW_SCORES));
      return HttpResponse.json(ok(backend.rowsByRule.get(ruleId) ?? []));
    }),
    http.put(`${API}/scoring-rules/:ruleId/option-scores`, async ({ request, params }) => {
      track("PUT rows");
      if (shouldFail("PUT rows")) return HttpResponse.error();
      const ruleId = Number(params.ruleId);
      const body = (await request.json()) as { rows: Array<Record<string, unknown>> };
      backend.putBodies.push({ ruleId, rows: body.rows });
      const stored = body.rows.map((row, index) =>
        scoreWire(index + 1, row.optionId as number, row.dimensionId as number, row.score as number, (row.weight as number | null) ?? 1, (row.active as boolean | undefined) ?? true),
      );
      backend.rowsByRule.set(ruleId, stored);
      return HttpResponse.json(ok(stored));
    }),
    http.get(`${API}/test-versions/${SOURCE_VERSION}/baremos`, () => HttpResponse.json(ok(sourceBaremos))),
    http.get(`${API}/test-versions/${TARGET_VERSION}/baremos`, () => HttpResponse.json(ok(backend.baremos))),
    http.get(`${API}/baremos/70/ranges`, () =>
      // Fuera de orden: la copia debe respetar `orden`.
      HttpResponse.json(ok([rangeWire(2, 70, 2, 11, 20), rangeWire(1, 70, 1, 0, 10)])),
    ),
    http.get(`${API}/baremos/72/ranges`, () => HttpResponse.json(ok([]))),
    http.get(`${API}/baremos/:baremoId/ranges`, ({ params }) =>
      HttpResponse.json(ok(backend.rangesByBaremo.get(Number(params.baremoId)) ?? [])),
    ),
    http.post(`${API}/baremos`, async ({ request }) => {
      track("POST baremo");
      const body = (await request.json()) as Record<string, unknown>;
      backend.createdBaremoBodies.push(body);
      const created = baremoWire({
        id: 960 + backend.createdBaremoBodies.length - 1,
        versionTestId: TARGET_VERSION,
        codigoBaremo: body.code as string,
        dimensionResultadoId: body.dimensionId,
        nombre: body.name,
        descripcion: body.description ?? null,
        grupoNormativo: body.normativeGroup ?? null,
        criterioEdadMinima: body.minAge ?? null,
        criterioEdadMaxima: body.maxAge ?? null,
        criterioSexoId: body.sexId ?? null,
        criterioCarreraId: body.careerId ?? null,
        vigenteDesde: body.validFrom ?? null,
        vigenteHasta: body.validTo ?? null,
      });
      backend.baremos.push(created);
      return HttpResponse.json(ok(created));
    }),
    http.post(`${API}/baremos/:baremoId/ranges`, async ({ request, params }) => {
      track("POST range");
      rangeCalls += 1;
      if (backend.failRangeCall === rangeCalls) return HttpResponse.error();
      const baremoId = Number(params.baremoId);
      const body = (await request.json()) as Record<string, unknown>;
      backend.createdRangeBodies.push(body);
      const list = backend.rangesByBaremo.get(baremoId) ?? [];
      const created = {
        ...rangeWire(1000 + rangeCalls, baremoId, body.order as number, body.minScore as number, body.maxScore as number),
        percentil: body.percentile ?? null,
        categoria: body.category as string,
        interpretacion: body.interpretation ?? null,
        recomendacion: body.recommendation ?? null,
      };
      list.push(created);
      backend.rangesByBaremo.set(baremoId, list);
      return HttpResponse.json(ok(created));
    }),
  );
  return backend;
}

/** Criterios normativos del baremo EXT-JOV del origen. */
const EXT_JOV_CRITERIA = {
  descripcion: "Jóvenes",
  grupoNormativo: "Universitarios",
  criterioEdadMinima: 18,
  criterioEdadMaxima: 30,
  criterioSexoId: 1,
  criterioCarreraId: 4,
  vigenteDesde: "2026-01-01",
  vigenteHasta: "2026-12-31",
};

const baseInput = () => ({
  sourceVersionId: SOURCE_VERSION,
  sourceSubtestId: SOURCE_SUBTEST,
  targetVersionId: TARGET_VERSION,
  targetSubtestId: TARGET_SUBTEST,
  targetSubtestLabel: "Memoria",
  itemMap: baseItemMap(),
  optionMap: baseOptionMap(),
  strategyId: 1 as number | null,
  canConfigureScoring: true,
  canConfigureBaremos: true,
});

const posts = (backend: FakeBackend) =>
  backend.calls.filter((call) => call.startsWith("POST") || call.startsWith("PUT"));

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

  it("copia escalas, regla con matriz mapeada por identidad y baremos con criterios y rangos", async () => {
    const backend = installServer();

    const result = await copySubtestScaleConfiguration(baseInput());

    // EXT se crea asociada al subtest destino; NEU (código con espacios y minúsculas) se reutiliza; AJENA no se copia.
    expect(backend.createdDimensionBodies).toEqual([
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

    expect(backend.createdRuleBodies).toEqual([
      { strategyId: 1, ruleType: "OPCION_DIMENSION", itemId: null, priority: 2, parametersJson: '{"k":1}', observation: "Nota" },
    ]);
    expect(result.copiedRules).toBe(1);

    // Las filas van a las opciones mapeadas por identidad; la fila de la opción eliminada se omite con advertencia.
    expect(backend.putBodies).toEqual([
      {
        ruleId: 500,
        rows: [
          { optionId: 40, dimensionId: 801, score: 2, weight: 1, active: true },
          { optionId: 41, dimensionId: 900, score: 1, weight: 2, active: false },
        ],
      },
    ]);
    expect(result.copiedRows).toBe(2);
    expect(result.warnings.some((w) => w.includes("1 fila(s) omitida(s)") && w.includes("eliminada del borrador"))).toBe(true);

    expect(backend.createdBaremoBodies).toEqual([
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
    expect(backend.createdRangeBodies).toEqual([
      { minScore: 0, maxScore: 10, percentile: 10, category: "Cat 1", interpretation: "Interp 1", recommendation: null, order: 1 },
      { minScore: 11, maxScore: 20, percentile: 20, category: "Cat 2", interpretation: "Interp 2", recommendation: null, order: 2 },
    ]);
    expect(result).toMatchObject({ copiedBaremos: 1, copiedRanges: 2, errors: [], conflicts: [], complete: true });
  });

  it("H2: la matriz sigue la identidad de las opciones aunque sus códigos se hayan renombrado (A→C, B→A)", async () => {
    const backend = installServer();
    // El usuario renombró A→C y B→A antes de guardar; el mapa de identidad sigue apuntando a los
    // ids reales de «la que era A» (50) y «la que era B» (51), sin importar el código actual.
    const optionMap = [
      { sourceOptionId: 401, targetOptionId: 50, removed: false },
      { sourceOptionId: 402, targetOptionId: 51, removed: false },
    ];

    const result = await copySubtestScaleConfiguration({ ...baseInput(), optionMap });

    expect(backend.putBodies[0]!.rows).toEqual([
      { optionId: 50, dimensionId: 801, score: 2, weight: 1, active: true },
      { optionId: 51, dimensionId: 900, score: 1, weight: 2, active: false },
    ]);
    expect(result.complete).toBe(true);
  });

  it("idempotencia: ejecutar la copia dos veces no duplica escalas, reglas, filas, baremos ni rangos", async () => {
    const backend = installServer();

    const first = await copySubtestScaleConfiguration(baseInput());
    expect(first.complete).toBe(true);
    const snapshot = () => ({
      dimensions: backend.dimensions.length,
      rules: backend.rules.length,
      rows: [...backend.rowsByRule.values()].map((rows) => rows.length),
      baremos: backend.baremos.length,
      ranges: [...backend.rangesByBaremo.values()].map((ranges) => ranges.length),
    });
    const afterFirst = snapshot();
    expect(afterFirst).toEqual({ dimensions: 2, rules: 1, rows: [2], baremos: 2, ranges: [2] });
    backend.calls.length = 0;

    const second = await copySubtestScaleConfiguration(baseInput());

    expect(posts(backend)).toEqual([]);
    expect(snapshot()).toEqual(afterFirst);
    expect(second).toMatchObject({
      createdDimensions: 0,
      copiedRules: 0,
      copiedRows: 0,
      copiedBaremos: 0,
      copiedRanges: 0,
      errors: [],
      conflicts: [],
      complete: true,
    });
  });

  it("H1: si falla la red tras crear la regla, el reintento reutiliza la regla y completa la matriz", async () => {
    const backend = installServer();
    backend.failNext.push("PUT rows");

    const first = await copySubtestScaleConfiguration(baseInput());

    expect(first.complete).toBe(false);
    expect(first.errors).toHaveLength(1);
    expect(backend.rules).toHaveLength(1);
    expect(backend.rowsByRule.get(500) ?? []).toEqual([]);

    const second = await copySubtestScaleConfiguration(baseInput());

    expect(second.complete).toBe(true);
    expect(backend.rules).toHaveLength(1);
    expect(second.copiedRules).toBe(0);
    expect(backend.rowsByRule.get(500)).toHaveLength(2);
    expect(second.copiedRows).toBe(2);
  });

  it("H1: si falla tras el primer rango, el reintento reutiliza el baremo y crea solo los rangos que faltan", async () => {
    const backend = installServer();
    backend.failRangeCall = 2;

    const first = await copySubtestScaleConfiguration(baseInput());

    expect(first.complete).toBe(false);
    expect(first.copiedBaremos).toBe(1);
    expect(first.copiedRanges).toBe(1);
    expect(backend.rangesByBaremo.get(960)).toHaveLength(1);

    backend.failRangeCall = null;
    const second = await copySubtestScaleConfiguration(baseInput());

    expect(second.complete).toBe(true);
    expect(second.copiedBaremos).toBe(0);
    expect(second.copiedRanges).toBe(1);
    expect(backend.baremos.filter((baremo) => baremo.codigoBaremo === "EXT-JOV")).toHaveLength(1);
    const ranges = backend.rangesByBaremo.get(960)!;
    expect(ranges.map((range) => [range.puntajeMinimo, range.puntajeMaximo])).toEqual([[0, 10], [11, 20]]);
  });

  it("los rangos existentes se comparan por mínimo, máximo y categoría normalizada (sin distinguir mayúsculas)", async () => {
    const backend = installServer({
      baremos: [
        baremoWire({ id: 950, versionTestId: TARGET_VERSION, codigoBaremo: "dup", dimensionResultadoId: 900 }),
        baremoWire({ id: 951, versionTestId: TARGET_VERSION, codigoBaremo: "ext-jov", dimensionResultadoId: 801, ...EXT_JOV_CRITERIA }),
      ],
      dimensions: [
        dimensionWire({ id: 900, versionTestId: TARGET_VERSION, codigoDimension: "NEU", ordenPresentacion: 7 }),
        dimensionWire({ id: 801, versionTestId: TARGET_VERSION, codigoDimension: "ext", subtestId: TARGET_SUBTEST, ordenPresentacion: 8 }),
      ],
    });
    backend.rangesByBaremo.set(951, [{ ...rangeWire(7, 951, 1, 0, 10), categoria: "  CAT 1 " }]);

    const result = await copySubtestScaleConfiguration(baseInput());

    expect(result).toMatchObject({ copiedBaremos: 0, copiedRanges: 1, complete: true });
    expect(backend.createdRangeBodies).toEqual([
      expect.objectContaining({ minScore: 11, maxScore: 20, category: "Cat 2" }),
    ]);
  });

  it("H4: una escala homónima inactiva es un conflicto: no se copian sus filas ni baremos y complete=false", async () => {
    const backend = installServer({
      dimensions: [
        dimensionWire({ id: 900, versionTestId: TARGET_VERSION, codigoDimension: "NEU", ordenPresentacion: 7 }),
        dimensionWire({ id: 901, versionTestId: TARGET_VERSION, codigoDimension: "ext", subtestId: TARGET_SUBTEST, activa: false, ordenPresentacion: 8 }),
      ],
    });

    const result = await copySubtestScaleConfiguration(baseInput());

    expect(result.complete).toBe(false);
    expect(result.conflicts).toEqual([
      "La escala «ext» existe inactiva en esta versión: actívala o cambia su código y reintenta la copia.",
    ]);
    // Ninguna fila usa la escala inactiva (901) ni se crea el baremo EXT-JOV.
    expect(backend.putBodies.flatMap((put) => put.rows).some((row) => row.dimensionId === 901)).toBe(false);
    expect(backend.putBodies[0]!.rows).toEqual([
      { optionId: 41, dimensionId: 900, score: 1, weight: 2, active: false },
    ]);
    expect(backend.createdBaremoBodies).toEqual([]);
    expect(backend.createdDimensionBodies).toEqual([]);
  });

  it("H4: una escala homónima asociada a OTRO subtest es un conflicto", async () => {
    const backend = installServer({
      dimensions: [
        dimensionWire({ id: 900, versionTestId: TARGET_VERSION, codigoDimension: "NEU", ordenPresentacion: 7 }),
        dimensionWire({ id: 901, versionTestId: TARGET_VERSION, codigoDimension: "EXT", subtestId: 999, ordenPresentacion: 8 }),
      ],
    });

    const result = await copySubtestScaleConfiguration(baseInput());

    expect(result.complete).toBe(false);
    expect(result.conflicts).toEqual([
      "La escala «EXT» de esta versión está asociada a otro subtest: cambia su código o su asociación y reintenta la copia.",
    ]);
    expect(backend.putBodies.flatMap((put) => put.rows).some((row) => row.dimensionId === 901)).toBe(false);
    expect(backend.createdBaremoBodies).toEqual([]);
  });

  it("una escala homónima activa sin subtest se reutiliza sin modificarla y se advierte", async () => {
    const backend = installServer({
      dimensions: [
        dimensionWire({ id: 900, versionTestId: TARGET_VERSION, codigoDimension: "NEU", ordenPresentacion: 7 }),
        dimensionWire({ id: 901, versionTestId: TARGET_VERSION, codigoDimension: "EXT", subtestId: null, ordenPresentacion: 8 }),
      ],
    });

    const result = await copySubtestScaleConfiguration(baseInput());

    expect(result.complete).toBe(true);
    expect(result.warnings.some((w) => w.includes("EXT") && w.includes("sin subtest asociado"))).toBe(true);
    expect(backend.calls).not.toContain("POST dimension");
    expect(backend.putBodies[0]!.rows[0]).toMatchObject({ optionId: 40, dimensionId: 901 });
  });

  it("R1: una escala GLOBAL de origen con homónima GLOBAL del destino asociada a otro subtest es un conflicto", async () => {
    // NEU es global en el origen (sin subtest); en el destino existe activa pero asociada a otro subtest.
    const backend = installServer({
      dimensions: [
        dimensionWire({ id: 900, versionTestId: TARGET_VERSION, codigoDimension: "NEU", subtestId: 999, ordenPresentacion: 7 }),
      ],
    });

    const result = await copySubtestScaleConfiguration(baseInput());

    expect(result.complete).toBe(false);
    expect(result.conflicts).toEqual([
      "La escala «NEU» de esta versión está asociada a otro subtest: cambia su código o su asociación y reintenta la copia.",
    ]);
    // Ninguna fila ni baremo usa la escala conflictiva (900).
    expect(backend.putBodies.flatMap((put) => put.rows).some((row) => row.dimensionId === 900)).toBe(false);
    expect(backend.createdBaremoBodies.map((body) => body.dimensionId)).not.toContain(900);
  });

  it("R1: una homónima activa asociada al propio subtest destino se reutiliza aunque la de origen sea global", async () => {
    const backend = installServer({
      dimensions: [
        dimensionWire({ id: 900, versionTestId: TARGET_VERSION, codigoDimension: "NEU", subtestId: TARGET_SUBTEST, ordenPresentacion: 7 }),
      ],
    });

    const result = await copySubtestScaleConfiguration(baseInput());

    expect(result.conflicts).toEqual([]);
    expect(backend.putBodies[0]!.rows).toContainEqual({ optionId: 41, dimensionId: 900, score: 1, weight: 2, active: false });
    expect(result.complete).toBe(true);
  });

  it("R2: no copia escalas inactivas del origen; con una homónima inactiva en conflicto, activarla y reintentar completa sin crear inactivas", async () => {
    const backend = installServer({
      dimensions: [
        dimensionWire({ id: 901, versionTestId: TARGET_VERSION, codigoDimension: "EXT", subtestId: TARGET_SUBTEST, activa: false, ordenPresentacion: 1 }),
      ],
      baremos: [],
    });
    // Origen: EXT activa (101) e INA inactiva (105); una fila y un baremo usan INA.
    server.use(
      http.get(`${API}/test-versions/${SOURCE_VERSION}/dimensions`, () =>
        HttpResponse.json(
          ok([
            dimensionWire({ id: 101, codigoDimension: "EXT", subtestId: SOURCE_SUBTEST, ordenPresentacion: 1 }),
            dimensionWire({ id: 105, codigoDimension: "INA", subtestId: SOURCE_SUBTEST, activa: false, ordenPresentacion: 2 }),
          ]),
        ),
      ),
      http.get(`${API}/scoring-rules/88/option-scores`, () =>
        HttpResponse.json(ok([scoreWire(1, 401, 101, 2), scoreWire(2, 402, 105, 7)])),
      ),
      http.get(`${API}/test-versions/${SOURCE_VERSION}/baremos`, () =>
        HttpResponse.json(ok([baremoWire({ id: 74, codigoBaremo: "INA-B", dimensionResultadoId: 105 })])),
      ),
    );

    const first = await copySubtestScaleConfiguration(baseInput());

    expect(first.complete).toBe(false);
    expect(first.conflicts).toEqual([
      "La escala «EXT» existe inactiva en esta versión: actívala o cambia su código y reintenta la copia.",
    ]);
    expect(first.warnings.some((w) => w.includes("INA") && w.includes("inactiva en el origen"))).toBe(true);
    expect(backend.calls).not.toContain("POST dimension");

    // El usuario activa la escala del destino y reintenta.
    backend.dimensions[0] = { ...backend.dimensions[0]!, activa: true };
    const second = await copySubtestScaleConfiguration(baseInput());

    expect(second.complete).toBe(true);
    expect(second.conflicts).toEqual([]);
    expect(second.createdDimensions).toBe(0);
    // Nunca se creó una escala inactiva ni nada que dependa de INA.
    expect(backend.dimensions.map((dimension) => dimension.codigoDimension)).toEqual(["EXT"]);
    expect(backend.dimensions.every((dimension) => dimension.activa)).toBe(true);
    expect(backend.putBodies.at(-1)!.rows).toEqual([{ optionId: 40, dimensionId: 901, score: 2, weight: 1, active: true }]);
    expect(backend.createdBaremoBodies).toEqual([]);
    expect(second.warnings.some((w) => w.includes("INA-B") && w.includes("inactiva en el origen"))).toBe(true);
  });

  describe("R3: baremo homónimo con otro contenido", () => {
    const targetWithExt = (overrides: Record<string, unknown> = {}) =>
      installServer({
        dimensions: [
          dimensionWire({ id: 900, versionTestId: TARGET_VERSION, codigoDimension: "NEU", ordenPresentacion: 7 }),
          dimensionWire({ id: 801, versionTestId: TARGET_VERSION, codigoDimension: "EXT", subtestId: TARGET_SUBTEST, ordenPresentacion: 8 }),
        ],
        baremos: [
          baremoWire({ id: 951, versionTestId: TARGET_VERSION, codigoBaremo: "EXT-JOV", dimensionResultadoId: 801, ...EXT_JOV_CRITERIA, ...overrides }),
          baremoWire({ id: 950, versionTestId: TARGET_VERSION, codigoBaremo: "DUP", dimensionResultadoId: 900 }),
        ],
      });
    const conflictMessage =
      "El baremo «EXT-JOV» ya existe en esta versión con otro contenido: renómbralo en Baremos y reintenta la copia.";

    it("mismo código con un percentil distinto en un rango: conflicto sin escribir nada en ese baremo", async () => {
      const backend = targetWithExt();
      backend.rangesByBaremo.set(951, [{ ...rangeWire(7, 951, 1, 0, 10), percentil: 99 }]);

      const result = await copySubtestScaleConfiguration(baseInput());

      expect(result.complete).toBe(false);
      expect(result.conflicts).toEqual([conflictMessage]);
      expect(backend.createdRangeBodies).toEqual([]);
      expect(backend.createdBaremoBodies).toEqual([]);
    });

    it("mismo código con una categoría distinta: conflicto sin intentar insertar rangos", async () => {
      const backend = targetWithExt();
      backend.rangesByBaremo.set(951, [{ ...rangeWire(7, 951, 1, 0, 10), categoria: "Otra categoría" }]);

      const result = await copySubtestScaleConfiguration(baseInput());

      expect(result.complete).toBe(false);
      expect(result.conflicts).toEqual([conflictMessage]);
      expect(backend.calls.filter((call) => call === "POST range")).toEqual([]);
    });

    it("un rango igual con otro orden es conflicto: no se intenta insertar con un orden ocupado", async () => {
      const backend = targetWithExt();
      backend.rangesByBaremo.set(951, [{ ...rangeWire(7, 951, 1, 0, 10), orden: 2 }]);

      const result = await copySubtestScaleConfiguration(baseInput());

      expect(result.complete).toBe(false);
      expect(result.conflicts).toEqual([conflictMessage]);
      expect(backend.calls.filter((call) => call === "POST range")).toEqual([]);
    });

    it("criterios normativos distintos (edad mínima) también son conflicto", async () => {
      const backend = targetWithExt({ criterioEdadMinima: 20 });

      const result = await copySubtestScaleConfiguration(baseInput());

      expect(result.conflicts).toEqual([conflictMessage]);
      expect(backend.createdRangeBodies).toEqual([]);
    });

    it("interpretación o recomendación distintas son conflicto; null y vacío son equivalentes", async () => {
      const backend = targetWithExt();
      backend.rangesByBaremo.set(951, [{ ...rangeWire(7, 951, 1, 0, 10), interpretacion: "Interp distinta" }]);
      const different = await copySubtestScaleConfiguration(baseInput());
      expect(different.conflicts).toEqual([conflictMessage]);

      // Recomendación "" en destino vs null en origen: equivalentes; el rango coincide y falta el segundo.
      backend.rangesByBaremo.set(951, [{ ...rangeWire(7, 951, 1, 0, 10), recomendacion: "" }]);
      const same = await copySubtestScaleConfiguration(baseInput());
      expect(same.conflicts).toEqual([]);
      expect(same.copiedRanges).toBe(1);
      expect(same.complete).toBe(true);
    });
  });

  it("un baremo con el mismo código pero otra escala es un conflicto", async () => {
    const backend = installServer({
      baremos: [baremoWire({ id: 950, versionTestId: TARGET_VERSION, codigoBaremo: "EXT-JOV", dimensionResultadoId: 900 })],
    });

    const result = await copySubtestScaleConfiguration(baseInput());

    expect(result.complete).toBe(false);
    expect(result.conflicts).toEqual([
      "El baremo «EXT-JOV» ya existe en esta versión asociado a otra escala: cambia su código y reintenta la copia.",
    ]);
    // Solo se crea DUP (no existía); EXT-JOV no se toca ni se le agregan rangos.
    expect(backend.createdBaremoBodies.map((body) => body.code)).toEqual(["DUP"]);
    expect(backend.createdRangeBodies).toEqual([]);
  });

  it("une las filas actuales de la regla de destino con las del origen (gana el origen) sin duplicar", async () => {
    const backend = installServer({
      rules: [ruleWire({ id: 501, versionTestId: TARGET_VERSION, subtestId: TARGET_SUBTEST })],
    });
    backend.rowsByRule.set(501, [
      scoreWire(9, 41, 900, 9, 1, true), // se sobrescribe con la del origen (score 1, peso 2, inactiva)
      scoreWire(10, 42, 900, 5, 1, true), // se conserva
    ]);

    const result = await copySubtestScaleConfiguration(baseInput());

    expect(backend.rules).toHaveLength(1);
    expect(result.copiedRules).toBe(0);
    expect(backend.putBodies).toEqual([
      {
        ruleId: 501,
        rows: [
          { optionId: 41, dimensionId: 900, score: 1, weight: 2, active: false },
          { optionId: 42, dimensionId: 900, score: 5, weight: 1, active: true },
          { optionId: 40, dimensionId: 801, score: 2, weight: 1, active: true },
        ],
      },
    ]);
    expect(result.complete).toBe(true);
  });

  it("H2/resumen: una opción sin id guardado aún es un conflicto de reanudación (no se mapea por código)", async () => {
    const backend = installServer();
    const optionMap = baseOptionMap();
    optionMap[1] = { sourceOptionId: 402, targetOptionId: null, removed: false };

    const result = await copySubtestScaleConfiguration({ ...baseInput(), optionMap });

    expect(result.complete).toBe(false);
    expect(result.conflicts).toEqual([
      "Guarda de nuevo la versión para completar la copia: 1 fila(s) de la matriz del subtest «Memoria» aún no se asocian a su opción guardada.",
    ]);
    // Lo resuelto sí se copia; la fila sin id no se manda a ninguna opción.
    expect(backend.putBodies[0]!.rows).toEqual([{ optionId: 40, dimensionId: 801, score: 2, weight: 1, active: true }]);
  });

  it("las reglas de ítem usan el id del ítem mapeado, se reutilizan por alcance y respetan los ítems eliminados", async () => {
    const backend = installServer();
    server.use(
      http.get(`${API}/subtests/${SOURCE_SUBTEST}/scoring-rules`, () =>
        HttpResponse.json(ok([ruleWire({ id: 88, itemId: 301 })])),
      ),
    );

    await copySubtestScaleConfiguration(baseInput());
    await copySubtestScaleConfiguration(baseInput());
    expect(backend.createdRuleBodies).toEqual([expect.objectContaining({ itemId: 30 })]);
    expect(backend.rules).toHaveLength(1);

    // Ítem eliminado del borrador: omisión con advertencia; ítem sin id guardado: conflicto.
    const removed = await copySubtestScaleConfiguration({
      ...baseInput(),
      itemMap: [{ sourceItemId: 301, targetItemId: null, removed: true }],
    });
    expect(removed.complete).toBe(true);
    expect(removed.warnings.some((w) => w.includes("eliminaste ese ítem"))).toBe(true);

    const unresolved = await copySubtestScaleConfiguration({
      ...baseInput(),
      itemMap: [{ sourceItemId: 301, targetItemId: null, removed: false }],
    });
    expect(unresolved.complete).toBe(false);
    expect(unresolved.conflicts[0]).toContain("Guarda de nuevo la versión");

    // Una regla de un ítem desconocido en el mapa nunca se vuelve global.
    const unknown = await copySubtestScaleConfiguration({ ...baseInput(), itemMap: [] });
    expect(unknown.copiedRules).toBe(0);
    expect(unknown.warnings.some((w) => w.includes("ítem"))).toBe(true);
    expect(backend.rules).toHaveLength(1);
  });

  it("sin CALIFICACION_CONFIGURAR no hace nada, advierte y no deja la copia pendiente", async () => {
    const backend = installServer();

    const result = await copySubtestScaleConfiguration({ ...baseInput(), canConfigureScoring: false });

    expect(backend.calls).toEqual([]);
    expect(result).toMatchObject({ createdDimensions: 0, copiedRules: 0, copiedRows: 0, copiedBaremos: 0, complete: true });
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain("CALIFICACION_CONFIGURAR");
  });

  it("sin BAREMO_CONFIGURAR copia escalas y matriz pero omite baremos con advertencia", async () => {
    const backend = installServer();

    const result = await copySubtestScaleConfiguration({ ...baseInput(), canConfigureBaremos: false });

    expect(backend.createdBaremoBodies).toEqual([]);
    expect(result.copiedBaremos).toBe(0);
    expect(result.copiedRules).toBe(1);
    expect(result.warnings.some((w) => w.includes("BAREMO_CONFIGURAR"))).toBe(true);
    expect(result.complete).toBe(true);
  });

  it("sin estrategia en la versión destino la matriz queda como conflicto accionable y complete=false", async () => {
    const backend = installServer();

    const result = await copySubtestScaleConfiguration({ ...baseInput(), strategyId: null });

    expect(backend.createdRuleBodies).toEqual([]);
    expect(result.copiedRules).toBe(0);
    expect(result.conflicts.some((c) => c.includes("estrategia de calificación"))).toBe(true);
    expect(result.createdDimensions).toBe(1);
    expect(result.complete).toBe(false);
  });

  it("un error de red en cualquier etapa se devuelve como error (complete=false), no como excepción", async () => {
    installServer();
    server.use(
      http.get(`${API}/test-versions/${TARGET_VERSION}/dimensions`, () => HttpResponse.error()),
    );

    const result = await copySubtestScaleConfiguration(baseInput());

    expect(result.complete).toBe(false);
    expect(result.errors).toHaveLength(1);
  });
});
