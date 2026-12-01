import { AlertCircle, AlertTriangle, CheckCircle2, RefreshCw, ShieldCheck } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "../../../app/components/ui/alert";
import { Badge } from "../../../app/components/ui/badge";
import { Button } from "../../../app/components/ui/button";
import { cn } from "../../../app/components/ui/utils";
import {
  isActiveDraftNode,
  type DocumentNodeRef,
  type ValidationReport,
  type VersionDocument,
} from "../document";
import type { DeepCheckItem, DeepCheckReport } from "../document/deepCheck";
import type { EditorSubtestTab } from "./editorNavigation";
import { ProblemsPanel } from "./ProblemsPanel";

export interface PublishPanelProps {
  document: VersionDocument;
  validation: ValidationReport;
  canTransition: boolean;
  canPublish: boolean;
  hasUnsavedChanges: boolean;
  pending: boolean;
  verifying: boolean;
  verification: DeepCheckReport | null;
  verificationStale: boolean;
  onVerify: () => void;
  onPublish: () => void;
  onNavigateToNode: (node: DocumentNodeRef, subtestTab?: EditorSubtestTab) => void;
}

function DeepCheckGroup({
  title,
  items,
  variant,
  onNavigateToNode,
}: {
  title: string;
  items: readonly DeepCheckItem[];
  variant: "error" | "warning" | "ok";
  onNavigateToNode: (node: DocumentNodeRef, subtestTab?: EditorSubtestTab) => void;
}) {
  if (items.length === 0) return null;

  const Icon =
    variant === "error"
      ? AlertCircle
      : variant === "warning"
        ? AlertTriangle
        : CheckCircle2;

  const colorClass =
    variant === "error"
      ? "text-status-danger-fg"
      : variant === "warning"
        ? "text-status-warning-fg"
        : "text-status-success-fg";

  return (
    <div className="min-w-0 space-y-1.5">
      <h4 className={cn("text-xs font-semibold", colorClass)}>
        {title} ({items.length})
      </h4>
      <ul className="divide-y divide-border rounded-md border border-border">
        {items.map((item) => (
          <li key={item.id} className="px-3 py-1.5">
            <button
              type="button"
              onClick={() => onNavigateToNode(item.node, item.subtestTab)}
              className={cn(
                "flex w-full min-w-0 items-start gap-2 text-left text-xs hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                colorClass,
              )}
            >
              <Icon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">{item.message}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function PublishPanel({
  document,
  validation,
  canTransition,
  canPublish,
  hasUnsavedChanges,
  pending,
  verifying,
  verification,
  verificationStale,
  onVerify,
  onPublish,
  onNavigateToNode,
}: PublishPanelProps) {
  const activeSubtests = document.subtests.filter(isActiveDraftNode);
  const activeItemsCount = activeSubtests.reduce(
    (acc, entry) => acc + entry.items.filter(isActiveDraftNode).length,
    0,
  );
  const activeBaremosCount = document.baremos.filter(isActiveDraftNode).length;

  let disabledReason: string | null = null;
  if (canTransition && !canPublish) {
    if (hasUnsavedChanges) {
      disabledReason = "Guarda los cambios locales antes de publicar.";
    } else if (verification === null) {
      disabledReason = "Ejecuta «Verificar versión» antes de publicar.";
    } else if (verificationStale) {
      disabledReason = "La versión cambió; vuelve a ejecutar «Verificar versión».";
    } else if (!verification.passed) {
      disabledReason = "Resuelve los errores de verificación antes de publicar.";
    }
  }

  return (
    <div className="min-w-0 space-y-3">
      <section
        aria-label="Revisión y publicación"
        className="min-w-0 space-y-4 rounded-lg border border-border bg-card p-4 shadow-[var(--shadow-xs)]"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            <h3 className="text-sm font-semibold text-foreground">
              Revisión y publicación
            </h3>
            <p className="text-xs text-muted-foreground tabular-nums">
              {activeSubtests.length} subtest(s) · {activeItemsCount} ítem(s) ·{" "}
              {activeBaremosCount} baremo(s)
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5"
              disabled={pending || verifying}
              onClick={onVerify}
            >
              <RefreshCw
                className={cn("size-3.5", verifying && "animate-spin")}
                aria-hidden="true"
              />
              <span>{verifying ? "Verificando…" : "Verificar versión"}</span>
            </Button>

            {canTransition && (
              <Button
                type="button"
                size="sm"
                className="gap-1.5"
                disabled={pending || verifying || !canPublish}
                onClick={onPublish}
              >
                <ShieldCheck className="size-3.5" aria-hidden="true" />
                <span>Publicar versión</span>
              </Button>
            )}
          </div>
        </div>

        {disabledReason && (
          <p className="text-xs text-muted-foreground">{disabledReason}</p>
        )}

        {verification === null ? (
          <div className="rounded-md border border-dashed border-border p-4 text-xs text-muted-foreground">
            Ejecuta <strong className="font-medium text-foreground">Verificar versión</strong> para
            comprobar estado de guardado, estrategia, estructura, claves de respuesta, reglas de
            calificación, escalas y baremos antes de publicar.
          </div>
        ) : (
          <div className="min-w-0 space-y-3 border-t border-border pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {verifying ? (
                  <Badge
                    variant="outline"
                    className="text-xs text-muted-foreground"
                  >
                    Verificando versión…
                  </Badge>
                ) : verificationStale ? (
                  <Badge
                    variant="outline"
                    className="border-status-warning-border bg-status-warning-bg text-status-warning-fg text-xs"
                  >
                    Resultado obsoleto
                  </Badge>
                ) : (
                  <Badge
                    variant="outline"
                    className={cn(
                      "text-xs",
                      verification.passed
                        ? "border-status-success-border bg-status-success-bg text-status-success-fg"
                        : "border-status-danger-border bg-status-danger-bg text-status-danger-fg",
                    )}
                  >
                    Verificado hace un momento
                  </Badge>
                )}
              </div>

              <p className="text-xs font-medium text-muted-foreground tabular-nums">
                {verification.errors.length} error(es) · {verification.warnings.length}{" "}
                advertencia(s) · {verification.okItems.length} correcta(s)
              </p>
            </div>

            {verificationStale && (
              <Alert className="border-status-warning-border bg-status-warning-bg text-status-warning-fg">
                <AlertTriangle className="size-4" aria-hidden="true" />
                <AlertTitle className="text-xs font-semibold">
                  Verificación desactualizada
                </AlertTitle>
                <AlertDescription className="text-xs text-status-warning-fg">
                  El documento o su configuración de calificación cambió después de la última verificación. Ejecuta «Verificar versión»
                  nuevamente para habilitar la publicación.
                </AlertDescription>
              </Alert>
            )}

            <DeepCheckGroup
              title="Errores"
              items={verification.errors}
              variant="error"
              onNavigateToNode={onNavigateToNode}
            />
            <DeepCheckGroup
              title="Advertencias"
              items={verification.warnings}
              variant="warning"
              onNavigateToNode={onNavigateToNode}
            />
            <DeepCheckGroup
              title="Comprobaciones correctas"
              items={verification.okItems}
              variant="ok"
              onNavigateToNode={onNavigateToNode}
            />
          </div>
        )}
      </section>

      {verification !== null && (
        <ProblemsPanel
          report={validation}
          defaultOpen={false}
          onSelect={(node) => onNavigateToNode(node)}
        />
      )}
    </div>
  );
}
