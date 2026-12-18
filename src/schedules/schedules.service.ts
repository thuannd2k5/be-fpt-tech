import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { CreateScheduleDto } from './dto/create-schedule.dto';
import { UpdateScheduleDto } from './dto/update-schedule.dto';
import { InjectModel } from '@nestjs/mongoose';
import { DayOfWeek, Schedule, ScheduleDocument } from './schemas/schedule.schema';
import { SoftDeleteModel } from 'mongoose-delete';
import mongoose from 'mongoose';
import aqp from 'api-query-params';
import { IUser } from '../users/user.interface';
import { isAdmin, isManager, isTeacher, requireScope } from '../users/role-scope';
import { Classroom, ClassroomDocument } from '../classrooms/schemas/classroom.schema';
import { ClassSession, ClassSessionDocument } from '../academic/class-session.schema';
import { dateValue, weekdayOfDate } from '../academic/academic-schedule';
import { timePattern } from '../academic/academic.dto';
import { hasScheduleOverlap } from '../rooms/rooms.service';

const escapeRegex = (text: string) => text.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&');
const cleanSubject = (text: string) => {
    if (!text) return text;
    if (text.toLowerCase().startsWith('c') && text.endsWith('  ')) {
        return text.trim() + '++';
    }
    return text;
};

@Injectable()
export class SchedulesService {
    constructor(
        @InjectModel(Schedule.name) private scheduleModel: SoftDeleteModel<ScheduleDocument>,
        @InjectModel(Classroom.name) private classrooms: SoftDeleteModel<ClassroomDocument>,
        @InjectModel(ClassSession.name) private sessions: SoftDeleteModel<ClassSessionDocument>,
    ) { }

    private async validateSlot(user: IUser, day_of_week: DayOfWeek, start_time: string, end_time: string, id?: string) {
        if (!timePattern.test(start_time) || !timePattern.test(end_time) || start_time >= end_time) {
            throw new BadRequestException('Giờ kết thúc phải sau giờ bắt đầu.');
        }
        const conflict = await this.scheduleModel.exists({
            teacher_id: user._id,
            day_of_week,
            start_time: { $lt: end_time },
            end_time: { $gt: start_time },
            ...(id ? { _id: { $ne: id } } : {}),
        });
        if (conflict) throw new BadRequestException('Khung giờ trùng với lịch đã khai báo.');
    }

    async create(createScheduleDto: CreateScheduleDto, user: IUser) {
        requireScope(isTeacher(user));
        const { day_of_week, start_time, end_time, status, note } = createScheduleDto;
        await this.validateSlot(user, day_of_week, start_time, end_time);
        return await this.scheduleModel.create({
            day_of_week, start_time, end_time, status, note,
            teacher_id: user._id,
            createdBy: { _id: user._id, email: user.email }
        });
    }

    async findAll(currentPage: number, limit: number, qs: string, user: IUser) {
        requireScope(isManager(user) || isAdmin(user));
        const { filter, sort, projection } = aqp(qs);
        delete filter.current;
        delete filter.pageSize;

        const subjectFilter = cleanSubject(filter.subject);
        delete filter.subject; // Xóa khỏi filter trực tiếp vì bảng schedules không có cột subject

        const defaultLimit = +limit || 10;
        const current = +currentPage || 1;
        const totalItems = await this.scheduleModel.countDocuments(filter);
        let result = await this.scheduleModel.find(filter)
            .select(projection)
            .skip((current - 1) * defaultLimit)
            .limit(defaultLimit)
            .sort(sort as any)
            .populate({
                path: 'teacher_id',
                select: 'name email phone subject experience_years',
                match: subjectFilter ? { subject: { $regex: escapeRegex(subjectFilter), $options: 'i' } } : {}
            })
            .exec();

        if (subjectFilter) {
            result = result.filter(slot => slot.teacher_id !== null);
        }

        const total = subjectFilter ? result.length : totalItems;

        return {
            meta: { current, pageSize: defaultLimit, pages: Math.ceil(total / defaultLimit), total },
            result
        };
    }

    async findMySchedule(user: IUser) {
        requireScope(isTeacher(user));
        return await this.scheduleModel
            .find({ teacher_id: user._id })
            .sort({ day_of_week: 1, start_time: 1 })
            .exec();
    }

