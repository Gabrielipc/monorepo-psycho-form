import { Link } from "@tanstack/react-router";
import { sectionBreadcrumbs, type SectionBreadcrumbItem } from "./navigation";

export { sectionBreadcrumbs, type SectionBreadcrumbItem };

export const renderAppBreadcrumbLink = ({ label, to }: { label: string; to: string }) => (
  <Link to={to}>{label}</Link>
);
