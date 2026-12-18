import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongoSchema, Types } from 'mongoose';

@Schema({ timestamps: true })
export class Refund {
  @Prop({ type: MongoSchema.Types.ObjectId, ref: 'Invoice', required: true })
  invoice_id: Types.ObjectId;

  @Prop({ type: MongoSchema.Types.ObjectId, ref: 'User', required: true, index: true })
  student_id: Types.ObjectId;

  @Prop({ required: true })
  amount: number;

  @Prop({ required: true })
  reference: string;

  @Prop({ required: true, select: false })
  reference_key: string;

  @Prop({ required: true })
  reason: string;

  @Prop({ required: true })
  method: 'CASH' | 'BANK_TRANSFER';

  @Prop({ type: MongoSchema.Types.ObjectId, required: true })
  recorded_by: Types.ObjectId;
}

export type RefundDocument = HydratedDocument<Refund>;
export const RefundSchema = SchemaFactory.createForClass(Refund);
RefundSchema.index({ invoice_id: 1, reference_key: 1 }, { unique: true });
