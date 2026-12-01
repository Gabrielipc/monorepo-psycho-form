import { createContext, useContext, type ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";

import { useStaffAuth } from "../../../../store/staffAuth";
import { server } from "../../../../test/msw/server";
import { NewTestWizardDialog } from "../NewTestWizardDialog";

const API = "http://localhost:8080";

const ok = <T,>(data: T) => ({
  success: true,
  data,
  message: "OK",
  error: null,
  correlationId: "cid-wizard-test",
});

function renderWizard(props: {
  existingTests?: Parameters<typeof NewTestWizardDialog>[0]["existingTests"];
  onClose?: () => void;
} = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onClose = props.onClose ?? vi.fn();
  const ExistingTestsContext = createContext<
    Parameters<typeof NewTestWizardDialog>[0]["existingTests"]
  >(props.existingTests);

  function WizardRoute() {
    const existingTests = useContext(ExistingTestsContext);
    return <NewTestWizardDialog existingTests={existingTests} onClose={onClose} />;
  }

  const rootRoute = createRootRoute();
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: WizardRoute,
  });
  const editorRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/app/instrumentos/$versionId",
    component: () => <div data-testid="editor-destination">Editor listo</div>,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([indexRoute, editorRoute]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });

  function Wrapper({
    children,
    existingTests,
  }: {
    children: ReactNode;
    existingTests?: Parameters<typeof NewTestWizardDialog>[0]["existingTests"];
  }) {
    return (
      <QueryClientProvider client={queryClient}>
        <ExistingTestsContext.Provider value={existingTests}>
          {children}
        </ExistingTestsContext.Provider>
      </QueryClientProvider>
    );
  }

  const rendered = render(
    <Wrapper existingTests={props.existingTests}>
      <RouterProvider router={router} />
    </Wrapper>,
  );

  function rerenderWithExistingTests(
    existingTests: Parameters<typeof NewTestWizardDialog>[0]["existingTests"],
  ) {
    rendered.rerender(
      <Wrapper existingTests={existingTests}>
        <RouterProvider router={router} />
      </Wrapper>,
    );
  }

  return { ...rendered, router, queryClient, onClose, rerenderWithExistingTests };
}

