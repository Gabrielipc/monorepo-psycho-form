import { useId, useMemo, useState, type FormEvent } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Lock,
  Pencil,
  Plus,
  ShieldAlert,
  Sparkles,
  Trash2,
} from "lucide-react";

import { toApiError } from "../../../api/errors";
import type { Dimension } from "../../../api/schemas/instruments";
import { Alert, AlertDescription, AlertTitle } from "../../../app/components/ui/alert";
import { Badge } from "../../../app/components/ui/badge";
import { Button } from "../../../app/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "../../../app/components/ui/card";
import { ConfirmDialog } from "../../../app/components/ui/confirm-dialog";
import { Input } from "../../../app/components/ui/input";
import { Label } from "../../../app/components/ui/label";
import { LoadingState } from "../../../app/components/ui/loading-state";
import { Switch } from "../../../app/components/ui/switch";
import { Textarea } from "../../../app/components/ui/textarea";
import { cn } from "../../../app/components/ui/utils";
import { isActiveDraftNode, type VersionDocument } from "../document";
import {
  useCreateDimension,
  useDeleteDimension,
  useDimensions,
  useUpdateDimension,
} from "./hooks";

export interface DimensionsPanelProps {
  document: VersionDocument;
  readOnly: boolean;
  canConfigureScoring: boolean;
}

interface DimensionFormState {
  mode: "create" | "edit";
  editing: Dimension | null;
  code: string;
  name: string;
  description: string;
  subtestId: number | null;
  orderText: string;
  minScoreText: string;
  maxScoreText: string;
  active: boolean;
}

const PATCH_IMMUTABLE_HELPER = "Para quitar este valor, desactiva la escala y crea otra";
const MAX_CODE_LENGTH = 60;
const MAX_NAME_LENGTH = 150;

function formatRange(minScore: number | null, maxScore: number | null): string {
  if (minScore !== null && maxScore !== null) return `${minScore} – ${maxScore}`;
  if (minScore !== null) return `Mín. ${minScore}`;
  if (maxScore !== null) return `Máx. ${maxScore}`;
  return "Sin límites";
}

function parseOptionalNumber(raw: string): { valid: boolean; value: number | null } {
  const trimmed = raw.trim();
  if (trimmed === "") return { valid: true, value: null };
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return { valid: false, value: null };
  return { valid: true, value: parsed };
}

function buildInitialForm(mode: "create", defaultOrder: number): DimensionFormState;
function buildInitialForm(mode: "edit", defaultOrder: number, dim: Dimension): DimensionFormState;
function buildInitialForm(
  mode: "create" | "edit",
  defaultOrder: number,
  dim?: Dimension,
): DimensionFormState {
  if (mode === "edit" && dim) {
    return {
      mode: "edit",
      editing: dim,
      code: dim.code,
      name: dim.name,
      description: dim.description ?? "",
      subtestId: dim.subtestId,
      orderText: String(dim.order),
      minScoreText: dim.minScore === null ? "" : String(dim.minScore),
      maxScoreText: dim.maxScore === null ? "" : String(dim.maxScore),
      active: dim.active,
    };
  }
  return {
    mode: "create",
    editing: null,
    code: "",
    name: "",
    description: "",
    subtestId: null,
    orderText: String(defaultOrder),
    minScoreText: "",
    maxScoreText: "",
    active: true,
  };
}

