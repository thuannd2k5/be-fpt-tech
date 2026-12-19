import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { CreateEnrollmentDto } from './dto/create-enrollment.dto';
import { UpdateEnrollmentDto } from './dto/update-enrollment.dto';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Enrollment, EnrollmentDocument, EnrollmentStatus } from './schemas/enrollment.schema';
import { SoftDeleteModel } from 'mongoose-delete';
import mongoose from 'mongoose';
import aqp from 'api-query-params';
import { IUser } from '../users/user.interface';
import { Classroom, ClassroomDocument } from '../classrooms/schemas/classroom.schema';
import { Invoice, InvoiceDocument } from '../invoices/schemas/invoice.schema';
import { getDefaultInvoiceDueDate } from '../invoices/utils/invoice-date.util';
import { User, UserDocument } from '../users/schemas/user.schema';
import { Role, RoleDocument } from '../roles/schemas/role.schema';
import { STUDENT_ROLE, USER_ROLE } from '../databases/sample';
import { Course, CourseDocument } from '../courses/schemas/course.schema';
import { isAdmin, isConsultant, isManager, isTeacher, needsTeacherReview, requireScope, roleName } from '../users/role-scope';
import { SeatOffersService } from './seat-offers.service';

@Injectable()
export class EnrollmentsService {
  constructor(
    @InjectModel(Enrollment.name) private enrollmentModel: SoftDeleteModel<EnrollmentDocument>,
    @InjectModel(Classroom.name) private classroomModel: SoftDeleteModel<ClassroomDocument>,
    @InjectModel(Invoice.name) private invoiceModel: SoftDeleteModel<InvoiceDocument>,
    @InjectModel(User.name) private userModel: SoftDeleteModel<UserDocument>,
    @InjectModel(Role.name) private roleModel: SoftDeleteModel<RoleDocument>,
    @InjectModel(Course.name) private courseModel: SoftDeleteModel<CourseDocument>,
    @InjectConnection() private readonly connection: mongoose.Connection,
    private readonly seats: SeatOffersService,
  ) { }

  async create(createEnrollmentDto: CreateEnrollmentDto, user: IUser) {
    requireScope(isAdmin(user) || isManager(user) || isConsultant(user));
    return this.connection.transaction(session => this.registerStudent(createEnrollmentDto, user, session));
  }

  async registerForSelf(createEnrollmentDto: CreateEnrollmentDto, user: IUser) {
    if (String(createEnrollmentDto.student_id) !== String(user._id)) {
      throw new ForbiddenException('Bạn chỉ có thể đăng ký khóa học cho tài khoản của mình.');
    }
    return this.connection.transaction(session => this.registerStudent(createEnrollmentDto, user, session));
  }

  async enrollConsultedStudent(studentId: string, classId: string, user: IUser, session: mongoose.ClientSession) {
    requireScope(isConsultant(user) || isAdmin(user));
    return this.registerStudent({ student_id: studentId, class_id: classId }, user, session);
  }

  private async lockLearner(studentId: string, session: mongoose.ClientSession) {
    const currentUser = await this.userModel.findOneAndUpdate(
      { _id: studentId }, { $inc: { enrollmentRevision: 1 } }, { session, timestamps: false },
    )
      .populate({ path: 'role', select: 'name' })
      .exec();
    const role = currentUser?.role as unknown as { name?: string } | undefined;
    const currentRole = roleName(role?.name);

    if (!currentUser || needsTeacherReview(currentUser) || currentUser.status?.toUpperCase() === 'INACTIVE' ||
        ![STUDENT_ROLE, 'HOC VIEN', USER_ROLE].includes(currentRole)) {
      throw new ForbiddenException('Chỉ tài khoản học viên mới được đăng ký khóa học.');
    }
    return currentRole;
  }

