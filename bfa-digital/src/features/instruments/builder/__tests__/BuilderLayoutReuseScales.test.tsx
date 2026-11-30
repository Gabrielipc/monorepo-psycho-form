import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRoute,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";

import { useStaffAuth } from "../../../../store/staffAuth";
import { server } from "../../../../test/msw/server";
import { getDraftStorageKey, useBuilderStore } from "../../builderStore";
import { isDocumentDirty, validateVersionDocument } from "../../document";
import * as copyModule from "../../scoring-config/copyScaleConfiguration";
import { BuilderLayout } from "../BuilderLayout";

const API = "http://localhost:8080";
const SOURCE_VERSION = 5;
const SOURCE_SUBTEST = 77;

const ok = <T,>(data: T) => ({
  success: true,
  data,
  message: "OK",
  error: null,
  correlationId: "cid-reuse-scales",
});

function renderBuilder() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const rootRoute = createRootRoute();
  const builderRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: () => <BuilderLayout testId={1} versionId={10} />,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([builderRoute]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return { ...render(<RouterProvider router={router} />, { wrapper: Wrapper }), queryClient };
}

const testWire = {
  id: 1,
  codigoTest: "BFA-2026",
  nombreTest: "Batería Factorial",
  descripcion: "Desc",
  creadoPorId: "u1",
  estado: "ACTIVO",
  creadoEn: "2026-06-26T10:15:30.000Z",
};

function versionWire(id: number) {
  return {
    id,
    testId: 1,
    estrategiaCalificacionId: 1,
    numeroVersion: id === SOURCE_VERSION ? "0.9" : "1.0",
    estado: id === SOURCE_VERSION ? "PUBLICADO" : "BORRADOR",
    instruccionesGenerales: "Lea",
    tiempoLimiteSegundos: 3600,
    permiteAleatorizarSubtests: false,
    permiteAleatorizarItems: true,
    aprobadoPorId: null,
    aprobadoEn: null,
    publicadoEn: null,
    creadoPorId: "u1",
    creadoEn: "2026-06-26T10:20:00.000Z",
  };
}

const sourceSubtestWire = {
  id: SOURCE_SUBTEST,
  versionTestId: SOURCE_VERSION,
  estrategiaCalificacionId: 1,
  codigoSubtest: "REUSED",
  nombreSubtest: "Inventario",
  descripcion: "Desc",
  instrucciones: "Inst",
  numeroOrden: 1,
  tiempoLimiteSegundos: 600,
  permiteAleatorizarItems: true,
  permiteAleatorizarOpciones: false,
  esObligatorio: true,
  estado: "ACTIVO",
};

const sourceTemplateWire = {
  sourceSubtestId: SOURCE_SUBTEST,
  code: "REUSED",
  name: "Inventario",
  description: "Desc",
  instructions: "Inst",
  order: 1,
  timeLimitSeconds: 600,
  randomizeItems: true,
  randomizeOptions: false,
  required: true,
  strategyId: 1,
  estado: "ACTIVO",
  items: [
    {
      sourceItemId: 701,
      code: "IT-1",
      itemType: "SOLO_TEXTO",
      responseType: "OPCION_UNICA",
      prompt: "Pregunta",
      instruction: null,
      order: 1,
      baseScore: 1,
      timeLimitSeconds: null,
      required: true,
      confidential: true,
      estado: "ACTIVO",
      images: [],
      options: [
        { sourceOptionId: 7001, code: "A", text: "A", order: 1, ordinalValue: null, estado: "ACTIVO", images: [] },
        { sourceOptionId: 7002, code: "B", text: "B", order: 2, ordinalValue: null, estado: "ACTIVO", images: [] },
      ],
      answerKey: null,
    },
  ],
};

function subtestWire(id: number, code: string, name: string, order: number) {
  return {
    id,
    versionTestId: 10,
    estrategiaCalificacionId: 1,
    codigoSubtest: code,
    nombreSubtest: name,
    descripcion: null,
    instrucciones: null,
    numeroOrden: order,
    tiempoLimiteSegundos: null,
    permiteAleatorizarItems: false,
    permiteAleatorizarOpciones: false,
    esObligatorio: true,
    estado: "ACTIVO",
  };
}