export function DimensionsPanel({
  document,
  readOnly,
  canConfigureScoring,
}: DimensionsPanelProps) {
  const versionId = document.version.versionId;
  const isLocked = readOnly || !canConfigureScoring;

  const dimensionsQuery = useDimensions(versionId);
  const createMutation = useCreateDimension(versionId);
  const updateMutation = useUpdateDimension(versionId);
  const deleteMutation = useDeleteDimension(versionId);

  const [formState, setFormState] = useState<DimensionFormState | null>(null);
  const [subtestClearBlocked, setSubtestClearBlocked] = useState(false);
  const [confirmDeleteTarget, setConfirmDeleteTarget] = useState<Dimension | null>(null);
  const [bulkPending, setBulkPending] = useState(false);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const codeInputId = useId();
  const nameInputId = useId();
  const descInputId = useId();
  const subtestSelectId = useId();
  const orderInputId = useId();
  const minInputId = useId();
  const maxInputId = useId();
  const activeSwitchId = useId();

  const dimensions = useMemo(
    () =>
      [...(dimensionsQuery.data ?? [])].sort(
        (a, b) => a.order - b.order || a.id - b.id,
      ),
    [dimensionsQuery.data],
  );

  const activeSubtests = useMemo(
    () =>
      [...document.subtests]
        .filter(isActiveDraftNode)
        .sort((a, b) => a.order - b.order),
    [document.subtests],
  );

  const savedActiveSubtests = useMemo(
    () => activeSubtests.filter((s): s is typeof s & { id: number } => s.id !== null),
    [activeSubtests],
  );

  const hasUnsavedSubtests = useMemo(
    () => activeSubtests.some((s) => s.id === null),
    [activeSubtests],
  );

  const subtestById = useMemo(() => {
    const map = new Map<number, string>();
    for (const subtest of document.subtests) {
      if (subtest.id !== null) {
        map.set(subtest.id, subtest.name || subtest.code);
      }
    }
    return map;
  }, [document.subtests]);

  const nextDefaultOrder = useMemo(() => {
    if (dimensions.length === 0) return 1;
    return Math.max(...dimensions.map((d) => d.order)) + 1;
  }, [dimensions]);

  const formValidation = useMemo(() => {
    if (!formState) {
      return {
        valid: false,
        errors: {} as Record<string, string>,
        cannotClearMin: false,
        cannotClearMax: false,
      };
    }
    const errors: Record<string, string> = {};
    const trimmedCode = formState.code.trim();
    const trimmedName = formState.name.trim();

    if (trimmedCode.length === 0) {
      errors.code = "El código es obligatorio.";
    } else if (trimmedCode.length > MAX_CODE_LENGTH) {
      errors.code = `El código no puede superar ${MAX_CODE_LENGTH} caracteres.`;
    }

    if (trimmedName.length === 0) {
      errors.name = "El nombre es obligatorio.";
    } else if (trimmedName.length > MAX_NAME_LENGTH) {
      errors.name = `El nombre no puede superar ${MAX_NAME_LENGTH} caracteres.`;
    }

    const parsedOrder = Number(formState.orderText.trim());
    if (
      formState.orderText.trim() === "" ||
      !Number.isInteger(parsedOrder)
    ) {
      errors.order = "El orden debe ser un número entero.";
    }

    const minParsed = parseOptionalNumber(formState.minScoreText);
    const maxParsed = parseOptionalNumber(formState.maxScoreText);
    if (!minParsed.valid) {
      errors.minScore = "El puntaje mínimo debe ser un número válido.";
    }
    if (!maxParsed.valid) {
      errors.maxScore = "El puntaje máximo debe ser un número válido.";
    }
    if (
      minParsed.valid &&
      maxParsed.valid &&
      minParsed.value !== null &&
      maxParsed.value !== null &&
      minParsed.value > maxParsed.value
    ) {
      errors.range = "El puntaje mínimo no puede ser mayor que el puntaje máximo.";
    }

    const editing = formState.editing;
    const cannotClearMin =
      formState.mode === "edit" &&
      editing !== null &&
      editing.minScore !== null &&
      formState.minScoreText.trim() === "";
    const cannotClearMax =
      formState.mode === "edit" &&
      editing !== null &&
      editing.maxScore !== null &&
      formState.maxScoreText.trim() === "";

    return {
      valid: Object.keys(errors).length === 0 && !cannotClearMin && !cannotClearMax,
      errors,
      cannotClearMin,
      cannotClearMax,
    };
  }, [formState]);

  const isMutating =
    createMutation.isPending ||
    updateMutation.isPending ||
    deleteMutation.isPending ||
    bulkPending;

  const openCreateForm = () => {
    setErrorMessage(null);
    setFeedbackMessage(null);
    setSubtestClearBlocked(false);
    setFormState(buildInitialForm("create", nextDefaultOrder));
  };

  const openEditForm = (dim: Dimension) => {
    setErrorMessage(null);
    setFeedbackMessage(null);
    setSubtestClearBlocked(false);
    setFormState(buildInitialForm("edit", nextDefaultOrder, dim));
  };

  const closeForm = () => {
    setFormState(null);
    setSubtestClearBlocked(false);
  };

  const handleSubmitForm = async (event: FormEvent) => {
    event.preventDefault();
    if (!formState || isLocked || !formValidation.valid) return;

    setErrorMessage(null);
    setFeedbackMessage(null);

    const code = formState.code.trim();
    const name = formState.name.trim();
    const order = Number.parseInt(formState.orderText.trim(), 10);
    const minScore = parseOptionalNumber(formState.minScoreText).value;
    const maxScore = parseOptionalNumber(formState.maxScoreText).value;
    const trimmedDescription = formState.description.trim();

    try {
      if (formState.mode === "create") {
        await createMutation.mutateAsync({
          code,
          name,
          description: trimmedDescription === "" ? null : trimmedDescription,
          subtestId: formState.subtestId,
          order,
          minScore,
          maxScore,
          active: formState.active,
        });
        setFeedbackMessage(`Escala "${name}" creada correctamente.`);
      } else if (formState.editing) {
        await updateMutation.mutateAsync({
          dimensionId: formState.editing.id,
          payload: {
            code,
            name,
            description: trimmedDescription,
            ...(formState.subtestId !== null ? { subtestId: formState.subtestId } : {}),
            order,
            ...(minScore !== null ? { minScore } : {}),
            ...(maxScore !== null ? { maxScore } : {}),
            active: formState.active,
          },
        });
        setFeedbackMessage(`Escala "${name}" actualizada correctamente.`);
      }
      closeForm();
    } catch (err) {
      setErrorMessage(toApiError(err).message);
    }
  };

  const handleCreateOnePerSubtest = async () => {
    if (isLocked || isMutating) return;
    setErrorMessage(null);
    setFeedbackMessage(null);

    const existingSubtestIds = new Set(
      dimensions
        .map((d) => d.subtestId)
        .filter((id): id is number => id !== null),
    );
    const missingSubtests = savedActiveSubtests.filter(
      (s) => !existingSubtestIds.has(s.id),
    );

    if (missingSubtests.length === 0) {
      setFeedbackMessage(
        "Se crearon 0 escalas: todos los subtests guardados ya tienen una escala asociada.",
      );
      return;
    }

    setBulkPending(true);
    let createdCount = 0;
    let nextOrder = nextDefaultOrder;

    try {
      for (const subtest of missingSubtests) {
        const code = (subtest.code.trim() || `SUB-${subtest.id}`).slice(0, MAX_CODE_LENGTH);
        const name = (subtest.name.trim() || code).slice(0, MAX_NAME_LENGTH);
        await createMutation.mutateAsync({
          code,
          name,
          subtestId: subtest.id,
          order: nextOrder,
          active: true,
        });
        createdCount += 1;
        nextOrder += 1;
      }
      setFeedbackMessage(
        createdCount === 1
          ? "Se creó 1 escala a partir de los subtests."
          : `Se crearon ${createdCount} escalas a partir de los subtests.`,
      );
    } catch (err) {
      const msg = toApiError(err).message;
      setErrorMessage(
        createdCount > 0
          ? `Se crearon ${createdCount} escalas antes del error: ${msg}`
          : msg,
      );
    } finally {
      setBulkPending(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteTarget || isLocked) return;
    const target = confirmDeleteTarget;
    setErrorMessage(null);
    setFeedbackMessage(null);

    // Un baremo del borrador (aún sin guardar) puede apuntar a la escala: el backend no lo ve
    // y permitiría el DELETE, y el siguiente guardado fallaría. Se pide reasignarlo antes.
    const referencingBaremos = document.baremos.filter(
      (baremo) => isActiveDraftNode(baremo) && baremo.dimensionId === target.id,
    );
    if (referencingBaremos.length > 0) {
      setConfirmDeleteTarget(null);
      setErrorMessage(
        `No se puede eliminar la escala "${target.name}": la usan los baremos ${referencingBaremos
          .map((baremo) => baremo.code || baremo.name || "(sin código)")
          .join(", ")}. Reasígnalos o desactiva la escala.`,
      );
      return;
    }

    try {
      await deleteMutation.mutateAsync(target.id);
      if (formState?.editing?.id === target.id) {
        closeForm();
      }
      setFeedbackMessage(`Escala "${target.name}" eliminada.`);
    } catch (err) {
      const apiError = toApiError(err);
      if (apiError.status === 409) {
        try {
          await updateMutation.mutateAsync({
            dimensionId: target.id,
            payload: { active: false },
          });
          if (formState?.editing?.id === target.id) {
            closeForm();
          }
          setFeedbackMessage("La escala está en uso; se desactivó en su lugar.");
        } catch (updateErr) {
          setErrorMessage(toApiError(updateErr).message);
        }
        return;
      }
      setErrorMessage(apiError.message);
    }
  };

  return (
    <div className="space-y-4" data-slot="dimensions-panel">
      {!canConfigureScoring ? (
        <Alert className="border-status-info-border bg-status-info-bg text-status-info-fg">
          <ShieldAlert aria-hidden="true" />
          <AlertTitle>Sin permiso para configurar escalas</AlertTitle>
          <AlertDescription className="text-status-info-fg">
            Se requiere el permiso <code className="font-mono">CALIFICACION_CONFIGURAR</code> para
            crear, editar o eliminar escalas.
          </AlertDescription>
        </Alert>
      ) : readOnly ? (
        <Alert className="border-status-info-border bg-status-info-bg text-status-info-fg">
          <Lock aria-hidden="true" />
          <AlertTitle>Versión bloqueada en solo lectura</AlertTitle>
          <AlertDescription className="text-status-info-fg">
            Solo las versiones en estado Borrador permiten modificar escalas de resultado.
          </AlertDescription>
        </Alert>
      ) : null}

      {hasUnsavedSubtests && (
        <Alert className="border-status-warning-border bg-status-warning-bg text-status-warning-fg">
          <AlertTriangle aria-hidden="true" />
          <AlertDescription className="text-xs text-status-warning-fg">
            Guarda la versión para asociar escalas a subtests nuevos
          </AlertDescription>
        </Alert>
      )}

      {feedbackMessage && (
        <Alert className="border-status-success-border bg-status-success-bg text-status-success-fg">
          <CheckCircle2 aria-hidden="true" />
          <AlertDescription className="text-xs text-status-success-fg">
            {feedbackMessage}
          </AlertDescription>
        </Alert>
      )}

      {errorMessage && (
        <Alert className="border-status-danger-border bg-status-danger-bg text-status-danger-fg">
          <AlertCircle aria-hidden="true" />
          <AlertDescription className="text-xs text-status-danger-fg">
            {errorMessage}
          </AlertDescription>
        </Alert>
      )}

      <Card className="border-border bg-card shadow-[var(--shadow-xs)]">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3">
          <div>
            <CardTitle className="text-base font-semibold text-foreground">Escalas</CardTitle>
            <p className="text-xs text-muted-foreground">
              Dimensiones de resultado de la versión ordenadas por presentación.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={
                isLocked ||
                isMutating ||
                dimensionsQuery.isLoading ||
                dimensionsQuery.isError ||
                savedActiveSubtests.length === 0
              }
              onClick={() => void handleCreateOnePerSubtest()}
            >
              <Sparkles className="size-3.5" aria-hidden="true" />
              <span>Crear una escala por subtest</span>
            </Button>

            <Button
              type="button"
              size="sm"
              disabled={
                isLocked || isMutating || dimensionsQuery.isLoading || dimensionsQuery.isError
              }
              onClick={openCreateForm}
            >
              <Plus className="size-3.5" aria-hidden="true" />
              <span>Nueva escala</span>
            </Button>
          </div>
        </CardHeader>

        <CardContent className="space-y-4 p-5">
          {dimensionsQuery.isLoading ? (
            <LoadingState message="Cargando escalas..." />
          ) : dimensionsQuery.isError ? (
            <Alert className="border-status-danger-border bg-status-danger-bg text-status-danger-fg">
              <AlertCircle aria-hidden="true" />
              <AlertTitle>No se pudieron cargar las escalas</AlertTitle>
              <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-xs text-status-danger-fg">
                <span>{toApiError(dimensionsQuery.error).message}</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void dimensionsQuery.refetch()}
                >
                  Reintentar
                </Button>
              </AlertDescription>
            </Alert>
          ) : (
            <>
              {formState && (
                <form
                  onSubmit={(e) => void handleSubmitForm(e)}
                  className="space-y-4 rounded-lg border border-border bg-muted/20 p-4"
                >
                  <div className="flex items-center justify-between border-b border-border pb-2">
                    <h3 className="text-sm font-semibold text-foreground">
                      {formState.mode === "create"
                        ? "Nueva escala"
                        : `Editar escala: ${formState.editing?.code ?? ""}`}
                    </h3>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={isMutating}
                      onClick={closeForm}
                    >
                      Cancelar
                    </Button>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="space-y-1">
                      <Label htmlFor={codeInputId} className="text-xs font-medium">
                        Código <span className="text-status-danger-fg">*</span>
                      </Label>
                      <Input
                        id={codeInputId}
                        value={formState.code}
                        maxLength={MAX_CODE_LENGTH}
                        disabled={isLocked || isMutating}
                        aria-invalid={Boolean(formValidation.errors.code)}
                        placeholder="Ej. ESC-MEM"
                        className="h-8 font-mono text-xs"
                        onChange={(e) =>
                          setFormState((prev) =>
                            prev ? { ...prev, code: e.target.value } : prev,
                          )
                        }
                      />
                      {formValidation.errors.code && (
                        <p className="text-xs text-status-danger-fg">
                          {formValidation.errors.code}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1 lg:col-span-2">
                      <Label htmlFor={nameInputId} className="text-xs font-medium">
                        Nombre <span className="text-status-danger-fg">*</span>
                      </Label>
                      <Input
                        id={nameInputId}
                        value={formState.name}
                        maxLength={MAX_NAME_LENGTH}
                        disabled={isLocked || isMutating}
                        aria-invalid={Boolean(formValidation.errors.name)}
                        placeholder="Ej. Memoria de trabajo"
                        className="h-8 text-sm"
                        onChange={(e) =>
                          setFormState((prev) =>
                            prev ? { ...prev, name: e.target.value } : prev,
                          )
                        }
                      />
                      {formValidation.errors.name && (
                        <p className="text-xs text-status-danger-fg">
                          {formValidation.errors.name}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor={orderInputId} className="text-xs font-medium">
                        Orden
                      </Label>
                      <Input
                        id={orderInputId}
                        type="number"
                        step={1}
                        value={formState.orderText}
                        disabled={isLocked || isMutating}
                        aria-invalid={Boolean(formValidation.errors.order)}
                        className="h-8 text-sm tabular-nums"
                        onChange={(e) =>
                          setFormState((prev) =>
                            prev ? { ...prev, orderText: e.target.value } : prev,
                          )
                        }
                      />
                      {formValidation.errors.order && (
                        <p className="text-xs text-status-danger-fg">
                          {formValidation.errors.order}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="space-y-1">
                      <Label htmlFor={subtestSelectId} className="text-xs font-medium">
                        Subtest asociado
                      </Label>
                      <select
                        id={subtestSelectId}
                        value={formState.subtestId === null ? "" : String(formState.subtestId)}
                        disabled={isLocked || isMutating}
                        onChange={(e) => {
                          const raw = e.target.value;
                          const editingHasSubtest =
                            formState.mode === "edit" &&
                            formState.editing?.subtestId !== null;
                          if (editingHasSubtest && raw === "") {
                            setSubtestClearBlocked(true);
                            return;
                          }
                          setSubtestClearBlocked(false);
                          setFormState((prev) =>
                            prev
                              ? { ...prev, subtestId: raw === "" ? null : Number(raw) }
                              : prev,
                          );
                        }}
                        className={cn(
                          "border-input bg-input-background text-foreground focus-visible:border-ring focus-visible:ring-ring/50 flex h-8 w-full rounded-md border px-2.5 py-1 text-xs outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50",
                        )}
                      >
                        <option
                          value=""
                          disabled={
                            formState.mode === "edit" &&
                            formState.editing?.subtestId !== null
                          }
                        >
                          Ninguno
                        </option>
                        {formState.subtestId !== null &&
                          !savedActiveSubtests.some((s) => s.id === formState.subtestId) && (
                            <option value={String(formState.subtestId)}>
                              {subtestById.get(formState.subtestId) ??
                                `Subtest #${formState.subtestId}`}
                            </option>
                          )}
                        {savedActiveSubtests.map((subtest) => (
                          <option key={subtest.id} value={String(subtest.id)}>
                            {subtest.name} ({subtest.code})
                          </option>
                        ))}
                      </select>
                      {(subtestClearBlocked ||
                        (formState.mode === "edit" &&
                          formState.editing?.subtestId !== null)) && (
                        <p className="text-xs text-muted-foreground">
                          {PATCH_IMMUTABLE_HELPER}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor={minInputId} className="text-xs font-medium">
                        Puntaje mínimo
                      </Label>
                      <Input
                        id={minInputId}
                        type="number"
                        step="any"
                        value={formState.minScoreText}
                        disabled={isLocked || isMutating}
                        aria-invalid={
                          Boolean(formValidation.errors.minScore) ||
                          Boolean(formValidation.errors.range) ||
                          formValidation.cannotClearMin
                        }
                        placeholder="Opcional"
                        className="h-8 text-sm tabular-nums"
                        onChange={(e) =>
                          setFormState((prev) =>
                            prev ? { ...prev, minScoreText: e.target.value } : prev,
                          )
                        }
                      />
                      {formValidation.errors.minScore && (
                        <p className="text-xs text-status-danger-fg">
                          {formValidation.errors.minScore}
                        </p>
                      )}
                      {formValidation.cannotClearMin && (
                        <p className="text-xs text-status-warning-fg">
                          {PATCH_IMMUTABLE_HELPER}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor={maxInputId} className="text-xs font-medium">
                        Puntaje máximo
                      </Label>
                      <Input
                        id={maxInputId}
                        type="number"
                        step="any"
                        value={formState.maxScoreText}
                        disabled={isLocked || isMutating}
                        aria-invalid={
                          Boolean(formValidation.errors.maxScore) ||
                          Boolean(formValidation.errors.range) ||
                          formValidation.cannotClearMax
                        }
                        placeholder="Opcional"
                        className="h-8 text-sm tabular-nums"
                        onChange={(e) =>
                          setFormState((prev) =>
                            prev ? { ...prev, maxScoreText: e.target.value } : prev,
                          )
                        }
                      />
                      {formValidation.errors.maxScore && (
                        <p className="text-xs text-status-danger-fg">
                          {formValidation.errors.maxScore}
                        </p>
                      )}
                      {formValidation.cannotClearMax && (
                        <p className="text-xs text-status-warning-fg">
                          {PATCH_IMMUTABLE_HELPER}
                        </p>
                      )}
                    </div>
                  </div>

                  {formValidation.errors.range && (
                    <p className="text-xs text-status-danger-fg">
                      {formValidation.errors.range}
                    </p>
                  )}

                  <div className="space-y-1">
                    <Label htmlFor={descInputId} className="text-xs font-medium">
                      Descripción
                    </Label>
                    <Textarea
                      id={descInputId}
                      rows={2}
                      value={formState.description}
                      disabled={isLocked || isMutating}
                      placeholder="Descripción opcional de lo que mide esta escala..."
                      onChange={(e) =>
                        setFormState((prev) =>
                          prev ? { ...prev, description: e.target.value } : prev,
                        )
                      }
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div className="flex items-center gap-2">
                      <Switch
                        id={activeSwitchId}
                        checked={formState.active}
                        disabled={isLocked || isMutating}
                        onCheckedChange={(checked) =>
                          setFormState((prev) =>
                            prev ? { ...prev, active: checked } : prev,
                          )
                        }
                      />
                      <Label htmlFor={activeSwitchId} className="cursor-pointer text-xs font-medium">
                        Activa
                      </Label>
                    </div>

                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isMutating}
                        onClick={closeForm}
                      >
                        Cancelar
                      </Button>
                      <Button
                        type="submit"
                        size="sm"
                        disabled={isLocked || isMutating || !formValidation.valid}
                      >
                        {formState.mode === "create" ? "Crear escala" : "Guardar cambios"}
                      </Button>
                    </div>
                  </div>
                </form>
              )}

              {dimensions.length === 0 ? (
                <div className="rounded-md border border-dashed border-border py-8 text-center text-xs text-muted-foreground">
                  No hay escalas registradas en esta versión. Crea una nueva escala o genera una por
                  cada subtest.
                </div>
              ) : (
                <div className="divide-y divide-border rounded-md border border-border">
                  {dimensions.map((dim) => {
                    const subtestLabel =
                      dim.subtestId === null
                        ? "Toda la versión"
                        : (subtestById.get(dim.subtestId) ?? `Subtest #${dim.subtestId}`);

                    return (
                      <div
                        key={dim.id}
                        data-slot="dimension-row"
                        className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs text-muted-foreground tabular-nums">
                              #{dim.order}
                            </span>
                            <span className="font-mono text-xs font-semibold text-foreground">
                              {dim.code}
                            </span>
                            <span className="text-sm font-medium text-foreground">
                              {dim.name}
                            </span>
                            <Badge
                              variant={dim.active ? "secondary" : "outline"}
                              className="text-xs"
                            >
                              {dim.active ? "Activa" : "Inactiva"}
                            </Badge>
                          </div>

                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                            <span>Ámbito: {subtestLabel}</span>
                            <span className="tabular-nums">
                              Rango: {formatRange(dim.minScore, dim.maxScore)}
                            </span>
                            {dim.description && (
                              <span className="truncate max-w-md">{dim.description}</span>
                            )}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={isLocked || isMutating}
                            onClick={() => openEditForm(dim)}
                          >
                            <Pencil className="size-3.5" aria-hidden="true" />
                            <span>Editar</span>
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={isLocked || isMutating}
                            aria-label={`Eliminar escala ${dim.code}`}
                            className="text-muted-foreground hover:bg-status-danger-bg hover:text-status-danger-fg"
                            onClick={() => setConfirmDeleteTarget(dim)}
                          >
                            <Trash2 className="size-3.5" aria-hidden="true" />
                            <span>Eliminar</span>
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      <ConfirmDialog
        open={confirmDeleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmDeleteTarget(null);
        }}
        tone="danger"
        title="¿Eliminar escala?"
        description={
          confirmDeleteTarget
            ? `Se eliminará la escala "${confirmDeleteTarget.name}" (${confirmDeleteTarget.code}). Si está referenciada por baremos o matriz, se desactivará en su lugar.`
            : "Confirmar eliminación."
        }
        confirmLabel="Eliminar escala"
        cancelLabel="Cancelar"
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
