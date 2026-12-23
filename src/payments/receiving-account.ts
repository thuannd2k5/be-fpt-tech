import { ConflictException, Injectable } from '@nestjs/common';
import { InjectModel, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { IsIn, IsInt, Matches, Max, Min } from 'class-validator';
import { Model, Types } from 'mongoose';
import { IUser } from '../users/user.interface';
import { hasGrant, isAccountant, isLearner, requireScope } from '../users/role-scope';

// NAPAS BINs from https://api.vietqr.io/v2/banks. Never accept a client-provided bank label.
const banks: Record<string, string> = {
  '970405': 'Agribank', '970436': 'Vietcombank', '970415': 'VietinBank', '970418': 'BIDV',
  '970422': 'MBBank', '970407': 'Techcombank', '970416': 'ACB', '970432': 'VPBank',
  '970423': 'TPBank', '970403': 'Sacombank', '970437': 'HDBank', '970448': 'OCB',
  '970454': 'BVBank', '970429': 'SCB', '970441': 'VIB', '970443': 'SHB',
  '970431': 'Eximbank', '970426': 'MSB', '546034': 'CAKE', '546035': 'Ubank',
  '963388': 'Timo', '970400': 'SaigonBank', '970409': 'BacABank', '970412': 'PVcomBank',
  '970414': 'MBV', '970419': 'NCB', '970424': 'ShinhanBank', '970425': 'ABBANK',
  '970427': 'VietABank', '970428': 'NamABank', '970430': 'PGBank', '970433': 'VietBank',
  '970438': 'BaoVietBank', '970440': 'SeABank', '970446': 'COOPBANK', '970449': 'LPBank',
  '970452': 'KienLongBank', '668888': 'KBank', '970434': 'IndovinaBank', '970444': 'CBBank',
  '422589': 'CIMB', '970457': 'Woori', '970462': 'KookminHN', '970463': 'KookminHCM',
};

export class SaveReceivingAccountDto {
  @IsIn(Object.keys(banks))
  bankId: string;

  @Matches(/^[0-9]{4,19}$/)
  accountNumber: string;

  @Matches(/^[\p{L}0-9][\p{L}\p{M}0-9 .&'()-]{1,98}[\p{L}0-9]$/u)
  accountName: string;

  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER - 1)
  revision: number;
}

@Schema({ timestamps: true })
export class ReceivingAccount {
  // Append-only revisions keep the operator and prevent two edits from silently overwriting each other.
  @Prop({ type: Number, required: true })
  _id: number;

  @Prop({ required: true })
  bankId: string;

  @Prop({ required: true })
  accountNumber: string;

  @Prop({ required: true })
  accountName: string;

  @Prop({ type: Types.ObjectId, required: true })
  changedBy: Types.ObjectId;
}

export const ReceivingAccountSchema = SchemaFactory.createForClass(ReceivingAccount);

@Injectable()
export class ReceivingAccountService {
  constructor(@InjectModel(ReceivingAccount.name) private readonly accounts: Model<ReceivingAccount>) {}

  private current() {
    return this.accounts.findOne().sort({ _id: -1 }).lean().exec();
  }

  private view(row: ReceivingAccount | null, accountant: boolean) {
    return {
      revision: row?._id ?? 0,
      account: row ? {
        bankId: row.bankId,
        bankName: banks[row.bankId],
        accountNumber: row.accountNumber,
        accountName: row.accountName,
      } : null,
      ...(accountant ? { banks } : {}),
    };
  }

  async get(user: IUser) {
    requireScope(isLearner(user) || isAccountant(user));
    return this.view(await this.current(), isAccountant(user));
  }

  async save(input: SaveReceivingAccountDto, user: IUser) {
    requireScope(isAccountant(user) && hasGrant(user, 'PATCH', '/api/v1/payments/:id'));
    const conflict = 'Tài khoản nhận đã thay đổi. Tải lại thông tin trước khi lưu.';
    const { revision, bankId, accountNumber, accountName } = input;
    if (((await this.current())?._id ?? 0) !== revision) throw new ConflictException(conflict);
    try {
      const row = await this.accounts.create({
        _id: revision + 1, bankId, accountNumber, accountName, changedBy: user._id,
      });
      return this.view(row, true);
    } catch (error) {
      if (error?.code === 11000) throw new ConflictException(conflict);
      throw error;
    }
  }
}
