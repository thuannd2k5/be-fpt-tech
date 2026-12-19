import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongoSchema, Types } from 'mongoose';

export type SeatOfferStatus = 'WAITING' | 'OFFERED' | 'ACCEPTED' | 'EXPIRED' | 'CANCELLED';

@Schema({ timestamps: true })
export class SeatOffer {
  @Prop({ type: MongoSchema.Types.ObjectId, ref: 'Classroom', required: true })
  class_id: Types.ObjectId;

  @Prop({ type: MongoSchema.Types.ObjectId, ref: 'User', required: true })
  student_id: Types.ObjectId;

  @Prop({ required: true })
  status: SeatOfferStatus;

  @Prop({ required: true })
  queued_at: Date;

  @Prop()
  expires_at?: Date;

  @Prop({ type: MongoSchema.Types.ObjectId, ref: 'Enrollment' })
  enrollment_id?: Types.ObjectId;
}

export type SeatOfferDocument = HydratedDocument<SeatOffer>;
export const SeatOfferSchema = SchemaFactory.createForClass(SeatOffer);
SeatOfferSchema.index({ class_id: 1, student_id: 1 }, { unique: true });
SeatOfferSchema.index({ class_id: 1, status: 1, queued_at: 1, _id: 1 });
SeatOfferSchema.index({ student_id: 1, queued_at: -1 });
