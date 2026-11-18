// Tipografía Nunito Sans (autoalojada, sin peticiones a Google Fonts)
import "@fontsource-variable/nunito-sans";
import "@fontsource-variable/nunito-sans/wght-italic.css";

import "bootstrap-icons/font/bootstrap-icons.css";
import "./scss/main.scss";

// ---------------------------------------------------------------------------
// Datos de ejemplo
// ---------------------------------------------------------------------------
const DAY = 24 * 60 * 60 * 1000;
const startOfToday = () => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
};
const today = startOfToday();

// `due` son días a partir de hoy. `time` es opcional.
const sections = [
  {
    id: "amazon",
    name: "Amazon",
    subtitle: "Trabajo",
    icon: "bi-amazon",
    groups: [
      {
        tasks: [
          {
            title: "Revisar pull requests del sprint",
            ticket: "ABC-142",
            note: "Revisé 4 PRs y dejé comentarios; queda pendiente el conflicto en la rama de pagos.",
          },
          {
            title: "Resolver conflicto en la rama de pagos",
            ticket: "ABC-142",
          },
          {
            title: "Preparar informe mensual de avance",
            ticket: "ABC-138",
            note: "Reunir las métricas del mes y redactar el informe de avance.",
          },
          {
            title: "Reunión de planificación",
            due: 2,
            time: "10:00",
          },
          {
            title: "Actualizar documentación técnica",
            ticket: "ABC-151",
            note: "Documentar el nuevo endpoint de informes en la guía de despliegue.",
          },
          {
            title: "Responder correos de soporte",
            due: 1,
            done: true,
          },
        ],
      },
    ],
  },
  {
    id: "google",
    name: "Google",
    subtitle: "Trabajo",
    icon: "bi-google",
    groups: [
      {
        tasks: [
          {
            title: "Enviar propuesta al cliente",
            ticket: "DEF-87",
            note: "Incluir la fase 2 en la propuesta y ajustar el presupuesto antes del viernes.",
          },
          {
            title: "Revisar el diseño de la nueva pantalla",
            ticket: "DEF-92",
            note: "Mantener la barra lateral y simplificar los filtros de la tabla.",
          },
          {
            title: "Simplificar los filtros de la tabla",
            ticket: "DEF-92",
          },
          {
            title: "Llamada con el equipo de marketing",
            due: 3,
            time: "15:30",
            done: true,
          },
          {
            title: "Actualizar el tablero de tareas",
            ticket: "DEF-95",
          },
        ],
      },
    ],
  },
  {
    id: "personal",
    name: "Personal",
    subtitle: "Compras, pendientes y agenda",
    icon: "bi-house-door",
    groups: [
      {
        title: "Compras",
        tasks: [
          { title: "Leche" },
          { title: "Café" },
          { title: "Pan" },
          { title: "Regalo de cumpleaños de Marta" },
          { title: "Pilas para el mando" },
        ],
      },
      {
        title: "TODO",
        tasks: [
          { title: "Llamar a alguien" },
          { title: "Sacar turno" },
          { title: "Comprar tickets" },
        ],
      },
      {
        title: "Agenda",
        event: true,
        tasks: [
          { title: "Turno médico — Dra. Pérez", weekday: 2, time: "10:30" },
          { title: "Partido de fútbol — Liga local", weekday: 6, time: "16:00" },
          { title: "Llamar al taller", due: 1, time: "09:00" },
        ],
      },
    ],
  },
];

// Añade identificadores estables y la fecha real de cada tarea.
// `weekday` (0 = domingo … 6 = sábado) programa la tarea para el próximo día de esa semana.
const nextWeekday = (weekday) => {
  const diff = (weekday - today.getDay() + 7) % 7;
  return new Date(today.getTime() + diff * DAY);
};

const allTasks = [];
for (const section of sections) {
  section.groups.forEach((group, groupIndex) => {
    group.tasks.forEach((task, taskIndex) => {
      task.id = `${section.id}-${groupIndex}-${taskIndex}`;
      task.section = section;
      task.event = Boolean(group.event);
      if (task.weekday !== undefined) {
        task.dueDate = nextWeekday(task.weekday);
      } else if (task.due !== undefined) {
        task.dueDate = new Date(today.getTime() + task.due * DAY);
      }
      allTasks.push(task);
    });
  });
}

