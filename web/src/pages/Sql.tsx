import { ComingSoon, PageHeader } from '../components';
import { Link } from 'react-router-dom';

export default function Sql() {
  return (
    <>
      <PageHeader
        icon="database"
        title="SQL"
        subtitle="Ejecutar queries contra tus bases y guardar las que repetís."
        actions={<span className="pill pill-muted">próximamente</span>}
      />

      <section className="placeholder">
        <p>
          Las conexiones se administran en <Link className="inline-link" to="/settings">Ajustes</Link> y
          quedan guardadas en el archivo SQLite local. El backend abre la conexión, ejecuta la query y
          devuelve filas + tiempos; el frontend solo muestra.
        </p>

        <ComingSoon
          items={[
            'Selector de conexión guardada',
            'Editor con atajo Ctrl+Enter',
            'Tabla de resultados paginada',
            'Historial de queries ejecutadas',
            'Queries guardadas y favoritas',
          ]}
        />
      </section>
    </>
  );
}
