import type {
  ChannelInfo,
  PreferenceChange,
  PreferenceMatrix,
  SubscriptionRow,
} from "./matrix.js";

export interface NotificationLabels {
  preferences: string;
  topic: string;
  noChannels: string;
  active: string;
  loading: string;
  empty: string;
  unavailable: string;
  paused: string;
  required: string;
  readOnly: string;
  automatic: string;
  saving: string;
  saved: string;
  failed: string;
}

const english = {
  preferences: "Notification preferences",
  topic: "Topic",
  noChannels: "No channels selected",
  active: "Active",
  loading: "Loading preferences…",
  empty: "There are no subscriptions available.",
  unavailable: "Unavailable",
  paused: "Paused",
  required: "Required",
  readOnly: "These settings are read-only.",
  automatic: "Changes are saved automatically.",
  saving: "Saving changes…",
  saved: "Changes saved.",
  failed: "Couldn’t save your change. Please try again.",
} satisfies NotificationLabels;

const german = {
  preferences: "Benachrichtigungen",
  topic: "Thema",
  noChannels: "Kein Kanal ausgewählt",
  active: "Aktiv",
  loading: "Einstellungen werden geladen …",
  empty: "Es sind keine Abonnements verfügbar.",
  unavailable: "Nicht verfügbar",
  paused: "Pausiert",
  required: "Pflicht",
  readOnly: "Diese Einstellungen sind schreibgeschützt.",
  automatic: "Änderungen werden automatisch gespeichert.",
  saving: "Änderungen werden gespeichert …",
  saved: "Änderungen gespeichert.",
  failed: "Speichern fehlgeschlagen. Bitte versuche es erneut.",
} satisfies NotificationLabels;

export const translations = (
  host: HTMLElement,
  labels: Partial<NotificationLabels>
) => ({ ...(host.matches(":lang(de)") ? german : english), ...labels });

interface View {
  labels: NotificationLabels;
  disabled: boolean;
  pending: boolean;
  stacked: boolean;
  single?: string;
  expanded?: Set<string>;
  failed?: string;
  change: (patch: PreferenceChange) => void;
}

const element = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  text = ""
) => {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;

  return node;
};

const heading = (labels: NotificationLabels, channels: ChannelInfo[]) => {
  const head = element("thead");
  const row = head.insertRow();

  for (const title of [
    labels.topic,
    labels.active,
    ...channels.map(({ label }) => label),
  ]) {
    const cell = element("th", "", title);
    cell.scope = "col";
    row.append(cell);
  }

  return head;
};

const markSetting = (
  input: HTMLInputElement,
  label: HTMLLabelElement,
  channel: ChannelInfo | undefined,
  text: string
) => {
  const hint = element("span", "hint", text);
  hint.id = `${input.id}-hint`;
  input.setAttribute(
    "aria-describedby",
    [input.getAttribute("aria-describedby"), hint.id].filter(Boolean).join(" ")
  );

  if (channel) {
    input.before(hint);
  } else {
    label.append(hint);
  }
};

const choice = (
  row: SubscriptionRow,
  key: string,
  view: View,
  channel?: ChannelInfo
) => {
  const { labels, pending } = view;

  const setting = channel
    ? row.channels.find(({ id }) => id === channel.id)
    : row;

  const cell = element("td", channel ? "choice" : "master");

  if (!setting) {
    cell.className = "missing";
    const dash = element("span", "", "—");
    dash.setAttribute("aria-hidden", "true");
    cell.append(dash, element("span", "hidden", labels.unavailable));

    return cell;
  }

  const label = element("label");
  const input = element("input");
  input.type = "checkbox";
  input.id = key;
  input.name = JSON.stringify([row.id, channel?.id]);
  input.checked = setting.enabled;
  input.disabled =
    view.disabled || setting.required || Boolean(channel && !row.enabled);
  input.part.add(channel ? "channel" : "switch");
  label.htmlFor = key;
  const caption = element("span", "caption");
  const copy = element("span", "", channel?.label ?? labels.active);
  copy.prepend(element("span", "hidden", `${row.label} · `));
  caption.append(copy);
  copy.id = `${key}-caption`;
  input.setAttribute("aria-labelledby", copy.id);
  label.append(caption);

  if (channel?.description) {
    const description = element("span", "description", channel.description);
    description.id = `${key}-description`;
    caption.append(description);
    input.setAttribute("aria-describedby", description.id);
  }

  if (pending && !input.disabled) {
    input.setAttribute("aria-disabled", "true");
  }

  if (channel) {
    label.append(input);
  } else {
    input.setAttribute("role", "switch");
    input.setAttribute("switch", "");
    const track = element("span", "track");
    track.part.add("track");
    label.append(input, track);
  }

  if (setting.required || (!channel && !row.enabled)) {
    markSetting(
      input,
      label,
      channel,
      setting.required ? labels.required : labels.paused
    );
  }

  input.addEventListener("change", () => {
    if (input.disabled || pending) {
      input.checked = setting.enabled;

      return;
    }

    const patch = { subscription: row.id, enabled: input.checked };
    view.change(channel ? { ...patch, channel: channel.id } : patch);
  });

  cell.id = `${key}-cell`;
  cell.append(label);

  return cell;
};