// ---------------------------------------------------------------------------
// Estado persistente
// ---------------------------------------------------------------------------
const STORAGE_KEY = "sb-viewer-tasks";
const HIDE_DONE_KEY = "sb-viewer-hide-done";

let taskState = {};
try {
  taskState = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
} catch {
  taskState = {};
}

const isDone = (task) => (task.id in taskState ? taskState[task.id] : Boolean(task.done));

const saveState = () => {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(taskState));
};

// ---------------------------------------------------------------------------
// Formato de fechas
// ---------------------------------------------------------------------------
const capitalize = (text) => text.charAt(0).toUpperCase() + text.slice(1);

function formatDate(date) {
  const diff = Math.round((date - today) / DAY);
  if (diff === 0) return "Hoy";
  if (diff === 1) return "Mañana";
  return capitalize(
    new Intl.DateTimeFormat("es-ES", {
      weekday: "short",
      day: "numeric",
      month: "short",
    }).format(date),
  );
}

const formatDue = (task) =>
  task.time ? `${formatDate(task.dueDate)} · ${task.time}` : formatDate(task.dueDate);

// Estado de cada ticket de Jira
const ticketStatuses = {
  "ABC-142": {
    label: "Review",
    className: "status-review",
    statusTitle: "Alguien está revisando el PR",
    title: "PRs del módulo de pagos",
  },
  "ABC-138": {
    label: "TODO",
    className: "status-todo",
    title: "Informe de octubre 2026",
  },
  "ABC-151": {
    label: "TODO",
    className: "status-todo",
    title: "Guía de despliegue · API de informes",
  },
  "DEF-87": {
    label: "En proceso",
    className: "status-progress",
    title: "Propuesta fase 2 — alcance y presupuesto",
  },
  "DEF-92": {
    label: "TODO",
    className: "status-todo",
    title: "Tabla de proyectos · rediseño",
  },
  "DEF-95": {
    label: "Deployar",
    className: "status-deploy",
    title: "Tablero del equipo",
  },
};

// Orden de los estados en el filtro
const TICKET_STATUS_ORDER = ["TODO", "En proceso", "Review", "Deployar"];

const statusBadge = (ticket) => {
  const status = ticketStatuses[ticket];
  if (!status) return "";
  const title = status.statusTitle ? ` title="${status.statusTitle}"` : "";
  return `<span class="ticket-status ${status.className}"${title}>${status.label}</span>`;
};

const ticketTitle = (ticket) => ticketStatuses[ticket]?.title ?? "";

// ---------------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------------
const board = document.getElementById("board");

function renderTask(task, { grouped = false } = {}) {
  const done = isDone(task);

  const ticketLine =
    task.ticket && !grouped
      ? `<span class="ticket-line">
          <span class="ticket-ref">${task.ticket}</span>
          ${statusBadge(task.ticket)}
          ${
            ticketTitle(task.ticket)
              ? `<span class="ticket-name">· ${ticketTitle(task.ticket)}</span>`
              : ""
          }
        </span>`
      : "";

  const content = `
    ${ticketLine}
    <span class="d-flex flex-wrap align-items-center gap-2">
      <span class="task-title">${task.title}</span>
    </span>
    ${task.note && !grouped ? `<span class="task-note">${task.note}</span>` : ""}
    ${
      task.dueDate
        ? `<span class="task-meta d-flex flex-wrap align-items-center gap-3 mt-1">
            <span><i class="bi bi-calendar-event me-1"></i>${formatDue(task)}</span>
          </span>`
        : ""
    }`;

  // Los eventos de la agenda no se marcan como completados
  if (task.event) {
    return `
      <li class="list-group-item task task-event" data-task-id="${task.id}">
        <div class="d-flex align-items-start gap-2">
          <i class="bi bi-calendar-event flex-shrink-0 mt-1 task-event-icon" aria-hidden="true"></i>
          <div class="flex-grow-1">${content}</div>
        </div>
      </li>`;
  }

  const ticketStatus = task.ticket && !grouped ? ticketStatuses[task.ticket]?.label : null;

  return `
    <li class="list-group-item task${done ? " done" : ""}" data-task-id="${task.id}"${
      ticketStatus ? ` data-ticket-status="${ticketStatus}"` : ""
    }>
      <div class="form-check d-flex align-items-start gap-2 mb-0">
        <input
          class="form-check-input flex-shrink-0 mt-1"
          type="checkbox"
          id="${task.id}"
          data-task-checkbox
          ${done ? "checked" : ""}
        />
        <label class="form-check-label flex-grow-1" for="${task.id}">
          ${content}
        </label>
      </div>
    </li>`;
}

