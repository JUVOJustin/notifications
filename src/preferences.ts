import type {
  DigestChange,
  PreferenceChange,
  PreferenceMatrix,
} from "./matrix.js";

export type {
  ChannelInfo,
  DigestChange,
  DigestSetting,
  PreferenceChange,
  PreferenceMatrix,
  SubscriptionRow,
} from "./matrix.js";

export type SavePreference = (
  change: PreferenceChange
) => Promise<PreferenceMatrix>;

export type SaveDigest = (change: DigestChange) => Promise<PreferenceMatrix>;

export interface PreferenceStoreOptions {
  matrix?: PreferenceMatrix;
  save?: SavePreference;
  saveDigest?: SaveDigest;
}

type Change = PreferenceChange | DigestChange;

export type PreferenceSnapshot =
  | { status: "idle"; matrix?: PreferenceMatrix }
  | {
      status: "saving" | "failed" | "saved";
      matrix: PreferenceMatrix;
      change: Change;
    };

const editable = (matrix: PreferenceMatrix, change: Change) => {
  if ("subscription" in change) {
    const row = matrix.subscriptions.find(
      ({ id }) => id === change.subscription
    );

    if (change.channel === undefined) {
      return row?.required === false;
    }

    return Boolean(
      row?.enabled &&
      row.channels.some(
        ({ id, required }) => id === change.channel && !required
      )
    );
  }

  const digest = matrix.channels.find(
    ({ id }) => id === change.channel
  )?.digest;

  return Boolean(
    digest &&
    digest.choices.length > 1 &&
    digest.choices.includes(change.intervalMinutes)
  );
};

/** Create one store per signed-in user and context. Treat published snapshots as immutable. */
export const createPreferenceStore = (initial: PreferenceStoreOptions = {}) => {
  let { save, saveDigest } = initial;
  let state: PreferenceSnapshot = { status: "idle", matrix: initial.matrix };
  const listeners = new Set<() => void>();

  const publish = (next: PreferenceSnapshot) => {
    state = next;

    for (const listener of listeners) {
      listener();
    }
  };

  const canUpdate = (change: Change) =>
    Boolean(
      state.matrix &&
      state.status !== "saving" &&
      ("subscription" in change ? save : saveDigest) &&
      editable(state.matrix, change)
    );

  const update = async (change: Change) => {
    const { matrix } = state;

    if (!(matrix && canUpdate(change))) {
      return false;
    }

    const pending = { status: "saving", matrix, change } as const;
    publish(pending);

    // A listener can replace the store state synchronously, even before the request.
    if (state !== pending) {
      return false;
    }

    let updated: PreferenceMatrix | undefined;

    try {
      updated = await ("subscription" in change
        ? save?.(change)
        : saveDigest?.(change));
    } catch {
      updated = undefined;
    }

    if (state !== pending) {
      return false;
    }

    if (!updated) {
      publish({ status: "failed", matrix, change });

      return false;
    }

    publish({ status: "saved", matrix: updated, change });

    return true;
  };

  return {
    canUpdate,
    getSnapshot: () => state,
    replace(options: PreferenceStoreOptions) {
      ({ save, saveDigest } = options);
      publish({ status: "idle", matrix: options.matrix });
    },
    subscribe(listener: () => void) {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    update,
  };
};
