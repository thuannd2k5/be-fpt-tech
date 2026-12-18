import { Types } from 'mongoose';
import { IUser } from '../users/user.interface';

export const auditOwner = (user: IUser) => ({ $in: [String(user._id), new Types.ObjectId(user._id)] });

export const conversationScope = (user: IUser) => ({
  $or: [
    { participants: user._id },
    { participant_id: user._id },
    { 'createdBy._id': auditOwner(user) },
  ],
});
