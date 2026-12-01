import { useState, type ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import type { ScoringRule, ScoringStrategy } from "../../../../api/schemas/instruments";
import { useStaffAuth } from "../../../../store/staffAuth";
import { server } from "../../../../test/msw/server";
import {
  createDocumentReducer,
  nodeKeyOf,
  validateVersionDocument,
  type DocumentAction,
  type DocumentItem,
  type VersionDocument,
} from "../../document";
import { createCleanDocument, makeDeterministicDraftIdFactory } from "../../document/__tests__/fixtures";
import { SubtestPanel, type SubtestPanelProps, type SubtestTab } from "../SubtestPanel";
import { VersionMetaPanel } from "../VersionMetaPanel";

const STRATEGIES: ScoringStrategy[] = [
  {
    id: 1,
    code: "CLAVE_SIMPLE",
    name: "Clave Simple",
    description: "Calificación por clave directa",
    strategyType: "CLAVE_SIMPLE",
    active: true,
    requiresManualReview: false,
    allowsBaremo: true,
    createdAt: "2026-01-01T00:00:00.000Z",
    implemented: true,
  },
  {
    id: 2,
    code: "MATRIZ_DIM",
    name: "Matriz Dimensional",
    description: "Calificación por dimensiones",
    strategyType: "MATRIZ_DIMENSIONAL",
    active: true,
    requiresManualReview: false,
    allowsBaremo: true,
    createdAt: "2026-01-01T00:00:00.000Z",
    implemented: true,
  },
];

const SCORING_RULES: ScoringRule[] = [
  {
    id: 80,
    versionId: 10,
    subtestId: 20,
    itemId: null,
    strategyId: 1,
    ruleType: "CLAVE_ITEM",
    priority: 1,
    active: true,
    status: "BORRADOR",
    parametersJson: "{}",
    observation: "Regla estándar por clave",
    createdById: "user-1",
    createdAt: "2026-01-01T00:00:00.000Z",
    approvedById: null,
    approvedAt: null,
  },
];

describe("VersionMetaPanel", () => {
  it("renderiza encabezado, StatusBadge seguro en DESCONOCIDO y despacha UPDATE_VERSION_META", () => {
    const doc: VersionDocument = {
      ...createCleanDocument(),
      version: {
        ...createCleanDocument().version,
        status: "DESCONOCIDO",
      },
    };
    const validation = validateVersionDocument(doc);
    const onDispatch = vi.fn();

    render(
      <VersionMetaPanel
        document={doc}
        validation={validation}
        readOnly={false}
        canEdit={true}
        canConfigureScoring={true}
        strategies={STRATEGIES}
        onDispatch={onDispatch}
      />,
    );

    expect(screen.getByText("BFA-2026")).toBeInTheDocument();
    expect(screen.getByText("Batería Factorial de Aptitudes")).toBeInTheDocument();
    expect(screen.getByText("Borrador")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Número de versión/i), {
      target: { value: "2.0" },
    });
    expect(onDispatch).toHaveBeenCalledWith({
      type: "UPDATE_VERSION_META",
      patch: { number: "2.0" },
    });

    fireEvent.change(screen.getByLabelText(/Tiempo límite global/i), {
      target: { value: "" },
    });
    expect(onDispatch).toHaveBeenCalledWith({
      type: "UPDATE_VERSION_META",
      patch: { timeLimitSeconds: null },
    });

    fireEvent.change(screen.getByLabelText(/Instrucciones generales/i), {
      target: { value: "Nuevas instrucciones" },
    });
    expect(onDispatch).toHaveBeenCalledWith({
      type: "UPDATE_VERSION_META",
      patch: { instructions: "Nuevas instrucciones" },
    });

    fireEvent.change(screen.getByLabelText(/Estrategia de calificación/i), {
      target: { value: "2" },
    });
    expect(onDispatch).toHaveBeenCalledWith({
      type: "UPDATE_VERSION_META",
      patch: { strategyId: 2 },
    });

    fireEvent.click(screen.getByLabelText(/Permitir aleatorización de ítems/i));
    expect(onDispatch).toHaveBeenCalledWith({
      type: "UPDATE_VERSION_META",
      patch: { randomizeItems: false },
    });
  });

  it("bloquea selector de estrategia cuando canConfigureScoring es false sin asumir estrategias cargadas", () => {
    const doc = createCleanDocument();
    const validation = validateVersionDocument(doc);

    render(
      <VersionMetaPanel
        document={doc}
        validation={validation}
        readOnly={false}
        canEdit={true}
        canConfigureScoring={false}
        strategies={[]}
        onDispatch={vi.fn()}
      />,
    );

    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    const readonlyBox = screen.getByTestId("version-strategy-readonly");
    expect(readonlyBox).toHaveTextContent("Estrategia #1");
    expect(screen.getByText(/CALIFICACION_CONFIGURAR/)).toBeInTheDocument();
  });

  it("muestra errores inline, aria-invalid y alerta de error de carga de estrategias", () => {
    const base = createCleanDocument();
    const doc: VersionDocument = {
      ...base,
      version: {
        ...base.version,
        number: "",
        timeLimitSeconds: -5,
        strategyId: null,
        instructions: "",
      },
    };
    const validation = validateVersionDocument(doc);

    render(
      <VersionMetaPanel
        document={doc}
        validation={validation}
        readOnly={false}
        canEdit={true}
        canConfigureScoring={true}
        strategies={STRATEGIES}
        strategiesError="No se pudieron cargar las estrategias"
        onDispatch={vi.fn()}
      />,
    );

    expect(screen.getByLabelText(/Número de versión/i)).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText(/Tiempo límite global/i)).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText(/Estrategia de calificación/i)).toHaveAttribute(
      "aria-invalid",
      "true",
    );

    expect(screen.getByText("El número de versión es obligatorio.")).toBeInTheDocument();
    expect(
      screen.getByText("El tiempo límite de la versión debe ser mayor que 0 segundos."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Debe seleccionar una estrategia de calificación para la versión."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("La versión no tiene instrucciones generales configuradas."),
    ).toBeInTheDocument();
    expect(screen.getByText("No se pudieron cargar las estrategias")).toBeInTheDocument();
  });
});

