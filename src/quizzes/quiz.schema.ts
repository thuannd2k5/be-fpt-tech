import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongoSchema, Types } from 'mongoose';

export type QuizQuestion = {
  prompt: string;
  topic: string;
  choices: string[];
  answer: number;
  explanation: string;
  quote: string;
};

@Schema({ timestamps: true })
export class Quiz {
  @Prop({ type: MongoSchema.Types.ObjectId, required: true, index: true })
  class_id: Types.ObjectId;

  @Prop({ required: true })
  title: string;

  @Prop({ required: true })
  material: string;

  @Prop({ type: [MongoSchema.Types.Mixed], default: [] })
  questions: QuizQuestion[];

  @Prop({ default: false })
  published: boolean;

  @Prop({ default: 0 })
  revision: number;
}

@Schema({ timestamps: true })
export class QuizAttempt {
  @Prop({ type: MongoSchema.Types.ObjectId, required: true })
  quiz_id: Types.ObjectId;

  @Prop({ type: MongoSchema.Types.ObjectId, required: true, index: true })
  student_id: Types.ObjectId;

  @Prop({ type: [Number], required: true })
  answers: number[];

  @Prop({ type: [Boolean], required: true })
  correct: boolean[];

  @Prop({ required: true })
  score: number;
}

export type QuizDocument = HydratedDocument<Quiz>;
export type QuizAttemptDocument = HydratedDocument<QuizAttempt>;
export const QuizSchema = SchemaFactory.createForClass(Quiz);
export const QuizAttemptSchema = SchemaFactory.createForClass(QuizAttempt);
QuizAttemptSchema.index({ quiz_id: 1, student_id: 1 }, { unique: true });
