import { PageHeader } from '../components';
import { ThemePicker } from '../theme';

export default function Settings() {
  return (
    <div className="settings-page">
      <PageHeader
        icon="settings"
        title="Ajustes"
        subtitle="Preferencias y detalles de tu dashboard."
      />

      <section className="settings-block">
        <div className="settings-block-head">
          <h2>Apariencia</h2>
          <p>Elegí cómo se ve el dashboard. La preferencia se guarda en este navegador.</p>
        </div>
        <ThemePicker />
      </section>

      <section className="settings-block">
        <div className="settings-block-head">
          <h2>Datos y credenciales</h2>
          <p>Todo corre en tu máquina.</p>
        </div>
        <p className="settings-note">
          Las credenciales de Kubernetes, AWS y GitHub quedan en archivos locales y en el backend.
          Nunca se envían al navegador ni se guardan en el repositorio.
        </p>
      </section>
    </div>
  );
}
