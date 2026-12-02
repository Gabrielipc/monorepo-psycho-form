import { useEffect, useRef, useState } from "react";
import { createFileRoute, Outlet, Link, redirect, useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { useStaffAuth } from "../store/staffAuth";
import { ensureStaffUser } from "../store/ensureStaffUser";
import { Brand } from "../app/components/brand";
import {
  LogOut, Bell, Search, PanelLeftClose, PanelLeftOpen,
} from "lucide-react";
import { NAV_GROUPS, isNavGroupActive, isNavPathExact, navGroupTarget, visibleNavItems } from "../app/navigation";
import { Input } from "../app/components/ui/input";
import { Avatar, AvatarFallback } from "../app/components/ui/avatar";
import { Badge } from "../app/components/ui/badge";
import { Button } from "../app/components/ui/button";

const SIDEBAR_COLLAPSED_KEY = "bfa.sidebarCollapsed";

function readSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "true";
  } catch {
    return false;
  }
}

function writeSidebarCollapsed(collapsed: boolean): void {
  try {
    window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(collapsed));
  } catch {
    // Ignorar errores de almacenamiento (modo privado o cuota excedida).
  }
}

export const Route = createFileRoute("/app")({
  beforeLoad: async ({ context, location }) => {
    const toLogin = () => redirect({ to: "/login", search: { redirect: location.href } });

    if (!useStaffAuth.getState().token) {
      throw toLogin();
    }

    // No se confía solo en el storage: /auth/me manda (permisos y roles vigentes).
    if ((await ensureStaffUser(context.queryClient)) === "login") {
      throw toLogin();
    }
  },
  component: AppLayout,
});

/** Nombre de rol legible para el pie del menú lateral (ROLE_ADMINISTRADOR → admin). */
const normalizeRole = (role: string): string => {
  const clean = role.toUpperCase().replace(/^ROLE_/, "");
  if (clean.includes("ADMINISTRADOR") || clean === "ADMIN") return "admin";
  if (clean.includes("APLICADOR")) return "aplicador";
  if (clean.includes("PSICOLOGO") || clean.includes("COORDINADOR")) return "psicologo";
  if (clean.includes("CONSULTOR") || clean.includes("REPORTE")) return "consultor";
  return clean.toLowerCase();
};

