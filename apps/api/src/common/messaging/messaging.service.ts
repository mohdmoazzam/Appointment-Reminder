import { Inject, Injectable } from '@nestjs/common';
import { MESSAGING_TRANSPORT, type MessagingTransport, type SentTextMessage, type TextMessage } from './messaging.types.js';

/**
 * Sends an SMS or WhatsApp message through the provider chosen by MESSAGING_PROVIDER (see
 * messaging.module.ts). Features don't call this: they go through NotificationService, whose
 * SMS/WhatsApp processors render the message and call this.
 */
@Injectable()
export class MessagingService {
  constructor(@Inject(MESSAGING_TRANSPORT) private readonly transport: MessagingTransport) {}

  /** Throws when the provider rejects it, so the caller can retry. */
  send(message: TextMessage): Promise<SentTextMessage> {
    return this.transport.send(message);
  }
}
