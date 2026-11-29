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
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";

import { useStaffAuth } from "../../../../store/staffAuth";
import { server } from "../../../../test/msw/server";
import { useBuilderStore } from "../../builderStore";
import * as adapters from "../../document/adapters";
import { createCleanDocument } from "../../document/__tests__/fixtures";
import { isDocumentDirty, type VersionDocument } from "../../document";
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

const loadedShell = {
  test: { id: 1, code: "BFA", name: "BFA", description: null, createdById: null, status: "ACTIVO" as const, createdAt: "2026-06-26T10:00:00Z" },
  version: { id: 10, testId: 1, strategyId: 1, number: "1.0", status: "BORRADOR" as const, instructions: null, timeLimitSeconds: 3600, randomizeSubtests: false, randomizeItems: true, approvedById: null, approvedAt: null, publishedAt: null, createdById: null, createdAt: "2026-06-26T10:00:00Z" },
  scoringRulesBySubtestId: {},
  activeScoringRuleCount: 1,
  hasActiveScoringRules: true,
};

/** Documento tal como queda en el servidor tras guardar el subtest reutilizado. */
function savedDocument(withApiBaremo: boolean): VersionDocument {
  const base = createCleanDocument({ baremos: [] });
  const baremos: VersionDocument["baremos"] = withApiBaremo
    ? [
        {
          id: 960,
          draftId: "baremo-960",
          status: "EXISTING",
          dimensionId: 801,
          code: "EXT-JOV",
          name: "Baremo EXT-JOV",
          description: "",
          normativeGroup: "",
          minAge: 18,
          maxAge: 30,
          sexId: null,
          careerId: null,
          validFrom: null,
          validTo: null,
          ranges: [],
        },
      ]
    : [];
  return {
    ...base,
    baremos,
    subtests: [
      ...base.subtests,
      {
        id: 21,
        draftId: "sub-21",
        sourceId: null,
        status: "EXISTING",
        code: "REUSED",
        name: "Inventario",
        description: "Desc",
        instructions: "Inst",
        order: 2,
        timeLimitSeconds: 600,
        randomizeItems: true,
        randomizeOptions: false,
        required: true,
        strategyId: 1,
        defaultRuleId: null,
        items: [
          {
            id: 31,
            draftId: "item-31",
            sourceId: null,
            status: "EXISTING",
            code: "IT-1",
            itemType: "SOLO_TEXTO",
            responseType: "OPCION_UNICA",
            prompt: "Pregunta",
            instruction: "",
            order: 1,
            baseScore: 1,
            timeLimitSeconds: null,
            required: true,
            confidential: true,
            images: [],
            options: [
              { id: 41, draftId: "opt-41x", sourceId: null, status: "EXISTING", code: "A", text: "A", order: 1, ordinalValue: null, images: [] },
              { id: 42, draftId: "opt-42x", sourceId: null, status: "EXISTING", code: "B", text: "B", order: 2, ordinalValue: null, images: [] },
            ],
            answerKey: null,
          },
        ],
      },
    ],
  };
}

