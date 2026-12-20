import { ConfigService } from '@nestjs/config';

export interface Env {
  NODE_ENV: 'development' | 'production' | 'test';
  PORT: number;
  CORS_ORIGIN: string;
  DATABASE_URL: string;
  JWT_SECRET: string;
  JWT_ACCESS_TTL_SECONDS: number;
  REFRESH_TOKEN_TTL_DAYS: number;
  INVITE_TTL_DAYS: number;
  APP_URL: string;
  STORAGE_PROVIDER: StorageProvider;
  CLOUDINARY_CLOUD_NAME: string;
  CLOUDINARY_API_KEY: string;
  CLOUDINARY_API_SECRET: string;
  CLOUDINARY_FOLDER: string;
  MAIL_PROVIDER: MailProvider;
  MAIL_FROM_EMAIL: string;
  MAIL_FROM_NAME: string;
  BREVO_API_KEY: string;
  REDIS_URL: string;
  QUEUE_PREFIX: string;
  MESSAGING_PROVIDER: MessagingProvider;
  TWILIO_ACCOUNT_SID: string;
  TWILIO_AUTH_TOKEN: string;
  /** SMS sender: a Twilio phone number (+1...) or a Messaging Service SID (MG...). */
  TWILIO_SMS_FROM: string;
  /** WhatsApp sender: a WhatsApp-enabled Twilio number (+1...) or a Messaging Service SID (MG...). */
  TWILIO_WHATSAPP_FROM: string;
  /**
   * Approved WhatsApp template (Content SID, HX...) for reminders, "" when unset. WhatsApp only
   * delivers free text inside a 24-hour customer-service window, so production needs a template;
   * without one the plain text is sent (fine for the Twilio sandbox).
   */
  TWILIO_WHATSAPP_REMINDER_CONTENT_SID: string;
  /** How long before an appointment reminders go out, in minutes, largest first, e.g. [1440, 120]. */
  REMINDER_OFFSETS_MINUTES: number[];
  /** Channels reminders are sent on. */
  REMINDER_CHANNELS: ReminderChannel[];
}

/** "log" only prints emails to the console (development, tests). */
export const MAIL_PROVIDERS = ['brevo', 'log'] as const;
export type MailProvider = (typeof MAIL_PROVIDERS)[number];

/** Where uploaded files are kept. To add one (e.g. "s3"), see StorageDriver in common/storage/storage.types.ts. */
export const STORAGE_PROVIDERS = ['cloudinary'] as const;
export type StorageProvider = (typeof STORAGE_PROVIDERS)[number];

/** "log" only prints SMS/WhatsApp messages to the console (development, tests). */
export const MESSAGING_PROVIDERS = ['twilio', 'log'] as const;
export type MessagingProvider = (typeof MESSAGING_PROVIDERS)[number];

export const REMINDER_CHANNELS = ['whatsapp', 'sms'] as const;
export type ReminderChannel = (typeof REMINDER_CHANNELS)[number];

/** Use this type when injecting config so `config.get(key, { infer: true })` is typed. */
export type AppConfigService = ConfigService<Env, true>;

const NODE_ENVS: Env['NODE_ENV'][] = ['development', 'production', 'test'];