  private async registerStudent(createEnrollmentDto: CreateEnrollmentDto, user: IUser, session: mongoose.ClientSession, offerId?: string) {
    const studentId = createEnrollmentDto.student_id;
    const currentRole = await this.lockLearner(studentId, session);
    const classroom = await this.seats.lockClass(createEnrollmentDto.class_id, session);
    if (!classroom) throw new NotFoundException('Không tìm thấy lớp học.');
    await this.ensureNotEnrolledInCourse(studentId, createEnrollmentDto.class_id, session);
    await this.ensureClassHasSpace(createEnrollmentDto.class_id, session, true);
    const now = new Date();
    const available = await this.seats.offerNext(classroom, session, now);
    const capacity = Number(classroom.max_student);
    if (offerId) {
      const offer = await this.seats.entries.findOne({
        _id: offerId, class_id: classroom._id, student_id: studentId, status: 'OFFERED', expires_at: { $gt: now },
      }).session(session).lean().exec();
      if (!offer) throw new ConflictException('Lời mời đã hết hạn hoặc chưa đến lượt của bạn.');
    } else if (Number.isSafeInteger(capacity) && capacity > 0 && available <= 0) {
      throw new ConflictException('Lớp đang đầy hoặc chỗ đã được giữ. Bạn có thể tham gia danh sách chờ.');
    }

    let studentRole = null;
    if (currentRole === USER_ROLE) {
      studentRole = await this.roleModel.findOne({ name: STUDENT_ROLE }).session(session || null).exec();
      if (!studentRole) {
        const seed = {
          name: STUDENT_ROLE,
          description: 'Học viên đã đăng ký khóa học',
          isActive: true,
          permissions: [],
        };
        studentRole = session
          ? (await this.roleModel.create([seed], { session }))[0]
          : await this.roleModel.create(seed);
      }
    }

    const enrollment = await this.createEnrollment({
      ...createEnrollmentDto,
      status: !offerId && (isAdmin(user) || isManager(user)) ? createEnrollmentDto.status || EnrollmentStatus.WAITING_PAYMENT : EnrollmentStatus.WAITING_PAYMENT,
    }, user, session);
    if (offerId) {
      await this.seats.entries.updateOne(
        { _id: offerId }, { $set: { status: 'ACCEPTED', enrollment_id: enrollment._id } }, { session },
      ).exec();
    } else {
      await this.seats.entries.updateOne(
        { class_id: classroom._id, student_id: studentId, status: { $in: ['OFFERED', 'WAITING'] } },
        { $set: { status: 'ACCEPTED', enrollment_id: enrollment._id } }, { session },
      ).exec();
    }
    await this.updateClassCapacityStatus(createEnrollmentDto.class_id, session);
    if (studentRole) {
      await this.userModel.updateOne(
        { _id: studentId },
        {
          role: studentRole._id,
          updatedBy: { _id: user._id, email: user.email },
        }, { session },
      ).exec();
    }
    return enrollment;
  }

  async joinWaitlist(classId: string, user: IUser) {
    return this.connection.transaction(async (session) => {
      await this.lockLearner(user._id, session);
      const classroom = await this.seats.lockClass(classId, session);
      if (!classroom || !['OPEN', 'FULL'].includes(classroom.status)) throw new BadRequestException('Lớp đã ngừng tuyển sinh.');
      const course = await this.courseModel.findById(classroom.course_id).select('status').session(session).lean().exec();
      if (!course || course.status?.toUpperCase() === 'INACTIVE') throw new BadRequestException('Khóa học đã ngừng tuyển sinh.');
      const capacity = Number(classroom.max_student);
      if (!Number.isSafeInteger(capacity) || capacity <= 0) throw new BadRequestException('Lớp chưa có sĩ số hợp lệ.');
      await this.ensureNotEnrolledInCourse(user._id, classId, session);
      await this.seats.offerNext(classroom, session);
      const identity = { class_id: classId, student_id: user._id };
      const previous = await this.seats.entries.findOne(identity).session(session).lean().exec();
      if (previous && ['WAITING', 'OFFERED'].includes(previous.status)) return previous;
      const row = await this.seats.entries.findOneAndUpdate(
        identity, { $set: { status: 'WAITING', queued_at: new Date() }, $unset: { expires_at: 1, enrollment_id: 1 } },
        { upsert: true, new: true, session },
      ).lean().exec();
      await this.seats.offerNext(classroom, session);
      return this.seats.entries.findById(row._id).session(session).lean().exec();
    });
  }

