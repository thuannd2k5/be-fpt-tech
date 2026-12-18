import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { HydratedDocument } from 'mongoose';
import { Role } from '../../roles/schemas/role.schema';

export type UserDocument = HydratedDocument<User>;

@Schema({ timestamps: true })
export class User {
    @Prop({ required: true })
    name: string;

    @Prop({ required: true })
    password: string;

    @Prop()
    full_name: string;

    @Prop({ required: true, unique: true })
    email: string;

    @Prop()
    phone: string;

    @Prop()
    address: string;

    @Prop()
    age: number;

    @Prop()
    gender: string;

    @Prop()
    birthday: Date;

    @Prop({ type: mongoose.Schema.Types.ObjectId, ref: Role.name })
    role: mongoose.Schema.Types.ObjectId;

    @Prop()
    subject: string;

    @Prop()
    experience_years: number;

    @Prop({ default: 'ACTIVE' })
    status: string;

    @Prop()
    refreshToken: string;

    @Prop({ default: 0 })
    sessionVersion: number;

    @Prop({ select: false })
    passwordResetHash?: string;

    @Prop({ select: false })
    passwordResetExpiresAt?: Date;

    @Prop({ select: false })
    passwordResetRequestedAt?: Date;

    @Prop({ type: Object })
    createdBy: {
        _id: mongoose.Schema.Types.ObjectId,
        email: string
    };

    @Prop({ type: Object })
    updatedBy: {
        _id: mongoose.Schema.Types.ObjectId,
        email: string
    };

    @Prop({ type: Object })
    deletedBy: {
        _id: mongoose.Schema.Types.ObjectId,
        email: string
    };
}

export const UserSchema = SchemaFactory.createForClass(User);
