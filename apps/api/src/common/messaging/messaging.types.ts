export type TextChannel = 'sms' | 'whatsapp';

export interface TextMessage {
  channel: TextChannel;
  /** E.164, e.g. "+919876543210". */
  to: string;
  /** The message text. On WhatsApp it's only used when no template is given. */
  body: string;
  /**
   * An approved WhatsApp template (Twilio Content SID) and its numbered variables. Needed for
   * business-initiated WhatsApp messages outside the 24-hour customer-service window.
   */
  template?: { content_sid: string; variables: Record<string, string> };
}

export interface SentTextMessage {
  /** The provider's id for the message (Twilio's SM.../MM... sid), to trace it on their side. */
  message_id: string | null;
}

/**
 * One SMS/WhatsApp provider. MessagingService picks one from MESSAGING_PROVIDER; to add one,
 * implement this, add it to MESSAGING_PROVIDERS in env.config.ts and to the switch in
 * messaging.module.ts.
 */
export interface MessagingTransport {
  send(message: TextMessage): Promise<SentTextMessage>;
}

/** Injection token for the active MessagingTransport. */
export const MESSAGING_TRANSPORT = Symbol('MESSAGING_TRANSPORT');

/** The provider rejected the message in a way retrying won't fix (invalid number, opted out, bad credentials...). */
export class PermanentMessagingError extends Error {}
