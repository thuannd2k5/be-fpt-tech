import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { CreateMessageDto } from './dto/create-message.dto';
import { UpdateMessageDto } from './dto/update-message.dto';
import { InjectModel } from '@nestjs/mongoose';
import { Message, MessageDocument } from './schemas/message.schema';
import { Conversation, ConversationDocument } from '../conversations/schemas/conversation.schema';
import { SoftDeleteModel } from 'mongoose-delete';
import mongoose from 'mongoose';
import aqp from 'api-query-params';
import { IUser } from '../users/user.interface';
import { UsersService } from '../users/users.service';
import { auditOwner, conversationScope } from '../conversations/conversation-scope';
import { needsTeacherReview, requireScope } from '../users/role-scope';

@Injectable()
export class MessagesService {
  constructor(
    @InjectModel(Message.name)
    private messageModel: SoftDeleteModel<MessageDocument>,

    @InjectModel(Conversation.name)
    private conversationModel: SoftDeleteModel<ConversationDocument>,
    private readonly users: UsersService,
  ) {}

  private async checkRecipients(conversationId: string, user: IUser) {
    const room = await this.conversationModel.findOne({ _id: conversationId, ...conversationScope(user) })
      .select('participants participant_id createdBy._id type').lean().exec();
    if (!room) throw new NotFoundException('Không tìm thấy hội thoại.');
    const ids = [...new Set([...(room.participants || []), room.participant_id, room.createdBy?._id]
      .filter(Boolean).map(String))];
    const creator = String(room.createdBy?._id || '');
    const replyTo = ids.length === 2 && (!room.type || room.type === 'DIRECT') && creator !== String(user._id)
      ? creator : undefined;
    await this.users.assertRecipients(user, ids, replyTo);
  }

  async create(createMessageDto: CreateMessageDto, user: IUser) {
    requireScope(!needsTeacherReview(user));
    const { conversation_id, message_type } = createMessageDto;
    const content = createMessageDto.content.trim();
    if (!content || content.length > 4000) throw new BadRequestException('Nội dung tin nhắn phải có từ 1 đến 4000 ký tự.');
    const scope = { _id: conversation_id, ...conversationScope(user) };
    await this.checkRecipients(conversation_id, user);
    const newMessage = await this.messageModel.create({
      conversation_id, content, message_type,
      sender_id: user._id,
      createdBy: { _id: user._id, email: user.email },
    });

    // Cập nhật tin nhắn gần nhất vào conversation
    if (createMessageDto.conversation_id) {
      await this.conversationModel.updateOne(
        scope,
        {
          last_message: content,
          last_message_at: new Date(),
          updatedBy: { _id: user._id, email: user.email },
        },
      );
    }

    return newMessage;
  }

  private async conversationsFor(user: IUser) {
    return this.conversationModel.find(conversationScope(user)).select('_id').lean().exec();
  }

  async findAll(currentPage: number, limit: number, qs: string, user: IUser) {
    const { filter, sort, projection } = aqp(qs);
    delete filter.current;
    delete filter.pageSize;
    const defaultLimit = Math.max(1, Math.min(1000, +limit || 100));
    const current = Math.max(1, +currentPage || 1);
    const ids = await this.conversationsFor(user);
    const scopedFilter = { $and: [filter, { conversation_id: { $in: ids.map(item => item._id) } }] };
    const totalItems = await this.messageModel.countDocuments(scopedFilter);
    const result = await this.messageModel
      .find(scopedFilter)
      .select(projection)
      .skip((current - 1) * defaultLimit)
      .limit(defaultLimit)
      .sort((sort as any) || { createdAt: 1 })
      .populate('sender_id', 'name')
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
    if (!mongoose.Types.ObjectId.isValid(id)) throw new NotFoundException('Không tìm thấy tin nhắn.');
    const ids = await this.conversationsFor(user);
    const message = await this.messageModel.findOne({ _id: id, conversation_id: { $in: ids.map(item => item._id) } })
      .populate('sender_id', 'name');
    if (!message) throw new NotFoundException('Không tìm thấy tin nhắn.');
    return message;
  }

  async update(updateMessageDto: UpdateMessageDto, user: IUser) {
    const message = await this.findOne(updateMessageDto._id, user);
    await this.checkRecipients(String(message.conversation_id), user);
    const content = updateMessageDto.content?.trim();
    if (!content || content.length > 4000) throw new BadRequestException('Nội dung tin nhắn không hợp lệ.');
    const result = await this.messageModel.updateOne(
      { _id: updateMessageDto._id, 'createdBy._id': auditOwner(user) },
      {
        content,
        updatedBy: { _id: user._id, email: user.email },
      },
    );
    if (!result.matchedCount) throw new NotFoundException('Không tìm thấy tin nhắn.');
    return result;
  }

  async remove(id: string, user: IUser) {
    await this.findOne(id, user);
    const filter = { _id: id, 'createdBy._id': auditOwner(user) };
    const result = await this.messageModel.updateOne(
      filter,
      { deletedBy: { _id: user._id, email: user.email } },
    );
    if (!result.matchedCount) throw new NotFoundException('Không tìm thấy tin nhắn.');
    return await this.messageModel.delete(filter);
  }
}
