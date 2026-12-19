import { BadRequestException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { ClientSession, Connection, Model, Types } from 'mongoose';
import { Classroom, ClassroomDocument } from '../classrooms/schemas/classroom.schema';
import { Course, CourseDocument } from '../courses/schemas/course.schema';
import { Notification, NotificationDocument } from '../notifications/schemas/notification.schema';
import { isAdmin, isConsultant, isManager, requireScope } from '../users/role-scope';
import { IUser } from '../users/user.interface';
import { Enrollment, EnrollmentDocument, EnrollmentStatus } from './schemas/enrollment.schema';
import { SeatOffer, SeatOfferDocument } from './schemas/seat-offer.schema';

const activeClasses = ['OPEN', 'FULL'];
const holdDuration = 24 * 60 * 60 * 1000;
type CourseSeat = Pick<Classroom, 'class_name' | 'room' | 'start_date' | 'end_date' | 'days_of_week' | 'start_time' | 'end_time' | 'max_student'> & {
  _id: Types.ObjectId;
  status: string;
  available_seats: number | null;
};

@Injectable()
export class SeatOffersService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SeatOffersService.name);
  private timer?: ReturnType<typeof setInterval>;
  private sweeping = false;

  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(SeatOffer.name) readonly entries: Model<SeatOfferDocument>,
    @InjectModel(Classroom.name) private readonly classrooms: Model<ClassroomDocument>,
    @InjectModel(Enrollment.name) private readonly enrollments: Model<EnrollmentDocument>,
    @InjectModel(Course.name) private readonly courses: Model<CourseDocument>,
    @InjectModel(Notification.name) private readonly notifications: Model<NotificationDocument>,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => { void this.sweep(); }, 60_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async lockClass(id: string | Types.ObjectId, session: ClientSession) {
    if (!Types.ObjectId.isValid(id)) throw new BadRequestException('Mã lớp không hợp lệ.');
    return this.classrooms.findOneAndUpdate(
      { _id: id },
      { $inc: { enrollmentRevision: 1 } },
      { session, new: true, timestamps: false },
    ).lean().exec();
  }

  async countEnrolled(id: Types.ObjectId, session: ClientSession | null = null) {
    return this.enrollments.countDocuments({ class_id: id, status: { $ne: EnrollmentStatus.CANCELLED } }).session(session).exec();
  }

  async offerNext(classroom: Classroom & { _id: Types.ObjectId }, session: ClientSession, now = new Date()) {
    const class_id = classroom._id;
    const course = await this.courses.findById(classroom.course_id).select('status').session(session).lean().exec();
    if (!activeClasses.includes(classroom.status) || !course || course.status?.toUpperCase() === 'INACTIVE') {
      await this.entries.updateMany({ class_id, status: { $in: ['WAITING', 'OFFERED'] } }, { $set: { status: 'CANCELLED' } }, { session }).exec();
      return 0;
    }
    const capacity = Number(classroom.max_student);
    if (!Number.isSafeInteger(capacity) || capacity <= 0) return 0;

    await this.entries.updateMany(
      { class_id, status: 'OFFERED', expires_at: { $lte: now } },
      { $set: { status: 'EXPIRED' } }, { session },
    ).exec();
    const enrolled = await this.countEnrolled(class_id, session);
    let reserved = await this.entries.countDocuments({ class_id, status: 'OFFERED' }).session(session).exec();
    const expires_at = new Date(now.getTime() + holdDuration);
    while (enrolled + reserved < capacity) {
      const next = await this.entries.findOneAndUpdate(
        { class_id, status: 'WAITING' },
        { $set: { status: 'OFFERED', expires_at } },
        { sort: { queued_at: 1, _id: 1 }, session, new: true },
      ).lean().exec();
      if (!next) break;
      await this.notifications.create([{
        title: 'Đến lượt xác nhận chỗ học',
        content: `Lớp ${classroom.class_name || 'bạn đang chờ'} đã có chỗ. Mở mục Danh sách chờ để xác nhận trong 24 giờ.`,
        type: 'IN_APP',
        receiver_id: next.student_id,
      }], { session });
      reserved++;
    }
    return Math.max(0, capacity - enrolled - reserved);
  }

  async availability(courseId: string): Promise<CourseSeat[]> {
    if (!Types.ObjectId.isValid(courseId)) throw new BadRequestException('Mã khóa học không hợp lệ.');
    const course = await this.courses.findById(courseId).select('status').lean().exec();
    if (!course || course.status?.toUpperCase() === 'INACTIVE') return [];
    const classrooms = await this.classrooms.find({ course_id: courseId, status: { $in: activeClasses } })
      .select('class_name room start_date end_date days_of_week start_time end_time max_student status')
      .sort({ start_date: 1, start_time: 1, _id: 1 }).lean().exec();
    const now = new Date();
    return Promise.all(classrooms.map(async (classroom) => {
      const [enrolled, waiting] = await Promise.all([
        this.countEnrolled(classroom._id),
        this.entries.countDocuments({ class_id: classroom._id, $or: [{ status: 'WAITING' }, { status: 'OFFERED', expires_at: { $gt: now } }] }),
      ]);
      const capacity = Number(classroom.max_student);
      const available_seats = Number.isSafeInteger(capacity) && capacity > 0 ? Math.max(0, capacity - enrolled - waiting) : null;
      const { _id, class_name, room, start_date, end_date, days_of_week, start_time, end_time, max_student } = classroom;
      return {
        _id, class_name, room, start_date, end_date, days_of_week, start_time, end_time, max_student,
        available_seats, status: available_seats === null ? classroom.status : available_seats > 0 ? 'OPEN' : 'FULL',
      };
    }));
  }

  async mine(user: IUser) {
    return this.entries.find({ student_id: user._id })
      .select('class_id status queued_at expires_at enrollment_id')
      .populate('class_id', 'class_name start_date start_time')
      .sort({ queued_at: -1, _id: -1 }).limit(100).lean().exec();
  }

  async overview(user: IUser) {
    requireScope(isAdmin(user) || isManager(user) || isConsultant(user));
    const groups = await this.entries.aggregate<{ _id: Types.ObjectId; waiting: number; offered: number }>([
      { $match: { status: { $in: ['WAITING', 'OFFERED'] } } },
      { $group: {
        _id: '$class_id',
        waiting: { $sum: { $cond: [{ $eq: ['$status', 'WAITING'] }, 1, 0] } },
        offered: { $sum: { $cond: [{ $and: [{ $eq: ['$status', 'OFFERED'] }, { $gt: ['$expires_at', new Date()] }] }, 1, 0] } },
      } },
      { $sort: { waiting: -1, _id: 1 } },
      { $limit: 100 },
    ]);
    const classes = await this.classrooms.find({ _id: { $in: groups.map(row => row._id) } }).select('class_name').lean().exec();
    const names = new Map(classes.map(row => [String(row._id), row.class_name]));
    return groups.filter(row => row.waiting || row.offered).map(row => ({
      ...row, class_name: names.get(String(row._id)) || 'Lớp học',
    }));
  }

  private async sweep() {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      const classes = await this.entries.distinct('class_id', { status: { $in: ['WAITING', 'OFFERED'] } }).exec();
      for (const id of classes) {
        try {
          await this.connection.transaction(async (session) => {
            const classroom = await this.lockClass(id, session);
            if (classroom) await this.offerNext(classroom, session);
            else await this.entries.updateMany({ class_id: id, status: { $in: ['WAITING', 'OFFERED'] } }, { $set: { status: 'CANCELLED' } }, { session }).exec();
          });
        } catch {
          this.logger.warn(`Chưa thể cập nhật danh sách chờ của lớp ${id}.`);
        }
      }
    } catch {
      this.logger.warn('Chưa thể tải các lớp có danh sách chờ.');
    } finally {
      this.sweeping = false;
    }
  }
}