// Agrupa las tareas que comparten un mismo ticket de Jira.
// Los tickets con una sola tarea se muestran inline; los repetidos, bajo una cabecera común.
function renderItems(tasks) {
  const tickets = new Map();
  const entries = [];

  for (const task of tasks) {
    if (task.ticket) {
      if (!tickets.has(task.ticket)) {
        tickets.set(task.ticket, []);
        entries.push({ ticket: task.ticket });
      }
      tickets.get(task.ticket).push(task);
    } else {
      entries.push({ task });
    }
  }

  return entries
    .map((entry) => {
      if (entry.task) return renderTask(entry.task);

      const ticketTasks = tickets.get(entry.ticket);
      if (ticketTasks.length === 1) return renderTask(ticketTasks[0]);

      const note = ticketTasks.find((task) => task.note)?.note;
      return `
        <li class="list-group-item p-0 ticket-group" data-ticket-status="${ticketStatuses[entry.ticket]?.label ?? ""}">
          <div class="ticket-head">
            <div class="d-flex flex-wrap align-items-center gap-2">
              <span class="ticket-ref">${entry.ticket}</span>
              ${statusBadge(entry.ticket)}
              <span class="small text-body-secondary">${ticketTasks.length} tareas</span>
            </div>
            ${ticketTitle(entry.ticket) ? `<div class="ticket-name-group">${ticketTitle(entry.ticket)}</div>` : ""}
            ${note ? `<p class="ticket-group-note">${note}</p>` : ""}
          </div>
          <ul class="list-group list-group-flush">
            ${ticketTasks.map((task) => renderTask(task, { grouped: true })).join("")}
          </ul>
        </li>`;
    })
    .join("");
}

function renderSection(section) {
  const width = section.id === "personal" ? "col-12" : "col-lg-6";

  const groups = section.groups
    .map((group) => {
      const items = renderItems(group.tasks);
      return `
        <div class="task-group">
          ${group.title ? `<h3 class="task-group-title">${group.title}</h3>` : ""}
          <ul class="list-group list-group-flush">${items}</ul>
        </div>`;
    })
    .join("");

  return `
    <div class="${width}">
      <section class="card section-card h-100 shadow-sm" data-section="${section.id}">
        <div class="card-header bg-transparent d-flex align-items-center gap-2 py-3">
          <span class="section-icon"><i class="bi ${section.icon}"></i></span>
          <div class="me-auto">
            <h2 class="h5 mb-0">${section.name}</h2>
            <span class="small text-body-secondary">${section.subtitle}</span>
          </div>
          <span class="badge rounded-pill section-count">0/0</span>
        </div>

        <div class="progress section-progress" style="height: 4px">
          <div class="progress-bar" data-section-progress style="width: 0%"></div>
        </div>

        <div class="card-body p-0 ${section.groups.length > 1 ? "task-groups-grid" : ""}">
          ${groups}
          ${
            section.id !== "personal"
              ? `<p class="section-empty d-none small text-body-secondary px-3 py-4 mb-0" data-empty-state>No hay tickets en este estado.</p>`
              : ""
          }
        </div>
      </section>
    </div>`;
}

board?.insertAdjacentHTML("beforeend", sections.map(renderSection).join(""));

// ---------------------------------------------------------------------------
// Filtro por estado de ticket
// ---------------------------------------------------------------------------
const statusFilter = document.getElementById("status-filter");
const WORK_SECTION_IDS = ["amazon", "google"];

function applyStatusFilter(status) {
  statusFilter?.querySelectorAll("[data-filter]").forEach((button) => {
    const active = button.dataset.filter === status;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });

  for (const id of WORK_SECTION_IDS) {
    const card = document.querySelector(`.section-card[data-section="${id}"]`);
    if (!card) continue;

    let visible = 0;

    // Grupos de ticket
    card.querySelectorAll(".ticket-group").forEach((group) => {
      const match = status === "Todos" || group.dataset.ticketStatus === status;
      group.classList.toggle("d-none", !match);
      if (match) visible += 1;
    });

    // Tareas sueltas: las que tienen ticket se filtran por estado; las que no tienen, solo se ven en "Todos"
    card.querySelectorAll(".task").forEach((task) => {
      if (task.closest(".ticket-group")) return;
      const match =
        status === "Todos" ||
        (task.dataset.ticketStatus !== undefined && task.dataset.ticketStatus === status);
      task.classList.toggle("d-none", !match);
      if (match) visible += 1;
    });

    const empty = card.querySelector("[data-empty-state]");
    if (empty) empty.classList.toggle("d-none", visible > 0);
  }
}

