import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { ClientSession, Connection, Model, Types } from 'mongoose';
import { EnrollmentGrade, EnrollmentGradeDocument } from '../academic/enrollment-grade.schema';
import { Classroom, ClassroomDocument } from '../classrooms/schemas/classroom.schema';
import { Course, CourseDocument } from '../courses/schemas/course.schema';
import { Enrollment, EnrollmentDocument, EnrollmentStatus } from '../enrollments/schemas/enrollment.schema';
import { SeatOffersService } from '../enrollments/seat-offers.service';
import { Invoice, InvoiceDocument } from '../invoices/schemas/invoice.schema';
import { hasScheduleOverlap } from '../rooms/rooms.service';
import { User, UserDocument } from '../users/schemas/user.schema';
import { hasGrant, isAccountant, isAdmin, isManager, isStudent, requireScope } from '../users/role-scope';
import { IUser } from '../users/user.interface';
import { RequestTransferDto, ReviewTransferDto } from './class-transfer.dto';
import { ClassTransfer, ClassTransferDocument } from './class-transfer.schema';

const inactive = [EnrollmentStatus.CANCELLED, EnrollmentStatus.COMPLETED];
const actors = (user: IUser) => ({ _id: user._id, email: user.email });
const fromStatus = (paid: number, total: number) =>
  paid >= total ? ['PAID', EnrollmentStatus.STUDYING] as const :
    paid > 0 ? ['PARTIAL', EnrollmentStatus.PARTIAL] as const : ['UNPAID', EnrollmentStatus.WAITING_PAYMENT] as const;

