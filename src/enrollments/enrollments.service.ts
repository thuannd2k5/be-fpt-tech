import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { CreateEnrollmentDto } from './dto/create-enrollment.dto';
import { UpdateEnrollmentDto } from './dto/update-enrollment.dto';
import { InjectModel } from '@nestjs/mongoose';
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

@Injectable()
export class EnrollmentsService {
  constructor(
    @InjectModel(Enrollment.name) private enrollmentModel: SoftDeleteModel<EnrollmentDocument>,
    @InjectModel(Classroom.name) private classroomModel: SoftDeleteModel<ClassroomDocument>,
    @InjectModel(Invoice.name) private invoiceModel: SoftDeleteModel<InvoiceDocument>,
    @InjectModel(User.name) private userModel: SoftDeleteModel<UserDocument>,
    @InjectModel(Role.name) private roleModel: SoftDeleteModel<RoleDocument>,
    @InjectModel(Course.name) private courseModel: SoftDeleteModel<CourseDocument>,
  ) { }

  async create(createEnrollmentDto: CreateEnrollmentDto, user: IUser) {
    requireScope(isAdmin(user) || isManager(user) || isConsultant(user));
    if (isConsultant(user)) return this.registerStudent(createEnrollmentDto, user);
    await this.ensureNotEnrolledInCourse(createEnrollmentDto.student_id, createEnrollmentDto.class_id);
    await this.ensureClassHasSpace(createEnrollmentDto.class_id);
    const enrollment = await this.createEnrollment(createEnrollmentDto, user);
    await this.updateClassCapacityStatus(createEnrollmentDto.class_id);
    return enrollment;
  }

  async registerForSelf(createEnrollmentDto: CreateEnrollmentDto, user: IUser) {
    if (String(createEnrollmentDto.student_id) !== String(user._id)) {
      throw new ForbiddenException('Bạn chỉ có thể đăng ký khóa học cho tài khoản của mình.');
    }
    return this.registerStudent(createEnrollmentDto, user);
  }

  async enrollConsultedStudent(studentId: string, classId: string, user: IUser, session: mongoose.ClientSession) {
    requireScope(isConsultant(user) || isAdmin(user));
    // Serialize conversions competing for the same student or the last seats of a class.
    await this.userModel.updateOne({ _id: studentId }, { $currentDate: { updatedAt: true } }, { session }).exec();
    await this.classroomModel.updateOne({ _id: classId }, { $currentDate: { updatedAt: true } }, { session }).exec();
    return this.registerStudent({ student_id: studentId, class_id: classId }, user, session);
  }

  private async registerStudent(createEnrollmentDto: CreateEnrollmentDto, user: IUser, session?: mongoose.ClientSession) {
    const studentId = createEnrollmentDto.student_id;
    const currentUser = await this.userModel.findById(studentId).session(session || null)
      .populate({ path: 'role', select: 'name' })
      .exec();
    const role = currentUser?.role as unknown as { name?: string } | undefined;
    const currentRole = roleName(role?.name);

    if (!currentUser || needsTeacherReview(currentUser) || currentUser.status?.toUpperCase() === 'INACTIVE' ||
        ![STUDENT_ROLE, 'HOC VIEN', USER_ROLE].includes(currentRole)) {
      throw new ForbiddenException('Chỉ tài khoản học viên mới được đăng ký khóa học.');
    }

    const classroom = await this.classroomModel.findOne({
      _id: createEnrollmentDto.class_id,
      status: 'OPEN',
    }).session(session || null).exec();
    if (!classroom) {
      throw new BadRequestException('Lớp học không tồn tại hoặc đã ngừng tuyển sinh.');
    }

    await this.ensureNotEnrolledInCourse(studentId, createEnrollmentDto.class_id, session);
    await this.ensureClassHasSpace(createEnrollmentDto.class_id, session);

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
      status: EnrollmentStatus.WAITING_PAYMENT,
    }, user, session);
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

  private async ensureClassHasSpace(classroomId: string, session?: mongoose.ClientSession) {
    const classroom = await this.classroomModel.findById(classroomId).session(session || null).select('status max_student course_id').lean().exec();
    if (!classroom || classroom.status !== 'OPEN') {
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

  async cancelMine(id: string, user: IUser) {
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Mã đăng ký không hợp lệ.');
    }

    const enrollment = await this.enrollmentModel.findOne({
      _id: id,
      student_id: user._id,
    }).select('class_id status').lean().exec();
    if (!enrollment) {
      throw new ForbiddenException('Không tìm thấy đăng ký thuộc tài khoản của bạn.');
    }
    if (enrollment.status === EnrollmentStatus.CANCELLED) {
      throw new BadRequestException('Đăng ký này đã được hủy.');
    }
    if (enrollment.status === EnrollmentStatus.COMPLETED) {
      throw new BadRequestException('Không thể hủy đăng ký đã hoàn thành.');
    }

    const invoice = await this.invoiceModel.findOne({ enrollment_id: id })
      .select('status')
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
        },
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
      },
    ).exec();
    if (!enrollmentUpdate.matchedCount) {
      if (invoice) {
        await this.invoiceModel.updateOne(
          { enrollment_id: id, status: 'CANCELLED' },
          { status: invoice.status },
        ).exec();
      }
      throw new BadRequestException('Không thể hủy đăng ký. Vui lòng tải lại trang.');
    }

    await this.updateClassCapacityStatus(String(enrollment.class_id));
    return enrollmentUpdate;
  }

  async update(updateEnrollmentDto: UpdateEnrollmentDto, user: IUser) {
    const enrollment = await this.enrollmentModel.findById(updateEnrollmentDto._id).select('class_id status').lean().exec();
    if (!enrollment) return { matchedCount: 0, modifiedCount: 0 };
    if (enrollment.status === 'CANCELLED' && updateEnrollmentDto.status && updateEnrollmentDto.status !== 'CANCELLED') {
      await this.ensureClassHasSpace(String(enrollment.class_id));
    }
    const result = await this.enrollmentModel.updateOne(
      { _id: updateEnrollmentDto._id },
      { ...updateEnrollmentDto, updatedBy: { _id: user._id, email: user.email } },
    );
    await this.updateClassCapacityStatus(String(enrollment.class_id));
    return result;
  }

  async remove(id: string, user: IUser) {
    if (!mongoose.Types.ObjectId.isValid(id)) return 'not found enrollment';
    const enrollment = await this.enrollmentModel.findById(id).select('class_id').lean().exec();
    await this.enrollmentModel.updateOne({ _id: id }, { deletedBy: { _id: user._id, email: user.email } });
    const result = await this.enrollmentModel.delete({ _id: id });
    if (enrollment) await this.updateClassCapacityStatus(String(enrollment.class_id));
    return result;
  }
}
