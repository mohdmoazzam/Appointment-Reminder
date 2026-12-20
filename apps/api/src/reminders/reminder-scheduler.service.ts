import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Queue } from 'bullmq';
import { REMINDER_JOB_OPTIONS, REMINDER_QUEUE } from '../common/constants.js';
import { PrismaService } from '../common/database/prisma.service.js';
import type { appointment_status } from '../common/database/prisma/generated/client.js';
import type { AppointmentReminderJobData } from '../common/dtos/notifications.dto.js';
import { Helper } from '../common/helper.js';
import type { AppConfigService } from '../config/env.config.js';

/** Only these appointments get reminders. */
export const REMINDABLE_STATUSES: appointment_status[] = ['booked', 'confirmed'];

interface ScheduledAppointment {
  id: string;
  starts_at: Date;
}

const BACKFILL_BATCH = 500;

/**
 * Schedules the reminders for an appointment as delayed BullMQ jobs: one per offset in
 * REMINDER_OFFSETS_MINUTES (e.g. 24 h and 2 h before), firing at starts_at - offset.
 *
 * Jobs aren't the source of truth, the appointment is: when a job fires, ReminderProcessor
 * re-reads the appointment and drops the reminder if it was cancelled or moved. So a job left
 * behind (Redis lost a removal, the API was down) can never send a wrong reminder, and
 * scheduling again is always safe (the job id is per appointment, start time and offset).
 */
@Injectable()
export class ReminderSchedulerService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ReminderSchedulerService.name);
  private readonly offsets: number[];

  constructor(
    @InjectQueue(REMINDER_QUEUE) private readonly queue: Queue<AppointmentReminderJobData>,
    private readonly prisma: PrismaService,
    @Inject(ConfigService) config: AppConfigService,
  ) {
    this.offsets = config.get('REMINDER_OFFSETS_MINUTES', { infer: true });
  }

  /**
   * Schedules the reminders still ahead of now. Never throws: the booking has already happened,
   * and a failure here is repaired by the backfill on the next start.
   */
  async schedule(appointment: ScheduledAppointment): Promise<void> {
    const now = Helper.getCurrentTimestamp().getTime();
    const jobs = this.offsets
      .map((offset_minutes) => ({ offset_minutes, fire_at: Helper.addMinutes(appointment.starts_at, -offset_minutes) }))
      .filter(({ fire_at }) => fire_at.getTime() > now)
      .map(({ offset_minutes, fire_at }) => ({
        name: 'reminder',
        data: { appointment_id: appointment.id, starts_at: appointment.starts_at.toISOString(), offset_minutes },
        opts: {
          ...REMINDER_JOB_OPTIONS,
          jobId: reminderJobId(appointment, offset_minutes),
          delay: Math.max(0, fire_at.getTime() - now),
        },
      }));
    if (jobs.length === 0) return;

    try {
      await this.queue.addBulk(jobs);
    } catch (error) {
      this.logger.error(`Couldn't schedule reminders for appointment ${appointment.id}`, error as Error);
    }
  }

  /**
   * Removes the reminders scheduled for this start time (cancelled or moved). Best effort only:
   * a job that stays behind is dropped when it fires anyway.
   */
  async unschedule(appointment: ScheduledAppointment): Promise<void> {
    try {
      await Promise.all(this.offsets.map((offset) => this.queue.remove(reminderJobId(appointment, offset))));
    } catch (error) {
      this.logger.warn(`Couldn't remove reminders for appointment ${appointment.id}: ${Helper.errorMessage(error)}`);
    }
  }

  /**
   * On start, schedules reminders for every upcoming appointment. Covers appointments booked
   * before reminders existed, a failed schedule() and a Redis that lost its data; jobs that
   * already exist are left as they are (same job id).
   */
  async onApplicationBootstrap(): Promise<void> {
    let cursor: string | undefined;
    let total = 0;
    try {
      for (;;) {
        const batch = await this.prisma.appointments.findMany({
          where: { status: { in: REMINDABLE_STATUSES }, starts_at: { gt: Helper.getCurrentTimestamp() } },
          select: { id: true, starts_at: true },
          orderBy: { id: 'asc' },
          take: BACKFILL_BATCH,
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        });
        if (batch.length === 0) break;
        await Promise.all(batch.map((appointment) => this.schedule(appointment)));
        total += batch.length;
        cursor = batch[batch.length - 1]!.id;
        if (batch.length < BACKFILL_BATCH) break;
      }
      if (total > 0) this.logger.log(`Checked reminders for ${total} upcoming appointment(s)`);
    } catch (error) {
      this.logger.error('Reminder backfill failed', error as Error);
    }
  }
}

/** Unique per appointment, start time and offset, so re-scheduling never doubles a reminder. */
function reminderJobId(appointment: ScheduledAppointment, offset_minutes: number): string {
  // BullMQ uses ":" as its key separator, so it isn't allowed in custom job ids.
  return `${appointment.id}-${appointment.starts_at.getTime()}-${offset_minutes}`;
}
