import { ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { IS_PUBLIC_KEY, IS_PUBLIC_PERMISSION } from '../decorator/customize';
import { Request } from 'express';
import { needsTeacherReview } from '../users/role-scope';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
    constructor(private reflector: Reflector) {
        super();
    }
    canActivate(context: ExecutionContext) {
        const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
            context.getHandler(),
            context.getClass(),
        ]);
        if (isPublic) {
            return true;
        }
        return super.canActivate(context);
    }

    handleRequest(err, user, info, context: ExecutionContext) {
        const request: Request = context.switchToHttp().getRequest();

        const isPublicPermission = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_PERMISSION, [
            context.getHandler(),
            context.getClass(),
        ]);
        // You can throw an exception based on either "info" or "err" arguments
        if (err || !user) {
            throw err || new UnauthorizedException("Token không hợp lệ hoặc không có bearer token ở header");
        }
        //check permissions
        const targetMethod = request.method;
        const targetEndpoint = request.route.path as string;
        if (needsTeacherReview(user) && !/^\/api\/v\d+\/auth\/(account|logout)$/.test(targetEndpoint)) {
            throw new ForbiddenException('Tài khoản đang chờ duyệt hoặc hồ sơ chưa được duyệt.');
        }
        const permissions = user?.permissions ?? [];

        let isExist = permissions.find(permission =>
            targetMethod === permission.method
            &&
            targetEndpoint === permission.path
        );
        if (targetEndpoint.startsWith("/api/v1/auth")) {
            isExist = true;
        }
        if (!isExist && !isPublicPermission) {
            throw new ForbiddenException("Bạn không có quyền truy cập vào endpoint này");
        }
        return user;
    }
}
