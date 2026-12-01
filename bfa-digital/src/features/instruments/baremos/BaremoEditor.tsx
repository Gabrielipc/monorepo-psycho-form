import { useId, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Layers,
  Lock,
  ShieldAlert,
  Trash2,
} from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "../../../app/components/ui/alert";
import { Button } from "../../../app/components/ui/button";
import { ConfirmDialog } from "../../../app/components/ui/confirm-dialog";
import { EmptyState } from "../../../app/components/ui/empty-state";
import { Input } from "../../../app/components/ui/input";
import { Label } from "../../../app/components/ui/label";
import { Textarea } from "../../../app/components/ui/textarea";
import { cn } from "../../../app/components/ui/utils";
import {
  createDefaultDraftId,
  isActiveDraftNode,
  nodeKeyOf,
  type DocumentAction,
  type DocumentBaremo,
  type DocumentProblem,
  type ValidationReport,
  type VersionDocument,
} from "../document";
import { catalogListQuery } from "../../catalogs/queries";
import { StepFooter, type StepNavigationTarget } from "../builder/StepFooter";
import { dimensionsQuery } from "../queries";
import { RangeTable } from "./RangeTable";

type BaremoPage = "header" | "ranges";

export interface BaremoEditorProps {
  document: VersionDocument;
  selectedBaremoDraftId?: string;
  validation: ValidationReport;
  readOnly: boolean;
  canConfigureBaremos: boolean;
  onSelectBaremo: (baremoDraftId?: string) => void;
  onDispatch: (action: DocumentAction) => void;
  navigation?: {
    back?: StepNavigationTarget;
    next?: StepNavigationTarget;
  };
}

const NATIVE_SELECT_CLASS =
  "border-input bg-input-background text-foreground focus-visible:border-ring focus-visible:ring-ring/50 flex h-9 w-full rounded-md border px-2.5 py-1 text-sm outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20";

const MAX_AGE_CRITERION = 120;

/** Convierte el texto de un input numérico en entero o null (vacío / no numérico). */
function parseAgeInput(raw: string): number | null {
  if (raw.trim() === "") return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : null;
}

function parseCatalogId(raw: string): number | null {
  return raw === "" ? null : Number(raw);
}

function isAgeOutOfRange(value: number | null): boolean {
  return value !== null && (value < 0 || value > MAX_AGE_CRITERION);
}

const PERSISTED_BAREMO_LOCK_MESSAGE =
  "Los baremos ya guardados no pueden eliminarse; edita sus valores o crea una nueva versión.";

function getBaremoStatus(
  problems: readonly DocumentProblem[],
): "error" | "warning" | "valid" {
  if (problems.some((problem) => problem.severity === "error")) return "error";
  if (problems.some((problem) => problem.severity === "warning")) return "warning";
  return "valid";
}

function BaremoValidationIcon({
  problems,
}: {
  problems: readonly DocumentProblem[];
}) {
  const status = getBaremoStatus(problems);
  if (status === "error") {
    return (
      <AlertCircle
        className="size-3.5 shrink-0 text-status-danger-fg"
        aria-label="Con errores"
      />
    );
  }
  if (status === "warning") {
    return (
      <AlertTriangle
        className="size-3.5 shrink-0 text-status-warning-fg"
        aria-label="Con advertencias"
      />
    );
  }
  return (
    <CheckCircle2
      className="size-3.5 shrink-0 text-status-success-fg"
      aria-label="Válido"
    />
  );
}

