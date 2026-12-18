import { BadRequestException, Injectable } from '@nestjs/common';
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

const resetEmail = (email: string) =>
  new RegExp('^' + email.trim().replace(/[$.*+?^{}()|[\]\\]/g, '\\$&') + '$', 'i');

@Injectable()
export class UsersService {
  constructor(
    @InjectModel(User.name)
    private userModel: SoftDeleteModel<UserDocument>,

    @InjectModel(Role.name)
    private roleModel: SoftDeleteModel<RoleDocument>
  ) { }

  hashPassword = async (password: string) => {
    const salt = await bcrypt.genSalt(10);
    const hash = await bcrypt.hash(password, salt);
    return hash;
  }

  async create(createUserDto: CreateUserDto, user: IUser) {
    const { name, password, role, email, phone, age, gender, address, birthday, subject, experience_years } = createUserDto;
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
    const isTeacher = !!(subject || (experience_years !== undefined && experience_years !== null));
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

  async findAll(currentPage: number, limit: number, qs: string) {
    const { filter, sort, population, projection } = aqp(qs);
    delete filter.current;
    delete filter.pageSize;

    let offset = (+currentPage - 1) * (+limit);
    let defaultLimit = +limit ? +limit : 10;
    const totalItems = (await this.userModel.find(filter)).length;
    const totalPages = Math.ceil(totalItems / defaultLimit);

    const result = await this.userModel.find(filter)
      .skip(offset)
      .limit(defaultLimit)
      .sort(sort as any)
      .select(projection)
      .select('-password')
      .populate({ path: 'role', select: { _id: 1, name: 1 } })
      .populate(population)
      .exec();

    return {
      meta: {
        current: currentPage, //trang hiện tại
        pageSize: limit, //số lượng bản ghi đã lấy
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

    const updateData = {
      ...updateUserDto,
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
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new BadRequestException('ID người dùng không hợp lệ');
    }

    const teacherRole = await this.roleModel.findOne({ name: { $regex: /^TEACHER$/i } });
    if (!teacherRole) {
      throw new BadRequestException('Không tìm thấy Role TEACHER trong hệ thống');
    }

    const targetUser = await this.userModel.findById(id);
    if (!targetUser) {
      throw new BadRequestException('Không tìm thấy người dùng');
    }

    await this.userModel.updateOne(
      { _id: id },
      {
        role: teacherRole._id,
        status: 'ACTIVE',
        updatedBy: {
          _id: user._id,
          email: user.email,
        },
      }
    );

    return await this.userModel.findById(id)
      .select('-password')
      .populate({ path: 'role', select: { _id: 1, name: 1 } });
  }

  async rejectTeacher(id: string, user: IUser) {
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new BadRequestException('ID người dùng không hợp lệ');
    }

    const targetUser = await this.userModel.findById(id);
    if (!targetUser) {
      throw new BadRequestException('Không tìm thấy người dùng');
    }

    await this.userModel.updateOne(
      { _id: id },
      {
        status: 'REJECTED',
        updatedBy: {
          _id: user._id,
          email: user.email,
        },
      }
    );

    return await this.userModel.findById(id)
      .select('-password')
      .populate({ path: 'role', select: { _id: 1, name: 1 } });
  }

  async getPendingTeachers(currentPage: number = 1, limit: number = 10) {
    const teacherRole = await this.roleModel.findOne({ name: { $regex: /^TEACHER$/i } });
    const teacherRoleId = teacherRole?._id;

    const offset = (+currentPage - 1) * (+limit);
    const defaultLimit = +limit ? +limit : 10;

    const filter: any = {
      $and: [
        {
          $or: [
            { status: 'PENDING' },
            {
              subject: { $exists: true, $nin: ['', null] },
              status: { $nin: ['REJECTED', 'ACTIVE'] }
            }
          ]
        },
        ...(teacherRoleId ? [{ role: { $ne: teacherRoleId } }] : [])
      ]
    };

    const totalItems = await this.userModel.countDocuments(filter);
    const totalPages = Math.ceil(totalItems / defaultLimit);

    const result = await this.userModel.find(filter)
      .skip(offset)
      .limit(defaultLimit)
      .sort({ createdAt: -1 })
      .select('-password')
      .populate({ path: 'role', select: { _id: 1, name: 1 } });

    return {
      meta: {
        current: currentPage,
        pageSize: defaultLimit,
        pages: totalPages,
        total: totalItems
      },
      result
    };
  }
}