/** Subtest 20 ya guardado: un ítem con dos opciones y clave en la opción A. */
const savedSubtestTemplate = {
  sourceSubtestId: 20,
  code: "MEM",
  name: "Memoria",
  description: null,
  instructions: null,
  order: 1,
  timeLimitSeconds: null,
  randomizeItems: false,
  randomizeOptions: false,
  required: true,
  strategyId: 1,
  estado: "ACTIVO",
  items: [
    {
      sourceItemId: 30,
      code: "IT-1",
      itemType: "SOLO_TEXTO",
      responseType: "OPCION_UNICA",
      prompt: "P",
      instruction: null,
      order: 1,
      baseScore: 1,
      timeLimitSeconds: null,
      required: true,
      confidential: true,
      estado: "ACTIVO",
      images: [],
      options: [
        { sourceOptionId: 40, code: "A", text: "A", order: 1, ordinalValue: null, estado: "ACTIVO", images: [] },
        { sourceOptionId: 41, code: "B", text: "B", order: 2, ordinalValue: null, estado: "ACTIVO", images: [] },
      ],
      answerKey: {
        sourceAnswerKeyId: 50,
        sourceRuleId: 80,
        correctOptionSourceId: 40,
        expectedText: null,
        expectedNumber: null,
        numericTolerance: null,
        score: 1,
        requiresManualReview: false,
      },
    },
  ],
};

const keyRuleWire = {
  id: 80,
  versionTestId: 10,
  subtestId: 20,
  itemId: null,
  estrategiaCalificacionId: 1,
  tipoRegla: "CLAVE_ITEM",
  prioridad: 1,
  activa: true,
  estado: "BORRADOR",
  parametros: "{}",
  observacion: null,
  creadoPorId: "u1",
  creadoEn: "2026-06-26T10:30:00.000Z",
  aprobadoPorId: null,
  aprobadoEn: null,
};

interface FakeBackend {
  /** Subtest reutilizado tal como lo persistió POST /configuration (null hasta guardar). */
  created: { code: string; name: string; items: Array<{ code: string; order: number; options: Array<{ code: string; order: number }> }> } | null;
  baremos: Array<Record<string, unknown>>;
  configurationCalls: number;
  /** Hace que la próxima llamada a POST /configuration sea rechazada (400) sin escribir nada. */
  failNextConfiguration: boolean;
}

/**
 * Backend con estado para `saveVersionDocument` real: POST /configuration persiste el subtest
 * importado con los códigos recibidos y las lecturas posteriores (recarga autoritativa) lo devuelven
 * con ids reales (subtest 21, ítems 31…, opciones 41… en el orden enviado).
 */
