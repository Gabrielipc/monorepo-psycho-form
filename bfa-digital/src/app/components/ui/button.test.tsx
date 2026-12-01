import { createRef } from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { Button } from "./button";

describe("Button", () => {
  it("reenvía el ref al <button> (necesario para anclar los disparadores asChild de Radix)", () => {
    const ref = createRef<HTMLButtonElement>();
    render(<Button ref={ref}>Acción</Button>);
    expect(ref.current).toBe(screen.getByRole("button", { name: "Acción" }));
  });

  it("como PopoverTrigger asChild queda vinculado al contenido abierto", () => {
    render(
      <Popover defaultOpen>
        <PopoverTrigger asChild>
          <Button aria-label="Detalles">D</Button>
        </PopoverTrigger>
        <PopoverContent>Contenido</PopoverContent>
      </Popover>,
    );
    const trigger = screen.getByRole("button", { name: "Detalles" });
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(trigger.getAttribute("aria-controls")).toBe(screen.getByRole("dialog").id);
  });
});
