import { BadRequestException, Injectable } from '@nestjs/common';
import { CreateRoleDto } from './dto/create-role.dto';
import { UpdateRoleDto } from './dto/update-role.dto';
import { InjectModel } from '@nestjs/mongoose';
import { Role, RoleDocument } from './schemas/role.schema';
import { SoftDeleteModel } from 'mongoose-delete';
import mongoose from 'mongoose';
import aqp from 'api-query-params';
import { IUser } from '../users/user.interface';
import { ADMIN_ROLE } from '../databases/sample';
import { isAdmin, requireScope } from '../users/role-scope';

@Injectable()
export class RolesService {
  constructor(@InjectModel(Role.name) private roleModel: SoftDeleteModel<RoleDocument>) { }

  async create(createRoleDto: CreateRoleDto, user: IUser) {
    requireScope(isAdmin(user));
    const { name, description, permissions, isActive } = createRoleDto;
    const isExist = await this.roleModel.findOne({ name });
    if (isExist) {
      throw new BadRequestException(`Name ${name} đã tồn tại , vui lòng nhập name khác`)
    }
    const role = await this.roleModel.create({
      name, description, permissions, isActive,
      createdBy: {
        _id: user._id,
        email: user.email
      }
    })
    return role;
  }

  async findAll(currentPage: number, limit: number, qs: string) {
    const { filter, sort, projection, population } = aqp(qs);
    delete filter.current;
    delete filter.pageSize;

    let offset = (+currentPage - 1) * (+limit);
    let defaultLimit = +limit ? +limit : 10;
    const totalItems = (await this.roleModel.find(filter)).length;
    const totalPages = Math.ceil(totalItems / defaultLimit)

    const result = await this.roleModel.find(filter)
      .skip(offset)
      .limit(defaultLimit)
      .sort(sort as any)
      .populate(population)
      .select(projection)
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
      throw new BadRequestException("Role này khong duoc tim thay")
    }
    const role = await this.roleModel.findById({ _id: id });
    if (!role) {
      return null;
    }

    return role.populate({
      path: "permissions",
      select: { _id: 1, path: 1, name: 1, method: 1, module: 1 }
    })
  }

  async update(id: string, updateRoleDto: UpdateRoleDto, user: IUser) {
    requireScope(isAdmin(user));
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new BadRequestException("Role này khong duoc tim thay")
    }
    const { name, description, permissions, isActive } = updateRoleDto;
    return await this.roleModel.updateOne({ _id: id }, {
      name, description, permissions, isActive,
      updatedBy: {
        _id: user._id,
        email: user.email
      }
    })
  }

  async remove(id: string, user: IUser) {
    requireScope(isAdmin(user));
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new BadRequestException("Role này khong duoc tim thay")
    }
    const foundRole = await this.roleModel.findById({ _id: id });
    if (foundRole.name === ADMIN_ROLE) {
      throw new BadRequestException("Không thể xóa role ADMIN")
    }

    await this.roleModel.updateOne({ _id: id }, {
      deletedBy: {
        _id: user._id,
        email: user.email
      }
    })
    return this.roleModel.delete({ _id: id });
  }
}
