import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongoSchema, Types } from 'mongoose';

export type StudyTask = {
  day: number;
  topic: string;
  reason: string;
  activity: string;
  minutes: number;
  done: boolean;
};

@Schema({ timestamps: true })
export class StudyPlan {
  @Prop({ type: MongoSchema.Types.ObjectId, required: true })
  student_id: Types.ObjectId;

  @Prop({ required: true })
  week: string;

  @Prop({ required: true, enum: ['ai', 'template'] })
  source: 'ai' | 'template';

  @Prop({ type: [MongoSchema.Types.Mixed], required: true })
  tasks: StudyTask[];
}

export type StudyPlanDocument = HydratedDocument<StudyPlan>;
export const StudyPlanSchema = SchemaFactory.createForClass(StudyPlan);
StudyPlanSchema.index({ student_id: 1, week: 1 }, { unique: true });