@Injectable()
export class ClassTransfersService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(ClassTransfer.name) private readonly transfers: Model<ClassTransferDocument>,
    @InjectModel(Classroom.name) private readonly classrooms: Model<ClassroomDocument>,
    @InjectModel(Enrollment.name) private readonly enrollments: Model<EnrollmentDocument>,
    @InjectModel(Invoice.name) private readonly invoices: Model<InvoiceDocument>,
    @InjectModel(Course.name) private readonly courses: Model<CourseDocument>,
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    @InjectModel(EnrollmentGrade.name) private readonly grades: Model<EnrollmentGradeDocument>,
    private readonly seats: SeatOffersService,
  ) {}

  async options(enrollmentId: string, user: IUser) {
    requireScope(isStudent(user));
    const enrollment = await this.ownEnrollment(enrollmentId, user);
    const source = await this.classrooms.findById(enrollment.class_id).select('course_id').lean().exec();
    if (!source) throw new NotFoundException('Không tìm thấy lớp hiện tại.');
    const choices = await this.seats.availability(String(source.course_id));
    return choices.filter(item => String(item._id) !== String(source._id) && item.status === 'OPEN');
  }

  private async ownEnrollment(id: string, user: IUser, session?: ClientSession) {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Không tìm thấy ghi danh.');
    const result = await this.enrollments.findOne({ _id: id, student_id: user._id, status: { $nin: inactive } })
      .session(session || null).lean().exec();
    if (!result) throw new NotFoundException('Không tìm thấy ghi danh đang hiệu lực.');
    return result;
  }

  async request(input: RequestTransferDto, user: IUser) {
    requireScope(isStudent(user));
    const reason = input.reason.trim();
    if (!reason) throw new BadRequestException('Nhập lý do chuyển lớp.');
    return this.connection.transaction(async (session) => {
      await this.lockStudent(user._id, session);
      const enrollment = await this.ownEnrollment(input.enrollment_id, user, session);
      const previous = await this.transfers.findOne({ enrollment_id: enrollment._id, active: true }).session(session).lean().exec();
      if (previous) {
        if (String(previous.to_class) === input.to_class) return previous;
        throw new ConflictException('Ghi danh đang có yêu cầu chuyển lớp.');
      }
      const source = await this.classrooms.findById(enrollment.class_id).session(session).lean().exec();
      const target = await this.classrooms.findById(input.to_class).session(session).lean().exec();
      await this.checkTarget(source, target, String(enrollment._id), user._id, session);
      const [row] = await this.transfers.create([{
        enrollment_id: enrollment._id, student_id: user._id, from_class: enrollment.class_id,
        to_class: input.to_class, reason, status: 'PENDING', active: true,
      }], { session });
      return row.toJSON();
    });
  }

  async list(user: IUser) {
    const manager = isManager(user) || isAdmin(user);
    const finance = this.isFinance(user);
    requireScope(manager || finance || isStudent(user));
    const filter = manager ? {} : finance ? { reconciled_by: { $exists: true }, status: 'APPROVED' } : { student_id: user._id };
    return this.transfers.find(finance && !manager ? { $or: [filter, { status: 'FINANCE_REVIEW' }] } : filter)
      .populate('from_class to_class', 'class_name start_time end_time')
      .populate('student_id', 'name').sort({ createdAt: -1, _id: -1 }).limit(100).lean().exec();
  }

  async cancel(id: string, user: IUser) {
    requireScope(isStudent(user));
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Không tìm thấy yêu cầu.');
    const result = await this.transfers.findOneAndUpdate(
      { _id: id, student_id: user._id, active: true },
      { $set: { status: 'CANCELLED', active: false } }, { new: true },
    ).lean().exec();
    if (!result) throw new ConflictException('Yêu cầu không còn chờ xử lý.');
    return result;
  }

  async review(id: string, input: ReviewTransferDto, user: IUser, finance = false) {
    requireScope(finance ? this.isFinance(user) || isAdmin(user) : isManager(user) || isAdmin(user));
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Không tìm thấy yêu cầu.');
    return this.connection.transaction(async (session) => {
      const row = await this.transfers.findById(id).session(session).exec();
      if (!row) throw new NotFoundException('Không tìm thấy yêu cầu.');
      if (row.status !== (finance ? 'FINANCE_REVIEW' : 'PENDING')) {
        throw new ConflictException('Yêu cầu không còn ở bước xử lý này.');
      }
      if (input.decision === 'reject') {
        row.status = 'REJECTED';
        row.active = false;
        row.review_note = input.note?.trim();
        if (finance) row.reconciled_by = new Types.ObjectId(user._id);
        else row.reviewed_by = new Types.ObjectId(user._id);
        return row.save({ session });
      }
      await this.lockStudent(String(row.student_id), session);
      const enrollment = await this.enrollments.findOne({
        _id: row.enrollment_id, class_id: row.from_class, student_id: row.student_id, status: { $nin: inactive },
      }).session(session).lean().exec();
      if (!enrollment) throw new ConflictException('Ghi danh ban đầu đã thay đổi.');
      const classes = new Map<string, Awaited<ReturnType<SeatOffersService['lockClass']>>>();
      for (const classId of [String(row.from_class), String(row.to_class)].sort()) {
        classes.set(classId, await this.seats.lockClass(classId, session));
      }
      const source = classes.get(String(row.from_class)) ?? null;
      const target = classes.get(String(row.to_class)) ?? null;
      await this.checkTarget(source, target, String(enrollment._id), String(row.student_id), session);
      if (!source || !target) throw new NotFoundException('Không tìm thấy lớp học.');
      if (await this.seats.offerNext(target, session) <= 0) throw new ConflictException('Lớp đích đã đủ chỗ hoặc có chỗ đang được giữ.');

      const invoice = await this.invoices.findOne({ enrollment_id: row.enrollment_id }).session(session).lean().exec();
      if (!invoice || ['CANCELLED', 'WAITING_CONFIRMATION'].includes(invoice.status)) {
        throw new ConflictException('Hóa đơn cần được kiểm tra trước khi chuyển lớp.');
      }
      const course = await this.courses.findById(target.course_id).select('price status').session(session).lean().exec();
      const amount = course?.price == null || course.price === '' ? NaN : Number(course.price);
      if (!course || course.status?.toUpperCase() === 'INACTIVE' || !Number.isFinite(amount) || amount < 0) {
        throw new ConflictException('Học phí của khóa học chưa hợp lệ.');
      }
      const discount = Math.min(amount, Math.max(0, Number(invoice.discount_amount || 0)));
      const newFee = amount - discount;
      const oldFee = Number(invoice.final_amount ?? invoice.amount);
      const paid = invoice.paid_amount ?? (invoice.status === 'PAID' ? oldFee : 0);
      if (!Number.isFinite(oldFee) || !Number.isFinite(paid) || oldFee < 0 || paid < 0) {
        throw new ConflictException('Hóa đơn hiện tại có số tiền chưa hợp lệ.');
      }
      const quoteChanged = row.old_fee !== oldFee || row.new_fee !== newFee || row.paid !== paid;
      row.old_fee = oldFee;
      row.new_fee = newFee;
      row.paid = paid;
      row.review_note = input.note?.trim() || row.review_note;
      if (!finance) row.reviewed_by = new Types.ObjectId(user._id);
      if ((oldFee !== newFee && !finance) || (finance && quoteChanged)) {
        row.status = 'FINANCE_REVIEW';
        return row.save({ session });
      }
      if (finance) row.reconciled_by = new Types.ObjectId(user._id);
      const [invoiceStatus, enrollmentStatus] = fromStatus(paid, newFee);
      await this.invoices.updateOne({ _id: invoice._id }, {
        amount, discount_amount: discount, final_amount: newFee, paid_amount: paid, status: invoiceStatus, updatedBy: actors(user),
      }, { session }).exec();
      await this.enrollments.updateOne({ _id: enrollment._id }, {
        class_id: row.to_class, status: enrollmentStatus, updatedBy: actors(user),
      }, { session }).exec();
      await this.grades.updateOne({ enrollment_id: enrollment._id, class_id: row.from_class }, {
        $set: { class_id: row.to_class, updated_by: user._id }, $inc: { revision: 1 },
      }, { session }).exec();

      for (const classroom of [source, target]) {
        const count = await this.seats.countEnrolled(classroom._id, session);
        const status = count >= Number(classroom.max_student) ? 'FULL' : 'OPEN';
        await this.classrooms.updateOne({ _id: classroom._id, status: { $in: ['OPEN', 'FULL'] } }, { status }, { session }).exec();
      }
      await this.seats.offerNext(source, session);
      row.status = 'APPROVED';
      row.active = false;
      return row.save({ session });
    });
  }

  private isFinance(user: IUser) {
    return isAccountant(user) && hasGrant(user, 'PATCH', '/api/v1/invoices/:id');
  }

  private async lockStudent(id: string, session: ClientSession) {
    await this.users.updateOne({ _id: id }, { $inc: { enrollmentRevision: 1 } }, { session, timestamps: false }).exec();
  }

  private async checkTarget(
    source: (Classroom & { _id: Types.ObjectId }) | null,
    target: (Classroom & { _id: Types.ObjectId }) | null,
    enrollmentId: string, studentId: string, session: ClientSession,
  ) {
    if (!source || !target || String(source._id) === String(target._id) ||
        String(source.course_id) !== String(target.course_id) || !['OPEN', 'FULL'].includes(target.status)) {
      throw new BadRequestException('Chọn lớp khác của cùng khóa còn tuyển sinh.');
    }
    const others = await this.enrollments.find({
      _id: { $ne: enrollmentId }, student_id: studentId, status: { $nin: inactive },
    }).select('class_id').session(session).lean().exec();
    const classes = await this.classrooms.find({ _id: { $in: others.map(row => row.class_id) }, status: { $in: ['OPEN', 'FULL'] } })
      .session(session).lean().exec();
    if (classes.some(item => hasScheduleOverlap(item, target))) throw new ConflictException('Lớp đích trùng lịch học hiện tại.');
  }
}
