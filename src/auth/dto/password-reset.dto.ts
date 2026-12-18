import { IsEmail, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class RequestPasswordResetDto {
  @IsEmail()
  @MaxLength(254)
  email: string;
}

export class ResetPasswordDto extends RequestPasswordResetDto {
  @IsString()
  @Matches(/^[0-9a-f]{24}$/i, { message: 'Mã khôi phục không hợp lệ.' })
  code: string;

  @IsString()
  @MinLength(8, { message: 'Mật khẩu mới phải có ít nhất 8 ký tự.' })
  @MaxLength(72)
  password: string;
}
