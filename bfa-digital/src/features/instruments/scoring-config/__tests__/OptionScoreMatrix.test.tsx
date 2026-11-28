import { type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import { useStaffAuth } from "../../../../store/staffAuth";
import { server } from "../../../../test/msw/server";
import { createCleanDocument } from "../../document/__tests__/fixtures";
import type { VersionDocument } from "../../document/types";
import { OptionScoreMatrix } from "../OptionScoreMatrix";

const API = "http://localhost:8080";

const ok = <T,>(data: T) => ({
  success: true,
  data,
  message: "Operación completada",
  error: null,
  correlationId: "cid-matrix-test",
});

function renderWithQuery(ui: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 5 * 60_000 },
    },
  });
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return {
    queryClient,
    ...render(ui, { wrapper: Wrapper }),
  };
}

const ACTIVE_DIM_1 = {
  id: 101,
  versionTestId: 10,
  subtestId: null,
  codigoDimension: "EXT",
  nombreDimension: "Extraversión",
  descripcion: null,
  ordenPresentacion: 1,
  puntajeMinimo: null,
  puntajeMaximo: null,
  activa: true,
  creadoEn: "2026-11-28T06:00:00.000Z",
};

const INACTIVE_DIM = {
  id: 102,
  versionTestId: 10,
  subtestId: null,
  codigoDimension: "OCULTA",
  nombreDimension: "Escala inactiva",
  descripcion: null,
  ordenPresentacion: 2,
  puntajeMinimo: null,
  puntajeMaximo: null,
  activa: false,
  creadoEn: "2026-11-28T06:00:00.000Z",
};

const MATRIX_RULE = {
  id: 88,
  versionTestId: 10,
  subtestId: 20,
  itemId: null,
  estrategiaCalificacionId: 2,
  tipoRegla: "OPCION_DIMENSION",
  prioridad: 1,
  activa: true,
  estado: "BORRADOR",
  parametros: "{}",
  observacion: null,
  creadoPorId: "u1",
  creadoEn: "2026-11-28T06:00:00.000Z",
  aprobadoPorId: null,
  aprobadoEn: null,
};

