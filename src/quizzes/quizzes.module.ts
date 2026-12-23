import { Body, Controller, Get, Module, Param, Patch, Post, ValidationPipe } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { GeminiModule } from '../ai/gemini.module';
import { Classroom, ClassroomSchema } from '../classrooms/schemas/classroom.schema';
import { SkipCheckPermission, User } from '../decorator/customize';
import { Enrollment, EnrollmentSchema } from '../enrollments/schemas/enrollment.schema';
import { Invoice, InvoiceSchema } from '../invoices/schemas/invoice.schema';
import { IUser } from '../users/user.interface';
import { QuizMaterialDto, SaveQuizDto, SubmitQuizDto } from './quiz.dto';
import { Quiz, QuizAttempt, QuizAttemptSchema, QuizSchema } from './quiz.schema';
import { QuizzesService } from './quizzes.service';

@Controller('student-quizzes')
@SkipCheckPermission()
class StudentQuizzesController {
  constructor(private readonly quizzes: QuizzesService) {}

  @Get()
  list(@User() user: IUser) {
    return this.quizzes.forStudent(user);
  }
}

@Controller('class-quizzes/:classId')
@SkipCheckPermission()
class QuizzesController {
  constructor(private readonly quizzes: QuizzesService) {}

  @Get()
  list(@Param('classId') classId: string, @User() user: IUser) {
    return this.quizzes.list(classId, user);
  }

  @Get(':id')
  detail(@Param('classId') classId: string, @Param('id') id: string, @User() user: IUser) {
    return this.quizzes.detail(classId, id, user);
  }

  @Post('generate')
  generate(@Param('classId') classId: string, @Body() input: QuizMaterialDto, @User() user: IUser) {
    return this.quizzes.generate(classId, input, user);
  }

  @Post()
  create(@Param('classId') classId: string,
    @Body(new ValidationPipe({ transform: true, whitelist: true })) input: SaveQuizDto, @User() user: IUser) {
    return this.quizzes.save(classId, input, user);
  }

  @Patch(':id')
  update(@Param('classId') classId: string, @Param('id') id: string,
    @Body(new ValidationPipe({ transform: true, whitelist: true })) input: SaveQuizDto, @User() user: IUser) {
    return this.quizzes.save(classId, input, user, id);
  }

  @Post(':id/submit')
  submit(@Param('classId') classId: string, @Param('id') id: string, @Body() input: SubmitQuizDto, @User() user: IUser) {
    return this.quizzes.submit(classId, id, input.answers, user);
  }
}

@Module({
  imports: [GeminiModule, MongooseModule.forFeature([
    { name: Classroom.name, schema: ClassroomSchema }, { name: Enrollment.name, schema: EnrollmentSchema },
    { name: Invoice.name, schema: InvoiceSchema }, { name: Quiz.name, schema: QuizSchema },
    { name: QuizAttempt.name, schema: QuizAttemptSchema },
  ])],
  providers: [QuizzesService],
  controllers: [QuizzesController, StudentQuizzesController],
})
export class QuizzesModule {}
