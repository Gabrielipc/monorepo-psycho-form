import { Fragment, useId, useMemo, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Info,
  Lock,
  Plus,
  RotateCcw,
  Save,
  ShieldAlert,
} from "lucide-react";

import { toApiError } from "../../../api/errors";
import type {
  Dimension,
  OptionScore,
  OptionScoreRowPayload,
  ScoringRule,
} from "../../../api/schemas/instruments";
import { Alert, AlertDescription, AlertTitle } from "../../../app/components/ui/alert";
import { Button } from "../../../app/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "../../../app/components/ui/card";
import { Input } from "../../../app/components/ui/input";
import { Label } from "../../../app/components/ui/label";
import { LoadingState } from "../../../app/components/ui/loading-state";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../../app/components/ui/table";
import {
  isActiveDraftNode,
  type DocumentItem,
  type DocumentOption,
  type DocumentSubtest,
  type VersionDocument,
} from "../document";
import {
  useCreateScoringRule,
  useDimensions,
  useOptionScores,
  useReplaceOptionScores,
  useSubtestScoringRules,
} from "./hooks";

export interface OptionScoreMatrixProps {
  document: VersionDocument;
  subtest: DocumentSubtest;
  readOnly: boolean;
  canConfigureScoring: boolean;
  strategyType?: string;
}

interface SavedItemWithOptions {
  item: DocumentItem & { id: number };
  options: Array<DocumentOption & { id: number }>;
}

const SCORE_PATTERN = /^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/;

function cellKey(optionId: number, dimensionId: number): string {
  return `${optionId}:${dimensionId}`;
}

function isValidScoreString(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed === "") return true;
  if (!SCORE_PATTERN.test(trimmed)) return false;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed >= 0;
}

interface OptionScoreGridProps {
  rule: ScoringRule;
  itemGroups: readonly SavedItemWithOptions[];
  dimensions: readonly Dimension[];
  isLocked: boolean;
}

