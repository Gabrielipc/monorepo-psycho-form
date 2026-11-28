import { type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import { useStaffAuth } from "../../../../store/staffAuth";
import { server } from "../../../../test/msw/server";
import { createCleanDocument } from "../../document/__tests__/fixtures";
import { RuleParametersEditor } from "../RuleParametersEditor";

const API = "http://localhost:8080";

const ok = <T,>(data: T) => ({
  success: true,
  data,
  message: "Operación completada",
  error: null,
  correlationId: "cid-rule-test",
});

function renderWithQuery(ui: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 5 * 60_000 },
    },
  });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

describe("RuleParametersEditor (F8a)", () => {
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

  it("valida que parametersJson sea un objeto JSON y envía PATCH /scoring-rules/{id} con todos los campos requeridos", async () => {
    const wireRules = [
      {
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
        observacion: "Regla principal",
        creadoPorId: "u1",
        creadoEn: "2026-11-28T06:00:00.000Z",
        aprobadoPorId: null,
        aprobadoEn: null,
      },
    ];
    let capturedPatch: Record<string, unknown> | null = null;

    server.use(
      http.get(`${API}/subtests/20/scoring-rules`, () => HttpResponse.json(ok(wireRules))),
      http.patch(`${API}/scoring-rules/80`, async ({ request }) => {
        capturedPatch = (await request.json()) as Record<string, unknown>;
        wireRules[0] = {
          ...wireRules[0]!,
          parametros: String(capturedPatch.parametersJson),
        };
        return HttpResponse.json(ok(wireRules[0]));
      }),
    );

    const doc = createCleanDocument();
    renderWithQuery(
      <RuleParametersEditor
        subtest={doc.subtests[0]!}
        readOnly={false}
        canConfigureScoring={true}
      />,
    );

    const textarea = await screen.findByLabelText("Parámetros JSON (regla #80)");
    const saveBtn = screen.getByRole("button", { name: "Guardar parámetros" });
    expect(screen.getByText("CLAVE_ITEM")).toBeInTheDocument();
    expect(screen.getByText("Prioridad 1")).toBeInTheDocument();
    expect(screen.getByText("Activa · BORRADOR")).toBeInTheDocument();

    // JSON inválido
    fireEvent.change(textarea, { target: { value: "{invalido" } });
    expect(screen.getByText(/JSON inválido/i)).toBeInTheDocument();
    expect(saveBtn).toBeDisabled();

    // Array JSON (no objeto)
    fireEvent.change(textarea, { target: { value: "[1, 2, 3]" } });
    expect(screen.getByText(/deben ser un objeto JSON/i)).toBeInTheDocument();
    expect(saveBtn).toBeDisabled();

    // Primitivo JSON (no objeto)
    fireEvent.change(textarea, { target: { value: '"texto"' } });
    expect(screen.getByText(/deben ser un objeto JSON/i)).toBeInTheDocument();
    expect(saveBtn).toBeDisabled();

    // Objeto JSON válido
    fireEvent.change(textarea, {
      target: { value: '{"factorAzar":0.25,"invertidos":["IT-2"]}' },
    });
    expect(saveBtn).toBeEnabled();
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(screen.getByText("Parámetros guardados correctamente.")).toBeInTheDocument();
    });

    expect(capturedPatch).toEqual({
      strategyId: 1,
      ruleType: "CLAVE_ITEM",
      itemId: null,
      priority: 1,
      parametersJson: JSON.stringify({ factorAzar: 0.25, invertidos: ["IT-2"] }, null, 2),
      observation: "Regla principal",
    });
  });

  it("reporta bloqueo si strategyId es null en la regla y deshabilita Guardar", async () => {
    server.use(
      http.get(`${API}/subtests/20/scoring-rules`, () =>
        HttpResponse.json(
          ok([
            {
              id: 81,
              versionTestId: 10,
              subtestId: 20,
              itemId: null,
              estrategiaCalificacionId: null,
              tipoRegla: "LIKERT",
              prioridad: 2,
              activa: true,
              estado: "BORRADOR",
              parametros: "{}",
              observacion: null,
              creadoPorId: "u1",
              creadoEn: "2026-11-28T06:00:00.000Z",
              aprobadoPorId: null,
              aprobadoEn: null,
            },
          ]),
        ),
      ),
    );

    const doc = createCleanDocument();
    renderWithQuery(
      <RuleParametersEditor
        subtest={doc.subtests[0]!}
        readOnly={false}
        canConfigureScoring={true}
      />,
    );

    expect(
      await screen.findByText(/Esta regla no tiene estrategia asignada/i),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardar parámetros" })).toBeDisabled();
  });
});
