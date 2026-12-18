import { Module } from '@nestjs/common';
import { ClassroomsService } from './classrooms.service';
import { ClassroomsController } from './classrooms.controller';
import { MongooseModule } from '@nestjs/mongoose';
import { Classroom, ClassroomSchema } from './schemas/classroom.schema';
import { Enrollment, EnrollmentSchema } from '../enrollments/schemas/enrollment.schema';
import { Course, CourseSchema } from '../courses/schemas/course.schema';
import { Room, RoomSchema } from '../rooms/schemas/room.schema';
import { ClassSession, ClassSessionSchema } from '../academic/class-session.schema';
import { SchedulesModule } from '../schedules/schedules.module';
import { UsersModule } from '../users/users.module';

@Module({
  imports: [MongooseModule.forFeature([
    { name: Classroom.name, schema: ClassroomSchema },
    { name: Enrollment.name, schema: EnrollmentSchema },
    { name: Course.name, schema: CourseSchema },
    { name: Room.name, schema: RoomSchema },
    { name: ClassSession.name, schema: ClassSessionSchema },
  ]), SchedulesModule, UsersModule],
  controllers: [ClassroomsController],
  providers: [ClassroomsService],
})
export class ClassroomsModule { }
