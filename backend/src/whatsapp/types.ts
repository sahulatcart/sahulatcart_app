import type { MessageType } from '@app/shared';

// Subset of the Meta WhatsApp Cloud API webhook payload we consume.
export interface WebhookPayload {
  object?: string;
  entry?: WebhookEntry[];
}
export interface WebhookEntry {
  id?: string; // the WABA id — the only routing key account-level fields carry
  time?: number;
  changes?: WebhookChange[];
}
export interface WebhookChange {
  field?: string;
  value?: WebhookValue;
}
export interface WebhookValue {
  messaging_product?: string;
  metadata?: { display_phone_number?: string; phone_number_id?: string };
  contacts?: { profile?: { name?: string }; wa_id?: string }[];
  messages?: RawMessage[];
  statuses?: RawStatus[];
  /** `smb_message_echoes`: what the merchant sent from the WhatsApp Business app on the same number. */
  message_echoes?: RawEcho[];
}
/** What a message says, whoever sent it. */
export interface RawContent {
  id: string;
  timestamp?: string;
  type: string;
  text?: { body?: string };
  image?: { caption?: string; id?: string };
  interactive?: {
    button_reply?: { id?: string; title?: string };
    list_reply?: { id?: string; title?: string };
  };
  button?: { text?: string };
  [k: string]: unknown;
}
export interface RawMessage extends RawContent {
  from: string;
}
/** `from` is the shop's own number; `to` is missing when Meta has no phone number for the buyer. */
export interface RawEcho extends RawContent {
  from?: string;
  to?: string;
}
export interface RawStatus {
  id: string;
  status: string; // sent | delivered | read | failed
  recipient_id?: string;
  timestamp?: string;
}

// Normalized (pure) view the processor works with.
export interface NormalizedMessage {
  /** Website only: written before the buyer had seen the bot's last message ("haan" twice in a row). */
  early?: boolean;
  waMessageId: string;
  from: string;
  type: MessageType;
  rawType: string;
  text: string | null;
  profileName: string | null;
  raw: RawMessage;
}
/** A message the merchant sent to a buyer from the WhatsApp Business app (never one we sent). */
export interface NormalizedEcho {
  waMessageId: string;
  to: string;
  type: MessageType;
  rawType: string;
  text: string | null;
  raw: RawEcho;
}
export interface NormalizedStatus {
  waMessageId: string;
  status: 'sent' | 'delivered' | 'read' | 'failed';
}
/** A change whose field is not `messages`: quality, account and template events (M3). */
export interface AccountEvent {
  field: string;
  wabaId: string;
  entryTime: number | null;
  value: Record<string, unknown>;
}
export interface ParsedChange {
  phoneNumberId: string;
  messages: NormalizedMessage[];
  statuses: NormalizedStatus[];
  echoes: NormalizedEcho[];
}