function OptionScoreGrid({
  rule,
  itemGroups,
  dimensions,
  isLocked,
}: OptionScoreGridProps) {
  const scoresQuery = useOptionScores(rule.id);
  const replaceMutation = useReplaceOptionScores(rule.id);

  const [edits, setEdits] = useState<Record<string, string>>({});
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const serverRows = useMemo(() => scoresQuery.data ?? [], [scoresQuery.data]);

  const serverMap = useMemo(() => {
    const map = new Map<string, OptionScore>();
    for (const row of serverRows) {
      map.set(cellKey(row.optionId, row.dimensionId), row);
    }
    return map;
  }, [serverRows]);

  const visibleOptionIds = useMemo(() => {
    const ids = new Set<number>();
    for (const group of itemGroups) {
      for (const opt of group.options) {
        ids.add(opt.id);
      }
    }
    return ids;
  }, [itemGroups]);

  const visibleDimensionIds = useMemo(
    () => new Set(dimensions.map((d) => d.id)),
    [dimensions],
  );

  const getCellValue = (optionId: number, dimensionId: number): string => {
    const key = cellKey(optionId, dimensionId);
    if (key in edits) return edits[key] ?? "";
    const existing = serverMap.get(key);
    return existing ? String(existing.score) : "";
  };

  const invalidKeys = useMemo(() => {
    const invalid = new Set<string>();
    for (const group of itemGroups) {
      for (const opt of group.options) {
        for (const dim of dimensions) {
          const key = cellKey(opt.id, dim.id);
          const raw =
            key in edits
              ? (edits[key] ?? "")
              : serverMap.has(key)
                ? String(serverMap.get(key)!.score)
                : "";
          if (!isValidScoreString(raw)) {
            invalid.add(key);
          }
        }
      }
    }
    return invalid;
  }, [dimensions, edits, itemGroups, serverMap]);

  const isDirty = useMemo(() => {
    for (const [key, val] of Object.entries(edits)) {
      const existing = serverMap.get(key);
      const serverVal = existing ? String(existing.score) : "";
      if (val.trim() !== serverVal.trim()) return true;
    }
    return false;
  }, [edits, serverMap]);

  const handleCellChange = (optionId: number, dimensionId: number, nextValue: string) => {
    setSaveMessage(null);
    setSaveError(null);
    const key = cellKey(optionId, dimensionId);
    setEdits((prev) => ({ ...prev, [key]: nextValue }));
  };

  const handleDiscard = () => {
    setEdits({});
    setSaveMessage(null);
    setSaveError(null);
  };

  const handleSave = async () => {
    if (isLocked || invalidKeys.size > 0 || replaceMutation.isPending) return;
    setSaveMessage(null);
    setSaveError(null);

    const rows: OptionScoreRowPayload[] = [];

    for (const group of itemGroups) {
      for (const opt of group.options) {
        for (const dim of dimensions) {
          const key = cellKey(opt.id, dim.id);
          const raw = getCellValue(opt.id, dim.id).trim();
          if (raw === "") continue;

          const score = Number(raw);
          const existing = serverMap.get(key);
          if (existing) {
            rows.push({
              optionId: opt.id,
              dimensionId: dim.id,
              score,
              weight: existing.weight,
              active: existing.active,
            });
          } else {
            rows.push({
              optionId: opt.id,
              dimensionId: dim.id,
              score,
            });
          }
        }
      }
    }

    // Conservar filas existentes cuyas opciones o dimensiones no están visibles en la grilla actual
    for (const existing of serverRows) {
      if (
        !visibleOptionIds.has(existing.optionId) ||
        !visibleDimensionIds.has(existing.dimensionId)
      ) {
        rows.push({
          optionId: existing.optionId,
          dimensionId: existing.dimensionId,
          score: existing.score,
          weight: existing.weight,
          active: existing.active,
        });
      }
    }

    try {
      await replaceMutation.mutateAsync({ rows });
      setEdits({});
      setSaveMessage("Matriz guardada correctamente.");
    } catch (err) {
      setSaveError(toApiError(err).message);
    }
  };

  if (scoresQuery.isLoading) {
    return <LoadingState message="Cargando puntajes de la matriz..." />;
  }

  if (scoresQuery.isError) {
    return (
      <Alert className="border-status-danger-border bg-status-danger-bg text-status-danger-fg">
        <AlertCircle aria-hidden="true" />
        <AlertTitle>No se pudieron cargar los puntajes de la regla</AlertTitle>
        <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-xs text-status-danger-fg">
          <span>{toApiError(scoresQuery.error).message}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void scoresQuery.refetch()}
          >
            Reintentar
          </Button>
        </AlertDescription>
      </Alert>
    );
  }

  if (itemGroups.length === 0) {
    return (
      <div className="rounded-md border border-dashed border-border py-6 text-center text-xs text-muted-foreground">
        No hay ítems guardados con opciones activas guardadas en este subtest.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {saveMessage && (
        <Alert className="border-status-success-border bg-status-success-bg text-status-success-fg">
          <CheckCircle2 aria-hidden="true" />
          <AlertDescription className="text-xs text-status-success-fg">
            {saveMessage}
          </AlertDescription>
        </Alert>
      )}

      {saveError && (
        <Alert className="border-status-danger-border bg-status-danger-bg text-status-danger-fg">
          <AlertCircle aria-hidden="true" />
          <AlertDescription className="text-xs text-status-danger-fg">
            {saveError}
          </AlertDescription>
        </Alert>
      )}

      {invalidKeys.size > 0 && (
        <Alert className="border-status-danger-border bg-status-danger-bg text-status-danger-fg">
          <AlertCircle aria-hidden="true" />
          <AlertDescription className="text-xs text-status-danger-fg">
            Los puntajes deben ser mayores o iguales a 0 con un máximo de 2 decimales.
          </AlertDescription>
        </Alert>
      )}

      <div className="rounded-md border border-border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="min-w-[220px]">Ítem / Opción</TableHead>
              {dimensions.map((dim) => (
                <TableHead key={dim.id} className="min-w-[120px] text-center">
                  <div className="flex flex-col items-center">
                    <span className="font-mono text-xs font-semibold">{dim.code}</span>
                    <span className="text-xs font-normal text-muted-foreground">
                      {dim.name}
                    </span>
                  </div>
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {itemGroups.map((group) => (
              <Fragment key={group.item.draftId}>
                <TableRow className="bg-muted/50 hover:bg-muted/50">
                  <TableCell
                    colSpan={dimensions.length + 1}
                    className="py-1.5 font-mono text-xs font-semibold text-foreground"
                  >
                    {group.item.code}
                  </TableCell>
                </TableRow>
                {group.options.map((opt) => (
                  <TableRow key={opt.draftId}>
                    <TableCell className="text-xs text-foreground">
                      <span className="font-mono font-semibold">{opt.code}</span>
                      {" — "}
                      <span>{opt.text.trim() || "Sin texto"}</span>
                    </TableCell>
                    {dimensions.map((dim) => {
                      const key = cellKey(opt.id, dim.id);
                      const invalid = invalidKeys.has(key);
                      return (
                        <TableCell key={dim.id} className="text-center">
                          <Input
                            type="number"
                            min={0}
                            step="0.01"
                            disabled={isLocked || replaceMutation.isPending}
                            value={getCellValue(opt.id, dim.id)}
                            aria-invalid={invalid}
                            aria-label={`Puntaje ${group.item.code} opción ${opt.code} escala ${dim.code}`}
                            placeholder="—"
                            className="mx-auto h-8 w-24 text-center text-xs tabular-nums"
                            onChange={(e) =>
                              handleCellChange(opt.id, dim.id, e.target.value)
                            }
                          />
                        </TableCell>
                      );
                    })}
                  </TableRow>
                ))}
              </Fragment>
            ))}
          </TableBody>
        </Table>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={isLocked || !isDirty || replaceMutation.isPending}
          onClick={handleDiscard}
        >
          <RotateCcw className="size-3.5" aria-hidden="true" />
          <span>Descartar cambios</span>
        </Button>

        <Button
          type="button"
          size="sm"
          disabled={
            isLocked || !isDirty || invalidKeys.size > 0 || replaceMutation.isPending
          }
          onClick={() => void handleSave()}
        >
          <Save className="size-3.5" aria-hidden="true" />
          <span>Guardar matriz</span>
        </Button>
      </div>
    </div>
  );
}

export function OptionScoreMatrix({
  document,
  subtest,
  readOnly,
  canConfigureScoring,
  strategyType,
}: OptionScoreMatrixProps) {
  const isLocked = readOnly || !canConfigureScoring;
  const ruleSelectId = useId();

  const dimensionsQuery = useDimensions(document.version.versionId);
  const rulesQuery = useSubtestScoringRules(subtest.id);
  const createRuleMutation = useCreateScoringRule(subtest.id);

  const [selectedRuleId, setSelectedRuleId] = useState<number | null>(null);
  const [ruleCreateError, setRuleCreateError] = useState<string | null>(null);

  const activeDimensions = useMemo(
    () =>
      [...(dimensionsQuery.data ?? [])]
        .filter((d) => d.active)
        .sort((a, b) => a.order - b.order || a.id - b.id),
    [dimensionsQuery.data],
  );

  const matrixRules = useMemo(
    () =>
      (rulesQuery.data ?? []).filter(
        (r) => r.active && r.ruleType === "OPCION_DIMENSION",
      ),
    [rulesQuery.data],
  );

  const effectiveRule = useMemo(() => {
    if (matrixRules.length === 0) return null;
    return matrixRules.find((r) => r.id === selectedRuleId) ?? matrixRules[0] ?? null;
  }, [matrixRules, selectedRuleId]);

  const activeItems = useMemo(
    () =>
      [...subtest.items].filter(isActiveDraftNode).sort((a, b) => a.order - b.order),
    [subtest.items],
  );

  const hasUnsavedOptions = useMemo(
    () =>
      activeItems.some((item) =>
        item.options.filter(isActiveDraftNode).some((opt) => opt.id === null),
      ),
    [activeItems],
  );

  const itemGroups: SavedItemWithOptions[] = useMemo(() => {
    const groups: SavedItemWithOptions[] = [];
    for (const item of activeItems) {
      if (item.id === null) continue;
      const savedOptions = [...item.options]
        .filter(
          (opt): opt is DocumentOption & { id: number } =>
            isActiveDraftNode(opt) && opt.id !== null && opt.persistedInactive !== true,
        )
        .sort((a, b) => a.order - b.order);
      if (savedOptions.length > 0) {
        groups.push({ item: item as DocumentItem & { id: number }, options: savedOptions });
      }
    }
    return groups;
  }, [activeItems]);

  const handleCreateMatrixRule = async () => {
    if (
      isLocked ||
      subtest.id === null ||
      document.version.strategyId === null ||
      createRuleMutation.isPending
    ) {
      return;
    }
    setRuleCreateError(null);
    try {
      const created = await createRuleMutation.mutateAsync({
        strategyId: document.version.strategyId,
        ruleType: "OPCION_DIMENSION",
        parametersJson: "{}",
      });
      setSelectedRuleId(created.id);
    } catch (err) {
      setRuleCreateError(toApiError(err).message);
    }
  };

  return (
    <div className="space-y-4" data-slot="option-score-matrix">
      {!canConfigureScoring ? (
        <Alert className="border-status-info-border bg-status-info-bg text-status-info-fg">
          <ShieldAlert aria-hidden="true" />
          <AlertTitle>Sin permiso para configurar calificación</AlertTitle>
          <AlertDescription className="text-status-info-fg">
            Se requiere el permiso <code className="font-mono">CALIFICACION_CONFIGURAR</code> para
            editar la matriz opción–escala.
          </AlertDescription>
        </Alert>
      ) : readOnly ? (
        <Alert className="border-status-info-border bg-status-info-bg text-status-info-fg">
          <Lock aria-hidden="true" />
          <AlertTitle>Versión bloqueada en solo lectura</AlertTitle>
          <AlertDescription className="text-status-info-fg">
            Solo las versiones en estado Borrador permiten modificar la matriz opción–escala.
          </AlertDescription>
        </Alert>
      ) : null}

      {strategyType === "CLAVE_SIMPLE" && (
        <Alert className="border-status-info-border bg-status-info-bg text-status-info-fg">
          <Info aria-hidden="true" />
          <AlertDescription className="text-xs text-status-info-fg">
            Con la estrategia <code className="font-mono font-semibold">CLAVE_SIMPLE</code>, la clave
            de respuesta determina el puntaje total. En los ítems automáticos con filas en esta matriz,
            las opciones seleccionadas aportan a las escalas según la matriz; los demás ítems aportan su
            puntaje a la escala asociada al subtest.
          </AlertDescription>
        </Alert>
      )}

      {(subtest.id === null || hasUnsavedOptions) && (
        <Alert className="border-status-warning-border bg-status-warning-bg text-status-warning-fg">
          <AlertTriangle aria-hidden="true" />
          <AlertDescription className="text-xs text-status-warning-fg">
            Guarda la versión antes de editar la matriz
          </AlertDescription>
        </Alert>
      )}

      <Card className="border-border bg-card shadow-[var(--shadow-xs)]">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3">
          <div>
            <CardTitle className="text-base font-semibold text-foreground">
              Matriz opción–escala
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              Asigna puntajes por opción de respuesta hacia cada escala activa de la versión.
            </p>
          </div>

          {matrixRules.length > 1 && effectiveRule && (
            <div className="flex items-center gap-2">
              <Label htmlFor={ruleSelectId} className="text-xs font-medium text-muted-foreground">
                Regla
              </Label>
              <select
                id={ruleSelectId}
                value={String(effectiveRule.id)}
                onChange={(e) => setSelectedRuleId(Number(e.target.value))}
                className="border-input bg-input-background text-foreground focus-visible:border-ring focus-visible:ring-ring/50 h-8 rounded-md border px-2.5 py-1 text-xs outline-none focus-visible:ring-[3px]"
              >
                {matrixRules.map((rule) => (
                  <option key={rule.id} value={String(rule.id)}>
                    Regla #{rule.id} (Prioridad {rule.priority})
                  </option>
                ))}
              </select>
            </div>
          )}
        </CardHeader>

        <CardContent className="space-y-4 p-5">
          {subtest.id === null ? (
            <p className="text-xs text-muted-foreground">
              Este subtest aún no tiene identificador persistido.
            </p>
          ) : dimensionsQuery.isLoading || rulesQuery.isLoading ? (
            <LoadingState message="Cargando configuración de matriz..." />
          ) : dimensionsQuery.isError ? (
            <Alert className="border-status-danger-border bg-status-danger-bg text-status-danger-fg">
              <AlertCircle aria-hidden="true" />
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
          ) : rulesQuery.isError ? (
            <Alert className="border-status-danger-border bg-status-danger-bg text-status-danger-fg">
              <AlertCircle aria-hidden="true" />
              <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-xs text-status-danger-fg">
                <span>{toApiError(rulesQuery.error).message}</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void rulesQuery.refetch()}
                >
                  Reintentar
                </Button>
              </AlertDescription>
            </Alert>
          ) : activeDimensions.length === 0 ? (
            <div className="rounded-md border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
              No hay escalas activas en esta versión. Configura al menos una escala en el panel{" "}
              <span className="font-semibold text-foreground">Escalas</span> para habilitar la
              matriz.
            </div>
          ) : !effectiveRule ? (
            <div className="space-y-3 rounded-md border border-dashed border-border p-6 text-center">
              <p className="text-xs text-muted-foreground">
                Este subtest no tiene una regla activa de tipo{" "}
                <code className="font-mono">OPCION_DIMENSION</code>.
              </p>

              {ruleCreateError && (
                <Alert className="border-status-danger-border bg-status-danger-bg text-status-danger-fg text-left">
                  <AlertCircle aria-hidden="true" />
                  <AlertDescription className="text-xs text-status-danger-fg">
                    {ruleCreateError}
                  </AlertDescription>
                </Alert>
              )}

              {document.version.strategyId === null && (
                <p className="text-xs text-status-warning-fg">
                  Asigna primero una estrategia de calificación a la versión para poder crear la
                  regla de matriz.
                </p>
              )}

              <Button
                type="button"
                size="sm"
                disabled={
                  isLocked ||
                  document.version.strategyId === null ||
                  createRuleMutation.isPending
                }
                onClick={() => void handleCreateMatrixRule()}
              >
                <Plus className="size-3.5" aria-hidden="true" />
                <span>Crear regla de matriz</span>
              </Button>
            </div>
          ) : (
            <OptionScoreGrid
              key={effectiveRule.id}
              rule={effectiveRule}
              itemGroups={
                // Una regla ligada a un ítem solo admite opciones de ese ítem (el backend rechaza el resto).
                effectiveRule.itemId === null
                  ? itemGroups
                  : itemGroups.filter((group) => group.item.id === effectiveRule.itemId)
              }
              dimensions={activeDimensions}
              isLocked={isLocked}
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
