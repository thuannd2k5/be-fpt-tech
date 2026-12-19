import { Body, Controller, Get, Module, Param, Patch, Post, Res } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { IsBoolean, IsIn, IsString, MaxLength } from 'class-validator';
import { Response } from 'express';
import { Classroom, ClassroomSchema } from '../classrooms/schemas/classroom.schema';
import { Public, SkipCheckPermission, User } from '../decorator/customize';
import { Enrollment, EnrollmentSchema } from '../enrollments/schemas/enrollment.schema';
import { User as Account, UserSchema } from '../users/schemas/user.schema';
import { IUser } from '../users/user.interface';
import { levels, SkillEvidence, SkillEvidenceSchema, SkillLevel, SkillShare, SkillShareSchema } from './skill-evidence.schema';
import { SkillsService } from './skills.service';

class SkillDto {
  @IsString()
  @MaxLength(100)
  topic: string;

  @IsIn(levels)
  level: SkillLevel;

  @IsString()
  @MaxLength(1000)
  evidence: string;
}

class ShareDto {
  @IsBoolean()
  enabled: boolean;
}

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const labels: Record<SkillLevel, string> = { PRACTICING: 'Đang rèn luyện', ACHIEVED: 'Đạt', ADVANCED: 'Thành thạo' };

@Controller('skills')
@SkipCheckPermission()
class SkillsController {
  constructor(private readonly skills: SkillsService) {}

  @Get('classes/:id')
  roster(@Param('id') id: string, @User() user: IUser) {
    return this.skills.roster(id, user);
  }

  @Post('classes/:id/students/:student')
  write(@Param('id') id: string, @Param('student') student: string, @Body() input: SkillDto, @User() user: IUser) {
    return this.skills.write(id, student, input, user);
  }

  @Get('mine')
  mine(@User() user: IUser) {
    return this.skills.mine(user);
  }

  @Patch('share')
  share(@Body() input: ShareDto, @User() user: IUser) {
    return this.skills.share(input.enabled, user);
  }

  @Get('shared/:token')
  @Public()
  async shared(@Param('token') token: string, @Res() response: Response) {
    response.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" });
    const profile = await this.skills.shared(token);
    const cards = profile.skills.map(({ topic, level, evidence }) =>
      `<article><h2>${escapeHtml(topic)}</h2><strong>${labels[level]}</strong><p>${escapeHtml(evidence)}</p></article>`).join('');
    response.type('html').send(`<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Hồ sơ năng lực</title>
      <style>body{font:16px/1.6 system-ui;color:#172033;background:#f4f6fa;margin:0}main{max-width:43rem;margin:auto;padding:2rem 1rem}article{background:white;border:1px solid #dbe3ee;border-radius:1rem;padding:1rem;margin-top:1rem}article h2{font-size:1.1rem;margin:0}p{white-space:pre-wrap}strong{color:#0050b3}</style>
      <main><h1>Hồ sơ năng lực</h1><p>${escapeHtml(profile.name)}</p>${cards || '<p>Chưa có kỹ năng đã đạt được chia sẻ.</p>'}</main></html>`);
  }
}

@Module({
  imports: [MongooseModule.forFeature([
    { name: Classroom.name, schema: ClassroomSchema }, { name: Enrollment.name, schema: EnrollmentSchema },
    { name: Account.name, schema: UserSchema }, { name: SkillEvidence.name, schema: SkillEvidenceSchema },
    { name: SkillShare.name, schema: SkillShareSchema },
  ])],
  providers: [SkillsService],
  controllers: [SkillsController],
})
export class SkillsModule {}
