import { Module } from '@nestjs/common';
import { LeadsService } from './leads.service';
import { LeadsController } from './leads.controller';
import { MongooseModule } from '@nestjs/mongoose';
import { Lead, LeadSchema } from './schemas/lead.schema';
import { User, UserSchema } from '../users/schemas/user.schema';
import { EnrollmentsModule } from '../enrollments/enrollments.module';
import { Classroom, ClassroomSchema } from '../classrooms/schemas/classroom.schema';

@Module({
  imports: [MongooseModule.forFeature([
    { name: Lead.name, schema: LeadSchema },
    { name: User.name, schema: UserSchema },
    { name: Classroom.name, schema: ClassroomSchema },
  ]), EnrollmentsModule],
  controllers: [LeadsController],
  providers: [LeadsService],
})
export class LeadsModule { }
