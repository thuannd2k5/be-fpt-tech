import { IsIn, IsMongoId, IsNotEmpty, IsNumber, IsString, MaxLength, Min } from 'class-validator';

export class RecordRefundDto {
  @IsMongoId()
  invoice_id: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  reference: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason: string;

  @IsIn(['CASH', 'BANK_TRANSFER'])
  method: RefundMethod;
}

type RefundMethod = 'CASH' | 'BANK_TRANSFER';
