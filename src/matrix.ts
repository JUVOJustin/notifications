export interface ChannelInfo {
  id: string;
  label: string;
  description?: string;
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
