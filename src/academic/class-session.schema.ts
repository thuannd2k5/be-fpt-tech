import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongoSchema, Types } from 'mongoose';

export enum AttendanceStatus {
  PRESENT = 'PRESENT',
  ABSENT = 'ABSENT',
  LATE = 'LATE',
  EXCUSED = 'EXCUSED',
}

@Schema({ _id: false })
export class AttendanceEntry {
  @Prop({ type: MongoSchema.Types.ObjectId, required: true })
  enrollment_id: Types.ObjectId;

  @Prop({ type: String, enum: AttendanceStatus, required: true })
  status: AttendanceStatus;
}

@Schema({ timestamps: true })
export class ClassSession {
  @Prop({ type: MongoSchema.Types.ObjectId, required: true })
  class_id: Types.ObjectId;

  @Prop({ required: true })
  original_date: string;

  @Prop({ required: true })
  date: string;

  @Prop({ required: true })
  start_time: string;

  @Prop({ required: true })
  end_time: string;

  @Prop({ required: true })
  room: string;

  @Prop({ default: false })
  cancelled: boolean;

  @Prop({ default: false })
  schedule_changed: boolean;

  @Prop({ default: '' })
  note: string;

  @Prop({ default: 0 })
  revision: number;

  @Prop({ type: [SchemaFactory.createForClass(AttendanceEntry)], default: [] })
  attendance: AttendanceEntry[];

  @Prop({ type: MongoSchema.Types.ObjectId, required: true })
  updated_by: Types.ObjectId;
}

export type ClassSessionDocument = HydratedDocument<ClassSession>;
export const ClassSessionSchema = SchemaFactory.createForClass(ClassSession);
ClassSessionSchema.index({ class_id: 1, original_date: 1 }, { unique: true });
ClassSessionSchema.index({ date: 1, room: 1 });
