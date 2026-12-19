import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongoSchema, Types } from 'mongoose';

export type TransferStatus = 'PENDING' | 'FINANCE_REVIEW' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

@Schema({ timestamps: true })
export class ClassTransfer {
  @Prop({ type: MongoSchema.Types.ObjectId, ref: 'Enrollment', required: true })
  enrollment_id: Types.ObjectId;

  @Prop({ type: MongoSchema.Types.ObjectId, ref: 'User', required: true })
  student_id: Types.ObjectId;

  @Prop({ type: MongoSchema.Types.ObjectId, ref: 'Classroom', required: true })
  from_class: Types.ObjectId;

  @Prop({ type: MongoSchema.Types.ObjectId, ref: 'Classroom', required: true })
  to_class: Types.ObjectId;

  @Prop({ required: true })
  reason: string;

  @Prop({ required: true })
  status: TransferStatus;

  @Prop({ default: true })
  active: boolean;

  @Prop()
  old_fee?: number;

  @Prop()
  new_fee?: number;

  @Prop()
  paid?: number;

  @Prop()
  review_note?: string;

  @Prop({ type: MongoSchema.Types.ObjectId })
  reviewed_by?: Types.ObjectId;

  @Prop({ type: MongoSchema.Types.ObjectId })
  reconciled_by?: Types.ObjectId;
}

export type ClassTransferDocument = HydratedDocument<ClassTransfer>;
export const ClassTransferSchema = SchemaFactory.createForClass(ClassTransfer);
ClassTransferSchema.index({ enrollment_id: 1 }, { unique: true, partialFilterExpression: { active: true } });
ClassTransferSchema.index({ student_id: 1, createdAt: -1 });
ClassTransferSchema.index({ status: 1, createdAt: -1 });
