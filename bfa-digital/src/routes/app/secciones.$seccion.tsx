import { createFileRoute, redirect } from "@tanstack/react-router";
import { findNavGroupBySlug, visibleNavItems } from "../../app/navigation";
import { SectionHubPage } from "../../features/sections/SectionHubPage";
import { useStaffAuth } from "../../store/staffAuth";

export const Route = createFileRoute("/app/secciones/$seccion")({
  beforeLoad: ({ params }) => {
    const group = findNavGroupBySlug(params.seccion);
    if (!group) throw redirect({ to: "/app/dashboard" });
    const items = visibleNavItems(group.items, useStaffAuth.getState().hasAnyPermission);
    if (items.length === 0) throw redirect({ to: "/no-autorizado" });
    // Grupos sin hub (General): directo a su módulo.
    if (group.direct) throw redirect({ to: items[0]!.to, replace: true });
  },
  component: SectionRoute,
});

function SectionRoute() {
  const { seccion } = Route.useParams();
  const group = findNavGroupBySlug(seccion);
  return group ? <SectionHubPage group={group} /> : null;
}