if (statusFilter) {
  statusFilter.innerHTML = ["Todos", ...TICKET_STATUS_ORDER]
    .map(
      (status) =>
        `<button type="button" class="btn btn-sm btn-outline-secondary filter-btn" data-filter="${status}" aria-pressed="false">${status}</button>`,
    )
    .join("");

  statusFilter.addEventListener("click", (event) => {
    const button = event.target.closest("[data-filter]");
    if (button) applyStatusFilter(button.dataset.filter);
  });

  applyStatusFilter("Todos");
}

// ---------------------------------------------------------------------------
// Resumen y contadores
// ---------------------------------------------------------------------------
const pendingTotal = document.getElementById("pending-total");
const doneTotal = document.getElementById("done-total");
const totalProgress = document.getElementById("total-progress");
const totalProgressWrap = document.getElementById("total-progress-wrap");

function updateSummary() {
  const actionable = allTasks.filter((task) => !task.event);
  const total = actionable.length;
  const done = actionable.filter(isDone).length;
  const percent = total ? Math.round((done / total) * 100) : 0;

  if (pendingTotal) pendingTotal.textContent = String(total - done);
  if (doneTotal) doneTotal.textContent = `${done} de ${total} completadas`;
  if (totalProgress) totalProgress.style.width = `${percent}%`;
  totalProgressWrap?.setAttribute("aria-valuenow", String(percent));

  for (const section of sections) {
    const sectionTasks = allTasks.filter((task) => task.section === section && !task.event);
    const sectionDone = sectionTasks.filter(isDone).length;
    const sectionPercent = sectionTasks.length
      ? Math.round((sectionDone / sectionTasks.length) * 100)
      : 0;

    const card = document.querySelector(`.section-card[data-section="${section.id}"]`);
    const count = card?.querySelector(".section-count");
    const bar = card?.querySelector("[data-section-progress]");
    if (count) count.textContent = `${sectionDone}/${sectionTasks.length}`;
    if (bar) bar.style.width = `${sectionPercent}%`;
  }
}

// Interacción con las casillas
board?.addEventListener("change", (event) => {
  const checkbox = event.target.closest("[data-task-checkbox]");
  if (!checkbox) return;

  const id = checkbox.id;
  const task = allTasks.find((item) => item.id === id);
  if (!task) return;

  taskState[id] = checkbox.checked;
  saveState();

  checkbox.closest(".task")?.classList.toggle("done", checkbox.checked);
  updateSummary();
  renderUpcoming();
});

// ---------------------------------------------------------------------------
// Calendario
// ---------------------------------------------------------------------------
const calendarBody = document.getElementById("calendar-body");
const calendarCaption = document.getElementById("calendar-caption");

