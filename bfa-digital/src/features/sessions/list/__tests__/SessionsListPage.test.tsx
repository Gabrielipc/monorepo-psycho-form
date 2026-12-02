import { afterEach, describe, expect, it } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createMemoryHistory, createRootRoute, createRouter } from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";

import sessionsFixture from "../../../../api/schemas/__fixtures__/sessions/sessions.json";
import { SessionSchema } from "../../../../api/schemas/sessions";
import { Toaster } from "../../../../app/components/ui/sonner";
import { TooltipProvider } from "../../../../app/components/ui/tooltip";
import { PERMISSIONS } from "../../../../store/permissions";
import { useStaffAuth } from "../../../../store/staffAuth";
import { server } from "../../../../test/msw/server";
import { SessionsListPage, filterSessions } from "../SessionsListPage";

const API = "http://localhost:8080";
const sessions = sessionsFixture.map((s) => SessionSchema.parse(s));

function ensureBrowserStubs(): void {
  if (typeof window.matchMedia !== "function") {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }),
    });
  }
}

describe("filterSessions", () => {
  it("filtra por rango de fecha programada (inclusive) y por versión", () => {
    const withDates = [
      { ...sessions[0], id: 1, scheduledStart: "2026-11-24T09:00:00", versionTestId: 10 },
      { ...sessions[0], id: 2, scheduledStart: "2026-11-26T09:00:00", versionTestId: 11 },
      { ...sessions[0], id: 3, scheduledStart: "2026-11-28T09:00:00", versionTestId: 10 },
    ];
    expect(filterSessions(withDates, "", "ALL", { from: "2026-11-25" }).map((s) => s.id)).toEqual([2, 3]);
    expect(filterSessions(withDates, "", "ALL", { to: "2026-11-26" }).map((s) => s.id)).toEqual([1, 2]);
    expect(filterSessions(withDates, "", "ALL", { from: "2026-11-24", to: "2026-11-24" }).map((s) => s.id)).toEqual([1]);
    expect(filterSessions(withDates, "", "ALL", { versionId: 10 }).map((s) => s.id)).toEqual([1, 3]);
    expect(filterSessions(withDates, "", "ALL").map((s) => s.id)).toEqual([1, 2, 3]);
  });
});