const API = "http://localhost:8080";

function makeTestWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 5 * 60_000 } },
  });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

function renderSubtestPanel(overrides: Partial<SubtestPanelProps> & { document?: VersionDocument } = {}) {
  const doc = overrides.document ?? createCleanDocument();
  const subtest = overrides.subtest ?? doc.subtests[0]!;
  const validation = overrides.validation ?? validateVersionDocument(doc);
  const onDispatch = overrides.onDispatch ?? vi.fn();
  const onTabChange = overrides.onTabChange ?? vi.fn();
  const onRegisterPendingFile =
    overrides.onRegisterPendingFile ??
    vi.fn((file: File) => ({
      pendingFileId: "pending-1",
      previewUrl: "blob:pending-1",
      fileName: file.name,
    }));
  const onRemovePendingFile = overrides.onRemovePendingFile ?? vi.fn();

  const Wrapper = makeTestWrapper();
  return {
    onDispatch,
    onTabChange,
    ...render(
      <SubtestPanel
        document={doc}
        subtest={subtest}
        validation={validation}
        readOnly={overrides.readOnly ?? false}
        canEdit={overrides.canEdit ?? true}
        canConfigureScoring={overrides.canConfigureScoring ?? true}
        strategies={overrides.strategies ?? STRATEGIES}
        scoringRules={overrides.scoringRules ?? SCORING_RULES}
        onDispatch={onDispatch}
        onRegisterPendingFile={onRegisterPendingFile}
        onRemovePendingFile={onRemovePendingFile}
        activeTab={overrides.activeTab ?? "general"}
        onTabChange={onTabChange}
        focusedItemDraftId={overrides.focusedItemDraftId}
        onFocusItem={overrides.onFocusItem}
        scoringContent={overrides.scoringContent}
        navigation={overrides.navigation}
        onDeleted={overrides.onDeleted}
      />,
      { wrapper: Wrapper },
    ),
  };
}

