import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Classroom, ClassroomSchema } from '../classrooms/schemas/classroom.schema';
import { Enrollment, EnrollmentSchema } from '../enrollments/schemas/enrollment.schema';
import { Invoice, InvoiceSchema } from '../invoices/schemas/invoice.schema';
import { Room, RoomSchema } from '../rooms/schemas/room.schema';
import { AcademicController } from './academic.controller';
import { AcademicService } from './academic.service';
import { ClassSession, ClassSessionSchema } from './class-session.schema';
import { EnrollmentGrade, EnrollmentGradeSchema } from './enrollment-grade.schema';
import { Schedule, ScheduleSchema } from '../schedules/schemas/schedule.schema';

@Module({
  imports: [MongooseModule.forFeature([
    { name: Classroom.name, schema: ClassroomSchema },
    { name: Enrollment.name, schema: EnrollmentSchema },
    { name: Invoice.name, schema: InvoiceSchema },
    { name: Room.name, schema: RoomSchema },
    { name: ClassSession.name, schema: ClassSessionSchema },
    { name: EnrollmentGrade.name, schema: EnrollmentGradeSchema },
    { name: Schedule.name, schema: ScheduleSchema },
  ])],
  controllers: [AcademicController],
  providers: [AcademicService],
})
export class AcademicModule {}
