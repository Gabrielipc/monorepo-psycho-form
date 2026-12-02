import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import { authKeys } from "../api/authService";
import { routeTree } from "../routeTree.gen";
import { PERMISSIONS } from "../store/permissions";
import { useStaffAuth } from "../store/staffAuth";
import { server } from "../test/msw/server";

vi.mock("./components/ui/sonner", () => ({ Toaster: () => null }));

const SIDEBAR_STORAGE_KEY = "bfa.sidebarCollapsed";

async function renderAppShell(
  initialPath = "/app/dashboard",
  permissions: readonly string[] = [PERMISSIONS.TEST_CREAR, PERMISSIONS.SESION_CREAR],
) {
  server.use(
    http.get(/\/(sesiones|reports)(\?|$)/, () => HttpResponse.json({ success: true, data: [] })),
  );

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const user = {
    id: "staff-1",
    username: "Ana García",
    roles: ["ROLE_ADMINISTRADOR"],
    permissions: [...permissions],
  };

  useStaffAuth.getState().setSession({ token: "staff-token", expiresAt: null, user });
  queryClient.setQueryData(authKeys.me(useStaffAuth.getState().sessionId), user);

  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [initialPath] }),
    context: { queryClient },
  });

  const view = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );

  await screen.findByRole("navigation", { name: "Navegación principal" });
  return { ...view, queryClient, router };
}