    async findAvailableTeachers(user: IUser, day_of_week?: string, start_time?: string, end_time?: string, subject?: string) {
        requireScope(isManager(user) || isAdmin(user));
        const query: any = {
            status: 'available'
        };

        if (day_of_week) {
            query.day_of_week = day_of_week;
        }

        if (start_time && end_time) {
            query.start_time = { $lte: start_time };
            query.end_time = { $gte: end_time };
        } else if (start_time) {
            query.start_time = { $lte: start_time };
        } else if (end_time) {
            query.end_time = { $gte: end_time };
        }

        const cleanSub = cleanSubject(subject);

        const slots = await this.scheduleModel.find(query)
            .populate({
                path: 'teacher_id',
                select: 'name email phone subject experience_years',
                match: cleanSub ? { subject: { $regex: escapeRegex(cleanSub), $options: 'i' } } : {}
            })
            .sort({ day_of_week: 1, start_time: 1 })
            .exec();

        if (cleanSub) {
            return slots.filter(slot => slot.teacher_id !== null);
        }

        return slots;
    }

    // async findOne(id: string) {
    //     if (!mongoose.Types.ObjectId.isValid(id)) return 'not found schedule';
    //     return await this.scheduleModel.findOne({ _id: id }).populate('teacher_id', 'name email');
    // }

    async update(updateScheduleDto: UpdateScheduleDto, user: IUser) {
        requireScope(isTeacher(user));
        const { _id, day_of_week, start_time, end_time, status, note } = updateScheduleDto;
        const filter = { _id, teacher_id: user._id };
        const current = await this.scheduleModel.findOne(filter).lean().exec();
        if (!current) throw new NotFoundException('Không tìm thấy lịch của bạn.');
        await this.validateSlot(user, day_of_week ?? current.day_of_week, start_time ?? current.start_time, end_time ?? current.end_time, _id);
        return this.scheduleModel.updateOne(filter, {
            day_of_week, start_time, end_time, status, note, updatedBy: { _id: user._id, email: user.email },
        });
    }

    async remove(id: string, user: IUser) {
        requireScope(isTeacher(user));
        if (!mongoose.Types.ObjectId.isValid(id)) throw new NotFoundException('Không tìm thấy lịch của bạn.');
        const filter = { _id: id, teacher_id: user._id };
        const result = await this.scheduleModel.updateOne(filter, {
            deletedBy: { _id: user._id, email: user.email }
        });
        if (!result.matchedCount) throw new NotFoundException('Không tìm thấy lịch của bạn.');
        return await this.scheduleModel.delete(filter);
    }

    async teacherOptions(user: IUser, days: string[], start: string, end: string, from: string, to: string, exclude?: string, teacher?: string) {
        requireScope(isManager(user) || isAdmin(user));
        if (!days.length || !days.every(day => Object.values(DayOfWeek).includes(day as DayOfWeek)) ||
            !timePattern.test(start) || !timePattern.test(end) || start >= end || !Number.isFinite(dateValue(from)) ||
            !Number.isFinite(dateValue(to)) || from > to) {
            throw new BadRequestException('Ngày và giờ phân công lớp không hợp lệ.');
        }
        const [slots, classes] = await Promise.all([
            this.scheduleModel.find({ day_of_week: { $in: days }, ...(teacher ? { teacher_id: teacher } : {}) }).lean().exec(),
            this.classrooms.find({
                status: { $in: ['OPEN', 'FULL'] },
                ...(exclude ? { _id: { $ne: exclude } } : {}),
                ...(teacher ? { teacher_id: teacher } : {}),
            }).lean().exec(),
        ]);
        const moved = await this.sessions.find({
            class_id: { $in: classes.map(item => item._id) }, schedule_changed: true, cancelled: false,
            date: { $gte: from, $lte: to },
        }).lean().exec();
        const classTeachers = new Map(classes.map(item => [String(item._id), String(item.teacher_id)]));
        const booked = new Set<string>();
        const window = { days_of_week: days, start_time: start, end_time: end, start_date: from, end_date: to };
        for (const item of classes) {
            if (hasScheduleOverlap(item, window)) booked.add(String(item.teacher_id));
        }
        for (const item of moved) {
            if (days.some(day => day.toLowerCase() === weekdayOfDate(item.date)) &&
                item.start_time < end && item.end_time > start) booked.add(classTeachers.get(String(item.class_id)));
        }
        const result = new Map<string, 'AVAILABLE' | 'BUSY' | 'BOOKED'>();
        const ids = new Set(slots.map(slot => String(slot.teacher_id)));
        for (const id of ids) {
            const entries = slots.filter(slot => String(slot.teacher_id) === id);
            if (entries.some(slot => slot.status === 'busy' && slot.start_time < end && slot.end_time > start)) {
                result.set(id, 'BUSY');
            } else if (days.every(day => entries.some(slot => slot.day_of_week === day && slot.status === 'available' &&
                slot.start_time <= start && slot.end_time >= end))) result.set(id, 'AVAILABLE');
        }
        for (const id of booked) result.set(id, 'BOOKED');
        return Array.from(result, ([teacher_id, availability]) => ({ teacher_id, availability }));
    }
}
