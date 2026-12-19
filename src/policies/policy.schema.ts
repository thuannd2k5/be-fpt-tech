import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ timestamps: true })
export class PolicyArticle {
  @Prop({ required: true })
  title: string;

  @Prop({ required: true })
  section: string;

  @Prop({ required: true })
  body: string;

  @Prop({ required: true, default: false })
  published: boolean;
}

export type PolicyArticleDocument = HydratedDocument<PolicyArticle>;
export const PolicyArticleSchema = SchemaFactory.createForClass(PolicyArticle);
PolicyArticleSchema.index({ published: 1, updatedAt: -1 });