function renderStatefulSubtestPanel(options?: {
  doc?: VersionDocument;
  initialTab?: SubtestTab;
  focusedItemDraftId?: string | null;
  onFocusItem?: (itemDraftId: string) => void;
  scoringContent?: ReactNode;
  navigation?: SubtestPanelProps["navigation"];
}) {
  const initialDoc = options?.doc ?? createCleanDocument();
  const reducer = createDocumentReducer(makeDeterministicDraftIdFactory(400));
  const dispatched: DocumentAction[] = [];

  function Harness() {
    const [doc, setDoc] = useState(initialDoc);
    const [tab, setTab] = useState<SubtestTab>(options?.initialTab ?? "general");
    const [focusedId, setFocusedId] = useState<string | null | undefined>(
      options?.focusedItemDraftId,
    );
    const subtest = doc.subtests[0]!;
    const validation = validateVersionDocument(doc);

    return (
      <SubtestPanel
        document={doc}
        subtest={subtest}
        validation={validation}
        readOnly={false}
        canEdit={true}
        canConfigureScoring={true}
        strategies={STRATEGIES}
        scoringRules={SCORING_RULES}
        onDispatch={(action) => {
          dispatched.push(action);
          setDoc((prev) => reducer(prev, action));
        }}
        onRegisterPendingFile={(file) => ({
          pendingFileId: "p-1",
          previewUrl: "blob:p-1",
          fileName: file.name,
        })}
        onRemovePendingFile={vi.fn()}
        activeTab={tab}
        onTabChange={setTab}
        focusedItemDraftId={focusedId}
        onFocusItem={(itemDraftId) => {
          setFocusedId(itemDraftId);
          options?.onFocusItem?.(itemDraftId);
        }}
        scoringContent={options?.scoringContent}
        navigation={options?.navigation}
      />
    );
  }

  const Wrapper = makeTestWrapper();
  const rendered = render(<Harness />, { wrapper: Wrapper });
  return { ...rendered, dispatched };
}

