import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { HydratedDocument } from 'mongoose';
import { Invoice } from '../../invoices/schemas/invoice.schema';

export type PaymentDocument = HydratedDocument<Payment>;

@Schema({ timestamps: true })
export class Payment {
  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: Invoice.name })
  invoice_id: mongoose.Schema.Types.ObjectId;

  @Prop()
  payment_method: string;

  @Prop()
  amount: number;

  @Prop()
  approved_amount: number;

  @Prop()
  status: string;

  @Prop()
  payment_date: Date;

  @Prop({ type: Object })
  createdBy: {
    _id: mongoose.Schema.Types.ObjectId;
    email: string;
  };

  @Prop({ type: Object })
  updatedBy: {
    _id: mongoose.Schema.Types.ObjectId;
    email: string;
  };

  @Prop({ type: Object })
  deletedBy: {
    _id: mongoose.Schema.Types.ObjectId;
    email: string;
  };
}

export const PaymentSchema = SchemaFactory.createForClass(Payment);