function installBackend(): FakeBackend {
  const backend: FakeBackend = { created: null, baremos: [], configurationCalls: 0, failNextConfiguration: false };
  const createdTemplate = () => {
    const created = backend.created!;
    let optionId = 41;
    return {
      sourceSubtestId: 21,
      code: created.code,
      name: created.name,
      description: null,
      instructions: null,
      order: 2,
      timeLimitSeconds: null,
      randomizeItems: false,
      randomizeOptions: false,
      required: true,
      strategyId: 1,
      estado: "ACTIVO",
      items: created.items.map((item, itemIndex) => ({
        sourceItemId: 31 + itemIndex,
        code: item.code,
        itemType: "SOLO_TEXTO",
        responseType: "OPCION_UNICA",
        prompt: "Pregunta",
        instruction: null,
        order: item.order,
        baseScore: 1,
        timeLimitSeconds: null,
        required: true,
        confidential: true,
        estado: "ACTIVO",
        images: [],
        options: item.options.map((option) => ({
          sourceOptionId: optionId++,
          code: option.code,
          text: option.code,
          order: option.order,
          ordinalValue: null,
          estado: "ACTIVO",
          images: [],
        })),
        answerKey: null,
      })),
    };
  };
  const subtests = () => [
    subtestWire(20, "MEM", "Memoria", 1),
    ...(backend.created ? [subtestWire(21, backend.created.code, backend.created.name, 2)] : []),
  ];
  server.use(
    http.get(`${API}/scoring/strategies`, () => HttpResponse.json(ok([]))),
    http.get(`${API}/tests`, () => HttpResponse.json(ok([testWire]))),
    http.get(`${API}/tests/1/versions`, () =>
      HttpResponse.json(ok([versionWire(SOURCE_VERSION), versionWire(10)])),
    ),
    http.get(`${API}/test-versions/${SOURCE_VERSION}/subtests`, () => HttpResponse.json(ok([sourceSubtestWire]))),
    http.get(`${API}/subtests/${SOURCE_SUBTEST}/clone-template`, () => HttpResponse.json(ok(sourceTemplateWire))),
    http.get(`${API}/test-versions/10/subtests`, () => HttpResponse.json(ok(subtests()))),
    http.get(`${API}/subtests/20/clone-template`, () => HttpResponse.json(ok(savedSubtestTemplate))),
    http.get(`${API}/subtests/20/scoring-rules`, () => HttpResponse.json(ok([keyRuleWire]))),
    http.get(`${API}/subtests/21/clone-template`, () => HttpResponse.json(ok(createdTemplate()))),
    http.get(`${API}/subtests/21/scoring-rules`, () => HttpResponse.json(ok([]))),
    http.get(`${API}/test-versions/10/baremos`, () => HttpResponse.json(ok(backend.baremos))),
    http.get(`${API}/baremos/:id/ranges`, () => HttpResponse.json(ok([]))),
    http.get(`${API}/test-versions/10/dimensions`, () => HttpResponse.json(ok([]))),
    http.post(`${API}/test-versions/10/configuration`, async ({ request }) => {
      backend.configurationCalls += 1;
      if (backend.failNextConfiguration) {
        backend.failNextConfiguration = false;
        // Rechazo definitivo (4xx): el guardado falla sin dejar nada escrito ni reconciliación pendiente.
        return HttpResponse.json(
          { success: false, data: null, message: "Rechazado", error: { code: "INVALID_VERSION_DRAFT", message: "Rechazado" }, correlationId: "cid-reject" },
          { status: 400 },
        );
      }
      const body = (await request.json()) as {
        subtests: Array<{
          code: string;
          name: string;
          items: Array<{ code: string; order: number; options: Array<{ code: string; order: number }> }>;
        }>;
      };
      const sent = body.subtests[0]!;
      backend.created = {
        code: sent.code,
        name: sent.name,
        items: sent.items.map((item) => ({
          code: item.code,
          order: item.order,
          options: item.options.map((option) => ({ code: option.code, order: option.order })),
        })),
      };
      return HttpResponse.json(ok(subtests()));
    }),
  );
  return backend;
}

const NETWORK_COMPLETE = {
  createdDimensions: 1,
  copiedRules: 1,
  copiedRows: 2,
  copiedBaremos: 1,
  copiedRanges: 2,
  warnings: [] as string[],
  conflicts: [] as string[],
  errors: [] as string[],
  complete: true,
};

const BLOCKED_BY_CONFLICT = {
  ...NETWORK_COMPLETE,
  createdDimensions: 0,
  copiedRules: 0,
  copiedRows: 0,
  copiedBaremos: 0,
  copiedRanges: 0,
  conflicts: [
    "La escala «EXT» existe inactiva en esta versión: actívala o cambia su código y reintenta la copia.",
  ],
  complete: false,
};