const dateKey = (date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate(),
  ).padStart(2, "0")}`;

// Días del mes con tareas o eventos
const eventDays = new Set();
for (const task of allTasks) {
  if (!task.dueDate) continue;
  if (task.dueDate.getMonth() !== today.getMonth()) continue;
  if (task.dueDate.getFullYear() !== today.getFullYear()) continue;
  eventDays.add(dateKey(task.dueDate));
}

if (calendarBody) {
  const currentYear = today.getFullYear();
  const currentMonth = today.getMonth();
  const monthName = new Intl.DateTimeFormat("es-ES", { month: "long" }).format(today);
  if (calendarCaption) {
    calendarCaption.textContent = `${capitalize(monthName)} de ${currentYear}`;
  }

  const firstDay = new Date(currentYear, currentMonth, 1);
  const daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate();
  const daysInPreviousMonth = new Date(currentYear, currentMonth, 0).getDate();
  const startOffset = (firstDay.getDay() + 6) % 7;
  const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;

  const rows = [];
  for (let cell = 0; cell < totalCells; cell++) {
    const dayNumber = cell - startOffset + 1;
    if (cell % 7 === 0) rows.push([]);

    if (dayNumber < 1) {
      rows.at(-1).push(`<td class="other-month">${daysInPreviousMonth + dayNumber}</td>`);
      continue;
    }

    if (dayNumber > daysInMonth) {
      rows.at(-1).push(`<td class="other-month">${dayNumber - daysInMonth}</td>`);
      continue;
    }

    const isToday = dayNumber === today.getDate();
    const date = new Date(currentYear, currentMonth, dayNumber);
    const hasEvents = eventDays.has(dateKey(date));

    const number = isToday
      ? `<span class="badge text-bg-primary">${dayNumber}</span>`
      : `<span class="day-number">${dayNumber}</span>`;

    const dots = hasEvents
      ? '<span class="calendar-dots"><span class="calendar-dot dot-primary"></span></span>'
      : "";

    rows.at(-1).push(
      `<td class="${isToday ? "today" : ""}"${isToday ? ' aria-current="date"' : ""}>${number}${dots}</td>`,
    );
  }

  calendarBody.innerHTML = rows.map((cells) => `<tr>${cells.join("")}</tr>`).join("");
}

// ---------------------------------------------------------------------------
// Próximos eventos
// ---------------------------------------------------------------------------
const upcomingList = document.getElementById("upcoming");
const upcomingCount = document.getElementById("upcoming-count");

function renderUpcoming() {
  if (!upcomingList) return;

  const next = allTasks
    .filter((task) => task.dueDate && !isDone(task))
    .sort((a, b) => a.dueDate - b.dueDate || (a.time ?? "23:59").localeCompare(b.time ?? "23:59"));

  if (upcomingCount) {
    upcomingCount.textContent = next.length
      ? `${next.length} ${next.length === 1 ? "evento" : "eventos"}`
      : "";
  }

  if (!next.length) {
    upcomingList.innerHTML =
      '<li class="list-group-item px-0 small text-body-secondary border-0">No hay eventos próximos.</li>';
    return;
  }

  upcomingList.innerHTML = next
    .map(
      (task) => `
        <li class="list-group-item px-0 d-flex align-items-start gap-2 upcoming-item">
          <span class="calendar-dot dot-primary mt-2"></span>
          <div class="flex-grow-1 upcoming-text">
            <div class="small fw-semibold upcoming-title">${task.title}</div>
            <div class="small text-body-secondary">
              <span class="fw-semibold text-body">${formatDue(task)}</span> · ${task.section.name}
            </div>
          </div>
        </li>`,
    )
    .join("");
}

renderUpcoming();

// ---------------------------------------------------------------------------
// Ocultar completadas
// ---------------------------------------------------------------------------
const hideDone = document.getElementById("hide-done");

if (hideDone) {
  hideDone.checked = localStorage.getItem(HIDE_DONE_KEY) === "true";
  board?.classList.toggle("hide-done", hideDone.checked);

  hideDone.addEventListener("change", () => {
    board?.classList.toggle("hide-done", hideDone.checked);
    localStorage.setItem(HIDE_DONE_KEY, String(hideDone.checked));
  });
}

// ---------------------------------------------------------------------------
// Tema claro/oscuro
// ---------------------------------------------------------------------------
const root = document.documentElement;
const themeButton = document.getElementById("theme-toggle");

function updateThemeButton() {
  if (!themeButton) return;
  const isDark = root.getAttribute("data-bs-theme") === "dark";
  themeButton.setAttribute("aria-pressed", String(isDark));
  const icon = themeButton.querySelector("i");
  const label = themeButton.querySelector(".theme-label");
  if (icon) icon.className = isDark ? "bi bi-sun-fill" : "bi bi-moon-stars-fill";
  if (label) label.textContent = isDark ? "Modo claro" : "Modo oscuro";
}

themeButton?.addEventListener("click", () => {
  const next = root.getAttribute("data-bs-theme") === "dark" ? "light" : "dark";
  root.setAttribute("data-bs-theme", next);
  localStorage.setItem("theme", next);
  updateThemeButton();
});

updateThemeButton();

// ---------------------------------------------------------------------------
// Clima de hoy (Open-Meteo, sin API key)
// Ubicación: Ciudad Autónoma de Buenos Aires.
// ---------------------------------------------------------------------------
const WEATHER_PLACE = "Ciudad Autónoma de Buenos Aires";
const WEATHER_LATITUDE = -34.6037;
const WEATHER_LONGITUDE = -58.3816;
const WEATHER_URL =
  `https://api.open-meteo.com/v1/forecast?latitude=${WEATHER_LATITUDE}&longitude=${WEATHER_LONGITUDE}` +
  "&current=temperature_2m,weather_code,is_day,precipitation" +
  "&daily=temperature_2m_min,temperature_2m_max" +
  "&timezone=auto&forecast_days=1";

