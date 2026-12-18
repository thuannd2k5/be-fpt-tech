import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import mongoose from 'mongoose';
import { SoftDeleteModel } from 'mongoose-delete';
import aqp from 'api-query-params';
import { Room, RoomDocument } from './schemas/room.schema';
import { Classroom, ClassroomDocument } from '../classrooms/schemas/classroom.schema';
import { CreateRoomDto } from './dto/create-room.dto';
import { UpdateRoomDto } from './dto/update-room.dto';
import { IUser } from '../users/user.interface';
import { dateValue, listSessions, todayInVietnam, weekdayOfDate } from '../academic/academic-schedule';
import { ClassSession, ClassSessionDocument } from '../academic/class-session.schema';

export interface RoomTimeSlot {
  _id: string;
  class_name: string;
  start_time: string;
  end_time: string;
  days_of_week?: string[];
  start_date?: string;
  end_date?: string;
}

export interface ScheduleWindow {
  start_time?: string;
  end_time?: string;
  days_of_week?: string[];
  start_date?: string;
  end_date?: string;
}

export function hasScheduleOverlap(a: ScheduleWindow, b: ScheduleWindow): boolean {
  const startA = (a.start_time || '').trim();
  const endA = (a.end_time || '').trim();
  const startB = (b.start_time || '').trim();
  const endB = (b.end_time || '').trim();
  if (!startA || !endA || !startB || !endB) return false;
  if (!(startA < endB && endA > startB)) return false;

  if (a.start_date && a.end_date && b.start_date && b.end_date) {
    if (!(a.start_date <= b.end_date && a.end_date >= b.start_date)) {
      return false;
    }
  }

  if (a.days_of_week?.length && b.days_of_week?.length) {
    const setB = new Set(b.days_of_week.map((d) => d.trim().toLowerCase()));
    const sharesDay = a.days_of_week.some((d) => setB.has(d.trim().toLowerCase()));
    if (!sharesDay) return false;
  }

  return true;
}

export interface AvailableRoomResult {
  _id: string;
  name: string;
  isAvailable: boolean;
  busySlots: RoomTimeSlot[];
  conflicts: RoomTimeSlot[];
  isFreeInSlot: boolean;
}

@Injectable()
export class RoomsService {
  constructor(
    @InjectModel(Room.name) private roomModel: SoftDeleteModel<RoomDocument>,
    @InjectModel(Classroom.name) private classroomModel: SoftDeleteModel<ClassroomDocument>,
    @InjectModel(ClassSession.name) private sessionModel: SoftDeleteModel<ClassSessionDocument>,
  ) {}

