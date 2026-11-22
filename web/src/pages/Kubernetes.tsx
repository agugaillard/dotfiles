import { ComingSoon, PageHeader } from '../components';

export default function Kubernetes() {
  return (
    <>
      <PageHeader
        title="Kubernetes"
        subtitle="Espacio para mirar el cluster sin salir del dashboard."
        actions={<span className="pill pill-muted">próximamente</span>}
      />

      <section className="placeholder">
        <p>
          La idea es leer el kubeconfig local (o un contexto configurable) desde el backend y exponer solo lo que uses
          día a día. Nada de credenciales en el repo.
        </p>

        <ComingSoon
          items={[
            'Selector de contexto y namespace',
            'Pods con estado, restarts y edad',
            'Deployments e imágenes corriendo',
            'Logs en vivo de un pod',
            'Eventos recientes del namespace',
          ]}
        />
      </section>
    </>
  );
}