describe("SubtestPanel", () => {
  beforeAll(() => {
    if (!Element.prototype.scrollIntoView) {
      Element.prototype.scrollIntoView = () => {};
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
    server.use(
      http.get(`${API}/items/images/resources/:resourceId`, () =>
        HttpResponse.arrayBuffer(new Uint8Array([1, 2, 3, 4]).buffer, {
          headers: { "Content-Type": "image/png" },
        }),
      ),
    );
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => "blob:mock-staff-image");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useStaffAuth.getState().clear();
  });

  it("edita campos del subtest en General, oculta randomizeItems si la versión no lo permite y respeta canConfigureScoring", () => {
    const base = createCleanDocument();
    const doc: VersionDocument = {
      ...base,
      version: {
        ...base.version,
        randomizeItems: false,
      },
    };
    const { onDispatch } = renderSubtestPanel({
      document: doc,
      canConfigureScoring: false,
      strategies: [],
      activeTab: "general",
    });

    expect(screen.getByText("Configuración interna")).toBeInTheDocument();
    expect(screen.getByText("Visible para el participante")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/^Código/i), { target: { value: "MEM-2" } });
    expect(onDispatch).toHaveBeenCalledWith({
      type: "UPDATE_SUBTEST",
      subtestDraftId: "sub-20",
      patch: { code: "MEM-2" },
    });

    fireEvent.change(screen.getByLabelText(/Nombre del subtest/i), {
      target: { value: "Memoria Auditiva" },
    });
    expect(onDispatch).toHaveBeenCalledWith({
      type: "UPDATE_SUBTEST",
      subtestDraftId: "sub-20",
      patch: { name: "Memoria Auditiva" },
    });

    // Si document.version.randomizeItems es false, el toggle NO se renderiza
    expect(screen.queryByLabelText(/Aleatorizar ítems del subtest/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Subtest obligatorio/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Aleatorizar opciones/i)).toBeInTheDocument();

    expect(screen.getByTestId("subtest-strategy-readonly")).toHaveTextContent("Estrategia #1");
    expect(screen.getByText(/CALIFICACION_CONFIGURAR/)).toBeInTheDocument();
  });

  it("muestra el toggle Aleatorizar ítems del subtest cuando version.randomizeItems es true", () => {
    const { onDispatch } = renderSubtestPanel({ activeTab: "general" });
    const toggle = screen.getByLabelText(/Aleatorizar ítems del subtest/i);
    expect(toggle).toBeEnabled();
    fireEvent.click(toggle);
    expect(onDispatch).toHaveBeenCalledWith({
      type: "UPDATE_SUBTEST",
      subtestDraftId: "sub-20",
      patch: { randomizeItems: false },
    });
  });

  it("en la pestaña Calificación renderiza scoringContent y abre reglas de calificación", () => {
    renderSubtestPanel({
      activeTab: "scoring",
      scoringContent: <div data-testid="scoring-slot">Matriz de prueba</div>,
    });

    expect(screen.getByTestId("scoring-slot")).toBeInTheDocument();
    expect(screen.queryByText("Regla estándar por clave")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Modo avanzado · Reglas de calificación/i }));

    expect(screen.getByText("Regla estándar por clave")).toBeInTheDocument();
    expect(screen.getAllByText("#80")).toHaveLength(2);
  });

  it("navega linealmente entre pestañas y destinos externos mediante StepFooter", () => {
    const onBackExternal = vi.fn();
    const onNextExternal = vi.fn();

    renderStatefulSubtestPanel({
      initialTab: "general",
      navigation: {
        back: { label: "Versión", onSelect: onBackExternal },
        next: { label: "Baremos", onSelect: onNextExternal },
      },
    });

    // General -> Atrás: Versión / Siguiente: Ítems
    expect(screen.getByRole("button", { name: "Atrás: Versión" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Siguiente: Ítems" }));

    // Ítems -> Atrás: General / Siguiente: Calificación
    expect(screen.getByRole("button", { name: "Atrás: General" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Siguiente: Calificación" }));

    // Calificación -> Atrás: Ítems / Siguiente: Baremos
    expect(screen.getByRole("button", { name: "Atrás: Ítems" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Siguiente: Baremos" }));
    expect(onNextExternal).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Atrás: Ítems" }));
    fireEvent.click(screen.getByRole("button", { name: "Atrás: General" }));
    fireEvent.click(screen.getByRole("button", { name: "Atrás: Versión" }));
    expect(onBackExternal).toHaveBeenCalledTimes(1);
  });

  it("permite envolver y truncar etiquetas largas en StepFooter sin desbordar", () => {
    const longName = "Subtest con un nombre extremadamente largo para probar truncado";
    renderStatefulSubtestPanel({
      initialTab: "general",
      navigation: {
        back: { label: longName, onSelect: vi.fn() },
        next: { label: "Siguiente destino", onSelect: vi.fn() },
      },
    });

    const nav = screen.getByRole("navigation", { name: "Navegación del editor" });
    expect(nav).toHaveClass("flex-wrap");

    const backBtn = screen.getByRole("button", { name: `Atrás: ${longName}` });
    expect(backBtn).toHaveClass("min-w-0", "max-w-full", "min-h-8");
    expect(backBtn).toHaveAttribute("title", `Atrás: ${longName}`);
    expect(within(backBtn).getByText(`Atrás: ${longName}`)).toHaveClass("truncate");
  });

  it("crea ítems con los 4 botones directos de la barra, mapeando Opción múltiple y heredando tiempo común", () => {
    const base = createCleanDocument();
    const doc: VersionDocument = {
      ...base,
      subtests: [
        {
          ...base.subtests[0]!,
          items: [
            {
              ...base.subtests[0]!.items[0]!,
              timeLimitSeconds: 30,
            },
          ],
        },
      ],
    };
    const onFocusItem = vi.fn();
    const { dispatched } = renderStatefulSubtestPanel({
      doc,
      initialTab: "items",
      onFocusItem,
    });

    // Opción múltiple -> ADD_ITEM templateId "razonamiento_verbal" + UPDATE_ITEM { itemType: "SOLO_TEXTO", timeLimitSeconds: 30 }
    fireEvent.click(screen.getByRole("button", { name: /Opción múltiple/i }));
    const addOM = dispatched.find(
      (a) => a.type === "ADD_ITEM" && a.templateId === "razonamiento_verbal",
    ) as Extract<DocumentAction, { type: "ADD_ITEM" }> | undefined;
    expect(addOM).toBeDefined();
    const newOmId = addOM!.input!.draftId!;
    expect(dispatched).toContainEqual({
      type: "UPDATE_ITEM",
      subtestDraftId: "sub-20",
      itemDraftId: newOmId,
      patch: { itemType: "SOLO_TEXTO", timeLimitSeconds: 30 },
    });
    expect(onFocusItem).toHaveBeenCalledWith(newOmId);

    // Verdadero / Falso -> templateId "verdadero_falso"
    fireEvent.click(screen.getByRole("button", { name: /Verdadero \/ Falso/i }));
    expect(
      dispatched.some((a) => a.type === "ADD_ITEM" && a.templateId === "verdadero_falso"),
    ).toBe(true);

    // Numérica -> templateId "numerica"
    fireEvent.click(screen.getByRole("button", { name: /Numérica/i }));
    expect(dispatched.some((a) => a.type === "ADD_ITEM" && a.templateId === "numerica")).toBe(
      true,
    );

    // En blanco -> ADD_ITEM sin templateId
    fireEvent.click(screen.getByRole("button", { name: /En blanco/i }));
    expect(dispatched.some((a) => a.type === "ADD_ITEM" && a.templateId === undefined)).toBe(true);
  });

  it("aplica Tiempo por ítem (s) al confirmar con Enter o blur y muestra moda y conteo de tiempos distintos", () => {
    const base = createCleanDocument();
    const item1 = { ...base.subtests[0]!.items[0]!, timeLimitSeconds: 60 };
    const item2: DocumentItem = {
      ...item1,
      id: null,
      draftId: "item-31",
      code: "IT-2",
      order: 2,
      timeLimitSeconds: 60,
    };
    const item3: DocumentItem = {
      ...item1,
      id: null,
      draftId: "item-32",
      code: "IT-3",
      order: 3,
      timeLimitSeconds: 90,
    };
    const doc: VersionDocument = {
      ...base,
      subtests: [{ ...base.subtests[0]!, items: [item1, item2, item3] }],
    };

    const { dispatched } = renderStatefulSubtestPanel({ doc, initialTab: "items" });

    const globalTimeInput = screen.getByLabelText("Tiempo por ítem (s)") as HTMLInputElement;
    expect(globalTimeInput.value).toBe("60");
    expect(screen.getByText("1 con tiempo distinto")).toBeInTheDocument();

    // Un ítem nuevo sigue heredando la moda (60)
    fireEvent.click(screen.getByRole("button", { name: /En blanco/i }));
    const addBlank = dispatched.find((a) => a.type === "ADD_ITEM" && a.templateId === undefined) as
      | Extract<DocumentAction, { type: "ADD_ITEM" }>
      | undefined;
    expect(addBlank).toBeDefined();
    expect(dispatched).toContainEqual({
      type: "UPDATE_ITEM",
      subtestDraftId: "sub-20",
      itemDraftId: addBlank!.input!.draftId!,
      patch: { timeLimitSeconds: 60 },
    });

    // Cambiar sin confirmar no despacha cambio de tiempo sobre los existentes
    const updatesBefore = dispatched.filter((a) => a.type === "UPDATE_ITEM").length;
    fireEvent.change(globalTimeInput, { target: { value: "45" } });
    expect(dispatched.filter((a) => a.type === "UPDATE_ITEM")).toHaveLength(updatesBefore);

    // Confirmar con Enter despacha para todos los ítems activos con valor distinto
    fireEvent.keyDown(globalTimeInput, { key: "Enter" });
    expect(dispatched).toContainEqual({
      type: "UPDATE_ITEM",
      subtestDraftId: "sub-20",
      itemDraftId: "item-30",
      patch: { timeLimitSeconds: 45 },
    });
    expect(dispatched).toContainEqual({
      type: "UPDATE_ITEM",
      subtestDraftId: "sub-20",
      itemDraftId: "item-31",
      patch: { timeLimitSeconds: 45 },
    });
    expect(dispatched).toContainEqual({
      type: "UPDATE_ITEM",
      subtestDraftId: "sub-20",
      itemDraftId: "item-32",
      patch: { timeLimitSeconds: 45 },
    });
    expect(globalTimeInput.value).toBe("45");
    expect(screen.queryByText(/con tiempo distinto/)).not.toBeInTheDocument();

    // Limpiar y confirmar con blur despacha null
    fireEvent.change(globalTimeInput, { target: { value: "" } });
    fireEvent.blur(globalTimeInput);
    expect(dispatched).toContainEqual({
      type: "UPDATE_ITEM",
      subtestDraftId: "sub-20",
      itemDraftId: "item-30",
      patch: { timeLimitSeconds: null },
    });
    expect(dispatched).toContainEqual({
      type: "UPDATE_ITEM",
      subtestDraftId: "sub-20",
      itemDraftId: "item-31",
      patch: { timeLimitSeconds: null },
    });
    expect(dispatched).toContainEqual({
      type: "UPDATE_ITEM",
      subtestDraftId: "sub-20",
      itemDraftId: "item-32",
      patch: { timeLimitSeconds: null },
    });
    expect(globalTimeInput).toHaveAttribute("placeholder", "Sin límite");
  });

  it("colapsa ítems por defecto cuando hay >3 sin foco y expande + hace scroll al cambiar focusedItemDraftId", () => {
    const base = createCleanDocument();
    const baseItem = base.subtests[0]!.items[0]!;
    const fourItems: DocumentItem[] = [1, 2, 3, 4].map((idx) => ({
      ...baseItem,
      id: idx === 1 ? 30 : null,
      draftId: `item-${idx}`,
      code: `IT-${idx}`,
      prompt: `Enunciado ${idx}`,
      order: idx,
    }));
    const doc: VersionDocument = {
      ...base,
      subtests: [{ ...base.subtests[0]!, items: fourItems }],
    };

    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;

    const onFocusItem = vi.fn();
    const { rerender } = renderSubtestPanel({
      document: doc,
      activeTab: "items",
      focusedItemDraftId: null,
      onFocusItem,
    });

    // Con >3 ítems y sin foco, todos colapsados
    for (const idx of [1, 2, 3, 4]) {
      expect(screen.getByRole("button", { name: new RegExp(`IT-${idx}`) })).toHaveAttribute(
        "aria-expanded",
        "false",
      );
    }

    // Al cambiar focusedItemDraftId, se expande ese ítem y llama scrollIntoView({ block: "nearest" })
    rerender(
      <SubtestPanel
        document={doc}
        subtest={doc.subtests[0]!}
        validation={validateVersionDocument(doc)}
        readOnly={false}
        canEdit={true}
        canConfigureScoring={true}
        strategies={STRATEGIES}
        scoringRules={SCORING_RULES}
        onDispatch={vi.fn()}
        onRegisterPendingFile={(file) => ({
          pendingFileId: "p-1",
          previewUrl: "blob:p-1",
          fileName: file.name,
        })}
        onRemovePendingFile={vi.fn()}
        activeTab="items"
        onTabChange={vi.fn()}
        focusedItemDraftId="item-3"
        onFocusItem={onFocusItem}
      />,
    );

    expect(screen.getByRole("button", { name: /IT-3/ })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: /IT-1/ })).toHaveAttribute("aria-expanded", "false");
    expect(scrollSpy).toHaveBeenCalledWith({ block: "nearest" });

    // Expandir manualmente otro ítem llama onFocusItem
    fireEvent.click(screen.getByRole("button", { name: /IT-2/ }));
    expect(onFocusItem).toHaveBeenCalledWith("item-2");
  });

  it("confirma eliminación del subtest mediante ConfirmDialog y llama onDeleted", async () => {
    const onDeleted = vi.fn();
    const { onDispatch } = renderSubtestPanel({ onDeleted });

    fireEvent.click(screen.getByRole("button", { name: /Eliminar subtest/i }));

    const dialog = screen.getByRole("alertdialog");
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByText(/Memoria Visual/)).toBeInTheDocument();

    // Cancelar no despacha
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(onDispatch).not.toHaveBeenCalled();

    // Reabrir y confirmar
    fireEvent.click(screen.getByRole("button", { name: /Eliminar subtest/i }));
    const reopenedDialog = screen.getByRole("alertdialog");
    fireEvent.click(within(reopenedDialog).getByRole("button", { name: "Eliminar subtest" }));

    await waitFor(() => {
      expect(onDispatch).toHaveBeenCalledWith({
        type: "DELETE_SUBTEST",
        subtestDraftId: "sub-20",
      });
    });
    expect(onDeleted).toHaveBeenCalledTimes(1);
  });

  it("muestra errores inline del subtest en General y de ítems en la pestaña Ítems", () => {
    const base = createCleanDocument();
    const doc: VersionDocument = {
      ...base,
      subtests: [
        {
          ...base.subtests[0]!,
          code: "",
          name: "",
          timeLimitSeconds: 0,
          items: [],
        },
      ],
    };
    const subtest = doc.subtests[0]!;
    const validation = validateVersionDocument(doc);

    renderSubtestPanel({
      document: doc,
      subtest,
      validation,
      activeTab: "general",
    });

    expect(
      validation.byNodeKey[nodeKeyOf({ kind: "subtest", subtestDraftId: "sub-20" })]?.length,
    ).toBeGreaterThan(0);
    expect(screen.getByLabelText(/^Código/i)).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText(/Nombre del subtest/i)).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText(/Tiempo límite/i)).toHaveAttribute("aria-invalid", "true");

    expect(screen.getByText("El código de subtest es obligatorio.")).toBeInTheDocument();
    expect(screen.getByText("El nombre del subtest es obligatorio.")).toBeInTheDocument();
    expect(
      screen.getByText("El tiempo límite del subtest debe ser mayor que 0 segundos."),
    ).toBeInTheDocument();

    // Error de subtest sin ítems en pestaña Ítems
    renderSubtestPanel({
      document: doc,
      subtest,
      validation,
      activeTab: "items",
    });
    expect(screen.getByText(/debe tener al menos un ítem activo/i)).toBeInTheDocument();
    expect(screen.getByText(/Sin ítems activos/i)).toBeInTheDocument();
  });
});

describe("estrategias sin implementación y estrategia informativa por subtest", () => {
  const STRATEGIES_WITH_UNIMPLEMENTED: ScoringStrategy[] = [
    STRATEGIES[0]!,
    { ...STRATEGIES[1]!, id: 3, code: "LIKERT_ESCALA", name: "Likert", implemented: false },
  ];

  it("VersionMetaPanel deshabilita las estrategias sin implementación y las rotula", () => {
    const doc = createCleanDocument();
    render(
      <VersionMetaPanel
        document={doc}
        validation={validateVersionDocument(doc)}
        readOnly={false}
        canEdit={true}
        canConfigureScoring={true}
        strategies={STRATEGIES_WITH_UNIMPLEMENTED}
        onDispatch={vi.fn()}
      />,
    );

    const select = screen.getByLabelText(/Estrategia de calificación/i);
    const unimplemented = within(select).getByRole("option", {
      name: "Likert (LIKERT_ESCALA) — sin implementación",
    });
    expect(unimplemented).toBeDisabled();
    expect(within(select).getByRole("option", { name: "Clave Simple (CLAVE_SIMPLE)" })).toBeEnabled();
  });

  it("VersionMetaPanel mantiene habilitada la estrategia actual aunque no tenga implementación", () => {
    const doc = createCleanDocument();
    doc.version.strategyId = 3;
    const validation = validateVersionDocument(doc, {
      strategy: { code: "LIKERT_ESCALA", strategyType: "LIKERT_ESCALA", implemented: false },
    });
    render(
      <VersionMetaPanel
        document={doc}
        validation={validation}
        readOnly={false}
        canEdit={true}
        canConfigureScoring={true}
        strategies={STRATEGIES_WITH_UNIMPLEMENTED}
        onDispatch={vi.fn()}
      />,
    );

    const select = screen.getByLabelText(/Estrategia de calificación/i) as HTMLSelectElement;
    const current = within(select).getByRole("option", {
      name: "Likert (LIKERT_ESCALA) — sin implementación",
    });
    expect(current).toBeEnabled();
    expect(select.value).toBe("3");
    expect(screen.getByText(/todavía no tiene implementación/)).toBeInTheDocument();
  });

  it("SubtestPanel rotula el selector como informativo y explica que se usa la estrategia de la versión", () => {
    renderSubtestPanel({ activeTab: "general" });

    expect(screen.getByLabelText("Estrategia del subtest (informativa)")).toBeInTheDocument();
    expect(
      screen.getByText(
        "La calificación usa la estrategia de la versión. Este valor solo se guarda como referencia.",
      ),
    ).toBeInTheDocument();
  });
});
