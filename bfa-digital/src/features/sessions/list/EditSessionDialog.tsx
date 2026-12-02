import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { normalizeServerDateTime, parseServerDateTime, toServerDateTime } from "../../../api/schemas/datetime";
import type { Session, UpdateSessionRequest } from "../../../api/schemas/sessions";
import { Button } from "../../../app/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../app/components/ui/dialog";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "../../../app/components/ui/form";
import { Input } from "../../../app/components/ui/input";
import { Textarea } from "../../../app/components/ui/textarea";
import { captureAccountScope, isAccountChangedError } from "../../../store/accountScope";
import { errorMessage, isForbidden } from "../../catalogs/error-message";
import { useUpdateSession } from "../mutations";

const SESSION_CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const DATETIME_LOCAL_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

function parseDateTimeLocal(value: string): Date | null {
  const match = DATETIME_LOCAL_PATTERN.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6] ?? "0");
  const date = new Date(year, month - 1, day, hour, minute, second);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day ||
    date.getHours() !== hour ||
    date.getMinutes() !== minute ||
    date.getSeconds() !== second
  ) {
    return null;
  }
  return date;
}

function toDateTimeLocalValue(iso: string | null | undefined): string {
  const ms = parseServerDateTime(iso);
  if (ms === null) return "";
  const date = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const editSessionFormSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(1, "El código es obligatorio.")
      .max(80, "Máximo 80 caracteres.")
      .regex(SESSION_CODE_PATTERN, "Use solo letras, números, punto, guion y guion bajo."),
    name: z.string().trim().min(1, "El nombre es obligatorio.").max(150, "Máximo 150 caracteres."),
    description: z.string().trim(),
    scheduledStart: z
      .string()
      .refine((v) => parseDateTimeLocal(v) !== null, "La fecha y hora de inicio son obligatorias."),
    scheduledEnd: z
      .string()
      .refine((v) => v.trim() === "" || parseDateTimeLocal(v) !== null, "Ingrese una fecha y hora de fin válida."),
    location: z.string().trim(),
  });

type EditSessionFormValues = z.output<typeof editSessionFormSchema>;

function toInitialValues(session: Session): EditSessionFormValues {
  return {
    code: session.code,
    name: session.name,
    description: session.description ?? "",
    scheduledStart: toDateTimeLocalValue(session.scheduledStart),
    scheduledEnd: toDateTimeLocalValue(session.scheduledEnd),
    location: session.location ?? "",
  };
}

const HAS_OFFSET = /(Z|[+-]\d{2}:?\d{2})$/i;

/**
 * El input datetime-local solo tiene precisión de minutos: si el usuario no tocó una fecha, se reenvía el
 * texto original del backend (LocalDateTime UTC, con toda su precisión) en lugar del valor del input.
 */
function resolveDateTime(
  formValue: string,
  original: string | null | undefined,
  originalRaw: string | null | undefined,
): string | null {
  if (formValue.trim() === "") return null;
  if (original && formValue === toDateTimeLocalValue(original)) {
    const raw = originalRaw?.trim();
    if (raw && !HAS_OFFSET.test(raw)) return raw.replace(" ", "T");
    // Sin texto crudo utilizable: ISO UTC sin la "Z" (el backend espera LocalDateTime UTC).
    const iso = normalizeServerDateTime(original);
    if (iso) return iso.replace(/Z$/, "");
  }
  const date = parseDateTimeLocal(formValue);
  return date ? toServerDateTime(date) : null;
}

function toUpdateRequest(values: EditSessionFormValues, session: Session): UpdateSessionRequest {
  return {
    code: values.code.trim(),
    name: values.name.trim(),
    description: values.description.trim() !== "" ? values.description.trim() : null,
    scheduledStart: resolveDateTime(values.scheduledStart, session.scheduledStart, session.scheduledStartRaw) ?? "",
    scheduledEnd: resolveDateTime(values.scheduledEnd, session.scheduledEnd, session.scheduledEndRaw),
    location: values.location.trim() !== "" ? values.location.trim() : null,
  };
}

/** Compara dos LocalDateTime UTC del backend con precisión completa (hasta nanosegundos). */
function compareServerDateTimes(a: string, b: string): number {
  const split = (value: string) => {
    const [base, fraction = ""] = value.split(".");
    return [parseServerDateTime(base) ?? 0, fraction.padEnd(9, "0")] as const;
  };
  const [msA, fracA] = split(a);
  const [msB, fracB] = split(b);
  if (msA !== msB) return msA - msB;
  return fracA < fracB ? -1 : fracA > fracB ? 1 : 0;
}