const weatherLabel = document.getElementById("weather-label");
const weatherPlace = document.getElementById("weather-place");
const weatherTemps = document.getElementById("weather-temps");
const weatherIcon = document.querySelector(".weather-icon");
const weatherRainWrap = document.getElementById("weather-rain-wrap");
const weatherRain = document.getElementById("weather-rain");

if (weatherPlace) weatherPlace.textContent = WEATHER_PLACE;

function weatherInfo(code, isDay = true) {
  if (code === 0)
    return {
      label: "Despejado",
      icon: isDay ? "bi-sun-fill" : "bi-moon-stars-fill",
    };
  if (code === 1)
    return {
      label: "Mayormente despejado",
      icon: isDay ? "bi-brightness-high-fill" : "bi-moon-fill",
    };
  if (code === 2)
    return {
      label: "Parcialmente nublado",
      icon: isDay ? "bi-cloud-sun-fill" : "bi-cloud-moon-fill",
    };
  if (code === 3) return { label: "Nublado", icon: "bi-cloud-fill" };
  if (code === 45 || code === 48) return { label: "Niebla", icon: "bi-cloud-fog2-fill" };
  if ([51, 53, 55, 56, 57].includes(code)) return { label: "Llovizna", icon: "bi-cloud-drizzle-fill" };
  if ([61, 63, 65, 66, 67].includes(code)) return { label: "Lluvia", icon: "bi-cloud-rain-fill" };
  if ([71, 73, 75, 77, 85, 86].includes(code)) return { label: "Nieve", icon: "bi-cloud-snow-fill" };
  if ([80, 81, 82].includes(code)) return { label: "Chaparrones", icon: "bi-cloud-rain-heavy-fill" };
  if ([95, 96, 99].includes(code)) return { label: "Tormenta", icon: "bi-cloud-lightning-fill" };
  return {
    label: "Clima variable",
    icon: isDay ? "bi-cloud-sun-fill" : "bi-cloud-moon-fill",
  };
}

async function loadWeather() {
  if (!weatherLabel || !weatherTemps) return;

  try {
    const response = await fetch(WEATHER_URL);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const data = await response.json();
    const code = data.current.weather_code;
    const isDay = data.current.is_day === 1;
    const now = data.current.temperature_2m;
    const nowRain = data.current.precipitation;
    const [min] = data.daily.temperature_2m_min;
    const [max] = data.daily.temperature_2m_max;
    const info = weatherInfo(code, isDay);

    weatherLabel.textContent = info.label;
    weatherTemps.textContent =
      ` · ${Math.round(now)}° · mín ${Math.round(min)}° · máx ${Math.round(max)}°`;
    weatherTemps.title = "Temperatura actual, mínima y máxima de hoy";
    if (weatherIcon) {
      weatherIcon.className = `bi ${info.icon} fs-5 text-primary weather-icon`;
    }

    if (weatherRainWrap && weatherRain) {
      const raining = nowRain > 0;
      weatherRain.textContent = `${nowRain} mm ahora`;
      weatherRainWrap.hidden = !raining;
    }
  } catch {
    weatherLabel.textContent = "Clima no disponible";
    weatherTemps.textContent = "";
    if (weatherRainWrap) weatherRainWrap.hidden = true;
  }
}

loadWeather();
// Open-Meteo actualiza las condiciones actuales cada 15 minutos.
window.setInterval(loadWeather, 15 * 60 * 1000);

