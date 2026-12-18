import { Body, Controller, Get, HttpCode, Post, Req, Res, UseGuards } from "@nestjs/common";
import { AuthService } from "./auth.service";
import { LocalAuthGuard } from "./local-auth.guard";
import { Public, ResponseMessage, User } from "../decorator/customize";
import { RegisterUserDto } from "../users/dto/create-user.dto";
import { Request, Response } from "express";
import { IUser } from "../users/user.interface";
import { RolesService } from "../roles/roles.service";
import { RequestPasswordResetDto, ResetPasswordDto } from './dto/password-reset.dto';
import { PasswordResetService } from './password-reset.service';


@Controller("/auth")
export class AuthController {
    constructor(
        private authService: AuthService,
        private roleService: RolesService,
        private passwordReset: PasswordResetService,
    ) { }

    @Public()
    @UseGuards(LocalAuthGuard)
    @Post("login")
    @ResponseMessage('Login successfully')
    async login(
        @Req() req,
        @Res({ passthrough: true }) response: Response
    ) {
        return this.authService.login(req.user, response);
    }

    @Public()
    @Post('/register')
    @ResponseMessage('Register a new user')
    handleRegister(@Body() registerUserDto: RegisterUserDto) {
        return this.authService.register(registerUserDto);
    }

    @Public()
    @Post('/forgot-password')
    @HttpCode(202)
    requestPasswordReset(@Body() body: RequestPasswordResetDto) {
        return this.passwordReset.request(body.email);
    }

    @Public()
    @Post('/reset-password')
    @HttpCode(200)
    resetPassword(@Body() body: ResetPasswordDto) {
        return this.passwordReset.reset(body);
    }


    @Get('/account')
    @ResponseMessage('Get user account information')
    async handleGetAccount(@User() user: IUser) {
        const temp = await this.roleService.findOne(user.role._id) as any;
        user.permissions = temp.permissions;
        return { user };
    }


    @Public()
    @Get('/refresh')
    @ResponseMessage('Refresh user token')
    handleRefreshToken(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
        const refreshToken = request.cookies['refresh_token'];
        return this.authService.processNewToken(refreshToken, response);
    }

    @Post('/logout')
    @ResponseMessage('Logout User')
    handleLogout(
        @User() user: IUser,
        @Res({ passthrough: true }) response: Response) {
        return this.authService.logout(user, response);
    }
}
