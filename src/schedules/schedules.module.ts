import { Module } from '@nestjs/common';
import { SchedulesService } from './schedules.service';
import { SchedulesController } from './schedules.controller';
import { MongooseModule } from '@nestjs/mongoose';
import { Schedule, ScheduleSchema } from './schemas/schedule.schema';
import { Classroom, ClassroomSchema } from '../classrooms/schemas/classroom.schema';
import { ClassSession, ClassSessionSchema } from '../academic/class-session.schema';

@Module({
    imports: [MongooseModule.forFeature([
        { name: Schedule.name, schema: ScheduleSchema },
        { name: Classroom.name, schema: ClassroomSchema },
        { name: ClassSession.name, schema: ClassSessionSchema },
    ])],
    controllers: [SchedulesController],
    providers: [SchedulesService],
    exports: [SchedulesService],
})
export class SchedulesModule { }
