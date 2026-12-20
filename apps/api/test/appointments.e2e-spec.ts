import { randomUUID } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import type { Queue } from 'bullmq';
import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone.js';
import utc from 'dayjs/plugin/utc.js';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { REMINDER_QUEUE } from './../src/common/constants.js';
import type { AppointmentReminderJobData } from './../src/common/dtos/notifications.dto.js';
import { PrismaService } from './../src/common/database/prisma.service.js';
import { StorageService } from './../src/common/storage/storage.service.js';
import { waitFor } from './wait-for.js';

dayjs.extend(utc);
dayjs.extend(timezone);

const PASSWORD = 'correct-horse-battery';
const TZ = 'Asia/Kolkata';
const auth = { type: 'bearer' } as const;

/** The next given weekday at least 2 days from today (business time zone), as YYYY-MM-DD. */
function upcoming(dayOfWeek: number): string {
  let day = dayjs().tz(TZ).add(2, 'day');
  while (day.day() !== dayOfWeek) day = day.add(1, 'day');
  return day.format('YYYY-MM-DD');
}

/** An instant at a local time on a date in the business time zone, as ISO. */
function at(date: string, time: string): string {
  return dayjs.tz(`${date} ${time}`, TZ).toISOString();
}

/** "HH:mm" (business time zone) of an ISO instant. */
function localTime(iso: string): string {
  return dayjs(iso).tz(TZ).format('HH:mm');
}