describe("AppLayout", () => {
  afterEach(() => {
    window.localStorage.removeItem(SIDEBAR_STORAGE_KEY);
    document.documentElement.style.overflow = "";
    document.body.style.overflow = "";
    useStaffAuth.getState().clear();
    vi.restoreAllMocks();
  });

  it("elimina la cabecera dinámica de sección y aplica contención de scroll en el shell", async () => {
    document.documentElement.style.overflow = "auto";
    document.body.style.overflow = "scroll";

    const { container, unmount, queryClient } = await renderAppShell("/app/dashboard");
    await screen.findByText("Bienvenido, Ana García");

    // No existe la cabecera dinámica eliminada ("Resumen general de su actividad")
    expect(screen.queryByText("Resumen general de su actividad")).not.toBeInTheDocument();
    expect(screen.queryByText("Tests, versiones, subtests, ítems y claves")).not.toBeInTheDocument();

    const main = container.querySelector("main");
    expect(main).not.toBeNull();
    expect(main).toHaveClass("relative", "overflow-y-auto", "overflow-x-hidden", "min-h-0", "min-w-0");

    const mainColumn = main?.parentElement;
    expect(mainColumn).toHaveClass("relative", "overflow-clip", "min-h-0", "min-w-0");

    const shellRoot = mainColumn?.parentElement;
    expect(shellRoot).toHaveClass("relative", "h-dvh", "w-full", "overflow-clip", "min-h-0", "min-w-0");
    expect(shellRoot).not.toHaveClass("h-screen", "w-screen", "overflow-hidden");

    expect(document.documentElement.style.overflow).toBe("hidden");
    expect(document.body.style.overflow).toBe("hidden");

    unmount();
    expect(document.documentElement.style.overflow).toBe("auto");
    expect(document.body.style.overflow).toBe("scroll");
    queryClient.clear();
  });

  it("permite contraer y expandir el menú lateral persistiendo en localStorage", async () => {
    const { container, unmount, queryClient } = await renderAppShell("/app/dashboard");

    const aside = container.querySelector("aside");
    const header = container.querySelector("header");
    expect(aside).not.toBeNull();
    expect(aside).toHaveAttribute("id", "app-sidebar");
    expect(aside).toHaveClass("w-68", "transition-[width]");
    expect(header).not.toBeNull();

    const nav = screen.getByRole("navigation", { name: "Navegación principal" });
    expect(within(nav).getByText("General")).toBeInTheDocument();
    expect(within(nav).getByText("Instrumentos")).toBeInTheDocument();
    expect(within(aside!).getByText("Ana García")).toBeInTheDocument();

    const toggleBtn = within(aside!).getByRole("button", { name: "Contraer menú" });
    expect(toggleBtn).toHaveAttribute("aria-expanded", "true");
    expect(toggleBtn).toHaveAttribute("aria-controls", "app-sidebar");
    expect(toggleBtn.closest("#app-sidebar")).toBe(aside);
    expect(within(header!).queryByRole("button", { name: /Contraer menú|Expandir menú/i })).not.toBeInTheDocument();

    fireEvent.click(toggleBtn);

    expect(aside).toHaveClass("w-16");
    expect(window.localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe("true");

    const expandBtn = within(aside!).getByRole("button", { name: "Expandir menú" });
    expect(expandBtn).toHaveAttribute("aria-expanded", "false");
    expect(expandBtn).toHaveAttribute("aria-controls", "app-sidebar");
    expect(expandBtn.closest("#app-sidebar")).toBe(aside);
    expect(within(header!).queryByRole("button", { name: /Contraer menú|Expandir menú/i })).not.toBeInTheDocument();

    // Encabezados de grupo y datos textuales del perfil se ocultan; iconos mantienen label accesible por grupo
    expect(within(nav).queryByText("General")).not.toBeInTheDocument();
    expect(within(nav).queryByText("Instrumentos")).not.toBeInTheDocument();
    expect(within(aside!).queryByText("Ana García")).not.toBeInTheDocument();
    expect(within(aside!).getByRole("button", { name: "Cerrar sesión" })).toBeInTheDocument();

    const instrumentsLink = within(nav).getByRole("link", { name: "Instrumentos" });
    expect(instrumentsLink).toHaveAttribute("title", "Instrumentos");
    expect(instrumentsLink).toHaveAttribute("aria-label", "Instrumentos");

    // Al volver a expandir
    fireEvent.click(expandBtn);
    expect(aside).toHaveClass("w-68");
    expect(window.localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe("false");
    expect(within(nav).getByText("General")).toBeInTheDocument();
    expect(within(aside!).getByText("Ana García")).toBeInTheDocument();

    unmount();
    queryClient.clear();
  });

  const SECTION_NAMES = ["General", "Catálogos", "Aplicación", "Instrumentos", "Resultados", "Administración"];
  const ALL = Object.values(PERMISSIONS);

  it("expandido muestra solo un link por sección, sin módulos", async () => {
    const { unmount, queryClient } = await renderAppShell("/app/dashboard", ALL);
    const nav = screen.getByRole("navigation", { name: "Navegación principal" });
    const links = within(nav).getAllByRole("link");
    expect(links.map((l) => l.textContent)).toEqual(SECTION_NAMES);
    expect(within(nav).queryByRole("link", { name: "Carreras" })).not.toBeInTheDocument();
    expect(within(nav).queryByRole("link", { name: "Centro de reportes" })).not.toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "General" })).toHaveAttribute("href", "/app/dashboard");
    expect(within(nav).getByRole("link", { name: "Instrumentos" })).toHaveAttribute("href", "/app/secciones/instrumentos");
    expect(within(nav).getByRole("link", { name: "Resultados" })).toHaveAttribute("href", "/app/secciones/resultados");
    expect(within(nav).getByRole("link", { name: "Catálogos" })).toHaveAttribute("href", "/app/secciones/catalogos");
    unmount();
    queryClient.clear();
  });

  it("contraído muestra los mismos 6 links por aria-label y sin botones en el nav", async () => {
    window.localStorage.setItem(SIDEBAR_STORAGE_KEY, "true");
    const { unmount, queryClient } = await renderAppShell("/app/dashboard", ALL);
    const nav = screen.getByRole("navigation", { name: "Navegación principal" });
    expect(within(nav).getAllByRole("link")).toHaveLength(6);
    for (const name of SECTION_NAMES) {
      expect(within(nav).getByRole("link", { name })).toHaveAttribute("aria-label", name);
    }
    expect(within(nav).queryAllByRole("button")).toHaveLength(0);
    unmount();
    queryClient.clear();
  });

  it("marca activa solo la sección de la ruta actual sin colisiones de prefijo", async () => {
    const { unmount, queryClient } = await renderAppShell("/app/dashboard-resultados", ALL);
    const nav = screen.getByRole("navigation", { name: "Navegación principal" });
    const results = within(nav).getByRole("link", { name: "Resultados" });
    // Módulo dentro de la sección: la sección es la actual, pero el link (hub) no es la página actual.
    expect(results).toHaveAttribute("aria-current", "true");
    expect(results).toHaveClass("bg-sidebar-accent");
    const general = within(nav).getByRole("link", { name: "General" });
    expect(general).not.toHaveAttribute("aria-current");
    expect(general).not.toHaveClass("bg-sidebar-accent");
    unmount();
    queryClient.clear();
  });

  it("usa aria-current=page en la ruta exacta del link y true en los módulos de la sección", async () => {
    const { unmount, queryClient, router } = await renderAppShell("/app/dashboard", ALL);
    const nav = screen.getByRole("navigation", { name: "Navegación principal" });
    expect(within(nav).getByRole("link", { name: "General" })).toHaveAttribute("aria-current", "page");
    await router.navigate({ to: "/app/instrumentos" });
    await waitFor(() =>
      expect(within(nav).getByRole("link", { name: "Instrumentos" })).toHaveAttribute("aria-current", "true"),
    );
    expect(within(nav).getByRole("link", { name: "General" })).not.toHaveAttribute("aria-current");
    unmount();
    queryClient.clear();
  });

  it("marca activa la sección en su hub", async () => {
    const { unmount, queryClient } = await renderAppShell("/app/secciones/resultados", ALL);
    const nav = screen.getByRole("navigation", { name: "Navegación principal" });
    const results = within(nav).getByRole("link", { name: "Resultados" });
    expect(results).toHaveAttribute("aria-current", "page");
    expect(results).toHaveClass("bg-sidebar-accent");
    unmount();
    queryClient.clear();
  });

  it("al elegir Resultados muestra el hub con cards y navega al módulo", async () => {
    const { unmount, queryClient, router, container } = await renderAppShell("/app/dashboard", ALL);
    const nav = screen.getByRole("navigation", { name: "Navegación principal" });
    fireEvent.click(within(nav).getByRole("link", { name: "Resultados" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/app/secciones/resultados"));
    const main = container.querySelector("main")!;
    expect(await within(main).findByRole("heading", { name: "Resultados", level: 1 })).toBeInTheDocument();
    const cards = within(main).getAllByRole("link").filter((l) => l.getAttribute("href")?.startsWith("/app/") && !l.getAttribute("href")?.startsWith("/app/secciones"));
    const names = ["Calificar intentos", "Revisión manual", "Resultados individuales", "Resultados agregados", "Centro de reportes"];
    for (const n of names) {
      expect(within(main).getByRole("link", { name: new RegExp(`^${n}`) })).toBeInTheDocument();
    }
    expect(cards.length).toBeGreaterThanOrEqual(5);
    fireEvent.click(within(main).getByRole("link", { name: /^Centro de reportes/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/app/reportes"));
    unmount();
    queryClient.clear();
  });

  it("con permisos parciales el hub solo muestra las cards permitidas", async () => {
    const { unmount, queryClient, container } = await renderAppShell("/app/secciones/resultados", [PERMISSIONS.RESULTADO_VER]);
    const main = container.querySelector("main")!;
    await within(main).findByRole("link", { name: /^Revisión manual/ });
    expect(within(main).getByRole("link", { name: /^Resultados individuales/ })).toBeInTheDocument();
    expect(within(main).getByRole("link", { name: /^Resultados agregados/ })).toBeInTheDocument();
    expect(within(main).getByRole("link", { name: /^Centro de reportes/ })).toBeInTheDocument();
    expect(within(main).queryByRole("link", { name: /^Calificar intentos/ })).not.toBeInTheDocument();
    unmount();
    queryClient.clear();
  });

  it("con un solo módulo visible la sección igual abre su hub con una card; General va directo a Inicio", async () => {
    const { unmount, queryClient, router, container } = await renderAppShell("/app/dashboard", [PERMISSIONS.CARRERA_LEER]);
    const nav = screen.getByRole("navigation", { name: "Navegación principal" });
    expect(within(nav).getByRole("link", { name: "Catálogos" })).toHaveAttribute("href", "/app/secciones/catalogos");
    expect(within(nav).getByRole("link", { name: "General" })).toHaveAttribute("href", "/app/dashboard");
    fireEvent.click(within(nav).getByRole("link", { name: "Catálogos" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/app/secciones/catalogos"));
    const main = container.querySelector("main")!;
    const cards = await within(main).findAllByRole("link", { name: /^Carreras/ });
    expect(cards).toHaveLength(1);
    expect(within(main).queryByRole("link", { name: /^Cohortes/ })).not.toBeInTheDocument();
    await router.navigate({ to: "/app/secciones/$seccion", params: { seccion: "general" } });
    await waitFor(() => expect(router.state.location.pathname).toBe("/app/dashboard"));
    unmount();
    queryClient.clear();
  });

  it("redirige slugs inexistentes al dashboard y secciones sin permisos a /no-autorizado", async () => {
    const { unmount, queryClient, router } = await renderAppShell("/app/dashboard", [PERMISSIONS.CARRERA_LEER]);
    await router.navigate({ to: "/app/secciones/$seccion", params: { seccion: "no-existe" } });
    await waitFor(() => expect(router.state.location.pathname).toBe("/app/dashboard"));
    await router.navigate({ to: "/app/secciones/$seccion", params: { seccion: "administracion" } });
    await waitFor(() => expect(router.state.location.pathname).toBe("/no-autorizado"));
    unmount();
    queryClient.clear();
  });

  it("muestra el botón de contraer cuando está expandida y solo oculta con hover/foco al estar colapsada", async () => {
    const { unmount, queryClient } = await renderAppShell("/app/dashboard");
    const collapseBtn = screen.getByRole("button", { name: "Contraer menú" });
    expect(collapseBtn).not.toHaveClass("opacity-0");
    expect(collapseBtn).toHaveClass("ml-auto");

    fireEvent.click(collapseBtn);

    const expandBtn = screen.getByRole("button", { name: "Expandir menú" });
    expect(expandBtn).toHaveClass("opacity-0", "group-hover/brand:opacity-100", "focus-visible:opacity-100");
    // Sin hover (táctil) el botón siempre es visible.
    expect(expandBtn).toHaveClass("[@media(hover:none)]:opacity-100");
    expandBtn.focus();
    expect(document.activeElement).toBe(expandBtn);
    unmount();
    queryClient.clear();
  });

  it("restaura el estado colapsado desde localStorage al montar", async () => {
    window.localStorage.setItem(SIDEBAR_STORAGE_KEY, "true");
    const { container, unmount, queryClient } = await renderAppShell("/app/dashboard");

    const aside = container.querySelector("aside");
    expect(aside).toHaveClass("w-16");
    expect(within(aside!).getByRole("button", { name: "Expandir menú" })).toHaveAttribute("aria-expanded", "false");

    unmount();
    queryClient.clear();
  });

  it("usa estado expandido por defecto si localStorage lanza error al leer o escribir", async () => {
    const origGetItem = Storage.prototype.getItem;
    const origSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, key: string) {
      if (key === SIDEBAR_STORAGE_KEY) throw new Error("Storage blocked");
      return origGetItem.call(this, key);
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
      if (key === SIDEBAR_STORAGE_KEY) throw new Error("Storage quota exceeded");
      return origSetItem.call(this, key, value);
    });

    const { container, unmount, queryClient } = await renderAppShell("/app/dashboard");

    const aside = container.querySelector("aside");
    expect(aside).toHaveClass("w-68");
    const toggleBtn = screen.getByRole("button", { name: "Contraer menú" });
    expect(toggleBtn).toHaveAttribute("aria-expanded", "true");

    // No debe lanzar excepción al guardar preferencia
    fireEvent.click(toggleBtn);
    expect(aside).toHaveClass("w-16");

    unmount();
    queryClient.clear();
  });
});
