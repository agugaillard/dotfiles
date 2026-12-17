import { EmptyState } from '../components';
import { useI18n } from '../lib/i18n';
import { useSetViewContext } from '../lib/viewContext';

export default function Table() {
  const { t } = useI18n();
  useSetViewContext({
    page: 'Table',
    route: '/table',
    summary: 'Experimental',
  });

  return (
    <div className="table-page">
      <header className="table-page-head">
        <div>
          <h1>{t('Table', 'Table')}</h1>
          <p>
            {t(
              'Experimental workspace for table data.',
              'Espacio experimental para datos en tabla.',
            )}
          </p>
        </div>
        <span className="sv-pill is-warn">{t('Experimental', 'Experimental')}</span>
      </header>
      <div className="table-page-body">
        <EmptyState
          icon="table"
          title={t('Table', 'Table')}
          description={t(
            'This experimental section is ready for table tools.',
            'Esta sección experimental está lista para herramientas de tablas.',
          )}
        />
      </div>
    </div>
  );
}
