import { Module } from '@nestjs/common';
import { LeadsService } from './leads.service';
import { LeadsController } from './leads.controller';
import { MongooseModule } from '@nestjs/mongoose';
import { Lead, LeadSchema } from './schemas/lead.schema';
import { User, UserSchema } from '../users/schemas/user.schema';
import { EnrollmentsModule } from '../enrollments/enrollments.module';

@Module({
  imports: [MongooseModule.forFeature([
    { name: Lead.name, schema: LeadSchema },
    { name: User.name, schema: UserSchema },
  ]), EnrollmentsModule],
  controllers: [LeadsController],
  providers: [LeadsService],
})
export class LeadsModule { }
