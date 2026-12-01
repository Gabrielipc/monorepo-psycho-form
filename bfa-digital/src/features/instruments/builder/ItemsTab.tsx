import * as React from "react";
import { Plus } from "lucide-react";

import { Button } from "../../../app/components/ui/button";
import { Input } from "../../../app/components/ui/input";
import { Label } from "../../../app/components/ui/label";
import {
  createDefaultDraftId,
  type DocumentAction,
  type DocumentItem,
  type DocumentProblem,
  type DocumentSubtest,
  type ValidationReport,
} from "../document";
import { ItemCard } from "./ItemEditor";
import {
  buildAddItemActions,
  defaultItemTimeLimit,
  NEW_ITEM_KINDS,
  type NewItemKind,
} from "./itemCreation";

export interface ItemsTabProps {
  subtest: DocumentSubtest;
  activeItems: readonly DocumentItem[];
  validation: ValidationReport;
  itemProblems: readonly DocumentProblem[];
  readOnly: boolean;
  canEdit: boolean;
  canConfigureScoring: boolean;
  expandedByItemId: Record<string, boolean>;
  onToggleItemExpanded: (itemDraftId: string, expanded: boolean) => void;
  onExpandCreatedItem: (itemDraftId: string) => void;
  onFocusItem?: (itemDraftId: string) => void;
  registerCardRef: (itemDraftId: string, el: HTMLDivElement | null) => void;
  onDispatch: (action: DocumentAction) => void;
  onRegisterPendingFile: (file: File) => {
    pendingFileId: string;
    previewUrl: string;
    fileName: string;
  };
  onRemovePendingFile: (pendingFileId: string) => void;
  renderFieldMessages: (problems: readonly DocumentProblem[]) => React.ReactNode;
}

/**
 * Pestaña de edición inline de todos los ítems de un subtest:
 * barra de creación directa por tipo, control global de tiempo por ítem y tarjetas colapsables.
 */
