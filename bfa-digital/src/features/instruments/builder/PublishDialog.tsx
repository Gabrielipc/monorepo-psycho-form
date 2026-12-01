import { Button } from "../../../app/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../app/components/ui/dialog";
import { isActiveDraftNode, type ValidationReport, type VersionDocument } from "../document";

const TRANSITION_ERROR_HEADER = /^(La versi[oó]n no se puede (?:aprobar|publicar)):\s*([\s\S]*)$/i;

/** El backend responde 409 con "La version no se puede aprobar: p1; p2". */
function parseTransitionError(error: string): { header: string; problems: string[] } | null {
  const match = TRANSITION_ERROR_HEADER.exec(error.trim());
  if (!match) return null;
  const problems = (match[2] ?? "")
    .split(";")
    .map((problem) => problem.trim())
    .filter((problem) => problem !== "");
  if (problems.length === 0) return null;
  return { header: `${match[1]}:`, problems };
}

export interface PublishDialogProps {
  document: VersionDocument;
  validation: ValidationReport;
  /** Permiso explícito desde la verificación profunda / estado de guardado. */
  canConfirm?: boolean;
  /** Advertencias adicionales del chequeo profundo (opcional). */
  extraWarnings?: readonly string[];
  /** Errores adicionales del chequeo profundo (opcional). */
  extraErrors?: readonly string[];
  pending: boolean;
  error?: string;
  onClose: () => void;
  onConfirm: () => void;
}

export function PublishDialog({
  document,
  validation,
  canConfirm,
  extraWarnings = [],
  extraErrors = [],
  pending,
  error,
  onClose,
  onConfirm,
}: PublishDialogProps) {
  const subtests = document.subtests.filter(isActiveDraftNode);
  const items = subtests.flatMap((subtest) => subtest.items.filter(isActiveDraftNode));
  const keys = items.filter((item) => item.answerKey && isActiveDraftNode(item.answerKey));
  const alreadyApproved = document.version.status === "APROBADO";
  const allowed = canConfirm ?? validation.valid;
  const parsedError = error ? parseTransitionError(error) : null;
  const warnings = [
    ...validation.warnings.map((w) => w.message),
    ...extraWarnings.filter((msg) => !validation.warnings.some((w) => w.message === msg)),
  ];

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !pending) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Publicar versión {document.version.number}</DialogTitle>
          <DialogDescription>
            {alreadyApproved
              ? "La versión ya está aprobada y quedará disponible para nuevas sesiones de evaluación."
              : "La versión se aprobará y quedará disponible para nuevas sesiones de evaluación."}
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm">{subtests.length} subtests · {items.length} ítems · {keys.length} claves</p>
        {warnings.length > 0 && (
          <ul className="max-h-48 list-disc space-y-1 overflow-y-auto pl-5 text-sm">
            {warnings.map((warning, index) => (
              <li key={`${index}:${warning}`}>{warning}</li>
            ))}
          </ul>
        )}
        {(error || extraErrors.length > 0) && (
          <div role="alert" className="space-y-1 text-sm text-destructive">
            {error && parsedError && (
              <>
                <p>{parsedError.header}</p>
                <ul className="max-h-48 list-disc space-y-1 overflow-y-auto pl-5">
                  {parsedError.problems.map((problem, index) => (
                    <li key={`${index}:${problem}`}>{problem}</li>
                  ))}
                </ul>
              </>
            )}
            {error && !parsedError && <p>{error}</p>}
            {extraErrors.length > 0 && (
              <ul className="max-h-48 list-disc space-y-1 overflow-y-auto pl-5">
                {extraErrors.map((errMsg, index) => (
                  <li key={`${index}:${errMsg}`}>{errMsg}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>Cancelar</Button>
          <Button disabled={pending || !allowed} onClick={onConfirm}>
            {pending ? "Publicando…" : "Publicar versión"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