function AppLayout() {
  const navigate = useNavigate();
  const clearSession = useStaffAuth((s) => s.clear);
  const hasAnyPermission = useStaffAuth((s) => s.hasAnyPermission);
  const user = useStaffAuth((s) => s.user);
  const sessionId = useStaffAuth((s) => s.sessionId);
  const router = useRouter();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(readSidebarCollapsed);

  // Evita que elementos ocultos/posicionados dentro de <main> extiendan el scroll del documento mientras /app esté montado.
  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const prevHtmlOverflow = html.style.overflow;
    const prevBodyOverflow = body.style.overflow;
    html.style.overflow = "hidden";
    body.style.overflow = "hidden";
    return () => {
      html.style.overflow = prevHtmlOverflow;
      body.style.overflow = prevBodyOverflow;
    };
  }, []);

  // Cambió la cuenta (login/logout/expiración/otra pestaña): se re-evalúan beforeLoad y permisos.
  const lastSessionId = useRef(sessionId);
  useEffect(() => {
    if (lastSessionId.current === sessionId) return;
    lastSessionId.current = sessionId;
    void router.invalidate();
  }, [sessionId, router]);

  const displayName = user?.username ?? "";
  const roles = Array.from(new Set((user?.roles ?? []).map(normalizeRole)));
  const initials = displayName
    ? displayName.split(" ").map(n => n[0]).join("").slice(0, 2).toUpperCase()
    : "US";

  const handleLogout = () => {
    // clear() descarta caché de React Query y stores legacy de esta cuenta.
    clearSession();
    navigate({ to: "/login" });
  };

  const handleToggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      writeSidebarCollapsed(next);
      return next;
    });
  };

  return (
    <div className="relative flex h-dvh w-full min-h-0 min-w-0 bg-muted/40 overflow-clip">
      {/* Sidebar - Desktop */}
      <aside
        id="app-sidebar"
        className={`hidden md:flex shrink-0 flex-col gap-4 bg-sidebar text-sidebar-foreground min-h-0 overflow-clip transition-[width] duration-200 ${
          sidebarCollapsed ? "w-16 p-2" : "w-68 p-4"
        }`}
      >
        <div
          className={`group/brand relative flex items-center pt-1 pb-2 ${
            sidebarCollapsed ? "justify-center" : "px-1"
          }`}
        >
          <div
            className={`transition-opacity duration-150 ${
              sidebarCollapsed ? "group-hover/brand:opacity-0 group-has-[:focus-visible]/brand:opacity-0 [@media(hover:none)]:opacity-0" : ""
            }`}
          >
            <Brand compact={sidebarCollapsed} light />
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={handleToggleSidebar}
            aria-label={sidebarCollapsed ? "Expandir menú" : "Contraer menú"}
            aria-expanded={!sidebarCollapsed}
            aria-controls="app-sidebar"
            title={sidebarCollapsed ? "Expandir menú" : "Contraer menú"}
            className={`shrink-0 h-9 w-9 text-sidebar-foreground/80 hover:text-sidebar-foreground hover:bg-white/10 focus-visible:border-sidebar-foreground focus-visible:ring-2 focus-visible:ring-sidebar-foreground/70 transition-opacity duration-150 ${
              sidebarCollapsed
                ? "absolute left-1/2 top-1 -translate-x-1/2 opacity-0 group-hover/brand:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
                : "ml-auto"
            }`}
          >
            {sidebarCollapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </Button>
        </div>
        {/* Navegación en tarjeta blanca, como el menú de UAM Virtual */}
        <nav
          aria-label="Navegación principal"
          className={`flex-1 min-h-0 overflow-y-auto rounded-lg bg-sidebar-panel text-sidebar-panel-foreground shadow-md ${
            sidebarCollapsed ? "p-1.5 space-y-1" : "p-2 space-y-0.5"
          }`}
        >
          {NAV_GROUPS.map((g) => {
            const items = visibleNavItems(g.items, hasAnyPermission);
            if (!items.length) return null;

            const GroupIcon = g.icon;
            const active = isNavGroupActive(pathname, g);
            const target = navGroupTarget(items, g);
            // "page" solo si la ruta es el destino del link; en rutas hijas la sección es la actual ("true").
            const ariaCurrent = active ? (isNavPathExact(pathname, target) ? "page" : "true") : undefined;
            const stateClass = active
              ? "bg-sidebar-accent text-sidebar-accent-foreground font-semibold"
              : "hover:bg-muted hover:text-foreground";

            return (
              <Link
                key={g.group}
                to={target}
                aria-current={ariaCurrent}
                activeOptions={{ exact: true }}
                activeProps={{}}
                inactiveProps={{}}
                {...(sidebarCollapsed ? { title: g.group, "aria-label": g.group } : {})}
                className={
                  sidebarCollapsed
                    ? `h-9 w-full flex items-center justify-center rounded-md text-sm transition font-medium focus-visible:outline-2 focus-visible:outline-sidebar-ring ${stateClass}`
                    : `w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm transition font-medium focus-visible:outline-2 focus-visible:outline-sidebar-ring ${stateClass}`
                }
              >
                <GroupIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {!sidebarCollapsed && <span className="truncate">{g.group}</span>}
              </Link>
            );
          })}
        </nav>

        {/* Perfil del Usuario en Sidebar */}
        <div
          className={`rounded-lg bg-sidebar-panel text-sidebar-panel-foreground shadow-md flex items-center ${
            sidebarCollapsed ? "flex-col gap-2 p-1.5" : "gap-2.5 p-2.5"
          }`}
        >
          <Avatar
            className="h-8 w-8 border border-border"
            title={sidebarCollapsed ? (displayName || "Usuario") : undefined}
          >
            <AvatarFallback className="bg-brand-soft text-brand-deep text-xs font-semibold">
              {initials}
            </AvatarFallback>
          </Avatar>
          {!sidebarCollapsed && (
            <div className="flex-1 leading-tight min-w-0">
              <div className="text-sm font-semibold truncate text-foreground">{displayName || "Usuario"}</div>
              <div className="text-[11px] text-muted-foreground capitalize font-medium">{roles.join(", ")}</div>
            </div>
          )}
          <Button
            size="icon"
            variant="ghost"
            className="text-muted-foreground hover:bg-muted hover:text-foreground shrink-0"
            onClick={handleLogout}
            title="Cerrar sesión"
            aria-label="Cerrar sesión"
          >
            <LogOut className="h-4 w-4" />
          </Button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="relative flex-1 min-h-0 min-w-0 flex flex-col overflow-clip">
        {/* Top Header */}
        <header className="h-16 border-b border-t-4 border-t-brand bg-card flex items-center px-4 md:px-6 gap-3 shrink-0">
          <div className="md:hidden"><Brand compact /></div>

          <div className="hidden md:flex items-center gap-2 flex-1 max-w-md">
            <div className="relative w-full">
              <Search className="h-4 w-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input placeholder="Buscar participantes, sesiones, ítems…" className="pl-8 bg-muted/60 border-0 focus-visible:ring-primary/40 focus-visible:bg-card transition" />
            </div>
          </div>

          <div className="flex-1 md:hidden" />

          <Badge variant="secondary" className="hidden sm:inline-flex bg-destructive/10 text-destructive border-none font-semibold text-[11px] tracking-wide uppercase px-2 py-0.5">
            Confidencial UAM
          </Badge>

          <Button variant="ghost" size="icon"><Bell className="h-4 w-4" /></Button>
        </header>

        {/* Route Outlet */}
        <main className="relative flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden p-4 md:p-6 bg-background">
          {/* `key`: al cambiar de cuenta de staff se remonta el área y se descarta el estado local (borradores, enlaces). */}
          <Outlet key={sessionId} />
        </main>
      </div>
    </div>
  );
}
