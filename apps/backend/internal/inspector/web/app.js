import { tokenizeJavaScript } from "./prism-javascript.js";
import { formatJavaScript } from "./format-javascript.js";

const $ = (s, root = document) => root.querySelector(s);
const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const pretty = (value) => {
  if (typeof value === "string") {
    try {
      return JSON.stringify(JSON.parse(value), null, 2);
    } catch {
      return value;
    }
  }
  return JSON.stringify(value, null, 2) ?? "";
};
const json = (value) => `<pre class="raw">${esc(pretty(value))}</pre>`;
function javascriptToken(token) {
  if (typeof token === "string") return esc(token);
  if (Array.isArray(token)) return token.map(javascriptToken).join("");
  return `<span class="token ${esc(token.type)}">${javascriptToken(token.content)}</span>`;
}
const date = (value) =>
  value && !String(value).startsWith("0001-")
    ? new Date(value).toLocaleString("ru-RU", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
    : "Время не сохранено";
const shortDate = (value) =>
  value
    ? new Date(value).toLocaleString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";
const duration = (tr) =>
  tr.ended_at && tr.started_at
    ? `${Math.max(0, (new Date(tr.ended_at) - new Date(tr.started_at)) / 1000).toFixed(1)} с`
    : "выполняется";
const labels = {
  queued: "В очереди",
  no_speech: "Речь не распознана",
  unavailable: "Недоступно",
  message: "Сообщение",
  task: "Задача",
  initiative: "Инициатива",
  coding: "Кодинг",
  active: "Активна",
  closed: "Закрыта",
  running: "Не завершён",
  completed: "Завершён",
  failed: "Ошибка",
  sent: "Доставлено",
  pending: "В очереди",
  sending: "Отправляется",
  unknown: "Доставка неизвестна",
  cancelled: "Отменён",
  no_reply: "Без сообщения",
  reply_queued: "Ответ в очереди",
};
const label = (value) => labels[value] || value;
const pill = (value) =>
  `<span class="state ${esc(value)}">${esc(label(value))}</span>`;
const state = {
  sessions: [],
  next: 0,
  id: "",
  data: null,
  tab: "timeline",
  showOtherTools: false,
  busy: false,
  refreshToken: 0,
  listToken: 0,
  detailToken: 0,
  routeTrace: "",
  drawerOpener: null,
  drawerToken: 0,
  view: "sessions",
  filePrefix: "",
  files: [],
  fileNext: "",
  fileToken: 0,
  fileBusy: false,
  memoryScope: "",
  memoryTab: "entries",
  memoryEntriesScope: null,
  memoryEntriesDirty: false,
  memoryQuery: "",
  memoryKind: "",
  memories: [],
  memoryNext: 0,
  memoryToken: 0,
  memoryBusy: false,
  memoryStats: null,
  memoryStatsScope: null,
  memoryStatsToken: 0,
  memoryStatsBusy: false,
  soulBusy: false,
  soulToken: 0,
  drawerConsolidation: false,
  searchMonth: "",
  searchTab: "current",
  searchReport: null,
  searchReportMonth: null,
  searchToken: 0,
  searchBusy: false,
  toolsPeriod: "7d",
  toolsFilter: "",
  toolsReport: null,
  toolsReportPeriod: null,
  toolsToken: 0,
  toolsBusy: false,
};
const main = $("#main");
const artifactURL = (artifact) =>
  `/api/inspect/artifact?${new URLSearchParams({ conversation_id: artifact.conversation_id, id: artifact.id })}`;
async function api(path) {
  const response = await fetch("/api/inspect/" + path, { cache: "no-store" });
  if (!response.ok)
    throw new Error(
      response.status === 404
        ? "Запись или файл не найдены."
        : `Не удалось получить данные (${response.status}). Повторите обновление.`,
    );
  return response.json();
}
function announce(text) {
  $("#announce").textContent = text;
}
function sessionName(s) {
  return (
    s.conversation.title ||
    (s.conversation.private ? "Личный разговор" : "Групповой разговор")
  );
}
function setBusy(value) {
  state.busy = value;
  const anyBusy =
    value ||
    state.fileBusy ||
    state.memoryBusy ||
    state.memoryStatsBusy ||
    state.soulBusy ||
    state.searchBusy ||
    state.toolsBusy;
  $("#refresh").disabled = anyBusy;
  $("#refresh").setAttribute("aria-busy", String(anyBusy));
}
function listRender() {
  const focusedHref = $("#sessions").contains(document.activeElement)
    ? document.activeElement.getAttribute("href")
    : null;
  $("#sessions").innerHTML = state.sessions.length
    ? state.sessions
        .map(
          (s) => `
    <a class="session-link ${s.id === state.id ? "selected" : ""}" ${s.id === state.id ? 'aria-current="page"' : ""} href="#/session/${encodeURIComponent(s.id)}">
      <div class="session-line"><span class="session-title">${esc(sessionName(s))}</span><time>${esc(shortDate(s.created_at))}</time></div>
      <div class="session-preview">${esc(s.preview || s.summary || "Без текстовых сообщений")}</div>
      <div class="session-line session-meta"><span>${esc(label(s.trigger))} · ${esc(label(s.status))}</span><span>${s.message_count} зап. · ${s.tool_count} tools</span></div>
    </a>`,
        )
        .join("")
    : '<div class="list-empty">Сессий с такими условиями нет.<br>Попробуйте другой запрос или источник.</div>';
  if (focusedHref)
    [...$("#sessions").querySelectorAll("a")]
      .find((a) => a.getAttribute("href") === focusedHref)
      ?.focus({ preventScroll: true });
  $("#list-count").textContent =
    state.sessions.length + (state.next ? "+" : "");
  $("#more-sessions").classList.toggle("hidden", !state.next);
}

async function loadList(more = false, preserve = false) {
  const token = ++state.listToken;
  $("#sessions").setAttribute("aria-busy", "true");
  $("#list-error").classList.add("hidden");
  $("#more-sessions").disabled = true;
  try {
    const params = new URLSearchParams({
      q: $("#search").value,
      status: $("#status").value,
      trigger: $("#trigger").value,
      before: more ? state.next : 0,
    });
    const result = await api("sessions?" + params);
    if (token !== state.listToken) return;
    const query = JSON.stringify([
      params.get("q"),
      params.get("status"),
      params.get("trigger"),
    ]);
    const keep =
      preserve && state.listQuery === query && state.sessions.length > 50;
    if (keep) {
      const seen = new Set(result.sessions.map((s) => s.id));
      state.sessions = [
        ...result.sessions,
        ...state.sessions.filter((s) => !seen.has(s.id)),
      ];
    } else {
      state.sessions = more
        ? [...state.sessions, ...result.sessions]
        : result.sessions;
      state.next = result.next_before;
    }
    state.listQuery = query;
    listRender();
  } catch (error) {
    if (token === state.listToken) {
      $("#list-error").textContent = error.message;
      $("#list-error").classList.remove("hidden");
    }
  } finally {
    if (token === state.listToken) {
      $("#sessions").setAttribute("aria-busy", "false");
      $("#more-sessions").disabled = false;
    }
  }
}
const tabs = [
  ["timeline", "Хронология"],
  ["models", "Модель"],
  ["audio", "Аудио"],
  ["delivery", "Доставка"],
  ["turns", "Запуски"],
  ["artifacts", "Артефакты"],
];
function tabCount(name, d) {
  return {
    timeline: d.session.message_count,
    models: d.traces.filter((t) => t.kind === "model" || t.kind === "analysis")
      .length,
    audio: (d.audio || []).length,
    delivery: d.outgoing.length,
    turns: d.turns.length,
    artifacts: d.artifacts.length,
  }[name];
}
function assistantTraceKey(row) {
  return row.message.parent_tool_call_id
    ? row.key.replace(/\/codemode\/[^/]+\/[^/]+(\/assistant\/\d+)$/, "$1")
    : row.key;
}
function traceForMessage(row) {
  const key = assistantTraceKey(row);
  const matches = (t) =>
    t.kind === "model" && key === `${t.turn_id}/assistant/${t.step}`;
  return (
    state.data.traces.findLast((t) => matches(t) && t.status === "completed") ||
    state.data.traces.findLast(matches)
  );
}

const timeOnly = (value) =>
  value && !String(value).startsWith("0001-")
    ? new Date(value).toLocaleTimeString("ru-RU", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
    : "—";
const excerpt = (text, limit = 100) =>
  String(text ?? "")
    .replace(/\s+/g, " ")
    .slice(0, limit);
const traceButton = (id, text = "Контекст") =>
  `<button class="link-button" data-trace="${esc(id)}" title="${esc(text)} · Enter" aria-keyshortcuts="Enter">${esc(text)}</button>`;
const recordButton = (id, text = "JSON") =>
  `<button class="link-button" data-record="${esc(id)}" title="Исходная запись · Enter" aria-keyshortcuts="Enter">${esc(text)}</button>`;
function messageText(text, key) {
  if (text.length < 1200) return `<div class="prose">${esc(text)}</div>`;
  return `<details class="long-text" data-open-key="text-${esc(key)}"><summary><span class="prose text-preview">${esc(text)}</span><span class="when-closed">Развернуть ${text.length.toLocaleString("ru-RU")} символов</span><span class="when-open">Свернуть</span></summary><div class="prose">${esc(text)}</div></details>`;
}

function speechForMessage(row) {
  return row.message.role === "user" && row.message.source_message_id
    ? (state.data.audio || []).filter((r) => r.incoming_id === row.message.source_message_id)
    : [];
}
function sourcePlayer(r, prefix) {
  const artifact = state.data.artifacts.find((a) => a.id === r.artifact_id);
  if (!artifact) return '<p class="muted">Исходный файл недоступен.</p>';
  return `<audio id="${prefix}-${esc(r.artifact_id)}" controls preload="none" aria-label="Исходное аудио" aria-keyshortcuts="Space" title="Воспроизведение и пауза · Space при фокусе на плеере" src="${esc(artifactURL(artifact))}"></audio><a class="audio-original" href="${esc(artifactURL(artifact))}" target="_blank" rel="noopener noreferrer" title="Открыть исходное аудио · Enter" aria-keyshortcuts="Enter">Оригинал</a>`;
}
function speechNotice(r) {
  return {
    queued: "Ожидает распознавания",
    running: "Распознавание ещё не завершено",
    no_speech: "Речь не распознана",
    failed: "Не удалось получить расшифровку",
    cancelled: "Распознавание отменено",
    unavailable: "Распознавание недоступно",
  }[r.status] || "Расшифровка не сохранена";
}
function voiceMessageRow(row, results) {
  const first = results[0], m = row?.message;
  const source = results.find((r) => r.original_text !== undefined && r.original_text !== null);
  const timestamp = first.received_at || row?.recorded_at || first.queued_at;
  const caption = source?.original_text;
  const key = row ? `event-${row.seq}` : `event-voice-${esc(first.incoming_id)}`;
  return `<article class="event voice-message" id="${key}" data-incoming="${esc(first.incoming_id)}"><div class="event-meta"><time title="${first.received_at ? "Получено в Telegram: " : "Сохранено: "}${esc(date(timestamp))}">${esc(timeOnly(timestamp))}</time><span class="role role-user">USER ${row ? `<span class="seq">#${row.seq}</span>` : ""}</span></div><div class="event-content"><div class="event-line"><span class="event-name">${esc(m?.author_name || first.author_name || "Пользователь")}</span><span class="voice-badge">Голосовое сообщение</span>${row ? `<span class="row-actions">${recordButton(row.seq)}</span>` : ""}</div>${caption ? messageText(caption, `caption-${first.incoming_id}`) : ""}${results.map((r) => `<div class="voice-attachment">${sourcePlayer(r, "voice-player")}<div class="voice-caption"><span class="muted">${r.duration_seconds ? `${esc(r.duration_seconds.toFixed(1))} с · ` : ""}Автоматическая расшифровка</span>${r.text ? messageText(r.text, `voice-${r.artifact_id}`) : `<p class="muted">${esc(speechNotice(r))}</p>`}</div></div>`).join("")}${!source && m?.content ? `<details class="voice-context" data-open-key="voice-context-${esc(first.incoming_id)}"><summary title="Сохранённый текст сообщения · Enter" aria-keyshortcuts="Enter Space">Сохранённый текст сообщения</summary>${messageText(m.content, `saved-voice-${first.incoming_id}`)}</details>` : ""}</div></article>`;
}
function speechRow(r, orphanTrace = null) {
  const attempts = orphanTrace ? [orphanTrace] : state.data.traces.filter((t) => t.kind === "transcription" && t.call_id === r.artifact_id);
  const timestamp = r.started_at && !r.started_at.startsWith("0001-") ? r.started_at : r.queued_at;
  const elapsed = r.ended_at && timestamp && !r.ended_at.startsWith("0001-") ? duration({ started_at: timestamp, ended_at: r.ended_at }) : "";
  const info = [r.model, r.cached ? "Из кэша · нового вызова STT не было" : elapsed].filter(Boolean).join(" · ");
  return `<details class="tool-event speech-event" data-open-key="speech-${esc(orphanTrace?.id || r.artifact_id)}"><summary title="Распознавание речи · Enter" aria-keyshortcuts="Enter Space"><span class="event-meta"><time title="${esc(date(timestamp))}">${esc(timeOnly(timestamp))}</time><span class="role role-speech">STT</span></span><span class="tool-summary"><span class="tool-name">Распознавание речи</span><span class="argument-preview">${esc(info)}</span><span class="tool-state">${pill(r.status)}</span><span class="expand-mark" aria-hidden="true">▸</span></span></summary><div class="tool-expanded speech-expanded"><div class="tool-payloads"><section><h4>Результат</h4>${r.text ? messageText(r.text, `speech-${r.artifact_id}`) : `<p class="muted">${esc(speechNotice(r))}</p>`}${r.error_code ? `<p class="error">${esc(r.error_code)}</p>` : ""}${orphanTrace ? '<p class="muted">Результат вложения не сохранён; доступна трасса попытки.</p>' : ""}</section><section><h4>Обработка</h4><p class="muted">${esc(r.model || "Модель не сохранена")}</p>${r.cached ? '<p class="muted">Использована сохранённая расшифровка. Время ниже относится к исходному распознаванию.</p>' : ""}${r.decode_ms !== undefined ? `<p>Декодирование: ${esc(r.decode_ms)} мс</p>` : ""}${r.inference_ms !== undefined ? `<p>STT: ${esc(r.inference_ms)} мс</p>` : ""}${r.duration_seconds ? `<p>Запись: ${esc(r.duration_seconds.toFixed(1))} с</p>` : ""}</section></div><div class="tool-footer"><span class="mono muted">${esc(r.artifact_id)}</span><span class="row-actions">${!orphanTrace ? recordButton(`audio:${r.artifact_id}`, "Данные распознавания") : ""}${attempts.map((t) => traceButton(t.id, `Попытка ${t.attempt} · ${label(t.status)}`)).join("")}</span></div></div></details>`;
}
function messageRow(row) {
  const speech = speechForMessage(row);
  if (speech.length) return voiceMessageRow(row, speech);
  const m = row.message,
    trace = traceForMessage(row);
  const role = m.role === "user" ? "USER" : m.role === "tool" ? "RESULT" : "AI";
  const name =
    m.author_name ||
    (m.role === "user"
      ? "Пользователь"
      : m.role === "tool"
        ? "Результат без связанного вызова"
        : "Модель");
  return `<article class="event${m.role === "tool" ? " other-tool" : ""}" id="event-${row.seq}"><div class="event-meta"><time title="${esc(date(row.recorded_at))}">${esc(timeOnly(row.recorded_at))}</time><span class="role role-${esc(m.role)}">${role} <span class="seq">#${row.seq}</span></span></div><div class="event-content"><div class="event-line"><span class="event-name">${esc(name)}</span><span class="row-actions">${trace ? traceButton(trace.id) : ""}${recordButton(row.seq)}</span></div>${m.content ? messageText(m.role === "tool" ? pretty(m.content) : m.content, row.seq) : ""}${m.reasoning ? `<details class="reasoning" data-open-key="reasoning-${row.seq}"><summary>Reasoning · ${m.reasoning.length.toLocaleString("ru-RU")} символов</summary><div class="prose">${esc(m.reasoning)}</div></details>` : ""}${m.images?.length ? `<span class="muted">Изображения: ${m.images.length}</span>` : ""}${!m.content && !m.reasoning && !m.images?.length ? '<span class="muted">Завершение без текста</span>' : ""}</div></article>`;
}
function toolRow(row, call) {
  const source =
    call.name === "codemode" && typeof call.arguments?.code === "string"
      ? call.arguments.code
      : null;
  const argumentPreview = source === null
    ? JSON.stringify(call.arguments)
    : source.trimStart();
  const argumentsMarkup = source === null
    ? `<h4>Аргументы</h4>${json(call.arguments)}`
    : `<h4>JavaScript</h4><pre id="source-${row.seq}-${esc(call.id)}" class="raw code-source" tabindex="0" aria-label="Код JavaScript"><code class="language-javascript">${esc(source)}</code></pre>`;
  const key = assistantTraceKey(row).match(/^(.*)\/assistant\/(\d+)$/);
  const result = state.data.messages.find(
    (r) => r.key === row.key.replace("/assistant/", "/tool/") + "/" + call.id,
  );
  const attempts = state.data.traces.filter(
    (t) =>
      t.kind === "tool" &&
      t.call_id === call.id &&
      key &&
      t.turn_id === key[1] &&
      t.step === Number(key[2]),
  );
  let status = result ? "completed" : attempts.at(-1)?.status || "pending";
  if (result) {
    try {
      if (JSON.parse(result.message.content)?.error) status = "failed";
    } catch {}
  }
  const model = traceForMessage(row);
  return `<details class="tool-event tool-call${call.name === "codemode" ? "" : " other-tool"}" id="event-call-${row.seq}-${esc(call.id)}" data-open-key="call-${row.seq}-${esc(call.id)}"><summary><span class="event-meta"><time title="${esc(date(row.recorded_at))}">${esc(timeOnly(row.recorded_at))}</time><span class="role role-tool">TOOL <span class="seq">#${row.seq}</span></span></span><span class="tool-summary"><span class="tool-name">${esc(call.name)}</span><span class="argument-preview">${esc(excerpt(argumentPreview, 150))}</span><span class="tool-state">${result ? pill(status) : '<span class="muted">Нет результата</span>'}</span><span class="expand-mark" aria-hidden="true">▸</span></span></summary><div class="tool-expanded"><div class="tool-payloads${source === null ? "" : " codemode-payloads"}"><section>${argumentsMarkup}</section><section><h4>Результат ${result ? `<span class="muted">#${result.seq}</span>` : ""}</h4>${result ? json(result.message.content) : '<p class="muted">Результата нет в загруженной истории.</p>'}</section></div><div class="tool-footer"><span class="mono muted" title="${esc(call.id)}">${esc(call.id)}</span><span class="row-actions">${model ? traceButton(model.id) : ""}${recordButton(row.seq, "Запись вызова")}${result ? recordButton(result.seq, "Запись результата") : ""}${attempts.map((t) => traceButton(t.id, `Попытка ${t.attempt} · ${duration(t)}`)).join("")}</span></div></div></details>`;
}
function timeline(d) {
  const paired = new Set();
  for (const row of d.messages)
    for (const call of row.message.tool_calls || []) {
      const result = d.messages.find(
        (r) =>
          r.key === row.key.replace("/assistant/", "/tool/") + "/" + call.id,
      );
      if (result) paired.add(result.seq);
    }
  const represented = new Set();
  const events = d.messages
    .map((row) => {
      if (paired.has(row.seq)) return "";
      const calls = row.message.tool_calls || [];
      const speech = speechForMessage(row);
      speech.forEach((r) => represented.add(r.artifact_id));
      return (
        (row.message.content ||
        row.message.reasoning ||
        row.message.images?.length ||
        !calls.length
          ? messageRow(row)
          : "") + speech.map((r) => speechRow(r)).join("") + calls.map((call) => toolRow(row, call)).join("")
      );
    })
    .join("");
  const pending = new Map();
  for (const r of d.audio || []) {
    if (represented.has(r.artifact_id)) continue;
    const group = pending.get(r.incoming_id) || [];
    group.push(r);pending.set(r.incoming_id, group);
  }
  const pendingEvents = [...pending.values()].map((group) => voiceMessageRow(null, group) + group.map((r) => speechRow(r)).join("")).join("");
  const orphanSpeech = d.traces.filter((t) => t.kind === "transcription" && !(d.audio || []).some((r) => r.artifact_id === t.call_id)).map((t) => speechRow({ artifact_id: t.call_id, model: t.name, status: t.status, started_at: t.started_at, ended_at: t.ended_at }, t)).join("");
  const unfinished = d.traces.filter((t) => t.status === "running" && t.kind !== "transcription");
  const failures = d.traces.filter(
    (t) =>
      t.kind === "tool" &&
      t.status === "failed" &&
      !d.messages.some((m) => m.message.tool_call_id === t.call_id),
  );
  const filter = `<label class="timeline-filter">
    <input id="show-other-tools" type="checkbox" aria-keyshortcuts="Space Alt+T"${state.showOtherTools ? " checked" : ""}>
    <span>Показывать другие вызовы инструментов</span>
    <kbd aria-hidden="true">${navigator.platform?.includes("Mac") ? "⌥ T" : "Alt T"}</kbd>
  </label>`;
  return `${filter}${unfinished.map((t) => `<div class="activity-line${t.kind === "tool" && t.name !== "codemode" ? " other-tool" : ""}">Нет сохранённого завершения: <strong>${esc(t.name || "модель")}</strong> · ${esc(date(t.started_at))} ${traceButton(t.id, "Подробности")}</div>`).join("")}<div class="timeline">${events + pendingEvents + orphanSpeech}${failures.map((t) => `<div class="error${t.name === "codemode" ? "" : " other-tool"}">${esc(t.name)}: ${esc(t.error)} ${traceButton(t.id, `Попытка ${t.attempt}`)}</div>`).join("")}<div id="timeline-empty" class="empty-panel hidden">Сообщений пока нет.</div><div id="filtered-tools-empty" class="empty-panel hidden">Другие вызовы инструментов скрыты.</div></div>${d.next_after ? `<div class="pagination"><span>${d.messages.length} из ${d.session.message_count} записей</span><button id="more-messages" class="button">Загрузить следующие события</button></div>` : ""}`;
}
function updateToolVisibility() {
  const panel = $("#panel");
  const hide = !state.showOtherTools;
  if (hide && document.activeElement.closest(".other-tool"))
    $("#show-other-tools").focus({ preventScroll: true });
  panel.classList.toggle("hide-other-tools", hide);
  const entries = [...panel.querySelectorAll(".timeline > :not(.empty-panel), .activity-line")];
  const filteredOnly = hide && entries.length > 0 &&
    entries.every((entry) => entry.classList.contains("other-tool"));
  $("#timeline-empty").classList.toggle("hidden", entries.length > 0);
  $("#filtered-tools-empty").classList.toggle("hidden", !filteredOnly);
}
function models(d) {
  const rows = d.traces.filter(
    (t) => t.kind === "model" || t.kind === "analysis",
  );
  if (!rows.length)
    return '<div class="empty-panel">Вызовов модели пока нет.</div>';
  return `<div class="table-scroll"><table class="data-table"><thead><tr><th>Шаг</th><th>Модель</th><th>Начало</th><th>Время</th><th>Попытка</th><th>Состояние</th><th></th></tr></thead><tbody>${rows.map((t) => `<tr><td class="mono">${t.step + 1}</td><td><span title="${esc(t.turn_id)}">${esc(t.historical ? "Не сохранена" : t.name || "Модель")}${t.kind === "analysis" ? " · анализ" : ""}</span></td><td class="nowrap muted">${t.historical ? "—" : esc(shortDate(t.started_at))}</td><td class="mono nowrap">${t.historical ? "—" : esc(duration(t))}</td><td class="mono">${t.historical ? "—" : t.attempt}</td><td>${pill(t.status)}</td><td>${traceButton(t.id, t.historical ? "Ответ" : "Контекст")}</td></tr>`).join("")}</tbody></table></div>`;
}
function deliveries(d) {
  if (!d.outgoing.length)
    return '<div class="empty-panel">Сообщения не отправлялись.</div>';
  return `<div class="delivery-list">${d.outgoing.map((o) => `<article class="event"><div class="event-meta"><time title="${esc(date(o.enqueued_at))}">${esc(timeOnly(o.enqueued_at))}</time><span class="role">TELEGRAM</span></div><div class="event-content"><div class="event-line"><strong>${esc(o.conversation.title || o.conversation.id)}</strong><span>${pill(o.state)} <span class="muted">· ${o.attempts} попыток</span></span>${recordButton("outgoing:" + o.id)}</div>${messageText(o.text, o.id)}</div></article>`).join("")}</div>`;
}
function turns(d) {
  return `<div class="runs">${d.turns.map((t, i) => `<details class="run-row" data-open-key="turn-${i}"><summary><span>Запуск ${i + 1}</span><time class="muted" title="${esc(date(t.Input?.StartedAt))}">${esc(timeOnly(t.Input?.StartedAt))}</time>${pill(t.Stats?.FinishReason || "completed")}<span class="run-numbers">${t.Stats?.ModelCalls || 0} LLM · ${t.Stats?.ToolCalls || 0} tools · ${t.Stats?.ToolErrors || 0} ошибок</span><span class="mono">${((t.Stats?.InputTokens || 0) + (t.Stats?.OutputTokens || 0)).toLocaleString("ru-RU")} ток.</span></summary><div class="run-body"><div class="event-line"><span class="mono muted">${esc(t.Input?.Key)}</span>${recordButton("turn:" + i)}</div><p class="muted">Токены: ${t.Stats?.InputTokens || 0} вход / ${t.Stats?.OutputTokens || 0} выход. Отправка: ${t.Sent ? "запрошена" : "не запрошена"}.</p>${t.LastText ? `<h4>Финальный текст модели</h4>${messageText(t.LastText, "turn-" + i)}` : ""}</div></details>`).join("")}${!d.turns.length ? '<div class="empty-panel">Завершённых запусков пока нет.</div>' : ""}${d.analysis || d.session.summary ? `<details class="analysis-row" data-open-key="analysis"><summary>Анализ сессии <span class="muted">${d.session.analyzed ? "завершён" : "не завершён"}</span></summary><div class="run-body">${d.session.summary ? `<div class="prose">${esc(d.session.summary)}</div>` : ""}${d.analysis ? `<p>${recordButton("analysis", "Данные анализа и кандидаты в память")}</p>` : ""}</div></details>` : ""}</div>`;
}
function artifacts(d) {
  if (!d.artifacts.length)
    return '<div class="empty-panel">Артефактов нет.</div>';
  return `<ul class="file-list">${d.artifacts.map((a) => `<li><a href="${esc(artifactURL(a))}" target="_blank" rel="noopener noreferrer">${["image/png", "image/jpeg", "image/webp"].includes(a.mime) ? `<img src="${esc(artifactURL(a))}" alt="" loading="lazy">` : '<span class="file-icon">FILE</span>'}<span class="file-name">${esc(a.name)}<span class="mono muted">${esc(a.id)}</span></span><span class="muted">${esc(a.mime)}</span></a></li>`).join("")}</ul>`;
}

function audio(d) {
  if (!d.audio?.length)
    return '<div class="empty-panel">Голосовых сообщений пока нет.</div>';
  return `<div class="runs">${d.audio.map((r) => {
    const artifact = d.artifacts.find((a) => a.id === r.artifact_id);
    const traces = d.traces.filter((t) => t.kind === "transcription" && t.call_id === r.artifact_id);
    const author = d.messages.find((m) => m.message.source_message_id === r.incoming_id)?.message;
    const wait = r.started_at && !r.started_at.startsWith("0001-") ? Math.max(0, (new Date(r.started_at) - new Date(r.queued_at)) / 1000).toFixed(1) : null;
    return `<article class="audio-result"><div class="event-line"><strong>${esc(artifact?.name || "Аудио")}</strong>${pill(r.status)}${r.cached ? '<span class="muted">Из кэша · нового вызова STT не было</span>' : ""}</div><p class="muted">${esc(r.author_name || author?.author_name || r.incoming_id)} · ${esc(r.model)} · ${esc(date(r.queued_at))}</p>${artifact ? `<audio controls preload="none" aria-label="Исходное аудио" aria-keyshortcuts="Space" title="Воспроизведение и пауза · Space при фокусе на плеере" src="${esc(artifactURL(artifact))}"></audio><p><a href="${esc(artifactURL(artifact))}" target="_blank" rel="noopener noreferrer">Открыть исходное аудио</a></p>` : '<p class="muted">Исходный файл недоступен.</p>'}<p class="muted">${wait !== null ? `Ожидание: ${wait} с · ` : ""}${r.duration_seconds ? `Запись: ${r.duration_seconds.toFixed(1)} с · ` : ""}${r.ended_at && r.started_at && !r.started_at.startsWith("0001-") ? `Обработка: ${esc(duration(r))} · ` : ""}${r.cached ? "Время исходного распознавания: " : ""}Декодирование: ${r.decode_ms || 0} мс · STT: ${r.inference_ms || 0} мс</p>${r.text ? `<div class="prose">${esc(r.text)}</div>` : ""}${r.error_code ? `<p class="error">${esc(r.error_code)}</p>` : ""}${traces.map((t) => `<p>${traceButton(t.id, `Попытка ${t.attempt}`)} · ${esc(label(t.status))} · ${esc(duration(t))}</p>`).join("")}</article>`;
  }).join("")}</div>`;
}

function render() {
  const d = state.data;
  if (!d) return;
  const openKeys = [
    ...main.querySelectorAll("details[open][data-open-key]"),
  ].map((x) => x.dataset.openKey);
  const active = main.contains(document.activeElement)
    ? document.activeElement
    : null;
  const focused = active
    ? {
        id: active.id,
        trace: active.dataset.trace,
        record: active.dataset.record,
      }
    : null;
  const s = d.session;
  const tokens = d.turns.reduce(
    (n, t) => n + (t.Stats?.InputTokens || 0) + (t.Stats?.OutputTokens || 0),
    0,
  );
  main.innerHTML = `<div class="session-toolbar"><div id="detail-error" role="alert" class="error hidden"></div><div class="session-heading"><a class="back-link" href="#/">← Сессии</a><h2>${esc(sessionName(s))}</h2>${pill(s.status)}<span class="heading-source">${esc(label(s.trigger))} · ${esc(shortDate(s.created_at))}</span></div><div class="session-meta-line"><span class="mono" title="ID сессии">${esc(s.id)}</span><span>${esc(s.conversation_id)}</span><span>${s.tool_count} tools · ${tokens.toLocaleString("ru-RU")} ток.</span></div><nav class="tabs" role="tablist" aria-label="Разделы сессии">${tabs.map(([key, title]) => `<button class="tab" id="tab-${key}" role="tab" data-tab="${key}" aria-controls="panel" aria-selected="${state.tab === key}" tabindex="${state.tab === key ? 0 : -1}">${title} <small>${tabCount(key, d)}</small></button>`).join("")}</nav></div>${d.traces.some((t) => t.historical) ? '<div class="history-note">В старых записях контекст и время отдельных вызовов не сохранены.</div>' : ""}<section id="panel" role="tabpanel" aria-labelledby="tab-${state.tab}">${{ timeline, models, audio, delivery: deliveries, turns, artifacts }[state.tab](d)}</section>`;
  for (const el of main.querySelectorAll("details[data-open-key]")) {
    if (openKeys.includes(el.dataset.openKey)) el.open = true;
    const summary = el.querySelector(":scope > summary");
    if (summary && !summary.id) summary.id = "disclosure-" + el.dataset.openKey;
  }
  if (state.tab === "timeline") updateToolVisibility();
  if (focused) {
    const el = focused.id
      ? document.getElementById(focused.id)
      : [...main.querySelectorAll("[data-trace],[data-record]")].find((x) =>
          focused.trace
            ? x.dataset.trace === focused.trace
            : x.dataset.record === focused.record,
        );
    el?.focus({ preventScroll: true });
  }
  document.title = `${sessionName(s)} · ${label(s.trigger)} · Inspector`;
}

async function loadDetail(id, append = false) {
  const token = ++state.detailToken;
  const old = state.data?.session.id === id ? state.data : null;
  try {
    const after = append && old?.messages.length ? old.messages.at(-1).seq : 0;
    const data = await api(`sessions/${encodeURIComponent(id)}?after=${after}`);
    if (
      token !== state.detailToken ||
      id !== state.id ||
      state.view !== "sessions"
    )
      return;
    if (append && old) {
      const seen = new Set(old.messages.map((x) => x.seq));
      data.messages = [
        ...old.messages,
        ...data.messages.filter((x) => !seen.has(x.seq)),
      ];
    }
    state.data = data;
    render();
    if (state.routeTrace && $("#drawer").classList.contains("hidden"))
      openTrace(state.routeTrace);
  } catch (error) {
    if (token !== state.detailToken || id !== state.id) return;
    const box = $("#detail-error");
    if (box) {
      box.textContent = error.message;
      box.classList.remove("hidden");
    } else
      main.innerHTML = `<a class="back-link" href="#/">← Все сессии</a><div class="error" role="alert">${esc(error.message)}</div><p>Нажмите «Обновить», чтобы повторить загрузку.</p>`;
  } finally {
    if (token === state.detailToken && $("#more-messages"))
      $("#more-messages").disabled = false;
  }
}
async function refresh() {
  if (
    state.busy ||
    state.fileBusy ||
    state.memoryBusy ||
    state.memoryStatsBusy ||
    state.soulBusy ||
    state.searchBusy ||
    !$("#drawer").classList.contains("hidden")
  )
    return;
  const token = ++state.refreshToken;
  setBusy(true);
  try {
    let refreshed = true;
    if (state.view === "memory") {
      if (state.memoryTab === "analytics") {
        state.memoryEntriesDirty = true;
        await Promise.all([loadMemoryStats(true), loadSoul()]);
      } else {
        ++state.memoryStatsToken;
        state.memoryStatsBusy = false;
        state.memoryStats = null;
        state.memoryStatsScope = null;
        await Promise.all([loadMemory(), loadSoul()]);
      }
    } else if (state.view === "files") await loadFiles();
    else if (state.view === "search") await loadSearchLimits();
    else if (state.view === "tools") refreshed = await loadToolsStats();
    else
      await Promise.all([
        loadList(false, true),
        state.id ? loadDetail(state.id, true) : Promise.resolve(),
      ]);
    if (refreshed && token === state.refreshToken) announce("Данные обновлены");
  } finally {
    if (token === state.refreshToken) setBusy(false);
  }
}
function route() {
  const view = /^#\/memory(?:\?|$)/.test(location.hash)
    ? "memory"
    : /^#\/search(?:\?|$)/.test(location.hash)
      ? "search"
      : /^#\/tools(?:\?|$)/.test(location.hash)
        ? "tools"
        : location.hash === "#/files" ? "files" : "sessions";
  const changedView = view !== state.view;
  state.view = view;
  document.body.classList.toggle("has-files", view === "files");
  document.body.classList.toggle("has-memory", view === "memory");
  document.body.classList.toggle("has-search", view === "search");
  document.body.classList.toggle("has-tools", view === "tools");
  if (changedView) {
    clearTimeout(fileDebounce);
    clearTimeout(memoryDebounce);
    ++state.refreshToken;
    ++state.fileToken;
    ++state.memoryToken;
    ++state.memoryStatsToken;
    ++state.soulToken;
    ++state.searchToken;
    ++state.toolsToken;
    state.fileBusy = state.memoryBusy = state.memoryStatsBusy = state.soulBusy = state.searchBusy = state.toolsBusy = false;
    setBusy(false);
  }
  for (const name of ["sessions", "memory", "files", "search", "tools"]) {
    const link = $("#nav-" + name);
    if (view === name) {
      link.setAttribute("aria-current", "page");
      link.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    } else link.removeAttribute("aria-current");
  }
  if (view === "tools") {
    ++state.detailToken;
    ++state.refreshToken;
    ++state.toolsToken;
    state.toolsBusy = false;
    setBusy(false);
    closeDrawer(false);
    state.routeTrace = "";
    const params = new URLSearchParams(location.hash.split("?")[1] || "");
    const periodParam = params.get("period") || "";
    state.toolsPeriod = toolsPeriods.includes(periodParam) ? periodParam : "7d";
    toolsShell();
    loadToolsStats();
    return;
  }
  if (view === "search") {
    ++state.detailToken;
    ++state.refreshToken;
    ++state.searchToken;
    state.searchBusy = false;
    setBusy(false);
    closeDrawer(false);
    state.routeTrace = "";
    const params = new URLSearchParams(location.hash.split("?")[1] || "");
    const monthParam = params.get("month") || "";
    state.searchMonth = monthParam;
    state.searchTab = monthParam ? "previous" : "current";
    searchShell();
    loadSearchLimits();
    return;
  }
  if (view === "memory") {
    clearTimeout(memoryDebounce);
    ++state.detailToken;
    ++state.refreshToken;
    ++state.memoryToken;
    ++state.memoryStatsToken;
    state.memoryBusy = state.memoryStatsBusy = false;
    setBusy(false);
    closeDrawer(false);
    state.routeTrace = "";
    const params = new URLSearchParams(location.hash.split("?")[1] || "");
    const requested = params.get("conversation_id");
    if (requested && !isCodingScope(requested)) state.memoryScope = requested;
    else if (isCodingScope(requested) || isCodingScope(state.memoryScope)) state.memoryScope = "";
    else if (!state.memoryScope) {
      const sessionScope = state.data?.session.conversation_id || "";
      if (sessionScope && !isCodingScope(sessionScope)) state.memoryScope = sessionScope;
    }
    state.memoryTab = params.get("tab") === "analytics" ? "analytics" : "entries";
    memoryShell();
    loadSoul();
    if (state.memoryTab === "analytics") loadMemoryStats(true);
    else loadMemory();
    return;
  }
  if (view === "files") {
    ++state.detailToken;
    closeDrawer(false);
    state.routeTrace = "";
    fileShell();
    loadFiles();
    return;
  }
  let match = location.hash.match(/^#\/session\/([^?]+)(?:\?(.*))?$/);
  let id = "";
  const trace = match ? new URLSearchParams(match[2] || "").get("trace") || "" : "";
  if (match) {
    try {
      id = decodeURIComponent(match[1]);
    } catch {}
  }
  if (id === state.id && !changedView) {
    if (trace !== state.routeTrace) {
      closeDrawer(false);
      state.routeTrace = trace;
      if (trace && state.data) openTrace(trace);
    }
    return;
  }
  state.id = id;
  state.data = null;
  state.tab = "timeline";
  closeDrawer(false);
  state.routeTrace = trace;
  document.body.classList.toggle("has-session", !!id);
  listRender();
  if (id) {
    main.innerHTML =
      '<div class="loading-line" role="status">Загружаем историю сессии…</div>';
    main.scrollTop = 0;
    loadDetail(id);
  } else {
    main.innerHTML =
      '<div class="empty-panel">Выберите сессию в списке. <kbd>⌘K / Ctrl+K</kbd> — поиск.</div>';
    document.title = "Сессии · OpenAlbert Inspector";
  }
}

const memoryKinds = {
  profile: "Профиль",
  preference: "Предпочтение",
  fact: "Факт",
  episode: "Эпизод",
  hypothesis: "Предположение",
};
const memoryTabs = ["entries", "analytics"];
const triggerOrder = ["message", "task", "initiative", "coding", "unknown"];
const triggerLabels = {
  message: "Сообщение",
  task: "Задача",
  initiative: "Инициатива",
  coding: "Кодинг",
  unknown: "Неизвестно",
};
const triggerShort = {
  message: "С",
  task: "З",
  initiative: "И",
  coding: "К",
  unknown: "?",
};
const isMac = navigator.platform?.includes("Mac");

function memoryHash(scope = state.memoryScope, tab = state.memoryTab) {
  const params = new URLSearchParams();
  if (scope) params.set("conversation_id", scope);
  if (tab === "analytics") params.set("tab", "analytics");
  const qs = params.toString();
  return qs ? "#/memory?" + qs : "#/memory";
}

function syncMemoryTabUI() {
  if (state.view !== "memory") return;
  const isEntries = state.memoryTab === "entries";
  const entriesTab = $("#memory-tab-entries");
  const analyticsTab = $("#memory-tab-analytics");
  if (!entriesTab || !analyticsTab) return;
  entriesTab.setAttribute("aria-selected", String(isEntries));
  entriesTab.tabIndex = isEntries ? 0 : -1;
  analyticsTab.setAttribute("aria-selected", String(!isEntries));
  analyticsTab.tabIndex = isEntries ? -1 : 0;
  $("#memory-panel-entries").classList.toggle("hidden", !isEntries);
  $("#memory-panel-analytics").classList.toggle("hidden", isEntries);
  for (const el of main.querySelectorAll(".memory-entries-only")) {
    el.classList.toggle("hidden", !isEntries);
  }
  $(".memory-filters")?.classList.toggle("analytics-mode", !isEntries);
  const subtitle = $("#memory-subtitle");
  if (subtitle) {
    subtitle.textContent = isEntries
      ? "Текущие записи · сначала обновлённые"
      : "Рост памяти, бюджет USER.md и источники";
  }
  document.title = isEntries
    ? "Память · OpenAlbert Inspector"
    : "Аналитика памяти · OpenAlbert Inspector";
}

function resetMemoryEntriesView() {
  state.memories = [];
  state.memoryNext = 0;
  const list = $("#memory-list");
  if (list) {
    list.setAttribute("aria-busy", "true");
    list.innerHTML = '<div class="loading-line" role="status">Загружаем память…</div>';
  }
  if ($("#memory-count")) $("#memory-count").textContent = "";
  if ($("#memory-tab-entries-count")) $("#memory-tab-entries-count").textContent = "";
  $("#more-memory")?.classList.add("hidden");
  $("#memory-profile")?.classList.add("hidden");
  if ($("#memory-profile pre")) $("#memory-profile pre").textContent = "";
  const group = $("#memory-group");
  if (group && group.dataset.scope !== state.memoryScope) {
    group.classList.add("hidden");
    if ($("#memory-group pre")) $("#memory-group pre").textContent = "";
    $("#group-error")?.classList.add("hidden");
  }
  const consolidations = $("#memory-consolidations");
  if (consolidations && consolidations.dataset.scope !== state.memoryScope) {
    consolidations.classList.add("hidden");
    if ($("#consolidations-content")) $("#consolidations-content").innerHTML = "";
    $("#consolidations-error")?.classList.add("hidden");
  }
  $("#memory-error")?.classList.add("hidden");
}

function setMemoryTab(tab, { focusTab = false, forceReload = false } = {}) {
  if (state.view !== "memory" || !memoryTabs.includes(tab)) return;
  const changed = state.memoryTab !== tab;
  state.memoryTab = tab;
  history.replaceState(null, "", memoryHash(state.memoryScope, state.memoryTab));
  const needsEntriesReload =
    tab === "entries" &&
    (forceReload ||
      state.memoryEntriesDirty ||
      state.memoryEntriesScope !== state.memoryScope);
  if (needsEntriesReload) resetMemoryEntriesView();
  syncMemoryTabUI();
  if (focusTab) $(`#memory-tab-${tab}`)?.focus();
  if (tab === "analytics") {
    if (forceReload || state.memoryStatsScope !== state.memoryScope || !state.memoryStats) {
      loadMemoryStats(false);
    }
  } else if (needsEntriesReload) {
    loadMemory();
  }
  if (changed) {
    announce(tab === "analytics" ? "Открыта вкладка «Аналитика»" : "Открыта вкладка «Записи»");
  }
}

function isCodingScope(id) {
  return String(id || "").startsWith("coding:");
}

function isPersonalConversation(c) {
  return String(c?.id || "").startsWith("personal:") || !!c?.private;
}

function isKnownEmptyMemoryConversation(c) {
  return typeof c?.memory_count === "number" && c.memory_count === 0 && !c.has_profile;
}

function sortMemoryConversations(conversations) {
  return [...(conversations || [])]
    .filter((c) => c?.id && !isCodingScope(c.id))
    .sort((a, b) => {
      const aPersonal = isPersonalConversation(a);
      const bPersonal = isPersonalConversation(b);
      if (aPersonal !== bPersonal) return aPersonal ? -1 : 1;
      const aEmpty = isKnownEmptyMemoryConversation(a);
      const bEmpty = isKnownEmptyMemoryConversation(b);
      if (aEmpty !== bEmpty) return aEmpty ? 1 : -1;
      const aHasCount = typeof a.memory_count === "number";
      const bHasCount = typeof b.memory_count === "number";
      if (aHasCount && bHasCount && a.memory_count !== b.memory_count) {
        return b.memory_count - a.memory_count;
      }
      if (a.last_updated_at && b.last_updated_at && a.last_updated_at !== b.last_updated_at) {
        return b.last_updated_at.localeCompare(a.last_updated_at);
      }
      return 0;
    });
}

function formatMemoryScopeOption(c) {
  const title = c.title || (isPersonalConversation(c) ? "Личный разговор" : "Групповой разговор");
  const count = typeof c.memory_count === "number" ? ` (${fmtNum(c.memory_count)} зап.)` : "";
  return `<option value="${esc(c.id)}" ${c.id === state.memoryScope ? "selected" : ""}>${esc(title)}${esc(count)} · ${esc(c.id)}</option>`;
}

function populateMemoryScopes(conversations) {
  const visible = sortMemoryConversations(conversations);
  if (!state.memoryScope || isCodingScope(state.memoryScope)) {
    state.memoryScope =
      visible.find((c) => isPersonalConversation(c))?.id || visible[0]?.id || "";
  }
  const choices = [...visible];
  // Keep a bookmarked scope accessible even if its conversation metadata is gone.
  if (state.memoryScope && !choices.some((c) => c.id === state.memoryScope))
    choices.push({ id: state.memoryScope, title: "Разговор без метаданных" });

  const select = $("#memory-scope");
  if (!choices.length) {
    select.innerHTML = '<option value="">Разговоров пока нет</option>';
    select.disabled = true;
    return undefined;
  }
  const primary = [];
  const empty = [];
  for (const c of choices) {
    if (isKnownEmptyMemoryConversation(c) && !isPersonalConversation(c)) {
      empty.push(c);
    } else {
      primary.push(c);
    }
  }
  if (empty.length && primary.length) {
    const primaryLabel = primary.some((c) => !isKnownEmptyMemoryConversation(c))
      ? "С памятью"
      : "Основной разговор";
    select.innerHTML = `<optgroup label="${esc(primaryLabel)}">${primary.map(formatMemoryScopeOption).join("")}</optgroup><optgroup label="${esc(`Без записей памяти (${empty.length})`)}">${empty.map(formatMemoryScopeOption).join("")}</optgroup>`;
  } else if (empty.length) {
    select.innerHTML = `<optgroup label="${esc(`Без записей памяти (${empty.length})`)}">${empty.map(formatMemoryScopeOption).join("")}</optgroup>`;
  } else {
    select.innerHTML = choices.map(formatMemoryScopeOption).join("");
  }
  select.disabled = false;
  return visible.find((c) => c.id === state.memoryScope);
}

function memoryShell() {
  state.memories = [];
  state.memoryNext = 0;
  state.memoryStats = null;
  state.memoryStatsScope = null;
  state.memoryEntriesScope = null;
  state.memoryEntriesDirty = false;
  const altPrefix = isMac ? "⌥" : "Alt";
  const altTitle = isMac ? "Alt" : "Alt";
  main.innerHTML = `<div class="session-toolbar memory-toolbar"><div class="session-heading"><h2>Память</h2><span id="memory-subtitle" class="muted">Текущие записи · сначала обновлённые</span></div><div class="memory-filters"><label>Разговор<select id="memory-scope"><option value="">Загружаем разговоры…</option></select></label><label class="memory-entries-only">Поиск<div class="search-wrap"><input id="memory-search" type="search" placeholder="Текст, ID, источник или участник…" autocomplete="off" value="${esc(state.memoryQuery)}" aria-keyshortcuts="Meta+K Control+K"><kbd>${isMac ? "⌘ K" : "Ctrl K"}</kbd></div></label><label class="memory-entries-only">Тип<select id="memory-kind"><option value="">Все типы</option>${Object.entries(memoryKinds).map(([key, title]) => `<option value="${key}" ${state.memoryKind === key ? "selected" : ""}>${title}</option>`).join("")}</select></label></div><p class="memory-hint memory-entries-only">Все слова запроса должны встречаться в одной записи. Поиск без учёта регистра.</p><nav class="tabs" role="tablist" aria-label="Разделы памяти"><button class="tab" id="memory-tab-entries" role="tab" data-memory-tab="entries" aria-controls="memory-panel-entries" aria-selected="true" tabindex="0" title="Список записей (${altTitle}+1)" aria-keyshortcuts="Alt+1">Записи <small id="memory-tab-entries-count"></small><kbd>${altPrefix} 1</kbd></button><button class="tab" id="memory-tab-analytics" role="tab" data-memory-tab="analytics" aria-controls="memory-panel-analytics" aria-selected="false" tabindex="-1" title="Аналитика памяти (${altTitle}+2)" aria-keyshortcuts="Alt+2">Аналитика <kbd>${altPrefix} 2</kbd></button></nav></div><section id="memory-panel-entries" role="tabpanel" aria-labelledby="memory-tab-entries"><div id="memory-error" class="error hidden" role="alert"></div><details id="memory-soul" class="analysis-row"><summary title="Раскрыть или свернуть SOUL.md · Enter" aria-keyshortcuts="Enter">Личность SOUL.md <span class="muted">Имя, характер и правила общения OpenAlbert · общие для всех разговоров</span></summary><div class="run-body" aria-busy="true"><div id="soul-error" class="error hidden" role="alert"></div><pre class="prose" role="status">Загружаем SOUL.md…</pre></div></details><details id="memory-group" class="analysis-row hidden"><summary title="Раскрыть или свернуть GROUP.md · Enter / Пробел" aria-keyshortcuts="Enter Space">Правила группы GROUP.md <span class="muted">Общие для всех топиков выбранной группы</span></summary><div class="run-body" aria-busy="false"><div id="group-error" class="error hidden" role="alert"></div><pre class="prose" role="status"></pre></div></details><details id="memory-profile" class="analysis-row hidden"><summary>Профиль USER.md <span class="muted">Контекст новых сессий этого разговора</span></summary><div class="run-body"><pre class="prose"></pre></div></details><details id="memory-consolidations" class="analysis-row hidden"><summary title="Раскрыть или свернуть историю консолидации · Enter / Пробел" aria-keyshortcuts="Enter Space">История консолидации <span class="muted" id="memory-consolidations-meta"></span></summary><div class="run-body" aria-busy="false"><div id="consolidations-error" class="error hidden" role="alert"></div><div id="consolidations-content"></div></div></details><div id="memory-list" aria-busy="true"><div class="loading-line" role="status">Загружаем память…</div></div><div class="pagination"><span id="memory-count" role="status"></span><button id="more-memory" class="button hidden" title="Загрузить ещё записи · Enter" aria-keyshortcuts="Enter">Ещё записи</button></div></section><section id="memory-panel-analytics" class="hidden" role="tabpanel" aria-labelledby="memory-tab-analytics"><div id="memory-analytics-error" class="error hidden" role="alert"></div><div id="memory-analytics" aria-busy="false"><div class="loading-line" role="status">Загружаем аналитику памяти…</div></div></section>`;
  syncMemoryTabUI();
}
async function loadSoul() {
  if (state.view !== "memory") return;
  const token = ++state.soulToken;
  state.soulBusy = true;
  setBusy(state.busy);
  $("#memory-soul .run-body").setAttribute("aria-busy", "true");
  $("#soul-error").classList.add("hidden");
  try {
    const { soul } = await api("memory/soul");
    if (token !== state.soulToken || state.view !== "memory") return;
    $("#memory-soul pre").textContent = soul || "Файл SOUL.md пуст.";
  } catch (error) {
    if (token !== state.soulToken || state.view !== "memory") return;
    $("#soul-error").textContent = `Не удалось загрузить SOUL.md. ${error.message} Нажмите «Обновить» (Alt+R).`;
    $("#soul-error").classList.remove("hidden");
    $("#memory-soul pre").textContent = "";
  } finally {
    if (token === state.soulToken && state.view === "memory") {
      state.soulBusy = false;
      setBusy(state.busy);
      $("#memory-soul .run-body").setAttribute("aria-busy", "false");
    }
  }
}

async function loadGroupRules(scope, isGroup, token) {
  const section = $("#memory-group");
  section.dataset.scope = scope;
  section.classList.toggle("hidden", !isGroup);
  $("#group-error").classList.add("hidden");
  $("#memory-group pre").textContent = "";
  $("#memory-group .run-body").setAttribute("aria-busy", "false");
  if (!isGroup) return;
  $("#memory-group .run-body").setAttribute("aria-busy", "true");
  $("#memory-group pre").textContent = "Загружаем GROUP.md…";
  try {
    const { group } = await api("memory/group?" + new URLSearchParams({ conversation_id: scope }));
    if (token !== state.memoryToken || state.view !== "memory") return;
    $("#memory-group pre").textContent = group?.trim()
      ? group
      : "Дополнительные правила не заданы: GROUP.md не создан или пуст. Действуют общие правила и SOUL.md.";
  } catch (error) {
    if (token !== state.memoryToken || state.view !== "memory") return;
    $("#group-error").textContent = `Не удалось загрузить GROUP.md. ${error.message} Нажмите «Обновить» (Alt+R).`;
    $("#group-error").classList.remove("hidden");
    $("#memory-group pre").textContent = "";
  } finally {
    if (token === state.memoryToken && state.view === "memory")
      $("#memory-group .run-body").setAttribute("aria-busy", "false");
  }
}

async function loadConsolidations(scope, token) {
  const section = $("#memory-consolidations");
  section.dataset.scope = scope;
  $("#consolidations-error").classList.add("hidden");
  $("#consolidations-content").innerHTML = "";
  $("#memory-consolidations-meta").textContent = "";
  $("#memory-consolidations .run-body").setAttribute("aria-busy", "false");
  if (!scope) {
    section.classList.add("hidden");
    return;
  }
  $("#memory-consolidations .run-body").setAttribute("aria-busy", "true");
  try {
    const { consolidations } = await api("memory/consolidations?" + new URLSearchParams({ conversation_id: scope }));
    if (token !== state.memoryToken || state.view !== "memory") return;
    if (!consolidations?.length) {
      section.classList.add("hidden");
      return;
    }
    section.classList.remove("hidden");
    $("#memory-consolidations-meta").textContent = `Запусков: ${consolidations.length}`;
    $("#consolidations-content").innerHTML = consolidations.map((run) => {
      const delta = run.profile_chars_delta > 0 ? `+${run.profile_chars_delta}` : `${run.profile_chars_delta || 0}`;
      const ops = (run.operations || []).map((op) => `<li><span class="mono">${esc(op.phase)}/${esc(op.op)}</span> (${esc(op.status)}${op.skip_reason ? `: ${esc(op.skip_reason)}` : ""}) <span class="mono">${esc((op.ids || []).join(", "))}</span>${op.reason ? ` — ${esc(op.reason)}` : ""}</li>`).join("");
      return `<div class="consolidation-run"><div class="memory-meta"><span>${esc(date(run.started_at))}</span><span>${esc(run.trigger || "scheduled")}</span><span>${esc(run.status)}</span><span>Записей: ${esc(run.before_count)} → ${esc(run.after_count)}</span><span>USER.md: ${esc(run.profile_chars_before)} → ${esc(run.profile_chars_after)} (${esc(delta)})</span></div>${ops ? `<ul class="consolidation-ops">${ops}</ul>` : '<p class="muted">Операций не было.</p>'}</div>`;
    }).join("");
  } catch (error) {
    if (token !== state.memoryToken || state.view !== "memory") return;
    section.classList.remove("hidden");
    $("#consolidations-error").textContent = `Не удалось загрузить историю консолидации. ${error.message} Нажмите «Обновить» (Alt+R).`;
    $("#consolidations-error").classList.remove("hidden");
  } finally {
    if (token === state.memoryToken && state.view === "memory")
      $("#memory-consolidations .run-body").setAttribute("aria-busy", "false");
  }
}

function scheduleMemory() {
  clearTimeout(memoryDebounce);
  ++state.memoryToken;
  state.memoryBusy = true;
  setBusy(state.busy);
  resetMemoryEntriesView();
  memoryDebounce = setTimeout(() => loadMemory(), 250);
}
async function loadMemory(more = false) {
  if (state.view !== "memory") return;
  clearTimeout(memoryDebounce);
  const restoreMore = more && document.activeElement === $("#more-memory");
  const token = ++state.memoryToken;
  state.memoryBusy = true;
  setBusy(state.busy);
  $("#memory-list").setAttribute("aria-busy", "true");
  $("#more-memory").disabled = true;
  $("#memory-error").classList.add("hidden");
  let groupLoad, consolidationLoad;
  try {
    if (!more) {
      const { conversations } = await api("memory/conversations");
      if (token !== state.memoryToken || state.view !== "memory") return;
      const selected = populateMemoryScopes(conversations);
      groupLoad = loadGroupRules(state.memoryScope, selected && !selected.private && selected.chat_id < 0, token);
      consolidationLoad = loadConsolidations(state.memoryScope, token);
    }
    const requestedScope = state.memoryScope;
    const result = requestedScope
      ? await api("memory?" + new URLSearchParams({
          conversation_id: requestedScope,
          q: state.memoryQuery,
          kind: state.memoryKind,
          after: more ? state.memoryNext : 0,
        }))
      : { entries: [], total: 0, next_after: 0, profile: "" };
    if (
      token !== state.memoryToken ||
      state.view !== "memory" ||
      requestedScope !== state.memoryScope
    )
      return;
    const focusedID = document.activeElement?.dataset.memory;
    state.memories = more ? [...state.memories, ...result.entries] : result.entries;
    state.memoryNext = result.next_after || 0;
    state.memoryEntriesScope = requestedScope;
    state.memoryEntriesDirty = false;
    $("#memory-profile").classList.toggle("hidden", !result.profile);
    $("#memory-profile pre").textContent = result.profile || "";
    $("#memory-list").innerHTML = state.memories.length
      ? `<ul class="memory-list">${state.memories.map((e) => `<li><button class="memory-row" data-memory="${esc(e.id)}" title="Просмотреть запись · Enter" aria-keyshortcuts="Enter"><span class="memory-meta"><span>${esc(memoryKinds[e.kind] || e.kind)}</span><time>Обновлено ${esc(date(e.updated_at))}</time>${e.subject_user_id ? `<span>Участник ${esc(e.subject_user_id)}</span>` : ""}</span><span class="prose memory-preview">${esc(e.content)}</span><span class="mono muted">${esc(e.id)}</span></button></li>`).join("")}</ul>`
      : `<div class="empty-panel">${!state.memoryScope ? "Разговоров пока нет. Память появится после общения с OpenAlbert." : state.memoryQuery || state.memoryKind ? "Записей с такими условиями нет. Измените или очистите фильтры." : "В этом разговоре пока нет записей памяти."}</div>`;
    if (focusedID)
      [...main.querySelectorAll("[data-memory]")].find((el) => el.dataset.memory === focusedID)?.focus({ preventScroll: true });
    $("#memory-count").textContent = `Записи: ${state.memories.length} из ${result.total}`;
    const tabCountEl = $("#memory-tab-entries-count");
    if (tabCountEl) tabCountEl.textContent = result.total ? String(result.total) : "";
    $("#more-memory").classList.toggle("hidden", !state.memoryNext);
    $("#memory-list").setAttribute("aria-busy", "false");
  } catch (error) {
    if (token !== state.memoryToken || state.view !== "memory") return;
    $("#memory-error").textContent = error.message;
    $("#memory-error").classList.remove("hidden");
    if (!state.memories.length)
      $("#memory-list").innerHTML = '<div class="empty-panel">Не удалось загрузить память. Нажмите «Обновить» (Alt+R).</div>';
  } finally {
    await Promise.all([groupLoad, consolidationLoad]);
    if (token === state.memoryToken && state.view === "memory") {
      state.memoryBusy = false;
      setBusy(state.busy);
      $("#memory-list").setAttribute("aria-busy", "false");
      $("#more-memory").disabled = false;
      if (restoreMore && document.activeElement === document.body)
        (state.memoryNext ? $("#more-memory") : [...main.querySelectorAll("[data-memory]")].at(-1))?.focus({ preventScroll: true });
    }
  }
}
async function loadMemoryStats(withConversations = false) {
  if (state.view !== "memory") return;
  const token = ++state.memoryStatsToken;
  state.memoryStatsBusy = true;
  setBusy(state.busy);
  const container = $("#memory-analytics");
  const errBox = $("#memory-analytics-error");
  if (!container || !errBox) return;
  errBox.classList.add("hidden");
  container.setAttribute("aria-busy", "true");
  if (!state.memoryStats || state.memoryStatsScope !== state.memoryScope) {
    container.innerHTML = '<div class="loading-line" role="status">Загружаем аналитику памяти…</div>';
  }
  try {
    if (withConversations || $("#memory-scope")?.options.length <= 1) {
      const { conversations } = await api("memory/conversations");
      if (token !== state.memoryStatsToken || state.view !== "memory") return;
      populateMemoryScopes(conversations);
    }
    if (!state.memoryScope) {
      state.memoryStats = null;
      state.memoryStatsScope = "";
      container.innerHTML =
        '<div class="empty-panel">Разговоров пока нет. Аналитика памяти появится после общения с OpenAlbert.</div>';
      return;
    }
    const requestedScope = state.memoryScope;
    const stats = await api(
      "memory/stats?" + new URLSearchParams({ conversation_id: requestedScope }),
    );
    if (
      token !== state.memoryStatsToken ||
      state.view !== "memory" ||
      requestedScope !== state.memoryScope
    )
      return;
    state.memoryStats = stats;
    state.memoryStatsScope = requestedScope;
    const tabCountEl = $("#memory-tab-entries-count");
    if (tabCountEl) {
      tabCountEl.textContent =
        !state.memoryQuery && !state.memoryKind && stats.total_entries
          ? String(stats.total_entries)
          : "";
    }
    renderMemoryAnalytics(stats);
  } catch (error) {
    if (token !== state.memoryStatsToken || state.view !== "memory") return;
    errBox.textContent = error.message;
    errBox.classList.remove("hidden");
    if (!state.memoryStats || state.memoryStatsScope !== state.memoryScope) {
      container.innerHTML =
        '<div class="empty-panel">Не удалось загрузить аналитику памяти. Нажмите «Обновить» (Alt+R).</div>';
    }
  } finally {
    if (token === state.memoryStatsToken && state.view === "memory") {
      state.memoryStatsBusy = false;
      setBusy(state.busy);
      container.setAttribute("aria-busy", "false");
    }
  }
}

const fmtNum = (n) => Number(n || 0).toLocaleString("ru-RU");
const fmtPct = (n) =>
  Number(n || 0).toLocaleString("ru-RU", { maximumFractionDigits: 1 });
const fmtDayShort = (iso) => {
  const parts = String(iso || "").split("-");
  return parts.length === 3 ? `${parts[2]}.${parts[1]}` : iso;
};
const fmtSigned = (n) => (n > 0 ? `+${fmtNum(n)}` : n < 0 ? `−${fmtNum(Math.abs(n))}` : "0");

function activeTriggers(counts) {
  return triggerOrder.filter(
    (key) => key === "message" || key === "task" || key === "initiative" || (counts?.[key] || 0) > 0,
  );
}

function renderDailyGrowthChart(stats) {
  const series = stats.daily_growth || [];
  const legendKeys = activeTriggers(stats.triggers);
  const legend = `<div class="analytics-legend" aria-label="Легенда источников">${legendKeys
    .map(
      (key) =>
        `<span class="legend-item"><svg class="legend-swatch" viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><rect width="10" height="10" rx="2" class="bar-${key}"></rect></svg>${esc(triggerLabels[key])}</span>`,
    )
    .join("")}</div>`;
  if (!series.length) {
    return `<section class="analytics-panel"><div class="analytics-panel-header"><h3>Динамика по дням</h3>${legend}</div><p class="analytics-empty">Нет записей с сохранённой датой создания.</p></section>`;
  }
  const width = 960,
    height = 210,
    padLeft = 38,
    padRight = 14,
    padTop = 14,
    padBottom = 28;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const maxVal = Math.max(1, ...series.map((d) => d.total || 0));
  const yTicks = [0, Math.ceil(maxVal / 2), maxVal];
  const uniqueTicks = [...new Set(yTicks)];
  const slot = plotW / series.length;
  const barW = Math.max(4, Math.min(34, slot * 0.62));
  const labelStep = Math.max(1, Math.ceil(series.length / 10));

  const gridMarkup = uniqueTicks
    .map((tick) => {
      const y = padTop + plotH - (tick / maxVal) * plotH;
      return `<line x1="${padLeft}" y1="${y.toFixed(1)}" x2="${width - padRight}" y2="${y.toFixed(1)}" class="chart-grid"></line><text x="${padLeft - 6}" y="${(y + 4).toFixed(1)}" text-anchor="end" class="chart-axis-text">${tick}</text>`;
    })
    .join("");

  const barsMarkup = series
    .map((day, idx) => {
      const cx = padLeft + slot * idx + slot / 2;
      const x = cx - barW / 2;
      let cursorY = padTop + plotH;
      const tipParts = legendKeys
        .filter((k) => (day[k] || 0) > 0)
        .map((k) => `${triggerLabels[k]}: ${day[k]}`);
      const tip = `${day.date} — всего ${day.total}${tipParts.length ? ` (${tipParts.join(", ")})` : ""}`;
      const rects = triggerOrder
        .map((key) => {
          const val = day[key] || 0;
          if (!val) return "";
          const h = Math.max(1, (val / maxVal) * plotH);
          cursorY -= h;
          return `<rect x="${x.toFixed(1)}" y="${cursorY.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" class="bar-${key}"><title>${esc(tip)}</title></rect>`;
        })
        .join("");
      const lastIdx = series.length - 1;
      const showLabel =
        idx === 0 ||
        idx === lastIdx ||
        (idx % labelStep === 0 && lastIdx - idx >= Math.ceil(labelStep * 0.6));
      const xLabel = showLabel
        ? `<text x="${cx.toFixed(1)}" y="${height - 8}" text-anchor="middle" class="chart-axis-text">${esc(fmtDayShort(day.date))}</text>`
        : "";
      return `<g class="chart-day" data-date="${esc(day.date)}">${rects}${xLabel}</g>`;
    })
    .join("");

  const notes = [];
  if (stats.daily_growth_window_days) {
    notes.push(`Показаны последние ${fmtNum(stats.daily_growth_window_days)} дн.`);
  }
  if (stats.fallback_date_entries > 0) {
    notes.push(
      `Для ${fmtNum(stats.fallback_date_entries)} зап. без связанной сессии использована дата обновления.`,
    );
  }
  const activeRows = series.filter((d) => d.total > 0);
  const tableRows = (activeRows.length ? activeRows : series)
    .map(
      (d) =>
        `<tr><td class="mono nowrap">${esc(d.date)}</td><td class="mono">${fmtNum(d.total)}</td>${legendKeys.map((k) => `<td class="mono">${fmtNum(d[k] || 0)}</td>`).join("")}</tr>`,
    )
    .join("");
  const dataTable = `<details class="chart-table-details"><summary title="Таблица по дням · Enter / Пробел" aria-keyshortcuts="Enter Space">Таблица по дням (${activeRows.length || series.length})</summary><div class="table-scroll"><table class="data-table chart-data-table"><thead><tr><th>Дата</th><th>Всего</th>${legendKeys.map((k) => `<th>${esc(triggerLabels[k])}</th>`).join("")}</tr></thead><tbody>${tableRows}</tbody></table></div></details>`;

  const summaryLabel = `Ежедневные добавления памяти: ${series.length} дн., максимум ${maxVal} зап. в день.`;
  return `<section class="analytics-panel"><div class="analytics-panel-header"><h3>Динамика по дням</h3>${legend}</div>${notes.length ? `<p class="chart-note muted">${esc(notes.join(" "))}</p>` : ""}<div class="chart-wrap" tabindex="0" aria-label="График динамики по дням"><svg class="growth-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(summaryLabel)}">${gridMarkup}${barsMarkup}</svg></div>${dataTable}</section>`;
}

function renderProfileBudgetPanel(stats) {
  const b = stats.profile_budget || {
    limit: 8000,
    total_chars: 0,
    included_chars: 0,
    truncated_chars: 0,
    usage_percent: 0,
    status: "ok",
    total_entries: 0,
    included_entries: 0,
    truncated_entries: 0,
    truncated_items: [],
  };
  const limit = b.limit || 8000;
  const barW = 400;
  const barH = 16;
  let barContent = "";
  if (b.total_chars > limit) {
    const incW = Math.max(4, (limit / b.total_chars) * barW);
    const truncW = Math.max(2, barW - incW);
    barContent = `<rect x="0" y="0" width="${incW.toFixed(1)}" height="${barH}" class="bar-included"></rect><rect x="${incW.toFixed(1)}" y="0" width="${truncW.toFixed(1)}" height="${barH}" class="bar-truncated"></rect><line x1="${incW.toFixed(1)}" y1="0" x2="${incW.toFixed(1)}" y2="${barH}" class="bar-limit-mark"></line>`;
  } else if (b.total_chars > 0) {
    const fillW = Math.max(2, (b.total_chars / limit) * barW);
    const fillClass = b.status === "warning" ? "bar-warning" : "bar-included";
    barContent = `<rect x="0" y="0" width="${fillW.toFixed(1)}" height="${barH}" rx="3" class="${fillClass}"></rect>`;
  }
  const items = b.truncated_items || [];
  const truncatedMarkup = items.length
    ? `<div class="truncated-heading">Усечённые записи (${items.length})</div><ul class="truncated-list">${items
        .map(
          (item) =>
            `<li><button class="truncated-row" data-memory="${esc(item.id)}" title="Открыть запись памяти · Enter" aria-keyshortcuts="Enter"><span class="truncated-meta"><span class="truncated-kind">${esc(memoryKinds[item.kind] || item.kind)}</span><span class="state ${item.partial ? "pending" : "failed"}">${item.partial ? "Частично усечена" : "Усечена полностью"}</span><span class="mono muted">${fmtNum(item.chars)} симв.</span></span><span class="prose truncated-preview">${esc(item.content)}</span><span class="mono muted">${esc(item.id)}</span></button></li>`,
        )
        .join("")}</ul>`
    : `<p class="analytics-empty">${b.total_chars > 0 ? "Все записи профиля и предпочтений целиком помещаются в лимит 8 000 символов." : "Файл USER.md для этого разговора пуст."}</p>`;

  const barAria = `Бюджет USER.md: ${b.total_chars} из ${limit} символов (${fmtPct(b.usage_percent)}%), усечено записей: ${b.truncated_entries}.`;
  return `<section class="analytics-panel budget-panel budget-${esc(b.status)}"><div class="analytics-panel-header"><h3>Бюджет USER.md и усечение</h3><span class="budget-badge budget-badge-${esc(b.status)}">${fmtNum(b.total_chars)} / ${fmtNum(limit)} (${fmtPct(b.usage_percent)}%)</span></div><svg class="budget-bar-svg" viewBox="0 0 ${barW} ${barH}" preserveAspectRatio="none" role="img" aria-label="${esc(barAria)}"><rect x="0" y="0" width="${barW}" height="${barH}" rx="3" class="bar-track"></rect>${barContent}</svg><div class="budget-stats"><span>В промпте: <strong>${fmtNum(b.included_chars)}</strong> симв. (${b.included_entries} зап.)</span><span>Усечено: <strong>${fmtNum(b.truncated_chars)}</strong> симв. (${b.truncated_entries} зап.)</span></div>${truncatedMarkup}</section>`;
}

function renderKindBreakdownPanel(stats) {
  const kinds = stats.kinds || [];
  const maxTotal = Math.max(1, ...kinds.map((k) => k.total || 0));
  const barW = 240,
    barH = 10;
  const rows = kinds
    .map((k) => {
      const labelText = memoryKinds[k.kind] || k.kind;
      const totalW = k.total ? Math.max(4, (k.total / maxTotal) * barW) : 0;
      let cursor = 0;
      const segs = triggerOrder
        .map((t) => {
          const v = k[t] || 0;
          if (!v || !k.total) return "";
          const w = (v / k.total) * totalW;
          const x = cursor;
          cursor += w;
          return `<rect x="${x.toFixed(1)}" y="0" width="${Math.max(1, w).toFixed(1)}" height="${barH}" class="bar-${t}"></rect>`;
        })
        .join("");
      const parts = activeTriggers(k)
        .filter((t) => (k[t] || 0) > 0)
        .map((t) => `${triggerShort[t]} ${k[t]}`)
        .join(" · ");
      const title = `Показать записи типа «${labelText}» · Enter`;
      return `<li><button class="kind-bar-row" data-filter-kind="${esc(k.kind)}" title="${esc(title)}" aria-label="${esc(title)}" aria-keyshortcuts="Enter"><span class="kind-bar-name">${esc(labelText)}</span><svg class="kind-bar-svg" viewBox="0 0 ${barW} ${barH}" preserveAspectRatio="none" aria-hidden="true"><rect x="0" y="0" width="${barW}" height="${barH}" rx="2" class="bar-track"></rect>${segs}</svg><span class="kind-bar-total">${fmtNum(k.total)}</span><span class="kind-bar-split muted">${esc(parts || "—")}</span></button></li>`;
    })
    .join("");
  return `<section class="analytics-panel"><div class="analytics-panel-header"><h3>Типы записей по источникам</h3><span class="muted analytics-sub">Нажмите, чтобы отфильтровать записи</span></div><ul class="kind-bar-list">${rows}</ul></section>`;
}

function renderGeneratorsPanel(stats) {
  const gens = stats.top_generators || [];
  if (!gens.length) {
    return `<section class="analytics-panel"><div class="analytics-panel-header"><h3>Основные фоновые источники</h3></div><p class="analytics-empty">Фоновые задачи и инициатива пока не создавали записей памяти в этом разговоре.</p></section>`;
  }
  const maxCount = Math.max(1, ...gens.map((g) => g.count || 0));
  const barW = 120,
    barH = 8;
  const rows = gens
    .map((g) => {
      const name =
        g.trigger === "initiative"
          ? "Инициатива"
          : g.title || (g.task_id ? `Задача ${g.task_id}` : "Фоновая задача");
      const w = Math.max(3, (g.count / maxCount) * barW);
      return `<li class="generator-row"><div class="generator-info"><div class="generator-title"><span class="generator-name">${esc(name)}</span><span class="trigger-tag trigger-tag-${esc(g.trigger)}">${esc(triggerLabels[g.trigger] || g.trigger)}</span></div><div class="generator-meta muted">${g.task_id ? `<span class="mono">${esc(g.task_id)}</span><span>·</span>` : ""}<span>${fmtNum(g.chars)} симв.</span>${g.latest_at ? `<span>·</span><time>${esc(shortDate(g.latest_at))}</time>` : ""}</div></div><div class="generator-metric"><svg class="generator-bar-svg" viewBox="0 0 ${barW} ${barH}" preserveAspectRatio="none" aria-hidden="true"><rect x="0" y="0" width="${barW}" height="${barH}" rx="2" class="bar-track"></rect><rect x="0" y="0" width="${w.toFixed(1)}" height="${barH}" rx="2" class="bar-${esc(g.trigger)}"></rect></svg><span class="mono generator-count">${fmtNum(g.count)}</span></div></li>`;
    })
    .join("");
  return `<section class="analytics-panel"><div class="analytics-panel-header"><h3>Основные фоновые источники</h3><span class="muted analytics-sub">По количеству записей</span></div><ul class="generator-list">${rows}</ul></section>`;
}

function renderConsolidationPanel(stats) {
  const c = stats.latest_consolidation;
  if (!c) return "";
  const entryDelta = (c.after_entries || 0) - (c.before_entries || 0);
  const charDelta = c.profile_chars_delta ?? (c.after_profile_chars || 0) - (c.before_profile_chars || 0);
  const ops = c.operations || {};
  const opEntries = [
    ["Объединено", ops.merged],
    ["Перенесено", ops.reclassified],
    ["Удалено", ops.deleted],
    ["Обновлено", ops.updated],
    ["Сохранено", ops.kept],
    ["Пропущено", ops.skipped],
  ].filter(([, count]) => count > 0);
  return `<section class="analytics-panel consolidation-panel"><div class="analytics-panel-header"><h3>Последняя консолидация</h3><span class="muted analytics-sub">${c.completed_at ? esc(date(c.completed_at)) : esc(c.id)}</span></div><dl class="consolidation-metrics"><div><dt>Записи</dt><dd class="mono">${fmtNum(c.before_entries)} → ${fmtNum(c.after_entries)} <span class="${entryDelta < 0 ? "trend-good" : "muted"}">(${fmtSigned(entryDelta)})</span></dd></div><div><dt>USER.md</dt><dd class="mono">${fmtNum(c.before_profile_chars)} → ${fmtNum(c.after_profile_chars)} симв. <span class="${charDelta < 0 ? "trend-good" : "muted"}">(${fmtSigned(charDelta)})</span></dd></div></dl>${opEntries.length ? `<div class="consolidation-ops">${opEntries.map(([name, count]) => `<span class="op-pill">${esc(name)}: <strong>${fmtNum(count)}</strong></span>`).join("")}</div>` : ""}<div class="consolidation-actions"><button id="open-consolidation-log" class="button" data-consolidation-log="true" title="Открыть журнал операций консолидации · Enter" aria-keyshortcuts="Enter">Журнал операций</button></div></section>`;
}

function renderMemoryAnalytics(stats) {
  const container = $("#memory-analytics");
  if (!container) return;
  const focusedMemory = document.activeElement?.dataset.memory;
  const focusedKind = document.activeElement?.dataset.filterKind;
  const focusedConsolidation = document.activeElement?.id === "open-consolidation-log";

  const t = stats.triggers || {};
  const b = stats.profile_budget || { limit: 8000, total_chars: 0, usage_percent: 0, status: "ok", truncated_entries: 0 };
  const tr = stats.trend || { last_7_days: 0, prev_7_days: 0, delta: 0, avg_per_day: 0 };
  const deltaText =
    tr.delta_percent !== undefined && tr.delta_percent !== null
      ? `${fmtSigned(tr.delta)} (${fmtSigned(tr.delta_percent)}%) к прошлым 7 дн.`
      : tr.prev_7_days === 0 && tr.last_7_days > 0
        ? `За прошлые 7 дн.: 0 · ~${fmtPct(tr.avg_per_day)}/дн.`
        : `За прошлые 7 дн.: ${fmtNum(tr.prev_7_days)}`;
  const trendClass = tr.delta > 0 ? "kpi-delta-up" : tr.delta < 0 ? "kpi-delta-down" : "muted";
  const hasConsolidation = Boolean(stats.latest_consolidation);

  const kpis = `<div class="analytics-kpis">
    <div class="kpi-card">
      <div class="kpi-label">Всего записей</div>
      <div class="kpi-value">${fmtNum(stats.total_entries)}</div>
      <div class="kpi-sub muted">${esc(fileSize(stats.total_bytes || 0))} · ${fmtNum(stats.total_chars)} симв.${stats.span_days ? ` · ${fmtNum(stats.span_days)} дн.` : ""}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Фоновые сессии</div>
      <div class="kpi-value">${fmtPct(stats.background_share_percent)}%</div>
      <div class="kpi-sub muted">Инициатива ${fmtNum(t.initiative)} · Задача ${fmtNum(t.task)} · Сообщения ${fmtNum(t.message)}</div>
    </div>
    <div class="kpi-card kpi-budget-${esc(b.status)}">
      <div class="kpi-label">Бюджет USER.md</div>
      <div class="kpi-value">${fmtNum(b.total_chars)} / ${fmtNum(b.limit)}</div>
      <div class="kpi-sub ${b.status === "over" ? "kpi-sub-danger" : b.status === "warning" ? "kpi-sub-warning" : "muted"}">${fmtPct(b.usage_percent)}% · ${b.truncated_entries > 0 ? `Усечено: ${fmtNum(b.truncated_entries)}` : b.total_chars > 0 ? "Помещается полностью" : "USER.md пуст"}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Рост за 7 дней</div>
      <div class="kpi-value">${fmtNum(tr.last_7_days)}</div>
      <div class="kpi-sub ${trendClass}">${esc(deltaText)}</div>
    </div>
  </div>`;

  if (stats.total_entries === 0 && !b.total_chars && !hasConsolidation) {
    container.innerHTML = `<div class="analytics-root">${kpis}<div class="empty-panel">В этом разговоре пока нет записей памяти. После первых сессий здесь появятся графики роста, бюджет USER.md и разбивка по источникам.</div></div>`;
    return;
  }

  container.innerHTML = `<div class="analytics-root">
    ${kpis}
    ${renderDailyGrowthChart(stats)}
    <div class="analytics-grid">
      ${renderProfileBudgetPanel(stats)}
      ${renderKindBreakdownPanel(stats)}
    </div>
    <div class="analytics-grid ${hasConsolidation ? "" : "analytics-grid-single"}">
      ${renderGeneratorsPanel(stats)}
      ${renderConsolidationPanel(stats)}
    </div>
  </div>`;

  if (focusedMemory) {
    [...container.querySelectorAll("[data-memory]")].find((el) => el.dataset.memory === focusedMemory)?.focus({ preventScroll: true });
  } else if (focusedKind) {
    [...container.querySelectorAll("[data-filter-kind]")].find((el) => el.dataset.filterKind === focusedKind)?.focus({ preventScroll: true });
  } else if (focusedConsolidation) {
    $("#open-consolidation-log")?.focus({ preventScroll: true });
  }
}

function openConsolidationLog(opener) {
  const c = state.memoryStats?.latest_consolidation;
  if (!c) return;
  state.drawerMemoryID = null;
  state.drawerFileKey = state.drawerTraceID = state.drawerRecordID = null;
  state.drawerConsolidation = true;
  showDrawer("Журнал консолидации памяти", opener);
  const ops = c.operations || {};
  const opItems = [
    ["Объединено", ops.merged],
    ["Перенесено", ops.reclassified],
    ["Удалено", ops.deleted],
    ["Обновлено", ops.updated],
    ["Сохранено", ops.kept],
    ["Пропущено", ops.skipped],
  ].filter(([, n]) => n > 0);
  const logOps = Array.isArray(c.log?.operations)
    ? c.log.operations
    : Array.isArray(c.log?.ops)
      ? c.log.ops
      : [];
  const opsMarkup = logOps.length
    ? `<h3>Операции <small>${logOps.length}</small></h3><ul class="consolidation-log-list">${logOps
        .map(
          (item) =>
            `<li><div class="consolidation-log-line"><strong>${esc(item.op || item.action || item.type || "operation")}</strong>${Array.isArray(item.ids) && item.ids.length ? `<span class="mono muted">${esc(item.ids.join(", "))}</span>` : item.id ? `<span class="mono muted">${esc(item.id)}</span>` : ""}</div>${item.reason ? `<div class="prose">${esc(item.reason)}</div>` : ""}</li>`,
        )
        .join("")}</ul>`
    : "";
  $("#drawer-content").innerHTML = `<div class="trace-meta">${c.completed_at ? `<span>${esc(date(c.completed_at))}</span>` : ""}<span>Записи: ${fmtNum(c.before_entries)} → ${fmtNum(c.after_entries)}</span><span>USER.md: ${fmtNum(c.before_profile_chars)} → ${fmtNum(c.after_profile_chars)} симв. (${fmtSigned(c.profile_chars_delta)})</span></div><p class="mono trace-id">${esc(c.id)}</p>${opItems.length ? `<div class="consolidation-ops">${opItems.map(([name, n]) => `<span class="op-pill">${esc(name)}: <strong>${fmtNum(n)}</strong></span>`).join("")}</div>` : ""}${opsMarkup}<details class="trace-section" open><summary>Полный отчёт JSON</summary>${json(c.log || c)}</details>`;
}

async function openMemory(id, opener) {
  state.drawerMemoryID = id;
  state.drawerFileKey = state.drawerTraceID = state.drawerRecordID = null;
  state.drawerConsolidation = false;
  const token = showDrawer("Запись памяти", opener);
  $("#drawer-content").innerHTML = '<div class="loading-line" role="status">Загружаем запись…</div>';
  try {
    const e = await api("memory/entry?" + new URLSearchParams({ conversation_id: state.memoryScope, id }));
    if (token !== state.drawerToken) return;
    const session = e.source?.replace(/^session:/, "");
    $("#drawer-content").innerHTML = `<div class="trace-meta"><span>${esc(memoryKinds[e.kind] || e.kind)}</span><span>Обновлено ${esc(date(e.updated_at))}</span></div><h3>Содержание</h3><div class="prose">${esc(e.content)}</div><h3>Происхождение</h3><dl class="memory-origin"><dt>ID записи</dt><dd class="mono">${esc(e.id)}</dd><dt>Разговор</dt><dd class="mono">${esc(e.scope)}</dd>${e.subject_user_id ? `<dt>Участник Telegram</dt><dd class="mono">${esc(e.subject_user_id)}</dd>` : ""}<dt>Источник</dt><dd>${session ? `<a href="#/session/${encodeURIComponent(session)}" title="Открыть сессию-источник · Enter" aria-keyshortcuts="Enter">${esc(e.source)}</a>` : "Не сохранён"}</dd>${e.source_message_id ? `<dt>ID сообщения</dt><dd class="mono">${esc(e.source_message_id)}</dd>` : ""}</dl>${e.evidence ? `<h3>Цитата-основание</h3><blockquote class="prose memory-evidence">${esc(e.evidence)}</blockquote>` : ""}<details class="trace-section"><summary>Исходная запись JSON</summary>${json(e)}</details>`;
  } catch (error) {
    if (token === state.drawerToken)
      $("#drawer-content").innerHTML = `<div class="error" role="alert">${esc(error.message)}</div><p class="muted">Закройте подробности и откройте запись ещё раз.</p>`;
  }
}

const fileContentURL = (key, download = false) =>
  "/api/inspect/file/content?" +
  new URLSearchParams({ key, ...(download ? { download: "1" } : {}) });
const fileSize = (bytes) =>
  bytes < 1024
    ? `${bytes} Б`
    : bytes < 1024 * 1024
      ? `${(bytes / 1024).toFixed(1)} КБ`
      : `${(bytes / 1024 / 1024).toFixed(1)} МБ`;
const fileDate = (value) =>
  new Date(value).toLocaleString("ru-RU", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
function fileShell() {
  document.title = "Файлы · OpenAlbert Inspector";
  main.innerHTML = `<div class="session-toolbar files-toolbar"><div class="session-heading"><h2>Файлы</h2><span id="file-bucket" class="mono muted"></span><span class="files-order">По дате изменения ↓ · сначала новые</span></div><label for="file-prefix">Префикс ключа</label><div class="search-wrap"><input id="file-prefix" type="search" placeholder="Например, artifacts/" autocomplete="off" value="${esc(state.filePrefix)}" aria-keyshortcuts="Meta+K Control+K"><kbd>${navigator.platform?.includes("Mac") ? "⌘ K" : "Ctrl K"}</kbd></div></div><div id="files-error" role="alert" class="error hidden"></div><div id="files-list" aria-busy="true"><div class="loading-line" role="status">Загружаем файлы…</div></div><div class="pagination"><span id="files-count" role="status"></span><button id="more-files" class="button hidden" title="Загрузить ещё файлы · Enter" aria-keyshortcuts="Enter">Ещё файлы</button></div>`;
  if (state.files.length) renderFiles();
}

const searchTabs = ["current", "previous"];
const searchModeLabels = {
  auto: "auto ($7/1k)",
  lite: "lite ($4/1k)",
  other: "прочее",
};
const fmtUSD = (v) => {
  const n = Number(v || 0);
  if (n > 0 && n < 0.01) return "$" + n.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
  return "$" + n.toFixed(2);
};
const fmtMonthLabel = (ym) => {
  if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return ym || "";
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("ru-RU", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
};
const fmtResetCountdown = (iso) => {
  if (!iso) return "";
  const target = new Date(iso);
  if (Number.isNaN(target.getTime())) return "";
  const diffMs = target.getTime() - Date.now();
  const formatted = target.toLocaleDateString("ru-RU", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  if (diffMs <= 0) return `Сброс ${formatted} 00:00 UTC`;
  const hours = Math.ceil(diffMs / 3600000);
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  const tail = days > 0 ? `через ${days} дн.${remHours ? ` ${remHours} ч` : ""}` : `через ${hours} ч`;
  return `Сброс ${formatted} 00:00 UTC (${tail})`;
};

function searchHash(month = state.searchMonth) {
  return month ? "#/search?" + new URLSearchParams({ month }) : "#/search";
}

function syncSearchTabUI() {
  if (state.view !== "search") return;
  const isCurrent = state.searchTab === "current";
  const curTab = $("#search-tab-current");
  const prevTab = $("#search-tab-previous");
  if (!curTab || !prevTab) return;
  curTab.setAttribute("aria-selected", String(isCurrent));
  curTab.tabIndex = isCurrent ? 0 : -1;
  prevTab.setAttribute("aria-selected", String(!isCurrent));
  prevTab.tabIndex = isCurrent ? -1 : 0;
  $("#search-limits-body")?.setAttribute(
    "aria-labelledby",
    isCurrent ? "search-tab-current" : "search-tab-previous",
  );
}

function setSearchTab(tab, { focusTab = false } = {}) {
  if (state.view !== "search" || !searchTabs.includes(tab)) return;
  const changed = state.searchTab !== tab;
  state.searchTab = tab;
  const available = state.searchReport?.available_months || [];
  if (tab === "current") {
    state.searchMonth = "";
  } else {
    state.searchMonth = available[1] || previousMonthUTC();
  }
  if (changed) {
    state.searchReport = null;
    state.searchReportMonth = null;
  }
  history.replaceState(null, "", searchHash(state.searchMonth));
  syncSearchTabUI();
  if (focusTab) $(`#search-tab-${tab}`)?.focus();
  loadSearchLimits();
  if (changed) {
    announce(tab === "current" ? "Открыт текущий месяц" : "Открыт прошлый месяц");
  }
}

function previousMonthUTC() {
  const now = new Date();
  const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  return `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, "0")}`;
}

function searchShell() {
  state.searchReport = null;
  state.searchReportMonth = null;
  document.title = "Поиск и лимиты · OpenAlbert Inspector";
  const altPrefix = isMac ? "⌥" : "Alt";
  main.innerHTML = `<div class="session-toolbar search-toolbar"><div class="search-toolbar-top"><div class="session-heading"><h2>Поиск и лимиты</h2><span id="search-provider-badge" class="search-provider-pill search-provider-disabled">Загрузка…</span></div><div class="search-toolbar-actions"><a id="search-billing-link" class="button hidden" href="https://dashboard.exa.ai/billing" target="_blank" rel="noopener noreferrer" title="Открыть биллинг Exa в новой вкладке · Enter" aria-keyshortcuts="Enter">Биллинг Exa ↗</a></div></div><div id="search-period-meta" class="search-period-meta"></div><nav class="tabs" role="tablist" aria-label="Период расхода поиска"><button class="tab" id="search-tab-current" role="tab" data-search-tab="current" aria-controls="search-limits-body" aria-selected="true" tabindex="0" title="Текущий месяц (Alt+1)" aria-keyshortcuts="Alt+1">Текущий месяц <kbd>${altPrefix} 1</kbd></button><button class="tab" id="search-tab-previous" role="tab" data-search-tab="previous" aria-controls="search-limits-body" aria-selected="false" tabindex="-1" title="Прошлый месяц (Alt+2)" aria-keyshortcuts="Alt+2">Прошлый месяц <kbd>${altPrefix} 2</kbd></button></nav></div><div id="search-limits-error" class="error hidden" role="alert"></div><div id="search-limits-body" role="tabpanel" aria-labelledby="search-tab-current" aria-busy="true"><div class="loading-line" role="status">Загружаем лимиты и статистику поиска…</div></div>`;
  syncSearchTabUI();
}

async function loadSearchLimits() {
  if (state.view !== "search") return;
  const token = ++state.searchToken;
  const requestedMonth = state.searchMonth;
  state.searchBusy = true;
  setBusy(state.busy);
  const body = $("#search-limits-body");
  const errBox = $("#search-limits-error");
  if (!body || !errBox) return;
  errBox.classList.add("hidden");
  body.setAttribute("aria-busy", "true");
  const samePeriodLoaded = Boolean(
    state.searchReport && state.searchReportMonth === requestedMonth,
  );
  const periodMeta = $("#search-period-meta");
  if (!samePeriodLoaded) {
    if (periodMeta) periodMeta.innerHTML = "";
    body.innerHTML = '<div class="loading-line" role="status">Загружаем лимиты и статистику поиска…</div>';
  }
  try {
    const qs = requestedMonth ? "?" + new URLSearchParams({ month: requestedMonth }) : "";
    const report = await api("search/limits" + qs);
    if (token !== state.searchToken || state.view !== "search") return;
    const prevRenderedMonth = state.searchReport?.month || "";
    state.searchReport = report;
    state.searchReportMonth = requestedMonth;
    state.searchTab = report.is_current_month ? "current" : "previous";
    syncSearchTabUI();
    renderSearchLimits(report, prevRenderedMonth === report.month);
  } catch (error) {
    if (token !== state.searchToken || state.view !== "search") return;
    errBox.textContent = error.message;
    errBox.classList.remove("hidden");
    if (!samePeriodLoaded) {
      state.searchReport = null;
      state.searchReportMonth = null;
      if (periodMeta) periodMeta.innerHTML = "";
      const badge = $("#search-provider-badge");
      if (badge && badge.textContent === "Загрузка…") {
        badge.textContent = "Статус неизвестен";
        badge.className = "search-provider-pill search-provider-disabled";
      }
      body.innerHTML =
        '<div class="empty-panel">Не удалось загрузить статистику поиска. Нажмите «Обновить» (Alt+R).</div>';
    }
  } finally {
    if (token === state.searchToken && state.view === "search") {
      state.searchBusy = false;
      setBusy(state.busy);
      body.setAttribute("aria-busy", "false");
    }
  }
}

function renderSearchDailyChart(report) {
  const series = report.daily || [];
  const legend = `<div class="analytics-legend" aria-label="Легенда режимов"><span class="legend-item"><svg class="legend-swatch" viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><rect width="10" height="10" rx="2" class="bar-auto"></rect></svg>auto</span><span class="legend-item"><svg class="legend-swatch" viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><rect width="10" height="10" rx="2" class="bar-lite"></rect></svg>lite</span><span class="legend-item"><svg class="legend-swatch" viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><rect width="10" height="10" rx="2" class="bar-error"></rect></svg>ошибки</span></div>`;
  if (!series.length) {
    return `<section class="analytics-panel"><div class="analytics-panel-header"><h3>Запросы и расход по дням</h3>${legend}</div><p class="analytics-empty">Нет данных за выбранный месяц.</p></section>`;
  }
  const width = 960,
    height = 200,
    padLeft = 38,
    padRight = 14,
    padTop = 14,
    padBottom = 28;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const maxVal = Math.max(1, ...series.map((d) => d.total || 0));
  const uniqueTicks = [...new Set([0, Math.ceil(maxVal / 2), maxVal])];
  const slot = plotW / series.length;
  const barW = Math.max(4, Math.min(34, slot * 0.62));
  const labelStep = Math.max(1, Math.ceil(series.length / 10));

  const gridMarkup = uniqueTicks
    .map((tick) => {
      const y = padTop + plotH - (tick / maxVal) * plotH;
      return `<line x1="${padLeft}" y1="${y.toFixed(1)}" x2="${width - padRight}" y2="${y.toFixed(1)}" class="chart-grid"></line><text x="${padLeft - 6}" y="${(y + 4).toFixed(1)}" text-anchor="end" class="chart-axis-text">${tick}</text>`;
    })
    .join("");

  const barsMarkup = series
    .map((day, idx) => {
      const cx = padLeft + slot * idx + slot / 2;
      const x = cx - barW / 2;
      let cursorY = padTop + plotH;
      const parts = [
        ["auto", day.auto || 0],
        ["lite", day.lite || 0],
        ["other", day.other || 0],
        ["error", day.errors || 0],
      ];
      const tip = `${day.date} — запросов: ${day.total} (auto: ${day.auto || 0}, lite: ${day.lite || 0}${day.errors ? `, ошибок: ${day.errors}` : ""}), расход: ${fmtUSD(day.cost_usd)}`;
      const rects = parts
        .map(([cls, val]) => {
          if (!val) return "";
          const h = Math.max(1, (val / maxVal) * plotH);
          cursorY -= h;
          return `<rect x="${x.toFixed(1)}" y="${cursorY.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" class="bar-${cls}"><title>${esc(tip)}</title></rect>`;
        })
        .join("");
      const lastIdx = series.length - 1;
      const showLabel =
        idx === 0 ||
        idx === lastIdx ||
        (idx % labelStep === 0 && lastIdx - idx >= Math.ceil(labelStep * 0.6));
      const xLabel = showLabel
        ? `<text x="${cx.toFixed(1)}" y="${height - 8}" text-anchor="middle" class="chart-axis-text">${esc(fmtDayShort(day.date))}</text>`
        : "";
      return `<g class="chart-day" data-date="${esc(day.date)}">${rects}${xLabel}</g>`;
    })
    .join("");

  const activeRows = series.filter((d) => d.total > 0);
  const tableRows = (activeRows.length ? activeRows : series)
    .map(
      (d) =>
        `<tr><td class="mono nowrap">${esc(d.date)}</td><td class="mono">${fmtNum(d.total)}</td><td class="mono">${fmtNum(d.auto)}</td><td class="mono">${fmtNum(d.lite)}</td><td class="mono">${esc(fmtUSD(d.cost_usd))}</td><td class="mono">${fmtNum(d.errors)}</td></tr>`,
    )
    .join("");
  const dataTable = `<details id="search-daily-table" class="chart-table-details"><summary title="Таблица по дням · Enter / Пробел" aria-keyshortcuts="Enter Space">Таблица по дням (${activeRows.length || series.length})</summary><div class="table-scroll"><table class="data-table chart-data-table"><thead><tr><th>Дата</th><th>Всего</th><th>auto (успешно)</th><th>lite (успешно)</th><th>Расход</th><th>Ошибки</th></tr></thead><tbody>${tableRows}</tbody></table></div></details>`;
  const summaryLabel = `Запросы поиска по дням: ${series.length} дн., максимум ${maxVal} за день.`;
  return `<section class="analytics-panel"><div class="analytics-panel-header"><h3>Запросы и расход по дням</h3>${legend}</div><div class="chart-wrap" tabindex="0" aria-label="График запросов поиска по дням"><svg class="growth-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(summaryLabel)}">${gridMarkup}${barsMarkup}</svg></div>${dataTable}</section>`;
}

function renderSearchBudgetPanel(report) {
  const b = report.budget || {};
  const rt = report.runtime || {};
  const limit = b.monthly_budget_usd || 0;
  const barW = 400,
    barH = 16;
  let barContent = "";
  const statusClass = b.status === "exhausted" ? "over" : b.status === "warning" ? "warning" : "ok";
  if (limit > 0 && b.spent_usd > 0) {
    const pct = Math.min(1, b.spent_usd / limit);
    const fillW = Math.max(2, pct * barW);
    const fillClass =
      b.status === "exhausted"
        ? "bar-truncated"
        : b.status === "warning"
          ? "bar-warning"
          : "bar-included";
    barContent = `<rect x="0" y="0" width="${fillW.toFixed(1)}" height="${barH}" rx="3" class="${fillClass}"></rect>`;
  } else if (b.exhausted_by_402) {
    barContent = `<rect x="0" y="0" width="${barW}" height="${barH}" rx="3" class="bar-truncated"></rect>`;
  }
  const guardrails = [];
  if (rt.provider === "exa") {
    guardrails.push(`Режимы: ${(rt.allowed_modes || ["auto", "lite"]).join(", ")} (deep выкл.)`);
    guardrails.push(`Лимит результатов: ≤ ${rt.max_results_per_call || 10} (по умолч. ${rt.default_num_results || 5})`);
    if (rt.summary_disabled) guardrails.push("Контент: highlights (AI summary выкл.)");
    if (rt.rate_limit_qps) guardrails.push(`Rate limit: ${rt.rate_limit_qps} QPS (до 4 параллельно в Codemode)`);
  } else if (rt.provider === "yandex") {
    guardrails.push("Провайдер: Yandex Search API v2");
    guardrails.push(`Лимит результатов: ≤ ${rt.max_results_per_call || 10}`);
  }
  const barAria =
    limit > 0
      ? `Месячный бюджет Exa: ${fmtUSD(b.spent_usd)} из ${fmtUSD(limit)} (${fmtPct(b.usage_percent)}%).`
      : "Бюджет поиска не задан.";
  return `<section class="analytics-panel budget-panel budget-${esc(statusClass)}"><div class="analytics-panel-header"><h3>Месячный лимит кредитов и ограничения</h3><span class="budget-badge budget-badge-${esc(statusClass)}">${limit > 0 ? `${esc(fmtUSD(b.spent_usd))} / ${esc(fmtUSD(limit))} (${fmtPct(b.usage_percent)}%)` : esc(rt.provider || "Отключён")}</span></div>${limit > 0 ? `<svg class="budget-bar-svg" viewBox="0 0 ${barW} ${barH}" preserveAspectRatio="none" role="img" aria-label="${esc(barAria)}"><rect x="0" y="0" width="${barW}" height="${barH}" rx="3" class="bar-track"></rect>${barContent}</svg><div class="budget-stats"><span>Израсходовано: <strong>${esc(fmtUSD(b.spent_usd))}</strong></span><span>Осталось: <strong>${b.exhausted_by_402 ? "$0.00 (402)" : esc(fmtUSD(b.remaining_usd))}</strong></span><span>Оценка остатка: <strong>~${fmtNum(b.est_remaining_auto)} auto</strong> / <strong>~${fmtNum(b.est_remaining_lite)} lite</strong></span></div>` : ""}${guardrails.length ? `<div class="search-guardrails">${guardrails.map((g) => `<span class="guardrail-pill">${esc(g)}</span>`).join("")}</div>` : ""}</section>`;
}

function renderSearchModePanel(report) {
  const modes = (report.by_mode || []).filter((m) => m.calls > 0 || m.mode === "auto" || m.mode === "lite");
  const maxCalls = Math.max(1, ...modes.map((m) => m.calls || 0));
  const barW = 200,
    barH = 10;
  const rows = modes
    .map((m) => {
      const w = m.calls ? Math.max(3, (m.calls / maxCalls) * barW) : 0;
      const cls = m.mode === "auto" ? "bar-auto" : m.mode === "lite" ? "bar-lite" : "bar-other";
      return `<div class="search-mode-row"><span class="search-mode-name">${esc(searchModeLabels[m.mode] || m.mode)}</span><svg class="kind-bar-svg" viewBox="0 0 ${barW} ${barH}" preserveAspectRatio="none" aria-hidden="true"><rect x="0" y="0" width="${barW}" height="${barH}" rx="2" class="bar-track"></rect>${w ? `<rect x="0" y="0" width="${w.toFixed(1)}" height="${barH}" rx="2" class="${cls}"></rect>` : ""}</svg><span class="search-mode-calls">${fmtNum(m.calls)}</span><span class="search-mode-cost">${esc(fmtUSD(m.cost_usd))}</span></div>`;
    })
    .join("");
  return `<section class="analytics-panel"><div class="analytics-panel-header"><h3>По режимам поиска</h3><span class="muted analytics-sub">Запросы и расход</span></div>${rows || '<p class="analytics-empty">Поисковых запросов пока нет.</p>'}</section>`;
}

function renderSearchTriggerPanel(report) {
  const triggers = report.by_trigger || [];
  const maxCalls = Math.max(1, ...triggers.map((t) => t.calls || 0));
  const barW = 200,
    barH = 10;
  const rows = triggers
    .map((t) => {
      const w = t.calls ? Math.max(3, (t.calls / maxCalls) * barW) : 0;
      return `<div class="search-mode-row"><span class="kind-bar-name">${esc(triggerLabels[t.trigger] || t.trigger)}</span><svg class="kind-bar-svg" viewBox="0 0 ${barW} ${barH}" preserveAspectRatio="none" aria-hidden="true"><rect x="0" y="0" width="${barW}" height="${barH}" rx="2" class="bar-track"></rect>${w ? `<rect x="0" y="0" width="${w.toFixed(1)}" height="${barH}" rx="2" class="bar-${esc(t.trigger)}"></rect>` : ""}</svg><span class="search-mode-calls">${fmtNum(t.calls)}</span><span class="search-mode-cost">${fmtPct(t.share_percent)}% · ${esc(fmtUSD(t.cost_usd))}</span></div>`;
    })
    .join("");
  return `<section class="analytics-panel"><div class="analytics-panel-header"><h3>По источникам</h3><span class="muted analytics-sub">Интерактивные и фоновые</span></div>${rows || '<p class="analytics-empty">Поисковых запросов пока нет.</p>'}</section>`;
}

function renderSearchErrorsPanel(report) {
  const errs = report.recent_errors || [];
  if (!errs.length) return "";
  const rows = errs
    .map((e) => {
      const statusLabel =
        e.http_status === 402
          ? "HTTP 402 · Кредиты"
          : e.http_status === 429 && e.recovered
            ? "HTTP 429 · Повтор успешен"
            : e.http_status === 429
              ? "HTTP 429 · Rate limit"
              : e.http_status
                ? `HTTP ${e.http_status}`
                : "Ошибка";
      const pillClass = e.recovered ? "pending" : "failed";
      const href =
        e.session_id && e.trace_id
          ? `#/session/${encodeURIComponent(e.session_id)}?${new URLSearchParams({ trace: e.trace_id })}`
          : "";
      return `<tr><td class="mono nowrap">${esc(date(e.started_at))}</td><td><span class="state ${pillClass}">${esc(statusLabel)}</span></td><td class="mono">${esc(e.mode || "—")}</td><td>${esc(triggerLabels[e.trigger] || e.trigger || "—")}</td><td>${href ? `<a data-search-trace="${esc(e.trace_id)}" href="${esc(href)}" title="Открыть трассировку вызова · Enter" aria-keyshortcuts="Enter">Открыть trace</a>` : "—"}</td></tr>`;
    })
    .join("");
  return `<section class="analytics-panel"><div class="analytics-panel-header"><h3>Последние срабатывания лимитов (402 / 429)</h3><span class="muted analytics-sub">Последние ${errs.length}</span></div><div class="table-scroll"><table class="data-table search-errors-table"><thead><tr><th>Время</th><th>Статус</th><th>Режим</th><th>Источник</th><th>Трассировка</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}

function inSearchReportPeriod(iso, report) {
  if (!iso || !report?.period_start || !report?.period_end) return false;
  const ts = Date.parse(iso);
  const start = Date.parse(report.period_start);
  const end = Date.parse(report.period_end);
  return Number.isFinite(ts) && Number.isFinite(start) && Number.isFinite(end) && ts >= start && ts < end;
}

function renderSearchLimits(report, preserveUI = false) {
  const body = $("#search-limits-body");
  if (!body) return;
  const dailyTableOpen = preserveUI && Boolean($("#search-daily-table")?.open);
  const active = preserveUI && body.contains(document.activeElement) ? document.activeElement : null;
  const focusedDailySummary = Boolean(active?.matches("#search-daily-table > summary"));
  const focusedTrace = active?.dataset?.searchTrace || "";
  const focusedKey = active?.dataset?.searchFocus || "";
  const focusedChartWrap = Boolean(active?.classList?.contains("chart-wrap"));

  const rt = report.runtime || {};
  const b = report.budget || {};
  const t = report.totals || {};

  const badge = $("#search-provider-badge");
  if (badge) {
    if (rt.provider === "exa") {
      badge.textContent = "Exa Search";
      badge.className = "search-provider-pill search-provider-exa";
    } else if (rt.provider === "yandex") {
      badge.textContent = "Yandex Search";
      badge.className = "search-provider-pill";
    } else {
      badge.textContent = "Поиск отключён";
      badge.className = "search-provider-pill search-provider-disabled";
    }
  }
  const billingLink = $("#search-billing-link");
  if (billingLink) {
    const showBilling = Boolean(rt.billing_url) || rt.provider === "exa";
    billingLink.classList.toggle("hidden", !showBilling);
    if (rt.billing_url) billingLink.href = rt.billing_url;
  }
  const meta = $("#search-period-meta");
  if (meta) {
    const pieces = [`Месяц: ${fmtMonthLabel(report.month)} (UTC)`];
    if (report.is_current_month && report.reset_at) {
      pieces.push(fmtResetCountdown(report.reset_at));
    }
    if (report.previous_month) {
      pieces.push(
        `Прошлый месяц (${report.previous_month.month}): ${fmtNum(report.previous_month.total_calls)} зап. · ${fmtUSD(report.previous_month.spent_usd)}`,
      );
    }
    meta.innerHTML = pieces.map((p) => `<span>${esc(p)}</span>`).join("");
  }

  const curTab = $("#search-tab-current");
  const prevTab = $("#search-tab-previous");
  const altPrefix = isMac ? "⌥" : "Alt";
  if (curTab && report.available_months?.[0]) {
    curTab.innerHTML = `Текущий месяц <small>${esc(report.available_months[0])}</small> <kbd>${altPrefix} 1</kbd>`;
  }
  if (prevTab && report.available_months?.[1]) {
    prevTab.innerHTML = `Прошлый месяц <small>${esc(report.available_months[1])}</small> <kbd>${altPrefix} 2</kbd>`;
  }

  if (!rt.enabled && t.total_calls === 0) {
    body.innerHTML = `<div class="analytics-root"><div class="empty-panel"><p>API-поиск <code>web_search</code> сейчас отключён; доступно чтение публичных URL через <code>web_read</code> и браузерные инструменты.</p><p class="muted">Чтобы подключить Exa Search, задайте <code>EXA_API_KEY</code> (и при необходимости <code>EXA_MONTHLY_BUDGET_USD</code>, по умолчанию 10). Для Yandex задайте <code>YANDEX_API_KEY</code> и <code>YANDEX_FOLDER_ID</code>.</p></div></div>`;
    return;
  }

  const lastQuotaInPeriod = inSearchReportPeriod(rt.last_quota_error_at, report) ? rt.last_quota_error_at : "";
  const lastRateLimitInPeriod = inSearchReportPeriod(rt.last_rate_limit_at, report) ? rt.last_rate_limit_at : "";

  const alertBanner = b.exhausted_by_402
    ? `<div class="search-alert-banner" role="alert"><strong>Кредиты Exa исчерпаны (получен HTTP 402 Payment Required)</strong><span>Агент автоматически переключается на браузерные инструменты и <code>web_read</code>. Бесплатные кредиты Starter обновляются 1-го числа каждого месяца в 00:00 UTC.${lastQuotaInPeriod ? ` Последний 402: ${esc(date(lastQuotaInPeriod))}.` : ""}</span></div>`
    : b.status === "exhausted"
      ? `<div class="search-alert-banner search-alert-warning" role="status"><strong>Достигнут локальный порог бюджета Exa (${esc(fmtUSD(b.spent_usd))} / ${esc(fmtUSD(b.monthly_budget_usd))})</strong><span><code>EXA_MONTHLY_BUDGET_USD</code> — это ориентир отчётности, а не жёсткая блокировка: запросы <code>web_search</code> продолжатся, пока Exa не вернёт <code>HTTP 402</code>. Проверьте фактический остаток в <a data-search-focus="billing-warning" href="${esc(rt.billing_url || "https://dashboard.exa.ai/billing")}" target="_blank" rel="noopener noreferrer">Exa Billing Dashboard</a>.</span></div>`
      : "";

  const kpiBudgetClass =
    b.status === "exhausted"
      ? "kpi-budget-over"
      : b.status === "warning"
        ? "kpi-budget-warning"
        : "";
  const kpiBudgetSubClass =
    b.status === "exhausted"
      ? "kpi-sub-danger"
      : b.status === "warning"
        ? "kpi-sub-warning"
        : "muted";

  const projectionValue =
    b.projected_month_end_usd !== undefined && b.projected_month_end_usd !== null
      ? fmtUSD(b.projected_month_end_usd)
      : "—";
  const projectionSub =
    b.projected_month_end_usd !== undefined && b.projected_month_end_usd !== null
      ? `~${fmtUSD(b.avg_daily_usd)}/день${b.monthly_budget_usd > 0 && b.projected_month_end_usd > b.monthly_budget_usd ? " · выше лимита" : " · в рамках бюджета"}`
      : report.is_current_month
        ? "Прогноз появится после 24 ч месяца"
        : `Среднее: ${fmtUSD(b.avg_daily_usd)}/день`;

  const limitSubParts = [];
  if (rt.rate_limit_qps) limitSubParts.push(`Лимит ${rt.rate_limit_qps} QPS`);
  const limitHits = (t.quota_402_calls || 0) + (t.rate_limit_429_calls || 0);
  if (limitHits === 0) {
    limitSubParts.push("Срабатываний 402/429 не было");
  } else if (lastRateLimitInPeriod) {
    limitSubParts.push(
      `Последний 429: ${shortDate(lastRateLimitInPeriod)}${rt.last_retry_after_seconds ? ` (Retry-After ${rt.last_retry_after_seconds}с)` : ""}`,
    );
  } else if (report.recent_errors?.[0]?.started_at) {
    limitSubParts.push(`Последнее срабатывание: ${shortDate(report.recent_errors[0].started_at)}`);
  } else {
    limitSubParts.push("Зафиксированы срабатывания 402/429");
  }

  const kpis = `<div class="analytics-kpis">
    <div class="kpi-card ${kpiBudgetClass}">
      <div class="kpi-label">Месячный бюджет</div>
      <div class="kpi-value">${b.monthly_budget_usd > 0 ? `${esc(fmtUSD(b.spent_usd))} / ${esc(fmtUSD(b.monthly_budget_usd))}` : esc(fmtUSD(b.spent_usd))}</div>
      <div class="kpi-sub ${kpiBudgetSubClass}">${b.monthly_budget_usd > 0 ? `${fmtPct(b.usage_percent)}% · ${b.exhausted_by_402 ? "Кредиты исчерпаны (402)" : `Осталось ${fmtUSD(b.remaining_usd)}`}` : "Учёт расхода в USD только для Exa"}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Поисков за месяц</div>
      <div class="kpi-value">${fmtNum(t.total_calls)}</div>
      <div class="kpi-sub muted">Успешно: ${fmtNum(t.succeeded_calls)} · Среднее результатов: ${fmtPct(t.avg_results_per_call)}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">${report.is_current_month ? "Прогноз на месяц" : "Итог месяца"}</div>
      <div class="kpi-value">${report.is_current_month ? esc(projectionValue) : esc(fmtUSD(b.spent_usd))}</div>
      <div class="kpi-sub ${b.projected_month_end_usd > b.monthly_budget_usd && b.monthly_budget_usd > 0 ? "kpi-sub-warning" : "muted"}">${esc(projectionSub)}</div>
    </div>
    <div class="kpi-card ${t.quota_402_calls > 0 ? "kpi-budget-over" : t.rate_limit_429_calls > 0 ? "kpi-budget-warning" : ""}">
      <div class="kpi-label">Лимиты и ошибки</div>
      <div class="kpi-value">402: ${fmtNum(t.quota_402_calls)} · 429: ${fmtNum(t.rate_limit_429_calls)}</div>
      <div class="kpi-sub ${t.quota_402_calls > 0 ? "kpi-sub-danger" : "muted"}">${esc(limitSubParts.join(" · "))}${t.other_error_calls > 0 ? ` · прочие: ${fmtNum(t.other_error_calls)}` : ""}</div>
    </div>
  </div>`;

  const footnote = `<p class="search-footnote">Расход рассчитывается локально по полю <code>costDollars.total</code> из ответов Exa, сохранённых этой инсталляцией OpenAlbert в SQLite (кэшированные повторы не дублируются). Запросы тем же API-ключом вне OpenAlbert и разовый бонус регистрации ($10) здесь не учитываются — точный остаток аккаунта доступен в <a data-search-focus="billing-footnote" href="${esc(rt.billing_url || "https://dashboard.exa.ai/billing")}" target="_blank" rel="noopener noreferrer">Exa Billing Dashboard</a>.</p>`;

  body.innerHTML = `<div class="analytics-root">
    ${alertBanner}
    ${kpis}
    ${renderSearchBudgetPanel(report)}
    ${renderSearchDailyChart(report)}
    <div class="analytics-grid">
      ${renderSearchModePanel(report)}
      ${renderSearchTriggerPanel(report)}
    </div>
    ${renderSearchErrorsPanel(report)}
    ${footnote}
  </div>`;

  if (dailyTableOpen) {
    const details = $("#search-daily-table");
    if (details) details.open = true;
  }
  if (focusedDailySummary) {
    $("#search-daily-table > summary")?.focus({ preventScroll: true });
  } else if (focusedKey) {
    [...body.querySelectorAll("[data-search-focus]")]
      .find((el) => el.dataset.searchFocus === focusedKey)
      ?.focus({ preventScroll: true });
  } else if (focusedTrace) {
    [...body.querySelectorAll("[data-search-trace]")]
      .find((el) => el.dataset.searchTrace === focusedTrace)
      ?.focus({ preventScroll: true });
  } else if (focusedChartWrap) {
    $(".chart-wrap", body)?.focus({ preventScroll: true });
  }
}

const toolsPeriods = ["24h", "7d", "30d", "all"];
const toolsPeriodLabels = {
  "24h": "24 часа",
  "7d": "7 дней",
  "30d": "30 дней",
  all: "Всё время",
};

function fmtDurationMs(ms) {
  if (ms === null || ms === undefined || Number.isNaN(Number(ms))) return "—";
  const value = Number(ms);
  if (value < 1000) return `${Math.round(value)} мс`;
  if (value < 60000) {
    return `${(value / 1000).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} с`;
  }
  const totalSec = Math.round(value / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return secs ? `${mins} мин ${secs} с` : `${mins} мин`;
}

function fmtToolsBucketShort(bucket, unit) {
  if (unit === "hour") {
    const m = String(bucket || "").match(/T(\d{2}:\d{2})/);
    return m ? m[1] : bucket;
  }
  return fmtDayShort(bucket);
}

function fmtToolsBucketFull(bucket, unit) {
  if (unit === "hour") {
    return String(bucket || "").replace("T", " ").replace("Z", " UTC");
  }
  return String(bucket || "");
}

function fmtToolsUTCDate(iso, withTime = false) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(
    "ru-RU",
    withTime
      ? { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }
      : { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" },
  );
}

function fmtToolsPeriodRange(report) {
  const pieces = [];
  if (report.period === "24h" && report.period_start && report.period_end) {
    pieces.push(
      `Период: ${fmtToolsUTCDate(report.period_start, true)} — ${fmtToolsUTCDate(report.period_end, true)} (UTC)`,
    );
  } else if ((report.period === "7d" || report.period === "30d") && report.period_start && report.period_end) {
    const endInclusive = new Date(new Date(report.period_end).getTime() - 1);
    pieces.push(
      `Период: ${fmtToolsUTCDate(report.period_start)} — ${fmtToolsUTCDate(endInclusive.toISOString())} (UTC)`,
    );
  } else if (report.period === "all") {
    if (report.period_start && report.period_end) {
      pieces.push(
        `Данные: ${fmtToolsUTCDate(report.period_start)} — ${fmtToolsUTCDate(report.period_end)} (UTC)`,
      );
    } else {
      pieces.push("Период: всё доступное время");
    }
  }
  if (report.timeline_window_days) {
    pieces.push(`На графике последние ${report.timeline_window_days} дн.`);
  }
  return pieces;
}

function toolsHash(period = state.toolsPeriod) {
  return period && period !== "7d"
    ? "#/tools?" + new URLSearchParams({ period })
    : "#/tools";
}

function syncToolsTabUI() {
  if (state.view !== "tools") return;
  for (const period of toolsPeriods) {
    const tab = $(`#tools-tab-${period}`);
    if (!tab) continue;
    const active = state.toolsPeriod === period;
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
  }
  $("#tools-stats-body")?.setAttribute(
    "aria-labelledby",
    `tools-tab-${state.toolsPeriod}`,
  );
}

function setToolsPeriod(period, { focusTab = false } = {}) {
  if (state.view !== "tools" || !toolsPeriods.includes(period)) return;
  const changed = state.toolsPeriod !== period;
  state.toolsPeriod = period;
  if (changed) {
    state.toolsReport = null;
    state.toolsReportPeriod = null;
  }
  history.replaceState(null, "", toolsHash(state.toolsPeriod));
  syncToolsTabUI();
  if (focusTab) $(`#tools-tab-${period}`)?.focus();
  loadToolsStats();
  if (changed) {
    announce(`Открыт период: ${toolsPeriodLabels[period] || period}`);
  }
}

function toolsShell() {
  state.toolsReport = null;
  state.toolsReportPeriod = null;
  document.title = "Инструменты · OpenAlbert Inspector";
  const altPrefix = isMac ? "⌥" : "Alt";
  const tabsMarkup = toolsPeriods
    .map((period, idx) => {
      const num = idx + 1;
      const lbl = toolsPeriodLabels[period];
      return `<button class="tab" id="tools-tab-${period}" role="tab" data-tools-period="${period}" aria-controls="tools-stats-body" aria-selected="false" tabindex="-1" title="${esc(lbl)} (Alt+${num})" aria-keyshortcuts="Alt+${num}">${esc(lbl)} <kbd>${altPrefix} ${num}</kbd></button>`;
    })
    .join("");
  main.innerHTML = `<div class="session-toolbar tools-toolbar"><div class="search-toolbar-top"><div class="session-heading"><h2>Статистика инструментов</h2><span id="tools-total-badge" class="search-provider-pill search-provider-disabled">Загрузка…</span></div></div><div id="tools-period-meta" class="search-period-meta"></div><nav class="tabs" role="tablist" aria-label="Период статистики инструментов">${tabsMarkup}</nav></div><div id="tools-stats-error" class="error hidden" role="alert"></div><div id="tools-stats-body" role="tabpanel" aria-labelledby="tools-tab-${esc(state.toolsPeriod)}" aria-busy="true"><div class="loading-line" role="status">Загружаем статистику вызовов инструментов…</div></div>`;
  syncToolsTabUI();
}

async function loadToolsStats() {
  if (state.view !== "tools") return false;
  const token = ++state.toolsToken;
  const requestedPeriod = state.toolsPeriod;
  state.toolsBusy = true;
  setBusy(state.busy);
  const body = $("#tools-stats-body");
  const errBox = $("#tools-stats-error");
  if (!body || !errBox) return false;
  errBox.classList.add("hidden");
  body.setAttribute("aria-busy", "true");
  const samePeriodLoaded = Boolean(
    state.toolsReport && state.toolsReportPeriod === requestedPeriod,
  );
  const periodMeta = $("#tools-period-meta");
  const badge = $("#tools-total-badge");
  if (!samePeriodLoaded) {
    if (periodMeta) periodMeta.innerHTML = "";
    if (badge) {
      badge.textContent = "Загрузка…";
      badge.className = "search-provider-pill search-provider-disabled";
    }
    body.innerHTML =
      '<div class="loading-line" role="status">Загружаем статистику вызовов инструментов…</div>';
  }
  try {
    const qs = "?" + new URLSearchParams({ period: requestedPeriod });
    const report = await api("tools/stats" + qs);
    if (token !== state.toolsToken || state.view !== "tools") return false;
    const prevRenderedPeriod = state.toolsReport?.period || "";
    state.toolsReport = report;
    state.toolsReportPeriod = requestedPeriod;
    if (toolsPeriods.includes(report.period)) {
      state.toolsPeriod = report.period;
    }
    syncToolsTabUI();
    renderToolsStats(report, prevRenderedPeriod === report.period);
    return true;
  } catch (error) {
    if (token !== state.toolsToken || state.view !== "tools") return false;
    errBox.textContent = error.message;
    errBox.classList.remove("hidden");
    if (!samePeriodLoaded) {
      state.toolsReport = null;
      state.toolsReportPeriod = null;
      if (periodMeta) periodMeta.innerHTML = "";
      if (badge) {
        badge.textContent = "Недоступно";
        badge.className = "search-provider-pill search-provider-disabled";
      }
      body.innerHTML =
        '<div class="empty-panel">Не удалось загрузить статистику вызовов инструментов. Нажмите «Обновить» (Alt+R).</div>';
    }
    return false;
  } finally {
    if (token === state.toolsToken && state.view === "tools") {
      state.toolsBusy = false;
      setBusy(state.busy);
      body.setAttribute("aria-busy", "false");
    }
  }
}

function renderToolsBreakdownMarkup(report) {
  const allTools = report.by_tool || [];
  const query = state.toolsFilter.trim().toLowerCase();
  const filtered = query
    ? allTools.filter((item) => item.name.toLowerCase().includes(query))
    : allTools;
  const countEl = $("#tools-table-count");
  if (countEl) {
    countEl.textContent = query
      ? `${fmtNum(filtered.length)} из ${fmtNum(allTools.length)}`
      : `${fmtNum(allTools.length)} шт.`;
  }
  if (!filtered.length) {
    return `<div class="tools-filter-empty"><span>По запросу «${esc(state.toolsFilter.trim())}» инструменты не найдены.</span><button id="tools-filter-clear" type="button" class="button" title="Сбросить фильтр · Enter" aria-keyshortcuts="Enter">Сбросить фильтр</button></div>`;
  }
  const maxCalls = Math.max(1, ...allTools.map((t) => t.total_calls || 0));
  const barW = 140,
    barH = 10;
  const rows = filtered
    .map((item) => {
      const other =
        (item.cancelled_calls || 0) +
        (item.running_calls || 0) +
        (item.unknown_calls || 0);
      const totalW = item.total_calls
        ? Math.max(3, (item.total_calls / maxCalls) * barW)
        : 0;
      let cursorX = 0;
      const segs = [
        ["ok", item.succeeded_calls || 0],
        ["fail", item.failed_calls || 0],
        ["other", other],
      ]
        .map(([cls, val]) => {
          if (!val || !item.total_calls) return "";
          const segW = Math.max(1.5, (val / item.total_calls) * totalW);
          const x = cursorX;
          cursorX += segW;
          const clampedW = Math.max(0, Math.min(segW, barW - x));
          if (!clampedW) return "";
          return `<rect x="${x.toFixed(1)}" y="0" width="${clampedW.toFixed(1)}" height="${barH}" class="bar-tool-${cls}"></rect>`;
        })
        .join("");
      const barTitle = `${item.name}: всего ${item.total_calls}, успешно ${item.succeeded_calls}, ошибок ${item.failed_calls}${other ? `, прочих ${other}` : ""}`;
      const rateVal = item.success_rate_percent;
      const hasRate = rateVal !== null && rateVal !== undefined;
      const rateClass = !hasRate
        ? "muted"
        : rateVal < 80
          ? "tools-rate-low"
          : rateVal < 95
            ? "tools-rate-warn"
            : "tools-rate-ok";
      const rateText = hasRate ? `${fmtPct(rateVal)}%` : "—";
      const extraBits = [];
      if (item.cancelled_calls) extraBits.push(`отм: ${fmtNum(item.cancelled_calls)}`);
      if (item.running_calls) extraBits.push(`не зав: ${fmtNum(item.running_calls)}`);
      if (item.unknown_calls) extraBits.push(`неизв: ${fmtNum(item.unknown_calls)}`);
      return `<tr>
        <td class="tools-name-cell">${esc(item.name)}</td>
        <td class="tools-bar-col"><svg class="tools-bar-svg" viewBox="0 0 ${barW} ${barH}" preserveAspectRatio="none" role="img" aria-label="${esc(barTitle)}"><title>${esc(barTitle)}</title><rect x="0" y="0" width="${barW}" height="${barH}" rx="2" class="bar-track"></rect>${segs}</svg></td>
        <td class="mono num"><strong>${fmtNum(item.total_calls)}</strong><span class="tools-sub-meta">${fmtPct(item.share_percent)}%</span></td>
        <td class="mono num">${fmtNum(item.succeeded_calls)}</td>
        <td class="mono num"><span class="${item.failed_calls ? "tools-fail-count" : "muted"}">${fmtNum(item.failed_calls)}</span>${extraBits.length ? `<span class="tools-sub-meta">${esc(extraBits.join(" · "))}</span>` : ""}</td>
        <td class="mono num"><span class="${rateClass}">${esc(rateText)}</span></td>
        <td class="mono num">${esc(fmtDurationMs(item.avg_duration_ms))}</td>
        <td class="mono nowrap muted">${esc(item.last_called_at ? shortDate(item.last_called_at) : "—")}</td>
      </tr>`;
    })
    .join("");
  return `<div class="table-scroll"><table class="data-table tools-breakdown-table"><thead><tr><th>Инструмент</th><th class="tools-bar-col">Соотношение</th><th class="num">Всего</th><th class="num">Успешно</th><th class="num">Ошибки</th><th class="num">Успешность</th><th class="num">Среднее</th><th class="num">Последний вызов</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function updateToolsBreakdownOnly() {
  const container = $("#tools-breakdown-content");
  if (!container || !state.toolsReport) return;
  container.innerHTML = renderToolsBreakdownMarkup(state.toolsReport);
}

function renderToolsTimelineChart(report) {
  const series = report.timeline || [];
  const unit = report.bucket_unit || "day";
  const hasOther = series.some((pt) => (pt.other || 0) > 0);
  const heading = unit === "hour" ? "Динамика вызовов по часам" : "Динамика вызовов по дням";
  const legend = `<div class="analytics-legend" aria-label="Легенда статусов"><span class="legend-item"><svg class="legend-swatch" viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><rect width="10" height="10" rx="2" class="bar-tool-ok"></rect></svg>успешно</span><span class="legend-item"><svg class="legend-swatch" viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><rect width="10" height="10" rx="2" class="bar-tool-fail"></rect></svg>ошибки</span>${hasOther ? '<span class="legend-item"><svg class="legend-swatch" viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><rect width="10" height="10" rx="2" class="bar-tool-other"></rect></svg>прочие</span>' : ""}</div>`;
  if (!series.length) {
    return `<section class="analytics-panel"><div class="analytics-panel-header"><h3>${heading}</h3>${legend}</div><p class="analytics-empty">Нет данных за выбранный период.</p></section>`;
  }
  const width = 960,
    height = 200,
    padLeft = 38,
    padRight = 14,
    padTop = 14,
    padBottom = 28;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const maxVal = Math.max(1, ...series.map((d) => d.total || 0));
  const uniqueTicks = [...new Set([0, Math.ceil(maxVal / 2), maxVal])];
  const slot = plotW / series.length;
  const barW = Math.max(4, Math.min(34, slot * 0.62));
  const labelStep = Math.max(1, Math.ceil(series.length / 10));

  const gridMarkup = uniqueTicks
    .map((tick) => {
      const y = padTop + plotH - (tick / maxVal) * plotH;
      return `<line x1="${padLeft}" y1="${y.toFixed(1)}" x2="${width - padRight}" y2="${y.toFixed(1)}" class="chart-grid"></line><text x="${padLeft - 6}" y="${(y + 4).toFixed(1)}" text-anchor="end" class="chart-axis-text">${tick}</text>`;
    })
    .join("");

  const barsMarkup = series
    .map((pt, idx) => {
      const cx = padLeft + slot * idx + slot / 2;
      const x = cx - barW / 2;
      let cursorY = padTop + plotH;
      const parts = [
        ["tool-ok", pt.succeeded || 0],
        ["tool-fail", pt.failed || 0],
        ["tool-other", pt.other || 0],
      ];
      const tip = `${fmtToolsBucketFull(pt.bucket, unit)} — всего: ${pt.total} (успешно: ${pt.succeeded || 0}, ошибок: ${pt.failed || 0}${pt.other ? `, прочих: ${pt.other}` : ""})`;
      const rects = parts
        .map(([cls, val]) => {
          if (!val) return "";
          const h = Math.max(1, (val / maxVal) * plotH);
          cursorY -= h;
          return `<rect x="${x.toFixed(1)}" y="${cursorY.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" class="bar-${cls}"><title>${esc(tip)}</title></rect>`;
        })
        .join("");
      const lastIdx = series.length - 1;
      const showLabel =
        idx === 0 ||
        idx === lastIdx ||
        (idx % labelStep === 0 && lastIdx - idx >= Math.ceil(labelStep * 0.6));
      const xLabel = showLabel
        ? `<text x="${cx.toFixed(1)}" y="${height - 8}" text-anchor="middle" class="chart-axis-text">${esc(fmtToolsBucketShort(pt.bucket, unit))}</text>`
        : "";
      return `<g class="chart-day" data-bucket="${esc(pt.bucket)}">${rects}${xLabel}</g>`;
    })
    .join("");

  const activeRows = series.filter((d) => d.total > 0);
  const tableRows = (activeRows.length ? activeRows : series)
    .map(
      (d) =>
        `<tr><td class="mono nowrap">${esc(fmtToolsBucketFull(d.bucket, unit))}</td><td class="mono">${fmtNum(d.total)}</td><td class="mono">${fmtNum(d.succeeded)}</td><td class="mono">${fmtNum(d.failed)}</td><td class="mono">${fmtNum(d.other)}</td></tr>`,
    )
    .join("");
  const tableTitle = unit === "hour" ? "Таблица по часам" : "Таблица по дням";
  const dataTable = `<details id="tools-timeline-table" class="chart-table-details"><summary title="${tableTitle} · Enter / Пробел" aria-keyshortcuts="Enter Space">${tableTitle} (${activeRows.length || series.length})</summary><div class="table-scroll"><table class="data-table chart-data-table"><thead><tr><th>${unit === "hour" ? "Час (UTC)" : "Дата"}</th><th>Всего</th><th>Успешно</th><th>Ошибки</th><th>Прочие</th></tr></thead><tbody>${tableRows}</tbody></table></div></details>`;
  const summaryLabel = `${heading}: ${series.length} интерв., максимум ${maxVal}.`;
  return `<section class="analytics-panel"><div class="analytics-panel-header"><h3>${heading}</h3>${legend}</div><div class="chart-wrap" tabindex="0" aria-label="${esc(heading)}"><svg class="growth-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(summaryLabel)}">${gridMarkup}${barsMarkup}</svg></div>${dataTable}</section>`;
}

function renderToolsTriggerPanel(report) {
  const triggers = report.by_trigger || [];
  const maxCalls = Math.max(1, ...triggers.map((t) => t.total_calls || 0));
  const barW = 200,
    barH = 10;
  const rows = triggers
    .map((t) => {
      const w = t.total_calls ? Math.max(3, (t.total_calls / maxCalls) * barW) : 0;
      const errSuffix = t.failed_calls ? ` · ${fmtNum(t.failed_calls)} ош.` : "";
      return `<div class="tools-trigger-row"><span class="kind-bar-name">${esc(triggerLabels[t.trigger] || t.trigger)}</span><svg class="kind-bar-svg" viewBox="0 0 ${barW} ${barH}" preserveAspectRatio="none" aria-hidden="true"><rect x="0" y="0" width="${barW}" height="${barH}" rx="2" class="bar-track"></rect>${w ? `<rect x="0" y="0" width="${w.toFixed(1)}" height="${barH}" rx="2" class="bar-${esc(t.trigger)}"></rect>` : ""}</svg><span class="search-mode-calls">${fmtNum(t.total_calls)}</span><span class="search-mode-cost">${fmtPct(t.share_percent)}%${esc(errSuffix)}</span></div>`;
    })
    .join("");
  return `<section class="analytics-panel"><div class="analytics-panel-header"><h3>По источникам</h3><span class="muted analytics-sub">Интерактивные и фоновые</span></div>${rows || '<p class="analytics-empty">Вызовов инструментов пока нет.</p>'}</section>`;
}

function renderToolsFailuresPanel(report) {
  const errs = report.recent_failures || [];
  if (!errs.length) return "";
  const rows = errs
    .map((e) => {
      const href =
        e.session_id && e.trace_id
          ? `#/session/${encodeURIComponent(e.session_id)}?${new URLSearchParams({ trace: e.trace_id })}`
          : "";
      return `<tr><td class="mono nowrap">${esc(date(e.started_at))}</td><td class="mono">${esc(e.name)}</td><td>${esc(triggerLabels[e.trigger] || e.trigger || "—")}</td><td class="mono nowrap">${esc(fmtDurationMs(e.duration_ms))}</td><td>${href ? `<a data-tools-trace="${esc(e.trace_id)}" href="${esc(href)}" title="Открыть трассировку вызова · Enter" aria-keyshortcuts="Enter">Открыть trace</a>` : "—"}</td></tr>`;
    })
    .join("");
  return `<section class="analytics-panel"><div class="analytics-panel-header"><h3>Последние ошибки инструментов</h3><span class="muted analytics-sub">Последние ${errs.length}</span></div><div class="table-scroll"><table class="data-table tools-failures-table"><thead><tr><th>Время</th><th>Инструмент</th><th>Источник</th><th>Длительность</th><th>Трассировка</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}

function renderToolsStats(report, preserveUI = false) {
  const body = $("#tools-stats-body");
  if (!body) return;
  const timelineTableOpen = preserveUI && Boolean($("#tools-timeline-table")?.open);
  const active =
    preserveUI && body.contains(document.activeElement) ? document.activeElement : null;
  const focusedFilter = active?.id === "tools-filter";
  const filterSelStart = focusedFilter ? active.selectionStart : null;
  const filterSelEnd = focusedFilter ? active.selectionEnd : null;
  const focusedTimelineSummary = Boolean(
    active?.matches("#tools-timeline-table > summary"),
  );
  const focusedTrace = active?.dataset?.toolsTrace || "";
  const focusedChartWrap = Boolean(active?.classList?.contains("chart-wrap"));

  const t = report.totals || {};
  const badge = $("#tools-total-badge");
  if (badge) {
    if (t.total_calls > 0) {
      badge.textContent = `${fmtNum(t.total_calls)} выз. · ${fmtNum(t.unique_tools)} инстр.`;
      badge.className = "search-provider-pill search-provider-exa";
    } else {
      badge.textContent = "Нет вызовов";
      badge.className = "search-provider-pill search-provider-disabled";
    }
  }
  const meta = $("#tools-period-meta");
  if (meta) {
    const pieces = fmtToolsPeriodRange(report);
    meta.innerHTML = pieces.map((p) => `<span>${esc(p)}</span>`).join("");
  }

  if (!t.total_calls) {
    const isAll = report.period === "all";
    const periodName = toolsPeriodLabels[report.period] || report.period;
    const altPrefix = isMac ? "⌥" : "Alt";
    body.innerHTML = `<div class="analytics-root"><div class="empty-panel"><p>${
      isAll
        ? "Вызовов инструментов пока нет."
        : `За выбранный период («${esc(periodName)}») вызовов инструментов не найдено.`
    }</p><p class="muted">${
      isAll
        ? "Статистика появится автоматически после первых сохранённых вызовов инструментов агентом в <code>openalbert_traces</code>."
        : "Выберите более широкий период или откройте статистику за всё время."
    }</p>${
      isAll
        ? ""
        : `<div class="tools-empty-actions"><button type="button" class="button" data-tools-period="all" data-tools-focus-tab="true" title="Показать статистику за всё время (Alt+4)" aria-keyshortcuts="Alt+4">Показать за всё время <kbd>${altPrefix} 4</kbd></button></div>`
    }</div></div>`;
    return;
  }

  const hasSuccessRate =
    t.success_rate_percent !== null && t.success_rate_percent !== undefined;
  const failCardClass =
    t.failed_calls > 0 && hasSuccessRate && t.success_rate_percent < 80
      ? "kpi-budget-over"
      : t.failed_calls > 0
        ? "kpi-budget-warning"
        : "";
  const failSubClass =
    t.failed_calls > 0 && hasSuccessRate && t.success_rate_percent < 80
      ? "kpi-sub-danger"
      : t.failed_calls > 0
        ? "kpi-sub-warning"
        : "muted";
  const failSubParts = [];
  if (t.failed_calls === 0) failSubParts.push("Без ошибок за период");
  else if (hasSuccessRate) {
    failSubParts.push(`Доля ошибок: ${fmtPct(100 - t.success_rate_percent)}%`);
  }
  if (t.cancelled_calls > 0) failSubParts.push(`Отменено: ${fmtNum(t.cancelled_calls)}`);
  if (t.running_calls > 0) failSubParts.push(`Не завершено: ${fmtNum(t.running_calls)}`);
  if (t.unknown_calls > 0) failSubParts.push(`Без статуса: ${fmtNum(t.unknown_calls)}`);

  const kpis = `<div class="analytics-kpis">
    <div class="kpi-card">
      <div class="kpi-label">Всего вызовов</div>
      <div class="kpi-value">${fmtNum(t.total_calls)}</div>
      <div class="kpi-sub muted">Уникальных инструментов: ${fmtNum(t.unique_tools)}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Успешные</div>
      <div class="kpi-value">${fmtNum(t.succeeded_calls)}</div>
      <div class="kpi-sub muted">${hasSuccessRate ? `Успешность: ${fmtPct(t.success_rate_percent)}%` : "Нет завершённых вызовов"}</div>
    </div>
    <div class="kpi-card ${failCardClass}">
      <div class="kpi-label">Ошибки</div>
      <div class="kpi-value">${fmtNum(t.failed_calls)}</div>
      <div class="kpi-sub ${failSubClass}">${esc(failSubParts.join(" · "))}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Средняя длительность</div>
      <div class="kpi-value">${esc(fmtDurationMs(t.avg_duration_ms))}</div>
      <div class="kpi-sub muted">${t.avg_duration_ms !== null && t.avg_duration_ms !== undefined ? "По завершённым трассам" : "Длительность недоступна"}</div>
    </div>
  </div>`;

  const breakdownPanel = `<section class="analytics-panel"><div class="analytics-panel-header"><div><h3>Вызовы по инструментам</h3></div><div class="tools-panel-controls"><span id="tools-table-count" class="muted analytics-sub">${fmtNum((report.by_tool || []).length)} шт.</span><label class="sr-only" for="tools-filter">Фильтр по названию инструмента</label><div class="search-wrap tools-filter-wrap"><span aria-hidden="true">⌕</span><input id="tools-filter" type="search" placeholder="Фильтр по инструменту…" autocomplete="off" value="${esc(state.toolsFilter)}" aria-keyshortcuts="Meta+K Control+K" /><kbd id="tools-filter-key">${isMac ? "⌘ K" : "Ctrl K"}</kbd></div></div></div><div id="tools-breakdown-content">${renderToolsBreakdownMarkup(report)}</div></section>`;

  const failuresPanel = renderToolsFailuresPanel(report);
  const secondarySection = failuresPanel
    ? `<div class="analytics-grid">${renderToolsTriggerPanel(report)}${failuresPanel}</div>`
    : renderToolsTriggerPanel(report);

  const footnote = `<p class="search-footnote">Статистика рассчитывается по сохранённым трассам инструментов (<code>openalbert_traces</code>, <code>kind = "tool"</code>). Повторы из контрольных точек не дублируются; аварийно прерванные вызовы остаются в статусе «Не завершён».</p>`;

  body.innerHTML = `<div class="analytics-root">
    ${kpis}
    ${breakdownPanel}
    ${renderToolsTimelineChart(report)}
    ${secondarySection}
    ${footnote}
  </div>`;

  // Sync filtered count after markup is inserted into DOM
  const countEl = $("#tools-table-count");
  if (countEl && state.toolsFilter.trim()) {
    const q = state.toolsFilter.trim().toLowerCase();
    const matched = (report.by_tool || []).filter((item) =>
      item.name.toLowerCase().includes(q),
    ).length;
    countEl.textContent = `${fmtNum(matched)} из ${fmtNum((report.by_tool || []).length)}`;
  }

  if (timelineTableOpen) {
    const details = $("#tools-timeline-table");
    if (details) details.open = true;
  }
  if (focusedFilter) {
    const input = $("#tools-filter");
    if (input) {
      input.focus({ preventScroll: true });
      if (filterSelStart !== null && filterSelEnd !== null) {
        try {
          input.setSelectionRange(filterSelStart, filterSelEnd);
        } catch {}
      }
    }
  } else if (focusedTimelineSummary) {
    $("#tools-timeline-table > summary")?.focus({ preventScroll: true });
  } else if (focusedTrace) {
    [...body.querySelectorAll("[data-tools-trace]")]
      .find((el) => el.dataset.toolsTrace === focusedTrace)
      ?.focus({ preventScroll: true });
  } else if (focusedChartWrap) {
    $(".chart-wrap", body)?.focus({ preventScroll: true });
  }
}
function renderFiles() {
  const focusedKey = document.activeElement?.dataset.file;
  $("#files-list").innerHTML = state.files.length
    ? `<ul class="file-list bucket-files">${state.files.map(fileCard).join("")}</ul>`
    : `<div class="empty-panel">${state.filePrefix ? "Файлов с таким префиксом нет. Измените или очистите фильтр." : "В бакете пока нет файлов."}</div>`;
  if (focusedKey)
    [...main.querySelectorAll("[data-file]")]
      .find((el) => el.dataset.file === focusedKey)
      ?.focus({ preventScroll: true });
  $("#files-count").textContent =
    `Файлы: ${state.files.length}${state.fileNext ? "+" : ""}`;
  $("#more-files").classList.toggle("hidden", !state.fileNext);
  for (const img of main.querySelectorAll(".file-thumbnail img")) {
    const update = () => {
      const loaded = img.naturalWidth > 0;
      img.parentElement.classList.toggle("is-loaded", loaded);
      img.parentElement.classList.toggle("is-failed", !loaded);
      $(".file-thumbnail-status", img.parentElement).textContent = loaded
        ? ""
        : "Не удалось загрузить изображение";
    };
    img.addEventListener("load", update, { once: true });
    img.addEventListener("error", update, { once: true });
    if (img.complete) update();
  }
}
function fileCard(f) {
  const isImage = [
    "image/png",
    "image/jpeg",
    "image/gif",
    "image/webp",
    "image/avif",
  ].includes((f.mime || "").split(";")[0].trim().toLowerCase());
  const type = f.name.match(/\.([a-z0-9]{1,8})$/i)?.[1].toUpperCase() || "ФАЙЛ";
  const preview = isImage
    ? `<span class="file-thumbnail"><img src="${esc(fileContentURL(f.key))}" alt="" loading="lazy" decoding="async"><span class="file-thumbnail-status">Загрузка…</span></span>`
    : `<span class="file-thumbnail file-document" aria-hidden="true"><span class="file-type">${esc(type)}</span></span>`;
  return `<li><button class="file-row" data-file="${esc(f.key)}" title="${isImage ? "Увеличить изображение" : "Просмотреть файл"} · Enter" aria-keyshortcuts="Enter">${preview}<span class="file-card-caption"><span class="file-name">${esc(f.name)}</span><span class="file-facts"><time title="Изменён ${esc(date(f.modified_at))}">${esc(fileDate(f.modified_at))}</time><span>${esc(fileSize(f.size))}</span></span><span class="file-key mono muted" title="${esc(f.key)}">${esc(f.key)}</span></span></button></li>`;
}
async function loadFiles(more = false) {
  if (state.view !== "files") return;
  clearTimeout(fileDebounce);
  const restoreMoreFocus = more && document.activeElement === $("#more-files");
  const token = ++state.fileToken;
  state.fileBusy = true;
  setBusy(state.busy);
  $("#files-list").setAttribute("aria-busy", "true");
  $("#more-files").disabled = true;
  $("#files-error").classList.add("hidden");
  try {
    const result = await api(
      "files?" +
        new URLSearchParams({
          prefix: state.filePrefix,
          after: more ? state.fileNext : "",
        }),
    );
    if (token !== state.fileToken || state.view !== "files") return;
    state.files = more ? [...state.files, ...result.files] : result.files;
    state.fileNext = result.next_after || "";
    $("#file-bucket").textContent = result.bucket;
    renderFiles();
  } catch (error) {
    if (token !== state.fileToken || state.view !== "files") return;
    $("#files-error").textContent = error.message;
    $("#files-error").classList.remove("hidden");
    if (!state.files.length)
      $("#files-list").innerHTML =
        '<div class="empty-panel">Не удалось загрузить файлы. Нажмите «Обновить» (Alt+R).</div>';
  } finally {
    if (token === state.fileToken && state.view === "files") {
      state.fileBusy = false;
      setBusy(state.busy);
      $("#files-list").setAttribute("aria-busy", "false");
      $("#more-files").disabled = false;
      if (restoreMoreFocus && document.activeElement === document.body) {
        const target = state.fileNext
          ? $("#more-files")
          : [...main.querySelectorAll("#files-list .file-row")].at(-1);
        target?.focus({ preventScroll: true });
      }
    }
  }
}
async function openFile(key, opener) {
  state.drawerMemoryID = null;
  state.drawerFileKey = key;
  state.drawerTraceID = state.drawerRecordID = null;
  state.drawerConsolidation = false;
  const token = showDrawer("Файл", opener);
  $("#drawer-content").innerHTML =
    '<div class="loading-line" role="status">Загружаем файл…</div>';
  try {
    const result = await api("file?" + new URLSearchParams({ key }));
    if (token !== state.drawerToken) return;
    const f = result.file;
    $("#drawer-title").textContent = f.name;
    $("#drawer-content").innerHTML =
      `<p class="mono">${esc(f.key)}</p><div class="trace-meta"><span>${esc(f.mime || "Тип неизвестен")}</span><span>${esc(fileSize(f.size))}</span><span>${esc(date(f.modified_at))}</span></div>${f.conversation_id ? `<p class="mono muted">Разговор: ${esc(f.conversation_id)} · Артефакт: ${esc(f.artifact_id)}</p>` : ""}<p><a id="download-file" class="button" href="${esc(fileContentURL(key, true))}" download title="Скачать файл (Alt+Shift+S)" aria-keyshortcuts="Alt+Shift+S">Скачать <kbd>Alt ⇧ S</kbd></a></p>${result.preview_kind === "image" ? `<img class="file-preview" src="${esc(fileContentURL(key))}" alt="${esc(f.name)}"><p id="image-error" class="error hidden" role="alert">Не удалось показать изображение. Скачайте файл или откройте его ещё раз.</p>` : result.preview_kind === "text" ? `${result.truncated ? '<p class="muted">Показаны первые 256 КБ. Полный текст доступен при скачивании.</p>' : ""}<pre class="raw file-text">${esc(result.text)}</pre>` : '<p class="muted">Предпросмотр этого формата недоступен. Скачайте файл, чтобы открыть его.</p>'}`;
    $(".file-preview", $("#drawer-content"))?.addEventListener("error", () => {
      if (token === state.drawerToken)
        $("#image-error").classList.remove("hidden");
    });
  } catch (error) {
    if (token === state.drawerToken)
      $("#drawer-content").innerHTML =
        `<div class="error" role="alert">${esc(error.message)}</div><p class="muted">Закройте подробности и откройте файл ещё раз.</p>`;
  }
}

function showDrawer(title, opener) {
  state.drawerOpener = opener;
  $(".workspace").inert = true;
  $(".topbar").inert = true;
  const token = ++state.drawerToken;
  $("#drawer").classList.remove("hidden");
  $("#drawer-backdrop").classList.remove("hidden");
  $("#drawer-title").textContent = title;
  $("#drawer-content").innerHTML = "";
  $("#close-drawer").focus();
  return token;
}
function openRecord(id, opener) {
  state.drawerMemoryID = null;
  state.drawerFileKey = null;
  state.drawerTraceID = null;
  state.drawerRecordID = id;
  state.drawerConsolidation = false;
  let title = "Исходная запись",
    record;
  if (id.startsWith("outgoing:")) {
    record = state.data.outgoing.find((o) => o.id === id.slice(9));
    title = "Доставка";
  } else if (id.startsWith("turn:")) {
    const index = Number(id.slice(5));
    record = state.data.turns[index];
    title = `Запуск ${index + 1}`;
  } else if (id.startsWith("audio:")) {
    record = state.data.audio.find((r) => r.artifact_id === id.slice(6));
    title = "Данные распознавания";
  } else if (id === "analysis") {
    record = state.data.analysis;
    title = "Анализ сессии";
  } else {
    record = state.data.messages.find((m) => String(m.seq) === id);
    title = `Запись #${id}`;
  }
  showDrawer(title, opener);
  $("#drawer-content").innerHTML = json(record);
}
async function openTrace(id, opener) {
  state.drawerMemoryID = null;
  state.drawerFileKey = null;
  state.drawerTraceID = id;
  state.drawerRecordID = null;
  state.drawerConsolidation = false;
  state.routeTrace = id;
  history.replaceState(null, "", `#/session/${encodeURIComponent(state.id)}?${new URLSearchParams({ trace: id })}`);
  const token = showDrawer("Вызов", opener);
  $("#drawer-content").innerHTML =
    '<div class="loading-line" role="status">Загрузка…</div>';
  try {
    const t = await api(
      "trace?" + new URLSearchParams({ session_id: state.id, id }),
    );
    if (token !== state.drawerToken) return;
    $("#drawer-title").textContent = t.name || "Ответ модели";
    const request = t.input || {},
      out = t.output || {},
      msg = out.Message;
    const isModel = t.kind === "model" || t.kind === "analysis";
    $("#drawer-content").innerHTML =
      `<div class="trace-meta">${pill(t.status)}<span>Шаг ${t.step + 1}</span>${t.historical ? "<span>Историческая запись</span>" : `<span>Попытка ${t.attempt}</span><span>${esc(duration(t))}</span><span>${esc(date(t.started_at))}</span>`}${isModel ? `<span>Токены: ${out.InputTokens || 0} / ${out.OutputTokens || 0}</span>` : ""}</div><p class="mono trace-id">${esc(t.turn_id)}</p>${t.historical ? '<p class="muted">Контекст и время не сохранены.</p>' : ""}${t.error ? `<div class="error">${esc(t.error)}</div>` : ""}${isModel ? `${msg?.content ? `<h3>Ответ</h3>${messageText(msg.content, "drawer-response")}` : ""}${msg?.reasoning || msg?.Reasoning ? `<details class="trace-section" open><summary>Reasoning</summary><div class="prose">${esc(msg.reasoning || msg.Reasoning)}</div></details>` : ""}<details class="trace-section"><summary>JSON ответа</summary>${json(out)}</details>${request.messages ? `<h3>Контекст <small>${request.messages.length}</small></h3><div class="context-list">${request.messages.map((m, i) => `<details class="context-message"><summary><span class="context-role">${i + 1}. ${esc(m.role)}</span><span class="context-preview">${esc(excerpt(m.content, 100))}</span><span class="muted">${m.content?.length || 0}</span></summary><div class="context-body"><div class="prose">${esc(m.content)}</div>${m.tool_calls?.length ? json(m.tool_calls) : ""}${m.images?.length ? json(m.images) : ""}</div></details>`).join("")}</div><details class="trace-section"><summary>Доступные инструменты <small>${request.tools?.length || 0}</small></summary>${(request.tools || []).map((tool) => `<details class="context-message"><summary><span class="mono">${esc(tool.name)}</span></summary><div class="context-body"><p class="prose">${esc(tool.description)}</p>${json(tool.parameters)}</div></details>`).join("")}</details>` : ""}` : `<h3>Аргументы</h3>${json(request)}<h3>Результат</h3>${json(out)}`}<details class="trace-section"><summary>Полная запись трассировки</summary>${json(t)}</details>`;
  } catch (error) {
    if (token === state.drawerToken)
      $("#drawer-content").innerHTML =
        `<div class="error" role="alert">${esc(error.message)}</div>`;
  }
}

function closeDrawer(clearRoute = true) {
  $(".workspace").inert = false;
  $(".topbar").inert = false;
  const wasOpen = !$("#drawer").classList.contains("hidden");
  ++state.drawerToken;
  $("#drawer").classList.add("hidden");
  $("#drawer-backdrop").classList.add("hidden");
  if (wasOpen) {
    const opener = state.drawerOpener?.isConnected
      ? state.drawerOpener
      : state.drawerConsolidation
        ? $("#open-consolidation-log")
        : [
            ...main.querySelectorAll("[data-trace],[data-record],[data-file],[data-memory]"),
          ].find((el) =>
            state.drawerMemoryID
              ? el.dataset.memory === state.drawerMemoryID
              : state.drawerFileKey
                ? el.dataset.file === state.drawerFileKey
                : state.drawerRecordID
                  ? el.dataset.record === state.drawerRecordID
                  : el.dataset.trace === state.drawerTraceID,
          );
    (opener || main).focus();
  }
  state.drawerOpener = null;
  state.drawerConsolidation = false;
  if (clearRoute && state.routeTrace) {
    state.routeTrace = "";
    history.replaceState(null, "", `#/session/${encodeURIComponent(state.id)}`);
  }
}
$("#refresh").addEventListener("click", refresh);
$("#more-sessions").addEventListener("click", () => loadList(true));
let debounce;
$("#search").addEventListener("input", () => {
  clearTimeout(debounce);
  debounce = setTimeout(() => loadList(), 250);
});
$("#trigger").addEventListener("change", () => loadList());
$("#status").addEventListener("change", () => loadList());
main.addEventListener("toggle", async (event) => {
  const row = event.target;
  if (!row.open) return;
  const code = $(".code-source > code", row);
  if (!code || code.dataset.highlighted) return;
  code.dataset.highlighted = "true";
  const source = await formatJavaScript(code.textContent);
  code.textContent = source;
  if (source.length > 32 * 1024) return;
  try {
    code.innerHTML = javascriptToken(tokenizeJavaScript(source));
  } catch {
    // The plain source remains readable if tokenization fails.
  }
}, true);

main.addEventListener("click", (event) => {
  const toolsPeriod = event.target.closest("[data-tools-period]");
  if (toolsPeriod) {
    setToolsPeriod(toolsPeriod.dataset.toolsPeriod, {
      focusTab: toolsPeriod.dataset.toolsFocusTab === "true",
    });
    return;
  }
  if (event.target.closest("#tools-filter-clear")) {
    state.toolsFilter = "";
    const input = $("#tools-filter");
    if (input) input.value = "";
    updateToolsBreakdownOnly();
    input?.focus();
    announce("Фильтр инструментов сброшен");
    return;
  }
  const searchTab = event.target.closest("[data-search-tab]");
  if (searchTab) {
    setSearchTab(searchTab.dataset.searchTab);
    return;
  }
  const memoryTab = event.target.closest("[data-memory-tab]");
  if (memoryTab) {
    setMemoryTab(memoryTab.dataset.memoryTab);
    return;
  }
  const filterKind = event.target.closest("[data-filter-kind]");
  if (filterKind) {
    state.memoryKind = filterKind.dataset.filterKind;
    if ($("#memory-kind")) $("#memory-kind").value = state.memoryKind;
    state.memoryEntriesDirty = true;
    setMemoryTab("entries", { forceReload: true });
    $("#memory-kind")?.focus();
    announce(`Фильтр типа: ${memoryKinds[state.memoryKind] || state.memoryKind}`);
    return;
  }
  const consolidationBtn = event.target.closest("[data-consolidation-log]");
  if (consolidationBtn) {
    openConsolidationLog(consolidationBtn);
    return;
  }
  const tab = event.target.closest("[data-tab]");
  if (tab) {
    state.tab = tab.dataset.tab;
    render();
    return;
  }
  const record = event.target.closest("[data-record]");
  if (record) {
    openRecord(record.dataset.record, record);
    return;
  }
  const trace = event.target.closest("[data-trace]");
  if (trace) {
    openTrace(trace.dataset.trace, trace);
    return;
  }
  const memory = event.target.closest("[data-memory]");
  if (memory) {
    openMemory(memory.dataset.memory, memory);
    return;
  }
  if (event.target.closest("#more-memory")) {
    if (!state.memoryBusy) loadMemory(true);
    return;
  }
  const file = event.target.closest("[data-file]");
  if (file) {
    openFile(file.dataset.file, file);
    return;
  }
  if (event.target.closest("#more-files")) {
    if (!state.fileBusy) loadFiles(true);
    return;
  }
  if (event.target.closest("#more-messages")) {
    event.target.disabled = true;
    loadDetail(state.id, true);
  }
});
let fileDebounce, memoryDebounce;
main.addEventListener("change", (event) => {
  if (event.target.id === "show-other-tools") {
    state.showOtherTools = event.target.checked;
    updateToolVisibility();
  } else if (event.target.id === "memory-scope") {
    state.memoryScope = event.target.value;
    history.replaceState(null, "", memoryHash(state.memoryScope, state.memoryTab));
    ++state.memoryStatsToken;
    state.memoryStatsBusy = false;
    state.memoryStats = null;
    state.memoryStatsScope = null;
    state.memoryEntriesDirty = true;
    if (state.memoryTab === "analytics") {
      clearTimeout(memoryDebounce);
      ++state.refreshToken;
      ++state.memoryToken;
      state.memoryBusy = false;
      setBusy(false);
      resetMemoryEntriesView();
      loadMemoryStats(false);
    } else {
      ++state.refreshToken;
      setBusy(false);
      scheduleMemory();
    }
  } else if (event.target.id === "memory-kind") {
    state.memoryKind = event.target.value;
    scheduleMemory();
  }
});
main.addEventListener("input", (event) => {
  if (event.target.id === "tools-filter") {
    state.toolsFilter = event.target.value;
    updateToolsBreakdownOnly();
    return;
  }
  if (event.target.id === "memory-search") {
    state.memoryQuery = event.target.value;
    scheduleMemory();
    return;
  }
  if (event.target.id !== "file-prefix") return;
  state.filePrefix = event.target.value;
  clearTimeout(fileDebounce);
  ++state.fileToken;
  state.files = [];
  state.fileNext = "";
  $("#files-list").innerHTML =
    '<div class="loading-line" role="status">Загружаем файлы…</div>';
  $("#files-count").textContent = "";
  $("#more-files").classList.add("hidden");
  fileDebounce = setTimeout(() => loadFiles(), 250);
});
main.addEventListener("keydown", (event) => {
  if (
    event.isComposing ||
    event.keyCode === 229 ||
    event.repeat ||
    !event.target.matches("[role=tab]") ||
    !["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)
  )
    return;
  event.preventDefault();
  if (event.target.dataset.toolsPeriod) {
    let index = toolsPeriods.indexOf(state.toolsPeriod);
    index =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? toolsPeriods.length - 1
          : (index + (event.key === "ArrowRight" ? 1 : -1) + toolsPeriods.length) %
            toolsPeriods.length;
    setToolsPeriod(toolsPeriods[index], { focusTab: true });
    return;
  }
  if (event.target.dataset.searchTab) {
    let index = searchTabs.indexOf(state.searchTab);
    index =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? searchTabs.length - 1
          : (index + (event.key === "ArrowRight" ? 1 : -1) + searchTabs.length) %
            searchTabs.length;
    setSearchTab(searchTabs[index], { focusTab: true });
    return;
  }
  if (event.target.dataset.memoryTab) {
    let index = memoryTabs.indexOf(state.memoryTab);
    index =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? memoryTabs.length - 1
          : (index + (event.key === "ArrowRight" ? 1 : -1) + memoryTabs.length) %
            memoryTabs.length;
    setMemoryTab(memoryTabs[index], { focusTab: true });
    return;
  }
  let index = tabs.findIndex(([key]) => key === state.tab);
  index =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? tabs.length - 1
        : (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) %
          tabs.length;
  state.tab = tabs[index][0];
  render();
  $(`#tab-${state.tab}`).focus();
});
$("#close-drawer").addEventListener("click", () => closeDrawer());
$("#drawer-backdrop").addEventListener("click", () => closeDrawer());
document.addEventListener("keydown", (event) => {
  if (event.isComposing || event.keyCode === 229 || event.repeat) {
    if (
      (event.key === "Enter" || event.key === " ") &&
      event.target.closest("button,summary,#download-file,#nav-memory,#nav-search,#nav-tools,#show-other-tools")
    )
      event.preventDefault();
    return;
  }
  const drawerOpen = !$("#drawer").classList.contains("hidden");
  if (drawerOpen) {
    if (
      event.altKey &&
      event.shiftKey &&
      !event.metaKey &&
      !event.ctrlKey &&
      event.code === "KeyS"
    ) {
      const download = $("#download-file");
      if (download) {
        event.preventDefault();
        download.click();
      }
    }
    if (event.key === "Escape") {
      event.preventDefault();
      closeDrawer();
    }
    if (event.key === "Tab") {
      const focusable = [
        ...$("#drawer").querySelectorAll(
          'button,a,summary,input,select,[tabindex="0"]',
        ),
      ].filter((el) => el.getClientRects().length);
      const first = focusable[0],
        last = focusable.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }
    return;
  }
  if (
    (event.metaKey || event.ctrlKey) &&
    !event.shiftKey &&
    !event.altKey &&
    event.code === "KeyK"
  ) {
    event.preventDefault();
    if (state.view === "memory") {
      if (state.memoryTab !== "entries") setMemoryTab("entries");
      $("#memory-search").focus();
      $("#memory-search").select();
      return;
    }
    if (state.view === "files") {
      $("#file-prefix").focus();
      $("#file-prefix").select();
      return;
    }
    if (state.view === "tools") {
      const input = $("#tools-filter");
      if (input) {
        input.focus();
        input.select();
      }
      return;
    }
    if (!$("#search").getClientRects().length) {
      location.hash = "#/";
      route();
    }
    $("#search").focus();
    $("#search").select();
  }
  if (
    state.view === "tools" &&
    event.altKey &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    ["Digit1", "Digit2", "Digit3", "Digit4"].includes(event.code) &&
    !event.target.closest("input, textarea, select, [contenteditable]")
  ) {
    event.preventDefault();
    const idx = Number(event.code.slice(5)) - 1;
    setToolsPeriod(toolsPeriods[idx], { focusTab: true });
  }
  if (
    state.view === "search" &&
    event.altKey &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    (event.code === "Digit1" || event.code === "Digit2") &&
    !event.target.closest("input, textarea, select, [contenteditable]")
  ) {
    event.preventDefault();
    setSearchTab(event.code === "Digit1" ? "current" : "previous", { focusTab: true });
  }
  if (
    state.view === "memory" &&
    event.altKey &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    (event.code === "Digit1" || event.code === "Digit2") &&
    !event.target.closest("input, textarea, select, [contenteditable]")
  ) {
    event.preventDefault();
    setMemoryTab(event.code === "Digit1" ? "entries" : "analytics");
  }
  if (
    event.altKey &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    event.code === "KeyT" &&
    !event.target.closest("input:not(#show-other-tools), textarea, select, [contenteditable]")
  ) {
    const filter = $("#show-other-tools");
    if (filter) {
      event.preventDefault();
      filter.click();
    }
  }
  if (
    event.altKey &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    event.code === "KeyR"
  ) {
    event.preventDefault();
    if (!$("#refresh").disabled) refresh();
  }
});
if (!navigator.platform?.includes("Mac")) {
  $("#search-key").textContent = "Ctrl K";
  $("#refresh kbd").textContent = "Alt R";
} else $("#refresh kbd").textContent = "⌥ R";
window.addEventListener("hashchange", route);
loadList();
route();
setInterval(() => {
  if (
    state.view === "sessions" &&
    !document.hidden &&
    ![...main.querySelectorAll("audio")].some((a) => !a.paused) &&
    !state.busy &&
    $("#drawer").classList.contains("hidden")
  )
    refresh();
}, 10000);
