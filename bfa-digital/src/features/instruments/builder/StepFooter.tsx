import { ArrowLeft, ArrowRight } from "lucide-react";

import { Button } from "../../../app/components/ui/button";

export interface StepNavigationTarget {
  /** Texto corto del destino, p. ej. «Ítems» o «Baremos». */
  label: string;
  onSelect: () => void;
}

export interface StepFooterProps {
  back?: StepNavigationTarget;
  next?: StepNavigationTarget;
}

/**
 * Pie de navegación lineal del editor: «Atrás» y «Siguiente» al final de cada página.
 * Un destino ausente deja el botón deshabilitado para conservar la posición del otro.
 */
export function StepFooter({ back, next }: StepFooterProps) {
  if (!back && !next) return null;
  const backLabel = back ? `Atrás: ${back.label}` : "Atrás";
  const nextLabel = next ? `Siguiente: ${next.label}` : "Siguiente";
  return (
    <nav
      aria-label="Navegación del editor"
      className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3"
    >
      <Button
        type="button"
        variant="outline"
        size="sm"
        title={back ? backLabel : undefined}
        className="h-auto min-h-8 min-w-0 max-w-full shrink gap-1.5 py-1.5"
        disabled={!back}
        onClick={back?.onSelect}
      >
        <ArrowLeft className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="min-w-0 truncate">{backLabel}</span>
      </Button>
      <Button
        type="button"
        size="sm"
        title={next ? nextLabel : undefined}
        className="h-auto min-h-8 min-w-0 max-w-full shrink gap-1.5 py-1.5"
        disabled={!next}
        onClick={next?.onSelect}
      >
        <span className="min-w-0 truncate">{nextLabel}</span>
        <ArrowRight className="size-3.5 shrink-0" aria-hidden="true" />
      </Button>
    </nav>
  );
}