describe("OptionScoreMatrix (F4)", () => {
  beforeEach(() => {
    useStaffAuth.getState().setSession({
      token: "staff-jwt",
      expiresAt: null,
      user: {
        id: "u1",
        username: "psicologo",
        roles: ["PSICOLOGO"],
        permissions: ["TEST_CREAR", "CALIFICACION_CONFIGURAR"],
      },
    });
  });

  afterEach(() => {
    useStaffAuth.getState().clear();
  });

  it("muestra avisos de CLAVE_SIMPLE y opciones sin guardar, y remite al panel Escalas si no hay dimensiones activas", async () => {
    server.use(
      http.get(`${API}/test-versions/10/dimensions`, () => HttpResponse.json(ok([INACTIVE_DIM]))),
      http.get(`${API}/subtests/20/scoring-rules`, () => HttpResponse.json(ok([MATRIX_RULE]))),
    );

    const baseDoc = createCleanDocument();
    const subtestWithUnsavedOption = {
      ...baseDoc.subtests[0]!,
      items: [
        {
          ...baseDoc.subtests[0]!.items[0]!,
          options: [
            ...baseDoc.subtests[0]!.items[0]!.options,
            {
              id: null,
              draftId: "opt-new",
              sourceId: null,
              status: "CREATED" as const,
              code: "C",
              text: "Nueva",
              order: 3,
              ordinalValue: null,
              images: [],
            },
          ],
        },
      ],
    };

    renderWithQuery(
      <OptionScoreMatrix
        document={baseDoc}
        subtest={subtestWithUnsavedOption}
        readOnly={false}
        canConfigureScoring={true}
        strategyType="CLAVE_SIMPLE"
      />,
    );

    expect(screen.getByText(/CLAVE_SIMPLE/i)).toBeInTheDocument();
    expect(
      screen.getByText("Guarda la versión antes de editar la matriz"),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(/Configura al menos una escala en el panel/i),
    ).toBeInTheDocument();
  });

  it('permite crear regla OPCION_DIMENSION cuando no existe y la deshabilita si strategyId es null', async () => {
    const rulesStore: Array<typeof MATRIX_RULE> = [];
    let createdPayload: Record<string, unknown> | null = null;

    server.use(
      http.get(`${API}/test-versions/10/dimensions`, () => HttpResponse.json(ok([ACTIVE_DIM_1]))),
      http.get(`${API}/subtests/20/scoring-rules`, () => HttpResponse.json(ok(rulesStore))),
      http.post(`${API}/subtests/20/scoring-rules`, async ({ request }) => {
        createdPayload = (await request.json()) as Record<string, unknown>;
        rulesStore.push(MATRIX_RULE);
        return HttpResponse.json(ok(MATRIX_RULE));
      }),
      http.get(`${API}/scoring-rules/88/option-scores`, () => HttpResponse.json(ok([]))),
    );

    const docWithoutStrategy: VersionDocument = {
      ...createCleanDocument(),
      version: { ...createCleanDocument().version, strategyId: null },
    };

    const { rerender } = renderWithQuery(
      <OptionScoreMatrix
        document={docWithoutStrategy}
        subtest={docWithoutStrategy.subtests[0]!}
        readOnly={false}
        canConfigureScoring={true}
      />,
    );

    const disabledBtn = await screen.findByRole("button", { name: "Crear regla de matriz" });
    expect(disabledBtn).toBeDisabled();

    const docWithStrategy = createCleanDocument();
    rerender(
      <OptionScoreMatrix
        document={docWithStrategy}
        subtest={docWithStrategy.subtests[0]!}
        readOnly={false}
        canConfigureScoring={true}
      />,
    );

    const createBtn = await screen.findByRole("button", { name: "Crear regla de matriz" });
    expect(createBtn).toBeEnabled();
    fireEvent.click(createBtn);

    await waitFor(() => {
      expect(createdPayload).toEqual({
        strategyId: 1,
        ruleType: "OPCION_DIMENSION",
        parametersJson: "{}",
      });
    });

    expect(await screen.findByLabelText("Puntaje IT-1 opción A escala EXT")).toBeInTheDocument();
  });

  it("guarda matriz preservando weight/active de filas existentes, omitiendo weight en nuevas, y conservando filas no visibles en grilla", async () => {
    const initialScores = [
      // Fila visible en grilla (opción 40, dimensión activa 101) con weight=2 y active=false
      {
        id: 1,
        reglaCalificacionId: 88,
        opcionId: 40,
        dimensionResultadoId: 101,
        puntaje: 1.5,
        peso: 2,
        activa: false,
      },
      // Fila NO visible en grilla (dimensión inactiva 102) -> debe conservarse en PUT
      {
        id: 2,
        reglaCalificacionId: 88,
        opcionId: 40,
        dimensionResultadoId: 102,
        puntaje: 3,
        peso: 1.5,
        activa: true,
      },
      // Fila NO visible en grilla (opción 999 de otro ítem/eliminada) -> debe conservarse en PUT
      {
        id: 3,
        reglaCalificacionId: 88,
        opcionId: 999,
        dimensionResultadoId: 101,
        puntaje: 4,
        peso: 1,
        activa: true,
      },
    ];

    let capturedPutBody: { rows: Array<Record<string, unknown>> } | null = null;

    server.use(
      http.get(`${API}/test-versions/10/dimensions`, () =>
        HttpResponse.json(ok([ACTIVE_DIM_1, INACTIVE_DIM])),
      ),
      http.get(`${API}/subtests/20/scoring-rules`, () => HttpResponse.json(ok([MATRIX_RULE]))),
      http.get(`${API}/scoring-rules/88/option-scores`, () =>
        HttpResponse.json(ok(initialScores)),
      ),
      http.put(`${API}/scoring-rules/88/option-scores`, async ({ request }) => {
        capturedPutBody = (await request.json()) as { rows: Array<Record<string, unknown>> };
        return HttpResponse.json(
          ok(
            capturedPutBody.rows.map((r, idx) => ({
              id: 500 + idx,
              reglaCalificacionId: 88,
              opcionId: r.optionId,
              dimensionResultadoId: r.dimensionId,
              puntaje: r.score,
              peso: r.weight ?? 1,
              activa: r.active ?? true,
            })),
          ),
        );
      }),
    );

    const doc = createCleanDocument();
    renderWithQuery(
      <OptionScoreMatrix
        document={doc}
        subtest={doc.subtests[0]!}
        readOnly={false}
        canConfigureScoring={true}
      />,
    );

    const inputA = await screen.findByLabelText("Puntaje IT-1 opción A escala EXT");
    const inputB = screen.getByLabelText("Puntaje IT-1 opción B escala EXT");
    expect(inputA).toHaveValue(1.5);
    expect(inputB).toHaveValue(null);

    // Validación de decimales (>2 decimales bloquea guardado)
    fireEvent.change(inputB, { target: { value: "2.123" } });
    expect(screen.getByRole("button", { name: "Guardar matriz" })).toBeDisabled();

    // Descartar cambios restaura el valor del servidor
    fireEvent.click(screen.getByRole("button", { name: "Descartar cambios" }));
    expect(inputB).toHaveValue(null);

    // Editar fila existente A -> 2.25 y nueva fila B -> 1
    fireEvent.change(inputA, { target: { value: "2.25" } });
    fireEvent.change(inputB, { target: { value: "1" } });

    fireEvent.click(screen.getByRole("button", { name: "Guardar matriz" }));

    await waitFor(() => {
      expect(screen.getByText("Matriz guardada correctamente.")).toBeInTheDocument();
    });

    expect(capturedPutBody).toEqual({
      rows: [
        {
          optionId: 40,
          dimensionId: 101,
          score: 2.25,
          weight: 2,
          active: false,
        },
        {
          optionId: 41,
          dimensionId: 101,
          score: 1,
        },
        {
          optionId: 40,
          dimensionId: 102,
          score: 3,
          weight: 1.5,
          active: true,
        },
        {
          optionId: 999,
          dimensionId: 101,
          score: 4,
          weight: 1,
          active: true,
        },
      ],
    });
  });

  it("un segundo guardado parte de las filas devueltas por el PUT aunque la recarga siga pendiente", async () => {
    let getCalls = 0;
    const putBodies: Array<{ rows: Array<Record<string, unknown>> }> = [];
    server.use(
      http.get(`${API}/test-versions/10/dimensions`, () => HttpResponse.json(ok([ACTIVE_DIM_1]))),
      http.get(`${API}/subtests/20/scoring-rules`, () => HttpResponse.json(ok([MATRIX_RULE]))),
      http.get(`${API}/scoring-rules/88/option-scores`, async () => {
        getCalls += 1;
        // La recarga posterior al PUT no termina nunca: simula una red lenta.
        if (getCalls > 1) await new Promise(() => {});
        return HttpResponse.json(ok([]));
      }),
      http.put(`${API}/scoring-rules/88/option-scores`, async ({ request }) => {
        const body = (await request.json()) as { rows: Array<Record<string, unknown>> };
        putBodies.push(body);
        return HttpResponse.json(
          ok(body.rows.map((r, idx) => ({
            id: 700 + idx, reglaCalificacionId: 88, opcionId: r.optionId,
            dimensionResultadoId: r.dimensionId, puntaje: r.score, peso: r.weight ?? 1, activa: r.active ?? true,
          }))),
        );
      }),
    );

    const doc = createCleanDocument();
    renderWithQuery(
      <OptionScoreMatrix document={doc} subtest={doc.subtests[0]!} readOnly={false} canConfigureScoring />,
    );

    fireEvent.change(await screen.findByLabelText("Puntaje IT-1 opción A escala EXT"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar matriz" }));
    await waitFor(() => expect(putBodies).toHaveLength(1));
    await screen.findByText("Matriz guardada correctamente.");

    fireEvent.change(screen.getByLabelText("Puntaje IT-1 opción B escala EXT"), { target: { value: "2" } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Guardar matriz" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Guardar matriz" }));
    await waitFor(() => expect(putBodies).toHaveLength(2));

    const second = putBodies[1]!.rows.map((r) => [r.optionId, r.score]);
    expect(second).toEqual(expect.arrayContaining([[40, 1], [41, 2]]));
  });

  it("una regla ligada a un ítem solo muestra las opciones de ese ítem", async () => {
    server.use(
      http.get(`${API}/test-versions/10/dimensions`, () => HttpResponse.json(ok([ACTIVE_DIM_1]))),
      http.get(`${API}/subtests/20/scoring-rules`, () =>
        HttpResponse.json(ok([{ ...MATRIX_RULE, itemId: 31 }])),
      ),
      http.get(`${API}/scoring-rules/88/option-scores`, () => HttpResponse.json(ok([]))),
    );

    const doc = createCleanDocument();
    renderWithQuery(
      <OptionScoreMatrix document={doc} subtest={doc.subtests[0]!} readOnly={false} canConfigureScoring />,
    );

    await waitFor(() => expect(screen.queryByText(/Cargando/)).not.toBeInTheDocument());
    expect(screen.queryByLabelText("Puntaje IT-1 opción A escala EXT")).not.toBeInTheDocument();
  });
});
