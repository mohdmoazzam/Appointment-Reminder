import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Job } from 'bullmq';
import { REMINDER_QUEUE } from '../common/constants.js';
import { PrismaService } from '../common/database/prisma.service.js';
import type { AppointmentReminderJobData } from '../common/dtos/notifications.dto.js';
import { NotificationEventsEnum } from '../common/enums.js';
import { Helper } from '../common/helper.js';
import { NotificationService } from '../common/services/notification.service.js';
import type { AppConfigService, ReminderChannel } from '../config/env.config.js';
import { REMINDABLE_STATUSES } from './reminder-scheduler.service.js';

/**
 * Runs when a reminder is due. Checks the appointment is still on at the scheduled time, then
 * hands the reminder to NotificationService, which sends it on each REMINDER_CHANNELS channel
 * with retries and logs every attempt.
 */
@Processor(REMINDER_QUEUE, { concurrency: 10 })
export class ReminderProcessor extends WorkerHost {
  private readonly logger = new Logger(ReminderProcessor.name);
  private readonly channels: ReminderChannel[];

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationService,
    @Inject(ConfigService) config: AppConfigService,
  ) {
    super();
    this.channels = config.get('REMINDER_CHANNELS', { infer: true });
  }

  async process(job: Job<AppointmentReminderJobData>): Promise<void> {
    const { appointment_id, offset_minutes } = job.data;
    const scheduledStart = new Date(job.data.starts_at);

    const appointment = await this.prisma.appointments.findUnique({
      where: { id: appointment_id },
      select: {
        id: true,
        status: true,
        starts_at: true,
        business: { select: { id: true, name: true, timezone: true } },
        customer: { select: { first_name: true, last_name: true, phone: true } },
        service: { select: { name: true } },
        staff: { select: { first_name: true, last_name: true } },
      },
    });

    // Deleted (with its business), cancelled, completed, moved to another time, or already started.
    const stale =
      !appointment ||
      !REMINDABLE_STATUSES.includes(appointment.status) ||
      appointment.starts_at.getTime() !== scheduledStart.getTime() ||
      Helper.isPast(appointment.starts_at);
    if (stale) {
      this.logger.debug(`Reminder ${job.id} dropped: appointment ${appointment_id} is no longer due at that time`);
      return;
    }

    const { business, customer, service, staff } = appointment;
    await this.notifications.queueNotification({
      event: NotificationEventsEnum.APPOINTMENT_REMINDER,
      business_id: business.id,
      // Per start time and offset: a retried job doesn't send twice, a rescheduled one does send.
      idempotency_key: `${NotificationEventsEnum.APPOINTMENT_REMINDER}:${appointment.id}:${scheduledStart.getTime()}:${offset_minutes}`,
      channels: this.channels,
      recipients: [{ phone: customer.phone, name: `${customer.first_name} ${customer.last_name}` }],
      payload: {
        appointment_id: appointment.id,
        customer_first_name: customer.first_name,
        business_name: business.name,
        service_name: service.name,
        staff_name: `${staff.first_name} ${staff.last_name}`,
        when: Helper.formatInZone(appointment.starts_at, business.timezone),
      },
    });
  }
}
