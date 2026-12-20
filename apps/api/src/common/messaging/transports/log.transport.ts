import { Logger } from '@nestjs/common';
import type { MessagingTransport, SentTextMessage, TextMessage } from '../messaging.types.js';

/** Doesn't send anything: logs the message instead. For local development and tests. */
export class LogMessagingTransport implements MessagingTransport {
  private readonly logger = new Logger('Messaging');

  send(message: TextMessage): Promise<SentTextMessage> {
    const template = message.template ? ` (template ${message.template.content_sid})` : '';
    this.logger.log(`${message.channel} to ${message.to}${template}: ${message.body}`);
    return Promise.resolve({ message_id: null });
  }
}
