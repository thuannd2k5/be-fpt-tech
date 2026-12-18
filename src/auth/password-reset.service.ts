import { BadRequestException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'node:crypto';
import { UsersService } from '../users/users.service';
import { ResetPasswordDto } from './dto/password-reset.dto';

const digest = (code: string) => createHash('sha256').update(code.toLowerCase()).digest('hex');

@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);

  constructor(private readonly users: UsersService, private readonly config: ConfigService) {}

  async request(email: string) {
    const apiKey = this.config.get<string>('RESEND_API_KEY');
    const from = this.config.get<string>('PASSWORD_RESET_FROM_EMAIL');
    if (!apiKey || !from) {
      throw new ServiceUnavailableException('Chưa thể gửi mã qua email. Vui lòng liên hệ phòng đào tạo.');
    }

    const code = randomBytes(12).toString('hex');
    const now = Date.now();
    const user = await this.users.preparePasswordReset(email, digest(code), new Date(now), new Date(now + 15 * 60_000));
    if (user) {
      // Keep the response the same for existing, unknown and rate-limited addresses.
      void this.sendCode(apiKey, from, user.email, code);
    }
    return { accepted: true };
  }

  private async sendCode(apiKey: string, from: string, email: string, code: string) {
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from,
          to: [email],
          subject: 'Mã đặt lại mật khẩu FPT Education',
          text: `Mã đặt lại mật khẩu của bạn là ${code}. Mã dùng một lần và có hiệu lực trong 15 phút. Nếu bạn không yêu cầu, hãy bỏ qua email này.`,
        }),
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) this.logger.warn(`Password reset email delivery failed (${response.status})`);
    } catch {
      this.logger.warn('Password reset email delivery could not be confirmed');
    }
  }

  async reset({ email, code, password }: ResetPasswordDto) {
    if (Buffer.byteLength(password, 'utf8') > 72) {
      throw new BadRequestException('Mật khẩu quá dài. Vui lòng chọn mật khẩu ngắn hơn.');
    }
    if (!(await this.users.consumePasswordReset(email, digest(code), password))) {
      throw new BadRequestException('Mã khôi phục không đúng hoặc đã hết hạn.');
    }
    return { changed: true };
  }
}