describe("BuilderLayout — copia de escalas al reutilizar un subtest", () => {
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
    server.use(
      http.get(`${API}/scoring/strategies`, () => HttpResponse.json(ok([]))),
      http.get(`${API}/tests`, () => HttpResponse.json(ok([testWire]))),
      http.get(`${API}/tests/1/versions`, () =>
        HttpResponse.json(ok([versionWire(SOURCE_VERSION), versionWire(10)])),
      ),
      http.get(`${API}/test-versions/${SOURCE_VERSION}/subtests`, () =>
        HttpResponse.json(ok([sourceSubtestWire])),
      ),
      http.get(`${API}/subtests/${SOURCE_SUBTEST}/clone-template`, () =>
        HttpResponse.json(ok(sourceTemplateWire)),
      ),
    );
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

  it("registra el pendiente al importar, ejecuta la copia tras guardar, recarga el servidor sin dejar cambios locales y consume el pendiente", async () => {
    let serverDoc: VersionDocument = createCleanDocument({ baremos: [] });
    vi.spyOn(adapters, "loadVersionDocument").mockImplementation(async () => ({
      ...loadedShell,
      document: serverDoc,
    }));
    const saveSpy = vi.spyOn(adapters, "saveVersionDocument").mockImplementation(async () => {
      serverDoc = savedDocument(false);
      return { ...loadedShell, document: serverDoc };
    });
    const copySpy = vi
      .spyOn(copyModule, "copySubtestScaleConfiguration")
      .mockImplementation(async () => {
        // La copia crea el baremo por API: el servidor ya lo devuelve al recargar.
        serverDoc = savedDocument(true);
        return {
          createdDimensions: 1,
          copiedRules: 1,
          copiedRows: 2,
          copiedBaremos: 1,
          warnings: ["Baremo DUP omitido."],
        };
      });

    const { unmount, queryClient } = renderBuilder();
    await screen.findByRole("region", { name: "Editor de versión" });
    await importReusedSubtest();

    const pendingEntry = useBuilderStore.getState().pendingScaleCopies[0]!;
    expect(pendingEntry).toMatchObject({
      targetSubtestCode: "REUSED",
      sourceSubtestId: SOURCE_SUBTEST,
      sourceVersionId: SOURCE_VERSION,
    });
    expect(copySpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));

    await waitFor(() => expect(copySpy).toHaveBeenCalledTimes(1));
    expect(saveSpy).toHaveBeenCalledTimes(1);
    const input = copySpy.mock.calls[0]![0];
    expect(input).toMatchObject({
      sourceVersionId: SOURCE_VERSION,
      sourceSubtestId: SOURCE_SUBTEST,
      targetVersionId: 10,
      strategyId: 1,
      canConfigureScoring: true,
      canConfigureBaremos: true,
    });
    expect(input.targetSubtest.id).toBe(21);
    expect(input.targetSubtest.items[0]!.options.map((option) => option.id)).toEqual([41, 42]);

    expect(
      await screen.findByText(/1 escala\(s\) nueva\(s\), 1 regla\(s\) con 2 fila\(s\) de matriz y 1 baremo\(s\)/),
    ).toBeVisible();
    expect(screen.getByText(/Advertencias: Baremo DUP omitido\./)).toBeVisible();
    expect(useBuilderStore.getState().pendingScaleCopies).toEqual([]);

    // El baremo creado por API entra al borrador y a la línea base: no es un cambio local.
    await waitFor(() => {
      const state = useBuilderStore.getState();
      expect(state.document?.baremos.map((baremo) => baremo.id)).toEqual([960]);
      expect(state.serverBaseline?.baremos.map((baremo) => baremo.id)).toEqual([960]);
      expect(isDocumentDirty(state.document!)).toBe(false);
    });

    unmount();
    queryClient.clear();
  });

  it("si la copia falla por red conserva el pendiente, muestra el error y permite reintentar", async () => {
    let serverDoc: VersionDocument = createCleanDocument({ baremos: [] });
    vi.spyOn(adapters, "loadVersionDocument").mockImplementation(async () => ({
      ...loadedShell,
      document: serverDoc,
    }));
    vi.spyOn(adapters, "saveVersionDocument").mockImplementation(async () => {
      serverDoc = savedDocument(false);
      return { ...loadedShell, document: serverDoc };
    });
    const copySpy = vi
      .spyOn(copyModule, "copySubtestScaleConfiguration")
      .mockRejectedValueOnce(new Error("Sin conexión con el servidor"))
      .mockResolvedValue({
        createdDimensions: 0,
        copiedRules: 1,
        copiedRows: 1,
        copiedBaremos: 0,
        warnings: [],
      });

    const { unmount, queryClient } = renderBuilder();
    await screen.findByRole("region", { name: "Editor de versión" });
    await importReusedSubtest();

    fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "No se pudieron copiar las escalas del subtest «Inventario»: Sin conexión con el servidor.",
    );
    expect(useBuilderStore.getState().pendingScaleCopies).toHaveLength(1);

    fireEvent.click(await screen.findByRole("button", { name: "Reintentar copia de escalas" }));

    await waitFor(() => expect(copySpy).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(useBuilderStore.getState().pendingScaleCopies).toEqual([]));
    expect(screen.queryByRole("button", { name: "Reintentar copia de escalas" })).not.toBeInTheDocument();

    unmount();
    queryClient.clear();
  });
});