  async acceptOffer(id: string, user: IUser) {
    if (!mongoose.Types.ObjectId.isValid(id)) throw new NotFoundException('Không tìm thấy lời mời.');
    return this.connection.transaction(async (session) => {
      const offer = await this.seats.entries.findOne({ _id: id, student_id: user._id }).session(session).lean().exec();
      if (!offer) throw new NotFoundException('Không tìm thấy lời mời.');
      if (offer.status === 'ACCEPTED' && offer.enrollment_id) return { _id: offer.enrollment_id };
      return this.registerStudent({ student_id: String(user._id), class_id: String(offer.class_id) }, user, session, id);
    });
  }

  async leaveWaitlist(id: string, user: IUser) {
    if (!mongoose.Types.ObjectId.isValid(id)) throw new NotFoundException('Không tìm thấy yêu cầu giữ chỗ.');
    return this.connection.transaction(async (session) => {
      const offer = await this.seats.entries.findOne({ _id: id, student_id: user._id }).session(session).lean().exec();
      if (!offer) throw new NotFoundException('Không tìm thấy yêu cầu giữ chỗ.');
      if (!['WAITING', 'OFFERED'].includes(offer.status)) return offer;
      const classroom = await this.seats.lockClass(offer.class_id, session);
      const updated = await this.seats.entries.findByIdAndUpdate(id, { $set: { status: 'CANCELLED' } }, { session, new: true }).lean().exec();
      if (classroom) await this.seats.offerNext(classroom, session);
      return updated;
    });
  }

  private async createEnrollment(createEnrollmentDto: CreateEnrollmentDto, user: IUser, session?: mongoose.ClientSession) {
    const classroomQuery = this.classroomModel.findById(createEnrollmentDto.class_id);
    if (session) classroomQuery.session(session);
    const classroom = await classroomQuery
      .populate({ path: 'course_id', select: 'price' })
      .lean()
      .exec();
    const rawPrice = (classroom?.course_id as { price?: string | number } | undefined)?.price;
    const coursePrice = Number(rawPrice);
    if (rawPrice == null || !Number.isFinite(coursePrice) || coursePrice < 0) {
      throw new BadRequestException('Khóa học chưa có học phí hợp lệ.');
    }
    const status = coursePrice === 0 ? EnrollmentStatus.STUDYING : createEnrollmentDto.status || EnrollmentStatus.WAITING_PAYMENT;
    const actor = { _id: user._id, email: user.email };
    const enrollmentData = {
      student_id: createEnrollmentDto.student_id, class_id: createEnrollmentDto.class_id,
      register_date: createEnrollmentDto.register_date || new Date(), status, createdBy: actor,
    };
    const enrollment = session
      ? (await this.enrollmentModel.create([enrollmentData], { session }))[0]
      : await this.enrollmentModel.create(enrollmentData);
    const invoiceData = {
      enrollment_id: enrollment._id,
      amount: coursePrice,
      final_amount: coursePrice,
      discount_amount: 0,
      status: coursePrice === 0 ? 'PAID' : 'UNPAID',
      due_date: getDefaultInvoiceDueDate(),
      createdBy: actor,
    };
    try {
      if (session) await this.invoiceModel.create([invoiceData], { session });
      else await this.invoiceModel.create(invoiceData);
    } catch (error) {
      if (!session) await this.enrollmentModel.delete({ _id: enrollment._id });
      throw error;
    }
    return enrollment;
  }

  private async ensureNotEnrolledInCourse(studentId: string, classroomId: string, session?: mongoose.ClientSession) {
    const classroom = await this.classroomModel.findById(classroomId).session(session || null).select('course_id').lean().exec();
    if (!classroom) {
      throw new BadRequestException('Lớp học không tồn tại.');
    }
    const classroomsForCourse = await this.classroomModel.find({ course_id: classroom.course_id })
      .session(session || null)
      .select('_id')
      .lean()
      .exec();
    const existingEnrollment = await this.enrollmentModel.findOne({
      student_id: studentId,
      class_id: { $in: classroomsForCourse.map(item => item._id) },
      status: { $ne: 'CANCELLED' },
    }).session(session || null).exec();
    if (existingEnrollment) {
      throw new BadRequestException('Học viên đã đăng ký khóa học này.');
    }
  }

