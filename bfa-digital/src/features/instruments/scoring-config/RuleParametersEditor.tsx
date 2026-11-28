import { useId, useMemo, useState } from "react";
import { AlertCircle, CheckCircle2, Lock, Save, ShieldAlert } from "lucide-react";

import { toApiError } from "../../../api/errors";
import type { ScoringRule } from "../../../api/schemas/instruments";
import { Alert, AlertDescription, AlertTitle } from "../../../app/components/ui/alert";
import { Badge } from "../../../app/components/ui/badge";
import { Button } from "../../../app/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "../../../app/components/ui/card";
import { Label } from "../../../app/components/ui/label";
import { LoadingState } from "../../../app/components/ui/loading-state";
import { Textarea } from "../../../app/components/ui/textarea";
import type { DocumentSubtest } from "../document";
import { useSubtestScoringRules, useUpdateScoringRule } from "./hooks";

export interface RuleParametersEditorProps {
  subtest: DocumentSubtest;
  readOnly: boolean;
  canConfigureScoring: boolean;
}

type JsonValidation =
  | { valid: true; parsed: Record<string, unknown> }
  | { valid: false; error: string };

function validateParametersObject(raw: string): JsonValidation {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { valid: false, error: "JSON inválido: revisa la sintaxis." };
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return {
      valid: false,
      error: "Los parámetros deben ser un objeto JSON (no un arreglo ni un valor primitivo).",
    };
  }

  return { valid: true, parsed: parsed as Record<string, unknown> };
}

interface RuleParameterCardProps {
  rule: ScoringRule;
  subtestId: number;
  isLocked: boolean;
}

