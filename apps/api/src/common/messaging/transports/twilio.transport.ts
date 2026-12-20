import {
  PermanentMessagingError,
  type MessagingTransport,
  type SentTextMessage,
  type TextChannel,
  type TextMessage,
} from '../messaging.types.js';

export interface TwilioOptions {
  account_sid: string;
  auth_token: string;
  /** Sender per channel: a phone number (+1...) or a Messaging Service SID (MG...); "" if not set up. */
  from: Record<TextChannel, string>;
}

/** Sends SMS and WhatsApp through Twilio's Messages API (https://www.twilio.com/docs/messaging/api/message-resource). */
export class TwilioTransport implements MessagingTransport {
  private readonly url: string;
  private readonly authorization: string;

  constructor(private readonly options: TwilioOptions) {
    this.url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(options.account_sid)}/Messages.json`;
    this.authorization = `Basic ${Buffer.from(`${options.account_sid}:${options.auth_token}`).toString('base64')}`;
  }

  async send(message: TextMessage): Promise<SentTextMessage> {
    const from = this.options.from[message.channel];
    if (!from) throw new PermanentMessagingError(`No Twilio sender is set up for ${message.channel}`);

    // WhatsApp addresses are the phone number with a "whatsapp:" prefix.
    const address = (value: string) => (message.channel === 'whatsapp' ? `whatsapp:${value}` : value);
    const form = new URLSearchParams({ To: address(message.to) });
    if (from.startsWith('MG')) form.set('MessagingServiceSid', from);
    else form.set('From', address(from));
    if (message.template) {
      form.set('ContentSid', message.template.content_sid);
      form.set('ContentVariables', JSON.stringify(message.template.variables));
    } else {
      form.set('Body', message.body);
    }

    const res = await fetch(this.url, {
      method: 'POST',
      headers: {
        authorization: this.authorization,
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
      },
      body: form,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      const reason = `Twilio responded ${res.status}: ${await res.text()}`;
      // 4xx (other than rate limiting) means the request itself is wrong (invalid or opted-out
      // number, bad credentials); 5xx and 429 may pass later.
      const permanent = res.status >= 400 && res.status < 500 && res.status !== 429;
      throw permanent ? new PermanentMessagingError(reason) : new Error(reason);
    }
    const body = (await res.json()) as { sid?: string };
    return { message_id: body.sid ?? null };
  }
}
