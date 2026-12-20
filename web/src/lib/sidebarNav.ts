import type { IconName } from '../icons';

export type SidebarNavItem = {
  id: string;
  to: string;
  label: [string, string];
  icon: IconName;
  end?: boolean;
  experimental?: boolean;
};

export type SidebarNavGroup = {
  title: [string, string];
  items: SidebarNavItem[];
};

export const SIDEBAR_NAV_GROUPS: SidebarNavGroup[] = [
  {
    title: ['Workspace', 'Espacio de trabajo'],
    items: [
      { id: 'tasks', to: '/tasks', label: ['Tasks', 'Tareas'], icon: 'check' },
    ],
  },
  {
    title: ['Delivery', 'Entrega'],
    items: [
      { id: 'agents', to: '/orca', label: ['Agents', 'Agentes'], icon: 'sparkles' },
      { id: 'git', to: '/github', label: ['Git', 'Git'], icon: 'github' },
      { id: 'jira', to: '/jira', label: ['Jira', 'Jira'], icon: 'jira' },
      { id: 'services', to: '/services', label: ['Services', 'Servicios'], icon: 'catalog' },
    ],
  },
  {
    title: ['Infrastructure & Data', 'Infraestructura y datos'],
    items: [
      { id: 'docker', to: '/docker', label: ['Docker', 'Docker'], icon: 'docker' },
      {
        id: 'kubernetes',
        to: '/kubernetes',
        label: ['Kubernetes', 'Kubernetes'],
        icon: 'kubernetes',
      },
      { id: 'aws', to: '/aws', label: ['AWS', 'AWS'], icon: 'aws' },
      { id: 'sql', to: '/sql', label: ['SQL', 'SQL'], icon: 'database' },
      { id: 'redis', to: '/redis', label: ['Redis', 'Redis'], icon: 'redis' },
      { id: 'http', to: '/http', label: ['HTTP', 'HTTP'], icon: 'http' },
      { id: 'devutils', to: '/devutils', label: ['DevUtils', 'DevUtils'], icon: 'code' },
      {
        id: 'table',
        to: '/table',
        label: ['Table', 'Table'],
        icon: 'table',
        experimental: true,
      },
    ],
  },
];

export const SIDEBAR_NAV_ITEMS: SidebarNavItem[] = SIDEBAR_NAV_GROUPS.flatMap(
  (group) => group.items,
);

const SIDEBAR_NAV_ITEM_IDS = new Set(SIDEBAR_NAV_ITEMS.map((item) => item.id));

export function parseHiddenSidebarItems(raw: string): Set<string> {
  const hidden = new Set<string>();
  for (const part of raw.split(/[\n,]+/)) {
    const id = part.trim().toLowerCase();
    if (id && SIDEBAR_NAV_ITEM_IDS.has(id)) hidden.add(id);
  }
  return hidden;
}

export function serializeHiddenSidebarItems(hidden: Iterable<string>): string {
  const ids = new Set<string>();
  for (const value of hidden) {
    const id = value.trim().toLowerCase();
    if (SIDEBAR_NAV_ITEM_IDS.has(id)) ids.add(id);
  }
  return SIDEBAR_NAV_ITEMS.filter((item) => ids.has(item.id))
    .map((item) => item.id)
    .join(',');
}