async function renderList() {
  ensureBrowserStubs();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const rootRoute = createRootRoute({
    component: () => (
      <TooltipProvider>
        <SessionsListPage />
        <Toaster />
      </TooltipProvider>
    ),
  });
  const router = createRouter({ routeTree: rootRoute, history: createMemoryHistory({ initialEntries: ["/"] }) });
  await router.load();
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

describe("SessionsListPage", () => {
  afterEach(() => useStaffAuth.setState({ user: null }));

  it("ofrece Reanudar configuración solo para PROGRAMADA y con SESION_CREAR; siempre Ver detalle", async () => {
    useStaffAuth.setState({
      user: { id: "u", username: "u", roles: [], permissions: [PERMISSIONS.SESION_CREAR] },
    });
    server.use(http.get(`${API}/sesiones`, () => HttpResponse.json({ success: true, data: sessionsFixture, message: "OK", error: null })));
    await renderList();
    await screen.findByText("Evaluación Ingreso 2026");

    const resume = screen.getAllByRole("link", { name: /reanudar configuración de/i });
    expect(resume).toHaveLength(sessions.filter((s) => s.status === "PROGRAMADA").length);
    expect(resume[0].getAttribute("href")).toContain("sessionId=1");
    expect(screen.getAllByRole("link", { name: /ver detalle de/i })).toHaveLength(sessions.length);
  });

  it("sin SESION_CREAR no ofrece reanudar ni editar y el filtro de fecha puede vaciar la lista", async () => {
    useStaffAuth.setState({ user: { id: "u", username: "u", roles: [], permissions: [PERMISSIONS.SESION_APLICAR] } });
    server.use(http.get(`${API}/sesiones`, () => HttpResponse.json({ success: true, data: sessionsFixture, message: "OK", error: null })));
    await renderList();
    await screen.findByText("Evaluación Ingreso 2026");
    expect(screen.queryByRole("link", { name: /reanudar configuración/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /editar sesión/i })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Programada desde"), { target: { value: "2030-01-01" } });
    await waitFor(() => expect(screen.getByText("Sin resultados para este filtro")).toBeInTheDocument());
  });

  it("muestra Editar solo para PROGRAMADA, ABIERTA y PAUSADA (no CERRADA ni CANCELADA)", async () => {
    useStaffAuth.setState({
      user: { id: "u", username: "u", roles: [], permissions: [PERMISSIONS.SESION_CREAR] },
    });
    const allStates = [
      { ...sessionsFixture[0], id: 1, codigoSesion: "SES-PROG", estado: "PROGRAMADA" },
      { ...sessionsFixture[0], id: 2, codigoSesion: "SES-ABIE", estado: "ABIERTA" },
      { ...sessionsFixture[0], id: 3, codigoSesion: "SES-PAUS", estado: "PAUSADA" },
      { ...sessionsFixture[0], id: 4, codigoSesion: "SES-CERR", estado: "CERRADA" },
      { ...sessionsFixture[0], id: 5, codigoSesion: "SES-CANC", estado: "CANCELADA" },
    ];
    server.use(
      http.get(`${API}/sesiones`, () => HttpResponse.json({ success: true, data: allStates, message: "OK", error: null })),
    );
    await renderList();
    await screen.findByText("SES-PROG");

    expect(screen.getByRole("button", { name: "Editar sesión SES-PROG" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Editar sesión SES-ABIE" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Editar sesión SES-PAUS" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Editar sesión SES-CERR" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Editar sesión SES-CANC" })).not.toBeInTheDocument();
  });

  it("edita sesión: precarga datos, valida fin > inicio, envía PUT, actualiza la lista y mantiene diálogo en 409", async () => {
    useStaffAuth.setState({
      user: { id: "u", username: "u", roles: [], permissions: [PERMISSIONS.SESION_CREAR] },
    });
    let currentSessions: Array<Record<string, unknown>> = structuredClone(sessionsFixture);
    let capturedRequest: { method: string; pathname: string; body: Record<string, unknown> } | null = null;
    let returnConflict = true;

    server.use(
      http.get(`${API}/sesiones`, () =>
        HttpResponse.json({ success: true, data: currentSessions, message: "OK", error: null }),
      ),
      http.put(`${API}/sesiones/:id`, async ({ params, request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        capturedRequest = { method: request.method, pathname: new URL(request.url).pathname, body };
        if (returnConflict) {
          return HttpResponse.json(
            {
              success: false,
              data: null,
              error: { code: "CONFLICT", message: "El código de sesión ya existe." },
            },
            { status: 409 },
          );
        }
        currentSessions = currentSessions.map((s) =>
          s.id === Number(params.id)
            ? {
                ...s,
                codigoSesion: String(body.code),
                nombreSesion: String(body.name),
                descripcion: (body.description as string | null) ?? null,
                inicioProgramado: String(body.scheduledStart),
                finProgramado: (body.scheduledEnd as string | null) ?? null,
                ubicacion: (body.location as string | null) ?? null,
              }
            : s,
        );
        return HttpResponse.json({
          success: true,
          data: currentSessions.find((s) => s.id === Number(params.id)),
          message: "OK",
          error: null,
        });
      }),
    );

    await renderList();
    await screen.findByText("Evaluación Ingreso 2026");

    fireEvent.click(screen.getByRole("button", { name: "Editar sesión SES-2026-01" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Editar sesión" })).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/código/i)).toHaveValue("SES-2026-01");
    expect(within(dialog).getByLabelText(/nombre/i)).toHaveValue("Evaluación Ingreso 2026");
    expect(within(dialog).getByLabelText(/ubicación/i)).toHaveValue("Laboratorio 2");
    expect(within(dialog).getByLabelText(/descripción/i)).toHaveValue("Aplicación matutina grupo A");

    const startInput = within(dialog).getByLabelText(/inicio programado/i) as HTMLInputElement;
    const endInput = within(dialog).getByLabelText(/fin programado/i) as HTMLInputElement;
    expect(startInput.value).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    expect(endInput.value).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);

    // Validación cliente: fin debe ser posterior a inicio
    fireEvent.change(endInput, { target: { value: startInput.value } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Guardar cambios" }));
    expect(
      await within(dialog).findByText("La fecha y hora de fin deben ser posteriores al inicio."),
    ).toBeInTheDocument();
    expect(capturedRequest).toBeNull();

    // Corregir fechas y campos; probar 409
    fireEvent.change(startInput, { target: { value: "2026-11-24T09:00" } });
    fireEvent.change(endInput, { target: { value: "2026-11-24T12:30" } });
    fireEvent.change(within(dialog).getByLabelText(/nombre/i), { target: { value: "Evaluación Actualizada" } });
    fireEvent.change(within(dialog).getByLabelText(/ubicación/i), { target: { value: "Laboratorio 5" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Guardar cambios" }));

    expect(await screen.findByText("El código de sesión ya existe.")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    // Reintento exitoso -> actualiza tabla tras invalidación
    returnConflict = false;
    fireEvent.click(within(dialog).getByRole("button", { name: "Guardar cambios" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(capturedRequest).not.toBeNull();
    expect(capturedRequest!.method).toBe("PUT");
    expect(capturedRequest!.pathname).toBe("/sesiones/1");
    expect(capturedRequest!.body).toMatchObject({
      code: "SES-2026-01",
      name: "Evaluación Actualizada",
      description: "Aplicación matutina grupo A",
      location: "Laboratorio 5",
    });
    expect(String(capturedRequest!.body.scheduledStart)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
    expect(String(capturedRequest!.body.scheduledEnd)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
    expect(await screen.findByText("Evaluación Actualizada")).toBeInTheDocument();
    expect(screen.getByText("Laboratorio 5")).toBeInTheDocument();
    expect(await screen.findByText("Sesión SES-2026-01 actualizada.")).toBeInTheDocument();
  });
});

describe("SessionsListPage — precisión de fechas al editar", () => {
  afterEach(() => useStaffAuth.setState({ user: null }));

  it("reenvía las fechas originales (con segundos y fracciones) si el usuario no las cambia", async () => {
    useStaffAuth.setState({
      user: { id: "u", username: "u", roles: [], permissions: [PERMISSIONS.SESION_CREAR] },
    });
    const data = structuredClone(sessionsFixture).map((s) =>
      s.codigoSesion === "SES-2026-01"
        ? { ...s, inicioProgramado: "2026-11-24T09:00:37.432198", finProgramado: "2026-11-24T12:00:05" }
        : s,
    );
    let body: Record<string, unknown> | null = null;
    server.use(
      http.get(`${API}/sesiones`, () => HttpResponse.json({ success: true, data, message: "OK", error: null })),
      http.put(`${API}/sesiones/:id`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({
          success: true,
          data: { ...data[0], ubicacion: body.location },
          message: "OK",
          error: null,
        });
      }),
    );

    await renderList();
    fireEvent.click(await screen.findByRole("button", { name: "Editar sesión SES-2026-01" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/ubicación/i), { target: { value: "Aula 7" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Guardar cambios" }));

    await waitFor(() => expect(body).not.toBeNull());
    expect(body).toMatchObject({
      location: "Aula 7",
      scheduledStart: "2026-11-24T09:00:37.432198",
      scheduledEnd: "2026-11-24T12:00:05",
    });
  });

  it("permite guardar una sesión válida cuyo inicio y fin caen en el mismo minuto", async () => {
    useStaffAuth.setState({
      user: { id: "u", username: "u", roles: [], permissions: [PERMISSIONS.SESION_CREAR] },
    });
    const data = structuredClone(sessionsFixture).map((s) =>
      s.codigoSesion === "SES-2026-01"
        ? { ...s, inicioProgramado: "2026-11-24T09:00:15", finProgramado: "2026-11-24T09:00:45" }
        : s,
    );
    let body: Record<string, unknown> | null = null;
    server.use(
      http.get(`${API}/sesiones`, () => HttpResponse.json({ success: true, data, message: "OK", error: null })),
      http.put(`${API}/sesiones/:id`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ success: true, data: { ...data[0], nombreSesion: body.name }, message: "OK", error: null });
      }),
    );

    await renderList();
    fireEvent.click(await screen.findByRole("button", { name: "Editar sesión SES-2026-01" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/nombre/i), { target: { value: "Sesión corta" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Guardar cambios" }));

    await waitFor(() => expect(body).not.toBeNull());
    expect(body).toMatchObject({
      name: "Sesión corta",
      scheduledStart: "2026-11-24T09:00:15",
      scheduledEnd: "2026-11-24T09:00:45",
    });
  });
});
