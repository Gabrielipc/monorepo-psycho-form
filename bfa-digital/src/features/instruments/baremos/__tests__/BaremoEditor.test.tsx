import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";

import { server } from "../../../../test/msw/server";

import {
  documentReducer,
  validateVersionDocument,
  type DocumentAction,
  type DocumentBaremo,
  type VersionDocument,
} from "../../document";
import type { StepNavigationTarget } from "../../builder/StepFooter";
import { BaremoEditor } from "../BaremoEditor";

const API = "http://localhost:8080";
const ok = <T,>(data: T) => ({
  success: true,
  data,
  message: "OK",
  error: null,
  correlationId: "cid-test",
});

function makeDimensionWire(id: number, code: string, name: string, order: number, active = true) {
  return {
    id,
    versionTestId: 10,
    subtestId: null,
    codigoDimension: code,
    nombreDimension: name,
    descripcion: null,
    ordenPresentacion: order,
    puntajeMinimo: null,
    puntajeMaximo: null,
    activa: active,
  };
}

function useCatalogHandlers(
  dimensions: ReturnType<typeof makeDimensionWire>[] = [],
) {
  server.use(
    http.get(`${API}/test-versions/10/dimensions`, () => HttpResponse.json(ok(dimensions))),
    http.get(`${API}/catalogos/sexos`, () =>
      HttpResponse.json(
        ok([
          { id: 1, codigo: "F", nombre: "Femenino", estado: "ACTIVO" },
          { id: 2, codigo: "M", nombre: "Masculino", estado: "ACTIVO" },
        ]),
      ),
    ),
    http.get(`${API}/catalogos/carreras`, () =>
      HttpResponse.json(
        ok([
          { id: 5, codigoCarrera: "PSI", nombreCarrera: "Psicología", estado: "ACTIVO" },
          { id: 6, codigoCarrera: "VIEJA", nombreCarrera: "Carrera antigua", estado: "INACTIVO" },
        ]),
      ),
    ),
  );
}

beforeEach(() => {
  useCatalogHandlers();
});

function createTestDocument(baremos: DocumentBaremo[] = []): VersionDocument {
  return {
    version: {
      versionId: 10,
      testId: 1,
      testCode: "BFA-2026",
      testName: "Batería Factorial",
      number: "1.0",
      status: "BORRADOR",
      strategyId: 1,
      instructions: "Lea atentamente las instrucciones.",
      timeLimitSeconds: 1800,
      randomizeSubtests: false,
      randomizeItems: false,
      metaDirty: false,
    },
    subtests: [
      {
        id: 20,
        draftId: "sub-20",
        sourceId: null,
        status: "EXISTING",
        code: "SUB-1",
        name: "Razonamiento",
        description: "",
        instructions: "Responda cada ítem.",
        order: 1,
        timeLimitSeconds: 600,
        randomizeItems: false,
        randomizeOptions: false,
        required: true,
        strategyId: 1,
        defaultRuleId: 1,
        items: [
          {
            id: 30,
            draftId: "item-30",
            sourceId: null,
            status: "EXISTING",
            code: "IT-01",
            itemType: "SOLO_TEXTO",
            responseType: "OPCION_UNICA",
            prompt: "Pregunta 1",
            instruction: "",
            order: 1,
            baseScore: 1,
            timeLimitSeconds: null,
            required: true,
            confidential: false,
            images: [],
            options: [
              {
                id: 40,
                draftId: "opt-40",
                sourceId: null,
                status: "EXISTING",
                code: "A",
                text: "Opción A",
                order: 1,
                ordinalValue: 1,
                images: [],
              },
              {
                id: 41,
                draftId: "opt-41",
                sourceId: null,
                status: "EXISTING",
                code: "B",
                text: "Opción B",
                order: 2,
                ordinalValue: 2,
                images: [],
              },
            ],
            answerKey: {
              id: 50,
              draftId: "key-50",
              sourceId: null,
              status: "EXISTING",
              ruleId: 1,
              correctOptionDraftId: "opt-40",
              correctOptionId: 40,
              expectedText: null,
              expectedNumber: null,
              numericTolerance: null,
              score: 1,
              requiresManualReview: false,
            },
          },
        ],
      },
    ],
    baremos,
    dirtyNodeIds: [],
    loadedAt: "2026-11-25T18:00:00.000Z",
  };
}