export function BaremoEditor({
  document,
  selectedBaremoDraftId,
  validation,
  readOnly,
  canConfigureBaremos,
  onSelectBaremo,
  onDispatch,
  navigation,
}: BaremoEditorProps) {
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [activePage, setActivePage] = useState<BaremoPage>("header");

  const codeId = useId();
  const nameId = useId();
  const groupId = useId();
  const descId = useId();
  const deleteHintId = useId();
  const scaleId = useId();
  const minAgeId = useId();
  const maxAgeId = useId();
  const sexId = useId();
  const careerId = useId();
  const validFromId = useId();
  const validToId = useId();
  const criteriaHintId = useId();

  const versionId = document.version.versionId;
  const dimensions = useQuery(dimensionsQuery(versionId));
  const sexCatalog = useQuery(catalogListQuery("sexos"));
  const careerCatalog = useQuery(catalogListQuery("carreras"));

  const editable = !readOnly && canConfigureBaremos;

  const activeBaremos = useMemo(
    () => document.baremos.filter(isActiveDraftNode),
    [document.baremos],
  );

  const dirtySet = useMemo(
    () => new Set(document.dirtyNodeIds),
    [document.dirtyNodeIds],
  );

  const activeBaremo: DocumentBaremo | null = useMemo(
    () =>
      activeBaremos.find((baremo) => baremo.draftId === selectedBaremoDraftId) ??
      activeBaremos[0] ??
      null,
    [activeBaremos, selectedBaremoDraftId],
  );

  const activeBaremoId = activeBaremo?.draftId ?? null;
  const [trackedBaremoId, setTrackedBaremoId] = useState<string | null>(activeBaremoId);
  if (trackedBaremoId !== activeBaremoId) {
    setTrackedBaremoId(activeBaremoId);
    setActivePage("header");
  }

  const activeBaremoKey = activeBaremo
    ? nodeKeyOf({ kind: "baremos", baremoDraftId: activeBaremo.draftId })
    : null;

  const activeProblems = useMemo(
    () => (activeBaremoKey ? (validation.byNodeKey[activeBaremoKey] ?? []) : []),
    [activeBaremoKey, validation.byNodeKey],
  );

  const activeErrors = useMemo(
    () => activeProblems.filter((problem) => problem.severity === "error"),
    [activeProblems],
  );
  const activeWarnings = useMemo(
    () => activeProblems.filter((problem) => problem.severity === "warning"),
    [activeProblems],
  );

  const codeError = activeErrors.find((problem) => problem.field === "code");
  const nameError = activeErrors.find((problem) => problem.field === "name");

  const handleCreateBaremo = () => {
    if (!editable) return;
    const draftId = createDefaultDraftId("bar");
    onDispatch({ type: "ADD_BAREMO", input: { draftId } });
    onSelectBaremo(draftId);
  };

  const updateBaremo = (
    patch: Extract<DocumentAction, { type: "UPDATE_BAREMO" }>["patch"],
  ) => {
    if (!editable || !activeBaremo) return;
    onDispatch({
      type: "UPDATE_BAREMO",
      baremoDraftId: activeBaremo.draftId,
      patch,
    });
  };

  const canDeleteBaremo = editable && activeBaremo !== null && activeBaremo.id === null;

  // Escalas: solo las activas, más la que ya apunta el baremo aunque esté inactiva o sea desconocida.
  const scaleOptions = useMemo(() => {
    const all = dimensions.data ?? [];
    const currentId = activeBaremo?.dimensionId ?? null;
    const options = all
      .filter((dimension) => dimension.active || dimension.id === currentId)
      .sort((a, b) => a.order - b.order || a.id - b.id)
      .map((dimension) => ({
        id: dimension.id,
        label: `${dimension.code} — ${dimension.name}${dimension.active ? "" : " (inactiva)"}`,
      }));
    if (currentId !== null && !options.some((option) => option.id === currentId)) {
      options.push({ id: currentId, label: `Escala #${currentId} (no disponible)` });
    }
    return options;
  }, [dimensions.data, activeBaremo?.dimensionId]);

  const catalogOptions = (
    items: ReadonlyArray<{ id: number; name: string; status: string }> | undefined,
    currentId: number | null,
    fallbackLabel: string,
  ) => {
    const options = (items ?? [])
      .filter((item) => item.status !== "INACTIVO" || item.id === currentId)
      .map((item) => ({ id: item.id, label: item.name }));
    if (currentId !== null && !options.some((option) => option.id === currentId)) {
      options.push({ id: currentId, label: `${fallbackLabel} #${currentId}` });
    }
    return options;
  };
  const sexOptions = catalogOptions(sexCatalog.data, activeBaremo?.sexId ?? null, "Sexo");
  const careerOptions = catalogOptions(
    careerCatalog.data,
    activeBaremo?.careerId ?? null,
    "Carrera",
  );

  // Validación local de criterios (el esquema del documento no los valida todavía).
  const minAgeOutOfRange = isAgeOutOfRange(activeBaremo?.minAge ?? null);
  const maxAgeOutOfRange = isAgeOutOfRange(activeBaremo?.maxAge ?? null);
  const ageRangeInvalid =
    activeBaremo !== null &&
    activeBaremo.minAge !== null &&
    activeBaremo.maxAge !== null &&
    activeBaremo.minAge > activeBaremo.maxAge;
  const validityInvalid =
    activeBaremo !== null &&
    activeBaremo.validFrom !== null &&
    activeBaremo.validTo !== null &&
    activeBaremo.validFrom > activeBaremo.validTo;

  const activeRangesCount = activeBaremo
    ? activeBaremo.ranges.filter(isActiveDraftNode).length
    : 0;
  const headerHasErrors =
    activeErrors.some((problem) => problem.field !== "ranges") ||
    minAgeOutOfRange ||
    maxAgeOutOfRange ||
    ageRangeInvalid ||
    validityInvalid;
  const headerHasWarnings =
    !headerHasErrors && activeWarnings.some((problem) => problem.field !== "ranges");
  const rangesHasErrors = activeErrors.some((problem) => problem.field === "ranges");
  const rangesHasWarnings =
    !rangesHasErrors && activeWarnings.some((problem) => problem.field === "ranges");

  return (
    <div className="min-w-0 space-y-4" data-slot="baremo-editor">
      {!canConfigureBaremos ? (
        <Alert className="border-status-info-border bg-status-info-bg text-status-info-fg">
          <ShieldAlert aria-hidden="true" />
          <AlertTitle>Sin permiso para configurar baremos</AlertTitle>
          <AlertDescription className="text-status-info-fg">
            Se requiere el permiso BAREMO_CONFIGURAR para editar o crear baremos. El contenido
            se muestra en modo solo lectura.
          </AlertDescription>
        </Alert>
      ) : readOnly ? (
        <Alert className="border-status-info-border bg-status-info-bg text-status-info-fg">
          <Lock aria-hidden="true" />
          <AlertTitle>Versión bloqueada en solo lectura</AlertTitle>
          <AlertDescription className="text-status-info-fg">
            Solo las versiones en estado Borrador permiten modificar baremos y rangos.
          </AlertDescription>
        </Alert>
      ) : null}

      {activeBaremos.length === 0 || !activeBaremo ? (
        <>
          <EmptyState
            icon={<Layers className="size-6 text-muted-foreground" aria-hidden="true" />}
            title="Sin baremos configurados"
            description="Crea un baremo para definir la transformación de puntajes directos en percentiles y categorías clínicas."
            action={
              <Button
                type="button"
                disabled={!editable}
                onClick={handleCreateBaremo}
              >
                Crear primer baremo
              </Button>
            }
          />
          <StepFooter back={navigation?.back} next={navigation?.next} />
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              role="tablist"
              aria-label="Baremos de la versión"
              className="flex flex-wrap items-center gap-2"
            >
              {activeBaremos.map((baremo) => {
                const baremoKey = nodeKeyOf({
                  kind: "baremos",
                  baremoDraftId: baremo.draftId,
                });
                const isSelected = baremo.draftId === activeBaremo.draftId;
                const isDirty = dirtySet.has(baremoKey);
                const nodeProblems = validation.byNodeKey[baremoKey] ?? [];
                const label = baremo.name.trim() || baremo.code.trim() || "Baremo sin nombre";

                return (
                  <button
                    key={baremo.draftId}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    onClick={() => onSelectBaremo(baremo.draftId)}
                    className={cn(
                      "inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm font-medium transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring",
                      isSelected
                        ? "border-primary bg-accent text-accent-foreground"
                        : "border-border bg-card text-foreground hover:bg-muted/60",
                    )}
                  >
                    {isDirty && (
                      <span
                        className="size-2 shrink-0 rounded-full bg-status-warning-solid"
                        aria-label="Cambios sin guardar"
                        title="Cambios sin guardar"
                      />
                    )}
                    <span className="truncate max-w-44">{label}</span>
                    {baremo.code.trim() !== "" && (
                      <span className="font-mono text-xs text-muted-foreground">
                        {baremo.code}
                      </span>
                    )}
                    <BaremoValidationIcon problems={nodeProblems} />
                  </button>
                );
              })}
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!editable}
              onClick={handleCreateBaremo}
            >
              Nuevo baremo
            </Button>
          </div>

          <div className="flex flex-wrap items-start justify-between gap-3">
            <nav
              aria-label="Secciones del baremo"
              className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-border bg-muted/40 p-1"
            >
              <button
                type="button"
                aria-current={activePage === "header" ? "step" : undefined}
                onClick={() => setActivePage("header")}
                className={cn(
                  "inline-flex h-8 items-center gap-2 rounded-md px-3 text-sm font-medium transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring",
                  activePage === "header"
                    ? "bg-card text-foreground shadow-[var(--shadow-xs)]"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "inline-flex size-5 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums",
                    activePage === "header"
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground",
                  )}
                >
                  1
                </span>
                <span>Encabezado</span>
                {headerHasErrors ? (
                  <AlertCircle
                    className="size-3.5 shrink-0 text-status-danger-fg"
                    aria-label="Con errores en encabezado"
                  />
                ) : headerHasWarnings ? (
                  <AlertTriangle
                    className="size-3.5 shrink-0 text-status-warning-fg"
                    aria-label="Con advertencias en encabezado"
                  />
                ) : null}
              </button>

              <button
                type="button"
                aria-current={activePage === "ranges" ? "step" : undefined}
                onClick={() => setActivePage("ranges")}
                className={cn(
                  "inline-flex h-8 items-center gap-2 rounded-md px-3 text-sm font-medium transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring",
                  activePage === "ranges"
                    ? "bg-card text-foreground shadow-[var(--shadow-xs)]"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "inline-flex size-5 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums",
                    activePage === "ranges"
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground",
                  )}
                >
                  2
                </span>
                <span>Rangos</span>
                <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-normal text-muted-foreground tabular-nums">
                  {activeRangesCount}
                </span>
                {rangesHasErrors ? (
                  <AlertCircle
                    className="size-3.5 shrink-0 text-status-danger-fg"
                    aria-label="Con errores en rangos"
                  />
                ) : rangesHasWarnings ? (
                  <AlertTriangle
                    className="size-3.5 shrink-0 text-status-warning-fg"
                    aria-label="Con advertencias en rangos"
                  />
                ) : null}
              </button>
            </nav>

            <div className="flex flex-col items-end gap-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!canDeleteBaremo}
                aria-describedby={activeBaremo.id !== null ? deleteHintId : undefined}
                title={
                  activeBaremo.id !== null
                    ? PERSISTED_BAREMO_LOCK_MESSAGE
                    : !editable
                      ? "Edición bloqueada en modo solo lectura"
                      : "Eliminar baremo local sin guardar"
                }
                onClick={() => {
                  if (canDeleteBaremo) {
                    setConfirmDeleteOpen(true);
                  }
                }}
                className={cn(
                  canDeleteBaremo &&
                    "border-status-danger-border text-status-danger-fg hover:bg-status-danger-bg",
                )}
              >
                <Trash2 className="size-4" aria-hidden="true" />
                <span>Eliminar baremo</span>
              </Button>
              {activeBaremo.id !== null && (
                <p
                  id={deleteHintId}
                  className="max-w-xs text-right text-xs text-muted-foreground"
                >
                  {PERSISTED_BAREMO_LOCK_MESSAGE}
                </p>
              )}
            </div>
          </div>

          {activeProblems.length > 0 && (
            <Alert
              className={
                activeErrors.length > 0
                  ? "border-status-danger-border bg-status-danger-bg text-status-danger-fg"
                  : "border-status-warning-border bg-status-warning-bg text-status-warning-fg"
              }
            >
              {activeErrors.length > 0 ? (
                <AlertCircle aria-hidden="true" />
              ) : (
                <AlertTriangle aria-hidden="true" />
              )}
              <AlertTitle>
                {activeErrors.length > 0
                  ? `Validación del baremo (${activeErrors.length} ${activeErrors.length === 1 ? "error" : "errores"})`
                  : `Advertencias del baremo (${activeWarnings.length})`}
              </AlertTitle>
              <AlertDescription
                className={
                  activeErrors.length > 0
                    ? "text-status-danger-fg"
                    : "text-status-warning-fg"
                }
              >
                <ul className="list-disc pl-4 space-y-1">
                  {activeProblems.map((problem) => (
                    <li key={problem.id}>{problem.message}</li>
                  ))}
                </ul>
              </AlertDescription>
            </Alert>
          )}

          {activePage === "header" ? (
            <>
              <div className="rounded-lg border border-border bg-card p-4 shadow-[var(--shadow-xs)] space-y-4">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor={codeId} className="text-sm font-medium text-foreground">
                      Código <span className="text-status-danger-fg">*</span>
                    </Label>
                    <Input
                      id={codeId}
                      value={activeBaremo.code}
                      disabled={!editable}
                      aria-invalid={Boolean(codeError) || undefined}
                      placeholder="Ej. BAR-GENERAL"
                      onChange={(event) => updateBaremo({ code: event.target.value })}
                      className={cn(
                        "font-mono",
                        codeError &&
                          "border-status-danger-solid ring-2 ring-status-danger-bg",
                      )}
                    />
                    {codeError && (
                      <p className="flex items-center gap-1 text-xs text-status-danger-fg">
                        <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
                        <span>{codeError.message}</span>
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor={nameId} className="text-sm font-medium text-foreground">
                      Nombre <span className="text-status-danger-fg">*</span>
                    </Label>
                    <Input
                      id={nameId}
                      value={activeBaremo.name}
                      disabled={!editable}
                      aria-invalid={Boolean(nameError) || undefined}
                      placeholder="Ej. Baremo General Adultos"
                      onChange={(event) => updateBaremo({ name: event.target.value })}
                      className={cn(
                        nameError &&
                          "border-status-danger-solid ring-2 ring-status-danger-bg",
                      )}
                    />
                    {nameError && (
                      <p className="flex items-center gap-1 text-xs text-status-danger-fg">
                        <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
                        <span>{nameError.message}</span>
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5 md:col-span-2">
                    <Label htmlFor={groupId} className="text-sm font-medium text-foreground">
                      Grupo normativo
                    </Label>
                    <Input
                      id={groupId}
                      value={activeBaremo.normativeGroup}
                      disabled={!editable}
                      placeholder="Ej. General / Universitarios"
                      onChange={(event) => updateBaremo({ normativeGroup: event.target.value })}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor={descId} className="text-sm font-medium text-foreground">
                    Descripción
                  </Label>
                  <Textarea
                    id={descId}
                    rows={2}
                    value={activeBaremo.description}
                    disabled={!editable}
                    placeholder="Criterios de aplicación, muestra normativa y notas clínicas..."
                    onChange={(event) => updateBaremo({ description: event.target.value })}
                  />
                </div>

                <fieldset
                  className="space-y-3 border-t border-border pt-4"
                  data-slot="baremo-criteria"
                  aria-describedby={criteriaHintId}
                >
                  <legend className="text-sm font-semibold text-foreground">
                    Escala y criterios de aplicación
                  </legend>
                  <p id={criteriaHintId} className="text-xs text-muted-foreground">
                    Al calificar se usa el baremo más específico que aplica al participante (edad, sexo,
                    carrera y fecha).
                  </p>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <div className="space-y-1.5 md:col-span-2">
                      <Label htmlFor={scaleId} className="text-sm font-medium text-foreground">
                        Escala
                      </Label>
                      <select
                        id={scaleId}
                        value={activeBaremo.dimensionId === null ? "" : String(activeBaremo.dimensionId)}
                        disabled={!editable}
                        onChange={(event) =>
                          updateBaremo({ dimensionId: parseCatalogId(event.target.value) })
                        }
                        className={NATIVE_SELECT_CLASS}
                      >
                        <option value="">Total de la versión</option>
                        {scaleOptions.map((option) => (
                          <option key={option.id} value={String(option.id)}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                      {dimensions.isError && (
                        <p className="text-xs text-status-warning-fg">
                          No se pudieron cargar las escalas de la versión.
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor={minAgeId} className="text-sm font-medium text-foreground">
                        Edad mínima
                      </Label>
                      <Input
                        id={minAgeId}
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={MAX_AGE_CRITERION}
                        step={1}
                        value={activeBaremo.minAge ?? ""}
                        disabled={!editable}
                        aria-invalid={minAgeOutOfRange || ageRangeInvalid || undefined}
                        placeholder="Sin mínimo"
                        onChange={(event) => updateBaremo({ minAge: parseAgeInput(event.target.value) })}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor={maxAgeId} className="text-sm font-medium text-foreground">
                        Edad máxima
                      </Label>
                      <Input
                        id={maxAgeId}
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={MAX_AGE_CRITERION}
                        step={1}
                        value={activeBaremo.maxAge ?? ""}
                        disabled={!editable}
                        aria-invalid={maxAgeOutOfRange || ageRangeInvalid || undefined}
                        placeholder="Sin máximo"
                        onChange={(event) => updateBaremo({ maxAge: parseAgeInput(event.target.value) })}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor={sexId} className="text-sm font-medium text-foreground">
                        Sexo
                      </Label>
                      <select
                        id={sexId}
                        value={activeBaremo.sexId === null ? "" : String(activeBaremo.sexId)}
                        disabled={!editable}
                        onChange={(event) => updateBaremo({ sexId: parseCatalogId(event.target.value) })}
                        className={NATIVE_SELECT_CLASS}
                      >
                        <option value="">Cualquiera</option>
                        {sexOptions.map((option) => (
                          <option key={option.id} value={String(option.id)}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor={careerId} className="text-sm font-medium text-foreground">
                        Carrera
                      </Label>
                      <select
                        id={careerId}
                        value={activeBaremo.careerId === null ? "" : String(activeBaremo.careerId)}
                        disabled={!editable}
                        onChange={(event) =>
                          updateBaremo({ careerId: parseCatalogId(event.target.value) })
                        }
                        className={NATIVE_SELECT_CLASS}
                      >
                        <option value="">Cualquiera</option>
                        {careerOptions.map((option) => (
                          <option key={option.id} value={String(option.id)}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor={validFromId} className="text-sm font-medium text-foreground">
                        Vigente desde
                      </Label>
                      <Input
                        id={validFromId}
                        type="date"
                        value={activeBaremo.validFrom ?? ""}
                        disabled={!editable}
                        aria-invalid={validityInvalid || undefined}
                        onChange={(event) => updateBaremo({ validFrom: event.target.value || null })}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor={validToId} className="text-sm font-medium text-foreground">
                        Vigente hasta
                      </Label>
                      <Input
                        id={validToId}
                        type="date"
                        value={activeBaremo.validTo ?? ""}
                        disabled={!editable}
                        aria-invalid={validityInvalid || undefined}
                        onChange={(event) => updateBaremo({ validTo: event.target.value || null })}
                      />
                    </div>
                  </div>

                  {(minAgeOutOfRange || maxAgeOutOfRange || ageRangeInvalid || validityInvalid) && (
                    <ul
                      role="alert"
                      className="space-y-1 text-xs text-status-danger-fg"
                      data-slot="baremo-criteria-errors"
                    >
                      {(minAgeOutOfRange || maxAgeOutOfRange) && (
                        <li className="flex items-center gap-1">
                          <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
                          <span>Las edades deben ser números enteros entre 0 y 120.</span>
                        </li>
                      )}
                      {ageRangeInvalid && (
                        <li className="flex items-center gap-1">
                          <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
                          <span>La edad mínima no puede ser mayor que la edad máxima.</span>
                        </li>
                      )}
                      {validityInvalid && (
                        <li className="flex items-center gap-1">
                          <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
                          <span>La fecha de inicio de vigencia no puede ser posterior a la de fin.</span>
                        </li>
                      )}
                    </ul>
                  )}
                </fieldset>
              </div>

              <StepFooter
                back={navigation?.back}
                next={{
                  label: "Rangos",
                  onSelect: () => setActivePage("ranges"),
                }}
              />
            </>
          ) : (
            <>
              <RangeTable
                baremo={activeBaremo}
                readOnly={readOnly}
                canConfigureBaremos={canConfigureBaremos}
                problems={activeProblems}
                onDispatch={onDispatch}
              />

              <StepFooter
                back={{
                  label: "Encabezado",
                  onSelect: () => setActivePage("header"),
                }}
                next={navigation?.next}
              />
            </>
          )}

          <ConfirmDialog
            open={confirmDeleteOpen}
            onOpenChange={setConfirmDeleteOpen}
            tone="danger"
            title="¿Eliminar baremo?"
            description={`Se eliminará el baremo "${activeBaremo.name.trim() || activeBaremo.code.trim() || "sin nombre"}" y sus ${activeBaremo.ranges.filter(isActiveDraftNode).length} rangos locales. Esta acción no se puede deshacer.`}
            confirmLabel="Confirmar eliminación"
            cancelLabel="Cancelar"
            onConfirm={() => {
              const remaining = activeBaremos.filter(
                (baremo) => baremo.draftId !== activeBaremo.draftId,
              );
              onDispatch({
                type: "DELETE_BAREMO",
                baremoDraftId: activeBaremo.draftId,
              });
              onSelectBaremo(remaining[0]?.draftId);
            }}
          />
        </>
      )}
    </div>
  );
}