  private async ensureClassHasSpace(classroomId: string, session?: mongoose.ClientSession, includeFull = false) {
    const classroom = await this.classroomModel.findById(classroomId).session(session || null).select('status max_student course_id').lean().exec();
    if (!classroom || (classroom.status !== 'OPEN' && !(includeFull && classroom.status === 'FULL'))) {
      throw new BadRequestException('Lớp học không còn nhận đăng ký.');
    }

    const course = await this.courseModel.findById(classroom.course_id).session(session || null).select('status').lean().exec();
    if (course?.status?.toUpperCase() === 'INACTIVE') {
      throw new BadRequestException('Khóa học đã đóng và không còn nhận đăng ký.');
    }

    const capacity = Number(classroom.max_student);
    if (!Number.isFinite(capacity) || capacity <= 0) return;

    const enrolledCount = await this.enrollmentModel.countDocuments({
      class_id: classroomId,
      status: { $ne: 'CANCELLED' },
    }).session(session || null);
    if (enrolledCount >= capacity) {
      if (!session) await this.classroomModel.updateOne({ _id: classroomId, status: 'OPEN' }, { status: 'FULL' }).exec();
      throw new BadRequestException('Lớp học đã đủ số lượng học viên.');
    }
  }

  private async updateClassCapacityStatus(classroomId: string, session?: mongoose.ClientSession) {
    const classroom = await this.classroomModel.findById(classroomId).session(session || null).select('status max_student').lean().exec();
    if (!classroom || !['OPEN', 'FULL'].includes(classroom.status)) return;

    const capacity = Number(classroom.max_student);
    if (!Number.isFinite(capacity) || capacity <= 0) return;

    const enrolledCount = await this.enrollmentModel.countDocuments({
      class_id: classroomId,
      status: { $ne: 'CANCELLED' },
    }).session(session || null);
    const status = enrolledCount >= capacity ? 'FULL' : 'OPEN';
    if (classroom.status !== status) {
      await this.classroomModel.updateOne({ _id: classroomId }, { status }, { session }).exec();
    }
  }

  async findAll(currentPage: number, limit: number, qs: string) {
    const { filter, sort, population, projection } = aqp(qs);
    delete filter.current; delete filter.pageSize;
    const defaultLimit = +limit || 10; const current = +currentPage || 1;
    const totalItems = await this.enrollmentModel.countDocuments(filter);
    const result = await this.enrollmentModel.find(filter)
      .select(projection)
      .skip((current - 1) * defaultLimit)
      .limit(defaultLimit)
      .sort(sort as any)
      .populate({ path: 'student_id', select: 'name email phone age gender address' })
      .populate('class_id')
      .populate(population)
      .exec();
    return { meta: { current, pageSize: defaultLimit, pages: Math.ceil(totalItems / defaultLimit), total: totalItems }, result };
  }

  async findOne(id: string) {
    if (!mongoose.Types.ObjectId.isValid(id)) return 'not found enrollment';
    return await this.enrollmentModel.findOne({ _id: id }).populate('student_id class_id');
  }

  async isForClass(id: string, classId: string, session: mongoose.ClientSession) {
    return !!await this.enrollmentModel.exists({ _id: id, class_id: classId }).session(session);
  }

  async findMine(user: IUser) {
    return this.enrollmentModel.find({ student_id: user._id })
      .populate({
        path: 'class_id',
        populate: [
          { path: 'course_id' },
          { path: 'teacher_id', select: 'name email' }
        ]
      })
      .sort({ createdAt: -1 })
      .exec();
  }

  async findStudentsForTeacher(user: IUser) {
    requireScope(isTeacher(user));
    const classrooms = await this.classroomModel.find({ teacher_id: user._id }).select('_id').lean().exec();
    const classroomIds = classrooms.map(item => item._id);
    return this.enrollmentModel.find({ class_id: { $in: classroomIds } })
      .populate('student_id', 'name email phone')
      .populate({ path: 'class_id', populate: { path: 'course_id', select: 'name' } })
      .sort({ createdAt: -1 })
      .exec();
  }

  cancelMine(id: string, user: IUser) {
    return this.connection.transaction(session => this.cancelEnrollment(id, user, session));
  }

  private async cancelEnrollment(id: string, user: IUser, session: mongoose.ClientSession) {
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Mã đăng ký không hợp lệ.');
    }

    const enrollment = await this.enrollmentModel.findOne({
      _id: id,
      student_id: user._id,
    }).select('class_id status').session(session).lean().exec();
    if (!enrollment) {
      throw new ForbiddenException('Không tìm thấy đăng ký thuộc tài khoản của bạn.');
    }
    if (enrollment.status === EnrollmentStatus.CANCELLED) {
      throw new BadRequestException('Đăng ký này đã được hủy.');
    }
    if (enrollment.status === EnrollmentStatus.COMPLETED) {
      throw new BadRequestException('Không thể hủy đăng ký đã hoàn thành.');
    }