function makeLocalBaremo(overrides?: Partial<DocumentBaremo>): DocumentBaremo {
  return {
    id: null,
    draftId: "bar-local-1",
    status: "CREATED",
    dimensionId: null,
    code: "BAR-1",
    name: "Baremo General",
    description: "Norma inicial",
    normativeGroup: "General",
    minAge: null,
    maxAge: null,
    sexId: null,
    careerId: null,
    validFrom: null,
    validTo: null,
    ranges: [],
    ...overrides,
  };
}

function makePersistedBaremo(overrides?: Partial<DocumentBaremo>): DocumentBaremo {
  return {
    id: 501,
    draftId: "bar-persisted-1",
    status: "EXISTING",
    dimensionId: null,
    code: "BAR-PERS",
    name: "Baremo Guardado",
    description: "Publicado previamente en borrador",
    normativeGroup: "Universitarios",
    minAge: null,
    maxAge: null,
    sexId: null,
    careerId: null,
    validFrom: null,
    validTo: null,
    ranges: [
      {
        id: 901,
        draftId: "rng-persisted-1",
        status: "EXISTING",
        minScore: 0,
        maxScore: 10,
        percentile: 50,
        category: "Promedio",
        interpretation: "Desempeño esperado",
        recommendation: "Sin observaciones",
        order: 1,
      },
    ],
    ...overrides,
  };
}

interface HarnessProps {
  initialDoc: VersionDocument;
  initialSelectedId?: string;
  readOnly?: boolean;
  canConfigureBaremos?: boolean;
  onActionSpy?: (action: DocumentAction) => void;
  navigation?: {
    back?: StepNavigationTarget;
    next?: StepNavigationTarget;
  };
}

function BaremoEditorHarness({
  initialDoc,
  initialSelectedId,
  readOnly = false,
  canConfigureBaremos = true,
  onActionSpy,
  navigation,
}: HarnessProps) {
  const [doc, setDoc] = useState<VersionDocument>(initialDoc);
  const [selectedId, setSelectedId] = useState<string | undefined>(initialSelectedId);

  const validation = validateVersionDocument(doc);

  const handleDispatch = (action: DocumentAction) => {
    onActionSpy?.(action);
    setDoc((prev) => documentReducer(prev, action));
  };

  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <BaremoEditor
        document={doc}
        selectedBaremoDraftId={selectedId}
        validation={validation}
        readOnly={readOnly}
        canConfigureBaremos={canConfigureBaremos}
        onSelectBaremo={setSelectedId}
        onDispatch={handleDispatch}
        navigation={navigation}
      />
    </QueryClientProvider>
  );
}

