import { ComingSoon, PageHeader } from '../components';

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
          Las conexiones se van a definir en un archivo local fuera del repo. El backend abre la conexión, ejecuta la
          query y devuelve filas + tiempos; el frontend solo muestra.
        </p>

        <ComingSoon
          items={[
            'Conexiones Postgres / MySQL / SQLite',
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
