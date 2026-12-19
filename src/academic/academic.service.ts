import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Classroom, ClassroomDocument, ClassroomStatus } from '../classrooms/schemas/classroom.schema';
import { Enrollment, EnrollmentDocument, EnrollmentStatus } from '../enrollments/schemas/enrollment.schema';
import { Invoice, InvoiceDocument } from '../invoices/schemas/invoice.schema';
import { Room, RoomDocument } from '../rooms/schemas/room.schema';
import { IUser } from '../users/user.interface';
import { ChangeSessionDto, SaveAttendanceDto, SaveGradeDto, ScheduleRangeDto } from './academic.dto';
import { dateValue, listSessions, recurringSession, SessionSlot, todayInVietnam, validateRange, weekdayOfDate } from './academic-schedule';
import { ClassSession, ClassSessionDocument } from './class-session.schema';
import { EnrollmentGrade, EnrollmentGradeDocument } from './enrollment-grade.schema';
import { Schedule, ScheduleDocument, ScheduleStatus } from '../schedules/schemas/schedule.schema';

const participatingStatuses = [EnrollmentStatus.STUDYING, EnrollmentStatus.COMPLETED];
const sameId = (first: unknown, second: unknown) => String(first) === String(second);
const roleOf = (user: IUser) => user.role?.name?.normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').trim().replace(/\s+/g, ' ').toUpperCase();
const managesClasses = (user: IUser) =>
  ['MANAGER', 'QUAN LY', 'ADMIN', 'SUPER ADMIN', 'QUAN TRI', 'QUAN TRI VIEN'].includes(roleOf(user));
const isTeacher = (user: IUser) => ['TEACHER', 'GIANG VIEN'].includes(roleOf(user));
const ownsTeachingClass = (user: IUser, classroom: Classroom) =>
  isTeacher(user) && sameId(user._id, classroom.teacher_id);
const publicSlot = ({ original_date, date, start_time, end_time, room, cancelled, note, revision }: SessionSlot) =>
  ({ original_date, date, start_time, end_time, room, cancelled, note, revision });
const publicGrade = ({ enrollment_id, midterm, final, note, published, revision }: EnrollmentGrade) =>
  ({ enrollment_id, midterm, final, note, published, revision });
const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const asTime = (time: number) => `${String(Math.floor(time / 60)).padStart(2, '0')}:${String(time % 60).padStart(2, '0')}`;
const overlaps = (slot: { start_time: string; end_time: string }, start: string, end: string) => slot.start_time < end && slot.end_time > start;

@Injectable()
export class AcademicService {
  constructor(
    @InjectModel(Classroom.name) private readonly classes: Model<ClassroomDocument>,
    @InjectModel(Enrollment.name) private readonly enrollments: Model<EnrollmentDocument>,
    @InjectModel(Invoice.name) private readonly invoices: Model<InvoiceDocument>,
    @InjectModel(Room.name) private readonly rooms: Model<RoomDocument>,
    @InjectModel(ClassSession.name) private readonly sessions: Model<ClassSessionDocument>,
    @InjectModel(EnrollmentGrade.name) private readonly grades: Model<EnrollmentGradeDocument>,
    @InjectModel(Schedule.name) private readonly availability: Model<ScheduleDocument>,
  ) {}

  private async getClass(id: string) {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Không tìm thấy lớp học.');
    const classroom = await this.classes.findById(id).lean().exec();
    if (!classroom) throw new NotFoundException('Không tìm thấy lớp học.');
    return classroom;
  }

  private async getPaidEnrollments(user: IUser, classId?: Types.ObjectId) {
    const enrollments = await this.enrollments.find({
      student_id: user._id,
      status: { $in: participatingStatuses },
      ...(classId ? { class_id: classId } : {}),
    }).select('class_id').lean().exec();
    if (!enrollments.length) return [];
    const paid = await this.invoices.find({
      enrollment_id: { $in: enrollments.map(item => item._id) },
      status: 'PAID',
    }).select('enrollment_id').lean().exec();
    const ids = new Set(paid.map(invoice => String(invoice.enrollment_id)));
    return enrollments.filter(item => ids.has(String(item._id)));
  }

