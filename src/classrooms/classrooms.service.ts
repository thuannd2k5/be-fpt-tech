import { BadRequestException, Injectable } from '@nestjs/common';
import { CreateClassroomDto } from './dto/create-classroom.dto';
import { UpdateClassroomDto } from './dto/update-classroom.dto';
import { InjectModel } from '@nestjs/mongoose';
import { Classroom, ClassroomDocument } from './schemas/classroom.schema';
import { SoftDeleteModel } from 'mongoose-delete';
import mongoose from 'mongoose';
import aqp from 'api-query-params';
import { IUser } from '../users/user.interface';
import { Enrollment, EnrollmentDocument } from '../enrollments/schemas/enrollment.schema';
import { Course, CourseDocument } from '../courses/schemas/course.schema';
import { Room, RoomDocument } from '../rooms/schemas/room.schema';
import { hasScheduleOverlap, ScheduleWindow } from '../rooms/rooms.service';
import { listSessions, weekdayOfDate } from '../academic/academic-schedule';
import { ClassSession, ClassSessionDocument } from '../academic/class-session.schema';
import { SchedulesService } from '../schedules/schedules.service';
import { isAdmin, isManager, isTeacher, needsTeacherReview, requireScope, roleName } from '../users/role-scope';
import { UsersService } from '../users/users.service';

@Injectable()
export class ClassroomsService {
  constructor(
    @InjectModel(Classroom.name) private classroomModel: SoftDeleteModel<ClassroomDocument>,
    @InjectModel(Enrollment.name) private enrollmentModel: SoftDeleteModel<EnrollmentDocument>,
    @InjectModel(Course.name) private courseModel: SoftDeleteModel<CourseDocument>,
    @InjectModel(Room.name) private roomModel: SoftDeleteModel<RoomDocument>,
    @InjectModel(ClassSession.name) private sessionModel: SoftDeleteModel<ClassSessionDocument>,
    private readonly schedules: SchedulesService,
    private readonly users: UsersService,
  ) { }

  private async ensureRoomFreeInSlot(
    roomName?: string,
    startTime?: string,
    endTime?: string,
    targetStatus?: string,
    excludeClassId?: string,
    daysOfWeek?: string[],
    startDate?: string,
    endDate?: string,
  ) {
    const trimmed = roomName?.trim();
    if (!trimmed) return;
    const isActiveStatus = !targetStatus || ['OPEN', 'FULL'].includes(targetStatus);
    if (!isActiveStatus) return;

    const roomDoc = await this.roomModel.findOne({ name: trimmed }).exec();
    if (roomDoc && roomDoc.isAvailable === false) {
      throw new BadRequestException(`Phòng học "${trimmed}" hiện đang tạm ngưng sử dụng.`);
    }

    const start = startTime?.trim();
    const end = endTime?.trim();
    if (!start || !end) return;

    const conflictFilter: Record<string, any> = {
      room: trimmed,
      status: { $in: ['OPEN', 'FULL'] },
      start_time: { $lt: end },
      end_time: { $gt: start },
    };
    if (excludeClassId && mongoose.Types.ObjectId.isValid(excludeClassId)) {
      conflictFilter._id = { $ne: new mongoose.Types.ObjectId(excludeClassId) };
    }

    const candidates = await this.classroomModel
      .find(conflictFilter)
      .select('class_name room status start_time end_time days_of_week start_date end_date')
      .lean()
      .exec();

    const onDate = startDate && startDate === endDate && weekdayOfDate(startDate) ? startDate : undefined;
    const overrides = onDate && candidates.length ? await this.sessionModel.find({
      class_id: { $in: candidates.map(candidate => candidate._id) },
      schedule_changed: true,
      $or: [{ original_date: onDate }, { date: onDate }],
    }).lean().exec() : [];
    const conflict = candidates.find(candidate => {
      if (onDate && candidate.start_date && candidate.end_date && candidate.days_of_week?.length) {
        return listSessions(candidate, onDate, onDate, overrides.filter(session =>
          String(session.class_id) === String(candidate._id),
        )).some(session => !session.cancelled && session.room === trimmed &&
          session.start_time < end && session.end_time > start);
      }
      return hasScheduleOverlap(candidate, {
        start_time: start,
        end_time: end,
        days_of_week: daysOfWeek,
        start_date: startDate,
        end_date: endDate,
      });
    });

    if (conflict) {
      throw new BadRequestException(
        `Phòng "${trimmed}" đã có lớp "${conflict.class_name}" học từ ${conflict.start_time} đến ${conflict.end_time}.`,
      );
    }

    const sessions = await this.sessionModel.find({
      room: trimmed,
      cancelled: false,
      schedule_changed: true,
      start_time: { $lt: end },
      end_time: { $gt: start },
      ...(startDate && endDate ? { date: { $gte: startDate, $lte: endDate } } : {}),
      ...(excludeClassId ? { class_id: { $ne: excludeClassId } } : {}),
    }).select('class_id date').lean().exec();
    const conflictingIds = sessions.filter(session => !daysOfWeek?.length ||
      daysOfWeek.some(day => day.trim().toLowerCase() === weekdayOfDate(session.date)))
      .map(session => session.class_id);
    if (conflictingIds.length && await this.classroomModel.exists({
      _id: { $in: conflictingIds }, status: { $in: ['OPEN', 'FULL'] },
    }).exec()) {
      throw new BadRequestException(`Phòng "${trimmed}" đã được đặt cho một buổi học đổi lịch.`);
    }
  }

