// Shared API contracts between server and web frontend.

export type Lang = "zh-CN" | "en";
export type ReminderKind = "once" | "repeat";
export type ReminderSource = "self" | "qr";
export type ReminderStatus = "armed" | "repeating" | "done" | "stopped";

export interface MeResponse {
  username: string;
  nickname: string;
  email: string | null;
  lang: Lang;
  remindersEnabled: boolean;
  accountStatus: "active" | "disabled";
  publicId: string;
  subscriptions: number;
  createdAt: number;
  qrIntervalMin: number;
  qrMessage: string;
  qrEventLimit: number;
}

export interface ActiveReminder {
  id: number;
  kind: ReminderKind;
  source: ReminderSource;
  status: ReminderStatus;
  fireCount: number;
  intervalMin: number | null;
  nextFireAt: number;
  deadlineAt: number | null;
  createdAt: number;
}

export interface HistoryItem {
  id: number;
  reminderId: number;
  type: "created" | "fired" | "done" | "snooze" | "stopped";
  source: ReminderSource;
  kind: ReminderKind;
  at: number;
}

export interface ConfigResponse {
  vapidPublicKey: string;
  captchaSitekey: string | null;
  defaults: { onceMin: number; repeatMin: number };
  minIntervalMin: number;
  qrEventMax: number;
}

export interface ScanInfo {
  nickname: string;
  remindersEnabled: boolean;
  triggerDisabled: boolean;
  disabledReason: "off" | "event_limit" | "cooldown" | "no_active" | "unavailable" | null;
  cooldownUntil: number | null;
  hasActive: boolean;
  message: string;
}

export interface ApiError {
  error: string;
  message?: string;
}

export type ApiResponse<T> = T | ApiError;
