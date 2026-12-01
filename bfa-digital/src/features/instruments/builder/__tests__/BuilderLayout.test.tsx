import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider, createRootRoute, createRoute } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { useStaffAuth } from "../../../../store/staffAuth";
import { server } from "../../../../test/msw/server";
import { useBuilderStore } from "../../builderStore";
import * as adapters from "../../document/adapters";
import { createCleanDocument } from "../../document/__tests__/fixtures";
import { instrumentKeys } from "../../queries";
import { BuilderLayout, type BuilderInitialFocus } from "../BuilderLayout";

const API = "http://localhost:8080";

const ok = <T,>(data: T) => ({
  success: true,
  data,
  message: "OK",
  error: null,
  correlationId: "cid-test",
});

function renderBuilder(
  testId = 1,
  versionId = 10,
  initialFocus?: BuilderInitialFocus,
  options?: { staleTime?: number },
) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        ...(options?.staleTime !== undefined ? { staleTime: options.staleTime } : {}),
      },
    },
  });
  const rootRoute = createRootRoute();
  const builderRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: () => (
      <BuilderLayout testId={testId} versionId={versionId} initialFocus={initialFocus} />
    ),
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([builderRoute]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });

  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  }

  const rendered = render(
    <Wrapper>
      <RouterProvider router={router} />
    </Wrapper>,
  );

  return { ...rendered, queryClient };
}

function makeTestWire(id = 1) {
  return {
    id,
    codigoTest: "BFA-2026",
    nombreTest: "Batería Factorial",
    descripcion: "Desc",
    creadoPorId: "u1",
    estado: "ACTIVO",
    creadoEn: "2026-06-26T10:15:30.000Z",
  };
}

function makeVersionWire(id = 10, instructions = "Lea con atención") {
  return {
    id,
    testId: 1,
    estrategiaCalificacionId: 1,
    numeroVersion: "1.0",
    estado: "BORRADOR",
    instruccionesGenerales: instructions,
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

function makeSubtestWire(id: number, code: string, name: string, order: number) {
  return {
    id,
    versionTestId: 10,
    estrategiaCalificacionId: 1,
    codigoSubtest: code,
    nombreSubtest: name,
    descripcion: "Desc",
    instrucciones: "Inst",
    numeroOrden: order,
    tiempoLimiteSegundos: 600,
    permiteAleatorizarItems: true,
    permiteAleatorizarOpciones: false,
    esObligatorio: true,
    estado: "ACTIVO",
  };
}

function makeTemplateWire(subtestId: number, code: string, prompt = "¿Cuál figura continúa la serie?") {
  return {
    sourceSubtestId: subtestId,
    code,
    name: `Subtest ${code}`,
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
        sourceItemId: subtestId * 10 + 1,
        code: "IT-1",
        itemType: "SOLO_TEXTO",
        responseType: "OPCION_UNICA",
        prompt,
        instruction: "Elija",
        order: 1,
        baseScore: 1,
        timeLimitSeconds: null as number | null,
        required: true,
        confidential: true,
        estado: "ACTIVO",
        images: [],
        options: [
          {
            sourceOptionId: subtestId * 100 + 1,
            code: "A",
            text: "Opción A",
            order: 1,
            ordinalValue: 1,
            estado: "ACTIVO",
            images: [],
          },
          {
            sourceOptionId: subtestId * 100 + 2,
            code: "B",
            text: "Opción B",
            order: 2,
            ordinalValue: 2,
            estado: "ACTIVO",
            images: [],
          },
        ],
        answerKey: {
          sourceAnswerKeyId: subtestId * 100 + 50,
          sourceRuleId: 80,
          correctOptionSourceId: subtestId * 100 + 1,
          expectedText: null,
          expectedNumber: null,
          numericTolerance: null,
          score: 1,
          requiresManualReview: false,
        },
      },
    ],
  };
}