// ---------------------------------------------------------------------------
// Fecha de la cabecera
// ---------------------------------------------------------------------------
const todayLabel = document.getElementById("today-label");
if (todayLabel) {
  todayLabel.textContent = capitalize(
    new Intl.DateTimeFormat("es-ES", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(today),
  );
}

// Estado inicial de contadores
updateSummary();

// ---------------------------------------------------------------------------
// Prompt al server de OpenCode
// ---------------------------------------------------------------------------
const promptForm = document.getElementById("prompt-form");
const promptInput = document.getElementById("prompt-input");
const promptSend = document.getElementById("prompt-send");
const promptStatus = document.getElementById("prompt-status");
const promptResponse = document.getElementById("prompt-response");

const PROMPT_SESSION_KEY = "sb-prompt-session";
const PROMPT_POLL_MS = 1000;
const PROMPT_MAX_POLLS = 300;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const opencodeFetch = async (path, options = {}) => {
  const response = await fetch(`/opencode${path}`, {
    headers: { "content-type": "application/json" },
    ...options,
  });
  if (!response.ok) throw new Error(`OpenCode respondió ${response.status}`);
  return response.json();
};

const PROMPT_SKILL = "personal";
const SKILL_MAX_POLLS = 20;
const SKILL_POLL_MS = 500;
let promptSkillID = null;

// El prompt siempre invoca la skill personal; sin ella no se envía.
const getPromptSkill = async () => {
  if (promptSkillID) return promptSkillID;

  for (let poll = 0; poll < SKILL_MAX_POLLS; poll += 1) {
    const { data } = await opencodeFetch("/api/skill");
    const skill = data.find(
      (item) => item.id === PROMPT_SKILL || item.name === PROMPT_SKILL,
    );
    if (skill) {
      promptSkillID = skill.id;
      return promptSkillID;
    }
    if (poll < SKILL_MAX_POLLS - 1) await sleep(SKILL_POLL_MS);
  }
  throw new Error(`OpenCode no expone la skill ${PROMPT_SKILL}`);
};

// Reutiliza la sesión de la pestaña; si ya no existe, crea otra.
const getPromptSession = async () => {
  const saved = sessionStorage.getItem(PROMPT_SESSION_KEY);
  if (saved) {
    try {
      await opencodeFetch(`/api/session/${saved}`);
      return saved;
    } catch {
      sessionStorage.removeItem(PROMPT_SESSION_KEY);
    }
  }

  const { data } = await opencodeFetch("/api/session", {
    method: "POST",
    body: JSON.stringify({}),
  });
  sessionStorage.setItem(PROMPT_SESSION_KEY, data.id);
  return data.id;
};

const assistantText = (message) =>
  (message?.content ?? [])
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n")
    .trim();

const addPromptTurn = (role, text) => {
  if (!promptResponse) return null;
  promptResponse.hidden = false;

  const turn = document.createElement("div");
  turn.className = `prompt-turn prompt-${role}`;
  turn.textContent = text;
  promptResponse.append(turn);
  promptResponse.scrollTop = promptResponse.scrollHeight;
  return turn;
};

// Sondea los mensajes hasta que aparece el mensaje `idle` posterior al prompt.
const waitForReply = async (sessionID, since, onPartialText) => {
  for (let poll = 0; poll < PROMPT_MAX_POLLS; poll += 1) {
    await sleep(PROMPT_POLL_MS);

    const { data } = await opencodeFetch(
      `/api/session/${sessionID}/message?limit=10`,
    );
    const assistant = data.find(
      (message) => message.type === "assistant" && message.time.created >= since,
    );
    const idle = data.find(
      (message) => message.type === "idle" && message.time.created >= since,
    );

    const partial = assistantText(assistant);
    if (partial) onPartialText(partial);
    if (idle) return partial;
  }

  throw new Error("El agente no respondió a tiempo");
};

if (promptForm) {
  promptForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const text = promptInput.value.trim();
    if (!text) return;

    promptSend.disabled = true;
    promptInput.disabled = true;
    promptStatus.textContent = "Enviando…";

    addPromptTurn("user", text);
    promptInput.value = "";
    const reply = addPromptTurn("assistant", "…");

    try {
      const [sessionID, skill] = await Promise.all([
        getPromptSession(),
        getPromptSkill(),
      ]);
      const sent = await opencodeFetch(`/api/session/${sessionID}/prompt`, {
        method: "POST",
        body: JSON.stringify({ text, skills: [{ id: skill }] }),
      });

      promptStatus.textContent = "Pensando…";
      const since = sent?.data?.time?.created ?? 0;
      const answer = await waitForReply(sessionID, since, (partial) => {
        if (reply) reply.textContent = partial;
      });

      if (reply) reply.textContent = answer || "(sin texto)";
    } catch (error) {
      if (reply) reply.textContent = error.message;
      if (String(error.message).includes("404"))
        sessionStorage.removeItem(PROMPT_SESSION_KEY);
    } finally {
      promptSend.disabled = false;
      promptInput.disabled = false;
      promptStatus.textContent = "";
      promptInput.focus();
    }
  });

  promptInput?.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      promptForm.requestSubmit();
    }
  });
}