export function validateEnv(raw: Record<string, unknown>): Env {
  const errors: string[] = [];

  const str = (key: keyof Env, fallback?: string): string => {
    const value = raw[key] ?? fallback;
    if (typeof value !== 'string' || value.trim() === '') {
      errors.push(`${key} is required`);
      return '';
    }
    return value;
  };

  const int = (key: keyof Env, fallback: string): number => {
    const value = Number(str(key, fallback));
    if (!Number.isInteger(value) || value <= 0) {
      errors.push(`${key} must be a positive integer`);
    }
    return value;
  };

  const nodeEnv = str('NODE_ENV', 'development') as Env['NODE_ENV'];
  if (!NODE_ENVS.includes(nodeEnv)) {
    errors.push(`NODE_ENV must be one of ${NODE_ENVS.join(', ')}`);
  }

  const port = Number(str('PORT', '3000'));
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    errors.push('PORT must be a valid port number');
  }

  const mailProvider = str('MAIL_PROVIDER', 'log') as MailProvider;
  if (!MAIL_PROVIDERS.includes(mailProvider)) {
    errors.push(`MAIL_PROVIDER must be one of ${MAIL_PROVIDERS.join(', ')}`);
  }

  const storageProvider = str('STORAGE_PROVIDER', 'cloudinary') as StorageProvider;
  if (!STORAGE_PROVIDERS.includes(storageProvider)) {
    errors.push(`STORAGE_PROVIDER must be one of ${STORAGE_PROVIDERS.join(', ')}`);
  }
  const cloudinary = storageProvider === 'cloudinary';

  const messagingProvider = str('MESSAGING_PROVIDER', 'log') as MessagingProvider;
  if (!MESSAGING_PROVIDERS.includes(messagingProvider)) {
    errors.push(`MESSAGING_PROVIDER must be one of ${MESSAGING_PROVIDERS.join(', ')}`);
  }
  const twilio = messagingProvider === 'twilio';

  // "1440, 120" -> [1440, 120], largest first, without duplicates.
  const reminderOffsets = [
    ...new Set(
      str('REMINDER_OFFSETS_MINUTES', '1440,120')
        .split(',')
        .map((part) => Number(part.trim())),
    ),
  ].sort((a, b) => b - a);
  if (reminderOffsets.some((minutes) => !Number.isInteger(minutes) || minutes <= 0)) {
    errors.push('REMINDER_OFFSETS_MINUTES must be positive whole minutes separated by commas, e.g. 1440,120');
  }

  const reminderChannels = [
    ...new Set(
      str('REMINDER_CHANNELS', 'whatsapp,sms')
        .split(',')
        .map((part) => part.trim()),
    ),
  ] as ReminderChannel[];
  if (reminderChannels.some((channel) => !REMINDER_CHANNELS.includes(channel))) {
    errors.push(`REMINDER_CHANNELS must be a comma-separated list of ${REMINDER_CHANNELS.join(', ')}`);
  }

  /** Optional settings: "" when unset. */
  const optional = (key: keyof Env): string => {
    const value = raw[key];
    return typeof value === 'string' ? value.trim() : '';
  };

  const env: Env = {
    NODE_ENV: nodeEnv,
    PORT: port,
    CORS_ORIGIN: str('CORS_ORIGIN', 'http://localhost:5173'),
    DATABASE_URL: str('DATABASE_URL'),
    JWT_SECRET: str('JWT_SECRET'),
    JWT_ACCESS_TTL_SECONDS: int('JWT_ACCESS_TTL_SECONDS', '900'),
    REFRESH_TOKEN_TTL_DAYS: int('REFRESH_TOKEN_TTL_DAYS', '30'),
    INVITE_TTL_DAYS: int('INVITE_TTL_DAYS', '7'),
    APP_URL: str('APP_URL', 'http://localhost:5173'),
    STORAGE_PROVIDER: storageProvider,
    CLOUDINARY_CLOUD_NAME: cloudinary ? str('CLOUDINARY_CLOUD_NAME') : '',
    CLOUDINARY_API_KEY: cloudinary ? str('CLOUDINARY_API_KEY') : '',
    CLOUDINARY_API_SECRET: cloudinary ? str('CLOUDINARY_API_SECRET') : '',
    CLOUDINARY_FOLDER: cloudinary ? str('CLOUDINARY_FOLDER', 'appointment-reminder') : '',
    MAIL_PROVIDER: mailProvider,
    // Must be a sender verified with the provider when sending for real.
    MAIL_FROM_EMAIL: str('MAIL_FROM_EMAIL', mailProvider === 'log' ? 'no-reply@localhost' : undefined),
    MAIL_FROM_NAME: str('MAIL_FROM_NAME', 'BookWise'),
    BREVO_API_KEY: mailProvider === 'brevo' ? str('BREVO_API_KEY') : '',
    REDIS_URL: str('REDIS_URL', 'redis://localhost:6380'),
    QUEUE_PREFIX: str('QUEUE_PREFIX', 'appointment-reminder'),
    MESSAGING_PROVIDER: messagingProvider,
    TWILIO_ACCOUNT_SID: twilio ? str('TWILIO_ACCOUNT_SID') : '',
    TWILIO_AUTH_TOKEN: twilio ? str('TWILIO_AUTH_TOKEN') : '',
    // A sender is only required for the channels reminders are actually sent on.
    TWILIO_SMS_FROM: twilio && reminderChannels.includes('sms') ? str('TWILIO_SMS_FROM') : optional('TWILIO_SMS_FROM'),
    TWILIO_WHATSAPP_FROM:
      twilio && reminderChannels.includes('whatsapp') ? str('TWILIO_WHATSAPP_FROM') : optional('TWILIO_WHATSAPP_FROM'),
    TWILIO_WHATSAPP_REMINDER_CONTENT_SID: optional('TWILIO_WHATSAPP_REMINDER_CONTENT_SID'),
    REMINDER_OFFSETS_MINUTES: reminderOffsets,
    REMINDER_CHANNELS: reminderChannels,
  };

  if (errors.length > 0) {
    throw new Error(`Invalid environment configuration:\n- ${errors.join('\n- ')}`);
  }

  return env;
}
