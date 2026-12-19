import { Body, Controller, Delete, Get, Module, Param, Patch, Post } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { EnrollmentGrade, EnrollmentGradeSchema } from '../academic/enrollment-grade.schema';
import { Classroom, ClassroomSchema } from '../classrooms/schemas/classroom.schema';
import { Course, CourseSchema } from '../courses/schemas/course.schema';
import { SkipCheckPermission, User } from '../decorator/customize';
import { EnrollmentsModule } from '../enrollments/enrollments.module';
import { Enrollment, EnrollmentSchema } from '../enrollments/schemas/enrollment.schema';
import { Invoice, InvoiceSchema } from '../invoices/schemas/invoice.schema';
import { User as Account, UserSchema } from '../users/schemas/user.schema';
import { IUser } from '../users/user.interface';
import { RequestTransferDto, ReviewTransferDto } from './class-transfer.dto';
import { ClassTransfer, ClassTransferSchema } from './class-transfer.schema';
import { ClassTransfersService } from './class-transfers.service';

@Controller('class-transfers')
@SkipCheckPermission()
class ClassTransfersController {
  constructor(private readonly transfers: ClassTransfersService) {}

  @Get()
  list(@User() user: IUser) {
    return this.transfers.list(user);
  }

  @Get('enrollments/:id/options')
  options(@Param('id') id: string, @User() user: IUser) {
    return this.transfers.options(id, user);
  }

  @Post()
  request(@Body() input: RequestTransferDto, @User() user: IUser) {
    return this.transfers.request(input, user);
  }

  @Delete(':id')
  cancel(@Param('id') id: string, @User() user: IUser) {
    return this.transfers.cancel(id, user);
  }

  @Patch(':id/manager')
  review(@Param('id') id: string, @Body() input: ReviewTransferDto, @User() user: IUser) {
    return this.transfers.review(id, input, user);
  }

  @Patch(':id/finance')
  reconcile(@Param('id') id: string, @Body() input: ReviewTransferDto, @User() user: IUser) {
    return this.transfers.review(id, input, user, true);
  }
}

@Module({
  imports: [EnrollmentsModule, MongooseModule.forFeature([
    { name: ClassTransfer.name, schema: ClassTransferSchema },
    { name: Enrollment.name, schema: EnrollmentSchema },
    { name: Classroom.name, schema: ClassroomSchema },
    { name: Invoice.name, schema: InvoiceSchema },
    { name: Course.name, schema: CourseSchema },
    { name: Account.name, schema: UserSchema },
    { name: EnrollmentGrade.name, schema: EnrollmentGradeSchema },
  ])],
  controllers: [ClassTransfersController],
  providers: [ClassTransfersService],
})
export class ClassTransfersModule {}
