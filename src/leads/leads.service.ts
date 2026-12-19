import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import mongoose, { Connection } from 'mongoose';
import { SoftDeleteModel } from 'mongoose-delete';
import aqp from 'api-query-params';
import { CreateLeadDto } from './dto/create-lead.dto';
import { UpdateLeadDto } from './dto/update-lead.dto';
import { Lead, LeadDocument } from './schemas/lead.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import { IUser } from '../users/user.interface';
import { isAdmin, isConsultant, isLearner, isManager, needsTeacherReview, requireScope } from '../users/role-scope';
import { EnrollmentsService } from '../enrollments/enrollments.service';
import { Classroom, ClassroomDocument } from '../classrooms/schemas/classroom.schema';

const inboxFilter = (user: IUser) => ({ $or: [{ consultant_id: user._id }, { consultant_id: null }] });
const publicStatusFields = 'full_name course_name status createdAt updatedAt';

@Injectable()
export class LeadsService {
  constructor(
    @InjectModel(Lead.name) private leadModel: SoftDeleteModel<LeadDocument>,
    @InjectModel(User.name) private users: SoftDeleteModel<UserDocument>,
    @InjectConnection() private connection: Connection,
    private enrollments: EnrollmentsService,
    @InjectModel(Classroom.name) private classrooms: SoftDeleteModel<ClassroomDocument>,
  ) {}

  private createDraft({ full_name, phone, email, course_name, note }: CreateLeadDto) {
    return { full_name: full_name.trim(), phone: phone.trim(), email: email.trim(), course_name: course_name.trim(), note: note?.trim(), status: 'NEW' };
  }

  create(data: CreateLeadDto, user?: IUser) {
    return this.leadModel.create({
      ...this.createDraft(data),
      ...(user ? { createdBy: { _id: user._id, email: user.email } } : {}),
    });
  }

  async createMine(data: CreateLeadDto, user: IUser) {
    requireScope(isLearner(user) && !needsTeacherReview(user));
    if (data.preferred_class_id) {
      const classroom = await this.classrooms.findOne({ _id: data.preferred_class_id, status: { $in: ['OPEN', 'FULL'] } })
        .select('course_id').populate<{ course_id: { name: string; status?: string } }>('course_id', 'name status').lean().exec();
      if (!classroom?.course_id?.name || classroom.course_id.status?.toUpperCase() === 'INACTIVE') {
        throw new BadRequestException('Lớp quan tâm hiện đã ngừng tuyển sinh.');
      }
      data = { ...data, course_name: classroom.course_id.name };
    }
    return this.leadModel.create({
      ...this.createDraft({ ...data, email: user.email }),
      preferred_class_id: data.preferred_class_id,
      requester_id: user._id,
      createdBy: { _id: user._id, email: user.email },
    });
  }

  findMine(user: IUser) {
    requireScope(isLearner(user) && !needsTeacherReview(user));
    return this.leadModel.find({
      $or: [{ requester_id: user._id }, { 'createdBy._id': { $in: [String(user._id), new mongoose.Types.ObjectId(user._id)] } }],
    }).select(publicStatusFields).sort({ createdAt: -1 }).lean().exec();
  }

  createForStaff(data: CreateLeadDto, user: IUser) {
    requireScope(isConsultant(user));
    return this.leadModel.create({
      ...this.createDraft(data),
      consultant_id: user._id,
      createdBy: { _id: user._id, email: user.email },
    });
  }

  async findAll(currentPage: number, limit: number, qs: string, user: IUser) {
    requireScope(isAdmin(user) || isManager(user) || isConsultant(user));
    const { filter, sort, projection } = aqp(qs);
    delete filter.current;
    delete filter.pageSize;
    const scope = isConsultant(user) ? { $and: [filter, inboxFilter(user)] } : filter;
    const pageSize = Math.min(1000, Math.max(1, limit || 10));
    const current = Math.max(1, currentPage || 1);
    const [total, result] = await Promise.all([
      this.leadModel.countDocuments(scope).exec(),
      this.leadModel.find(scope).select(projection).populate('consultant_id', 'name email')
        .skip((current - 1) * pageSize).limit(pageSize).sort(sort as any).exec(),
    ]);
    return { meta: { current, pageSize, pages: Math.ceil(total / pageSize), total }, result };
  }

  async findOne(id: string, user: IUser) {
    requireScope(isAdmin(user) || isManager(user) || isConsultant(user));
    if (!mongoose.Types.ObjectId.isValid(id)) throw new NotFoundException('Không tìm thấy yêu cầu tư vấn.');
    const lead = await this.leadModel.findOne({ _id: id, ...(isConsultant(user) ? inboxFilter(user) : {}) })
      .populate('consultant_id', 'name email').exec();
    if (!lead) throw new NotFoundException('Không tìm thấy yêu cầu tư vấn.');
    return lead;
  }

