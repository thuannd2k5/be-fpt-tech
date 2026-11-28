import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { SoftDeleteModel } from 'mongoose-delete';
import { User, UserDocument } from '../users/schemas/user.schema';
import { Permission, PermissionDocument } from '../permissions/schemas/permission.schema';
import { Role, RoleDocument } from '../roles/schemas/role.schema';
import { ConfigService } from '@nestjs/config';
import { UsersService } from '../users/users.service';
import { ADMIN_ROLE, INIT_PERMISSION, STUDENT_ROLE, USER_ROLE } from './sample';

@Injectable()
export class DatabasesService implements OnModuleInit {

    private logger = new Logger(DatabasesService.name)

    constructor(
        @InjectModel(User.name)
        private userModel: SoftDeleteModel<UserDocument>,

        @InjectModel(Permission.name)
        private permissionModel: SoftDeleteModel<PermissionDocument>,

        @InjectModel(Role.name)
        private roleModel: SoftDeleteModel<RoleDocument>,

        private configService: ConfigService,
        private userService: UsersService,
    ) { }


    async onModuleInit() {
        const isInit = this.configService.get<string>('SHOULD_INIT');
        if (Boolean(isInit)) {

            const countUser = await this.userModel.countDocuments({});
            const countPermission = await this.permissionModel.countDocuments({});
            const countRole = await this.roleModel.countDocuments({})

            //create permission
            if (countPermission === 0) {
                await this.permissionModel.insertMany(INIT_PERMISSION);
            }

            //create role
            if (countRole === 0) {
                const permissions = await this.permissionModel.find({}).select("_id");
                await this.roleModel.insertMany([
                    {
                        name: ADMIN_ROLE,
                        description: "Admin thì full quyền",
                        isActive: true,
                        permissions: permissions
                    },
                    {
                        name: USER_ROLE,
                        description: "Người dùng sử dụng hệ thống",
                        isActive: true,
                        permissions: [], // khong set quyen , chỉ cần add role
                    },
                    {
                        name: STUDENT_ROLE,
                        description: "Học viên đã đăng ký khóa học",
                        isActive: true,
                        permissions: [],
                    }
                ])
            }

            const studentRole = await this.roleModel.findOne({ name: STUDENT_ROLE });
            if (!studentRole) {
                await this.roleModel.create({
                    name: STUDENT_ROLE,
                    description: "Học viên đã đăng ký khóa học",
                    isActive: true,
                    permissions: [],
                });
            }

            //create user
            if (countUser === 0) {
                const adminRole = await this.roleModel.findOne({ name: ADMIN_ROLE });
                const userRole = await this.roleModel.findOne({ name: USER_ROLE });
                await this.userModel.insertMany([
                    {
                        name: "I'm admin",
                        email: "admin@gmail.com",
                        password: await this.userService.hashPassword(this.configService.get<string>("INIT_PASSWORD")),
                        age: 20,
                        gender: "MALE",
                        address: "Viet Nam",
                        role: adminRole?._id
                    },
                    {
                        name: "I'm thuan",
                        email: "thuan@gmail.com",
                        password: await this.userService.hashPassword(this.configService.get<string>("INIT_PASSWORD")),
                        age: 20,
                        gender: "MALE",
                        address: "Viet Nam",
                        role: adminRole?._id
                    },
                    {
                        name: "I'm normal user",
                        email: "user@gmail.com",
                        password: await this.userService.hashPassword(this.configService.get<string>("INIT_PASSWORD")),
                        age: 20,
                        gender: "MALE",
                        address: "Viet Nam",
                        role: userRole?._id
                    }
                ])
            }
            if (countUser > 0 && countRole > 0 && countPermission > 0) {
                this.logger.log('>>> ALREADY INIT SAMPLE DATA')
            }
        }

        await this.ensureRoomPermissions();
    }

    private async ensureRoomPermissions() {
        const roomPermissions = INIT_PERMISSION.filter((item) => item.module === 'ROOMS');
        if (!roomPermissions.length) return;

        const roomPermissionIds = [];
        for (const perm of roomPermissions) {
            let doc = await this.permissionModel.findOne({ path: perm.path, method: perm.method }).exec();
            if (!doc) {
                doc = await this.permissionModel.create(perm);
            }
            roomPermissionIds.push(doc._id);
        }

        await this.roleModel.updateMany(
            { name: { $in: [ADMIN_ROLE, 'MANAGER', 'Manager'] } },
            { $addToSet: { permissions: { $each: roomPermissionIds } } },
        ).exec();
    }
}