  async create(createRoomDto: CreateRoomDto, user?: IUser): Promise<Room> {
    const trimmedName = createRoomDto.name.trim();
    const existing = await this.roomModel
      .findOne({ name: new RegExp(`^${trimmedName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') })
      .exec();
    if (existing) {
      throw new BadRequestException(`Phòng học "${trimmedName}" đã tồn tại.`);
    }

    const room = new this.roomModel({
      name: trimmedName,
      isAvailable: createRoomDto.isAvailable ?? true,
      ...(user ? { createdBy: { _id: user._id, email: user.email } } : {}),
    });
    return room.save();
  }

  async findAll(currentPage = 1, limit = 10, qs = '') {
    const { filter, sort, population, projection } = aqp(qs);
    delete filter.current;
    delete filter.pageSize;

    const defaultLimit = +limit || 10;
    const current = +currentPage || 1;
    const totalItems = await this.roomModel.countDocuments(filter);

    const result = await this.roomModel
      .find(filter)
      .select(projection)
      .skip((current - 1) * defaultLimit)
      .limit(defaultLimit)
      .sort((sort && Object.keys(sort).length ? sort : { name: 1 }) as any)
      .populate(population)
      .exec();

    return {
      meta: {
        current,
        pageSize: defaultLimit,
        pages: Math.ceil(totalItems / defaultLimit),
        total: totalItems,
      },
      result,
    };
  }

  async findAvailableForSlot(
    startTime?: string,
    endTime?: string,
    excludeClassId?: string,
    daysOfWeek?: string,
    startDate?: string,
    endDate?: string,
  ): Promise<AvailableRoomResult[]> {
    const rooms = await this.roomModel
      .find({ isAvailable: { $ne: false } })
      .sort({ name: 1 })
      .lean()
      .exec();

    const classFilter: Record<string, any> = {
      status: { $in: ['OPEN', 'FULL'] },
    };
    if (excludeClassId && mongoose.Types.ObjectId.isValid(excludeClassId)) {
      classFilter._id = { $ne: new mongoose.Types.ObjectId(excludeClassId) };
    }

    const activeClasses = await this.classroomModel
      .find(classFilter)
      .select('_id class_name room start_time end_time days_of_week start_date end_date')
      .sort({ start_time: 1 })
      .lean()
      .exec();

    const parsedDays = daysOfWeek
      ? daysOfWeek.split(',').map((d) => d.trim()).filter(Boolean)
      : [];
    const targetWindow: ScheduleWindow = {
      start_time: startTime?.trim(),
      end_time: endTime?.trim(),
      days_of_week: parsedDays,
      start_date: startDate?.trim(),
      end_date: endDate?.trim(),
    };
    const hasSlot = Boolean(targetWindow.start_time && targetWindow.end_time);
    const onDate = startDate && startDate === endDate && Number.isFinite(dateValue(startDate)) ? startDate : undefined;
    const overrides = await this.sessionModel.find({
      class_id: { $in: activeClasses.map(item => item._id) },
      schedule_changed: true,
      ...(startDate && endDate ? {
        $or: [{ date: { $gte: startDate, $lte: endDate } }, { original_date: { $gte: startDate, $lte: endDate } }],
      } : { date: { $gte: todayInVietnam() } }),
    }).lean().exec();
    const classNames = new Map(activeClasses.map(item => [String(item._id), item.class_name]));
    const sessionSlots = onDate ? activeClasses.flatMap(item =>
      item.start_date && item.end_date && item.days_of_week?.length
        ? listSessions(item, onDate, onDate, overrides.filter(session => String(session.class_id) === String(item._id)))
            .filter(session => !session.cancelled).map(session => ({ ...session, class_id: item._id }))
        : overrides.filter(session => String(session.class_id) === String(item._id) && session.date === onDate && !session.cancelled),
    ) : overrides.filter(session => !session.cancelled);

    return rooms.map((room) => {
      const recurringSlots: RoomTimeSlot[] = activeClasses
        .filter((cls) => cls.room?.trim() === room.name?.trim() &&
          (!onDate || !cls.start_date || !cls.end_date || !cls.days_of_week?.length))
        .map((cls) => ({
          _id: String(cls._id),
          class_name: cls.class_name || '',
          start_time: cls.start_time || '',
          end_time: cls.end_time || '',
          days_of_week: cls.days_of_week || [],
          start_date: cls.start_date || '',
          end_date: cls.end_date || '',
        }));
      const busySlots = recurringSlots.concat(sessionSlots.filter(session => session.room === room.name).map(session => ({
        _id: String(session.class_id),
        class_name: classNames.get(String(session.class_id)) || '',
        start_time: session.start_time,
        end_time: session.end_time,
        days_of_week: [weekdayOfDate(session.date)],
        start_date: session.date,
        end_date: session.date,
      })));

      const conflicts = hasSlot
        ? busySlots.filter((slot) => hasScheduleOverlap(slot, targetWindow))
        : [];

      return {
        _id: String(room._id),
        name: room.name,
        isAvailable: room.isAvailable,
        busySlots,
        conflicts,
        isFreeInSlot: conflicts.length === 0,
      };
    });
  }

  async findOne(id: string): Promise<Room> {
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new NotFoundException(`Room with id ${id} not found`);
    }
    const room = await this.roomModel.findById(id).exec();
    if (!room) {
      throw new NotFoundException(`Room with id ${id} not found`);
    }
    return room;
  }

  async update(id: string, updateRoomDto: UpdateRoomDto, user?: IUser) {
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new NotFoundException(`Room with id ${id} not found`);
    }
    const existing = await this.roomModel.findById(id).exec();
    if (!existing) {
      throw new NotFoundException(`Room with id ${id} not found`);
    }

    const updatePayload: Record<string, any> = {
      ...(user ? { updatedBy: { _id: user._id, email: user.email } } : {}),
    };

    if (updateRoomDto.name !== undefined) {
      const trimmedName = updateRoomDto.name.trim();
      if (!trimmedName) {
        throw new BadRequestException('Tên phòng học không được để trống.');
      }
      const duplicate = await this.roomModel
        .findOne({
          _id: { $ne: id },
          name: new RegExp(`^${trimmedName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
        })
        .exec();
      if (duplicate) {
        throw new BadRequestException(`Phòng học "${trimmedName}" đã tồn tại.`);
      }
      updatePayload.name = trimmedName;
    }

    if (updateRoomDto.isAvailable !== undefined) {
      updatePayload.isAvailable = updateRoomDto.isAvailable;
    }

    return await this.roomModel.updateOne({ _id: id }, updatePayload).exec();
  }

  async setAvailability(id: string, isAvailable: boolean): Promise<Room> {
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new NotFoundException(`Room with id ${id} not found`);
    }
    const room = await this.roomModel
      .findByIdAndUpdate(id, { isAvailable }, { new: true })
      .exec();
    if (!room) {
      throw new NotFoundException(`Room with id ${id} not found`);
    }
    return room;
  }

  async remove(id: string, user?: IUser) {
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new NotFoundException(`Room with id ${id} not found`);
    }
    const existing = await this.roomModel.findById(id).exec();
    if (!existing) {
      throw new NotFoundException(`Room with id ${id} not found`);
    }
    if (user) {
      await this.roomModel
        .updateOne({ _id: id }, { deletedBy: { _id: user._id, email: user.email } })
        .exec();
    }
    return await this.roomModel.delete({ _id: id });
  }
}