  private async syncCapacityStatus(classroom: { _id: mongoose.Types.ObjectId; status: string; max_student: string }) {
    if (!['OPEN', 'FULL'].includes(classroom.status)) return classroom.status;
    const capacity = Number(classroom.max_student);
    if (!Number.isFinite(capacity) || capacity <= 0) return classroom.status;

    const enrolledCount = await this.enrollmentModel.countDocuments({
      class_id: classroom._id,
      status: { $ne: 'CANCELLED' },
    });
    const status = enrolledCount >= capacity ? 'FULL' : 'OPEN';
    if (status !== classroom.status) {
      await this.classroomModel.updateOne({ _id: classroom._id }, { status }).exec();
    }
    return status;
  }

  async create(createClassroomDto: CreateClassroomDto, user: IUser) {
    requireScope(isAdmin(user) || isManager(user));
    await this.checkTeacher(user, String(createClassroomDto.teacher_id), createClassroomDto, createClassroomDto.status);
    await this.ensureRoomFreeInSlot(
      createClassroomDto.room,
      createClassroomDto.start_time,
      createClassroomDto.end_time,
      createClassroomDto.status,
      undefined,
      createClassroomDto.days_of_week,
      createClassroomDto.start_date,
      createClassroomDto.end_date,
    );
    return await this.classroomModel.create({
      ...createClassroomDto,
      createdBy: { _id: user._id, email: user.email },
    });
  }

  async findAll(currentPage: number, limit: number, qs: string) {
    const { filter, sort, population, projection } = aqp(qs);
    delete filter.current; delete filter.pageSize;
    const defaultLimit = +limit || 10; const current = +currentPage || 1;
    const totalItems = await this.classroomModel.countDocuments(filter);
    const result = await this.classroomModel.find(filter)
      .select(projection)
      .skip((current - 1) * defaultLimit)
      .limit(defaultLimit)
      .sort(sort as any)
      .populate({ path: 'course_id', select: 'name description level duration' })
      .populate({ path: 'teacher_id', select: 'name email phone' })
      .populate(population)
      .exec();
    const statuses = await Promise.all(result.map(classroom => this.syncCapacityStatus(classroom)));
    result.forEach((classroom, index) => {
      classroom.status = statuses[index] as typeof classroom.status;
    });
    return {
      meta: {
        current,
        pageSize: defaultLimit,
        pages: Math.ceil(totalItems / defaultLimit),
        total: totalItems
      },
      result
    };
  }

  async findOne(id: string) {
    if (!mongoose.Types.ObjectId.isValid(id)) return 'not found classroom';
    const classroom = await this.classroomModel.findOne({ _id: id })
      .populate('course_id')
      .populate('teacher_id', 'name email');
    if (classroom) {
      classroom.status = await this.syncCapacityStatus(classroom) as typeof classroom.status;
    }
    return classroom;
  }

