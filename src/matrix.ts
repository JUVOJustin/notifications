export interface DigestChange {
  channel: string;
  /** Zero restores the channel's normal rules for new events. */
  intervalMinutes: number;
}

export interface DigestSetting {
  intervalMinutes: number;
  choices: readonly number[];
}

export interface ChannelInfo {
  id: string;
  label: string;
  description?: string;
  digest?: DigestSetting;
}

export interface SubscriptionRow {
  id: string;
  label: string;
  description?: string;
  group?: string;
  enabled: boolean;
  required: boolean;
  channels: { id: string; enabled: boolean; required: boolean }[];
}

export interface PreferenceMatrix {
  channels: ChannelInfo[];
  subscriptions: SubscriptionRow[];
}

export interface PreferenceChange {
  subscription: string;
  channel?: string;
  enabled: boolean;
}
