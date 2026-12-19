import { Body, Controller, Get, Module, Param, Post } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { IsString, MaxLength } from 'class-validator';
import { ClassSession, ClassSessionSchema } from '../academic/class-session.schema';
import { EnrollmentGrade, EnrollmentGradeSchema } from '../academic/enrollment-grade.schema';
import { GeminiModule } from '../ai/gemini.module';
import { Classroom, ClassroomSchema } from '../classrooms/schemas/classroom.schema';
import { SkipCheckPermission, User } from '../decorator/customize';
import { Enrollment, EnrollmentSchema } from '../enrollments/schemas/enrollment.schema';
import { Notification, NotificationSchema } from '../notifications/schemas/notification.schema';
import { IUser } from '../users/user.interface';
import { LearnerSupportService } from './learner-support.service';

class SendSupportDto {
  @IsString()
  @MaxLength(500)
  message: string;
}

@Controller('learner-support/classes/:classId')
@SkipCheckPermission()
class LearnerSupportController {
  constructor(private readonly support: LearnerSupportService) {}

  @Get()
  alerts(@Param('classId') id: string, @User() user: IUser) {
    return this.support.alerts(id, user);
  }

  @Post(':enrollmentId/draft')
  draft(@Param('classId') id: string, @Param('enrollmentId') enrollment: string, @User() user: IUser) {
    return this.support.draft(id, enrollment, user);
  }

  @Post(':enrollmentId/remind')
  remind(@Param('classId') id: string, @Param('enrollmentId') enrollment: string, @Body() input: SendSupportDto, @User() user: IUser) {
    return this.support.remind(id, enrollment, input.message, user);
  }
}

@Module({
  imports: [GeminiModule, MongooseModule.forFeature([
    { name: Classroom.name, schema: ClassroomSchema },
    { name: Enrollment.name, schema: EnrollmentSchema },
    { name: EnrollmentGrade.name, schema: EnrollmentGradeSchema },
    { name: ClassSession.name, schema: ClassSessionSchema },
    { name: Notification.name, schema: NotificationSchema },
  ])],
  controllers: [LearnerSupportController],
  providers: [LearnerSupportService],
})
export class LearnerSupportModule {}
