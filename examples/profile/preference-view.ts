import type {
  ChannelInfo,
  DigestChange,
  PreferenceChange,
  PreferenceMatrix,
  SubscriptionRow,
} from "@juvojustin/notifications/preferences";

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
  digests?: string;
  digestHint?: string;
  digestInterval?: (minutes: number) => string;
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
  digests: "Notification summaries",
  digestHint: "Choose how often to receive a summary of new notifications.",
  digestInterval: (minutes) => {
    switch (minutes) {
      case 0: {
        return "No summary";
      }

      case 1: {
        return "Every minute";
      }

      case 60: {
        return "Hourly";
      }

      default: {
        return `Every ${minutes} minutes`;
      }
    }
  },
} satisfies Required<NotificationLabels>;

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
  digests: "Zusammenfassungen",
  digestHint: "Wähle, wie oft du neue Hinweise gesammelt erhalten möchtest.",
  digestInterval: (minutes) => {
    switch (minutes) {
      case 0: {
        return "Ohne Zusammenfassung";
      }

      case 1: {
        return "Jede Minute";
      }

      case 60: {
        return "Stündlich";
      }

      default: {
        return `Alle ${minutes} Minuten`;
      }
    }
  },
} satisfies Required<NotificationLabels>;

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

interface DigestView {
  labels: Required<NotificationLabels>;
  disabled: boolean;
  pending: boolean;
  failed?: string;
  change: (patch: DigestChange) => void;
}

export const renderDigests = (channels: ChannelInfo[], view: DigestView) => {
  const fields = element("div", "digest-fields");
  const { labels } = view;
  const hint = element("p", "description", labels.digestHint);
  hint.id = "digest-hint";

  for (const [index, channel] of channels.entries()) {
    const { digest } = channel;

    if (!digest || digest.choices.length < 2) {
      continue;
    }

    const field = element("div", "digest-field");
    const label = element("label", "", channel.label);
    const select = element("select");
    select.part.add("digest");
    select.id = `digest-${index}`;
    select.name = JSON.stringify({ digest: channel.id });
    select.disabled = view.disabled;
    select.setAttribute("aria-describedby", hint.id);
    label.htmlFor = select.id;

    if (view.pending && !select.disabled) {
      select.setAttribute("aria-disabled", "true");
    }

    for (const minutes of digest.choices) {
      const option = element("option", "", labels.digestInterval(minutes));
      option.value = String(minutes);
      select.append(option);
    }

    let displayed = String(digest.intervalMinutes);
    select.value = displayed;
    select.addEventListener("change", () => {
      // Some browsers move through options with arrow keys while another save owns the profile.
      if (select.disabled || select.hasAttribute("aria-disabled")) {
        select.value = displayed;

        return;
      }

      displayed = select.value;
      view.change({ channel: channel.id, intervalMinutes: Number(displayed) });
    });

    field.append(label, select);

    if (view.failed === channel.id) {
      const problem = element("span", "problem", labels.failed);
      problem.setAttribute("aria-hidden", "true");
      field.append(problem);
    }

    fields.append(field);
  }

  if (!fields.childElementCount) {
    return;
  }

  const section = element("fieldset", "digests");
  section.part.add("digests");
  const body = element("div", "digest-body");
  body.append(hint, fields);
  section.append(element("legend", "", labels.digests), body);

  return section;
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