  async findOpenForCourse(courseId: string) {
    if (!mongoose.Types.ObjectId.isValid(courseId)) {
      throw new BadRequestException('ID khóa học không hợp lệ.');
    }
    const course = await this.courseModel.findById(courseId).select('status').lean().exec();
    if (course?.status?.toUpperCase() === 'INACTIVE') return [];

    const classrooms = await this.classroomModel.find({ course_id: courseId, status: { $in: ['OPEN', 'FULL'] } })
      .select('class_name room start_date end_date days_of_week start_time end_time status max_student')
      .sort({ start_date: 1, start_time: 1 })
      .exec();
    const available = [];
    for (const classroom of classrooms) {
      const status = await this.syncCapacityStatus(classroom);
      classroom.status = status as typeof classroom.status;
      if (status === 'OPEN') available.push(classroom);
    }
    return available;
  }

  async findTeaching(user: IUser) {
    requireScope(isTeacher(user));
    const classrooms = await this.classroomModel.find({ teacher_id: user._id })
      .populate('course_id teacher_id', 'name email')
      .sort({ start_time: 1 })
      .exec();
    await Promise.all(classrooms.map(async classroom => {
      classroom.status = await this.syncCapacityStatus(classroom) as typeof classroom.status;
    }));
    return classrooms;
  }

  async update(updateClassroomDto: UpdateClassroomDto, user: IUser) {
    requireScope(isAdmin(user) || isManager(user));
    const existing = await this.classroomModel.findById(updateClassroomDto._id).exec();
    const nextRoom = updateClassroomDto.room ?? existing?.room;
    const nextStart = updateClassroomDto.start_time ?? existing?.start_time;
    const nextEnd = updateClassroomDto.end_time ?? existing?.end_time;
    const nextStatus = updateClassroomDto.status ?? existing?.status;
    const nextDays = updateClassroomDto.days_of_week ?? existing?.days_of_week;
    const nextStartDate = updateClassroomDto.start_date ?? existing?.start_date;
    const nextEndDate = updateClassroomDto.end_date ?? existing?.end_date;
    await this.checkTeacher(user, String(updateClassroomDto.teacher_id ?? existing?.teacher_id ?? ''), {
      start_time: nextStart, end_time: nextEnd, start_date: nextStartDate, end_date: nextEndDate, days_of_week: nextDays,
    }, nextStatus, updateClassroomDto._id);

    await this.ensureRoomFreeInSlot(
      nextRoom,
      nextStart,
      nextEnd,
      nextStatus,
      updateClassroomDto._id,
      nextDays,
      nextStartDate,
      nextEndDate,
    );

    return await this.classroomModel.updateOne(
      { _id: updateClassroomDto._id },
      { ...updateClassroomDto, updatedBy: { _id: user._id, email: user.email } },
    );
  }

  async remove(id: string, user: IUser) {
    requireScope(isAdmin(user) || isManager(user));
    if (!mongoose.Types.ObjectId.isValid(id)) return 'not found classroom';
    await this.classroomModel.updateOne({ _id: id }, { deletedBy: { _id: user._id, email: user.email } });
    return await this.classroomModel.delete({ _id: id });
  }

  private async checkTeacher(user: IUser, teacher: string, slot: ScheduleWindow, status?: string, exclude?: string) {
    if (status && !['OPEN', 'FULL'].includes(status)) return;
    const candidate = await this.users.findOne(teacher);
    const role = candidate && typeof candidate !== 'string' ? candidate.role as unknown as { name?: string } : undefined;
    if (!candidate || typeof candidate === 'string' || !['TEACHER', 'GIANG VIEN'].includes(roleName(role?.name)) ||
        needsTeacherReview(candidate) || candidate.status?.toUpperCase() === 'INACTIVE') {
      throw new BadRequestException('Hãy chọn giảng viên đang hoạt động.');
    }
    if (!slot.days_of_week?.length || !slot.start_date || !slot.end_date || !slot.start_time || !slot.end_time) return;
    const [entry] = await this.schedules.teacherOptions(
      user, slot.days_of_week, slot.start_time, slot.end_time, slot.start_date, slot.end_date, exclude, teacher,
    );
    if (entry?.availability === 'BUSY' || entry?.availability === 'BOOKED') {
      throw new BadRequestException('Giảng viên đã báo bận hoặc có lớp trùng khung giờ.');
    }
  }
}
