-- SMS and WhatsApp (through Twilio), used for appointment reminders to customers.
ALTER TYPE "notification_channel" ADD VALUE 'sms';
ALTER TYPE "notification_channel" ADD VALUE 'whatsapp';

-- Customers are reached by phone, not by user account or email.
ALTER TABLE "notification_deliveries" ADD COLUMN "recipient_phone" TEXT;
