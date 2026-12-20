import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfigService } from '../../config/env.config.js';
import { MessagingService } from './messaging.service.js';
import { MESSAGING_TRANSPORT, type MessagingTransport } from './messaging.types.js';
import { LogMessagingTransport } from './transports/log.transport.js';
import { TwilioTransport } from './transports/twilio.transport.js';

@Global()
@Module({
  providers: [
    {
      provide: MESSAGING_TRANSPORT,
      inject: [ConfigService],
      useFactory: (config: AppConfigService): MessagingTransport => {
        const provider = config.get('MESSAGING_PROVIDER', { infer: true });
        switch (provider) {
          case 'twilio':
            return new TwilioTransport({
              account_sid: config.get('TWILIO_ACCOUNT_SID', { infer: true }),
              auth_token: config.get('TWILIO_AUTH_TOKEN', { infer: true }),
              from: {
                sms: config.get('TWILIO_SMS_FROM', { infer: true }),
                whatsapp: config.get('TWILIO_WHATSAPP_FROM', { infer: true }),
              },
            });
          case 'log':
            return new LogMessagingTransport();
        }
      },
    },
    MessagingService,
  ],
  exports: [MessagingService],
})
export class MessagingModule {}
