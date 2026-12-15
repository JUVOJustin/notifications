import type {
  DigestChange,
  PreferenceChange,
  PreferenceMatrix,
} from "./matrix.js";
import { preferenceStyle } from "./preference-style.js";
import {
  renderDigests,
  renderPreferences,
  translations,
} from "./preference-view.js";
import type { NotificationLabels } from "./preference-view.js";

export type {
  ChannelInfo,
  DigestChange,
  DigestSetting,
  PreferenceChange,
  PreferenceMatrix,
  SubscriptionRow,
} from "./matrix.js";

export type { NotificationLabels } from "./preference-view.js";

export type SavePreference = (
  change: PreferenceChange
) => Promise<PreferenceMatrix>;

export type SaveDigest = (change: DigestChange) => Promise<PreferenceMatrix>;

export interface NotificationPreferencesElement extends HTMLElement {
  /** Assign a fresh snapshot after loading a profile. Clear it to display the loading state. */
  matrix: PreferenceMatrix | undefined;
  /** Return the full, authoritative matrix. Omit to keep topic choices read-only. */
  save: SavePreference | undefined;
  /** Full profiles only. Omit to display read-only digest settings. */
  saveDigest: SaveDigest | undefined;
  /** Overrides the default interface text. Topic and channel names come from the snapshot. */
  labels: Partial<NotificationLabels>;
}

const preserveFocus = (
  root: ShadowRoot,
  content: HTMLDivElement,
  ...replacement: HTMLElement[]
) => {
  const active = root.activeElement;
  content.replaceChildren(...replacement);

  if (
    active instanceof HTMLInputElement ||
    active instanceof HTMLButtonElement ||
    active instanceof HTMLSelectElement
  ) {
    for (const input of content.querySelectorAll<
      HTMLInputElement | HTMLButtonElement | HTMLSelectElement
    >("input,button,select")) {
      if (input.name === active.name) {
        input.focus({ preventScroll: true });

        return;
      }
    }
  }
};

type Status = "failed" | "saving" | "saved" | "idle";

