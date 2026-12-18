import { ExtractJwt, Strategy } from 'passport-jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config'; // Import ConfigService
import { IUser } from '../../users/user.interface';
import { RolesService } from '../../roles/roles.service';
import { UsersService } from '../../users/users.service';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
    constructor(
        private configService: ConfigService,
        private roleService: RolesService,
        private usersService: UsersService
    ) {
        super({
            jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
            ignoreExpiration: false,
            secretOrKey: configService.get<string>('JWT_ACCESS_TOKEN_SECRET'), // Get secret from ConfigService
        });
    }

    async validate(payload: IUser) {
        const currentUser = await this.usersService.findOne(payload._id) as any;
        if (
            !currentUser ||
            typeof currentUser === 'string' ||
            currentUser.status?.toUpperCase() === 'INACTIVE' ||
            (currentUser.sessionVersion ?? 0) !== (payload.sessionVersion ?? 0)
        ) return null;
        const { _id, name, email, role, status } = currentUser;

        const userRole = role as unknown as { _id: string } | undefined;
        const currentRole = userRole && await this.roleService.findOne(userRole._id);
        if (!currentRole || currentRole.isActive === false) return null;

        return {
            _id,
            name,
            email,
            role,
            status,
            permissions: currentRole.permissions ?? []
        };
    }
}
