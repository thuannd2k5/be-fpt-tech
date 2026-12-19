import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongoSchema, Types } from 'mongoose';

export const levels = ['PRACTICING', 'ACHIEVED', 'ADVANCED'] as const;
export type SkillLevel = typeof levels[number];

@Schema({ timestamps: true })
export class SkillEvidence {
  @Prop({ type: MongoSchema.Types.ObjectId, ref: 'Classroom', required: true })
  class_id: Types.ObjectId;

  @Prop({ type: MongoSchema.Types.ObjectId, ref: 'User', required: true, index: true })
  student_id: Types.ObjectId;

  @Prop({ type: MongoSchema.Types.ObjectId, required: true })
  teacher_id: Types.ObjectId;

  @Prop({ required: true })
  topic: string;

  @Prop({ required: true })
  topic_key: string;

  @Prop({ required: true, enum: levels })
  level: SkillLevel;

  @Prop({ required: true })
  evidence: string;
}

@Schema({ timestamps: true })
export class SkillShare {
  @Prop({ type: MongoSchema.Types.ObjectId, ref: 'User', unique: true, required: true })
  student_id: Types.ObjectId;

  @Prop({ required: true, unique: true })
  token: string;

  @Prop({ required: true })
  enabled: boolean;
}

export type SkillEvidenceDocument = HydratedDocument<SkillEvidence>;
export type SkillShareDocument = HydratedDocument<SkillShare>;
export const SkillEvidenceSchema = SchemaFactory.createForClass(SkillEvidence);
SkillEvidenceSchema.index({ class_id: 1, student_id: 1, topic_key: 1 }, { unique: true });
export const SkillShareSchema = SchemaFactory.createForClass(SkillShare);
