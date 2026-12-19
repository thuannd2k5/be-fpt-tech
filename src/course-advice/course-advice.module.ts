import { Body, Controller, Module, Post } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { GeminiModule } from '../ai/gemini.module';
import { Course, CourseSchema } from '../courses/schemas/course.schema';
import { SkipCheckPermission, User } from '../decorator/customize';
import { EnrollmentsModule } from '../enrollments/enrollments.module';
import { IUser } from '../users/user.interface';
import { CourseAdviceDto } from './course-advice.dto';
import { CourseAdviceService } from './course-advice.service';

@Controller('course-advice')
class CourseAdviceController {
  constructor(private readonly advice: CourseAdviceService) {}

  @Post('search')
  @SkipCheckPermission()
  search(@Body() input: CourseAdviceDto, @User() user: IUser) {
    return this.advice.find(input, user);
  }
}

@Module({
  imports: [MongooseModule.forFeature([{ name: Course.name, schema: CourseSchema }]), GeminiModule, EnrollmentsModule],
  controllers: [CourseAdviceController],
  providers: [CourseAdviceService],
})
export class CourseAdviceModule {}
