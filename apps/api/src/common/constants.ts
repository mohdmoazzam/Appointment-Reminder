import type { Env } from '../config/env.config.js';
import type { notification_channel } from './database/prisma/generated/client.js';
import type { NotificationEventPayloadMap } from './dtos/notifications.dto.js';
import { NotificationEventsEnum } from './enums.js';

export interface InAppNotificationMessage {
  title: string;
  body: string;
  /** Web app path to open when it's clicked. */
  link?: string;
}

type InAppResolvers = {
  [E in keyof NotificationEventPayloadMap]?: (payload: NotificationEventPayloadMap[E]) => InAppNotificationMessage;
};

/**
 * The in-app text for each event that has the in_app channel (NotificationChannelsForEvent).
 * A delivery for an event missing here fails with a clear error.
 */
export const InAppNotificationMessageResolver: InAppResolvers = {
  [NotificationEventsEnum.ONLINE_BOOKING_RECEIVED]: (payload) => ({
    title: 'New online booking',
    body: `${payload.customer_name} booked ${payload.service_name} with ${payload.staff_name} for ${payload.when}.`,
    link: '/appointments',
  }),
};

/** What an SMS / WhatsApp message says. */
export interface TextNotificationMessage {
  body: string;
  /**
   * The approved WhatsApp template to use instead of `body`, when its Content SID is configured
   * (setting `content_sid_key`); `variables` fill its {{1}}, {{2}}... placeholders.
   */
  whatsapp_template?: { content_sid_key: keyof Env; variables: Record<string, string> };
}

type TextResolvers = {
  [E in keyof NotificationEventPayloadMap]?: (payload: NotificationEventPayloadMap[E]) => TextNotificationMessage;
};

/**
 * The SMS/WhatsApp text for each event that has the sms or whatsapp channel
 * (NotificationChannelsForEvent). A delivery for an event missing here fails with a clear error.
 */
export const TextNotificationMessageResolver: TextResolvers = {
  [NotificationEventsEnum.APPOINTMENT_REMINDER]: (payload) => ({
    body:
      `Hi ${payload.customer_first_name}, this is a reminder of your ${payload.service_name} ` +
      `with ${payload.staff_name} at ${payload.business_name} on ${payload.when}.`,
    // Create the template in Twilio with these placeholders, in this order.
    whatsapp_template: {
      content_sid_key: 'TWILIO_WHATSAPP_REMINDER_CONTENT_SID',
      variables: {
        '1': payload.customer_first_name,
        '2': payload.service_name,
        '3': payload.staff_name,
        '4': payload.business_name,
        '5': payload.when,
      },
    },
  }),
};

/** One BullMQ queue per channel. */
export const NOTIFICATION_QUEUES = {
  email: 'notifications-email',
  in_app: 'notifications-in_app',
  sms: 'notifications-sms',
  whatsapp: 'notifications-whatsapp',
} as const satisfies Record<notification_channel, string>;

/** Delayed jobs, one per appointment and reminder offset, that fire when a reminder is due. */
export const REMINDER_QUEUE = 'appointment-reminders';

/**
 * A reminder job only queues the notification (which has its own retries), so it rarely fails;
 * a few retries cover a database hiccup at the moment it fires.
 */
export const REMINDER_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 30_000 },
  removeOnComplete: { age: 7 * 24 * 3600 },
  removeOnFail: { age: 30 * 24 * 3600 },
} as const;

/** Retries for a delivery: 5 tries, waiting 10s, 20s, 40s, 80s between them. */
export const NOTIFICATION_JOB_OPTIONS = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 10_000 },
  removeOnComplete: { age: 7 * 24 * 3600 },
  removeOnFail: { age: 30 * 24 * 3600 },
} as const;
