import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongoSchema, Types } from 'mongoose';

@Schema({ timestamps: true })
export class EnrollmentGrade {
  @Prop({ type: MongoSchema.Types.ObjectId, unique: true, required: true })
  enrollment_id: Types.ObjectId;

  @Prop({ type: MongoSchema.Types.ObjectId, index: true, required: true })
  class_id: Types.ObjectId;

  @Prop({ type: Number, default: null })
  midterm: number | null;

  @Prop({ type: Number, default: null })
  final: number | null;

  @Prop({ default: '' })
  note: string;

  @Prop({ default: false })
  published: boolean;

  @Prop({ default: 0 })
  revision: number;

  @Prop({ type: MongoSchema.Types.ObjectId, required: true })
  updated_by: Types.ObjectId;
}

export type EnrollmentGradeDocument = HydratedDocument<EnrollmentGrade>;
export const EnrollmentGradeSchema = SchemaFactory.createForClass(EnrollmentGrade);
