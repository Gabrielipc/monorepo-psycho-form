import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useStaffAuth } from "../../../../store/staffAuth";
import { server } from "../../../../test/msw/server";
import { VersionList } from "../VersionList";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
  useNavigate: () => vi.fn(),
}));

vi.mock("../../builder/BuilderLayout", () => ({
  BuilderLayout: ({ versionId }: { versionId: number }) => <div>Editor versión {versionId}</div>,
}));

const API = "http://localhost:8080";

const ok = <T,>(data: T) => ({
  success: true,
  data,
  message: "OK",
  error: null,
  correlationId: "cid-test",
});

function versionWire(estado: string) {
  return {
    id: 10,
    testId: 1,
    estrategiaCalificacionId: 1,
    numeroVersion: "1.0",
    estado,
    instruccionesGenerales: "Inst",
    tiempoLimiteSegundos: 900,
    permiteAleatorizarSubtests: false,
    permiteAleatorizarItems: true,
    aprobadoPorId: null,
    aprobadoEn: null,
    publicadoEn: null,
    creadoPorId: "u1",
    creadoEn: "2026-06-26T10:00:00.000Z",
  };
}

function useListEndpoints(estado: string) {
  server.use(
    http.get(`${API}/tests`, () =>
      HttpResponse.json(
        ok([
          {
            id: 1,
            codigoTest: "BFA",
            nombreTest: "BFA",
            descripcion: "Desc",
            creadoPorId: "u1",
            estado: "ACTIVO",
            creadoEn: "2026-06-26T10:00:00.000Z",
          },
        ]),
      ),
    ),
    http.get(`${API}/tests/1/versions`, () => HttpResponse.json(ok([versionWire(estado)]))),
  );
}

function renderList() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <VersionList testId={1} />
    </QueryClientProvider>,
  );
  return queryClient;
}

function login(permissions: string[]) {
  useStaffAuth.getState().setSession({
    token: "staff-jwt",
    expiresAt: null,
    user: { id: "u1", username: "ana", roles: [], permissions },
  });
}

describe("VersionList — Volver a borrador", () => {
  beforeEach(() => login(["TEST_CREAR", "TEST_PUBLICAR"]));
  afterEach(() => {
    useStaffAuth.getState().clear();
    vi.restoreAllMocks();
  });

  it("muestra la acción solo para versiones aprobadas y llama al endpoint tras confirmar", async () => {
    useListEndpoints("APROBADO");
    let returned = 0;
    server.use(
      http.post(`${API}/test-versions/10/return-to-draft`, () => {
        returned += 1;
        return HttpResponse.json(ok(versionWire("BORRADOR")));
      }),
    );
    renderList();

    fireEvent.click(await screen.findByRole("button", { name: "Volver a borrador" }));
    expect(returned).toBe(0);
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();

    const confirm = screen.getAllByRole("button", { name: "Volver a borrador" }).at(-1)!;
    fireEvent.click(confirm);

    await waitFor(() => expect(returned).toBe(1));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  });

  it("muestra el error del backend y mantiene el diálogo abierto si falla", async () => {
    useListEndpoints("APROBADO");
    server.use(
      http.post(`${API}/test-versions/10/return-to-draft`, () =>
        HttpResponse.json(
          { success: false, data: null, message: "La versión ya fue publicada.", error: "CONFLICT", correlationId: "c" },
          { status: 409 },
        ),
      ),
    );
    renderList();

    fireEvent.click(await screen.findByRole("button", { name: "Volver a borrador" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Volver a borrador" }).at(-1)!);

    expect(await screen.findByRole("alert")).toHaveTextContent(/ya fue publicada/);
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  it.each(["BORRADOR", "PUBLICADO"])("no muestra la acción para versiones en estado %s", async (estado) => {
    useListEndpoints(estado);
    renderList();

    await screen.findByText("Editor versión 10");
    expect(screen.queryByRole("button", { name: "Volver a borrador" })).not.toBeInTheDocument();
  });

  it("no muestra la acción sin permiso para publicar", async () => {
    useStaffAuth.getState().clear();
    login(["TEST_CREAR"]);
    useListEndpoints("APROBADO");
    renderList();

    await screen.findByText("Editor versión 10");
    expect(screen.queryByRole("button", { name: "Volver a borrador" })).not.toBeInTheDocument();
  });
});
