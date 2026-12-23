import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { CreateUserDto, RegisterUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import bcrypt from "bcryptjs";
import { InjectModel } from '@nestjs/mongoose';
import { User, UserDocument } from './schemas/user.schema';
import mongoose from 'mongoose';
import { SoftDeleteModel } from 'mongoose-delete';
import { IUser } from './user.interface';
import aqp from 'api-query-params';
import { Role, RoleDocument } from '../roles/schemas/role.schema';
import { USER_ROLE } from '../databases/sample';
import { UpdateMyProfileDto } from './dto/update-my-profile.dto';
import { isAdmin, isConsultant, isManager, isStudent, isTeacher, needsTeacherReview, requireScope, roleName } from './role-scope';
import { Enrollment, EnrollmentStatus } from '../enrollments/schemas/enrollment.schema';
import { Classroom, ClassroomStatus } from '../classrooms/schemas/classroom.schema';

const resetEmail = (email: string) =>
  new RegExp('^' + email.trim().replace(/[$.*+?^{}()|[\]\\]/g, '\\$&') + '$', 'i');

@Injectable()
export class UsersService {
  constructor(
    @InjectModel(User.name)
    private userModel: SoftDeleteModel<UserDocument>,

    @InjectModel(Role.name)
    private roleModel: SoftDeleteModel<RoleDocument>,
    @InjectModel(Enrollment.name) private enrollments: mongoose.Model<Enrollment>,
    @InjectModel(Classroom.name) private classrooms: mongoose.Model<Classroom>,
  ) { }

  hashPassword = async (password: string) => {
    const salt = await bcrypt.genSalt(10);
    const hash = await bcrypt.hash(password, salt);
    return hash;
  }

  async create(createUserDto: CreateUserDto, user: IUser) {
    const { name, password, role, email, phone, age, gender, address, birthday, subject, experience_years } = createUserDto;
    const targetRole = await this.roleModel.findOne({ _id: role, isActive: { $ne: false } }).select('name').lean().exec();
    if (!targetRole) throw new BadRequestException('Vai trò không tồn tại hoặc đã tắt.');
    requireScope(isAdmin(user) ||
      ((isManager(user) || isConsultant(user)) && ['STUDENT', 'HOC VIEN', 'NORMAL USER'].includes(roleName(targetRole.name))));
    const hashPassword = await this.hashPassword(password);
    const isExist = await this.userModel.findOne({ email });
    if (isExist) {
      throw new BadRequestException(`Email ${email} da ton tai tren he thong. Vui long su dung email khac!`);
    }
    let newUser = await this.userModel.create({
      name,
      email,
      password: hashPassword,
      phone,
      gender,
      age,
      address,
      birthday,
      role,
      subject,
      experience_years,
      createdBy: {
        _id: user._id,
        email: user.email
      }
    })

    return newUser;
  }

  async register(user: RegisterUserDto) {
    const { name, email, password, age, gender, address, subject, experience_years } = user;
    const hashPassword = await this.hashPassword(password);
    const isExist = await this.userModel.findOne({ email });
    if (isExist) {
      throw new BadRequestException(`Email ${email} da ton tai tren he thong. Vui long su dung email khac!`);
    }
    const roleUser = await this.roleModel.findOne({ name: USER_ROLE });
    const isTeacher = Boolean(subject?.trim());
    let newRegister = await this.userModel.create({
      name,
      email,
      password: hashPassword,
      age,
      gender,
      address,
      subject,
      experience_years,
      role: roleUser?._id,
      status: isTeacher ? 'PENDING' : 'ACTIVE',
    })
    return newRegister;
  }

  async findAll(currentPage: number, limit: number, qs: string, user: IUser) {
    requireScope(isAdmin(user) || isManager(user) || isConsultant(user));
    const { filter, sort } = aqp(qs);
    delete filter.current;
    delete filter.pageSize;

    const current = Math.max(1, currentPage || 1);
    const defaultLimit = Math.min(1000, Math.max(1, limit || 10));
    const relevantNames = isManager(user) ? ['TEACHER', 'GIANG VIEN', 'STUDENT', 'HOC VIEN'] : ['STUDENT', 'HOC VIEN', 'NORMAL USER'];
    const relevantRoles = !isAdmin(user) ? (await this.roleModel.find().select('name').lean().exec())
      .filter(item => relevantNames.includes(roleName(item.name))) : null;
    const scope = relevantRoles ? { $and: [filter, { role: { $in: relevantRoles.map(item => item._id) } }] } : filter;
    const totalItems = await this.userModel.countDocuments(scope);
    const totalPages = Math.ceil(totalItems / defaultLimit);

    const result = await this.userModel.find(scope)
      .skip((current - 1) * defaultLimit)
      .limit(defaultLimit)
      .sort(sort as any)
      .populate({ path: 'role', select: { _id: 1, name: 1 } })
      .exec();

    return {
      meta: {
        current,
        pageSize: defaultLimit,
        pages: totalPages, //tổng số trang với điều kiện query
        total: totalItems // tổng số phần tử (số bản ghi)
      },
      result //kết quả query
    }
  }

  async findOne(id: string) {
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return "not found user"
    }
    return await this.userModel.findOne({ _id: id })
      .select('-password')
      .populate({ path: "role", select: { _id: 1, name: 1 } });;
  }

  async findOneByUsername(username: string) {
    return await this.userModel.findOne({ email: username })
      .select('+password')
      .populate({ path: "role", select: { name: 1 } });
  }

  async isValidPassword(password: string, hash: string) {
    const result = await bcrypt.compare(password, hash);
    return result;
  }

  async preparePasswordReset(email: string, hash: string, requestedAt: Date, expiresAt: Date) {
    return this.userModel.findOneAndUpdate(
      {
        email: resetEmail(email),
        status: { $not: /^INACTIVE$/i },
        $or: [
          { passwordResetRequestedAt: { $exists: false } },
          { passwordResetRequestedAt: { $lte: new Date(requestedAt.getTime() - 60_000) } },
        ],
      },
      { $set: { passwordResetHash: hash, passwordResetExpiresAt: expiresAt, passwordResetRequestedAt: requestedAt } },
    ).select('email').lean().exec();
  }

  async consumePasswordReset(email: string, hash: string, password: string) {
    const filter = {
      email: resetEmail(email),
      status: { $not: /^INACTIVE$/i },
      passwordResetHash: hash,
      passwordResetExpiresAt: { $gt: new Date() },
    };
    const user = await this.userModel.findOne(filter).select('_id').lean().exec();
    if (!user) return false;
    const passwordHash = await this.hashPassword(password);
    const result = await this.userModel.updateOne(
      { ...filter, _id: user._id, passwordResetExpiresAt: { $gt: new Date() } },
      {
        $set: { password: passwordHash, refreshToken: '' },
        $unset: { passwordResetHash: 1, passwordResetExpiresAt: 1 },
        $inc: { sessionVersion: 1 },
      },
    ).exec();
    return result.modifiedCount === 1;
  }

  async update(id: string, updateUserDto: UpdateUserDto, user: IUser) {
    if (!mongoose.Types.ObjectId.isValid(id))
      return 'not found user'

    const { role, status, name, full_name, email, phone, address, age, gender, birthday, subject, experience_years } = updateUserDto;
    if (!isAdmin(user)) {
      requireScope(isManager(user));
      const candidate = await this.userModel.findById(id).populate('role', 'name').exec();
      const candidateRole = candidate?.role as { _id?: unknown; name?: string } | undefined;
      requireScope(!!candidate && ['TEACHER', 'GIANG VIEN', 'STUDENT', 'HOC VIEN'].includes(roleName(candidateRole?.name)) &&
        (!role || String(role) === String(candidateRole?._id)) && !needsTeacherReview(candidate) &&
        (!status || ['ACTIVE', 'INACTIVE'].includes(status.toUpperCase())));
    }
    if (isAdmin(user) && role && !await this.roleModel.exists({ _id: role, isActive: { $ne: false } })) {
      throw new BadRequestException('Vai trò không tồn tại hoặc đã tắt.');
    }
    const updateData = {
      name, full_name, email, phone, address, age, gender, birthday, subject, experience_years, status,
      ...(isAdmin(user) && role ? { role } : {}),
      ...(updateUserDto.status?.toUpperCase() === 'INACTIVE' ? { refreshToken: '' } : {}),
      updatedBy: {
        _id: user._id,
        email: user.email
      }
    };

    return await this.userModel.updateOne({ _id: id }, {
      ...updateData
    });
  }

  async updateMyProfile(user: IUser, updateProfileDto: UpdateMyProfileDto) {
    const { name, currentPassword, newPassword } = updateProfileDto;
    if (!name && !newPassword) throw new BadRequestException('Không có thông tin cần cập nhật');
    if (currentPassword && !newPassword) throw new BadRequestException('Vui lòng nhập mật khẩu mới');

    const updateData: Record<string, unknown> = {
      updatedBy: { _id: user._id, email: user.email }
    };

    if (name) updateData.name = name.trim();
    if (newPassword) {
      if (!currentPassword) throw new BadRequestException('Vui lòng nhập mật khẩu hiện tại');
      const foundUser = await this.userModel.findById(user._id).select('+password').exec();
      if (!foundUser || !(await this.isValidPassword(currentPassword, foundUser.password))) {
        throw new BadRequestException('Mật khẩu hiện tại không chính xác');
      }
      updateData.password = await this.hashPassword(newPassword);
    }

    await this.userModel.updateOne(
      { _id: user._id },
      newPassword
        ? { $set: updateData, $unset: { passwordResetHash: 1, passwordResetExpiresAt: 1 } }
        : updateData,
    ).exec();
    return this.findOne(user._id);
  }

  async remove(id: string, user: IUser) {
    requireScope(isAdmin(user));

    if (!mongoose.Types.ObjectId.isValid(id))
      return 'not found user'

    const foundUser = await this.userModel.findById({ _id: id });
    if (foundUser && foundUser.email === "admin@gmail.com") {
      throw new BadRequestException("Không thể xóa tài khoản admin@gmail.com")
    }

    await this.userModel.updateOne({ _id: id }, {
      deletedBy: {
        _id: user._id,
        email: user.email
      }
    })

    return await this.userModel.delete({ _id: id });
  }

  updateUserToken = async (refreshToken: string, id: string, expectedVersion?: number) => {
    const filter = expectedVersion === undefined
      ? { _id: id }
      : { _id: id, sessionVersion: expectedVersion === 0 ? { $in: [0, null] } : expectedVersion };
    return await this.userModel.updateOne(filter, { refreshToken });
  }

  findUserByToken = async (refreshToken: string) => {
    return await this.userModel.findOne({ refreshToken })
      .populate({ path: "role", select: { name: 1 } });
  }

  async approveTeacher(id: string, user: IUser) {
    requireScope(isAdmin(user) || isManager(user));
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new BadRequestException('ID người dùng không hợp lệ');
    }

    const teacherRole = await this.roleModel.findOne({ name: { $in: [/^TEACHER$/i, /^GIẢNG VIÊN$/i, /^GIANG VIEN$/i] }, isActive: { $ne: false } });
    if (!teacherRole) {
      throw new BadRequestException('Không tìm thấy Role TEACHER trong hệ thống');
    }

    const updated = await this.userModel.findOneAndUpdate(
      { _id: id, status: 'PENDING' },
      {
        role: teacherRole._id,
        status: 'ACTIVE',
        updatedBy: {
          _id: user._id,
          email: user.email,
        },
      }, { new: true },
    )
      .select('-password')
      .populate({ path: 'role', select: { _id: 1, name: 1 } });
    if (!updated) throw new ConflictException('Hồ sơ giảng viên không còn ở trạng thái chờ duyệt.');
    return updated;
  }

  async rejectTeacher(id: string, user: IUser) {
    requireScope(isAdmin(user) || isManager(user));
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new BadRequestException('ID người dùng không hợp lệ');
    }

    const updated = await this.userModel.findOneAndUpdate(
      { _id: id, status: 'PENDING' },
      {
        status: 'REJECTED',
        updatedBy: {
          _id: user._id,
          email: user.email,
        },
      }, { new: true },
    )
      .select('-password')
      .populate({ path: 'role', select: { _id: 1, name: 1 } });
    if (!updated) throw new ConflictException('Hồ sơ giảng viên không còn ở trạng thái chờ duyệt.');
    return updated;
  }

  async getPendingTeachers(currentPage: number, limit: number, user: IUser) {
    requireScope(isAdmin(user) || isManager(user));
    const current = Math.max(1, currentPage || 1);
    const defaultLimit = Math.min(100, Math.max(1, limit || 10));
    const filter = { status: 'PENDING' };

    const totalItems = await this.userModel.countDocuments(filter);
    const totalPages = Math.ceil(totalItems / defaultLimit);

    const result = await this.userModel.find(filter)
      .skip((current - 1) * defaultLimit)
      .limit(defaultLimit)
      .sort({ createdAt: -1 })
      .select('-password')
      .populate({ path: 'role', select: { _id: 1, name: 1 } });

    return {
      meta: {
        current,
        pageSize: defaultLimit,
        pages: totalPages,
        total: totalItems
      },
      result
    };
  }

  private async contactScope(user: IUser, replyTo?: string) {
    if (!isStudent(user) && !isTeacher(user)) return {};
    const roles = await this.roleModel.find({}).select('name').lean().exec();
    const roleIds = (matches: (person: IUser) => boolean) =>
      roles.filter(role => matches({ role: { name: role.name } } as IUser)).map(role => role._id);
    const staff = { role: { $in: roleIds(person => isConsultant(person) || (isTeacher(user) && isManager(person))) } };
    if (isTeacher(user) && !replyTo) return staff;

    const studentId = isStudent(user) ? user._id : replyTo;
    const rows = await this.enrollments.find({ student_id: studentId, status: EnrollmentStatus.STUDYING })
      .select('class_id').lean().exec();
    if (!rows.length) return staff;
    const classes = await this.classrooms.find({
      _id: { $in: rows.map(row => row.class_id) },
      status: { $nin: [ClassroomStatus.CANCELLED, ClassroomStatus.COMPLETED] },
    }).select('teacher_id').lean().exec();
    const teachers = classes.map(row => row.teacher_id).filter(Boolean);
    if (isTeacher(user)) {
      if (!teachers.some(id => String(id) === String(user._id))) return staff;
      return { $or: [staff, { role: { $in: roleIds(isStudent) }, _id: replyTo }] };
    }
    return { $or: [staff, { role: { $in: roleIds(isTeacher) }, _id: { $in: teachers } }] };
  }

  private async recipientFilter(user: IUser, replyTo?: string) {
    requireScope(!needsTeacherReview(user));
    return {
      _id: { $ne: user._id },
      status: { $nin: ['INACTIVE', 'PENDING', 'REJECTED'] },
      ...await this.contactScope(user, replyTo),
    };
  }

  async assertRecipients(user: IUser, ids: string[], replyTo?: string) {
    const peers = [...new Set(ids.filter(id => id && id !== String(user._id)))];
    const scope = await this.recipientFilter(user, replyTo);
    requireScope(peers.length > 0 && await this.userModel.countDocuments({
      $and: [scope, { _id: { $in: peers } }],
    }) === peers.length, 'Bạn không có quyền nhắn tin cho người nhận này.');
  }

  async findContacts(currentPage: number, limit: number, user: IUser, search = '') {
    requireScope(!needsTeacherReview(user));
    if (typeof search !== 'string' || search.length > 100) {
      throw new BadRequestException('Từ khóa tìm kiếm không hợp lệ.');
    }
    const term = search.trim();
    const match = term ? new RegExp(term.replace(/[$.*+?^{}()|[\]\\]/g, '\\$&'), 'i') : undefined;
    const current = Math.max(1, currentPage || 1);
    const pageSize = Math.min(1000, Math.max(1, limit || 20));
    const scope = await this.recipientFilter(user);
    const filter = match ? { $and: [scope, { $or: [{ name: match }, { email: match }] }] } : scope;
    const [total, result] = await Promise.all([
      this.userModel.countDocuments(filter),
      this.userModel.find(filter).select('name email role').populate('role', 'name')
        .sort({ name: 1, _id: 1 }).skip((current - 1) * pageSize).limit(pageSize).exec(),
    ]);
    return { meta: { current, pageSize, pages: Math.ceil(total / pageSize), total }, result };
  }
}


