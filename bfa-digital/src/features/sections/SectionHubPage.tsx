import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { renderAppBreadcrumbLink } from "../../app/breadcrumbs";
import { visibleNavItems, type NavGroup } from "../../app/navigation";
import { EmptyState } from "../../app/components/ui/empty-state";
import { PageHeader } from "../../app/components/ui/page-header";
import { useStaffAuth } from "../../store/staffAuth";

export function SectionHubPage({ group }: { group: NavGroup }) {
  const hasAnyPermission = useStaffAuth((s) => s.hasAnyPermission);
  const items = visibleNavItems(group.items, hasAnyPermission);

  return (
    <div className="space-y-6 max-w-6xl">
      <PageHeader
        title={group.group}
        subtitle={group.description}
        breadcrumbs={[{ label: "Inicio", to: "/app/dashboard" }, { label: group.group }]}
        renderBreadcrumbLink={renderAppBreadcrumbLink}
      />
      {items.length === 0 ? (
        <EmptyState title="Sin módulos habilitados" />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.to}
                to={item.to}
                className="flex items-start gap-3 rounded-xl border border-border bg-card p-4 shadow-[var(--shadow-xs)] transition-colors hover:border-border-strong focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span className="rounded-md bg-brand-soft p-2 text-primary">
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <h2 className="text-sm font-semibold text-foreground">{item.label}</h2>
                  <span className="mt-1 block text-xs text-muted-foreground">{item.description}</span>
                </span>
                <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
