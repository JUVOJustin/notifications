import { createPreferenceStore } from "@juvojustin/notifications/preferences";
import type {
  DigestChange,
  PreferenceChange,
  PreferenceMatrix,
  SaveDigest,
  SavePreference,
} from "@juvojustin/notifications/preferences";

import { preferenceStyle } from "./preference-style.js";
import {
  renderDigests,
  renderPreferences,
  translations,
} from "./preference-view.js";
import type { NotificationLabels } from "./preference-view.js";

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

    readonly #profile = createPreferenceStore();
    #commit?: SavePreference;
    #commitDigest?: SaveDigest;
    #words: Partial<NotificationLabels> = {};
    constructor() {
      super();
      const frame = document.createElement("div");
      frame.className = "frame";
      frame.part.add("frame");
      this.#notice.setAttribute("role", "status");
      this.#notice.part.add("status");
      this.#content.addEventListener("click", (event) => {
        if (this.#profile.getSnapshot().status === "saving") {
          event.preventDefault();
        }
      });
      this.#profile.subscribe(() => {
        if (this.#profile.getSnapshot().status === "saving") {
          this.#markSaving();
        } else {
          this.#render();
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
      return this.#profile.getSnapshot().matrix;
    }

    set matrix(matrix: PreferenceMatrix | undefined) {
      this.#expanded.clear();
      this.#reset(matrix);
    }

    get save() {
      return this.#commit;
    }

    set save(save: SavePreference | undefined) {
      if (this.#commit !== save) {
        this.#commit = save;
        this.#reset(this.matrix);
      }
    }

    get saveDigest() {
      return this.#commitDigest;
    }

    set saveDigest(save: SaveDigest | undefined) {
      if (this.#commitDigest !== save) {
        this.#commitDigest = save;
        this.#reset(this.matrix);
      }
    }

    #reset(matrix: PreferenceMatrix | undefined) {
      this.#profile.replace({
        matrix,
        save: this.#commit,
        saveDigest: this.#commitDigest,
      });
    }

    #markSaving() {
      this.#content.querySelector(".problem")?.remove();
      this.#notice.className = "saving";
      this.#notice.textContent = translations(this, this.#words).saving;
      this.#content.setAttribute("aria-busy", "true");

      for (const field of this.#content.querySelectorAll(
        "input:enabled,select:enabled"
      )) {
        field.setAttribute("aria-disabled", "true");
      }
    }

    async #persist(change: PreferenceChange | DigestChange) {
      if (
        !this.hasAttribute("disabled") &&
        (await this.#profile.update(change))
      ) {
        const event =
          "subscription" in change
            ? "notification-change"
            : "notification-digest-change";

        this.dispatchEvent(
          new CustomEvent(event, {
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
      const state = this.#profile.getSnapshot();
      const pending = state.status === "saving";
      const failed = state.status === "failed" ? state.change : undefined;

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
          failed && "subscription" in failed ? failed.subscription : undefined,
        stacked: single || layout === "list" || layout === "compact",
        expanded: layout === "compact" ? this.#expanded : undefined,
        change: (change) => this.#persist(change),
      });

      const digests = single
        ? undefined
        : renderDigests(matrix.channels, {
            labels,
            disabled: !this.#commitDigest || locked,
            pending,
            failed:
              failed && "intervalMinutes" in failed
                ? failed.channel
                : undefined,
            change: (change) => this.#persist(change),
          });

      return { view, digests };
    }

    #render() {
      if (!this.isConnected) {
        return;
      }

      const labels = translations(this, this.#words);
      const { matrix, status } = this.#profile.getSnapshot();
      const style = preferenceStyle(matrix?.channels.length ?? 0);

      if (this.#style.textContent !== style) {
        this.#style.textContent = style;
      }

      this.#content.setAttribute(
        "aria-busy",
        String(status === "saving" || !matrix)
      );
      this.#notice.className = status;

      if (!matrix) {
        this.#notice.textContent = labels.loading;
        preserveFocus(this.#root, this.#content);

        return;
      }

      const locked = this.hasAttribute("disabled");
      const { view, digests } = this.#views(matrix, labels, locked);

      const editable =
        !locked &&
        ((view instanceof HTMLTableElement && this.#commit) ||
          (digests && this.#commitDigest));

      const hint = editable ? labels.automatic : labels.readOnly;
      const info = digests || view instanceof HTMLTableElement ? hint : "";
      this.#notice.textContent = status === "idle" ? info : labels[status];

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