describe("BuilderLayout — copia de escalas al reutilizar un subtest", () => {
  let backend: FakeBackend;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    useBuilderStore.getState().reset();
    useStaffAuth.getState().setSession({
      token: "staff-jwt",
      expiresAt: null,
      user: {
        id: "u1",
        username: "ana",
        roles: ["PSICOLOGO_COORDINADOR"],
        permissions: ["TEST_CREAR", "CALIFICACION_CONFIGURAR", "BAREMO_CONFIGURAR"],
      },
    });
    backend = installBackend();
  });

  afterEach(() => {
    useBuilderStore.getState().reset();
    useStaffAuth.getState().clear();
    vi.restoreAllMocks();
  });

  async function importReusedSubtest() {
    fireEvent.click(await screen.findByRole("button", { name: "+ Reutilizar" }));
    expect(await screen.findByTestId("reuse-subtest-scope")).toHaveTextContent(
      "se copiarán al guardar la versión",
    );
    fireEvent.change(await screen.findByLabelText("Test de origen"), { target: { value: "1" } });
    const versionSelect = screen.getByLabelText("Versión de origen");
    await waitFor(() => expect(versionSelect).toBeEnabled());
    await waitFor(() => expect(screen.getByRole("option", { name: "0.9" })).toBeInTheDocument());
    fireEvent.change(versionSelect, { target: { value: String(SOURCE_VERSION) } });
    const subtestSelect = screen.getByLabelText("Subtest");
    await waitFor(() => expect(screen.getByRole("option", { name: "Inventario" })).toBeInTheDocument());
    fireEvent.change(subtestSelect, { target: { value: String(SOURCE_SUBTEST) } });
    fireEvent.click(screen.getByRole("button", { name: "Importar al borrador" }));
    await waitFor(() => expect(useBuilderStore.getState().pendingScaleCopies).toHaveLength(1));
  }

  async function renderAndImport() {
    const rendered = renderBuilder();
    await screen.findByRole("region", { name: "Editor de versión" });
    await importReusedSubtest();
    return rendered;
  }

  it("registra al importar el mapa de identidad de ítems y opciones, antes de cualquier edición", async () => {
    const { unmount, queryClient } = await renderAndImport();

    const entry = useBuilderStore.getState().pendingScaleCopies[0]!;
    const imported = useBuilderStore.getState().document!.subtests.at(-1)!;
    expect(entry).toMatchObject({
      targetSubtestDraftId: imported.draftId,
      targetSubtestId: null,
      sourceSubtestId: SOURCE_SUBTEST,
      sourceVersionId: SOURCE_VERSION,
    });
    expect(entry.itemMap.map((item) => [item.sourceItemId, item.targetItemDraftId])).toEqual([
      [701, imported.items[0]!.draftId],
    ]);
    expect(entry.optionMap.map((option) => [option.sourceOptionId, option.targetOptionDraftId])).toEqual([
      [7001, imported.items[0]!.options[0]!.draftId],
      [7002, imported.items[0]!.options[1]!.draftId],
    ]);
    // El pendiente viaja con el autoguardado (misma clave que el documento).
    const persisted = JSON.parse(sessionStorage.getItem(getDraftStorageKey("u1", 10))!);
    expect(persisted.pendingScaleCopies).toEqual([entry]);

    unmount();
    queryClient.clear();
  });

  it("guarda de verdad, resuelve los ids reales por código anotado, copia, recarga el servidor sin cambios locales y consume el pendiente", async () => {
    const copySpy = vi
      .spyOn(copyModule, "copySubtestScaleConfiguration")
      .mockImplementation(async () => {
        // La copia crea el baremo por API: el servidor ya lo devuelve al recargar.
        backend.baremos.push({
          id: 960, versionTestId: 10, dimensionResultadoId: 801, codigoBaremo: "EXT-JOV", nombre: "Baremo EXT-JOV",
          descripcion: null, grupoNormativo: null, criterioEdadMinima: null, criterioEdadMaxima: null,
          criterioSexoId: null, criterioCarreraId: null, vigenteDesde: null, vigenteHasta: null,
          estado: "BORRADOR", creadoPorId: "u1", creadoEn: "2026-06-26T10:30:00.000Z",
        });
        return { ...NETWORK_COMPLETE, warnings: ["Baremo DUP omitido."] };
      });

    const { unmount, queryClient } = await renderAndImport();
    expect(copySpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));

    await waitFor(() => expect(copySpy).toHaveBeenCalledTimes(1));
    expect(backend.configurationCalls).toBe(1);
    const input = copySpy.mock.calls[0]![0];
    expect(input).toMatchObject({
      sourceVersionId: SOURCE_VERSION,
      sourceSubtestId: SOURCE_SUBTEST,
      targetVersionId: 10,
      targetSubtestId: 21,
      strategyId: 1,
      canConfigureScoring: true,
      canConfigureBaremos: true,
    });
    expect(input.itemMap.map((item) => [item.sourceItemId, item.targetItemId])).toEqual([[701, 31]]);
    expect(input.optionMap.map((option) => [option.sourceOptionId, option.targetOptionId])).toEqual([
      [7001, 41],
      [7002, 42],
    ]);

    expect(
      await screen.findByText(/1 escala\(s\) nueva\(s\), 1 regla\(s\) con 2 fila\(s\) de matriz y 1 baremo\(s\)/),
    ).toBeVisible();
    expect(screen.getByText(/Advertencias: Baremo DUP omitido\./)).toBeVisible();
    await waitFor(() => expect(useBuilderStore.getState().pendingScaleCopies).toEqual([]));
    expect(sessionStorage.getItem(getDraftStorageKey("u1", 10))).toBeNull();

    await waitFor(() => {
      const state = useBuilderStore.getState();
      expect(state.document?.baremos.map((baremo) => baremo.id)).toEqual([960]);
      expect(state.serverBaseline?.baremos.map((baremo) => baremo.id)).toEqual([960]);
      expect(isDocumentDirty(state.document!)).toBe(false);
    });

    unmount();
    queryClient.clear();
  });

  it("H2: importar → renombrar A→C y B→A → guardar: la matriz queda en la opción correcta y el pendiente se retira", async () => {
    const puts: Array<Record<string, unknown>> = [];
    const ruleWire = (id: number, subtestId: number, versionId: number) => ({
      id, versionTestId: versionId, subtestId, itemId: null, estrategiaCalificacionId: 1,
      tipoRegla: "OPCION_DIMENSION", prioridad: 1, activa: true, estado: "BORRADOR", parametros: "{}",
      observacion: null, creadoEn: "2026-06-26T10:30:00.000Z",
    });
    const dimensionWire = (id: number, versionId: number, subtestId: number) => ({
      id, versionTestId: versionId, subtestId, codigoDimension: "EXT", nombreDimension: "Extraversión",
      descripcion: null, ordenPresentacion: 1, puntajeMinimo: null, puntajeMaximo: null, activa: true,
      creadoEn: "2026-06-26T10:00:00.000Z",
    });
    server.use(
      http.get(`${API}/subtests/${SOURCE_SUBTEST}/scoring-rules`, () =>
        HttpResponse.json(ok([ruleWire(88, SOURCE_SUBTEST, SOURCE_VERSION)])),
      ),
      http.get(`${API}/scoring-rules/88/option-scores`, () =>
        HttpResponse.json(
          ok([
            { id: 1, reglaCalificacionId: 88, opcionId: 7001, dimensionResultadoId: 101, puntaje: 5, peso: 1, activa: true },
            { id: 2, reglaCalificacionId: 88, opcionId: 7002, dimensionResultadoId: 101, puntaje: 9, peso: 1, activa: true },
          ]),
        ),
      ),
      http.get(`${API}/test-versions/${SOURCE_VERSION}/dimensions`, () =>
        HttpResponse.json(ok([dimensionWire(101, SOURCE_VERSION, SOURCE_SUBTEST)])),
      ),
      http.post(`${API}/test-versions/10/dimensions`, () => HttpResponse.json(ok(dimensionWire(801, 10, 21)))),
      http.post(`${API}/subtests/21/scoring-rules`, () => HttpResponse.json(ok(ruleWire(500, 21, 10)))),
      http.get(`${API}/scoring-rules/500/option-scores`, () => HttpResponse.json(ok([]))),
      http.put(`${API}/scoring-rules/500/option-scores`, async ({ request }) => {
        const body = (await request.json()) as { rows: Array<Record<string, unknown>> };
        puts.push(...body.rows);
        return HttpResponse.json(ok([]));
      }),
      http.get(`${API}/test-versions/${SOURCE_VERSION}/baremos`, () => HttpResponse.json(ok([]))),
    );

    const { unmount, queryClient } = await renderAndImport();
    // Renombrado en el borrador, antes del primer guardado: A→C, B→A (y el código del ítem).
    const imported = useBuilderStore.getState().document!.subtests.at(-1)!;
    const item = imported.items[0]!;
    const [optionA, optionB] = item.options;
    const dispatch = useBuilderStore.getState().dispatch;
    dispatch({ type: "UPDATE_OPTION", subtestDraftId: imported.draftId, itemDraftId: item.draftId, optionDraftId: optionA!.draftId, patch: { code: "C" } });
    dispatch({ type: "UPDATE_OPTION", subtestDraftId: imported.draftId, itemDraftId: item.draftId, optionDraftId: optionB!.draftId, patch: { code: "A" } });
    dispatch({ type: "UPDATE_ITEM", subtestDraftId: imported.draftId, itemDraftId: item.draftId, patch: { code: "IT-NEW" } });

    fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));

    await waitFor(() => expect(puts).toHaveLength(2));
    // La opción que era A (ahora C, id 41) recibe los 5 puntos de A; la que era B (ahora A, id 42), los 9.
    expect(puts).toEqual([
      expect.objectContaining({ optionId: 41, dimensionId: 801, score: 5 }),
      expect.objectContaining({ optionId: 42, dimensionId: 801, score: 9 }),
    ]);
    // Copia completa: se retira el pendiente y no queda copia por reintentar.
    await waitFor(() => expect(useBuilderStore.getState().pendingScaleCopies).toEqual([]));
    expect(screen.queryByRole("button", { name: "Reintentar copia de escalas" })).not.toBeInTheDocument();
    expect(screen.queryByText("La copia de escalas no se completó")).not.toBeInTheDocument();

    unmount();
    queryClient.clear();
  });

  it("R4: eliminar una opción, fallar el guardado, deshacer y guardar de nuevo copia la fila de esa opción", async () => {
    const copySpy = vi
      .spyOn(copyModule, "copySubtestScaleConfiguration")
      .mockResolvedValue(NETWORK_COMPLETE);

    const { unmount, queryClient } = await renderAndImport();
    const imported = useBuilderStore.getState().document!.subtests.at(-1)!;
    const item = imported.items[0]!;
    act(() => {
      useBuilderStore.getState().dispatch({
        type: "DELETE_OPTION",
        subtestDraftId: imported.draftId,
        itemDraftId: item.draftId,
        optionDraftId: item.options[1]!.draftId,
      });
    });

    // El guardado falla antes de escribir: la marca de eliminado NO se consolida.
    backend.failNextConfiguration = true;
    fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));
    await waitFor(() => expect(backend.configurationCalls).toBe(1));
    await waitFor(() => expect(screen.getByRole("button", { name: "Guardar borrador" })).toBeEnabled());
    expect(copySpy).not.toHaveBeenCalled();
    expect(useBuilderStore.getState().pendingScaleCopies[0]!.optionMap.every((option) => !option.removed)).toBe(true);

    // El usuario deshace la eliminación y guarda: la opción B vuelve a copiarse.
    act(() => useBuilderStore.getState().undo());
    fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));

    await waitFor(() => expect(copySpy).toHaveBeenCalledTimes(1));
    const input = copySpy.mock.calls[0]![0];
    expect(input.optionMap.map((option) => [option.sourceOptionId, option.targetOptionId, option.removed])).toEqual([
      [7001, 41, false],
      [7002, 42, false],
    ]);

    unmount();
    queryClient.clear();
  });

  it("R4: una opción eliminada y guardada con éxito queda como omisión intencional (removed)", async () => {
    const copySpy = vi
      .spyOn(copyModule, "copySubtestScaleConfiguration")
      .mockResolvedValue(NETWORK_COMPLETE);

    const { unmount, queryClient } = await renderAndImport();
    const imported = useBuilderStore.getState().document!.subtests.at(-1)!;
    const item = imported.items[0]!;
    act(() => {
      useBuilderStore.getState().dispatch({
        type: "DELETE_OPTION",
        subtestDraftId: imported.draftId,
        itemDraftId: item.draftId,
        optionDraftId: item.options[1]!.draftId,
      });
    });
    fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));

    await waitFor(() => expect(copySpy).toHaveBeenCalledTimes(1));
    expect(copySpy.mock.calls[0]![0].optionMap.map((option) => [option.sourceOptionId, option.targetOptionId, option.removed])).toEqual([
      [7001, 41, false],
      [7002, null, true],
    ]);

    unmount();
    queryClient.clear();
  });

  it("H1: una copia incompleta no se retira, muestra el conflicto, impide aprobar y se completa al reintentar", async () => {
    const copySpy = vi
      .spyOn(copyModule, "copySubtestScaleConfiguration")
      .mockResolvedValueOnce(BLOCKED_BY_CONFLICT)
      .mockResolvedValue(NETWORK_COMPLETE);

    const { unmount, queryClient } = await renderAndImport();
    fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));

    const alert = (await screen.findByText("La copia de escalas no se completó")).closest('[role="alert"]')!;
    expect(alert).toHaveTextContent(
      "Copia de escalas incompleta en el subtest «Inventario»: La escala «EXT» existe inactiva en esta versión: actívala o cambia su código y reintenta la copia.",
    );
    // La validación avisa en el nodo del subtest y bloquea la aprobación.
    expect(screen.getAllByText("Falta completar la copia de escalas, matriz y baremos de este subtest.").length).toBeGreaterThan(0);
    expect(useBuilderStore.getState().pendingScaleCopies).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Reintentar copia de escalas" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Descartar copia pendiente" })).toBeVisible();

    const state = useBuilderStore.getState();
    const report = validateVersionDocument(state.document!, {
      pendingScaleCopySubtestDraftIds: [
        state.document!.subtests.find((entry) => entry.id === state.pendingScaleCopies[0]!.targetSubtestId)!.draftId,
      ],
    });
    expect(report.canApprove).toBe(false);
    expect(report.errors.map((problem) => problem.code)).toContain("PENDING_SCALE_COPY");

    fireEvent.click(screen.getByRole("button", { name: "Reintentar copia de escalas" }));

    await waitFor(() => expect(copySpy).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(useBuilderStore.getState().pendingScaleCopies).toEqual([]));
    await waitFor(() => expect(screen.queryByText("La copia de escalas no se completó")).not.toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Reintentar copia de escalas" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Descartar copia pendiente" })).not.toBeInTheDocument();

    unmount();
    queryClient.clear();
  });

  it("si la copia falla por red conserva el pendiente, muestra el error y permite reintentar", async () => {
    const copySpy = vi
      .spyOn(copyModule, "copySubtestScaleConfiguration")
      .mockRejectedValueOnce(new Error("Sin conexión con el servidor"))
      .mockResolvedValue(NETWORK_COMPLETE);

    const { unmount, queryClient } = await renderAndImport();
    fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));

    expect(
      await screen.findByText(
        "No se pudieron copiar las escalas del subtest «Inventario»: Sin conexión con el servidor.",
      ),
    ).toBeVisible();
    expect(useBuilderStore.getState().pendingScaleCopies).toHaveLength(1);

    fireEvent.click(await screen.findByRole("button", { name: "Reintentar copia de escalas" }));

    await waitFor(() => expect(copySpy).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(useBuilderStore.getState().pendingScaleCopies).toEqual([]));
    expect(screen.queryByRole("button", { name: "Reintentar copia de escalas" })).not.toBeInTheDocument();

    unmount();
    queryClient.clear();
  });

  it("H3: la copia incompleta sobrevive a recargar la página (autosave) y se reintenta con el mapa ya resuelto", async () => {
    const copySpy = vi
      .spyOn(copyModule, "copySubtestScaleConfiguration")
      .mockResolvedValueOnce(BLOCKED_BY_CONFLICT)
      .mockResolvedValue(NETWORK_COMPLETE);

    const first = await renderAndImport();
    fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));
    await screen.findByRole("button", { name: "Reintentar copia de escalas" });
    const persisted = JSON.parse(sessionStorage.getItem(getDraftStorageKey("u1", 10))!);
    expect(persisted.pendingScaleCopies[0]).toMatchObject({ targetSubtestId: 21, targetSubtestCode: "REUSED" });
    expect(persisted.pendingScaleCopies[0].optionMap.map((option: { targetOptionId: number }) => option.targetOptionId)).toEqual([41, 42]);
    first.unmount();
    first.queryClient.clear();

    // «Recarga»: el store en memoria se pierde, el sessionStorage no; el servidor ya tiene el subtest.
    useBuilderStore.getState().reset();
    const second = renderBuilder();
    await screen.findByRole("region", { name: "Editor de versión" });
    expect(useBuilderStore.getState().pendingScaleCopies).toHaveLength(1);
    fireEvent.click(await screen.findByRole("button", { name: "Reintentar copia de escalas" }));

    await waitFor(() => expect(copySpy).toHaveBeenCalledTimes(2));
    expect(copySpy.mock.calls[1]![0]).toMatchObject({ targetSubtestId: 21 });
    await waitFor(() => expect(useBuilderStore.getState().pendingScaleCopies).toEqual([]));
    expect(sessionStorage.getItem(getDraftStorageKey("u1", 10))).toBeNull();

    second.unmount();
    second.queryClient.clear();
  });

  it("«Descartar copia pendiente» pide confirmación y solo entonces retira el pendiente", async () => {
    vi.spyOn(copyModule, "copySubtestScaleConfiguration").mockResolvedValue(BLOCKED_BY_CONFLICT);

    const { unmount, queryClient } = await renderAndImport();
    fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));
    fireEvent.click(await screen.findByRole("button", { name: "Descartar copia pendiente" }));

    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Descartar copia pendiente")).toBeVisible();
    // Cancelar no descarta nada.
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(useBuilderStore.getState().pendingScaleCopies).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Descartar copia pendiente" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Descartar copia" }));

    await waitFor(() => expect(useBuilderStore.getState().pendingScaleCopies).toEqual([]));
    expect(screen.queryByRole("button", { name: "Reintentar copia de escalas" })).not.toBeInTheDocument();
    expect(sessionStorage.getItem(getDraftStorageKey("u1", 10))).toBeNull();

    unmount();
    queryClient.clear();
  });
});