describe("BaremoEditor & RangeTable", () => {
  it('muestra estado vacío y permite crear el primer baremo con "Crear primer baremo"', () => {
    const dispatched: DocumentAction[] = [];
    render(
      <BaremoEditorHarness
        initialDoc={createTestDocument([])}
        onActionSpy={(action) => dispatched.push(action)}
      />,
    );

    expect(screen.getByText("Sin baremos configurados")).toBeInTheDocument();
    const createBtn = screen.getByRole("button", { name: "Crear primer baremo" });
    fireEvent.click(createBtn);

    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]?.type).toBe("ADD_BAREMO");

    expect(screen.getByLabelText(/Código/i)).toHaveValue("BAR-1");
    expect(screen.getByLabelText(/Nombre/i)).toHaveValue("Baremo 1");
    expect(screen.getByRole("button", { name: /Encabezado/i })).toHaveAttribute("aria-current", "step");

    fireEvent.click(screen.getByRole("button", { name: "Siguiente: Rangos" }));
    expect(screen.getByRole("button", { name: /Rangos/i })).toHaveAttribute("aria-current", "step");
    expect(screen.getByRole("button", { name: "+ Añadir rango" })).toBeEnabled();
  });

  it("permite editar metadatos del baremo (UPDATE_BAREMO), muestra indicador dirty y hace fallback al primer baremo activo", () => {
    const dispatched: DocumentAction[] = [];
    const baremo = makeLocalBaremo({
      id: 700,
      status: "EXISTING",
      draftId: "bar-700",
    });

    render(
      <BaremoEditorHarness
        initialDoc={createTestDocument([baremo])}
        initialSelectedId="inexistente"
        onActionSpy={(action) => dispatched.push(action)}
      />,
    );

    // Fallback al primer baremo activo
    expect(screen.getByLabelText(/Código/i)).toHaveValue("BAR-1");

    fireEvent.change(screen.getByLabelText(/Código/i), {
      target: { value: "BAR-UAM" },
    });
    fireEvent.change(screen.getByLabelText(/Nombre/i), {
      target: { value: "Baremo UAM 2026" },
    });
    fireEvent.change(screen.getByLabelText(/Grupo normativo/i), {
      target: { value: "Psicología" },
    });
    fireEvent.change(screen.getByLabelText(/Descripción/i), {
      target: { value: "Muestra clínica de ingreso" },
    });

    expect(dispatched.map((a) => a.type)).toEqual([
      "UPDATE_BAREMO",
      "UPDATE_BAREMO",
      "UPDATE_BAREMO",
      "UPDATE_BAREMO",
    ]);
    expect(screen.getByLabelText(/Código/i)).toHaveValue("BAR-UAM");
    expect(screen.getByLabelText(/Nombre/i)).toHaveValue("Baremo UAM 2026");
    expect(screen.getByLabelText(/Grupo normativo/i)).toHaveValue("Psicología");
    expect(screen.getByLabelText(/Descripción/i)).toHaveValue("Muestra clínica de ingreso");

    // Punto ámbar dirty visible en la pestaña del baremo
    const activeTab = screen.getByRole("tab", { selected: true });
    expect(within(activeTab).getByLabelText("Cambios sin guardar")).toHaveClass(
      "bg-status-warning-solid",
    );
  });

  it("añade rangos sugiriendo 0..10 primero y max+1..min+10 después, y permite editar sus columnas (incluido percentil vacío -> null)", () => {
    const dispatched: DocumentAction[] = [];
    render(
      <BaremoEditorHarness
        initialDoc={createTestDocument([makeLocalBaremo()])}
        initialSelectedId="bar-local-1"
        onActionSpy={(action) => dispatched.push(action)}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Siguiente: Rangos" }));

    const addRangeBtn = screen.getByRole("button", { name: "+ Añadir rango" });
    fireEvent.click(addRangeBtn);

    expect(dispatched[0]).toMatchObject({
      type: "ADD_BAREMO_RANGE",
      baremoDraftId: "bar-local-1",
      input: { minScore: 0, maxScore: 10 },
    });

    // Segundo rango debe sugerir 11..21
    fireEvent.click(addRangeBtn);
    expect(dispatched[1]).toMatchObject({
      type: "ADD_BAREMO_RANGE",
      baremoDraftId: "bar-local-1",
      input: { minScore: 11, maxScore: 21 },
    });

    // Editar campos de la primera fila
    fireEvent.change(screen.getByLabelText("Percentil rango 1"), {
      target: { value: "25" },
    });
    fireEvent.change(screen.getByLabelText("Categoría rango 1"), {
      target: { value: "Bajo" },
    });
    fireEvent.change(screen.getByLabelText("Interpretación rango 1"), {
      target: { value: "Por debajo de la media" },
    });
    fireEvent.change(screen.getByLabelText("Recomendación rango 1"), {
      target: { value: "Refuerzo" },
    });

    expect(dispatched).toContainEqual(
      expect.objectContaining({
        type: "UPDATE_BAREMO_RANGE",
        patch: { percentile: 25 },
      }),
    );

    // Vaciar percentil => null
    fireEvent.change(screen.getByLabelText("Percentil rango 1"), {
      target: { value: "" },
    });
    expect(dispatched).toContainEqual(
      expect.objectContaining({
        type: "UPDATE_BAREMO_RANGE",
        patch: { percentile: null },
      }),
    );
    expect(screen.getByLabelText("Percentil rango 1")).toHaveValue(null);
  });

  it("detecta visualmente y alerta sobre solapamiento, rango invertido y percentil fuera de [0, 100]", () => {
    const baremoWithTwoRanges = makeLocalBaremo({
      ranges: [
        {
          id: null,
          draftId: "rng-1",
          status: "CREATED",
          minScore: 0,
          maxScore: 10,
          percentile: 40,
          category: "Bajo",
          interpretation: "",
          recommendation: "",
          order: 1,
        },
        {
          id: null,
          draftId: "rng-2",
          status: "CREATED",
          minScore: 11,
          maxScore: 20,
          percentile: 75,
          category: "Alto",
          interpretation: "",
          recommendation: "",
          order: 2,
        },
      ],
    });

    render(
      <BaremoEditorHarness
        initialDoc={createTestDocument([baremoWithTwoRanges])}
        initialSelectedId="bar-local-1"
      />,
    );

    fireEvent.click(
      within(screen.getByRole("navigation", { name: "Secciones del baremo" })).getByRole(
        "button",
        { name: /Rangos/i },
      ),
    );

    // 1) Solapamiento: cambiar minScore de fila 2 a 8 (solapa con 0..10)
    fireEvent.change(screen.getByLabelText("Puntaje mínimo rango 2"), {
      target: { value: "8" },
    });

    const rowsAfterOverlap = screen.getAllByRole("row").slice(1);
    expect(rowsAfterOverlap[0]).toHaveAttribute("data-invalid", "true");
    expect(rowsAfterOverlap[0]).toHaveClass("bg-status-danger-bg/40");
    expect(rowsAfterOverlap[1]).toHaveAttribute("data-invalid", "true");
    expect(rowsAfterOverlap[1]).toHaveClass("bg-status-danger-bg/40");
    expect(screen.getByRole("alert")).toHaveTextContent(/se solapan/i);

    // Corregir solapamiento y probar rango invertido + percentil fuera de [0, 100]
    fireEvent.change(screen.getByLabelText("Puntaje mínimo rango 2"), {
      target: { value: "25" },
    });
    fireEvent.change(screen.getByLabelText("Percentil rango 1"), {
      target: { value: "120" },
    });

    const rowsAfterInvertAndPercentile = screen.getAllByRole("row").slice(1);
    expect(rowsAfterInvertAndPercentile[0]).toHaveAttribute("data-invalid", "true");
    expect(rowsAfterInvertAndPercentile[1]).toHaveAttribute("data-invalid", "true");
    expect(screen.getByLabelText("Percentil rango 1")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByLabelText("Puntaje mínimo rango 2")).toHaveAttribute(
      "aria-invalid",
      "true",
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/Rango invertido/i);
    expect(alert).toHaveTextContent(/Percentil fuera de \[0, 100\]/i);
  });

  it("permite eliminar baremo/rango local (con ConfirmDialog para baremo) y bloquea eliminación en baremo/rango persistido", async () => {
    const dispatched: DocumentAction[] = [];
    const localBaremo = makeLocalBaremo({
      draftId: "bar-local",
      code: "BAR-LOC",
      name: "Baremo Local",
      ranges: [
        {
          id: null,
          draftId: "rng-local",
          status: "CREATED",
          minScore: 0,
          maxScore: 10,
          percentile: 50,
          category: "Medio",
          interpretation: "",
          recommendation: "",
          order: 1,
        },
        {
          id: 902,
          draftId: "rng-persisted",
          status: "EXISTING",
          minScore: 11,
          maxScore: 20,
          percentile: 90,
          category: "Superior",
          interpretation: "",
          recommendation: "",
          order: 2,
        },
      ],
    });
    const persistedBaremo = makePersistedBaremo();

    render(
      <BaremoEditorHarness
        initialDoc={createTestDocument([localBaremo, persistedBaremo])}
        initialSelectedId="bar-local"
        onActionSpy={(action) => dispatched.push(action)}
      />,
    );

    const sectionsNav = () => screen.getByRole("navigation", { name: "Secciones del baremo" });
    fireEvent.click(within(sectionsNav()).getByRole("button", { name: /Rangos/i }));

    // Rango persistido bloqueado; rango local habilitado
    expect(screen.getByRole("button", { name: "Eliminar rango Superior" })).toBeDisabled();
    expect(
      screen.getByText(/Los rangos ya guardados no pueden eliminarse/i),
    ).toBeInTheDocument();

    const deleteLocalRangeBtn = screen.getByRole("button", {
      name: "Eliminar rango Medio",
    });
    expect(deleteLocalRangeBtn).toBeEnabled();
    fireEvent.click(deleteLocalRangeBtn);

    expect(dispatched).toContainEqual({
      type: "DELETE_BAREMO_RANGE",
      baremoDraftId: "bar-local",
      rangeDraftId: "rng-local",
    });
    expect(
      screen.queryByRole("button", { name: "Eliminar rango Medio" }),
    ).not.toBeInTheDocument();

    // Cancelar ConfirmDialog mantiene el baremo local
    const deleteBaremoBtn = screen.getByRole("button", { name: "Eliminar baremo" });
    expect(deleteBaremoBtn).toBeEnabled();
    fireEvent.click(deleteBaremoBtn);

    const cancelDialog = screen.getByRole("alertdialog");
    expect(cancelDialog).toHaveTextContent("¿Eliminar baremo?");
    fireEvent.click(within(cancelDialog).getByRole("button", { name: "Cancelar" }));
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    // Sigue en Rangos porque no se eliminó el baremo
    expect(screen.getByRole("button", { name: /Rangos/i })).toHaveAttribute("aria-current", "step");

    // Confirmar eliminación en ConfirmDialog
    fireEvent.click(screen.getByRole("button", { name: "Eliminar baremo" }));
    const confirmDialog = screen.getByRole("alertdialog");
    fireEvent.click(
      within(confirmDialog).getByRole("button", { name: "Confirmar eliminación" }),
    );

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });

    expect(dispatched).toContainEqual({
      type: "DELETE_BAREMO",
      baremoDraftId: "bar-local",
    });

    // Al cambiar al baremo persistido vuelve a "Encabezado" y su botón eliminar está deshabilitado con explicación
    expect(screen.getByRole("button", { name: /Encabezado/i })).toHaveAttribute("aria-current", "step");
    expect(screen.getByLabelText(/Código/i)).toHaveValue("BAR-PERS");
    const persistedDeleteBtn = screen.getByRole("button", { name: "Eliminar baremo" });
    expect(persistedDeleteBtn).toBeDisabled();
    expect(persistedDeleteBtn).toHaveAccessibleDescription(
      /Los baremos ya guardados no pueden eliminarse/i,
    );
  });

  it("bloquea toda edición y muestra Alert informativo cuando !canConfigureBaremos o readOnly", () => {
    const spy = vi.fn();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const withClient = (node: React.ReactNode) => (
      <QueryClientProvider client={queryClient}>{node}</QueryClientProvider>
    );
    const { rerender } = render(
      withClient(
        <BaremoEditor
          document={createTestDocument([makeLocalBaremo()])}
          selectedBaremoDraftId="bar-local-1"
          validation={validateVersionDocument(createTestDocument([makeLocalBaremo()]))}
          readOnly={false}
          canConfigureBaremos={false}
          onSelectBaremo={vi.fn()}
          onDispatch={spy}
        />,
      ),
    );

    const permissionAlert = screen.getByRole("alert");
    expect(permissionAlert).toHaveTextContent(/BAREMO_CONFIGURAR/i);

    expect(screen.getByRole("button", { name: "Nuevo baremo" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Eliminar baremo" })).toBeDisabled();
    expect(screen.getByLabelText(/Código/i)).toBeDisabled();
    expect(screen.getByLabelText(/Nombre/i)).toBeDisabled();
    expect(screen.getByLabelText(/Grupo normativo/i)).toBeDisabled();
    expect(screen.getByLabelText(/Descripción/i)).toBeDisabled();

    // Se puede cambiar a Rangos en solo lectura pero el botón de añadir sigue deshabilitado
    fireEvent.click(screen.getByRole("button", { name: "Siguiente: Rangos" }));
    expect(screen.getByRole("button", { name: "+ Añadir rango" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Atrás: Encabezado" }));

    // También bloqueado cuando readOnly = true aunque tenga permiso
    const docWithRange = createTestDocument([
      makeLocalBaremo({
        ranges: [
          {
            id: null,
            draftId: "rng-1",
            status: "CREATED",
            minScore: 0,
            maxScore: 10,
            percentile: 50,
            category: "Medio",
            interpretation: "",
            recommendation: "",
            order: 1,
          },
        ],
      }),
    ]);

    rerender(
      withClient(
        <BaremoEditor
          document={docWithRange}
          selectedBaremoDraftId="bar-local-1"
          validation={validateVersionDocument(docWithRange)}
          readOnly={true}
          canConfigureBaremos={true}
          onSelectBaremo={vi.fn()}
          onDispatch={spy}
        />,
      ),
    );

    expect(screen.getByRole("alert")).toHaveTextContent(/solo lectura/i);
    expect(screen.getByRole("button", { name: "Nuevo baremo" })).toBeDisabled();
    fireEvent.click(
      within(screen.getByRole("navigation", { name: "Secciones del baremo" })).getByRole(
        "button",
        { name: /Rangos/i },
      ),
    );
    expect(screen.getByRole("button", { name: "+ Añadir rango" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Eliminar rango Medio" })).toBeDisabled();
    expect(screen.getByLabelText("Categoría rango 1")).toBeDisabled();
    expect(spy).not.toHaveBeenCalled();
  });

  it("edita escala y criterios normativos (UPDATE_BAREMO) con 'Total de la versión' y 'Cualquiera' = null", async () => {
    useCatalogHandlers([
      makeDimensionWire(7, "ANS", "Ansiedad", 1),
      makeDimensionWire(8, "DEP", "Depresión", 2),
      makeDimensionWire(9, "OLD", "Escala vieja", 3, false),
    ]);
    const dispatched: DocumentAction[] = [];
    render(
      <BaremoEditorHarness
        initialDoc={createTestDocument([makeLocalBaremo()])}
        initialSelectedId="bar-local-1"
        onActionSpy={(action) => dispatched.push(action)}
      />,
    );

    expect(
      screen.getByText(
        "Al calificar se usa el baremo más específico que aplica al participante (edad, sexo, carrera y fecha).",
      ),
    ).toBeInTheDocument();

    const scale = screen.getByLabelText("Escala");
    await waitFor(() =>
      expect(within(scale).getByRole("option", { name: "ANS — Ansiedad" })).toBeInTheDocument(),
    );
    // Solo escalas activas
    expect(within(scale).queryByRole("option", { name: /Escala vieja/ })).not.toBeInTheDocument();
    expect(within(scale).getByRole("option", { name: "Total de la versión" })).toBeInTheDocument();
    expect(scale).toHaveValue("");

    fireEvent.change(scale, { target: { value: "8" } });
    expect(dispatched.at(-1)).toMatchObject({ type: "UPDATE_BAREMO", patch: { dimensionId: 8 } });
    expect(scale).toHaveValue("8");
    fireEvent.change(scale, { target: { value: "" } });
    expect(dispatched.at(-1)).toMatchObject({ type: "UPDATE_BAREMO", patch: { dimensionId: null } });

    fireEvent.change(screen.getByLabelText("Edad mínima"), { target: { value: "18" } });
    expect(dispatched.at(-1)).toMatchObject({ patch: { minAge: 18 } });
    fireEvent.change(screen.getByLabelText("Edad máxima"), { target: { value: "25" } });
    expect(dispatched.at(-1)).toMatchObject({ patch: { maxAge: 25 } });
    fireEvent.change(screen.getByLabelText("Edad máxima"), { target: { value: "" } });
    expect(dispatched.at(-1)).toMatchObject({ patch: { maxAge: null } });

    await waitFor(() =>
      expect(within(screen.getByLabelText("Sexo")).getByRole("option", { name: "Femenino" })).toBeInTheDocument(),
    );
    const sex = screen.getByLabelText("Sexo");
    expect(within(sex).getByRole("option", { name: "Cualquiera" })).toBeInTheDocument();
    fireEvent.change(sex, { target: { value: "2" } });
    expect(dispatched.at(-1)).toMatchObject({ patch: { sexId: 2 } });
    fireEvent.change(sex, { target: { value: "" } });
    expect(dispatched.at(-1)).toMatchObject({ patch: { sexId: null } });

    await waitFor(() =>
      expect(within(screen.getByLabelText("Carrera")).getByRole("option", { name: "Psicología" })).toBeInTheDocument(),
    );
    const career = screen.getByLabelText("Carrera");
    // Carreras inactivas no se ofrecen salvo que sean el valor actual
    expect(within(career).queryByRole("option", { name: "Carrera antigua" })).not.toBeInTheDocument();
    fireEvent.change(career, { target: { value: "5" } });
    expect(dispatched.at(-1)).toMatchObject({ patch: { careerId: 5 } });

    fireEvent.change(screen.getByLabelText("Vigente desde"), { target: { value: "2026-01-15" } });
    expect(dispatched.at(-1)).toMatchObject({ patch: { validFrom: "2026-01-15" } });
    fireEvent.change(screen.getByLabelText("Vigente hasta"), { target: { value: "2026-12-31" } });
    expect(dispatched.at(-1)).toMatchObject({ patch: { validTo: "2026-12-31" } });
    fireEvent.change(screen.getByLabelText("Vigente hasta"), { target: { value: "" } });
    expect(dispatched.at(-1)).toMatchObject({ patch: { validTo: null } });
  });

  it("muestra la escala inactiva o desconocida a la que apunta el baremo y la conserva como valor", async () => {
    useCatalogHandlers([
      makeDimensionWire(7, "ANS", "Ansiedad", 1),
      makeDimensionWire(9, "OLD", "Escala vieja", 3, false),
    ]);
    render(
      <BaremoEditorHarness
        initialDoc={createTestDocument([makePersistedBaremo({ dimensionId: 9 })])}
        initialSelectedId="bar-persisted-1"
      />,
    );
    const scale = screen.getByLabelText("Escala");
    await waitFor(() =>
      expect(within(scale).getByRole("option", { name: "OLD — Escala vieja (inactiva)" })).toBeInTheDocument(),
    );
    expect(scale).toHaveValue("9");
  });

  it("conserva una escala desconocida mientras no hay datos y marca la edad/vigencia inválidas", async () => {
    render(
      <BaremoEditorHarness
        initialDoc={createTestDocument([
          makeLocalBaremo({
            dimensionId: 99,
            minAge: 30,
            maxAge: 20,
            validFrom: "2026-12-01",
            validTo: "2026-01-01",
          }),
        ])}
        initialSelectedId="bar-local-1"
      />,
    );
    const scale = screen.getByLabelText("Escala");
    expect(within(scale).getByRole("option", { name: "Escala #99 (no disponible)" })).toBeInTheDocument();
    expect(scale).toHaveValue("99");
    expect(
      screen.getByText("La edad mínima no puede ser mayor que la edad máxima."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("La fecha de inicio de vigencia no puede ser posterior a la de fin."),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Edad mínima")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Vigente desde")).toHaveAttribute("aria-invalid", "true");
  });

  it("alerta cuando una edad queda fuera de 0–120 y deshabilita escala y criterios en solo lectura", () => {
    const { unmount } = render(
      <BaremoEditorHarness
        initialDoc={createTestDocument([makeLocalBaremo({ minAge: 130 })])}
        initialSelectedId="bar-local-1"
      />,
    );
    expect(screen.getByText("Las edades deben ser números enteros entre 0 y 120.")).toBeInTheDocument();
    unmount();

    render(
      <BaremoEditorHarness
        initialDoc={createTestDocument([makeLocalBaremo()])}
        initialSelectedId="bar-local-1"
        readOnly
      />,
    );
    for (const label of [
      "Escala",
      "Edad mínima",
      "Edad máxima",
      "Sexo",
      "Carrera",
      "Vigente desde",
      "Vigente hasta",
    ]) {
      expect(screen.getByLabelText(label)).toBeDisabled();
    }
  });

  it("navega con StepFooter entre Escalas, Encabezado, Rangos y Publicación (y solo navigation en estado vacío)", () => {
    const onBackToDimensions = vi.fn();
    const onNextToPublish = vi.fn();

    const { unmount } = render(
      <BaremoEditorHarness
        initialDoc={createTestDocument([])}
        navigation={{
          back: { label: "Escalas", onSelect: onBackToDimensions },
          next: { label: "Publicar", onSelect: onNextToPublish },
        }}
      />,
    );

    expect(screen.getByText("Sin baremos configurados")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Atrás: Escalas" }));
    expect(onBackToDimensions).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Siguiente: Publicar" }));
    expect(onNextToPublish).toHaveBeenCalledTimes(1);
    unmount();

    onBackToDimensions.mockReset();
    onNextToPublish.mockReset();

    render(
      <BaremoEditorHarness
        initialDoc={createTestDocument([makeLocalBaremo()])}
        initialSelectedId="bar-local-1"
        navigation={{
          back: { label: "Escalas", onSelect: onBackToDimensions },
          next: { label: "Publicar", onSelect: onNextToPublish },
        }}
      />,
    );

    // Página Encabezado: back = navigation.back, next = Rangos
    const backToDimensions = screen.getByRole("button", { name: "Atrás: Escalas" });
    fireEvent.click(backToDimensions);
    expect(onBackToDimensions).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Siguiente: Rangos" }));
    expect(screen.getByRole("button", { name: /Rangos/i })).toHaveAttribute("aria-current", "step");
    expect(screen.queryByLabelText(/Código/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "+ Añadir rango" })).toBeInTheDocument();

    // Página Rangos: back = Encabezado, next = navigation.next
    fireEvent.click(screen.getByRole("button", { name: "Siguiente: Publicar" }));
    expect(onNextToPublish).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Atrás: Encabezado" }));
    expect(screen.getByRole("button", { name: /Encabezado/i })).toHaveAttribute("aria-current", "step");
    expect(screen.getByLabelText(/Código/i)).toBeInTheDocument();
  });

  it('vuelve a la página "Encabezado" al cambiar de baremo seleccionado', () => {
    const baremo1 = makeLocalBaremo({ draftId: "bar-1", code: "BAR-1", name: "Primero" });
    const baremo2 = makeLocalBaremo({ draftId: "bar-2", code: "BAR-2", name: "Segundo" });

    render(
      <BaremoEditorHarness
        initialDoc={createTestDocument([baremo1, baremo2])}
        initialSelectedId="bar-1"
      />,
    );

    const sectionsNav = () => screen.getByRole("navigation", { name: "Secciones del baremo" });
    fireEvent.click(within(sectionsNav()).getByRole("button", { name: /Rangos/i }));
    expect(within(sectionsNav()).getByRole("button", { name: /Rangos/i })).toHaveAttribute(
      "aria-current",
      "step",
    );

    // Cambiar al segundo baremo resetea a Encabezado
    fireEvent.click(screen.getByRole("tab", { name: /Segundo/i }));
    expect(within(sectionsNav()).getByRole("button", { name: /Encabezado/i })).toHaveAttribute(
      "aria-current",
      "step",
    );
    expect(screen.getByLabelText(/Código/i)).toHaveValue("BAR-2");
    expect(screen.queryByRole("button", { name: "+ Añadir rango" })).not.toBeInTheDocument();
  });

  it("mantiene visibles los errores del encabezado en la vista de Rangos y muestra indicadores en las pestañas de página", () => {
    const baremoWithMixedErrors = makeLocalBaremo({
      code: "",
      ranges: [
        {
          id: null,
          draftId: "rng-1",
          status: "CREATED",
          minScore: 0,
          maxScore: 10,
          percentile: 50,
          category: "",
          interpretation: "",
          recommendation: "",
          order: 1,
        },
      ],
    });

    render(
      <BaremoEditorHarness
        initialDoc={createTestDocument([baremoWithMixedErrors])}
        initialSelectedId="bar-local-1"
      />,
    );

    const sectionsNav = screen.getByRole("navigation", { name: "Secciones del baremo" });
    const headerStep = within(sectionsNav).getByRole("button", { name: /Encabezado/i });
    const rangesStep = within(sectionsNav).getByRole("button", { name: /Rangos/i });
    expect(within(headerStep).getByLabelText("Con errores en encabezado")).toBeInTheDocument();
    expect(within(rangesStep).getByLabelText("Con errores en rangos")).toBeInTheDocument();

    // Ir a Rangos: los errores del encabezado siguen visibles en el resumen y en el indicador de la pestaña
    fireEvent.click(rangesStep);
    expect(screen.getByRole("alert")).toHaveTextContent(/El código del baremo es obligatorio/i);
    expect(
      within(
        within(sectionsNav).getByRole("button", { name: /Encabezado/i }),
      ).getByLabelText("Con errores en encabezado"),
    ).toBeInTheDocument();
  });

  it("usa layout de máximo 2 columnas en Encabezado y contenedor overflow-x-auto con min-w-0 en RangeTable", () => {
    const { container } = render(
      <BaremoEditorHarness
        initialDoc={createTestDocument([makeLocalBaremo()])}
        initialSelectedId="bar-local-1"
      />,
    );

    expect(container.querySelector(".md\\:grid-cols-3")).toBeNull();
    expect(container.querySelectorAll(".md\\:grid-cols-2").length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText("Configuración del baremo")).not.toBeInTheDocument();

    fireEvent.click(
      within(screen.getByRole("navigation", { name: "Secciones del baremo" })).getByRole(
        "button",
        { name: /Rangos/i },
      ),
    );
    const rangeWrapper = container.querySelector('[data-slot="baremo-range-table"]');
    expect(rangeWrapper).toHaveClass("min-w-0");
    const scrollBox = rangeWrapper?.querySelector(".overflow-x-auto");
    expect(scrollBox).not.toBeNull();
    expect(scrollBox).toHaveClass("min-w-0");
  });
});
