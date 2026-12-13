import { NotImplementedError, toPlainText } from "chat";
import type { Adapter, AdapterPostableMessage } from "chat";

export type Recording = { threadId: string } & (
  | { kind: "message"; message: AdapterPostableMessage }
  | { kind: "object"; objectKind: string; data: unknown }
);

export interface RecordingOptions {
  name?: string;
  /** Called on every attempt. Throw to simulate rejection or uncertainty. */
  onPost?: (record: Recording) => void | Promise<void>;
}

const unsupported = () => {
  throw new NotImplementedError(
    "Recording adapter only supports outbound notifications"
  );
};

/** In-memory Chat SDK test adapter. No network, persistence or message history. */
export const recordingAdapter = ({
  name = "record",
  onPost,
}: RecordingOptions = {}) => {
  const attempts: Recording[] = [];
  const posts: Recording[] = [];

  const post = async (record: Recording) => {
    attempts.push(record);
    await onPost?.(record);
    posts.push(record);

    return { threadId: record.threadId, id: crypto.randomUUID(), raw: record };
  };

  return {
    name,
    userName: "Recorder",
    persistThreadHistory: false,
    attempts,
    posts,
    encodeThreadId: (id: string) => `${name}:${id}`,
    decodeThreadId: (threadId: string) => threadId.slice(name.length + 1),
    channelIdFromThreadId: (id: string) => id,
    initialize: () => Promise.resolve(),
    handleWebhook: () => Promise.resolve(new Response(null, { status: 404 })),
    postMessage: (threadId: string, message: AdapterPostableMessage) =>
      post({ threadId, kind: "message", message }),
    postObject: (threadId, objectKind, data) =>
      post({ threadId, kind: "object", objectKind, data }),
    renderFormatted: toPlainText,
    addReaction: unsupported,
    removeReaction: unsupported,
    deleteMessage: unsupported,
    editMessage: unsupported,
    fetchMessages: unsupported,
    fetchThread: unsupported,
    parseMessage: unsupported,
    startTyping: unsupported,
    stream: unsupported,
  } satisfies Adapter<string, Recording> & {
    attempts: Recording[];
    posts: Recording[];
  };
};