  private getSavedSessions(classIds: Types.ObjectId[], { from, to }: ScheduleRangeDto) {
    return this.sessions.find({
      class_id: { $in: classIds },
      $or: [{ original_date: { $gte: from, $lte: to } }, { date: { $gte: from, $lte: to } }],
    }).lean().exec();
  }

  async mySchedule(range: ScheduleRangeDto, user: IUser) {
    validateRange(range.from, range.to);
    let classFilter;
    if (isTeacher(user)) {
      classFilter = { teacher_id: user._id };
    } else {
      const enrollments = await this.getPaidEnrollments(user);
      classFilter = { _id: { $in: enrollments.map(item => item.class_id) } };
    }
    const classrooms = await this.classes.find(classFilter).lean().exec();
    const saved = await this.getSavedSessions(classrooms.map(item => item._id), range);
    return classrooms.flatMap(classroom =>
      listSessions(classroom, range.from, range.to, saved.filter(item => sameId(item.class_id, classroom._id)))
        .map(slot => ({
          ...publicSlot(slot),
          cancelled: slot.cancelled || classroom.status === ClassroomStatus.CANCELLED,
          class_id: classroom._id,
          class_name: classroom.class_name,
        })),
    ).sort((a, b) => a.date.localeCompare(b.date) || a.start_time.localeCompare(b.start_time));
  }

  async classData(id: string, range: ScheduleRangeDto, user: IUser) {
    validateRange(range.from, range.to);
    const classroom = await this.getClass(id);
    const teacher = ownsTeachingClass(user, classroom);
    const manager = managesClasses(user);
    const ownEnrollment = !teacher && !manager ? (await this.getPaidEnrollments(user, classroom._id))[0] : undefined;
    if (!teacher && !manager && !ownEnrollment) throw new ForbiddenException('Bạn không có quyền xem lịch của lớp này.');

    const saved = await this.getSavedSessions([classroom._id], range);
    const byOriginalDate = new Map(saved.map(entry => [entry.original_date, entry]));
    const slots = listSessions(classroom, range.from, range.to, saved).map(slot => {
      const attendance = byOriginalDate.get(slot.original_date)?.attendance || [];
      return {
        ...publicSlot(slot),
        cancelled: slot.cancelled || classroom.status === ClassroomStatus.CANCELLED,
        ...(teacher ? { attendance } : {}),
        ...(ownEnrollment ? { myAttendance: attendance.find(item => sameId(item.enrollment_id, ownEnrollment._id))?.status } : {}),
      };
    });
    const gradeFilter = ownEnrollment
      ? { enrollment_id: ownEnrollment._id, published: true }
      : { class_id: classroom._id };
    const grades = teacher || ownEnrollment ? await this.grades.find(gradeFilter).lean().exec() : [];
    return { sessions: slots, grades: grades.map(publicGrade) };
  }

  private async editableSession(id: string, originalDate: string, user: IUser, mode: 'schedule' | 'attendance') {
    const classroom = await this.getClass(id);
    const canManage = managesClasses(user) && (roleOf(user) === 'SUPER ADMIN' ||
      user.permissions?.some(grant => grant.method === 'PATCH' && grant.path === '/api/v1/classrooms/:id'));
    if (mode === 'schedule' ? !canManage : !ownsTeachingClass(user, classroom)) {
      throw new ForbiddenException('Bạn không có quyền cập nhật buổi học này.');
    }
    if (
      classroom.status === ClassroomStatus.CANCELLED ||
      (mode === 'schedule' && classroom.status === ClassroomStatus.COMPLETED)
    ) throw new BadRequestException('Lớp này đã kết thúc hoặc bị hủy.');
    if (!Number.isFinite(dateValue(originalDate))) throw new BadRequestException('Ngày buổi học không hợp lệ.');
    const saved = await this.sessions.findOne({ class_id: classroom._id, original_date: originalDate }).lean().exec();
    const slot = saved ? publicSlot(saved) : recurringSession(classroom, originalDate);
    if (!slot) throw new NotFoundException('Không có buổi học vào ngày đã chọn.');
    return { classroom, slot, saved };
  }

