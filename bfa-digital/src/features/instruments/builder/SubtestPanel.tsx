import * as React from "react";
import {
  AlertCircle,
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Lock,
  Trash2,
} from "lucide-react";

import type { ScoringRule, ScoringStrategy } from "../../../api/schemas/instruments";
import { Badge } from "../../../app/components/ui/badge";
import { Button } from "../../../app/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "../../../app/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../../../app/components/ui/collapsible";
import { ConfirmDialog } from "../../../app/components/ui/confirm-dialog";
import { Input } from "../../../app/components/ui/input";
import { Label } from "../../../app/components/ui/label";
import { Switch } from "../../../app/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../../app/components/ui/tabs";
import { Textarea } from "../../../app/components/ui/textarea";
import { cn } from "../../../app/components/ui/utils";
import {
  type DocumentAction,
  type DocumentItem,
  type DocumentProblem,
  type DocumentSubtest,
  isActiveDraftNode,
  nodeKeyOf,
  type ValidationReport,
  type VersionDocument,
} from "../document";
import { ItemsTab } from "./ItemsTab";
import { StepFooter, type StepNavigationTarget } from "./StepFooter";

export type SubtestTab = "general" | "items" | "scoring";

export const SUBTEST_TABS: readonly { id: SubtestTab; label: string }[] = [
  { id: "general", label: "General" },
  { id: "items", label: "Ítems" },
  { id: "scoring", label: "Calificación" },
];

export interface SubtestPanelProps {
  document: VersionDocument;
  subtest: DocumentSubtest;
  validation: ValidationReport;
  readOnly: boolean;
  canEdit: boolean;
  canConfigureScoring: boolean;
  strategies: readonly ScoringStrategy[];
  scoringRules?: readonly ScoringRule[];
  onDispatch: (action: DocumentAction) => void;
  onRegisterPendingFile: (file: File) => {
    pendingFileId: string;
    previewUrl: string;
    fileName: string;
  };
  onRemovePendingFile: (pendingFileId: string) => void;
  activeTab: SubtestTab;
  onTabChange: (tab: SubtestTab) => void;
  focusedItemDraftId?: string | null;
  onFocusItem?: (itemDraftId: string) => void;
  scoringContent?: React.ReactNode;
  navigation?: { back?: StepNavigationTarget; next?: StepNavigationTarget };
  onDeleted?: () => void;
}

function FieldMessages({ problems }: { problems: readonly DocumentProblem[] }) {
  if (problems.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      {problems.map((problem) =>
        problem.severity === "error" ? (
          <p
            key={problem.id}
            role="alert"
            className="flex items-center gap-1.5 text-xs text-status-danger-fg"
          >
            <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{problem.message}</span>
          </p>
        ) : (
          <p
            key={problem.id}
            className="flex items-center gap-1.5 text-xs text-status-warning-fg"
          >
            <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{problem.message}</span>
          </p>
        ),
      )}
    </div>
  );
}

const KNOWN_FIELDS = new Set([
  "code",
  "name",
  "description",
  "instructions",
  "timeLimitSeconds",
  "strategyId",
  "items",
]);

function buildDefaultExpandedMap(
  items: readonly DocumentItem[],
  focusedItemDraftId?: string | null,
): Record<string, boolean> {
  if (focusedItemDraftId) {
    return { [focusedItemDraftId]: true };
  }
  if (items.length <= 3) {
    const map: Record<string, boolean> = {};
    for (const item of items) {
      map[item.draftId] = true;
    }
    return map;
  }
  return {};
}