function makeRuleWire(id: number, subtestId: number) {
  return {
    id,
    versionTestId: 10,
    subtestId,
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
}

describe("BuilderLayout — ALTO 1, MEDIO 3, MEDIO 5", () => {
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
  });

  afterEach(() => {
    useBuilderStore.getState().reset();
    useStaffAuth.getState().clear();
    vi.restoreAllMocks();
  });

  it("ALTO 1: muestra pasos guardados y pendientes tras fallo 503 y Reintentar envía solo lo pendiente sin 409", async () => {
    let serverInstructions = "Lea con atención";
    let serverPrompt = "¿Cuál figura continúa la serie?";
    let patchCalls = 0;
    let configCalls = 0;

    server.use(
      http.get(`${API}/scoring/strategies`, () => HttpResponse.json(ok([]))),
      http.get(`${API}/tests`, () => HttpResponse.json(ok([makeTestWire(1)]))),
      http.get(`${API}/tests/1/versions`, () =>
        HttpResponse.json(ok([makeVersionWire(10, serverInstructions)])),
      ),
      http.get(`${API}/test-versions/10/subtests`, () =>
        HttpResponse.json(ok([makeSubtestWire(20, "MEM", "Memoria Visual", 1)])),
      ),
      http.get(`${API}/subtests/20/clone-template`, () =>
        HttpResponse.json(ok(makeTemplateWire(20, "MEM", serverPrompt))),
      ),
      http.get(`${API}/subtests/20/scoring-rules`, () =>
        HttpResponse.json(ok([makeRuleWire(80, 20)])),
      ),
      http.get(`${API}/test-versions/10/baremos`, () => HttpResponse.json(ok([]))),
      http.patch(`${API}/test-versions/10`, async ({ request }) => {
        patchCalls += 1;
        const body = (await request.json()) as { instructions?: string | null };
        serverInstructions = body.instructions ?? "";
        return HttpResponse.json(ok(makeVersionWire(10, serverInstructions)));
      }),
      http.post(`${API}/test-versions/10/configuration`, () => {
        configCalls += 1;
        if (configCalls === 1) {
          return HttpResponse.json({ success: false, message: "Backend 503" }, { status: 503 });
        }
        serverPrompt = "Enunciado corregido";
        return HttpResponse.json(ok([makeSubtestWire(20, "MEM", "Memoria Visual", 1)]));
      }),
    );

    const { unmount, queryClient } = renderBuilder();
    await screen.findByRole("region", { name: "Editor de versión" });

    // Editar metadatos + enunciado del ítem
    fireEvent.change(screen.getByLabelText(/Instrucciones generales/i), {
      target: { value: "Instrucción guardada en paso 1" },
    });
    fireEvent.click(screen.getByRole("button", { name: /IT-1/i }));
    fireEvent.change(await screen.findByLabelText("Enunciado"), {
      target: { value: "Enunciado corregido" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));

    expect(
      await screen.findByText(/Guardado parcial: se requiere reintentar lo pendiente/i),
    ).toBeVisible();
    expect(screen.getByText(/Metadatos de versión/i)).toBeVisible();
    expect(screen.getByText(/Subtests, ítems y opciones/i)).toBeVisible();
    expect(patchCalls).toBe(1);
    expect(configCalls).toBe(1);

    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByText("Versión guardada.")).toBeVisible();
    expect(patchCalls).toBe(1);
    expect(configCalls).toBe(2);

    unmount();
    queryClient.clear();
  });

  it("MEDIO 3: bloquea guardado por colisión de opción o clave vacía (ck_clave_tipo) mostrando el conflicto y enlace al nodo, pero permite guardar borrador incompleto persistible", async () => {
    const baseDoc = createCleanDocument({ baremos: [] });
    let loadCalls = 0;
    const saveSpy = vi.spyOn(adapters, "saveVersionDocument").mockResolvedValue({
      document: baseDoc,
      test: { id: 1, code: "BFA", name: "BFA", description: null, createdById: null, status: "ACTIVO", createdAt: "2026-06-26T10:00:00Z" },
      version: { id: 10, testId: 1, strategyId: 1, number: "1.0", status: "BORRADOR", instructions: null, timeLimitSeconds: 3600, randomizeSubtests: false, randomizeItems: true, approvedById: null, approvedAt: null, publishedAt: null, createdById: null, createdAt: "2026-06-26T10:00:00Z" },
      scoringRulesBySubtestId: {},
      activeScoringRuleCount: 1,
      hasActiveScoringRules: true,
    });
    vi.spyOn(adapters, "loadVersionDocument").mockImplementation(async () => {
      loadCalls += 1;
      return {
        document: baseDoc,
        test: { id: 1, code: "BFA", name: "BFA", description: null, createdById: null, status: "ACTIVO", createdAt: "2026-06-26T10:00:00Z" },
        version: { id: 10, testId: 1, strategyId: 1, number: "1.0", status: "BORRADOR", instructions: null, timeLimitSeconds: 3600, randomizeSubtests: false, randomizeItems: true, approvedById: null, approvedAt: null, publishedAt: null, createdById: null, createdAt: "2026-06-26T10:00:00Z" },
        scoringRulesBySubtestId: {},
        activeScoringRuleCount: 1,
        hasActiveScoringRules: true,
      };
    });

    server.use(
      http.get(`${API}/scoring/strategies`, () => HttpResponse.json(ok([]))),
      http.get(`${API}/test-versions/10/dimensions`, () => HttpResponse.json(ok([]))),
    );

    const { unmount, queryClient } = renderBuilder();
    await screen.findByRole("region", { name: "Editor de versión" });
    expect(loadCalls).toBe(1);

    // Navegar al ítem y renombrar opción B -> A
    fireEvent.click(screen.getByRole("button", { name: /IT-1/i }));
    const optionRows = document.querySelectorAll('[data-slot="option-row"]');
    const rowB = optionRows[1] as HTMLElement;
    fireEvent.change(within(rowB).getByLabelText("Código"), { target: { value: "A" } });

    expect(screen.getByRole("button", { name: "Guardar borrador" })).toBeDisabled();
    expect(
      screen.getByText(/No se puede guardar mientras existan conflictos de validación/i),
    ).toBeVisible();
    // ProblemsPanel ya no aparece en cada página; solo en «Revisión y publicación» tras verificar
    expect(screen.queryByRole("region", { name: "Problemas de la versión" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Revisión y publicación/i }));
    expect(screen.queryByRole("region", { name: "Problemas de la versión" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Verificar versión" }));
    const problemsPanel = await screen.findByRole("region", { name: "Problemas de la versión" });
    const conflictLink = within(problemsPanel).getAllByRole("button", {
      name: /Impide guardar · Código de opción duplicado: "A"/i,
    })[0]!;
    expect(conflictLink).toBeVisible();

    // Al pulsar el conflicto vuelve al ítem afectado
    fireEvent.click(conflictLink);
    const updatedRowB = document.querySelectorAll('[data-slot="option-row"]')[1] as HTMLElement;

    // Corregir código y borrar opción correcta -> viola ck_clave_tipo
    fireEvent.change(within(updatedRowB).getByLabelText("Código"), { target: { value: "B" } });
    const rowA = document.querySelectorAll('[data-slot="option-row"]')[0] as HTMLElement;
    fireEvent.click(within(rowA).getByRole("button", { name: "Eliminar opción" }));
    expect(screen.getByRole("button", { name: "Guardar borrador" })).toBeDisabled();

    // Reasignar revisión manual -> borrador válido para persistir (aunque solo tenga 1 opción)
    fireEvent.click(screen.getByLabelText("Requiere revisión manual"));
    const saveBtn = screen.getByRole("button", { name: "Guardar borrador" });
    expect(saveBtn).toBeEnabled();
    fireEvent.click(saveBtn);

    await waitFor(() => expect(saveSpy).toHaveBeenCalledTimes(1));

    unmount();
    queryClient.clear();
  });

  it("MEDIO 5: detecta permutaciones B18 en el editor, bloquea guardado directo y permite revertir solo el reordenamiento", async () => {
    const docWithTwoSubtests = createCleanDocument({ baremos: [] });
    docWithTwoSubtests.subtests.push({
      ...docWithTwoSubtests.subtests[0]!,
      id: 21,
      draftId: "sub-21",
      code: "ESP",
      name: "Espacial",
      order: 2,
      items: [],
    });

    vi.spyOn(adapters, "loadVersionDocument").mockResolvedValue({
      document: docWithTwoSubtests,
      test: { id: 1, code: "BFA", name: "BFA", description: null, createdById: null, status: "ACTIVO", createdAt: "2026-06-26T10:00:00Z" },
      version: { id: 10, testId: 1, strategyId: 1, number: "1.0", status: "BORRADOR", instructions: null, timeLimitSeconds: 3600, randomizeSubtests: false, randomizeItems: true, approvedById: null, approvedAt: null, publishedAt: null, createdById: null, createdAt: "2026-06-26T10:00:00Z" },
      scoringRulesBySubtestId: {},
      activeScoringRuleCount: 1,
      hasActiveScoringRules: true,
    });
    const saveSpy = vi.spyOn(adapters, "saveVersionDocument");
    server.use(http.get(`${API}/scoring/strategies`, () => HttpResponse.json(ok([]))));

    const { unmount, queryClient } = renderBuilder();
    await screen.findByRole("region", { name: "Editor de versión" });

    // Editar metadatos + permutar subtests
    fireEvent.change(screen.getByLabelText(/Instrucciones generales/i), {
      target: { value: "Instrucción que debe conservarse" },
    });
    const moveDownButtons = screen.getAllByRole("button", { name: "Mover subtest abajo" });
    fireEvent.click(moveDownButtons[0]!);

    expect(
      await screen.findByText(/Reordenamiento incompatible con guardado directo \(B18\)/i),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /Guardar en dos pasos seguros/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardar borrador" })).toBeDisabled();
    expect(saveSpy).not.toHaveBeenCalled();

    // Revertir solo el reordenamiento conserva la edición de instrucciones y habilita guardar
    fireEvent.click(screen.getByRole("button", { name: "Revertir solo el reordenamiento" }));
    expect(
      screen.queryByText(/Reordenamiento incompatible con guardado directo \(B18\)/i),
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Instrucciones generales/i)).toHaveValue(
      "Instrucción que debe conservarse",
    );
    expect(screen.getByRole("button", { name: "Guardar borrador" })).toBeEnabled();

    unmount();
    queryClient.clear();
  });

  it("F3-FIX-2 (Hallazgo 1): un intercambio de subtests no emite escrituras, solo ofrece revertir y tras revertir guarda el resto", async () => {
    let patchCalls = 0;
    let configCalls = 0;
    let serverInstructions = "Lea con atención";

    server.use(
      http.get(`${API}/scoring/strategies`, () => HttpResponse.json(ok([]))),
      http.get(`${API}/tests`, () => HttpResponse.json(ok([makeTestWire(1)]))),
      http.get(`${API}/tests/1/versions`, () =>
        HttpResponse.json(ok([makeVersionWire(10, serverInstructions)])),
      ),
      http.get(`${API}/test-versions/10/subtests`, () =>
        HttpResponse.json(
          ok([
            makeSubtestWire(20, "MEM", "Memoria Visual", 1),
            makeSubtestWire(21, "ESP", "Espacial", 2),
          ]),
        ),
      ),
      http.get(`${API}/subtests/20/clone-template`, () =>
        HttpResponse.json(ok(makeTemplateWire(20, "MEM"))),
      ),
      http.get(`${API}/subtests/21/clone-template`, () => {
        const tpl = makeTemplateWire(21, "ESP");
        tpl.items[0]!.answerKey!.sourceRuleId = 81;
        return HttpResponse.json(ok(tpl));
      }),
      http.get(`${API}/subtests/20/scoring-rules`, () =>
        HttpResponse.json(ok([makeRuleWire(80, 20)])),
      ),
      http.get(`${API}/subtests/21/scoring-rules`, () =>
        HttpResponse.json(ok([makeRuleWire(81, 21)])),
      ),
      http.get(`${API}/test-versions/10/baremos`, () => HttpResponse.json(ok([]))),
      http.patch(`${API}/test-versions/10`, async ({ request }) => {
        patchCalls += 1;
        const body = (await request.json()) as { instructions?: string | null };
        serverInstructions = body.instructions ?? "";
        return HttpResponse.json(ok(makeVersionWire(10, serverInstructions)));
      }),
      http.post(`${API}/test-versions/10/configuration`, () => {
        configCalls += 1;
        return HttpResponse.json(
          ok([
            makeSubtestWire(20, "MEM", "Memoria Visual", 1),
            makeSubtestWire(21, "ESP", "Espacial", 2),
          ]),
        );
      }),
    );

    const { unmount, queryClient } = renderBuilder();
    await screen.findByRole("region", { name: "Editor de versión" });

    fireEvent.change(screen.getByLabelText(/Instrucciones generales/i), {
      target: { value: "Instrucción editada sin reordenamiento" },
    });
    const moveDownButtons = screen.getAllByRole("button", { name: "Mover subtest abajo" });
    fireEvent.click(moveDownButtons[0]!);

    expect(
      await screen.findByText(/Reordenamiento incompatible con guardado directo \(B18\)/i),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /Guardar en dos pasos seguros/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardar borrador" })).toBeDisabled();
    expect(patchCalls).toBe(0);
    expect(configCalls).toBe(0);

    fireEvent.click(screen.getByRole("button", { name: "Revertir solo el reordenamiento" }));
    fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));

    expect(await screen.findByText("Versión guardada.")).toBeVisible();
    expect(patchCalls).toBe(1);
    expect(configCalls).toBe(0);
    expect(serverInstructions).toBe("Instrucción editada sin reordenamiento");

    unmount();
    queryClient.clear();
  });

  it("F3-FIX-3 (ALTO 1): tras 503 en baremos y 503 en recarga, Reintentar sobrevive a otro 503 de recarga y luego guarda el baremo sin VERSION_DOCUMENT_CHANGED", async () => {
    let serverInstructions = "Lea con atención";
    let serverPrompt = "¿Cuál figura continúa la serie?";
    let patchCalls = 0;
    let configCalls = 0;
    let baremoCalls = 0;
    let baremoCreated = false;
    let failReload = false;

    server.use(
      http.get(`${API}/scoring/strategies`, () => HttpResponse.json(ok([]))),
      http.get(`${API}/tests`, () => HttpResponse.json(ok([makeTestWire(1)]))),
      http.get(`${API}/tests/1/versions`, () =>
        HttpResponse.json(ok([makeVersionWire(10, serverInstructions)])),
      ),
      http.get(`${API}/test-versions/10/subtests`, () => {
        if (failReload) {
          return HttpResponse.json({ success: false, message: "Recarga 503" }, { status: 503 });
        }
        return HttpResponse.json(ok([makeSubtestWire(20, "MEM", "Memoria Visual", 1)]));
      }),
      http.get(`${API}/subtests/20/clone-template`, () =>
        HttpResponse.json(ok(makeTemplateWire(20, "MEM", serverPrompt))),
      ),
      http.get(`${API}/subtests/20/scoring-rules`, () =>
        HttpResponse.json(ok([makeRuleWire(80, 20)])),
      ),
      http.get(`${API}/test-versions/10/baremos`, () =>
        HttpResponse.json(
          ok(
            baremoCreated
              ? [
                  {
                    id: 90,
                    versionTestId: 10,
                    dimensionResultadoId: null,
                    codigoBaremo: "BAR-TOT",
                    nombre: "Baremo total",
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
                    creadoEn: "2026-06-26T10:40:00.000Z",
                    aprobadoPorId: null,
                    aprobadoEn: null,
                  },
                ]
              : [],
          ),
        ),
      ),
      http.get(`${API}/baremos/90/ranges`, () => HttpResponse.json(ok([]))),
      http.patch(`${API}/test-versions/10`, async ({ request }) => {
        patchCalls += 1;
        const body = (await request.json()) as { instructions?: string | null };
        serverInstructions = body.instructions ?? "";
        return HttpResponse.json(ok(makeVersionWire(10, serverInstructions)));
      }),
      http.post(`${API}/test-versions/10/configuration`, () => {
        configCalls += 1;
        serverPrompt = "Enunciado guardado";
        return HttpResponse.json(ok([makeSubtestWire(20, "MEM", "Memoria Visual", 1)]));
      }),
      http.post(`${API}/baremos`, () => {
        baremoCalls += 1;
        if (baremoCalls === 1) {
          failReload = true;
          return HttpResponse.json({ success: false, message: "Baremo 503" }, { status: 503 });
        }
        baremoCreated = true;
        return HttpResponse.json(
          ok({
            id: 90,
            versionTestId: 10,
            dimensionResultadoId: null,
            codigoBaremo: "BAR-TOT",
            nombre: "Baremo total",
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
            creadoEn: "2026-06-26T10:40:00.000Z",
            aprobadoPorId: null,
            aprobadoEn: null,
          }),
        );
      }),
    );

    const { unmount, queryClient } = renderBuilder();
    await screen.findByRole("region", { name: "Editor de versión" });

    // Editar metadatos, ítem y baremo
    fireEvent.change(screen.getByLabelText(/Instrucciones generales/i), {
      target: { value: "Instrucción guardada" },
    });
    fireEvent.click(screen.getByRole("button", { name: /IT-1/i }));
    fireEvent.change(await screen.findByLabelText("Enunciado"), {
      target: { value: "Enunciado guardado" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Baremos/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Crear primer baremo/i }));
    fireEvent.change(await screen.findByLabelText(/^Código/i), { target: { value: "BAR-TOT" } });
    fireEvent.change(screen.getByLabelText(/^Nombre/i), { target: { value: "Baremo total" } });

    fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));

    expect(
      await screen.findByText(/Guardado parcial: se requiere reintentar lo pendiente/i),
    ).toBeVisible();
    expect(screen.getByText(/Reconciliación pendiente:/i)).toBeVisible();
    expect(patchCalls).toBe(1);
    expect(configCalls).toBe(1);
    expect(baremoCalls).toBe(1);

    // Primer Reintentar sincronización mientras la recarga sigue devolviendo 503
    fireEvent.click(screen.getByRole("button", { name: "Reintentar sincronización" }));
    expect(
      await screen.findByText(/No se pudo recargar el estado del servidor para reconciliar/i),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Reintentar sincronización" })).toBeEnabled();
    expect(baremoCalls).toBe(1);

    // Recuperar conexión y pulsar Reintentar sincronización: completa baremos sin VERSION_DOCUMENT_CHANGED
    failReload = false;
    fireEvent.click(screen.getByRole("button", { name: "Reintentar sincronización" }));

    expect(await screen.findByText("Versión guardada.")).toBeVisible();
    expect(screen.queryByText(/configuración del servidor cambió/i)).not.toBeInTheDocument();
    expect(patchCalls).toBe(1);
    expect(configCalls).toBe(1);
    expect(baremoCalls).toBe(2);

    unmount();
    queryClient.clear();
  });

  it("F3-FIX-4 (UI ALTO baremo): baremo creado en servidor + 503 + recarga 503 → Reintentar sincronización adopta sin 409 ni duplicar POST /baremos", async () => {
    let baremoCalls = 0;
    let persistedBaremo: Record<string, unknown> | null = null;
    let failReload = false;

    server.use(
      http.get(`${API}/scoring/strategies`, () => HttpResponse.json(ok([]))),
      http.get(`${API}/tests`, () => HttpResponse.json(ok([makeTestWire(1)]))),
      http.get(`${API}/tests/1/versions`, () =>
        HttpResponse.json(ok([makeVersionWire(10, "Lea con atención")])),
      ),
      http.get(`${API}/test-versions/10/subtests`, () => {
        if (failReload) {
          return HttpResponse.json({ success: false, message: "Recarga 503" }, { status: 503 });
        }
        return HttpResponse.json(ok([makeSubtestWire(20, "MEM", "Memoria Visual", 1)]));
      }),
      http.get(`${API}/subtests/20/clone-template`, () =>
        HttpResponse.json(ok(makeTemplateWire(20, "MEM"))),
      ),
      http.get(`${API}/subtests/20/scoring-rules`, () =>
        HttpResponse.json(ok([makeRuleWire(80, 20)])),
      ),
      http.get(`${API}/test-versions/10/baremos`, () =>
        HttpResponse.json(ok(persistedBaremo ? [persistedBaremo] : [])),
      ),
      http.get(`${API}/baremos/90/ranges`, () => HttpResponse.json(ok([]))),
      http.post(`${API}/baremos`, async ({ request }) => {
        baremoCalls += 1;
        const body = (await request.json()) as {
          code: string;
          name: string;
          description?: string | null;
          normativeGroup?: string | null;
        };
        persistedBaremo = {
          id: 90,
          versionTestId: 10,
          dimensionResultadoId: null,
          codigoBaremo: body.code,
          nombre: body.name,
          descripcion: body.description ?? null,
          grupoNormativo: body.normativeGroup ?? null,
          criterioEdadMinima: null,
          criterioEdadMaxima: null,
          criterioSexoId: null,
          criterioCarreraId: null,
          vigenteDesde: null,
          vigenteHasta: null,
          estado: "BORRADOR",
          creadoPorId: "u1",
          creadoEn: "2026-06-26T10:40:00.000Z",
          aprobadoPorId: null,
          aprobadoEn: null,
        };
        failReload = true;
        return HttpResponse.json({ success: false, message: "503 tras crear baremo" }, { status: 503 });
      }),
    );

    const { unmount, queryClient } = renderBuilder();
    await screen.findByRole("region", { name: "Editor de versión" });

    fireEvent.click(screen.getByRole("button", { name: /^Baremos/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Crear primer baremo/i }));
    fireEvent.change(await screen.findByLabelText(/^Código/i), { target: { value: "BAR-TOT" } });
    fireEvent.change(screen.getByLabelText(/^Nombre/i), { target: { value: "Baremo total" } });

    fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));

    expect(await screen.findByText(/Reconciliación pendiente:/i)).toBeVisible();
    const retryBtn = screen.getByRole("button", { name: "Reintentar sincronización" });
    expect(retryBtn).toBeEnabled();
    expect(baremoCalls).toBe(1);

    failReload = false;
    fireEvent.click(retryBtn);

    expect(await screen.findByText("Versión guardada.")).toBeVisible();
    expect(screen.queryByText(/configuración del servidor cambió/i)).not.toBeInTheDocument();
    expect(baremoCalls).toBe(1);

    unmount();
    queryClient.clear();
  });

  it("F3-FIX-4 (UI ALTO configuración): configuración aplicada en servidor + 503 + recarga 503 → Reintentar sincronización adopta sin duplicar POST /configuration", async () => {
    let configCalls = 0;
    let serverPrompt = "¿Cuál figura continúa la serie?";
    let failReload = false;

    server.use(
      http.get(`${API}/scoring/strategies`, () => HttpResponse.json(ok([]))),
      http.get(`${API}/tests`, () => HttpResponse.json(ok([makeTestWire(1)]))),
      http.get(`${API}/tests/1/versions`, () =>
        HttpResponse.json(ok([makeVersionWire(10, "Lea con atención")])),
      ),
      http.get(`${API}/test-versions/10/subtests`, () => {
        if (failReload) {
          return HttpResponse.json({ success: false, message: "Recarga 503" }, { status: 503 });
        }
        return HttpResponse.json(ok([makeSubtestWire(20, "MEM", "Memoria Visual", 1)]));
      }),
      http.get(`${API}/subtests/20/clone-template`, () =>
        HttpResponse.json(ok(makeTemplateWire(20, "MEM", serverPrompt))),
      ),
      http.get(`${API}/subtests/20/scoring-rules`, () =>
        HttpResponse.json(ok([makeRuleWire(80, 20)])),
      ),
      http.get(`${API}/test-versions/10/baremos`, () => HttpResponse.json(ok([]))),
      http.post(`${API}/test-versions/10/configuration`, () => {
        configCalls += 1;
        serverPrompt = "Enunciado aplicado antes del 503";
        failReload = true;
        return HttpResponse.json({ success: false, message: "503 tras config" }, { status: 503 });
      }),
    );

    const { unmount, queryClient } = renderBuilder();
    await screen.findByRole("region", { name: "Editor de versión" });

    fireEvent.click(screen.getByRole("button", { name: /IT-1/i }));
    fireEvent.change(await screen.findByLabelText("Enunciado"), {
      target: { value: "Enunciado aplicado antes del 503" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));

    expect(await screen.findByText(/Reconciliación pendiente:/i)).toBeVisible();
    const retryBtn = screen.getByRole("button", { name: "Reintentar sincronización" });
    expect(retryBtn).toBeEnabled();
    expect(configCalls).toBe(1);

    failReload = false;
    fireEvent.click(retryBtn);

    expect(await screen.findByText("Versión guardada.")).toBeVisible();
    expect(screen.queryByText(/configuración del servidor cambió/i)).not.toBeInTheDocument();
    expect(configCalls).toBe(1);

    unmount();
    queryClient.clear();
  });

  it("F3-FIX-4 (UI Conflicto real): muestra nodos en conflicto (409) y preserva los nodos sin conflicto en el borrador", async () => {
    let serverPrompt = "¿Cuál figura continúa la serie?";

    server.use(
      http.get(`${API}/scoring/strategies`, () => HttpResponse.json(ok([]))),
      http.get(`${API}/tests`, () => HttpResponse.json(ok([makeTestWire(1)]))),
      http.get(`${API}/tests/1/versions`, () =>
        HttpResponse.json(ok([makeVersionWire(10, "Lea con atención")])),
      ),
      http.get(`${API}/test-versions/10/subtests`, () =>
        HttpResponse.json(ok([makeSubtestWire(20, "MEM", "Memoria Visual", 1)])),
      ),
      http.get(`${API}/subtests/20/clone-template`, () =>
        HttpResponse.json(ok(makeTemplateWire(20, "MEM", serverPrompt))),
      ),
      http.get(`${API}/subtests/20/scoring-rules`, () =>
        HttpResponse.json(ok([makeRuleWire(80, 20)])),
      ),
      http.get(`${API}/test-versions/10/baremos`, () => HttpResponse.json(ok([]))),
    );

    const { unmount, queryClient } = renderBuilder();
    await screen.findByRole("region", { name: "Editor de versión" });

    fireEvent.change(screen.getByLabelText(/Instrucciones generales/i), {
      target: { value: "Instrucción local preservada" },
    });
    fireEvent.click(screen.getByRole("button", { name: /IT-1/i }));
    fireEvent.change(await screen.findByLabelText("Enunciado"), {
      target: { value: "Enunciado local conflictivo" },
    });

    serverPrompt = "Cambio concurrente en el servidor";
    fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));

    expect(
      await screen.findByText(/Conflicto con cambios externos en el servidor \(409\)/i),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: /Ítem IT-1/i })).toBeVisible();
    // Nodo sin conflicto sigue intacto en el store
    expect(useBuilderStore.getState().document?.version.instructions).toBe(
      "Instrucción local preservada",
    );

    unmount();
    queryClient.clear();
  });

  it("F3-FIX-4 (Test 4 - MEDIO UI): todo guardado y fallan las dos recargas finales → al reabrir, «Reintentar sincronización» está visible y funciona, y «Guardar borrador» no queda bloqueado", async () => {
    let serverInstructions = "Lea con atención";
    let failReloads = false;
    let patchCalls = 0;

    server.use(
      http.get(`${API}/scoring/strategies`, () => HttpResponse.json(ok([]))),
      http.get(`${API}/tests`, () => HttpResponse.json(ok([makeTestWire(1)]))),
      http.get(`${API}/tests/1/versions`, () =>
        HttpResponse.json(ok([makeVersionWire(10, serverInstructions)])),
      ),
      http.get(`${API}/test-versions/10/subtests`, () => {
        if (failReloads) {
          return HttpResponse.json({ success: false, message: "Recarga final 503" }, { status: 503 });
        }
        return HttpResponse.json(ok([makeSubtestWire(20, "MEM", "Memoria Visual", 1)]));
      }),
      http.get(`${API}/subtests/20/clone-template`, () =>
        HttpResponse.json(ok(makeTemplateWire(20, "MEM"))),
      ),
      http.get(`${API}/subtests/20/scoring-rules`, () =>
        HttpResponse.json(ok([makeRuleWire(80, 20)])),
      ),
      http.get(`${API}/test-versions/10/baremos`, () => HttpResponse.json(ok([]))),
      http.patch(`${API}/test-versions/10`, async ({ request }) => {
        patchCalls += 1;
        const body = (await request.json()) as { instructions?: string | null };
        serverInstructions = body.instructions ?? "";
        failReloads = true;
        return HttpResponse.json(ok(makeVersionWire(10, serverInstructions)));
      }),
    );

    const firstMount = renderBuilder();
    await screen.findByRole("region", { name: "Editor de versión" });

    fireEvent.change(screen.getByLabelText(/Instrucciones generales/i), {
      target: { value: "Instrucción guardada antes de perder recargas" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));

    expect(
      await screen.findByRole("button", { name: "Reintentar sincronización" }),
    ).toBeEnabled();
    expect(patchCalls).toBe(1);

    // Cerrar el editor (unmount + reset) y reabrir con red recuperada
    firstMount.unmount();
    firstMount.queryClient.clear();
    useBuilderStore.getState().reset();
    failReloads = false;

    const reopened = renderBuilder();
    await screen.findByRole("region", { name: "Editor de versión" });

    // Aunque no haya cambios locales sucios, Reintentar sincronización está visible y habilitado,
    // y Guardar borrador NO queda bloqueado.
    expect(screen.getByText(/Reconciliación pendiente:/i)).toBeVisible();
    const retryAfterReopen = screen.getByRole("button", { name: "Reintentar sincronización" });
    expect(retryAfterReopen).toBeEnabled();
    expect(screen.getByRole("button", { name: "Guardar borrador" })).toBeEnabled();

    fireEvent.click(retryAfterReopen);

    expect(await screen.findByText("Versión guardada.")).toBeVisible();
    expect(patchCalls).toBe(1);
    expect(useBuilderStore.getState().reconciliationPending).toBe(false);
    expect(screen.queryByRole("button", { name: "Reintentar sincronización" })).not.toBeInTheDocument();

    reopened.unmount();
    reopened.queryClient.clear();
  });

  it("F3-FIX-5 (UI Hallazgo 3): editar baremo tras 503 de creación y recarga 503 reintenta con PATCH sin 409", async () => {
    let baremoPostCalls = 0;
    let baremoPatchCalls = 0;
    let persistedBaremo: Record<string, unknown> | null = null;
    let persistedNombre: string | null = null;
    let failReload = false;

    server.use(
      http.get(`${API}/scoring/strategies`, () => HttpResponse.json(ok([]))),
      http.get(`${API}/tests`, () => HttpResponse.json(ok([makeTestWire(1)]))),
      http.get(`${API}/tests/1/versions`, () =>
        HttpResponse.json(ok([makeVersionWire(10, "Lea con atención")])),
      ),
      http.get(`${API}/test-versions/10/subtests`, () => {
        if (failReload) {
          return HttpResponse.json({ success: false, message: "Recarga 503" }, { status: 503 });
        }
        return HttpResponse.json(ok([makeSubtestWire(20, "MEM", "Memoria Visual", 1)]));
      }),
      http.get(`${API}/subtests/20/clone-template`, () =>
        HttpResponse.json(ok(makeTemplateWire(20, "MEM"))),
      ),
      http.get(`${API}/subtests/20/scoring-rules`, () =>
        HttpResponse.json(ok([makeRuleWire(80, 20)])),
      ),
      http.get(`${API}/test-versions/10/baremos`, () =>
        HttpResponse.json(ok(persistedBaremo ? [persistedBaremo] : [])),
      ),
      http.get(`${API}/baremos/90/ranges`, () => HttpResponse.json(ok([]))),
      http.post(`${API}/baremos`, async ({ request }) => {
        baremoPostCalls += 1;
        const body = (await request.json()) as {
          code: string;
          name: string;
          description?: string | null;
          normativeGroup?: string | null;
        };
        persistedBaremo = {
          id: 90,
          versionTestId: 10,
          dimensionResultadoId: null,
          codigoBaremo: body.code,
          nombre: body.name,
          descripcion: body.description ?? null,
          grupoNormativo: body.normativeGroup ?? null,
          criterioEdadMinima: null,
          criterioEdadMaxima: null,
          criterioSexoId: null,
          criterioCarreraId: null,
          vigenteDesde: null,
          vigenteHasta: null,
          estado: "BORRADOR",
          creadoPorId: "u1",
          creadoEn: "2026-06-26T10:40:00.000Z",
          aprobadoPorId: null,
          aprobadoEn: null,
        };
        persistedNombre = body.name;
        failReload = true;
        return HttpResponse.json({ success: false, message: "503 tras crear baremo" }, { status: 503 });
      }),
      http.patch(`${API}/baremos/90`, async ({ request }) => {
        baremoPatchCalls += 1;
        const body = (await request.json()) as { code: string; name: string };
        persistedBaremo = {
          ...persistedBaremo!,
          codigoBaremo: body.code,
          nombre: body.name,
        };
        persistedNombre = body.name;
        return HttpResponse.json(ok(persistedBaremo));
      }),
    );

    const { unmount, queryClient } = renderBuilder();
    await screen.findByRole("region", { name: "Editor de versión" });

    fireEvent.click(screen.getByRole("button", { name: /^Baremos/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Crear primer baremo/i }));
    fireEvent.change(await screen.findByLabelText(/^Código/i), { target: { value: "BAR-TOT" } });
    fireEvent.change(screen.getByLabelText(/^Nombre/i), { target: { value: "Baremo enviado" } });

    fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));

    expect(await screen.findByText(/Reconciliación pendiente:/i)).toBeVisible();
    expect(baremoPostCalls).toBe(1);

    // Usuario edita el nombre antes de pulsar Reintentar sincronización
    fireEvent.change(screen.getByLabelText(/^Nombre/i), { target: { value: "Baremo editado" } });

    failReload = false;
    fireEvent.click(screen.getByRole("button", { name: "Reintentar sincronización" }));

    expect(await screen.findByText("Versión guardada.")).toBeVisible();
    expect(screen.queryByText(/configuración del servidor cambió/i)).not.toBeInTheDocument();
    expect(baremoPostCalls).toBe(1);
    expect(baremoPatchCalls).toBe(1);
    expect(persistedNombre).toBe("Baremo editado");

    unmount();
    queryClient.clear();
  });

  it("F3-FIX-7b (UI UNCERTAIN_IMAGE_OPERATION): muestra explicación en español y botones «Conservar la imagen del servidor» y «Aplicar mi cambio» con ambas resoluciones funcionales", async () => {
    let failReload = false;
    let deleteCalls = 0;
    let serverImage: {
      sourceImageId: number;
      resourceId: number;
      order: number;
      altText: string;
      storagePath: string;
      role: string;
    } | null = null;

    server.use(
      http.get(`${API}/scoring/strategies`, () => HttpResponse.json(ok([]))),
      http.get(`${API}/tests`, () => HttpResponse.json(ok([makeTestWire(1)]))),
      http.get(`${API}/tests/1/versions`, () =>
        HttpResponse.json(ok([makeVersionWire(10, "Lea con atención")])),
      ),
      http.get(`${API}/test-versions/10/subtests`, () => {
        if (failReload) {
          return HttpResponse.json({ success: false, message: "Recarga 503" }, { status: 503 });
        }
        return HttpResponse.json(ok([makeSubtestWire(20, "MEM", "Memoria Visual", 1)]));
      }),
      http.get(`${API}/subtests/20/clone-template`, () => {
        const tpl = makeTemplateWire(20, "MEM");
        (tpl.items[0] as { images: unknown[] }).images = serverImage ? [serverImage] : [];
        return HttpResponse.json(ok(tpl));
      }),
      http.get(`${API}/subtests/20/scoring-rules`, () =>
        HttpResponse.json(ok([makeRuleWire(80, 20)])),
      ),
      http.get(`${API}/test-versions/10/baremos`, () => HttpResponse.json(ok([]))),
      http.post(`${API}/items/201/images`, () => {
        serverImage = {
          sourceImageId: 88,
          resourceId: 905,
          order: 1,
          altText: "",
          storagePath: "test-config/items/201/550e8400-e29b-41d4-a716-446655440000-estimulo.png",
          role: "ENUNCIADO",
        };
        failReload = true;
        return HttpResponse.json({ success: false, message: "503 tras POST" }, { status: 503 });
      }),
      http.delete(`${API}/items/images/88`, () => {
        deleteCalls += 1;
        serverImage = null;
        return HttpResponse.json(ok(null));
      }),
      http.get(`${API}/items/images/resources/905`, () =>
        new HttpResponse(new Blob(["img"], { type: "image/png" }), {
          status: 200,
          headers: { "Content-Type": "image/png" },
        }),
      ),
    );

    const { unmount, queryClient } = renderBuilder();
    await screen.findByRole("region", { name: "Editor de versión" });

    fireEvent.click(screen.getByRole("button", { name: /IT-1/i }));
    const itemImagesHeading = await screen.findByRole("heading", { name: "Imágenes de estímulo" });
    const itemImagesSection = itemImagesHeading.closest("section")!;
    const fileInput = within(itemImagesSection).getByLabelText("Seleccionar archivo de imagen");
    const file = new File(["bytes"], "estimulo.png", { type: "image/png" });
    fireEvent.change(fileInput, { target: { files: [file] } });

    fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));
    expect(await screen.findByText(/Reconciliación pendiente:/i)).toBeVisible();

    // Quitar la imagen localmente antes de reintentar
    fireEvent.click(within(itemImagesSection).getByRole("button", { name: "Eliminar imagen" }));
    failReload = false;
    fireEvent.click(screen.getByRole("button", { name: "Reintentar sincronización" }));

    expect(
      await screen.findByText(/No se pudo confirmar si la operación anterior sobre esta imagen se aplicó en el servidor/i),
    ).toBeVisible();
    const keepServerBtn = screen.getByRole("button", { name: "Conservar la imagen del servidor" });
    const applyMineBtn = screen.getByRole("button", { name: "Aplicar mi cambio" });
    expect(keepServerBtn).toBeVisible();
    expect(applyMineBtn).toBeVisible();
    expect(deleteCalls).toBe(0);

    // Flujo 1: «Aplicar mi cambio» borra la imagen en el servidor al guardar
    fireEvent.click(applyMineBtn);
    expect(
      screen.queryByRole("button", { name: "Aplicar mi cambio" }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));
    expect(await screen.findByText("Versión guardada.")).toBeVisible();
    expect(deleteCalls).toBe(1);

    // Flujo 2: «Conservar la imagen del servidor» descarta la intención sin borrar
    serverImage = null;
    const itemImagesSection2 = (
      await screen.findByRole("heading", { name: "Imágenes de estímulo" })
    ).closest("section")!;
    fireEvent.change(within(itemImagesSection2).getByLabelText("Seleccionar archivo de imagen"), {
      target: { files: [new File(["bytes"], "estimulo.png", { type: "image/png" })] },
    });
    fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));
    expect(await screen.findByText(/Reconciliación pendiente:/i)).toBeVisible();

    fireEvent.click(within(itemImagesSection2).getByRole("button", { name: "Eliminar imagen" }));
    failReload = false;
    fireEvent.click(screen.getByRole("button", { name: "Reintentar sincronización" }));

    const keepBtn2 = await screen.findByRole("button", { name: "Conservar la imagen del servidor" });
    fireEvent.click(keepBtn2);
    expect(
      screen.queryByRole("button", { name: "Conservar la imagen del servidor" }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Reintentar sincronización" }));
    expect(await screen.findByText("Versión guardada.")).toBeVisible();
    expect(deleteCalls).toBe(1);
    expect(useBuilderStore.getState().document?.subtests[0]?.items[0]?.images).toHaveLength(1);

    unmount();
    queryClient.clear();
  });

  it("F3-FIX-8 (ALTO 2 UI): adjuntar otra imagen tras conflicto UNCERTAIN_IMAGE_OPERATION y pulsar «Conservar la imagen del servidor» marca obsoleto, pide resincronizar y conserva el File nuevo", async () => {
    let failReload = false;
    let putCalls = 0;
    let uploadedBody = "";
    let serverImage: {
      sourceImageId: number;
      resourceId: number;
      order: number;
      altText: string;
      storagePath: string;
      role: string;
    } | null = null;

    server.use(
      http.get(`${API}/scoring/strategies`, () => HttpResponse.json(ok([]))),
      http.get(`${API}/tests`, () => HttpResponse.json(ok([makeTestWire(1)]))),
      http.get(`${API}/tests/1/versions`, () =>
        HttpResponse.json(ok([makeVersionWire(10, "Lea con atención")])),
      ),
      http.get(`${API}/test-versions/10/subtests`, () => {
        if (failReload) {
          return HttpResponse.json({ success: false, message: "Recarga 503" }, { status: 503 });
        }
        return HttpResponse.json(ok([makeSubtestWire(20, "MEM", "Memoria Visual", 1)]));
      }),
      http.get(`${API}/subtests/20/clone-template`, () => {
        const tpl = makeTemplateWire(20, "MEM");
        (tpl.items[0] as { images: unknown[] }).images = serverImage ? [serverImage] : [];
        return HttpResponse.json(ok(tpl));
      }),
      http.get(`${API}/subtests/20/scoring-rules`, () =>
        HttpResponse.json(ok([makeRuleWire(80, 20)])),
      ),
      http.get(`${API}/test-versions/10/baremos`, () => HttpResponse.json(ok([]))),
      http.post(`${API}/items/201/images`, () => {
        serverImage = {
          sourceImageId: 88,
          resourceId: 905,
          order: 1,
          altText: "",
          storagePath: "test-config/items/201/550e8400-e29b-41d4-a716-446655440000-vieja.png",
          role: "ENUNCIADO",
        };
        failReload = true;
        return HttpResponse.json({ success: false, message: "503 tras POST" }, { status: 503 });
      }),
      http.put(`${API}/items/201/images/by-order/1`, async ({ request }) => {
        putCalls += 1;
        uploadedBody = await request.text();
        serverImage = {
          sourceImageId: 88,
          resourceId: 995,
          order: 1,
          altText: "",
          storagePath: "test-config/items/201/550e8400-e29b-41d4-a716-446655440001-nueva.png",
          role: "ENUNCIADO",
        };
        return HttpResponse.json(
          ok({
            imageLinkId: 88,
            resourceId: 995,
            storagePath: serverImage.storagePath,
            filename: "nueva.png",
            mimeType: "image/png",
            sizeBytes: 9,
            hash: "h-new",
            order: 1,
            altText: "",
            role: "ENUNCIADO",
          }),
        );
      }),
      http.get(`${API}/items/images/resources/905`, () =>
        new HttpResponse(new Blob(["old"], { type: "image/png" }), {
          status: 200,
          headers: { "Content-Type": "image/png" },
        }),
      ),
      http.get(`${API}/items/images/resources/995`, () =>
        new HttpResponse(new Blob(["new"], { type: "image/png" }), {
          status: 200,
          headers: { "Content-Type": "image/png" },
        }),
      ),
    );

    const { unmount, queryClient } = renderBuilder();
    await screen.findByRole("region", { name: "Editor de versión" });

    fireEvent.click(screen.getByRole("button", { name: /IT-1/i }));
    const itemImagesHeading = await screen.findByRole("heading", { name: "Imágenes de estímulo" });
    const itemImagesSection = itemImagesHeading.closest("section")!;
    const fileInput = within(itemImagesSection).getByLabelText("Seleccionar archivo de imagen");

    // 1. Adjuntar vieja.png y guardar -> POST 503 + recarga 503
    fireEvent.change(fileInput, {
      target: { files: [new File(["old-bytes"], "vieja.png", { type: "image/png" })] },
    });
    fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));
    expect(await screen.findByText(/Reconciliación pendiente:/i)).toBeVisible();

    // 2. Eliminar vieja.png localmente y reintentar -> aparece UNCERTAIN_IMAGE_OPERATION
    fireEvent.click(within(itemImagesSection).getByRole("button", { name: "Eliminar imagen" }));
    failReload = false;
    fireEvent.click(screen.getByRole("button", { name: "Reintentar sincronización" }));
    const keepServerBtn = await screen.findByRole("button", {
      name: "Conservar la imagen del servidor",
    });

    // 3. Adjuntar nueva.png en la posición libre antes de resolver el conflicto viejo
    const newFile = new File(["new-bytes"], "nueva.png", { type: "image/png" });
    fireEvent.change(within(itemImagesSection).getByLabelText("Seleccionar archivo de imagen"), {
      target: { files: [newFile] },
    });
    const attachedImgBeforeClick =
      useBuilderStore.getState().document?.subtests[0]?.items[0]?.images[0];
    expect(attachedImgBeforeClick?.fileName).toBe("nueva.png");
    const newPendingFileId = attachedImgBeforeClick!.pendingFileId!;
    expect(useBuilderStore.getState().getPendingFilesMap()[newPendingFileId]).toBe(newFile);

    // 4. Pulsar la resolución antigua «Conservar la imagen del servidor»
    fireEvent.click(keepServerBtn);

    // El conflicto queda marcado como obsoleto, pide resincronización y NO destruye nueva.png ni su File
    expect(await screen.findByText(/Conflicto obsoleto/i)).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Conservar la imagen del servidor" }),
    ).not.toBeInTheDocument();
    expect(useBuilderStore.getState().reconciliationPending).toBe(true);
    expect(useBuilderStore.getState().getPendingFilesMap()[newPendingFileId]).toBe(newFile);
    expect(useBuilderStore.getState().document?.subtests[0]?.items[0]?.images[0]).toMatchObject({
      fileName: "nueva.png",
      pendingFileId: newPendingFileId,
      status: "CREATED",
    });

    // 5. Reintentar sincronización reconcilia con nueva.png y permite aplicar PUT con nueva.png
    fireEvent.click(screen.getByRole("button", { name: "Reintentar sincronización" }));
    const applyNewBtn = await screen.findByRole("button", { name: "Aplicar mi cambio" });
    fireEvent.click(applyNewBtn);
    fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));

    expect(await screen.findByText("Versión guardada.")).toBeVisible();
    expect(putCalls).toBe(1);
    expect(uploadedBody).toContain('filename="nueva.png"');
    expect(uploadedBody).toContain("new-bytes");

    unmount();
    queryClient.clear();
  });
});