  private async writeSession(
    classId: Types.ObjectId, slot: SessionSlot, revision: number, user: IUser, attendance?: SaveAttendanceDto['entries'],
  ) {
    const { original_date, revision: _, ...fields } = slot;
    try {
      const updated = await this.sessions.findOneAndUpdate(
        { class_id: classId, original_date, revision },
        {
          $set: {
            ...fields, updated_by: user._id, revision: revision + 1,
            ...(attendance ? { attendance } : { schedule_changed: true }),
          },
        },
        { upsert: revision === 0, new: true, runValidators: true },
      ).lean().exec();
      if (updated) return updated;
    } catch (error) {
      if (error?.code !== 11000) throw error;
    }
    throw new ConflictException('Buổi học vừa được thay đổi. Vui lòng tải lại.');
  }

  private async ensureSlotAvailable(classroom: Classroom & { _id: Types.ObjectId }, slot: SessionSlot) {
    const room = await this.rooms.exists({ name: slot.room, isAvailable: { $ne: false } }).exec();
    if (!room) throw new BadRequestException('Vui lòng chọn phòng đang hoạt động.');
    const day = weekdayOfDate(slot.date);
    const busy = await this.availability.exists({
      teacher_id: classroom.teacher_id,
      day_of_week: day[0].toUpperCase() + day.slice(1),
      status: ScheduleStatus.BUSY,
      start_time: { $lt: slot.end_time },
      end_time: { $gt: slot.start_time },
    }).exec();
    if (busy) throw new ConflictException('Giảng viên đã báo bận trong khung giờ này.');
    const [matching, saved] = await Promise.all([
      this.classes.find({
        status: { $in: [ClassroomStatus.OPEN, ClassroomStatus.FULL] },
        $or: [{ teacher_id: classroom.teacher_id }, { room: slot.room }, { _id: classroom._id }],
      }).lean().exec(),
      this.sessions.find({ date: slot.date, cancelled: false, room: slot.room }).lean().exec(),
    ]);
    const savedClassIds = saved.map(item => item.class_id);
    const movedClasses = await this.classes.find({
      _id: { $in: savedClassIds, $nin: matching.map(item => item._id) },
      status: { $in: [ClassroomStatus.OPEN, ClassroomStatus.FULL] },
    }).lean().exec();
    const classrooms = [...matching, ...movedClasses];
    const overrides = await this.getSavedSessions(classrooms.map(item => item._id), { from: slot.date, to: slot.date });
    for (const other of classrooms) {
      const busy = listSessions(other, slot.date, slot.date, overrides.filter(item => sameId(item.class_id, other._id))).some(item =>
        !item.cancelled && !(sameId(other._id, classroom._id) && item.original_date === slot.original_date) &&
        (item.room === slot.room || sameId(other.teacher_id, classroom.teacher_id)) &&
        item.start_time < slot.end_time && item.end_time > slot.start_time,
      );
      if (busy) throw new ConflictException(`Trùng phòng hoặc lịch giảng viên với lớp ${other.class_name}.`);
    }
  }