export function SubtestPanel({
  document,
  subtest,
  validation,
  readOnly,
  canEdit,
  canConfigureScoring,
  strategies,
  scoringRules = [],
  onDispatch,
  onRegisterPendingFile,
  onRemovePendingFile,
  activeTab,
  onTabChange,
  focusedItemDraftId,
  onFocusItem,
  scoringContent,
  navigation,
  onDeleted,
}: SubtestPanelProps) {
  const isEditable = canEdit && !readOnly;
  const [confirmDeleteOpen, setConfirmDeleteOpen] = React.useState(false);
  const [advancedOpen, setAdvancedOpen] = React.useState(false);

  const codeId = React.useId();
  const nameId = React.useId();
  const descriptionId = React.useId();
  const instructionsId = React.useId();
  const timeLimitId = React.useId();
  const requiredId = React.useId();
  const randomizeOptionsId = React.useId();
  const randomizeItemsId = React.useId();
  const strategySelectId = React.useId();

  const subtestKey = nodeKeyOf({ kind: "subtest", subtestDraftId: subtest.draftId });
  const subtestProblems = React.useMemo(
    () => validation.byNodeKey[subtestKey] ?? [],
    [subtestKey, validation.byNodeKey],
  );

  const problemsByField = React.useMemo(() => {
    const grouped: Record<string, DocumentProblem[]> = {
      code: [],
      name: [],
      description: [],
      instructions: [],
      timeLimitSeconds: [],
      strategyId: [],
      items: [],
      other: [],
    };
    for (const problem of subtestProblems) {
      if (problem.field && KNOWN_FIELDS.has(problem.field)) {
        grouped[problem.field]?.push(problem);
      } else {
        grouped.other.push(problem);
      }
    }
    return grouped;
  }, [subtestProblems]);

  const hasError = (field: string): boolean =>
    (problemsByField[field] ?? []).some((problem) => problem.severity === "error");

  const activeItems = React.useMemo(
    () => [...subtest.items].filter(isActiveDraftNode).sort((a, b) => a.order - b.order),
    [subtest.items],
  );

  const [expandedBySubtest, setExpandedBySubtest] = React.useState<
    Record<string, Record<string, boolean>>
  >(() => ({
    [subtest.draftId]: buildDefaultExpandedMap(activeItems, focusedItemDraftId),
  }));

  const expandedByItemId = React.useMemo(
    () =>
      expandedBySubtest[subtest.draftId] ??
      buildDefaultExpandedMap(activeItems, focusedItemDraftId),
    [expandedBySubtest, subtest.draftId, activeItems, focusedItemDraftId],
  );

  const itemCardRefs = React.useRef<Map<string, HTMLDivElement>>(new Map());
  const registerCardRef = React.useCallback((itemDraftId: string, el: HTMLDivElement | null) => {
    if (el) {
      itemCardRefs.current.set(itemDraftId, el);
    } else {
      itemCardRefs.current.delete(itemDraftId);
    }
  }, []);

  const lastHandledFocusRef = React.useRef<{
    subtestDraftId: string;
    focusedItemDraftId: string | null | undefined;
    activeTab: SubtestTab;
  } | null>(null);

  React.useEffect(() => {
    const prev = lastHandledFocusRef.current;
    const focusChanged =
      !prev ||
      prev.subtestDraftId !== subtest.draftId ||
      prev.focusedItemDraftId !== focusedItemDraftId;
    const enteredItemsTab = activeTab === "items" && (!prev || prev.activeTab !== "items");

    lastHandledFocusRef.current = {
      subtestDraftId: subtest.draftId,
      focusedItemDraftId,
      activeTab,
    };

    if (!focusedItemDraftId) return;

    if (focusChanged) {
      setExpandedBySubtest((state) => {
        const base =
          state[subtest.draftId] ?? buildDefaultExpandedMap(activeItems, focusedItemDraftId);
        if (base[focusedItemDraftId]) {
          return state[subtest.draftId] ? state : { ...state, [subtest.draftId]: base };
        }
        return {
          ...state,
          [subtest.draftId]: { ...base, [focusedItemDraftId]: true },
        };
      });
    }

    if (activeTab === "items" && (focusChanged || enteredItemsTab)) {
      const cardEl = itemCardRefs.current.get(focusedItemDraftId);
      cardEl?.scrollIntoView?.({ block: "nearest" });
    }
  }, [activeTab, activeItems, focusedItemDraftId, subtest.draftId]);

  const setItemExpanded = React.useCallback(
    (itemDraftId: string, expanded: boolean) => {
      setExpandedBySubtest((state) => {
        const current =
          state[subtest.draftId] ?? buildDefaultExpandedMap(activeItems, focusedItemDraftId);
        return {
          ...state,
          [subtest.draftId]: {
            ...current,
            [itemDraftId]: expanded,
          },
        };
      });
    },
    [activeItems, focusedItemDraftId, subtest.draftId],
  );

  const handleExpandCreatedItem = React.useCallback(
    (itemDraftId: string) => {
      setItemExpanded(itemDraftId, true);
    },
    [setItemExpanded],
  );

  const relevantRules = React.useMemo(
    () =>
      scoringRules.filter(
        (rule) =>
          rule.subtestId === null || (subtest.id !== null && rule.subtestId === subtest.id),
      ),
    [scoringRules, subtest.id],
  );

  const currentStrategy = React.useMemo(
    () => strategies.find((s) => s.id === subtest.strategyId) ?? null,
    [strategies, subtest.strategyId],
  );

  const readOnlyStrategyLabel = React.useMemo(() => {
    if (subtest.strategyId === null) return "Heredar de la versión";
    if (currentStrategy) return `${currentStrategy.name} (${currentStrategy.code})`;
    return `Estrategia #${subtest.strategyId}`;
  }, [currentStrategy, subtest.strategyId]);

  const versionAllowsRandomizeItems = document.version.randomizeItems;

  const handleConfirmDelete = () => {
    onDispatch({ type: "DELETE_SUBTEST", subtestDraftId: subtest.draftId });
    onDeleted?.();
  };

  const updateSubtest = (
    patch: Extract<DocumentAction, { type: "UPDATE_SUBTEST" }>["patch"],
  ) => {
    onDispatch({
      type: "UPDATE_SUBTEST",
      subtestDraftId: subtest.draftId,
      patch,
    });
  };

  const deleteDescription = `Se eliminará el subtest "${subtest.name || subtest.code}" y sus ${activeItems.length} ítems activos del borrador actual.`;

  const footerBack: StepNavigationTarget | undefined =
    activeTab === "general"
      ? navigation?.back
      : activeTab === "items"
        ? { label: "General", onSelect: () => onTabChange("general") }
        : { label: "Ítems", onSelect: () => onTabChange("items") };

  const footerNext: StepNavigationTarget | undefined =
    activeTab === "general"
      ? { label: "Ítems", onSelect: () => onTabChange("items") }
      : activeTab === "items"
        ? { label: "Calificación", onSelect: () => onTabChange("scoring") }
        : navigation?.next;

  return (
    <div className="flex w-full flex-col gap-3">
      <Card className="border-border bg-card shadow-[var(--shadow-xs)]">
        <Tabs
          value={activeTab}
          onValueChange={(value) => onTabChange(value as SubtestTab)}
          className="gap-0"
        >
          <CardHeader className="flex flex-col gap-2.5 border-b border-border px-5 py-3">
            <div className="flex flex-row items-center justify-between gap-3">
              <div className="flex min-w-0 items-baseline gap-2">
                <CardTitle className="truncate text-sm font-semibold text-foreground">
                  {subtest.name || "Subtest sin nombre"}
                </CardTitle>
                <span className="shrink-0 font-mono text-xs text-muted-foreground">
                  {subtest.code || "SIN-CODIGO"}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  #{subtest.order}
                </span>
              </div>

              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-8 shrink-0 text-muted-foreground hover:bg-status-danger-bg hover:text-status-danger-fg"
                aria-label="Eliminar subtest"
                title="Eliminar subtest"
                disabled={!isEditable}
                onClick={() => setConfirmDeleteOpen(true)}
              >
                <Trash2 className="size-4" aria-hidden="true" />
              </Button>
            </div>

            <TabsList className="w-fit">
              {SUBTEST_TABS.map((tab) => (
                <TabsTrigger key={tab.id} value={tab.id} className="px-3 text-xs">
                  {tab.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </CardHeader>

          <CardContent className="flex flex-col gap-4 p-5">
            <TabsContent value="general" className="flex flex-col gap-5">
              {problemsByField.other.length > 0 && (
                <div className="rounded-md border border-status-danger-border bg-status-danger-bg/60 p-2.5">
                  <FieldMessages problems={problemsByField.other} />
                </div>
              )}

              {/* Sección 1: Configuración interna */}
              <section className="flex flex-col gap-4">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Configuración interna
                </h3>

                {/* Fila 1: Código | Nombre */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="flex flex-col gap-1">
                    <Label htmlFor={codeId} className="text-xs font-medium text-muted-foreground">
                      <span>Código</span>
                      <span className="text-status-danger-fg" aria-hidden="true">
                        *
                      </span>
                    </Label>
                    <Input
                      id={codeId}
                      type="text"
                      value={subtest.code}
                      disabled={!isEditable}
                      aria-invalid={hasError("code")}
                      className="h-8 font-mono text-sm"
                      onChange={(event) => updateSubtest({ code: event.target.value })}
                    />
                    <FieldMessages problems={problemsByField.code} />
                  </div>

                  <div className="flex flex-col gap-1">
                    <Label htmlFor={nameId} className="text-xs font-medium text-muted-foreground">
                      <span>Nombre del subtest</span>
                      <span className="text-status-danger-fg" aria-hidden="true">
                        *
                      </span>
                    </Label>
                    <Input
                      id={nameId}
                      type="text"
                      value={subtest.name}
                      disabled={!isEditable}
                      aria-invalid={hasError("name")}
                      className="h-8 text-sm"
                      onChange={(event) => updateSubtest({ name: event.target.value })}
                    />
                    <FieldMessages problems={problemsByField.name} />
                  </div>
                </div>

                {/* Fila 2: Tiempo límite | Estrategia */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="flex flex-col gap-1">
                    <Label
                      htmlFor={timeLimitId}
                      className="text-xs font-medium text-muted-foreground"
                    >
                      Tiempo límite (segundos)
                    </Label>
                    <Input
                      id={timeLimitId}
                      type="number"
                      value={subtest.timeLimitSeconds === null ? "" : String(subtest.timeLimitSeconds)}
                      disabled={!isEditable}
                      aria-invalid={hasError("timeLimitSeconds")}
                      placeholder="Sin límite"
                      className="h-8 text-sm tabular-nums"
                      onChange={(event) => {
                        const raw = event.target.value.trim();
                        if (raw === "") {
                          updateSubtest({ timeLimitSeconds: null });
                          return;
                        }
                        const parsed = Number.parseInt(raw, 10);
                        updateSubtest({ timeLimitSeconds: Number.isFinite(parsed) ? parsed : null });
                      }}
                    />
                    <FieldMessages problems={problemsByField.timeLimitSeconds} />
                  </div>

                  <div className="flex flex-col gap-1">
                    <Label
                      htmlFor={strategySelectId}
                      className="text-xs font-medium text-muted-foreground"
                    >
                      Estrategia del subtest (informativa)
                    </Label>
                    {!canConfigureScoring ? (
                      <div className="flex flex-col gap-1">
                        <div
                          aria-readonly="true"
                          data-testid="subtest-strategy-readonly"
                          className="flex h-8 items-center justify-between rounded-md border border-border bg-muted px-2.5 text-xs text-foreground"
                        >
                          <span className="truncate">{readOnlyStrategyLabel}</span>
                          <Lock className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                        </div>
                        <p className="text-xs text-status-warning-fg">
                          Requiere <span className="font-mono">CALIFICACION_CONFIGURAR</span>.
                        </p>
                      </div>
                    ) : (
                      <select
                        id={strategySelectId}
                        value={subtest.strategyId === null ? "" : String(subtest.strategyId)}
                        disabled={!isEditable}
                        aria-invalid={hasError("strategyId")}
                        onChange={(event) => {
                          const raw = event.target.value;
                          updateSubtest({ strategyId: raw === "" ? null : Number(raw) });
                        }}
                        className={cn(
                          "border-input bg-input-background text-foreground focus-visible:border-ring focus-visible:ring-ring/50 flex h-8 w-full rounded-md border px-2.5 py-1 text-xs outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50",
                          "aria-invalid:border-destructive aria-invalid:ring-destructive/20",
                        )}
                      >
                        <option value="">Heredar de la versión</option>
                        {subtest.strategyId !== null && !currentStrategy && (
                          <option value={String(subtest.strategyId)}>
                            Estrategia #{subtest.strategyId}
                          </option>
                        )}
                        {strategies.map((strategy) => (
                          <option key={strategy.id} value={String(strategy.id)}>
                            {strategy.name} ({strategy.code})
                          </option>
                        ))}
                      </select>
                    )}
                    <p className="text-xs text-muted-foreground">
                      La calificación usa la estrategia de la versión. Este valor solo se guarda como
                      referencia.
                    </p>
                    <FieldMessages problems={problemsByField.strategyId} />
                  </div>
                </div>

                {/* Toggles: cada uno en su propia fila */}
                <div className="flex flex-col gap-2.5 rounded-md border border-border bg-muted/20 p-3">
                  <div className="flex items-start gap-3">
                    <Switch
                      id={requiredId}
                      checked={subtest.required}
                      disabled={!isEditable}
                      onCheckedChange={(checked) => updateSubtest({ required: checked })}
                      className="mt-0.5"
                    />
                    <div className="flex flex-col gap-0.5">
                      <Label
                        htmlFor={requiredId}
                        className="cursor-pointer text-xs font-medium text-foreground"
                      >
                        Subtest obligatorio
                      </Label>
                      <span className="text-xs text-muted-foreground">
                        El participante debe completar este subtest para finalizar la evaluación.
                      </span>
                    </div>
                  </div>

                  <div className="flex items-start gap-3">
                    <Switch
                      id={randomizeOptionsId}
                      checked={subtest.randomizeOptions}
                      disabled={!isEditable}
                      onCheckedChange={(checked) => updateSubtest({ randomizeOptions: checked })}
                      className="mt-0.5"
                    />
                    <div className="flex flex-col gap-0.5">
                      <Label
                        htmlFor={randomizeOptionsId}
                        className="cursor-pointer text-xs font-medium text-foreground"
                      >
                        Aleatorizar opciones
                      </Label>
                      <span className="text-xs text-muted-foreground">
                        Mezcla el orden de las opciones de respuesta en cada ítem.
                      </span>
                    </div>
                  </div>

                  {versionAllowsRandomizeItems && (
                    <div className="flex items-start gap-3">
                      <Switch
                        id={randomizeItemsId}
                        checked={subtest.randomizeItems}
                        disabled={!isEditable}
                        onCheckedChange={(checked) => updateSubtest({ randomizeItems: checked })}
                        className="mt-0.5"
                      />
                      <div className="flex flex-col gap-0.5">
                        <Label
                          htmlFor={randomizeItemsId}
                          className="cursor-pointer text-xs font-medium text-foreground"
                        >
                          Aleatorizar ítems del subtest
                        </Label>
                        <span className="text-xs text-muted-foreground">
                          Presenta los ítems de este subtest en orden aleatorio.
                        </span>
                      </div>
                    </div>
                  )}
                </div>

                {/* Descripción (interna) a ancho completo */}
                <div className="flex flex-col gap-1">
                  <Label
                    htmlFor={descriptionId}
                    className="text-xs font-medium text-muted-foreground"
                  >
                    Descripción
                  </Label>
                  <Textarea
                    id={descriptionId}
                    rows={2}
                    value={subtest.description}
                    disabled={!isEditable}
                    aria-invalid={hasError("description")}
                    placeholder="Descripción interna o constructo..."
                    onChange={(event) => updateSubtest({ description: event.target.value })}
                  />
                  <FieldMessages problems={problemsByField.description} />
                </div>
              </section>

              {/* Sección 2: Visible para el participante */}
              <section className="flex flex-col gap-3 border-t border-border pt-4">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Visible para el participante
                </h3>

                <div className="flex flex-col gap-1">
                  <Label
                    htmlFor={instructionsId}
                    className="text-xs font-medium text-muted-foreground"
                  >
                    Instrucciones del subtest
                  </Label>
                  <Textarea
                    id={instructionsId}
                    rows={3}
                    value={subtest.instructions}
                    disabled={!isEditable}
                    aria-invalid={hasError("instructions")}
                    placeholder="Consigna mostrada antes de iniciar..."
                    onChange={(event) => updateSubtest({ instructions: event.target.value })}
                  />
                  <FieldMessages problems={problemsByField.instructions} />
                </div>
              </section>
            </TabsContent>

            <TabsContent value="items">
              <ItemsTab
                subtest={subtest}
                activeItems={activeItems}
                validation={validation}
                itemProblems={problemsByField.items}
                readOnly={readOnly}
                canEdit={canEdit}
                canConfigureScoring={canConfigureScoring}
                expandedByItemId={expandedByItemId}
                onToggleItemExpanded={setItemExpanded}
                onExpandCreatedItem={handleExpandCreatedItem}
                onFocusItem={onFocusItem}
                registerCardRef={registerCardRef}
                onDispatch={onDispatch}
                onRegisterPendingFile={onRegisterPendingFile}
                onRemovePendingFile={onRemovePendingFile}
                renderFieldMessages={(problems) => <FieldMessages problems={problems} />}
              />
            </TabsContent>

            <TabsContent value="scoring" className="flex flex-col gap-4">
              {scoringContent}

              <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen} className="pt-1">
                <CollapsibleTrigger asChild>
                  <button
                    type="button"
                    className="flex w-full items-center justify-between rounded-md px-1 py-1.5 text-left text-xs font-medium text-muted-foreground hover:text-foreground"
                  >
                    <span className="flex items-center gap-1.5">
                      {advancedOpen ? (
                        <ChevronDown className="size-3.5" aria-hidden="true" />
                      ) : (
                        <ChevronRight className="size-3.5" aria-hidden="true" />
                      )}
                      <span>Modo avanzado · Reglas de calificación</span>
                    </span>
                    <span className="font-mono text-xs tabular-nums">{relevantRules.length}</span>
                  </button>
                </CollapsibleTrigger>
                <CollapsibleContent className="mt-2 rounded-md border border-border p-3">
                  <div className="flex flex-col gap-2.5 text-xs">
                    <div className="flex items-center justify-between rounded bg-muted/50 px-2.5 py-1.5">
                      <span className="font-medium text-muted-foreground">Regla predeterminada</span>
                      <span className="font-mono text-foreground">
                        {subtest.defaultRuleId !== null
                          ? `#${subtest.defaultRuleId}`
                          : "Sin regla asignada"}
                      </span>
                    </div>

                    {relevantRules.length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        No hay reglas de calificación registradas para este subtest.
                      </p>
                    ) : (
                      <ul className="flex flex-col gap-1.5">
                        {relevantRules.map((rule) => (
                          <li
                            key={rule.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded border border-border px-2.5 py-1.5"
                          >
                            <div className="flex flex-col gap-0.5">
                              <div className="flex items-center gap-2">
                                <span className="font-mono font-semibold text-foreground">
                                  #{rule.id}
                                </span>
                                <span className="font-medium text-foreground">{rule.ruleType}</span>
                              </div>
                              {rule.observation && (
                                <span className="text-muted-foreground">{rule.observation}</span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5">
                              <Badge variant="outline" className="font-mono text-xs tabular-nums">
                                Prioridad {rule.priority}
                              </Badge>
                              <Badge
                                variant={rule.active ? "secondary" : "outline"}
                                className="text-xs"
                              >
                                {rule.active ? "Activa" : "Inactiva"} · {rule.status}
                              </Badge>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </CollapsibleContent>
              </Collapsible>
            </TabsContent>

            <StepFooter back={footerBack} next={footerNext} />
          </CardContent>
        </Tabs>
      </Card>

      <ConfirmDialog
        open={confirmDeleteOpen}
        onOpenChange={setConfirmDeleteOpen}
        tone="danger"
        title="¿Eliminar subtest?"
        description={deleteDescription}
        confirmLabel="Eliminar subtest"
        cancelLabel="Cancelar"
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
