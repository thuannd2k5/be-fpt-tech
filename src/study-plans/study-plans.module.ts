import { Body, Controller, Get, Module, Param, ParseIntPipe, Patch, Post } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { IsBoolean, Matches } from 'class-validator';
import { EnrollmentGrade, EnrollmentGradeSchema } from '../academic/enrollment-grade.schema';
import { GeminiModule } from '../ai/gemini.module';
import { SkipCheckPermission, User } from '../decorator/customize';
import { Enrollment, EnrollmentSchema } from '../enrollments/schemas/enrollment.schema';
import { Quiz, QuizAttempt, QuizAttemptSchema, QuizSchema } from '../quizzes/quiz.schema';
import { SkillEvidence, SkillEvidenceSchema } from '../skills/skill-evidence.schema';
import { IUser } from '../users/user.interface';
import { StudyPlan, StudyPlanSchema } from './study-plan.schema';
import { StudyPlansService } from './study-plans.service';

class MarkTaskDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  week: string;

  @IsBoolean()
  done: boolean;
}

@Controller('study-plans')
@SkipCheckPermission()
class StudyPlansController {
  constructor(private readonly plans: StudyPlansService) {}

  @Get('current')
  read(@User() user: IUser) {
    return this.plans.read(user);
  }

  @Post('current')
  create(@User() user: IUser) {
    return this.plans.create(user);
  }

  @Patch('current/tasks/:index')
  mark(@Param('index', ParseIntPipe) index: number, @Body() input: MarkTaskDto, @User() user: IUser) {
    return this.plans.mark(index, input.done, input.week, user);
  }
}

@Module({
  imports: [GeminiModule, MongooseModule.forFeature([
    { name: StudyPlan.name, schema: StudyPlanSchema }, { name: Quiz.name, schema: QuizSchema },
    { name: QuizAttempt.name, schema: QuizAttemptSchema }, { name: SkillEvidence.name, schema: SkillEvidenceSchema },
    { name: Enrollment.name, schema: EnrollmentSchema }, { name: EnrollmentGrade.name, schema: EnrollmentGradeSchema },
  ])],
  controllers: [StudyPlansController],
  providers: [StudyPlansService],
})
export class StudyPlansModule {}
