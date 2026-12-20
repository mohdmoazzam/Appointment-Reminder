import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { REMINDER_QUEUE } from '../common/constants.js';
import { ReminderProcessor } from './reminder.processor.js';
import { ReminderSchedulerService } from './reminder-scheduler.service.js';

/** WhatsApp/SMS reminders to customers before their appointments (delayed BullMQ jobs). */
@Module({
  imports: [BullModule.registerQueue({ name: REMINDER_QUEUE })],
  providers: [ReminderSchedulerService, ReminderProcessor],
  exports: [ReminderSchedulerService],
})
export class RemindersModule {}
