import { type ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { useStaffAuth } from "../../../../store/staffAuth";
import { server } from "../../../../test/msw/server";
import { createCleanDocument } from "../../document/__tests__/fixtures";
import type { VersionDocument } from "../../document/types";
import { DimensionsPanel } from "../DimensionsPanel";

const API = "http://localhost:8080";

const ok = <T,>(data: T) => ({
  success: true,
  data,
  message: "Operación completada",
  error: null,
  correlationId: "cid-dim-test",
});

interface WireDimension {
  id: number;
  versionTestId: number;
  subtestId: number | null;
  codigoDimension: string;
  nombreDimension: string;
  descripcion: string | null;
  ordenPresentacion: number;
  puntajeMinimo: number | null;
  puntajeMaximo: number | null;
  activa: boolean;
  creadoEn: string;
}

function makeWireDimension(overrides: Partial<WireDimension> = {}): WireDimension {
  return {
    id: 101,
    versionTestId: 10,
    subtestId: 20,
    codigoDimension: "DIM-MEM",
    nombreDimension: "Memoria Visual",
    descripcion: "Escala asociada a memoria",
    ordenPresentacion: 1,
    puntajeMinimo: 0,
    puntajeMaximo: 30,
    activa: true,
    creadoEn: "2026-11-28T06:00:00.000Z",
    ...overrides,
  };
}

function renderWithQuery(ui: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 5 * 60_000 },
    },
  });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