export function ItemsTab({
  subtest,
  activeItems,
  validation,
  itemProblems,
  readOnly,
  canEdit,
  canConfigureScoring,
  expandedByItemId,
  onToggleItemExpanded,
  onExpandCreatedItem,
  onFocusItem,
  registerCardRef,
  onDispatch,
  onRegisterPendingFile,
  onRemovePendingFile,
  renderFieldMessages,
}: ItemsTabProps) {
  const isEditable = canEdit && !readOnly;
  const globalTimeInputId = React.useId();

  // Tiempo predeterminado vigente (moda de los ítems activos) y cuántos difieren.
  const defaultTime = React.useMemo(() => defaultItemTimeLimit(subtest), [subtest]);
  const derivedTimeDisplay = defaultTime !== null ? String(defaultTime) : "";
  const differentTimeCount = React.useMemo(
    () =>
      activeItems.reduce(
        (count, item) => (item.timeLimitSeconds !== defaultTime ? count + 1 : count),
        0,
      ),
    [activeItems, defaultTime],
  );

  const [isEditingTime, setIsEditingTime] = React.useState(false);
  const [dirtyTime, setDirtyTime] = React.useState(false);
  const [draftTime, setDraftTime] = React.useState("");

  // Detección del ítem recién duplicado para expandirlo automáticamente.
  const knownItemIdsRef = React.useRef<Set<string>>(
    new Set(activeItems.map((item) => item.draftId)),
  );
  const expandNextDuplicatedRef = React.useRef(false);

  React.useEffect(() => {
    const currentIds = new Set(activeItems.map((item) => item.draftId));
    if (expandNextDuplicatedRef.current) {
      expandNextDuplicatedRef.current = false;
      const added = activeItems.find((item) => !knownItemIdsRef.current.has(item.draftId));
      if (added) {
        onExpandCreatedItem(added.draftId);
        onFocusItem?.(added.draftId);
      }
    }
    knownItemIdsRef.current = currentIds;
  }, [activeItems, onExpandCreatedItem, onFocusItem]);

  const commitGlobalTime = () => {
    if (!dirtyTime) {
      setIsEditingTime(false);
      return;
    }

    const raw = draftTime.trim();
    let nextTimeLimit: number | null;
    if (raw === "") {
      nextTimeLimit = null;
    } else if (/^\d+$/.test(raw)) {
      const parsed = Number.parseInt(raw, 10);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        setIsEditingTime(false);
        setDirtyTime(false);
        return;
      }
      nextTimeLimit = parsed;
    } else {
      setIsEditingTime(false);
      setDirtyTime(false);
      return;
    }

    for (const item of activeItems) {
      if (item.timeLimitSeconds !== nextTimeLimit) {
        onDispatch({
          type: "UPDATE_ITEM",
          subtestDraftId: subtest.draftId,
          itemDraftId: item.draftId,
          patch: { timeLimitSeconds: nextTimeLimit },
        });
      }
    }

    setIsEditingTime(false);
    setDirtyTime(false);
  };

  const handleAddKind = (kind: NewItemKind) => {
    if (!isEditable) return;
    const newDraftId = createDefaultDraftId("item");
    for (const action of buildAddItemActions(subtest, kind, newDraftId)) {
      onDispatch(action);
    }
    onExpandCreatedItem(newDraftId);
    onFocusItem?.(newDraftId);
  };

  return (
    <div className="flex flex-col gap-3">
      {/* Barra de herramientas */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-muted/20 px-3 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 font-mono text-xs text-muted-foreground tabular-nums">
            ({activeItems.length}) {activeItems.length === 1 ? "ítem" : "ítems"}
          </span>
          {NEW_ITEM_KINDS.map((option) => (
            <Button
              key={option.kind}
              type="button"
              variant="outline"
              size="sm"
              disabled={!isEditable}
              onClick={() => handleAddKind(option.kind)}
              className="h-7 gap-1 px-2 text-xs"
            >
              <Plus className="size-3.5" aria-hidden="true" />
              <span>{option.label}</span>
            </Button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Label
            htmlFor={globalTimeInputId}
            className="shrink-0 text-xs font-medium text-muted-foreground"
          >
            Tiempo por ítem (s)
          </Label>
          <Input
            id={globalTimeInputId}
            type="number"
            min={1}
            step={1}
            disabled={!isEditable || activeItems.length === 0}
            value={isEditingTime ? draftTime : derivedTimeDisplay}
            placeholder="Sin límite"
            className="h-7 w-28 text-xs tabular-nums"
            onFocus={() => {
              setDraftTime(derivedTimeDisplay);
              setDirtyTime(false);
              setIsEditingTime(true);
            }}
            onChange={(event) => {
              setIsEditingTime(true);
              setDirtyTime(true);
              setDraftTime(event.target.value);
            }}
            onBlur={commitGlobalTime}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                commitGlobalTime();
              } else if (event.key === "Escape") {
                setIsEditingTime(false);
                setDirtyTime(false);
              }
            }}
          />
          {differentTimeCount > 0 && (
            <span className="text-xs text-muted-foreground tabular-nums">
              {differentTimeCount} con tiempo distinto
            </span>
          )}
        </div>
      </div>

      {renderFieldMessages(itemProblems)}

      {activeItems.length === 0 ? (
        <div className="rounded-md border border-dashed border-border py-6 text-center text-xs text-muted-foreground">
          Sin ítems activos. Usa los botones de arriba para añadir el primero.
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          {activeItems.map((item) => (
            <ItemCard
              key={item.draftId}
              subtest={subtest}
              item={item}
              validation={validation}
              readOnly={readOnly}
              canEdit={canEdit}
              canConfigureScoring={canConfigureScoring}
              expanded={Boolean(expandedByItemId[item.draftId])}
              onExpandedChange={(nextExpanded) => {
                onToggleItemExpanded(item.draftId, nextExpanded);
                if (nextExpanded) {
                  onFocusItem?.(item.draftId);
                }
              }}
              cardRef={(el) => registerCardRef(item.draftId, el)}
              onDispatch={onDispatch}
              onRegisterPendingFile={onRegisterPendingFile}
              onRemovePendingFile={onRemovePendingFile}
              onDuplicated={() => {
                expandNextDuplicatedRef.current = true;
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
