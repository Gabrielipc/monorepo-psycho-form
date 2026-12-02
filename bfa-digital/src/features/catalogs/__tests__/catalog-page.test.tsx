import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import catalogCarreras from "../../../api/schemas/__fixtures__/academic/catalog-carreras.json";
import catalogCohortes from "../../../api/schemas/__fixtures__/academic/catalog-cohortes.json";
import catalogGrupos from "../../../api/schemas/__fixtures__/academic/catalog-grupos-academicos.json";
import { server } from "../../../test/msw/server";
import {
  API,
  clearStaffUser,
  ok,
  renderWithProviders,
  setStaffPermissions,
} from "../../participants/__tests__/testUtils";
import { CatalogPage } from "../components/catalog-page";
import { CAREER_CATALOG, COHORT_CATALOG, GROUP_CATALOG } from "../definitions";

describe("CatalogPage", () => {
  beforeEach(() => {
    setStaffPermissions([
      "GRUPO_ACADEMICO_LEER",
      "GRUPO_ACADEMICO_CREAR",
      "GRUPO_ACADEMICO_MODIFICAR",
      "GRUPO_ACADEMICO_ELIMINAR",
      "CARRERA_LEER",
      "CARRERA_CREAR",
      "CARRERA_MODIFICAR",
      "CARRERA_ELIMINAR",
      "COHORTE_LEER",
      "COHORTE_CREAR",
      "COHORTE_MODIFICAR",
      "COHORTE_ELIMINAR",
    ]);
    server.use(
      http.get(`${API}/catalogos/grupos-academicos`, () => ok(catalogGrupos)),
      http.get(`${API}/catalogos/carreras`, () => ok(catalogCarreras)),
      http.get(`${API}/catalogos/cohortes`, () => ok(catalogCohortes)),
    );
  });
  afterEach(() => clearStaffUser());

  it("grupos académicos exige carrera: sin ella muestra el error y no llama al backend", async () => {
    const posted: unknown[] = [];
    server.use(
      http.post(`${API}/catalogos/grupos-academicos`, async ({ request }) => {
        posted.push(await request.json());
        return ok(catalogGrupos[0]);
      }),
    );
    await renderWithProviders(<CatalogPage definition={GROUP_CATALOG} />);
    await screen.findByText("PSI-A");

    fireEvent.click(screen.getByRole("button", { name: /nuevo grupo/i }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/código/i), { target: { value: "NEW-1" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Guardar" }));

    expect(await within(dialog).findByText("Seleccione una carrera.")).toBeInTheDocument();
    expect(posted).toHaveLength(0);
  });

  it("inactivar exige confirmación (sin confirm() nativo)", async () => {
    const deleted: string[] = [];
    server.use(
      http.delete(`${API}/catalogos/carreras/:id`, ({ params }) => {
        deleted.push(String(params.id));
        return ok(null);
      }),
    );
    await renderWithProviders(<CatalogPage definition={CAREER_CATALOG} />);
    const first = catalogCarreras[0];
    await screen.findByText(first.codigoCarrera);

    fireEvent.click(screen.getByRole("button", { name: `Inactivar carrera ${first.codigoCarrera}` }));
    const dialog = await screen.findByRole("alertdialog");
    expect(deleted).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole("button", { name: /cancelar/i }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(deleted).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: `Inactivar carrera ${first.codigoCarrera}` }));
    const second = await screen.findByRole("alertdialog");
    fireEvent.click(within(second).getByRole("button", { name: "Inactivar" }));
    await waitFor(() => expect(deleted).toEqual([String(first.id)]));
  });

  it("oculta el botón Editar cuando falta el permiso de modificación", async () => {
    setStaffPermissions(["CARRERA_LEER", "CARRERA_CREAR"]);
    await renderWithProviders(<CatalogPage definition={CAREER_CATALOG} />);
    await screen.findByText("PSI");

    expect(screen.queryByRole("button", { name: /editar carrera/i })).not.toBeInTheDocument();
  });

  it("permite editar una carrera: precarga, envía PUT, actualiza la tabla y mantiene el diálogo en 409", async () => {
    let items = structuredClone(catalogCarreras);
    let capturedRequest: { method: string; pathname: string; body: unknown } | null = null;
    let returnConflict = true;

    server.use(
      http.get(`${API}/catalogos/carreras`, () => ok(items)),
      http.put(`${API}/catalogos/carreras/:id`, async ({ params, request }) => {
        const body = (await request.json()) as { codigoCarrera: string; nombreCarrera: string };
        capturedRequest = { method: request.method, pathname: new URL(request.url).pathname, body };
        if (returnConflict) {
          return HttpResponse.json(
            {
              success: false,
              data: null,
              error: { code: "CONFLICT", message: "Ya existe una carrera con ese código." },
            },
            { status: 409 },
          );
        }
        items = items.map((c) => (c.id === Number(params.id) ? { ...c, ...body } : c));
        return ok(items.find((c) => c.id === Number(params.id)));
      }),
    );

    await renderWithProviders(<CatalogPage definition={CAREER_CATALOG} />);
    await screen.findByText("Psicología");

    fireEvent.click(screen.getByRole("button", { name: "Editar carrera PSI" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Editar carrera" })).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/código/i)).toHaveValue("PSI");
    expect(within(dialog).getByLabelText(/nombre/i)).toHaveValue("Psicología");

    // Error 409: muestra el mensaje del backend y mantiene el diálogo abierto.
    fireEvent.change(within(dialog).getByLabelText(/nombre/i), { target: { value: "Psicología Clínica" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Guardar" }));

    expect(await screen.findByText("Ya existe una carrera con ese código.")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    // Reintento exitoso: actualiza la tabla tras invalidar.
    returnConflict = false;
    fireEvent.click(within(dialog).getByRole("button", { name: "Guardar" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(capturedRequest).toEqual({
      method: "PUT",
      pathname: "/catalogos/carreras/1",
      body: { codigoCarrera: "PSI", nombreCarrera: "Psicología Clínica" },
    });
    expect(await screen.findByText("Psicología Clínica")).toBeInTheDocument();
    expect(await screen.findByText("Se actualizó carrera correctamente.")).toBeInTheDocument();
  });

  it("permite editar un grupo académico con su carrera y actualiza la tabla", async () => {
    let grupos: Array<{
      id: number;
      carreraId?: number | null;
      carrera?: unknown;
      codigoGrupo: string;
      nombreGrupo: string | null;
      estado: string;
    }> = structuredClone(catalogGrupos);
    let capturedRequest: { method: string; pathname: string; body: unknown } | null = null;

    server.use(
      http.get(`${API}/catalogos/grupos-academicos`, () => ok(grupos)),
      http.put(`${API}/catalogos/grupos-academicos/:id`, async ({ params, request }) => {
        const body = (await request.json()) as {
          codigoGrupo: string;
          nombreGrupo: string | null;
          carrera: { id: number };
        };
        capturedRequest = { method: request.method, pathname: new URL(request.url).pathname, body };
        grupos = grupos.map((g) =>
          g.id === Number(params.id)
            ? { ...g, codigoGrupo: body.codigoGrupo, nombreGrupo: body.nombreGrupo, carreraId: body.carrera.id }
            : g,
        );
        return ok(grupos.find((g) => g.id === Number(params.id)));
      }),
    );

    await renderWithProviders(<CatalogPage definition={GROUP_CATALOG} />);
    await screen.findByText("Grupo A");

    fireEvent.click(screen.getByRole("button", { name: "Editar grupo académico PSI-A" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Editar grupo académico" })).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/código/i)).toHaveValue("PSI-A");
    expect(within(dialog).getByLabelText(/nombre/i)).toHaveValue("Grupo A");

    const careerTrigger = within(dialog).getByRole("combobox");
    expect(careerTrigger).toHaveTextContent("Psicología");

    fireEvent.click(careerTrigger);
    fireEvent.click(await screen.findByText("Ingeniería en Sistemas"));
    fireEvent.change(within(dialog).getByLabelText(/nombre/i), { target: { value: "Grupo Sistemas A" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Guardar" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(capturedRequest).toEqual({
      method: "PUT",
      pathname: "/catalogos/grupos-academicos/1",
      body: { codigoGrupo: "PSI-A", nombreGrupo: "Grupo Sistemas A", carrera: { id: 2 } },
    });
    expect(await screen.findByText("Grupo Sistemas A")).toBeInTheDocument();
    expect(screen.getAllByText("Ingeniería en Sistemas").length).toBeGreaterThanOrEqual(1);
  });

  it("permite editar una cohorte y enviar null explícito al vaciar año y período", async () => {
    let cohortes: Array<{
      id: number;
      codigoCohorte: string;
      nombreCohorte: string;
      anio: number | null;
      periodo: string | null;
      estado: string;
    }> = structuredClone(catalogCohortes);
    let capturedBody: unknown = null;

    server.use(
      http.get(`${API}/catalogos/cohortes`, () => ok(cohortes)),
      http.put(`${API}/catalogos/cohortes/:id`, async ({ params, request }) => {
        const body = (await request.json()) as {
          codigoCohorte: string;
          nombreCohorte: string;
          anio: number | null;
          periodo: string | null;
        };
        capturedBody = body;
        cohortes = cohortes.map((c) => (c.id === Number(params.id) ? { ...c, ...body } : c));
        return ok(cohortes.find((c) => c.id === Number(params.id)));
      }),
    );

    await renderWithProviders(<CatalogPage definition={COHORT_CATALOG} />);
    await screen.findByText("Cohorte 2026-I");

    fireEvent.click(screen.getByRole("button", { name: "Editar cohorte 2026-1" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText(/año/i)).toHaveValue(2026);
    expect(within(dialog).getByLabelText(/período/i)).toHaveValue("I");

    fireEvent.change(within(dialog).getByLabelText(/año/i), { target: { value: "" } });
    fireEvent.change(within(dialog).getByLabelText(/período/i), { target: { value: "" } });
    fireEvent.change(within(dialog).getByLabelText(/nombre/i), { target: { value: "Cohorte Sin Período" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Guardar" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(capturedBody).toEqual({
      codigoCohorte: "2026-1",
      nombreCohorte: "Cohorte Sin Período",
      anio: null,
      periodo: null,
    });
    expect(await screen.findByText("Cohorte Sin Período")).toBeInTheDocument();
  });
});

describe("CatalogPage — edición de grupos sin carrera ni nombre", () => {
  beforeEach(() => {
    setStaffPermissions(["GRUPO_ACADEMICO_LEER", "GRUPO_ACADEMICO_MODIFICAR", "CARRERA_LEER"]);
    server.use(
      http.get(`${API}/catalogos/grupos-academicos`, () => ok(catalogGrupos)),
      http.get(`${API}/catalogos/carreras`, () => ok(catalogCarreras)),
    );
  });
  afterEach(() => clearStaffUser());

  it("conserva la carrera vacía y no persiste el código como nombre", async () => {
    let body: unknown = null;
    server.use(
      http.put(`${API}/catalogos/grupos-academicos/:id`, async ({ request }) => {
        body = await request.json();
        return ok({ id: 2, carrera: null, codigoGrupo: "GEN-C", nombreGrupo: null, estado: "ACTIVO" });
      }),
    );

    await renderWithProviders(<CatalogPage definition={GROUP_CATALOG} />);
    fireEvent.click(await screen.findByRole("button", { name: "Editar grupo académico GEN-B" }));
    const dialog = await screen.findByRole("dialog");
    // La tabla muestra el código como nombre, pero el formulario precarga el nombre persistido (vacío).
    expect(within(dialog).getByLabelText(/nombre/i)).toHaveValue("");

    fireEvent.change(within(dialog).getByLabelText(/código/i), { target: { value: "GEN-C" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Guardar" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(body).toEqual({ codigoGrupo: "GEN-C", nombreGrupo: null, carrera: null });
  });
});