const disclosure = (
  line: HTMLTableRowElement,
  row: SubscriptionRow,
  channels: ChannelInfo[],
  open: Set<string>,
  labels: NotificationLabels
) => {
  const button = element("button");
  button.type = "button";
  button.name = JSON.stringify([row.id]);
  button.part.add("disclosure");
  const controls = [...line.querySelectorAll(".choice")].map((cell) => cell.id);
  button.setAttribute("aria-controls", controls.join(" "));

  const selected = new Set(
    row.channels.flatMap((channel) => (channel.enabled ? [channel.id] : []))
  );

  const names = channels.flatMap((channel) =>
    selected.has(channel.id) ? [channel.label] : []
  );

  const summary = names.join(", ") || labels.noChannels;
  const title = element("span", "", row.label);
  const details = element("span", "description");
  title.id = `${controls[0]}-title`;
  details.id = `${controls[0]}-selected`;
  button.setAttribute("aria-labelledby", title.id);
  button.setAttribute("aria-describedby", details.id);
  button.append(title, details);

  const update = () => {
    const expanded = open.has(row.id);
    button.setAttribute("aria-expanded", String(expanded));
    line.classList.toggle("collapsed", !expanded);
    details.textContent = expanded ? (row.description ?? "") : summary;
  };

  button.addEventListener("click", () => {
    if (open.has(row.id)) {
      open.delete(row.id);
    } else {
      open.add(row.id);
    }

    update();
  });
  update();

  return button;
};

const topic = (
  row: SubscriptionRow,
  index: number,
  channels: ChannelInfo[],
  view: View
) => {
  const line = element("tr", row.enabled ? "topic" : "topic paused");
  line.part.add("topic");
  const title = element("th", "", row.label);
  title.scope = "row";

  if (row.description) {
    title.append(element("span", "description", row.description));
  }

  line.append(title, choice(row, `master-${index}`, view));

  for (const [position, channel] of channels.entries()) {
    line.append(choice(row, `ch-${index}-${position}`, view, channel));
  }

  if (view.expanded && line.querySelector(".choice")) {
    title.replaceChildren(
      disclosure(line, row, channels, view.expanded, view.labels)
    );
  }

  if (view.failed === row.id) {
    const problem = element("span", "problem", view.labels.failed);
    problem.setAttribute("aria-hidden", "true");
    title.append(problem);
  }

  return line;
};

const groupRows = (rows: SubscriptionRow[]) => {
  const groups = new Map<string, SubscriptionRow[]>();

  for (const row of rows) {
    const key = row.group ?? "";
    const entries = groups.get(key) ?? [];
    entries.push(row);
    groups.set(key, entries);
  }

  return groups;
};

export const renderPreferences = (matrix: PreferenceMatrix, view: View) => {
  const rows = matrix.subscriptions.filter(
    ({ id }) => view.single === undefined || view.single === id
  );

  if (!rows.length) {
    return element("p", "empty", view.labels.empty);
  }

  const { channels } = matrix;
  const table = element("table", view.stacked ? "list" : "matrix");
  table.part.add("table");
  table.append(
    element("caption", "hidden", view.labels.preferences),
    heading(view.labels, channels)
  );

  let index = 0;

  for (const [group, entries] of groupRows(rows)) {
    const body = table.createTBody();

    if (group && view.single === undefined) {
      const row = body.insertRow();
      row.className = "group";
      const title = element("th", "", group);
      title.part.add("group");
      title.scope = "rowgroup";
      title.colSpan = channels.length + 2;
      row.append(title);
    }

    for (const entry of entries) {
      body.append(topic(entry, index, channels, view));
      index += 1;
    }
  }

  return table;
};