const createElementClass = (single: boolean) => {
  class Preferences
    extends HTMLElement
    implements NotificationPreferencesElement
  {
    static observedAttributes = ["disabled", "lang", "layout", "subscription"];

    readonly #expanded = new Set<string>();
    readonly #root = this.attachShadow({ mode: "open" });
    readonly #style = document.createElement("style");
    readonly #content = document.createElement("div");
    readonly #notice = document.createElement("p");

    #data?: PreferenceMatrix;
    #commit?: SavePreference;
    #commitDigest?: SaveDigest;
    #words: Partial<NotificationLabels> = {};
    #request?: symbol;
    #status: Status = "idle";
    #failed?: PreferenceChange | DigestChange;

    constructor() {
      super();
      const frame = document.createElement("div");
      frame.className = "frame";
      frame.part.add("frame");
      this.#notice.setAttribute("role", "status");
      this.#notice.part.add("status");
      this.#content.addEventListener("click", (event) => {
        if (this.#request) {
          event.preventDefault();
        }
      });
      frame.append(this.#notice, this.#content);
      this.#root.append(this.#style, frame);
    }

    connectedCallback() {
      // Preserve values assigned before customElements.define upgraded server-rendered markup.
      for (const key of ["matrix", "save", "saveDigest", "labels"] as const) {
        if (Object.hasOwn(this, key)) {
          const value = this[key];
          Reflect.deleteProperty(this, key);
          Reflect.set(this, key, value);
        }
      }

      this.#render();
    }

    attributeChangedCallback() {
      this.#render();
    }

    get labels() {
      return this.#words;
    }

    set labels(labels: Partial<NotificationLabels>) {
      this.#words = labels;
      this.#render();
    }

    get matrix() {
      return this.#data;
    }

    set matrix(matrix: PreferenceMatrix | undefined) {
      this.#expanded.clear();
      this.#data = matrix;
      this.#reset();
    }

    get save() {
      return this.#commit;
    }

    set save(save: SavePreference | undefined) {
      if (this.#commit !== save) {
        this.#commit = save;
        this.#reset();
      }
    }

    get saveDigest() {
      return this.#commitDigest;
    }

    set saveDigest(save: SaveDigest | undefined) {
      if (this.#commitDigest !== save) {
        this.#commitDigest = save;
        this.#reset();
      }
    }

    #reset() {
      this.#request = undefined;
      this.#status = "idle";
      this.#failed = undefined;
      this.#render();
    }

    async #persist<T extends PreferenceChange | DigestChange>(
      change: T,
      commit: ((patch: T) => Promise<PreferenceMatrix>) | undefined
    ) {
      if (!commit || this.#request || this.hasAttribute("disabled")) {
        return;
      }

      const request = Symbol("save");
      this.#request = request;
      this.#status = "saving";
      this.#failed = undefined;
      this.#content.querySelector(".problem")?.remove();
      this.#notice.className = "saving";
      this.#notice.textContent = translations(this, this.#words).saving;
      this.#content.setAttribute("aria-busy", "true");

      for (const field of this.#content.querySelectorAll(
        "input:enabled,select:enabled"
      )) {
        field.setAttribute("aria-disabled", "true");
      }

      try {
        const updated = await commit(change);

        if (this.#request !== request) {
          return;
        }

        this.#data = updated;
        this.#status = "saved";
      } catch {
        if (this.#request !== request) {
          return;
        }

        this.#status = "failed";
        this.#failed = change;
      }

      this.#request = undefined;
      this.#render();

      if (this.#status === "saved") {
        const event =
          "subscription" in change
            ? "notification-change"
            : "notification-digest-change";

        this.dispatchEvent(
          new CustomEvent<T>(event, {
            bubbles: true,
            composed: true,
            detail: change,
          })
        );
      }
    }

    #views(
      matrix: PreferenceMatrix,
      labels: Required<NotificationLabels>,
      locked: boolean
    ) {
      const pending = Boolean(this.#request);

      const singleId = single
        ? (this.getAttribute("subscription") ?? "")
        : undefined;

      const layout = this.getAttribute("layout");

      const view = renderPreferences(matrix, {
        labels,
        disabled: !this.#commit || locked,
        pending,
        single: singleId,
        failed:
          this.#failed && "subscription" in this.#failed
            ? this.#failed.subscription
            : undefined,
        stacked: single || layout === "list" || layout === "compact",
        expanded: layout === "compact" ? this.#expanded : undefined,
        change: (change) => this.#persist(change, this.#commit),
      });

      const digests = single
        ? undefined
        : renderDigests(matrix.channels, {
            labels,
            disabled: !this.#commitDigest || locked,
            pending,
            failed:
              this.#failed && "intervalMinutes" in this.#failed
                ? this.#failed.channel
                : undefined,
            change: (change) => this.#persist(change, this.#commitDigest),
          });

      return { view, digests };
    }

    #render() {
      if (!this.isConnected) {
        return;
      }

      const labels = translations(this, this.#words);
      const style = preferenceStyle(this.#data?.channels.length ?? 0);

      if (this.#style.textContent !== style) {
        this.#style.textContent = style;
      }

      this.#content.setAttribute(
        "aria-busy",
        String(Boolean(this.#request) || !this.#data)
      );
      this.#notice.className = this.#status;

      if (!this.#data) {
        this.#notice.textContent = labels.loading;
        preserveFocus(this.#root, this.#content);

        return;
      }

      const locked = this.hasAttribute("disabled");
      const { view, digests } = this.#views(this.#data, labels, locked);

      const editable =
        !locked &&
        ((view instanceof HTMLTableElement && this.#commit) ||
          (digests && this.#commitDigest));

      const hint = editable ? labels.automatic : labels.readOnly;
      const info = digests || view instanceof HTMLTableElement ? hint : "";
      this.#notice.textContent =
        this.#status === "idle" ? info : labels[this.#status];

      preserveFocus(
        this.#root,
        this.#content,
        ...(digests ? [digests] : []),
        view
      );
    }
  }

  return Preferences;
};

/** Call in a browser entry point. Safe to import during server-side rendering. */
export const registerNotificationElements = () => {
  const registry = globalThis.customElements;

  if (!registry) {
    return;
  }

  if (!registry.get("notification-preferences")) {
    registry.define("notification-preferences", createElementClass(false));
  }

  if (!registry.get("notification-subscription")) {
    registry.define("notification-subscription", createElementClass(true));
  }
};

declare global {
  interface HTMLElementTagNameMap {
    "notification-preferences": NotificationPreferencesElement;
    "notification-subscription": NotificationPreferencesElement;
  }
}