/**
 * El orden fin > inicio se valida con las fechas que realmente se enviarán: los campos intactos conservan su
 * precisión original, así una sesión válida dentro del mismo minuto no queda bloqueada.
 */
function editSessionSchemaFor(session: Session) {
  return editSessionFormSchema.superRefine((data, ctx) => {
    const request = toUpdateRequest(data, session);
    if (!request.scheduledEnd || !request.scheduledStart) return;
    if (compareServerDateTimes(request.scheduledEnd, request.scheduledStart) <= 0) {
      ctx.addIssue({
        code: "custom",
        path: ["scheduledEnd"],
        message: "La fecha y hora de fin deben ser posteriores al inicio.",
      });
    }
  });
}

interface EditSessionDialogProps {
  session: Session | null;
  onOpenChange: (open: boolean) => void;
}

export function EditSessionDialog({ session, onOpenChange }: EditSessionDialogProps) {
  const [submitting, setSubmitting] = useState(false);

  return (
    <Dialog open={session !== null} onOpenChange={(next) => (submitting ? undefined : onOpenChange(next))}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Editar sesión</DialogTitle>
          <DialogDescription>
            Actualice los datos de la sesión. Los campos con * son obligatorios.
          </DialogDescription>
        </DialogHeader>
        {session && (
          <EditSessionForm
            key={session.id}
            session={session}
            submitting={submitting}
            setSubmitting={setSubmitting}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function RequiredMark() {
  return (
    <span aria-hidden="true" className="text-danger-foreground">
      {" "}
      *
    </span>
  );
}

interface EditSessionFormProps {
  session: Session;
  submitting: boolean;
  setSubmitting: (value: boolean) => void;
  onClose: () => void;
}

function EditSessionForm({ session, submitting, setSubmitting, onClose }: EditSessionFormProps) {
  const updateSessionMutation = useUpdateSession();
  const form = useForm<EditSessionFormValues>({
    resolver: zodResolver(editSessionSchemaFor(session)),
    defaultValues: toInitialValues(session),
  });

  const handleSubmit = async (values: EditSessionFormValues) => {
    const scope = captureAccountScope();
    setSubmitting(true);
    try {
      const updated = await updateSessionMutation.mutateAsync({
        sessionId: session.id,
        input: toUpdateRequest(values, session),
      });
      if (!scope.isCurrent()) return;
      toast.success(`Sesión ${updated.code} actualizada.`);
      onClose();
    } catch (error) {
      if (isAccountChangedError(error) || !scope.isCurrent()) return;
      if (!isForbidden(error)) {
        toast.error(errorMessage(error, "No se pudo actualizar la sesión."));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Form {...form}>
      <form
        noValidate
        onSubmit={(event) => {
          void form.handleSubmit(handleSubmit)(event);
        }}
        className="space-y-4"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            control={form.control}
            name="code"
            render={({ field }) => (
              <FormItem>
                <FormLabel>
                  Código
                  <RequiredMark />
                </FormLabel>
                <FormControl>
                  <Input autoComplete="off" className="font-mono" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="name"
            render={({ field }) => (
              <FormItem>
                <FormLabel>
                  Nombre
                  <RequiredMark />
                </FormLabel>
                <FormControl>
                  <Input autoComplete="off" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="scheduledStart"
            render={({ field }) => (
              <FormItem>
                <FormLabel>
                  Inicio programado
                  <RequiredMark />
                </FormLabel>
                <FormControl>
                  <Input type="datetime-local" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="scheduledEnd"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Fin programado</FormLabel>
                <FormControl>
                  <Input type="datetime-local" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="location"
            render={({ field }) => (
              <FormItem className="sm:col-span-2">
                <FormLabel>Ubicación</FormLabel>
                <FormControl>
                  <Input autoComplete="off" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="description"
            render={({ field }) => (
              <FormItem className="sm:col-span-2">
                <FormLabel>Descripción</FormLabel>
                <FormControl>
                  <Textarea rows={3} {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
            Cancelar
          </Button>
          <Button type="submit" disabled={submitting}>
            {submitting && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
            Guardar cambios
          </Button>
        </DialogFooter>
      </form>
    </Form>
  );
}
