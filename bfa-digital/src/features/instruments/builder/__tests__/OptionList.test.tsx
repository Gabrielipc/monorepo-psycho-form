import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import type { DocumentAction } from "../../document";
import { createCleanDocument } from "../../document/__tests__/fixtures";
import { OptionList } from "../OptionList";

describe("OptionList — campo Valor ordinal (F8b)", () => {
  it("renderiza el campo Valor ordinal con etiqueta accesible y despacha UPDATE_OPTION con patch.ordinalValue", () => {
    const doc = createCleanDocument();
    const subtest = doc.subtests[0]!;
    const item = subtest.items[0]!;
    const dispatched: DocumentAction[] = [];

    render(
      <OptionList
        subtestDraftId={subtest.draftId}
        subtestDefaultRuleId={subtest.defaultRuleId}
        item={item}
        readOnly={false}
        canEdit={true}
        canConfigureScoring={true}
        onDispatch={(action) => dispatched.push(action)}
        onRegisterPendingFile={() => ({
          pendingFileId: "p1",
          previewUrl: "blob:p1",
          fileName: "a.png",
        })}
        onRemovePendingFile={vi.fn()}
      />,
    );

    const ordinalInputs = screen.getAllByLabelText("Valor ordinal");
    expect(ordinalInputs).toHaveLength(2);
    expect(ordinalInputs[0]).toHaveValue(1);
    expect(ordinalInputs[1]).toHaveValue(2);

    fireEvent.change(ordinalInputs[0]!, { target: { value: "5" } });
    expect(dispatched).toContainEqual({
      type: "UPDATE_OPTION",
      subtestDraftId: subtest.draftId,
      itemDraftId: item.draftId,
      optionDraftId: item.options[0]!.draftId,
      patch: { ordinalValue: 5 },
    });

    fireEvent.change(ordinalInputs[1]!, { target: { value: "" } });
    expect(dispatched).toContainEqual({
      type: "UPDATE_OPTION",
      subtestDraftId: subtest.draftId,
      itemDraftId: item.draftId,
      optionDraftId: item.options[1]!.draftId,
      patch: { ordinalValue: null },
    });
  });

  it("respeta readOnly deshabilitando el campo Valor ordinal", () => {
    const doc = createCleanDocument();
    const subtest = doc.subtests[0]!;
    const item = subtest.items[0]!;

    render(
      <OptionList
        subtestDraftId={subtest.draftId}
        subtestDefaultRuleId={subtest.defaultRuleId}
        item={item}
        readOnly={true}
        canEdit={true}
        canConfigureScoring={true}
        onDispatch={vi.fn()}
        onRegisterPendingFile={() => ({
          pendingFileId: "p1",
          previewUrl: "blob:p1",
          fileName: "a.png",
        })}
        onRemovePendingFile={vi.fn()}
      />,
    );

    for (const input of screen.getAllByLabelText("Valor ordinal")) {
      expect(input).toBeDisabled();
    }
  });
});

describe("OptionList — opciones inactivas en la clave", () => {
  it("rotula «(inactiva)» y no permite elegir como correcta una opción inactiva", () => {
    const doc = createCleanDocument();
    const subtest = doc.subtests[0]!;
    const item = {
      ...subtest.items[0]!,
      options: [
        subtest.items[0]!.options[0]!,
        { ...subtest.items[0]!.options[1]!, persistedInactive: true },
      ],
    };
    const dispatched: DocumentAction[] = [];

    render(
      <OptionList
        subtestDraftId={subtest.draftId}
        subtestDefaultRuleId={subtest.defaultRuleId}
        item={item}
        readOnly={false}
        canEdit={true}
        canConfigureScoring={true}
        onDispatch={(action) => dispatched.push(action)}
        onRegisterPendingFile={() => ({
          pendingFileId: "p1",
          previewUrl: "blob:p1",
          fileName: "a.png",
        })}
        onRemovePendingFile={vi.fn()}
      />,
    );

    expect(screen.getAllByText("(inactiva)")).toHaveLength(1);
    const activeRadio = screen.getByRole("radio", { name: "Marcar opción A como correcta" });
    const inactiveRadio = screen.getByRole("radio", { name: "Marcar opción B como correcta" });
    expect(activeRadio).toBeEnabled();
    expect(inactiveRadio).toBeDisabled();

    fireEvent.click(inactiveRadio);
    expect(dispatched.filter((action) => action.type === "SET_CORRECT_OPTION")).toEqual([]);

    fireEvent.click(activeRadio);
    expect(dispatched).toContainEqual({
      type: "SET_CORRECT_OPTION",
      subtestDraftId: subtest.draftId,
      itemDraftId: item.draftId,
      optionDraftId: item.options[0]!.draftId,
    });
  });
});