  async makeupOptions(id: string, originalDate: string, range: ScheduleRangeDto, user: IUser) {
    const { classroom, slot, saved } = await this.editableSession(id, originalDate, user, 'schedule');
    validateRange(range.from, range.to);
    const days = (dateValue(range.to) - dateValue(range.from)) / 86_400_000;
    if (days > 14 || range.from < todayInVietnam() || saved?.attendance?.length || (!slot.cancelled && slot.date < todayInVietnam())) {
      throw new BadRequestException('Chọn tối đa 15 ngày sắp tới cho buổi chưa điểm danh.');
    }
    const length = minutes(slot.end_time) - minutes(slot.start_time);
    if (!Number.isFinite(length) || length <= 0 || length > 14 * 60) throw new BadRequestException('Thời lượng buổi học chưa hợp lệ.');

    const [activeRooms, teacherSlots, classEnrollments, activeClasses] = await Promise.all([
      this.rooms.find({ isAvailable: { $ne: false } }).select('name').sort({ name: 1 }).lean().exec(),
      this.availability.find({ teacher_id: classroom.teacher_id }).lean().exec(),
      this.enrollments.find({ class_id: classroom._id, status: { $in: participatingStatuses } }).select('student_id').lean().exec(),
      this.classes.find({ status: { $in: [ClassroomStatus.OPEN, ClassroomStatus.FULL] } }).lean().exec(),
    ]);
    const otherEnrollments = await this.enrollments.find({
      student_id: { $in: classEnrollments.map(item => item.student_id) },
      class_id: { $ne: classroom._id }, status: { $in: participatingStatuses },
    }).select('class_id student_id').lean().exec();
    const studentsByClass = new Map<string, string[]>();
    for (const entry of otherEnrollments) {
      const key = String(entry.class_id);
      const students = studentsByClass.get(key) || [];
      students.push(String(entry.student_id));
      studentsByClass.set(key, students);
    }
    const overrides = await this.getSavedSessions(activeClasses.map(item => item._id), range);
    const events = new Map<string, { slot: SessionSlot; sameTeacher: boolean; students: string[] }[]>();
    for (const other of activeClasses) {
      for (const item of listSessions(other, range.from, range.to, overrides.filter(row => sameId(row.class_id, other._id)))) {
        if (item.cancelled || (sameId(other._id, classroom._id) && item.original_date === originalDate)) continue;
        const list = events.get(item.date) || [];
        list.push({ slot: item, sameTeacher: sameId(other.teacher_id, classroom.teacher_id), students: studentsByClass.get(String(other._id)) || [] });
        events.set(item.date, list);
      }
    }

    const candidates: { date: string; start_time: string; end_time: string; room: string; conflicts: number; teacher_available: boolean }[] = [];
    for (let time = dateValue(range.from); time <= dateValue(range.to); time += 86_400_000) {
      const date = new Date(time).toISOString().slice(0, 10);
      const marked = teacherSlots.filter(item => item.day_of_week.toLowerCase() === weekdayOfDate(date));
      for (let start = 7 * 60; start + length <= 21 * 60; start += 30) {
        const start_time = asTime(start);
        const end_time = asTime(start + length);
        if (marked.some(item => item.status === ScheduleStatus.BUSY && overlaps(item, start_time, end_time))) continue;
        const collisions = (events.get(date) || []).filter(item => overlaps(item.slot, start_time, end_time));
        if (collisions.some(item => item.sameTeacher)) continue;
        const occupied = new Set(collisions.map(item => item.slot.room));
        const preferred = activeRooms.find(room => room.name === slot.room && !occupied.has(room.name));
        const room = preferred || activeRooms.find(room => !occupied.has(room.name));
        if (!room || (!slot.cancelled && date === slot.date && start_time === slot.start_time && room.name === slot.room)) continue;
        candidates.push({
          date, start_time, end_time, room: room.name, conflicts: new Set(collisions.flatMap(item => item.students)).size,
          teacher_available: marked.some(item => item.status === ScheduleStatus.AVAILABLE && item.start_time <= start_time && item.end_time >= end_time),
        });
      }
    }
    return candidates.sort((a, b) => a.conflicts - b.conflicts ||
      Number(b.teacher_available) - Number(a.teacher_available) || a.date.localeCompare(b.date) ||
      Math.abs(minutes(a.start_time) - minutes(slot.start_time)) - Math.abs(minutes(b.start_time) - minutes(slot.start_time))).slice(0, 8);
  }