describe('Appointments & online booking (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const createdBusinessIds: string[] = [];
  const http = () => request(app.getHttpServer());

  /**
   * A clinic whose owner is also the doctor: 30-minute consultations, Mondays 10:00–14:00 and
   * 16:00–18:00 (a split day with a two-hour break).
   */
  async function setUpClinic() {
    const signup = await http()
      .post('/auth/signup')
      .send({
        business: { name: `E2E Clinic ${randomUUID().slice(0, 8)}`, type: 'clinic', timezone: TZ },
        owner: { first_name: 'Dee', last_name: 'Doctor', email: `e2e-${randomUUID()}@example.com`, password: PASSWORD },
      })
      .expect(201);
    const token = signup.body.access_token as string;
    const doctorId = signup.body.id as string;
    const me = await http().get('/users/me').auth(token, auth).expect(200);
    createdBusinessIds.push(me.body.business.id);

    const service = await http()
      .post('/services')
      .auth(token, auth)
      .send({ name: 'Consultation', duration_minutes: 30, price: 500, staff_ids: [doctorId] })
      .expect(201);
    await http()
      .put(`/staff/${doctorId}/working-hours`)
      .auth(token, auth)
      .send({
        intervals: [
          { day_of_week: 1, start_time: '10:00', end_time: '14:00' },
          { day_of_week: 1, start_time: '16:00', end_time: '18:00' },
        ],
      })
      .expect(204);

    return {
      token,
      doctorId,
      serviceId: service.body.id as string,
      slug: me.body.business.slug as string,
      businessId: me.body.business.id as string,
      monday: upcoming(1),
    };
  }

  async function slotTimes(token: string, serviceId: string, date: string, extra = '') {
    const res = await http()
      .get(`/availability?service_id=${serviceId}&date=${date}&order=asc&take=100${extra}`)
      .auth(token, auth)
      .expect(200);
    return (res.body.data as { starts_at: string }[]).map((slot) => localTime(slot.starts_at));
  }

  function bookFromDashboard(clinic: Awaited<ReturnType<typeof setUpClinic>>, time: string, extra: object = {}) {
    return http()
      .post('/appointments')
      .auth(clinic.token, auth)
      .send({
        service_id: clinic.serviceId,
        staff_id: clinic.doctorId,
        starts_at: at(clinic.monday, time),
        customer: { first_name: 'Priya', last_name: 'Patient', phone: '+91 98765 43210' },
        ...extra,
      });
  }

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(StorageService)
      .useValue({})
      .compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterEach(async () => {
    if (createdBusinessIds.length) {
      await prisma.businesses.deleteMany({ where: { id: { in: createdBusinessIds.splice(0) } } });
    }
    await app.close();
  });

  it('offers slots inside working sessions only, and removes booked ones', async () => {
    const clinic = await setUpClinic();

    const before = await slotTimes(clinic.token, clinic.serviceId, clinic.monday);
    // 10:00–13:30 every 15 min (15 slots) and 16:00–17:30 (7 slots); nothing in the 14–16 break.
    expect(before[0]).toBe('10:00');
    expect(before).toContain('13:30');
    expect(before).not.toContain('13:45');
    expect(before).not.toContain('14:00');
    expect(before).not.toContain('15:45');
    expect(before).toContain('16:00');
    expect(before.at(-1)).toBe('17:30');
    expect(before).toHaveLength(22);

    // Tuesday has no working hours.
    const tuesday = dayjs(clinic.monday).add(1, 'day').format('YYYY-MM-DD');
    expect(await slotTimes(clinic.token, clinic.serviceId, tuesday)).toEqual([]);

    const booked = await bookFromDashboard(clinic, '10:00').expect(201);
    expect(booked.body).toMatchObject({
      status: 'booked',
      source: 'dashboard',
      price: '500.00',
      service: { name: 'Consultation', duration_minutes: 30 },
      staff: { id: clinic.doctorId },
      customer: { first_name: 'Priya', phone: '+919876543210' },
    });
    expect(localTime(booked.body.ends_at)).toBe('10:30');

    const after = await slotTimes(clinic.token, clinic.serviceId, clinic.monday);
    expect(after).not.toContain('10:00');
    expect(after).not.toContain('10:15'); // 10:15–10:45 would overlap 10:00–10:30
    expect(after).toContain('10:30'); // back-to-back is fine
    expect(after).toHaveLength(20);
  });

  it('never double-books, even when two bookings race for the same slot', async () => {
    const clinic = await setUpClinic();
    await bookFromDashboard(clinic, '10:00').expect(201);

    // Overlapping a booked appointment.
    const overlap = await bookFromDashboard(clinic, '10:15').expect(409);
    expect(overlap.body.message).toMatch(/already has an appointment/);

    // Two requests at once: exactly one wins; the database constraint stops the other.
    const results = await Promise.all([bookFromDashboard(clinic, '11:00'), bookFromDashboard(clinic, '11:00')]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);

    // Same on the public booking page: different customers racing for one slot, without
    // picking a staff member, so the "try whoever is free" fallback is exercised too.
    const bookOnline = (phone: string) =>
      http()
        .post(`/public/businesses/${clinic.slug}/appointments`)
        .send({
          service_id: clinic.serviceId,
          starts_at: at(clinic.monday, '12:00'),
          customer: { first_name: 'Racer', last_name: phone.slice(-2), phone },
        });
    const online = await Promise.all(['+91 90000 00001', '+91 90000 00002', '+91 90000 00003'].map(bookOnline));
    expect(online.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(online.find((r) => r.status === 409)!.body.message).toMatch(/no longer available|just booked/);
    expect(
      await prisma.appointments.count({
        where: { staff_id: clinic.doctorId, starts_at: new Date(at(clinic.monday, '12:00')) },
      }),
    ).toBe(1);

    // The rule holds in the database itself, not only in the API.
    const existing = await prisma.appointments.findFirstOrThrow({ where: { staff_id: clinic.doctorId } });
    const { id: _id, created_at: _c, updated_at: _u, ...copy } = existing;
    await expect(
      prisma.appointments.create({
        data: {
          ...copy,
          starts_at: dayjs(existing.starts_at).add(10, 'minute').toDate(),
          ends_at: dayjs(existing.ends_at).add(10, 'minute').toDate(),
        },
      }),
    ).rejects.toThrow(/appointments_no_overlap/);
  });

  it('sends WhatsApp and SMS reminders only while the appointment still stands', async () => {
    const clinic = await setUpClinic();
    const queue = app.get<Queue<AppointmentReminderJobData>>(getQueueToken(REMINDER_QUEUE));
    const jobsFor = (id: string, startsAt: string) =>
      Promise.all([1440, 120].map((offset) => queue.getJob(`${id}-${new Date(startsAt).getTime()}-${offset}`)));
    const reminderDeliveries = () =>
      prisma.notification_deliveries.findMany({
        where: { event: { business_id: clinic.businessId, event: 'appointment_reminder' } },
        orderBy: { channel: 'asc' },
      });

    // Booking schedules one delayed job per offset (24 h and 2 h before, the defaults).
    const booked = await bookFromDashboard(clinic, '10:00').expect(201);
    const id = booked.body.id as string;
    const jobs = await jobsFor(id, booked.body.starts_at);
    for (const [index, offset] of [1440, 120].entries()) {
      const job = jobs[index]!;
      expect(await job.isDelayed()).toBe(true);
      const firesAt = job.timestamp + (job.delay ?? 0);
      expect(Math.abs(firesAt - (new Date(booked.body.starts_at).getTime() - offset * 60_000))).toBeLessThan(5_000);
    }

    // When the 2 h job fires, the customer gets the reminder on both channels.
    await jobs[1]!.promote();
    const sent = await waitFor(async () => {
      const rows = await reminderDeliveries();
      return rows.length === 2 && rows.every((row) => row.status === 'sent') && rows;
    });
    expect(sent.map((row) => row.channel)).toEqual(['sms', 'whatsapp']);
    expect(sent[0]).toMatchObject({ recipient_phone: '+919876543210', recipient_name: 'Priya Patient' });

    // Rescheduling replaces the reminders; cancelling removes them.
    const moved = await http()
      .patch(`/appointments/${id}/reschedule`)
      .auth(clinic.token, auth)
      .send({ starts_at: at(clinic.monday, '11:00') })
      .expect(200);
    expect(await jobsFor(id, booked.body.starts_at)).toEqual([undefined, undefined]);
    expect((await jobsFor(id, moved.body.starts_at)).every(Boolean)).toBe(true);
    await http().post(`/appointments/${id}/status`).auth(clinic.token, auth).send({ status: 'cancelled' }).expect(200);
    expect(await jobsFor(id, moved.body.starts_at)).toEqual([undefined, undefined]);

    // A job left behind for a cancelled appointment sends nothing when it fires.
    const leftover = await queue.add('reminder', { appointment_id: id, starts_at: moved.body.starts_at, offset_minutes: 120 });
    await waitFor(async () => (await leftover.getState()) === 'completed');
    expect(await reminderDeliveries()).toHaveLength(2);
  });

  it('respects working hours, closures and time off, unless the schedule is overridden', async () => {
    const clinic = await setUpClinic();

    const inBreak = await bookFromDashboard(clinic, '14:30').expect(409);
    expect(inBreak.body.message).toMatch(/outside the staff member's working hours/);
    // A consultation starting 13:45 would run past the 14:00 end of the session.
    await bookFromDashboard(clinic, '13:45').expect(409);
    // Walk-in outside hours, allowed explicitly from the dashboard.
    await bookFromDashboard(clinic, '14:30', { ignore_schedule: true }).expect(201);

    await http()
      .post(`/staff/${clinic.doctorId}/time-off`)
      .auth(clinic.token, auth)
      .send({ starts_on: clinic.monday, ends_on: clinic.monday })
      .expect(201);
    expect(await slotTimes(clinic.token, clinic.serviceId, clinic.monday)).toEqual([]);
    expect((await bookFromDashboard(clinic, '10:00').expect(409)).body.message).toMatch(/off that day/);

    const nextMonday = dayjs(clinic.monday).add(7, 'day').format('YYYY-MM-DD');
    await http()
      .post('/closures')
      .auth(clinic.token, auth)
      .send({ name: 'Holiday', starts_on: nextMonday, ends_on: nextMonday })
      .expect(201);
    expect(await slotTimes(clinic.token, clinic.serviceId, nextMonday)).toEqual([]);
  });

  it('reschedules and moves appointments through their statuses', async () => {
    const clinic = await setUpClinic();
    const booked = await bookFromDashboard(clinic, '10:00').expect(201);
    const id = booked.body.id as string;

    // Moving by 15 minutes overlaps its own old time, which is fine.
    const moved = await http()
      .patch(`/appointments/${id}/reschedule`)
      .auth(clinic.token, auth)
      .send({ starts_at: at(clinic.monday, '10:15') })
      .expect(200);
    expect(localTime(moved.body.starts_at)).toBe('10:15');
    expect(localTime(moved.body.ends_at)).toBe('10:45');
    // Rescheduling into the break is refused.
    await http()
      .patch(`/appointments/${id}/reschedule`)
      .auth(clinic.token, auth)
      .send({ starts_at: at(clinic.monday, '15:00') })
      .expect(409);
    // The freed slot shows up again when asking for times for this appointment.
    expect(await slotTimes(clinic.token, clinic.serviceId, clinic.monday, `&ignore_appointment_id=${id}`)).toContain('10:15');

    const status = (body: object) => http().post(`/appointments/${id}/status`).auth(clinic.token, auth).send(body);
    await status({ status: 'confirmed' }).expect(200);
    // Not before it has started.
    expect((await status({ status: 'completed' }).expect(409)).body.message).toMatch(/before it starts/);
    await status({ status: 'confirmed', cancellation_reason: 'x' }).expect(409); // confirmed → confirmed
    await status({ status: 'booked' }).expect(400); // not a settable status
    const cancelled = await status({ status: 'cancelled', cancellation_reason: 'Patient unwell' }).expect(200);
    expect(cancelled.body).toMatchObject({ status: 'cancelled', cancellation_reason: 'Patient unwell' });
    expect(cancelled.body.cancelled_at).toBeTruthy();
    await status({ status: 'confirmed' }).expect(409); // cancelled is final
    await http()
      .patch(`/appointments/${id}/reschedule`)
      .auth(clinic.token, auth)
      .send({ starts_at: at(clinic.monday, '11:00') })
      .expect(409);

    // A cancelled appointment frees its time.
    await bookFromDashboard(clinic, '10:15').expect(201);

    // Completed / no-show for an appointment that has started.
    const customer = await prisma.customers.findFirstOrThrow({ where: { business_id: clinic.businessId } });
    const past = await prisma.appointments.create({
      data: {
        business_id: clinic.businessId,
        service_id: clinic.serviceId,
        staff_id: clinic.doctorId,
        customer_id: customer.id,
        starts_at: dayjs().subtract(2, 'hour').toDate(),
        ends_at: dayjs().subtract(90, 'minute').toDate(),
        price: 500,
        source: 'dashboard',
      },
    });
    await http().post(`/appointments/${past.id}/status`).auth(clinic.token, auth).send({ status: 'no_show' }).expect(200);

    const list = await http()
      .get(`/appointments?date_from=${clinic.monday}&date_to=${clinic.monday}&order=asc`)
      .auth(clinic.token, auth)
      .expect(200);
    expect(list.body.data.map((a: { status: string }) => a.status)).toEqual(['cancelled', 'booked']);
    const active = await http()
      .get(`/appointments?date_from=${clinic.monday}&date_to=${clinic.monday}&exclude_cancelled=true`)
      .auth(clinic.token, auth)
      .expect(200);
    expect(active.body.meta.count).toBe(1);

    // A service with appointments can't be deleted.
    await http().delete(`/services/${clinic.serviceId}`).auth(clinic.token, auth).expect(409);
  });

  it('lets customers book online through the public page', async () => {
    const clinic = await setUpClinic();
    const base = `/public/businesses/${clinic.slug}`;

    const business = await http().get(base).expect(200);
    expect(business.body).toMatchObject({ timezone: TZ, currency: 'INR', booking_window_days: 60 });
    expect(business.body).not.toHaveProperty('id');
    await http().get('/public/businesses/no-such-business').expect(404);

    // An inactive service isn't offered.
    await http()
      .post('/services')
      .auth(clinic.token, auth)
      .send({ name: 'Old service', duration_minutes: 30, price: 1, is_active: false, staff_ids: [clinic.doctorId] })
      .expect(201);
    const services = await http().get(`${base}/services`).expect(200);
    expect(services.body.data).toHaveLength(1);
    expect(services.body.data[0]).toMatchObject({ name: 'Consultation', price: '500.00' });
    expect(services.body.data[0].staff[0]).toEqual({ id: clinic.doctorId, first_name: 'Dee', last_name: 'Doctor' });

    const slots = await http().get(`${base}/availability?service_id=${clinic.serviceId}&date=${clinic.monday}&take=100`).expect(200);
    expect(slots.body.meta.count).toBe(22);

    const customer = { first_name: 'Ravi', last_name: 'Kumar', phone: '+91 91234 56789' };
    const booked = await http()
      .post(`${base}/appointments`)
      .send({ service_id: clinic.serviceId, starts_at: at(clinic.monday, '16:00'), customer, notes: 'First visit' })
      .expect(201);
    expect(booked.body).toMatchObject({
      status: 'booked',
      price: '500.00',
      service: { name: 'Consultation' },
      staff: { first_name: 'Dee' },
      customer: { first_name: 'Ravi' },
    });
    expect(booked.body).not.toHaveProperty('customer.phone');

    // The same time again → taken; a returning customer (phone typed differently) is recognised.
    await http()
      .post(`${base}/appointments`)
      .send({ service_id: clinic.serviceId, starts_at: at(clinic.monday, '16:00'), customer })
      .expect(409);
    await http()
      .post(`${base}/appointments`)
      .send({
        service_id: clinic.serviceId,
        staff_id: clinic.doctorId,
        starts_at: at(clinic.monday, '17:00'),
        customer: { ...customer, phone: '+919123456789' },
      })
      .expect(201);
    const customers = await http().get('/customers?search=Ravi').auth(clinic.token, auth).expect(200);
    expect(customers.body.meta.count).toBe(1);

    // Outside working hours, in the past, or too far ahead → refused.
    await http()
      .post(`${base}/appointments`)
      .send({ service_id: clinic.serviceId, starts_at: at(clinic.monday, '15:00'), customer })
      .expect(409);
    const lastWeek = dayjs(clinic.monday).subtract(14, 'day').format('YYYY-MM-DD');
    await http().get(`${base}/availability?service_id=${clinic.serviceId}&date=${lastWeek}`).expect(400);
    const farAhead = dayjs(clinic.monday).add(70, 'day').format('YYYY-MM-DD');
    await http().get(`${base}/availability?service_id=${clinic.serviceId}&date=${farAhead}`).expect(400);

    const online = await http().get('/appointments?order=asc').auth(clinic.token, auth).expect(200);
    expect(online.body.data.map((a: { source: string }) => a.source)).toEqual(['online', 'online']);
    expect(online.body.data[0]).toMatchObject({ notes: 'First visit', created_by_id: null });

    // The doctor is told in the app about each booking, once (they're both the staff member
    // booked and the owner).
    const notifications = await waitFor(async () => {
      const res = await http().get('/notifications?order=asc').auth(clinic.token, auth).expect(200);
      return res.body.meta.count === 2 && res.body;
    });
    expect(notifications.data[0]).toMatchObject({
      event: 'online_booking_received',
      title: 'New online booking',
      body: expect.stringContaining('Ravi Kumar booked Consultation with Dee Doctor for Mon,'),
      link: '/appointments',
      read_at: null,
    });

    const unread = () => http().get('/notifications/unread-count').auth(clinic.token, auth).expect(200);
    expect((await unread()).body).toEqual({ count: 2 });
    const read = await http().post(`/notifications/${notifications.data[0].id}/read`).auth(clinic.token, auth).expect(200);
    expect(read.body.read_at).not.toBeNull();
    expect((await unread()).body).toEqual({ count: 1 });
    const unreadOnly = await http().get('/notifications?unread_only=true').auth(clinic.token, auth).expect(200);
    expect(unreadOnly.body.data.map((n: { id: string }) => n.id)).toEqual([notifications.data[1].id]);
    await http().post('/notifications/read-all').auth(clinic.token, auth).expect(204);
    expect((await unread()).body).toEqual({ count: 0 });

    // Someone else's notification can't be touched.
    const other = await setUpClinic();
    await http().post(`/notifications/${notifications.data[0].id}/read`).auth(other.token, auth).expect(404);

    // Every delivery is traceable: event, delivery and attempt are recorded.
    const delivery = await prisma.notification_deliveries.findFirstOrThrow({
      where: { recipient_user_id: clinic.doctorId, channel: 'in_app' },
      include: { event: true, attempt_logs: true },
    });
    expect(delivery).toMatchObject({ status: 'sent', attempts: 1, event: { business_id: clinic.businessId } });
    expect(delivery.attempt_logs).toEqual([expect.objectContaining({ attempt: 1, succeeded: true, error: null })]);
  });

  it('pushes new and read notifications to the recipient’s open stream only', async () => {
    const clinic = await setUpClinic();
    const other = await setUpClinic();
    await app.listen(0);
    const { port } = app.getHttpServer().address() as { port: number };

    await fetch(`http://127.0.0.1:${port}/notifications/stream`).then((res) => expect(res.status).toBe(401));
    const mine = await openStream(port, clinic.token);
    const theirs = await openStream(port, other.token);
    try {
      expect((await mine.next()).type).toBe('ready');
      expect((await theirs.next()).type).toBe('ready');

      await http()
        .post(`/public/businesses/${clinic.slug}/appointments`)
        .send({
          service_id: clinic.serviceId,
          starts_at: at(clinic.monday, '10:00'),
          customer: { first_name: 'Ravi', last_name: 'Kumar', phone: '+91 91234 56789' },
        })
        .expect(201);

      const created = await mine.next();
      expect(created).toMatchObject({
        type: 'notification.created',
        data: { type: 'notification.created', notification: { title: 'New online booking', read_at: null } },
      });
      const { id } = (created.data as { notification: { id: string } }).notification;

      await http().post(`/notifications/${id}/read`).auth(clinic.token, auth).expect(200);
      expect(await mine.next()).toMatchObject({ type: 'notification.read', data: { ids: [id] } });

      // Nothing for the other business's owner (the read is abandoned when the stream closes).
      const theirNext = theirs.next().then((event) => event.type, () => 'closed');
      const quiet = new Promise((resolve) => setTimeout(() => resolve('nothing'), 1000));
      expect(await Promise.race([theirNext, quiet])).toBe('nothing');
    } finally {
      mine.close();
      theirs.close();
    }
  });
});

interface StreamEvent {
  type: string;
  data: unknown;
}

/** Opens GET /notifications/stream and reads its server-sent events (pings skipped). */
async function openStream(port: number, token: string) {
  const controller = new AbortController();
  const res = await fetch(`http://127.0.0.1:${port}/notifications/stream`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: controller.signal,
  });
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toContain('text/event-stream');

  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  const queue: StreamEvent[] = [];
  let buffer = '';

  /** The next event; waits for one (the test's timeout applies). */
  const next = async (): Promise<StreamEvent> => {
    while (queue.length === 0) {
      const { value, done } = await reader.read();
      if (done) throw new Error('openStream: stream ended');
      buffer += value;
      let end;
      while ((end = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const type = /^event: (.*)$/m.exec(block)?.[1] ?? 'message';
        const data = block
          .split('\n')
          .filter((line) => line.startsWith('data: '))
          .map((line) => line.slice(6))
          .join('\n');
        if (type !== 'ping') queue.push({ type, data: data ? (JSON.parse(data) as unknown) : '' });
      }
    }
    return queue.shift()!;
  };

  return { next, close: () => controller.abort() };
}
