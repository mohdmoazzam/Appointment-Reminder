import { Processor } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UnrecoverableError } from 'bullmq';
import { NOTIFICATION_QUEUES, TextNotificationMessageResolver, type TextNotificationMessage } from '../../common/constants.js';
import { PrismaService } from '../../common/database/prisma.service.js';
import type { NotificationEventPayloadMap } from '../../common/dtos/notifications.dto.js';
import { MessagingService } from '../../common/messaging/messaging.service.js';
import { PermanentMessagingError, type TextChannel, type TextMessage } from '../../common/messaging/messaging.types.js';
import type { AppConfigService } from '../../config/env.config.js';
import { ChannelProcessor, type DeliveryToSend } from './channel.processor.js';

type Resolver = (payload: unknown) => TextNotificationMessage;

/** Shared by the SMS and WhatsApp processors: renders the text and sends it through MessagingService. */
abstract class TextMessageProcessor extends ChannelProcessor {
  protected abstract readonly channel: TextChannel;

  constructor(
    prisma: PrismaService,
    private readonly messaging: MessagingService,
    private readonly config: AppConfigService,
  ) {
    super(prisma);
  }

  protected async deliver({ event, recipient_phone }: DeliveryToSend) {
    // queueNotification skips SMS/WhatsApp deliveries without a usable number.
    if (!recipient_phone) throw new UnrecoverableError('No phone number');

    const resolve = TextNotificationMessageResolver[event.event as keyof NotificationEventPayloadMap] as Resolver | undefined;
    if (!resolve) {
      throw new UnrecoverableError(`No text message for "${event.event}" in TextNotificationMessageResolver`);
    }
    const rendered = resolve(event.payload);

    const message: TextMessage = { channel: this.channel, to: recipient_phone, body: rendered.body };
    const content_sid = rendered.whatsapp_template
      ? String(this.config.get(rendered.whatsapp_template.content_sid_key, { infer: true }) || '')
      : '';
    if (this.channel === 'whatsapp' && rendered.whatsapp_template && content_sid) {
      message.template = { content_sid, variables: rendered.whatsapp_template.variables };
    }

    try {
      const sent = await this.messaging.send(message);
      return { provider_message_id: sent.message_id };
    } catch (error) {
      if (error instanceof PermanentMessagingError) throw new UnrecoverableError(error.message);
      throw error;
    }
  }
}

@Processor(NOTIFICATION_QUEUES.sms, { concurrency: 5 })
export class SmsProcessor extends TextMessageProcessor {
  protected readonly logger = new Logger(SmsProcessor.name);
  protected readonly channel = 'sms';

  constructor(prisma: PrismaService, messaging: MessagingService, @Inject(ConfigService) config: AppConfigService) {
    super(prisma, messaging, config);
  }
}

@Processor(NOTIFICATION_QUEUES.whatsapp, { concurrency: 5 })
export class WhatsAppProcessor extends TextMessageProcessor {
  protected readonly logger = new Logger(WhatsAppProcessor.name);
  protected readonly channel = 'whatsapp';

  constructor(prisma: PrismaService, messaging: MessagingService, @Inject(ConfigService) config: AppConfigService) {
    super(prisma, messaging, config);
  }
}