describe("BuilderLayout — T4a espacio, navegación lineal, verificación y publicación", () => {
  const implementedStrategy = {
    id: 1,
    codigo: "CLAVE_SIMPLE",
    nombre: "Clave Simple",
    descripcion: "Calificación directa",
    tipoEstrategia: "CLAVE_SIMPLE",
    activa: true,
    requiereRevisionManual: false,
    permiteBaremo: true,
    fechaCreacion: "2026-01-01T00:00:00.000Z",
    implemented: true,
  };

  function setupPublishableBackend(options?: {
    failPublishOnce?: boolean;
    initialStatus?: "BORRADOR" | "EN_REVISION" | "APROBADO";
  }) {
    let versionStatus: "BORRADOR" | "EN_REVISION" | "APROBADO" | "PUBLICADO" =
      options?.initialStatus ?? "BORRADOR";
    let approveCalls = 0;
    let publishCalls = 0;
    let failNextPublish = options?.failPublishOnce ?? false;

    server.use(
      http.get(`${API}/scoring/strategies`, () =>
        HttpResponse.json(ok([implementedStrategy])),
      ),
      http.get(`${API}/tests`, () => HttpResponse.json(ok([makeTestWire(1)]))),
      http.get(`${API}/tests/1/versions`, () =>
        HttpResponse.json(
          ok([{ ...makeVersionWire(10, "Lea con atención"), estado: versionStatus }]),
        ),
      ),
      http.get(`${API}/test-versions/10/subtests`, () =>
        HttpResponse.json(ok([makeSubtestWire(20, "MEM", "Memoria Visual", 1)])),
      ),
      http.get(`${API}/subtests/20/clone-template`, () =>
        HttpResponse.json(ok(makeTemplateWire(20, "MEM"))),
      ),
      http.get(`${API}/subtests/20/scoring-rules`, () =>
        HttpResponse.json(ok([makeRuleWire(80, 20)])),
      ),
      http.get(`${API}/test-versions/10/dimensions`, () => HttpResponse.json(ok([]))),
      http.get(`${API}/catalogos/sexos`, () => HttpResponse.json(ok([]))),
      http.get(`${API}/catalogos/carreras`, () => HttpResponse.json(ok([]))),
      http.get(`${API}/test-versions/10/baremos`, () =>
        HttpResponse.json(
          ok([
            {
              id: 90,
              versionTestId: 10,
              dimensionResultadoId: null,
              codigoBaremo: "BAR-TOT",
              nombre: "Baremo total",
              descripcion: null,
              grupoNormativo: "General",
              criterioEdadMinima: null,
              criterioEdadMaxima: null,
              criterioSexoId: null,
              criterioCarreraId: null,
              vigenteDesde: null,
              vigenteHasta: null,
              estado: "BORRADOR",
              creadoPorId: "u1",
              creadoEn: "2026-06-26T10:40:00.000Z",
              aprobadoPorId: null,
              aprobadoEn: null,
            },
          ]),
        ),
      ),
      http.get(`${API}/baremos/90/ranges`, () =>
        HttpResponse.json(
          ok([
            {
              id: 100,
              baremoId: 90,
              puntajeMinimo: 0,
              puntajeMaximo: 10,
              percentil: 50,
              categoria: "Medio",
              interpretacion: "Normal",
              recomendacion: "Ninguna",
              orden: 1,
            },
          ]),
        ),
      ),
      http.post(`${API}/test-versions/10/approve`, () => {
        approveCalls += 1;
        versionStatus = "APROBADO";
        return HttpResponse.json(
          ok({ ...makeVersionWire(10, "Lea con atención"), estado: "APROBADO" }),
        );
      }),
      http.post(`${API}/test-versions/10/publish`, () => {
        publishCalls += 1;
        if (failNextPublish) {
          failNextPublish = false;
          return HttpResponse.json(
            { success: false, message: "Error temporal al publicar" },
            { status: 503 },
          );
        }
        versionStatus = "PUBLICADO";
        return HttpResponse.json(
          ok({ ...makeVersionWire(10, "Lea con atención"), estado: "PUBLICADO" }),
        );
      }),
    );

    return {
      getApproveCalls: () => approveCalls,
      getPublishCalls: () => publishCalls,
    };
  }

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
        permissions: ["TEST_CREAR", "TEST_PUBLICAR", "CALIFICACION_CONFIGURAR", "BAREMO_CONFIGURAR"],
      },
    });
  });

  afterEach(() => {
    useBuilderStore.getState().reset();
    useStaffAuth.getState().clear();
    vi.restoreAllMocks();
  });

  it("colapsa y expande el panel de estructura persistiendo en localStorage", async () => {
    setupPublishableBackend();
    const { unmount, queryClient } = renderBuilder();
    await screen.findByRole("region", { name: "Editor de versión" });

    // Secciones de VersionMetaPanel y ProblemsPanel oculto fuera de Revisión y publicación
    expect(screen.getByRole("region", { name: "Configuración interna" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Visible para el participante" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Problemas de la versión" })).not.toBeInTheDocument();

    const outlineNav = screen.getByRole("navigation", { name: "Estructura de la versión" });
    expect(outlineNav).toHaveClass("lg:self-stretch");

    fireEvent.click(screen.getByRole("button", { name: "Contraer estructura" }));
    expect(localStorage.getItem("bfa.builderOutlineCollapsed")).toBe("true");
    const expandBtn = screen.getByRole("button", { name: "Expandir estructura" });
    expect(expandBtn).toHaveAttribute("aria-expanded", "false");
    expect(within(expandBtn).getByText("Estructura")).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Estructura de la versión" })).toHaveClass(
      "lg:self-stretch",
    );
    expect(screen.queryByRole("button", { name: /Datos de versión/i })).not.toBeInTheDocument();

    unmount();
    queryClient.clear();

    // Al remontar recuerda el estado colapsado
    useBuilderStore.getState().reset();
    const remount = renderBuilder();
    await screen.findByRole("region", { name: "Editor de versión" });
    expect(screen.getByRole("button", { name: "Expandir estructura" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Expandir estructura" }));
    expect(localStorage.getItem("bfa.builderOutlineCollapsed")).toBe("false");
    expect(screen.getByRole("button", { name: /Datos de versión/i })).toBeInTheDocument();

    remount.unmount();
    remount.queryClient.clear();
  });

  it("initialFocus='items' abre el primer subtest activo en la pestaña Ítems y recorre la navegación lineal", async () => {
    setupPublishableBackend();
    const { unmount, queryClient } = renderBuilder(1, 10, "items");
    await screen.findByRole("region", { name: "Editor de versión" });

    // Pestaña Ítems activa
    expect(screen.getByRole("tab", { name: /Ítems/i })).toHaveAttribute("aria-selected", "true");

    // StepFooter: Ítems → Calificación → Escalas → Baremos → Revisión y publicación
    fireEvent.click(screen.getByRole("button", { name: /Siguiente: Calificación/i }));
    expect(screen.getByRole("tab", { name: /Calificación/i })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    fireEvent.click(screen.getByRole("button", { name: /Siguiente: Escalas/i }));
    expect(await screen.findByRole("button", { name: /Siguiente: Baremos/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Siguiente: Baremos/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Siguiente: Rangos/i }));
    expect(
      await screen.findByRole("button", { name: /Siguiente: Revisión y publicación/i }),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: /Siguiente: Revisión y publicación/i }),
    );
    expect(
      await screen.findByRole("region", { name: "Revisión y publicación" }),
    ).toBeInTheDocument();
    // R4: el informe global no aparece automáticamente antes de pulsar «Verificar versión»
    expect(screen.queryByRole("region", { name: "Problemas de la versión" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Siguiente" })).toBeDisabled();

    unmount();
    queryClient.clear();
  });

  it("exige verificación explícita, marca obsoleto si cambia el documento y publica en un único flujo", async () => {
    const counters = setupPublishableBackend();
    const { unmount, queryClient } = renderBuilder();
    await screen.findByRole("region", { name: "Editor de versión" });

    fireEvent.click(screen.getByRole("button", { name: /Revisión y publicación/i }));
    const publishBtn = await screen.findByRole("button", { name: "Publicar versión" });
    expect(publishBtn).toBeDisabled();

    // Ejecutar verificación explícita
    fireEvent.click(screen.getByRole("button", { name: "Verificar versión" }));
    expect(await screen.findByText("Verificado hace un momento")).toBeVisible();
    expect(screen.getByRole("button", { name: "Publicar versión" })).toBeEnabled();

    // Editar el documento después de verificar -> resultado obsoleto
    fireEvent.click(screen.getByRole("button", { name: /Datos de versión/i }));
    fireEvent.change(screen.getByLabelText(/Instrucciones generales/i), {
      target: { value: "Instrucción cambiada" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Revisión y publicación/i }));
    expect(await screen.findByText("Resultado obsoleto")).toBeVisible();
    expect(screen.getByRole("button", { name: "Publicar versión" })).toBeDisabled();

    // Deshacer el cambio local para volver a estado limpio y re-verificar
    fireEvent.click(screen.getByRole("button", { name: "Deshacer" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Descartar cambios locales" })).not.toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: "Verificar versión" }));
    expect(await screen.findByText("Verificado hace un momento")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Publicar versión" }));

    const dialog = await screen.findByRole("dialog", { name: /Publicar versión 1\.0/i });
    fireEvent.click(within(dialog).getByRole("button", { name: "Publicar versión" }));

    expect(await screen.findByText("Versión publicada.")).toBeVisible();
    expect(counters.getApproveCalls()).toBe(1);
    expect(counters.getPublishCalls()).toBe(1);

    unmount();
    queryClient.clear();
  });

  it("si falla publicar tras aprobar, indica que quedó Aprobada y permite reintentar Publicar versión", async () => {
    const counters = setupPublishableBackend({ failPublishOnce: true });
    const { unmount, queryClient } = renderBuilder();
    await screen.findByRole("region", { name: "Editor de versión" });

    fireEvent.click(screen.getByRole("button", { name: /Revisión y publicación/i }));
    fireEvent.click(screen.getByRole("button", { name: "Verificar versión" }));
    expect(await screen.findByText("Verificado hace un momento")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Publicar versión" }));
    const dialog = await screen.findByRole("dialog", { name: /Publicar versión 1\.0/i });
    fireEvent.click(within(dialog).getByRole("button", { name: "Publicar versión" }));

    expect(
      await within(dialog).findByText(/La versión quedó Aprobada, pero falló la publicación/i),
    ).toBeVisible();
    expect(counters.getApproveCalls()).toBe(1);
    expect(counters.getPublishCalls()).toBe(1);

    // Reintentar solo ejecuta publish
    const retryPublishBtn = within(dialog).getByRole("button", { name: "Publicar versión" });
    expect(retryPublishBtn).toBeEnabled();
    fireEvent.click(retryPublishBtn);

    expect(await screen.findByText("Versión publicada.")).toBeVisible();
    expect(counters.getApproveCalls()).toBe(1);
    expect(counters.getPublishCalls()).toBe(2);

    unmount();
    queryClient.clear();
  });

  it("H2a/b: marca obsoleto al actualizar queries de dimensiones, optionScores o scoringRules y re-verifica con datos frescos", async () => {
    let rulesActive = true;
    const baseDimension = {
      id: 501,
      versionTestId: 10,
      subtestId: null,
      codigoDimension: "MEM",
      nombreDimension: "Memoria",
      descripcion: null,
      ordenPresentacion: 1,
      puntajeMinimo: 0,
      puntajeMaximo: 20,
      activa: true,
      creadoEn: "2026-06-26T10:00:00.000Z",
    };
    let dimensionList: Array<Record<string, unknown>> = [baseDimension];
    const matrixRule = {
      ...makeRuleWire(81, 20),
      tipoRegla: "OPCION_DIMENSION",
    };
    const baseMatrixRows = [
      { id: 1, reglaCalificacionId: 81, opcionId: 2001, dimensionResultadoId: 501, puntaje: 2, peso: 1, activa: true },
      { id: 2, reglaCalificacionId: 81, opcionId: 2002, dimensionResultadoId: 501, puntaje: 1, peso: 1, activa: true },
    ];

    server.use(
      http.get(`${API}/scoring/strategies`, () =>
        HttpResponse.json(ok([implementedStrategy])),
      ),
      http.get(`${API}/tests`, () => HttpResponse.json(ok([makeTestWire(1)]))),
      http.get(`${API}/tests/1/versions`, () =>
        HttpResponse.json(ok([makeVersionWire(10, "Lea con atención")])),
      ),
      http.get(`${API}/test-versions/10/subtests`, () =>
        HttpResponse.json(ok([makeSubtestWire(20, "MEM", "Memoria Visual", 1)])),
      ),
      http.get(`${API}/subtests/20/clone-template`, () =>
        HttpResponse.json(ok(makeTemplateWire(20, "MEM"))),
      ),
      http.get(`${API}/subtests/20/scoring-rules`, () =>
        HttpResponse.json(
          ok([{ ...makeRuleWire(80, 20), activa: rulesActive }, matrixRule]),
        ),
      ),
      http.get(`${API}/scoring-rules/81/option-scores`, () =>
        HttpResponse.json(ok(baseMatrixRows)),
      ),
      http.get(`${API}/test-versions/10/dimensions`, () =>
        HttpResponse.json(ok(dimensionList)),
      ),
      http.get(`${API}/catalogos/sexos`, () => HttpResponse.json(ok([]))),
      http.get(`${API}/catalogos/carreras`, () => HttpResponse.json(ok([]))),
      http.get(`${API}/test-versions/10/baremos`, () =>
        HttpResponse.json(
          ok([
            {
              id: 90,
              versionTestId: 10,
              dimensionResultadoId: null,
              codigoBaremo: "BAR-TOT",
              nombre: "Baremo total",
              descripcion: null,
              grupoNormativo: "General",
              criterioEdadMinima: null,
              criterioEdadMaxima: null,
              criterioSexoId: null,
              criterioCarreraId: null,
              vigenteDesde: null,
              vigenteHasta: null,
              estado: "BORRADOR",
              creadoPorId: "u1",
              creadoEn: "2026-06-26T10:40:00.000Z",
              aprobadoPorId: null,
              aprobadoEn: null,
            },
          ]),
        ),
      ),
      http.get(`${API}/baremos/90/ranges`, () =>
        HttpResponse.json(
          ok([
            {
              id: 100,
              baremoId: 90,
              puntajeMinimo: 0,
              puntajeMaximo: 10,
              percentil: 50,
              categoria: "Medio",
              interpretacion: "Normal",
              recomendacion: "Ninguna",
              orden: 1,
            },
          ]),
        ),
      ),
    );

    // staleTime largo (como en producción) para probar que Verificar siempre va por datos frescos
    const { unmount, queryClient } = renderBuilder(1, 10, undefined, { staleTime: 30_000 });
    await screen.findByRole("region", { name: "Editor de versión" });

    fireEvent.click(screen.getByRole("button", { name: /Revisión y publicación/i }));
    fireEvent.click(screen.getByRole("button", { name: "Verificar versión" }));
    expect(await screen.findByText("Verificado hace un momento")).toBeVisible();
    expect(screen.getByRole("button", { name: "Publicar versión" })).toBeEnabled();

    // 1) Actualización en dimensions(10) -> obsoleto y Publicar deshabilitado
    act(() => {
      queryClient.setQueryData(instrumentKeys.dimensions(10), [
        {
          id: 501,
          versionId: 10,
          subtestId: null,
          code: "MEM",
          name: "Memoria actualizada",
          description: null,
          order: 1,
          minScore: 0,
          maxScore: 20,
          active: true,
          createdAt: "2026-06-26T10:00:00.000Z",
        },
      ]);
    });
    expect(await screen.findByText("Resultado obsoleto")).toBeVisible();
    expect(screen.getByRole("button", { name: "Publicar versión" })).toBeDisabled();

    // Re-verificar con datos frescos
    fireEvent.click(screen.getByRole("button", { name: "Verificar versión" }));
    expect(await screen.findByText("Verificado hace un momento")).toBeVisible();
    expect(screen.getByRole("button", { name: "Publicar versión" })).toBeEnabled();

    // 2) Actualización en optionScores(81) -> obsoleto y Publicar deshabilitado
    act(() => {
      queryClient.setQueryData(instrumentKeys.optionScores(81), [
        { id: 1, ruleId: 81, optionId: 2001, dimensionId: 501, score: 3, weight: 1, active: true },
        { id: 2, ruleId: 81, optionId: 2002, dimensionId: 501, score: 1, weight: 1, active: true },
      ]);
    });
    expect(await screen.findByText("Resultado obsoleto")).toBeVisible();
    expect(screen.getByRole("button", { name: "Publicar versión" })).toBeDisabled();

    // Re-verificar
    fireEvent.click(screen.getByRole("button", { name: "Verificar versión" }));
    expect(await screen.findByText("Verificado hace un momento")).toBeVisible();
    expect(screen.getByRole("button", { name: "Publicar versión" })).toBeEnabled();

    // 3) Invalidación / actualización en scoringRules(20) -> obsoleto y Publicar deshabilitado
    act(() => {
      void queryClient.invalidateQueries({ queryKey: instrumentKeys.scoringRules(20) });
    });
    expect(await screen.findByText("Resultado obsoleto")).toBeVisible();
    expect(screen.getByRole("button", { name: "Publicar versión" })).toBeDisabled();

    // Si el servidor cambió la regla a inactiva (aunque la caché aún tenga staleTime largo),
    // pulsar Verificar versión consulta fresco y detecta el error.
    rulesActive = false;
    dimensionList = [];
    fireEvent.click(screen.getByRole("button", { name: "Verificar versión" }));
    expect(
      await screen.findByText(/asociada a la regla #80, que está inactiva/i),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Publicar versión" })).toBeDisabled();

    unmount();
    queryClient.clear();
  });

  it("H2c: en el confirm de PublishDialog, si la re-verificación falla no llama a approveVersion y muestra los nuevos errores", async () => {
    const counters = setupPublishableBackend();
    let deactivateRuleOnServer = false;

    server.use(
      http.get(`${API}/subtests/20/scoring-rules`, () =>
        HttpResponse.json(ok([{ ...makeRuleWire(80, 20), activa: !deactivateRuleOnServer }])),
      ),
    );

    const { unmount, queryClient } = renderBuilder(1, 10, undefined, { staleTime: 30_000 });
    await screen.findByRole("region", { name: "Editor de versión" });

    fireEvent.click(screen.getByRole("button", { name: /Revisión y publicación/i }));
    fireEvent.click(screen.getByRole("button", { name: "Verificar versión" }));
    expect(await screen.findByText("Verificado hace un momento")).toBeVisible();

    // Abre el diálogo cuando la verificación pasó
    fireEvent.click(screen.getByRole("button", { name: "Publicar versión" }));
    const dialog = await screen.findByRole("dialog", { name: /Publicar versión 1\.0/i });

    // Antes de confirmar, cambia el estado de calificación en el servidor
    deactivateRuleOnServer = true;

    fireEvent.click(within(dialog).getByRole("button", { name: "Publicar versión" }));

    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent(/verificación previa detectó errores/i);
    expect(alert).toHaveTextContent(/regla #80, que está inactiva/i);
    expect(counters.getApproveCalls()).toBe(0);
    expect(counters.getPublishCalls()).toBe(0);
    expect(within(dialog).getByRole("button", { name: "Publicar versión" })).toBeDisabled();

    unmount();
    queryClient.clear();
  });

  it("R3(a): desde APROBADO también re-verifica con datos frescos al confirmar y aborta sin llamar approve/publish si falla", async () => {
    const counters = setupPublishableBackend({ initialStatus: "APROBADO" });
    let deactivateRuleOnServer = false;

    server.use(
      http.get(`${API}/subtests/20/scoring-rules`, () =>
        HttpResponse.json(ok([{ ...makeRuleWire(80, 20), activa: !deactivateRuleOnServer }])),
      ),
    );

    const { unmount, queryClient } = renderBuilder(1, 10, undefined, { staleTime: 30_000 });
    await screen.findByRole("region", { name: "Editor de versión" });

    fireEvent.click(screen.getByRole("button", { name: /Revisión y publicación/i }));
    fireEvent.click(screen.getByRole("button", { name: "Verificar versión" }));
    expect(await screen.findByText("Verificado hace un momento")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Publicar versión" }));
    const dialog = await screen.findByRole("dialog", { name: /Publicar versión 1\.0/i });

    deactivateRuleOnServer = true;
    fireEvent.click(within(dialog).getByRole("button", { name: "Publicar versión" }));

    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent(/verificación previa detectó errores/i);
    expect(alert).toHaveTextContent(/regla #80, que está inactiva/i);
    expect(counters.getApproveCalls()).toBe(0);
    expect(counters.getPublishCalls()).toBe(0);
    expect(within(dialog).getByRole("button", { name: "Publicar versión" })).toBeDisabled();

    unmount();
    queryClient.clear();
  });

  it("R3(b): si falla un nuevo intento de Verificar versión, invalida el informe anterior, deshabilita Publicar y muestra el error", async () => {
    setupPublishableBackend();
    let failReload = false;

    server.use(
      http.get(`${API}/test-versions/10/subtests`, () => {
        if (failReload) {
          return HttpResponse.json({ success: false, message: "Error al recargar subtests" }, { status: 503 });
        }
        return HttpResponse.json(ok([makeSubtestWire(20, "MEM", "Memoria Visual", 1)]));
      }),
    );

    const { unmount, queryClient } = renderBuilder();
    await screen.findByRole("region", { name: "Editor de versión" });

    fireEvent.click(screen.getByRole("button", { name: /Revisión y publicación/i }));
    fireEvent.click(screen.getByRole("button", { name: "Verificar versión" }));
    expect(await screen.findByText("Verificado hace un momento")).toBeVisible();
    expect(screen.getByRole("button", { name: "Publicar versión" })).toBeEnabled();

    failReload = true;
    fireEvent.click(screen.getByRole("button", { name: "Verificar versión" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/Error al recargar subtests/i);
    expect(screen.queryByText("Verificado hace un momento")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Publicar versión" })).toBeDisabled();
    expect(screen.queryByRole("region", { name: "Problemas de la versión" })).not.toBeInTheDocument();

    unmount();
    queryClient.clear();
  });

  it("H5: quick add hereda el tiempo por defecto del subtest y abre la pestaña Ítems con el nuevo ítem enfocado", async () => {
    setupPublishableBackend();
    server.use(
      http.get(`${API}/subtests/20/clone-template`, () => {
        const tpl = makeTemplateWire(20, "MEM");
        tpl.items[0]!.timeLimitSeconds = 45;
        return HttpResponse.json(ok(tpl));
      }),
    );

    const { unmount, queryClient } = renderBuilder(1, 10, "subtest");
    await screen.findByRole("region", { name: "Editor de versión" });

    // Botón de Añadir ítem rápido en la barra contextual del subtest
    fireEvent.click(screen.getByRole("button", { name: "Añadir ítem rápido" }));

    expect(screen.getByRole("tab", { name: /Ítems/i })).toHaveAttribute("aria-selected", "true");
    const docAfter = useBuilderStore.getState().document;
    const addedItem = docAfter?.subtests[0]?.items[1];
    expect(addedItem).toBeDefined();
    expect(addedItem?.timeLimitSeconds).toBe(45);
    expect(useBuilderStore.getState().selectedNode).toEqual({
      kind: "item",
      subtestDraftId: "sub-20",
      itemDraftId: addedItem?.draftId,
    });

    unmount();
    queryClient.clear();
  });
});
