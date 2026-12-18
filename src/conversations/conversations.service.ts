import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { CreateConversationDto } from './dto/create-conversation.dto';
import { UpdateConversationDto } from './dto/update-conversation.dto';
import { InjectModel } from '@nestjs/mongoose';
import { Conversation, ConversationDocument } from './schemas/conversation.schema';
import { SoftDeleteModel } from 'mongoose-delete';
import mongoose from 'mongoose';
import aqp from 'api-query-params';
import { IUser } from '../users/user.interface';
import { User, UserDocument } from '../users/schemas/user.schema';
import { needsTeacherReview, requireScope } from '../users/role-scope';
import { auditOwner, conversationScope } from './conversation-scope';

@Injectable()
export class ConversationsService {
  constructor(
    @InjectModel(Conversation.name)
    private conversationModel: SoftDeleteModel<ConversationDocument>,
    @InjectModel(User.name) private userModel: SoftDeleteModel<UserDocument>,
  ) {}

  private userPopulateOptions() {
    return [
      {
        path: 'participants',
        select: '_id name email role avatar status',
        populate: { path: 'role', select: '_id name' },
      },
      {
        path: 'participant_id',
        select: '_id name email role avatar status',
        populate: { path: 'role', select: '_id name' },
      },
    ];
  }

  async create(createConversationDto: CreateConversationDto, user: IUser) {
    requireScope(!needsTeacherReview(user));
    const userIdStr = String(user._id);
    const userObjId = mongoose.Types.ObjectId.isValid(userIdStr) ? new mongoose.Types.ObjectId(userIdStr) : null;

    let targetIdStr = createConversationDto.participant_id;
    if (!targetIdStr && Array.isArray(createConversationDto.participants)) {
      targetIdStr = createConversationDto.participants.find(p => p && String(p) !== userIdStr);
    }
    const targetObjId = (targetIdStr && mongoose.Types.ObjectId.isValid(targetIdStr)) ? new mongoose.Types.ObjectId(String(targetIdStr)) : null;
    const direct = !createConversationDto.type || createConversationDto.type === 'DIRECT';
    const ids = [...new Set([
      userIdStr,
      ...(targetIdStr ? [String(targetIdStr)] : []),
      ...(direct ? [] : createConversationDto.participants || []),
    ])];
    if (ids.length < 2 || ids.length > 50 || ids.some(id => !mongoose.Types.ObjectId.isValid(id)) || (direct && !targetObjId)) {
      throw new BadRequestException('Hãy chọn thành viên hợp lệ để bắt đầu trò chuyện.');
    }
    const available = await this.userModel.countDocuments({
      _id: { $in: ids }, status: { $nin: ['INACTIVE', 'PENDING', 'REJECTED'] },
    });
    if (available !== ids.length) throw new BadRequestException('Có thành viên không thể nhận tin nhắn.');

    // Tìm kiếm hội thoại 1-1 đã có sẵn
    if (targetObjId && direct) {
      const orConditions: any[] = [];
      if (userObjId) {
        orConditions.push(
          { participants: { $all: [userObjId, targetObjId] } },
          { participant_id: targetObjId, 'createdBy._id': userObjId },
          { participant_id: userObjId, 'createdBy._id': targetObjId },
        );
      }
      orConditions.push(
        { participants: { $all: [userIdStr, String(targetIdStr)] } },
        { participant_id: String(targetIdStr), 'createdBy._id': userObjId || userIdStr },
      );

      const existing = await this.conversationModel
        .findOne({ type: { $in: ['DIRECT', null] }, $or: orConditions })
        .populate(this.userPopulateOptions());
      if (existing) {
        return existing;
      }
    }

    const participantsArray = ids.map(id => new mongoose.Types.ObjectId(id));

    const created = await this.conversationModel.create({
      title: createConversationDto.title || 'Cuộc trò chuyện',
      type: createConversationDto.type || 'DIRECT',
      participant_id: targetObjId || undefined,
      participants: participantsArray,
      createdBy: { _id: userObjId || user._id, email: user.email },
    });

    return await this.conversationModel
      .findById(created._id)
      .populate(this.userPopulateOptions());
  }

  async findMyConversations(user: IUser) {
    return await this.conversationModel
      .find(conversationScope(user))
      .sort({ updatedAt: -1, last_message_at: -1 })
      .populate(this.userPopulateOptions())
      .exec();
  }

  async findAll(currentPage: number, limit: number, qs: string, user: IUser) {
    const { filter, sort, projection } = aqp(qs);
    delete filter.current;
    delete filter.pageSize;
    const defaultLimit = +limit || 10;
    const current = +currentPage || 1;
    const scopedFilter = { $and: [conversationScope(user), filter] };
    const totalItems = await this.conversationModel.countDocuments(scopedFilter);
    const result = await this.conversationModel
      .find(scopedFilter)
      .select(projection)
      .skip((current - 1) * defaultLimit)
      .limit(defaultLimit)
      .sort((sort as any) || { updatedAt: -1 })
      .populate(this.userPopulateOptions())
      .exec();

    return {
      meta: {
        current,
        pageSize: defaultLimit,
        pages: Math.ceil(totalItems / defaultLimit),
        total: totalItems,
      },
      result,
    };
  }

  async findOne(id: string, user: IUser) {
    if (!mongoose.Types.ObjectId.isValid(id)) throw new NotFoundException('Không tìm thấy hội thoại.');
    const conversation = await this.conversationModel
      .findOne({ _id: id, ...conversationScope(user) })
      .populate(this.userPopulateOptions());
    if (!conversation) throw new NotFoundException('Không tìm thấy hội thoại.');
    return conversation;
  }

  async update(updateConversationDto: UpdateConversationDto, user: IUser) {
    const result = await this.conversationModel.updateOne(
      { _id: updateConversationDto._id, 'createdBy._id': auditOwner(user) },
      {
        title: updateConversationDto.title?.trim(),
        updatedBy: { _id: user._id, email: user.email },
      },
    );
    if (!result.matchedCount) throw new NotFoundException('Không tìm thấy hội thoại.');
    return result;
  }

  async remove(id: string, user: IUser) {
    await this.findOne(id, user);
    const filter = { _id: id, 'createdBy._id': auditOwner(user) };
    const result = await this.conversationModel.updateOne(
      filter,
      { deletedBy: { _id: user._id, email: user.email } },
    );
    if (!result.matchedCount) throw new NotFoundException('Không tìm thấy hội thoại.');
    return await this.conversationModel.delete(filter);
  }
}
