<!--
Plantilla del resumen diario y fuente de la verdad para el frontend.

Formato de fecha: `AAAA-MM-DD HH:MM`, hora local de Ciudad Autónoma de Buenos
Aires, 24 h. Si no se conoce la fecha, se omite; nunca se inventa ni se escribe
"sin fecha".

Reglas:
- Un `##` por trabajo. Un `###` por ticket, con la clave sola en el encabezado.
- Estados válidos: TODO, En proceso, Review, Deployar. La línea `Estado:` es
  opcional; se omite si no hay evidencia.
- Una tarea por bullet. Si tiene fecha u hora, va al final con ` — fecha`.
- Compras: un producto por bullet, sin agrupar ni unir con comas o "y".
- TODO: una acción pendiente por bullet (llamar, sacar turno, comprar tickets).
  No lleva ticket ni estado.
- Eventos: uno por bullet, con fecha puntual o recurrencia semanal. Escribir
  solo la próxima ocurrencia, no toda la serie.
- No agregar secciones, encabezados de fecha, tablas ni texto de relleno. Las
  tareas completadas no se incluyen.
- Reemplazar todos los `{{...}}` por datos reales. Si un ticket no tiene tareas,
  omitir la línea `Tareas:`.

El frontend deriva de acá el tablero, el calendario y "Próximos eventos":
usa estas fechas tal cual, sin reinterpretarlas.
-->

# Trabajo

## {{Trabajo}}

### {{ABC-000}}

Estado: {{TODO}}

{{Descripción breve del ticket: objetivo y resultado esperado.}}

Tareas:

- {{Tarea 1}}
- {{Tarea 2}} — {{2026-11-18 10:30}}

# Personal

## Compras

- {{Producto 1}}
- {{Producto 2}}

## TODO

- {{Pendiente 1}}
- {{Pendiente 2}}

## Eventos

- {{Evento 1}} — {{2026-11-18 10:30}}
- {{Evento 2}} — {{todos los martes 10:30}}