describe("DimensionsPanel (F3)", () => {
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
        username: "psicologo",
        roles: ["PSICOLOGO"],
        permissions: ["TEST_CREAR", "CALIFICACION_CONFIGURAR"],
      },
    });
  });

  afterEach(() => {
    useStaffAuth.getState().clear();
  });

  it("permite dar de alta una escala ordenada con default max+1 y valida min <= max", async () => {
    const store: WireDimension[] = [
      makeWireDimension({
        id: 102,
        codigoDimension: "DIM-2",
        nombreDimension: "Segunda",
        ordenPresentacion: 3,
        subtestId: null,
        minScore: undefined,
      } as Partial<WireDimension>),
    ];
    let capturedCreateBody: Record<string, unknown> | null = null;

    server.use(
      http.get(`${API}/test-versions/10/dimensions`, () => HttpResponse.json(ok(store))),
      http.post(`${API}/test-versions/10/dimensions`, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        capturedCreateBody = body;
        const created = makeWireDimension({
          id: 103,
          codigoDimension: String(body.code),
          nombreDimension: String(body.name),
          descripcion: (body.description as string | null) ?? null,
          subtestId: (body.subtestId as number | null) ?? null,
          ordenPresentacion: Number(body.order),
          puntajeMinimo: (body.minScore as number | null) ?? null,
          puntajeMaximo: (body.maxScore as number | null) ?? null,
          activa: Boolean(body.active ?? true),
        });
        store.push(created);
        return HttpResponse.json(ok(created));
      }),
    );

    const doc = createCleanDocument();
    renderWithQuery(
      <DimensionsPanel document={doc} readOnly={false} canConfigureScoring={true} />,
    );

    expect(await screen.findByText("DIM-2")).toBeInTheDocument();
    expect(screen.getByText(/Toda la versión/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Nueva escala/i }));

    expect(screen.getByLabelText("Orden")).toHaveValue(4);
    const form = screen.getByRole("button", { name: "Crear escala" }).closest("form")!;
    expect(form.querySelector(".lg\\:grid-cols-4")).toBeNull();
    expect(form.querySelector(".sm\\:grid-cols-3")).toBeNull();
    expect(form.querySelectorAll(".sm\\:grid-cols-2").length).toBeGreaterThanOrEqual(2);

    fireEvent.change(screen.getByLabelText(/Código/i), { target: { value: "ESC-RAZ" } });
    fireEvent.change(screen.getByLabelText(/Nombre/i), { target: { value: "Razonamiento" } });
    fireEvent.change(screen.getByLabelText(/Subtest asociado/i), { target: { value: "20" } });
    fireEvent.change(screen.getByLabelText(/Puntaje mínimo/i), { target: { value: "10" } });
    fireEvent.change(screen.getByLabelText(/Puntaje máximo/i), { target: { value: "5" } });

    expect(
      screen.getByText("El puntaje mínimo no puede ser mayor que el puntaje máximo."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Crear escala" })).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/Puntaje máximo/i), { target: { value: "50" } });
    fireEvent.click(screen.getByRole("button", { name: "Crear escala" }));

    await waitFor(() => {
      expect(screen.getByText("ESC-RAZ")).toBeInTheDocument();
    });

    expect(capturedCreateBody).toMatchObject({
      code: "ESC-RAZ",
      name: "Razonamiento",
      subtestId: 20,
      order: 4,
      minScore: 10,
      maxScore: 50,
      active: true,
    });
  });

  it("en edición bloquea quitar subtest o límites existentes con el texto de ayuda requerido", async () => {
    const dim = makeWireDimension({
      id: 101,
      subtestId: 20,
      puntajeMinimo: 0,
      puntajeMaximo: 40,
    });

    server.use(
      http.get(`${API}/test-versions/10/dimensions`, () => HttpResponse.json(ok([dim]))),
    );

    renderWithQuery(
      <DimensionsPanel
        document={createCleanDocument()}
        readOnly={false}
        canConfigureScoring={true}
      />,
    );

    expect(await screen.findByText("DIM-MEM")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Editar/i }));

    const noneOption = screen.getByRole("option", { name: "Ninguno" }) as HTMLOptionElement;
    expect(noneOption.disabled).toBe(true);
    expect(
      screen.getAllByText("Para quitar este valor, desactiva la escala y crea otra").length,
    ).toBeGreaterThanOrEqual(1);

    fireEvent.change(screen.getByLabelText(/Puntaje mínimo/i), { target: { value: "" } });
    expect(screen.getByRole("button", { name: "Guardar cambios" })).toBeDisabled();
  });

  it("no elimina una escala que usa un baremo del borrador y lo nombra", async () => {
    let deleteCalled = false;
    server.use(
      http.get(`${API}/test-versions/10/dimensions`, () =>
        HttpResponse.json(ok([makeWireDimension({ id: 201, codigoDimension: "ESC-BAR", nombreDimension: "Con baremo" })])),
      ),
      http.delete(`${API}/dimensions/201`, () => {
        deleteCalled = true;
        return HttpResponse.json(ok(null));
      }),
    );
    const doc = createCleanDocument();
    doc.baremos[0] = { ...doc.baremos[0]!, id: null, status: "CREATED", code: "BAR-ESC", dimensionId: 201 };

    renderWithQuery(<DimensionsPanel document={doc} readOnly={false} canConfigureScoring />);

    expect(await screen.findByText("ESC-BAR")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Eliminar escala ESC-BAR" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Eliminar escala" }));

    expect(await screen.findByText(/la usan los baremos BAR-ESC/)).toBeInTheDocument();
    expect(deleteCalled).toBe(false);
  });

  it("si DELETE responde 409 muestra el mensaje y desactiva la escala con PATCH {active:false}", async () => {
    const store: WireDimension[] = [
      makeWireDimension({ id: 201, codigoDimension: "ESC-USO", nombreDimension: "En uso" }),
    ];
    let patchPayload: Record<string, unknown> | null = null;

    server.use(
      http.get(`${API}/test-versions/10/dimensions`, () => HttpResponse.json(ok(store))),
      http.delete(`${API}/dimensions/201`, () =>
        HttpResponse.json(
          {
            success: false,
            data: null,
            error: { code: "CONFLICT", message: "La dimensión está referenciada" },
          },
          { status: 409 },
        ),
      ),
      http.patch(`${API}/dimensions/201`, async ({ request }) => {
        patchPayload = (await request.json()) as Record<string, unknown>;
        store[0] = { ...store[0]!, activa: false };
        return HttpResponse.json(ok(store[0]));
      }),
    );

    renderWithQuery(
      <DimensionsPanel
        document={createCleanDocument()}
        readOnly={false}
        canConfigureScoring={true}
      />,
    );

    expect(await screen.findByText("ESC-USO")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Eliminar escala ESC-USO" }));

    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Eliminar escala" }));

    await waitFor(() => {
      expect(
        screen.getByText("La escala está en uso; se desactivó en su lugar."),
      ).toBeInTheDocument();
    });
    expect(patchPayload).toEqual({ active: false });
    expect(await screen.findByText("Inactiva")).toBeInTheDocument();
  });

  it('ejecuta "Crear una escala por subtest" solo para subtests guardados sin escala y avisa si hay subtests nuevos', async () => {
    const store: WireDimension[] = [
      makeWireDimension({
        id: 101,
        subtestId: 20,
        codigoDimension: "MEM",
        nombreDimension: "Memoria Visual",
        ordenPresentacion: 2,
      }),
    ];
    const createdBodies: Array<Record<string, unknown>> = [];

    server.use(
      http.get(`${API}/test-versions/10/dimensions`, () => HttpResponse.json(ok(store))),
      http.post(`${API}/test-versions/10/dimensions`, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        createdBodies.push(body);
        const created = makeWireDimension({
          id: 300 + createdBodies.length,
          codigoDimension: String(body.code),
          nombreDimension: String(body.name),
          subtestId: Number(body.subtestId),
          ordenPresentacion: Number(body.order),
          puntajeMinimo: null,
          puntajeMaximo: null,
        });
        store.push(created);
        return HttpResponse.json(ok(created));
      }),
    );

    const baseDoc = createCleanDocument();
    const doc: VersionDocument = {
      ...baseDoc,
      subtests: [
        baseDoc.subtests[0]!,
        {
          ...baseDoc.subtests[0]!,
          id: 21,
          draftId: "sub-21",
          code: "RAZ",
          name: "Razonamiento Abstracto",
          order: 2,
          items: [],
        },
        {
          ...baseDoc.subtests[0]!,
          id: null,
          draftId: "sub-new",
          status: "CREATED",
          code: "NUEVO",
          name: "Subtest Nuevo",
          order: 3,
          items: [],
        },
      ],
    };

    renderWithQuery(
      <DimensionsPanel document={doc} readOnly={false} canConfigureScoring={true} />,
    );

    expect(
      await screen.findByText("Guarda la versión para asociar escalas a subtests nuevos"),
    ).toBeInTheDocument();
    expect(await screen.findByText("MEM")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Crear una escala por subtest" }));

    await waitFor(() => {
      expect(screen.getByText("Se creó 1 escala a partir de los subtests.")).toBeInTheDocument();
    });

    expect(createdBodies).toEqual([
      {
        code: "RAZ",
        name: "Razonamiento Abstracto",
        subtestId: 21,
        order: 3,
        active: true,
      },
    ]);
  });

  it("deshabilita acciones cuando readOnly o !canConfigureScoring", async () => {
    server.use(
      http.get(`${API}/test-versions/10/dimensions`, () =>
        HttpResponse.json(ok([makeWireDimension()])),
      ),
    );

    renderWithQuery(
      <DimensionsPanel
        document={createCleanDocument()}
        readOnly={true}
        canConfigureScoring={true}
      />,
    );

    expect(await screen.findByText("DIM-MEM")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Nueva escala" })).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Crear una escala por subtest" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: /Editar/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Eliminar escala DIM-MEM" })).toBeDisabled();
  });
});
