import { useState } from 'react';
import { Icon } from './icons';
import { api } from './lib/api';
import { useAppSettings } from './lib/appSettings';
import { useI18n } from './lib/i18n';
import {
  SIDEBAR_NAV_GROUPS,
  parseHiddenSidebarItems,
  serializeHiddenSidebarItems,
} from './lib/sidebarNav';
import { useUI } from './ui';

export function SidebarEntriesPicker() {
  const { t } = useI18n();
  const ui = useUI();
  const { sidebarHiddenItems, setSidebarHiddenItems } = useAppSettings();
  const [saving, setSaving] = useState(false);
  const hidden = parseHiddenSidebarItems(sidebarHiddenItems);

  const toggleItem = async (id: string, visible: boolean) => {
    if (saving) return;
    const next = new Set(hidden);
    if (visible) next.delete(id);
    else next.add(id);
    const nextValue = serializeHiddenSidebarItems(next);
    if (nextValue === sidebarHiddenItems) return;
    setSaving(true);
    try {
      const updated = await api.settings.app.update({
        sidebarHiddenItems: nextValue,
      });
      setSidebarHiddenItems(updated.sidebarHiddenItems);
    } catch (err) {
      ui.toast(
        err instanceof Error
          ? err.message
          : t(
              'Could not save sidebar entries',
              'No se pudieron guardar las entradas del sidebar',
            ),
        'danger',
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="sidebar-entry-groups"
      aria-busy={saving || undefined}
    >
      {SIDEBAR_NAV_GROUPS.map((group) => (
        <div className="sidebar-entry-group" key={group.title[0]}>
          <div className="sidebar-entry-group-title">
            {t(group.title[0], group.title[1])}
          </div>
          <div className="sidebar-entry-options">
            {group.items.map((item) => {
              const label = t(item.label[0], item.label[1]);
              const visible = !hidden.has(item.id);
              return (
                <label
                  key={item.id}
                  className={`sidebar-entry-option${visible ? ' is-visible' : ''}`}
                  title={
                    visible
                      ? t('Visible in the sidebar', 'Visible en el sidebar')
                      : t('Hidden from the sidebar', 'Oculto en el sidebar')
                  }
                >
                  <input
                    type="checkbox"
                    checked={visible}
                    disabled={saving}
                    onChange={(event) =>
                      void toggleItem(item.id, event.target.checked)
                    }
                  />
                  <span className="sidebar-entry-icon" aria-hidden="true">
                    <Icon name={item.icon} width={13} height={13} />
                  </span>
                  <span className="sidebar-entry-label">{label}</span>
                  {item.experimental && (
                    <span className="sidebar-entry-tag">
                      {t('Experimental', 'Experimental')}
                    </span>
                  )}
                </label>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