function RuleParameterCard({ rule, subtestId, isLocked }: RuleParameterCardProps) {
  const textareaId = useId();
  const updateMutation = useUpdateScoringRule(subtestId);

  const [jsonText, setJsonText] = useState(rule.parametersJson);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const validation = useMemo(() => validateParametersObject(jsonText), [jsonText]);
  const missingStrategy = rule.strategyId === null;

  const handleSave = async () => {
    if (
      isLocked ||
      missingStrategy ||
      rule.strategyId === null ||
      !validation.valid ||
      updateMutation.isPending
    ) {
      return;
    }

    setSaveMessage(null);
    setSaveError(null);

    const formatted = JSON.stringify(validation.parsed, null, 2);
    try {
      await updateMutation.mutateAsync({
        ruleId: rule.id,
        payload: {
          strategyId: rule.strategyId,
          ruleType: rule.ruleType,
          itemId: rule.itemId,
          priority: rule.priority,
          parametersJson: formatted,
          observation: rule.observation,
        },
      });
      setJsonText(formatted);
      setSaveMessage("Parámetros guardados correctamente.");
    } catch (err) {
      setSaveError(toApiError(err).message);
    }
  };

  return (
    <div
      data-slot="rule-parameters-card"
      className="space-y-3 rounded-md border border-border p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs font-semibold text-foreground">#{rule.id}</span>
          <span className="text-sm font-medium text-foreground">{rule.ruleType}</span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="outline" className="font-mono text-xs tabular-nums">
            Prioridad {rule.priority}
          </Badge>
          <Badge variant={rule.active ? "secondary" : "outline"} className="text-xs">
            {rule.active ? "Activa" : "Inactiva"} · {rule.status}
          </Badge>
        </div>
      </div>

      {missingStrategy && (
        <Alert className="border-status-danger-border bg-status-danger-bg text-status-danger-fg">
          <AlertCircle aria-hidden="true" />
          <AlertDescription className="text-xs text-status-danger-fg">
            Esta regla no tiene estrategia asignada (<code className="font-mono">strategyId</code>{" "}
            nulo); no puede actualizarse hasta asignar una estrategia válida en el servidor.
          </AlertDescription>
        </Alert>
      )}

      <div className="space-y-1.5">
        <Label htmlFor={textareaId} className="text-xs font-medium text-foreground">
          Parámetros JSON (regla #{rule.id})
        </Label>
        <Textarea
          id={textareaId}
          rows={5}
          value={jsonText}
          disabled={isLocked || updateMutation.isPending}
          aria-invalid={!validation.valid}
          className="font-mono text-xs"
          onChange={(e) => {
            setSaveMessage(null);
            setSaveError(null);
            setJsonText(e.target.value);
          }}
        />
        {!validation.valid && (
          <p role="alert" className="flex items-center gap-1.5 text-xs text-status-danger-fg">
            <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{validation.error}</span>
          </p>
        )}
      </div>

      {saveMessage && (
        <p className="flex items-center gap-1.5 text-xs text-status-success-fg">
          <CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{saveMessage}</span>
        </p>
      )}

      {saveError && (
        <p role="alert" className="flex items-center gap-1.5 text-xs text-status-danger-fg">
          <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{saveError}</span>
        </p>
      )}

      <div className="flex justify-end">
        <Button
          type="button"
          size="sm"
          disabled={
            isLocked || missingStrategy || !validation.valid || updateMutation.isPending
          }
          onClick={() => void handleSave()}
        >
          <Save className="size-3.5" aria-hidden="true" />
          <span>Guardar parámetros</span>
        </Button>
      </div>
    </div>
  );
}

export function RuleParametersEditor({
  subtest,
  readOnly,
  canConfigureScoring,
}: RuleParametersEditorProps) {
  const isLocked = readOnly || !canConfigureScoring;
  const rulesQuery = useSubtestScoringRules(subtest.id);
  const rules = rulesQuery.data ?? [];

  return (
    <div className="space-y-4" data-slot="rule-parameters-editor">
      {!canConfigureScoring ? (
        <Alert className="border-status-info-border bg-status-info-bg text-status-info-fg">
          <ShieldAlert aria-hidden="true" />
          <AlertTitle>Sin permiso para configurar reglas</AlertTitle>
          <AlertDescription className="text-status-info-fg">
            Se requiere el permiso <code className="font-mono">CALIFICACION_CONFIGURAR</code> para
            editar parámetros de reglas de calificación.
          </AlertDescription>
        </Alert>
      ) : readOnly ? (
        <Alert className="border-status-info-border bg-status-info-bg text-status-info-fg">
          <Lock aria-hidden="true" />
          <AlertTitle>Versión bloqueada en solo lectura</AlertTitle>
          <AlertDescription className="text-status-info-fg">
            Solo las versiones en estado Borrador permiten modificar parámetros de reglas.
          </AlertDescription>
        </Alert>
      ) : null}

      <Card className="border-border bg-card shadow-[var(--shadow-xs)]">
        <CardHeader className="border-b border-border px-5 py-3">
          <CardTitle className="text-base font-semibold text-foreground">
            Parámetros de reglas de calificación
          </CardTitle>
          <p className="text-xs text-muted-foreground">
            Configuración JSON por regla del subtest (por ejemplo, ítems invertidos o penalización).
          </p>
        </CardHeader>

        <CardContent className="space-y-4 p-5">
          {subtest.id === null ? (
            <p className="text-xs text-muted-foreground">
              Guarda el subtest antes de editar los parámetros de sus reglas.
            </p>
          ) : rulesQuery.isLoading ? (
            <LoadingState message="Cargando reglas de calificación..." />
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
          ) : rules.length === 0 ? (
            <div className="rounded-md border border-dashed border-border py-6 text-center text-xs text-muted-foreground">
              No hay reglas de calificación registradas para este subtest.
            </div>
          ) : (
            <div className="space-y-3">
              {rules.map((rule) => (
                <RuleParameterCard
                  key={`${rule.id}:${rule.parametersJson}`}
                  rule={rule}
                  subtestId={subtest.id!}
                  isLocked={isLocked}
                />
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
