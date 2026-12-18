import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { RoomsService } from './rooms.service';
import { RoomsController } from './rooms.controller';
import { Room, RoomSchema } from './schemas/room.schema';
import { Classroom, ClassroomSchema } from '../classrooms/schemas/classroom.schema';
import { ClassSession, ClassSessionSchema } from '../academic/class-session.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Room.name, schema: RoomSchema },
      { name: Classroom.name, schema: ClassroomSchema },
      { name: ClassSession.name, schema: ClassSessionSchema },
    ]),
  ],
  providers: [RoomsService],
  controllers: [RoomsController],
  exports: [RoomsService],
})
export class RoomsModule {}