  async changeSession(id: string, originalDate: string, change: ChangeSessionDto, user: IUser) {
    const { classroom, slot, saved } = await this.editableSession(id, originalDate, user, 'schedule');
    const today = todayInVietnam();
    if ((!slot.cancelled && slot.date < today) || saved?.attendance?.length) {
      throw new BadRequestException('Không thể đổi lịch buổi đã qua hoặc đã điểm danh.');
    }
    const next = change.cancelled
      ? { ...slot, cancelled: true, note: change.note.trim() }
      : { ...slot, date: change.date, start_time: change.start_time, end_time: change.end_time, room: change.room.trim(), cancelled: false, note: change.note.trim() };
    if (!change.cancelled) {
      if (!Number.isFinite(dateValue(next.date)) || next.date < today || next.start_time >= next.end_time || !next.room) {
        throw new BadRequestException('Vui lòng chọn ngày, giờ và phòng hợp lệ.');
      }
      await this.ensureSlotAvailable(classroom, next);
    }
    return publicSlot(await this.writeSession(classroom._id, next, change.revision, user));
  }

  async saveAttendance(id: string, originalDate: string, data: SaveAttendanceDto, user: IUser) {
    const { classroom, slot, saved } = await this.editableSession(id, originalDate, user, 'attendance');
    if (slot.cancelled || slot.date > todayInVietnam()) {
      throw new BadRequestException('Chỉ có thể điểm danh buổi học đã đến ngày và chưa bị hủy.');
    }
    const ids = new Set(data.entries.map(item => item.enrollment_id.toLowerCase()));
    const registered = await this.enrollments.countDocuments({
      _id: { $in: [...ids] },
      class_id: classroom._id,
      status: { $in: participatingStatuses },
    }).exec();
    if (ids.size !== data.entries.length || registered !== ids.size) {
      throw new BadRequestException('Danh sách điểm danh có học viên trùng hoặc không thuộc lớp.');
    }
    const attendance = [
      ...(saved?.attendance || []).filter(item => !ids.has(String(item.enrollment_id)))
        .map(item => ({ enrollment_id: String(item.enrollment_id), status: item.status })),
      ...data.entries.map(item => ({ enrollment_id: item.enrollment_id, status: item.status })),
    ];
    const updated = await this.writeSession(classroom._id, slot, data.revision, user, attendance);
    return { ...publicSlot(updated), attendance: updated.attendance };
  }

  async saveGrade(id: string, enrollmentId: string, data: SaveGradeDto, user: IUser) {
    const classroom = await this.getClass(id);
    if (!ownsTeachingClass(user, classroom)) throw new ForbiddenException('Bạn không phụ trách lớp này.');
    if (classroom.status === ClassroomStatus.CANCELLED) throw new BadRequestException('Lớp này đã bị hủy.');
    if (!Types.ObjectId.isValid(enrollmentId) || !(await this.enrollments.exists({
      _id: enrollmentId, class_id: classroom._id, status: { $in: participatingStatuses },
    }).exec())) throw new NotFoundException('Không tìm thấy học viên đang tham gia lớp này.');
    if (data.published && data.midterm === null && data.final === null && !data.note.trim()) {
      throw new BadRequestException('Hãy nhập điểm hoặc nhận xét trước khi công bố.');
    }
    try {
      const grade = await this.grades.findOneAndUpdate(
        { enrollment_id: enrollmentId, class_id: classroom._id, revision: data.revision },
        {
          $set: {
            midterm: data.midterm, final: data.final, note: data.note.trim(), published: data.published,
            updated_by: user._id, revision: data.revision + 1,
          },
        },
        { upsert: data.revision === 0, new: true, runValidators: true },
      ).lean().exec();
      if (grade) return publicGrade(grade);
    } catch (error) {
      if (error?.code !== 11000) throw error;
    }
    throw new ConflictException('Bảng điểm vừa được thay đổi. Vui lòng tải lại.');
  }
}