describe("NewTestWizardDialog", () => {
  beforeAll(() => {
    if (typeof globalThis.ResizeObserver === "undefined") {
      globalThis.ResizeObserver = class ResizeObserver {
        observe() {}
        unobserve() {}
        disconnect() {}
      };
    }
  });

  beforeEach(() => {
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
      http.get(`${API}/scoring/strategies`, () =>
        HttpResponse.json(
          ok([
            {
              id: 1,
              codigo: "CLAVE_SIMPLE",
              nombre: "Clave Simple",
              descripcion: "Directa",
              tipoEstrategia: "CLAVE_SIMPLE",
              activa: true,
              requiereRevisionManual: false,
              permiteBaremo: true,
              fechaCreacion: "2026-01-01T00:00:00.000Z",
            },
          ]),
        ),
      ),
    );
  });

  afterEach(() => {
    useStaffAuth.getState().clear();
    vi.restoreAllMocks();
  });

  it("(a) flujo test simple: crea test, versión y subtest implícito SUB-1 con nombre del test y navega con focus=items", async () => {
    let createdTestPayload: Record<string, unknown> | null = null;
    let createdVersionPayload: Record<string, unknown> | null = null;
    let createdSubtestPayload: Record<string, unknown> | null = null;

    server.use(
      http.post(`${API}/tests`, async ({ request }) => {
        createdTestPayload = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(
          ok({
            id: 42,
            codigoTest: "WEILL",
            nombreTest: "Test de inteligencia de Weill",
            descripcion: "Evaluación cognitiva",
            creadoPorId: "u1",
            estado: "ACTIVO",
            creadoEn: "2026-06-26T10:00:00.000Z",
          }),
        );
      }),
      http.post(`${API}/tests/42/versions`, async ({ request }) => {
        createdVersionPayload = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(
          ok({
            id: 105,
            testId: 42,
            estrategiaCalificacionId: 1,
            numeroVersion: "v1.0",
            estado: "BORRADOR",
            instruccionesGenerales: "Lea bien",
            tiempoLimiteSegundos: 1800,
            permiteAleatorizarSubtests: false,
            permiteAleatorizarItems: false,
            aprobadoPorId: null,
            aprobadoEn: null,
            publicadoEn: null,
            creadoPorId: "u1",
            creadoEn: "2026-06-26T10:05:00.000Z",
          }),
        );
      }),
      http.post(`${API}/test-versions/105/subtests`, async ({ request }) => {
        createdSubtestPayload = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(
          ok({
            id: 300,
            versionTestId: 105,
            estrategiaCalificacionId: null,
            codigoSubtest: "SUB-1",
            nombreSubtest: "Test de inteligencia de Weill",
            descripcion: null,
            instrucciones: null,
            numeroOrden: 1,
            tiempoLimiteSegundos: null,
            permiteAleatorizarItems: false,
            permiteAleatorizarOpciones: false,
            esObligatorio: true,
            estado: "ACTIVO",
          }),
        );
      }),
    );

    const { router, onClose, queryClient, unmount } = renderWizard();

    expect(await screen.findByText("Crear nuevo test")).toBeVisible();
    const stepper = screen.getByRole("navigation", { name: "Pasos de creación" });
    expect(within(stepper).getAllByRole("button")).toHaveLength(2);
    expect(within(stepper).getByRole("button", { name: /Cabecera del test/i })).toHaveAttribute(
      "aria-current",
      "step",
    );

    const nextBtn = screen.getByRole("button", { name: /Continuar/i });
    expect(nextBtn).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/Código/i), { target: { value: "WEILL" } });
    fireEvent.change(screen.getByLabelText(/Nombre del test/i), {
      target: { value: "  Test de inteligencia de Weill  " },
    });
    fireEvent.change(screen.getByLabelText(/Descripción/i), {
      target: { value: "Evaluación cognitiva" },
    });
    expect(nextBtn).toBeEnabled();
    fireEvent.click(nextBtn);

    // Paso 2: por defecto "Test con subtests" está desactivado y el botón final es "Crear e ir al editor"
    expect(within(stepper).getByRole("button", { name: /Primera versión/i })).toHaveAttribute(
      "aria-current",
      "step",
    );
    expect(screen.getByLabelText(/Versión/i)).toHaveValue("v1.0");
    const hasSubtestsSwitch = screen.getByRole("switch", { name: /Test con subtests/i });
    expect(hasSubtestsSwitch).not.toBeChecked();
    expect(screen.getByText("Test simple: los ítems se añaden directamente.")).toBeVisible();

    fireEvent.change(screen.getByLabelText(/Tiempo límite global/i), {
      target: { value: "1800" },
    });
    fireEvent.change(screen.getByLabelText(/Instrucciones generales/i), {
      target: { value: "Lea bien" },
    });

    fireEvent.click(screen.getByRole("button", { name: /Crear e ir al editor/i }));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(createdTestPayload).toEqual({
      code: "WEILL",
      name: "Test de inteligencia de Weill",
      description: "Evaluación cognitiva",
    });
    expect(createdVersionPayload).toMatchObject({
      number: "v1.0",
      strategyId: 1,
      timeLimitSeconds: 1800,
      instructions: "Lea bien",
    });
    expect(createdSubtestPayload).toEqual({
      code: "SUB-1",
      name: "Test de inteligencia de Weill",
      description: null,
      instructions: null,
      order: 1,
      timeLimitSeconds: null,
      randomizeItems: false,
      randomizeOptions: false,
      required: true,
      strategyId: null,
    });

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/app/instrumentos/42");
      expect(router.state.location.search).toEqual({ revision: 105, focus: "items" });
    });

    unmount();
    queryClient.clear();
  });

  it("(b) con subtests y sin primer subtest: no llama createSubtest, detecta código duplicado y colapsa paso 3 al desactivar", async () => {
    let subtestCalls = 0;

    server.use(
      http.post(`${API}/tests`, () =>
        HttpResponse.json(
          ok({
            id: 50,
            codigoTest: "NEW-1",
            nombreTest: "Nuevo",
            descripcion: null,
            creadoPorId: "u1",
            estado: "ACTIVO",
            creadoEn: "2026-06-26T10:00:00.000Z",
          }),
        ),
      ),
      http.post(`${API}/tests/50/versions`, () =>
        HttpResponse.json(
          ok({
            id: 110,
            testId: 50,
            estrategiaCalificacionId: 1,
            numeroVersion: "v1.0",
            estado: "BORRADOR",
            instruccionesGenerales: null,
            tiempoLimiteSegundos: null,
            permiteAleatorizarSubtests: false,
            permiteAleatorizarItems: false,
            aprobadoPorId: null,
            aprobadoEn: null,
            publicadoEn: null,
            creadoPorId: "u1",
            creadoEn: "2026-06-26T10:05:00.000Z",
          }),
        ),
      ),
      http.post(`${API}/test-versions/110/subtests`, () => {
        subtestCalls += 1;
        return HttpResponse.json(ok({}));
      }),
    );

    const { router, onClose, queryClient, unmount } = renderWizard({
      existingTests: [
        {
          id: 1,
          code: "EXIST",
          name: "Existente",
          description: null,
          createdById: "u1",
          status: "ACTIVO",
          createdAt: "2026-06-26T10:00:00.000Z",
        },
      ],
    });

    expect(await screen.findByText("Crear nuevo test")).toBeVisible();
    fireEvent.change(screen.getByLabelText(/Código/i), { target: { value: "exist" } });
    fireEvent.change(screen.getByLabelText(/Nombre del test/i), { target: { value: "Nuevo" } });
    expect(screen.getByText(/Ya existe un test con este código/i)).toBeVisible();
    expect(screen.getByRole("button", { name: /Continuar/i })).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/Código/i), { target: { value: "NEW-1" } });
    fireEvent.click(screen.getByRole("button", { name: /Continuar/i }));

    // Activar "Test con subtests" -> aparece paso 3 y aparece botón Continuar
    const stepper = screen.getByRole("navigation", { name: "Pasos de creación" });
    fireEvent.click(screen.getByRole("switch", { name: /Test con subtests/i }));
    expect(screen.getByText("Organiza los ítems en varios subtests.")).toBeVisible();
    expect(within(stepper).getAllByRole("button")).toHaveLength(3);

    fireEvent.click(screen.getByRole("button", { name: /Continuar/i }));
    expect(within(stepper).getByRole("button", { name: /Primer subtest/i })).toHaveAttribute(
      "aria-current",
      "step",
    );

    // Verificar volver atrás y desactivar "Test con subtests": paso 3 desaparece y se queda en paso 2
    fireEvent.click(screen.getByRole("button", { name: /Atrás/i }));
    fireEvent.click(screen.getByRole("switch", { name: /Test con subtests/i }));
    expect(within(stepper).getAllByRole("button")).toHaveLength(2);
    expect(within(stepper).getByRole("button", { name: /Primera versión/i })).toHaveAttribute(
      "aria-current",
      "step",
    );

    // Volver a activar "Test con subtests" y continuar al paso 3
    fireEvent.click(screen.getByRole("switch", { name: /Test con subtests/i }));
    fireEvent.click(screen.getByRole("button", { name: /Continuar/i }));

    // En paso 3, "Crear primer subtest" debe venir DESACTIVADO por defecto
    const initSubtestSwitch = screen.getByRole("switch", { name: /Crear primer subtest/i });
    expect(initSubtestSwitch).not.toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: /Crear e ir al editor/i }));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(subtestCalls).toBe(0);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/app/instrumentos/50");
      expect(router.state.location.search).toEqual({ revision: 110 });
    });

    unmount();
    queryClient.clear();
  });

  it("(c) con subtests y primer subtest: llama createSubtest con datos del formulario y navega con focus=subtest", async () => {
    let createdSubtestPayload: Record<string, unknown> | null = null;
    let testCalls = 0;
    let versionCalls = 0;
    let subtestCalls = 0;

    server.use(
      http.post(`${API}/tests`, () => {
        testCalls += 1;
        return HttpResponse.json(
          ok({
            id: 60,
            codigoTest: "BAT",
            nombreTest: "Batería Cognitiva",
            descripcion: null,
            creadoPorId: "u1",
            estado: "ACTIVO",
            creadoEn: "2026-06-26T10:00:00.000Z",
          }),
        );
      }),
      http.post(`${API}/tests/60/versions`, () => {
        versionCalls += 1;
        return HttpResponse.json(
          ok({
            id: 120,
            testId: 60,
            estrategiaCalificacionId: 1,
            numeroVersion: "v1.0",
            estado: "BORRADOR",
            instruccionesGenerales: null,
            tiempoLimiteSegundos: null,
            permiteAleatorizarSubtests: false,
            permiteAleatorizarItems: false,
            aprobadoPorId: null,
            aprobadoEn: null,
            publicadoEn: null,
            creadoPorId: "u1",
            creadoEn: "2026-06-26T10:05:00.000Z",
          }),
        );
      }),
      http.post(`${API}/test-versions/120/subtests`, async ({ request }) => {
        subtestCalls += 1;
        if (subtestCalls === 1) {
          return HttpResponse.json(
            {
              success: false,
              data: null,
              message: "Error temporal al crear subtest",
              error: "SERVER_ERROR",
              correlationId: "cid-err",
            },
            { status: 500 },
          );
        }
        createdSubtestPayload = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(
          ok({
            id: 301,
            versionTestId: 120,
            estrategiaCalificacionId: null,
            codigoSubtest: "SUB-1",
            nombreSubtest: "Razonamiento verbal",
            descripcion: null,
            instrucciones: null,
            numeroOrden: 1,
            tiempoLimiteSegundos: 600,
            permiteAleatorizarItems: false,
            permiteAleatorizarOpciones: true,
            esObligatorio: true,
            estado: "ACTIVO",
          }),
        );
      }),
    );

    const { router, onClose, queryClient, unmount } = renderWizard();

    expect(await screen.findByText("Crear nuevo test")).toBeVisible();
    fireEvent.change(screen.getByLabelText(/Código/i), { target: { value: "BAT" } });
    fireEvent.change(screen.getByLabelText(/Nombre del test/i), {
      target: { value: "Batería Cognitiva" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Continuar/i }));

    fireEvent.click(screen.getByRole("switch", { name: /Test con subtests/i }));
    fireEvent.click(screen.getByRole("button", { name: /Continuar/i }));

    fireEvent.click(screen.getByRole("switch", { name: /Crear primer subtest/i }));
    fireEvent.change(screen.getByLabelText(/Nombre del subtest/i), {
      target: { value: "Razonamiento verbal" },
    });
    fireEvent.change(screen.getByLabelText(/Tiempo \(s\)/i), {
      target: { value: "600" },
    });
    fireEvent.click(screen.getByRole("switch", { name: /Aleatorizar opciones/i }));

    // Primer intento falla en createSubtest
    fireEvent.click(screen.getByRole("button", { name: /Crear e ir al editor/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /El test y la versión ya fueron creados; puedes reintentar el primer subtest o continuar sin él/i,
    );

    // Reintento: no duplica test ni versión
    fireEvent.click(screen.getByRole("button", { name: /Crear e ir al editor/i }));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(testCalls).toBe(1);
    expect(versionCalls).toBe(1);
    expect(subtestCalls).toBe(2);
    expect(createdSubtestPayload).toEqual({
      code: "SUB-1",
      name: "Razonamiento verbal",
      description: null,
      instructions: null,
      order: 1,
      timeLimitSeconds: 600,
      randomizeItems: false,
      randomizeOptions: true,
      required: true,
      strategyId: null,
    });

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/app/instrumentos/60");
      expect(router.state.location.search).toEqual({ revision: 120, focus: "subtest" });
    });

    unmount();
    queryClient.clear();
  });

  it("(d) reintento en test simple tras fallo de createSubtest: excluye el test recién creado de duplicateTestCode, mantiene el botón habilitado y navega con focus=items", async () => {
    let testCalls = 0;
    let versionCalls = 0;
    let subtestCalls = 0;
    let createdSubtestPayload: Record<string, unknown> | null = null;

    server.use(
      http.post(`${API}/tests`, () => {
        testCalls += 1;
        return HttpResponse.json(
          ok({
            id: 70,
            codigoTest: "SIMPLE-RETRY",
            nombreTest: "Test Simple Reintento",
            descripcion: null,
            creadoPorId: "u1",
            estado: "ACTIVO",
            creadoEn: "2026-06-26T10:00:00.000Z",
          }),
        );
      }),
      http.post(`${API}/tests/70/versions`, () => {
        versionCalls += 1;
        return HttpResponse.json(
          ok({
            id: 130,
            testId: 70,
            estrategiaCalificacionId: 1,
            numeroVersion: "v1.0",
            estado: "BORRADOR",
            instruccionesGenerales: null,
            tiempoLimiteSegundos: null,
            permiteAleatorizarSubtests: false,
            permiteAleatorizarItems: false,
            aprobadoPorId: null,
            aprobadoEn: null,
            publicadoEn: null,
            creadoPorId: "u1",
            creadoEn: "2026-06-26T10:05:00.000Z",
          }),
        );
      }),
      http.post(`${API}/test-versions/130/subtests`, async ({ request }) => {
        subtestCalls += 1;
        if (subtestCalls === 1) {
          return HttpResponse.json(
            {
              success: false,
              data: null,
              message: "Error temporal al crear subtest",
              error: "SERVER_ERROR",
              correlationId: "cid-err-simple",
            },
            { status: 500 },
          );
        }
        createdSubtestPayload = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(
          ok({
            id: 302,
            versionTestId: 130,
            estrategiaCalificacionId: null,
            codigoSubtest: "SUB-1",
            nombreSubtest: "Test Simple Reintento",
            descripcion: null,
            instrucciones: null,
            numeroOrden: 1,
            tiempoLimiteSegundos: null,
            permiteAleatorizarItems: false,
            permiteAleatorizarOpciones: false,
            esObligatorio: true,
            estado: "ACTIVO",
          }),
        );
      }),
    );

    const { router, onClose, queryClient, rerenderWithExistingTests, unmount } = renderWizard({
      existingTests: [],
    });

    expect(await screen.findByText("Crear nuevo test")).toBeVisible();
    fireEvent.change(screen.getByLabelText(/Código/i), { target: { value: "SIMPLE-RETRY" } });
    fireEvent.change(screen.getByLabelText(/Nombre del test/i), {
      target: { value: "Test Simple Reintento" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Continuar/i }));

    // Primer intento en paso 2 (test simple): createTest y createVersion OK, falla createSubtest
    fireEvent.click(screen.getByRole("button", { name: /Crear e ir al editor/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /El test y la versión ya fueron creados; puedes reintentar la creación del subtest/i,
    );

    // Simula la actualización de caché de React Query que pasa el test recién creado en existingTests
    rerenderWithExistingTests([
      {
        id: 70,
        code: "SIMPLE-RETRY",
        name: "Test Simple Reintento",
        description: null,
        createdById: "u1",
        status: "ACTIVO",
        createdAt: "2026-06-26T10:00:00.000Z",
      },
    ]);

    expect(screen.queryByText(/Ya existe un test con este código/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Crear e ir al editor/i })).toBeEnabled();

    // Verifica también al volver al paso 1 que no marca duplicado ni bloquea Continuar
    fireEvent.click(screen.getByRole("button", { name: /Atrás/i }));
    expect(screen.queryByText(/Ya existe un test con este código/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Continuar/i })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: /Continuar/i }));

    const submitButton = screen.getByRole("button", { name: /Crear e ir al editor/i });
    expect(submitButton).toBeEnabled();
    fireEvent.click(submitButton);

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(testCalls).toBe(1);
    expect(versionCalls).toBe(1);
    expect(subtestCalls).toBe(2);
    expect(createdSubtestPayload).toEqual({
      code: "SUB-1",
      name: "Test Simple Reintento",
      description: null,
      instructions: null,
      order: 1,
      timeLimitSeconds: null,
      randomizeItems: false,
      randomizeOptions: false,
      required: true,
      strategyId: null,
    });

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/app/instrumentos/70");
      expect(router.state.location.search).toEqual({ revision: 130, focus: "items" });
    });

    unmount();
    queryClient.clear();
  });
});