    const classroom = await this.seats.lockClass(String(enrollment.class_id), session);
    const invoice = await this.invoiceModel.findOne({ enrollment_id: id })
      .select('status')
      .session(session)
      .lean()
      .exec();
    const invoiceStatus = invoice?.status?.toUpperCase();
    if (['PAID', 'PARTIAL', 'WAITING_CONFIRMATION'].includes(invoiceStatus || '')) {
      throw new BadRequestException('Không thể hủy đăng ký sau khi đã thanh toán hoặc gửi yêu cầu xác nhận.');
    }

    if (invoice) {
      const invoiceUpdate = await this.invoiceModel.updateOne(
        { enrollment_id: id, status: invoice.status },
        {
          status: 'CANCELLED',
          updatedBy: { _id: user._id, email: user.email },
        }, { session },
      ).exec();
      if (!invoiceUpdate.matchedCount) {
        throw new BadRequestException('Hóa đơn đã thay đổi. Vui lòng tải lại trang.');
      }
    }

    const enrollmentUpdate = await this.enrollmentModel.updateOne(
      { _id: id, student_id: user._id, status: { $ne: EnrollmentStatus.CANCELLED } },
      {
        status: EnrollmentStatus.CANCELLED,
        updatedBy: { _id: user._id, email: user.email },
      }, { session },
    ).exec();
    if (!enrollmentUpdate.matchedCount) {
      throw new BadRequestException('Không thể hủy đăng ký. Vui lòng tải lại trang.');
    }

    await this.updateClassCapacityStatus(String(enrollment.class_id), session);
    if (classroom) await this.seats.offerNext(classroom, session);
    return enrollmentUpdate;
  }

  async update(updateEnrollmentDto: UpdateEnrollmentDto, user: IUser) {
    requireScope(isAdmin(user) || isManager(user));
    return this.connection.transaction(async (session) => {
      const { _id, class_id, student_id, status, register_date } = updateEnrollmentDto;
      const enrollment = await this.enrollmentModel.findById(_id).select('class_id student_id status').session(session).lean().exec();
      if (!enrollment) return { matchedCount: 0, modifiedCount: 0 };
      if ((class_id && String(enrollment.class_id) !== class_id) || (student_id && String(enrollment.student_id) !== student_id)) {
        throw new BadRequestException('Không thể đổi lớp hoặc học viên bằng thao tác chỉnh sửa ghi danh.');
      }
      const classroom = await this.seats.lockClass(String(enrollment.class_id), session);
      if (enrollment.status === 'CANCELLED' && status && status !== 'CANCELLED') {
        await this.ensureClassHasSpace(String(enrollment.class_id), session, true);
        if (!classroom || !await this.seats.offerNext(classroom, session)) throw new ConflictException('Lớp không còn chỗ trống.');
      }
      const result = await this.enrollmentModel.updateOne(
        { _id },
        { status, register_date, updatedBy: { _id: user._id, email: user.email } },
        { session },
      ).exec();
      await this.updateClassCapacityStatus(String(enrollment.class_id), session);
      if (classroom) await this.seats.offerNext(classroom, session);
      return result;
    });
  }

  async remove(id: string, user: IUser) {
    requireScope(isAdmin(user) || isManager(user));
    if (!mongoose.Types.ObjectId.isValid(id)) return 'not found enrollment';
    return this.connection.transaction(async (session) => {
      const enrollment = await this.enrollmentModel.findById(id).select('class_id').session(session).lean().exec();
      if (!enrollment) throw new NotFoundException('Không tìm thấy ghi danh.');
      const classroom = await this.seats.lockClass(String(enrollment.class_id), session);
      const result = await this.enrollmentModel.updateOne(
        { _id: id },
        { deleted: true, deletedAt: new Date(), deletedBy: { _id: user._id, email: user.email } },
        { session },
      ).exec();
      await this.updateClassCapacityStatus(String(enrollment.class_id), session);
      if (classroom) await this.seats.offerNext(classroom, session);
      return result;
    });
  }
}