  findAssignedToMe(user: IUser) {
    requireScope(isConsultant(user));
    return this.leadModel.find({ consultant_id: user._id }).sort({ createdAt: -1 }).exec();
  }

  findConsultantInbox(user: IUser) {
    requireScope(isConsultant(user));
    return this.leadModel.find(inboxFilter(user)).sort({ createdAt: -1 }).exec();
  }

  async claim(id: string, user: IUser) {
    requireScope(isConsultant(user));
    if (!mongoose.Types.ObjectId.isValid(id)) throw new NotFoundException('Không tìm thấy yêu cầu tư vấn.');
    const lead = await this.leadModel.findOneAndUpdate(
      { _id: id, ...inboxFilter(user), status: { $nin: ['ENROLLED', 'CANCELLED'] } },
      { $set: { consultant_id: user._id, updatedBy: { _id: user._id, email: user.email } } },
      { new: true },
    ).exec();
    if (!lead) throw new ConflictException('Yêu cầu đã được tiếp nhận hoặc đã kết thúc.');
    return lead;
  }

  async convert(id: string, classId: string, user: IUser) {
    requireScope(isConsultant(user) || isAdmin(user));
    if (!mongoose.Types.ObjectId.isValid(id)) throw new NotFoundException('Không tìm thấy yêu cầu tư vấn.');
    return this.connection.transaction(async session => {
      const lead = await this.leadModel.findOne({
        _id: id, ...(isConsultant(user) ? { consultant_id: user._id } : {}),
      }).session(session).exec();
      if (!lead) throw new NotFoundException('Hãy tiếp nhận yêu cầu tư vấn trước khi ghi danh.');
      if (lead.enrollment_id) {
        if (!await this.enrollments.isForClass(String(lead.enrollment_id), classId, session)) {
          throw new ConflictException('Yêu cầu đã được ghi danh. Hãy xem lớp đã chọn.');
        }
        return { enrollment_id: lead.enrollment_id, status: lead.status };
      }
      if (lead.status === 'CANCELLED') throw new ConflictException('Yêu cầu đã hủy.');
      const student = await this.users.findOne(
        lead.requester_id ? { _id: lead.requester_id } : { email: { $regex: `^${lead.email.replace(/[.*+?^$${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' } },
      ).select('_id status').session(session).lean().exec();
      if (!student) throw new BadRequestException('Khách hàng cần đăng ký tài khoản với email đã tư vấn trước khi ghi danh.');
      const enrollment = await this.enrollments.enrollConsultedStudent(String(student._id), classId, user, session);
      lead.status = 'ENROLLED';
      lead.enrollment_id = enrollment._id;
      lead.requester_id = student._id;
      lead.updatedBy = { _id: new mongoose.Types.ObjectId(user._id), email: user.email };
      await lead.save({ session });
      return { enrollment_id: lead.enrollment_id, status: lead.status };
    });
  }

  async update(data: UpdateLeadDto, user: IUser) {
    requireScope(isConsultant(user) || isAdmin(user) || isManager(user));
    const scope = { _id: data._id, ...(isConsultant(user) ? { consultant_id: user._id } : {}) };
    const lead = await this.leadModel.findOne(scope).lean().exec();
    if (!lead) throw new NotFoundException('Không tìm thấy yêu cầu tư vấn thuộc phạm vi của bạn.');
    if (data.status === 'ENROLLED' && !lead.enrollment_id) {
      throw new BadRequestException('Hãy tạo ghi danh vào lớp trước khi đánh dấu đã ghi danh.');
    }
    if (lead.enrollment_id && data.status && data.status !== 'ENROLLED') {
      throw new ConflictException('Yêu cầu này đã có ghi danh.');
    }
    const allowed = isConsultant(user)
      ? { status: data.status, note: data.note }
      : { status: data.status, note: data.note, consultant_id: data.consultant_id, course_name: data.course_name,
        full_name: data.full_name, email: data.email, phone: data.phone };
    const result = await this.leadModel.updateOne(
      { ...scope, status: lead.status, enrollment_id: lead.enrollment_id ?? null },
      { $set: { ...allowed, updatedBy: { _id: user._id, email: user.email } } },
    ).exec();
    if (!result.matchedCount) throw new ConflictException('Yêu cầu vừa thay đổi. Vui lòng tải lại.');
    return result;
  }

  async remove(id: string, user: IUser) {
    requireScope(isAdmin(user) || isManager(user));
    if (!mongoose.Types.ObjectId.isValid(id)) throw new NotFoundException('Không tìm thấy yêu cầu tư vấn.');
    const filter = { _id: id, enrollment_id: null };
    await this.leadModel.updateOne(filter, { deletedBy: { _id: user._id, email: user.email } });
    return this.leadModel.delete(filter);
  }
}
