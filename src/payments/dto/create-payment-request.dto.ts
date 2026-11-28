import {
  IsIn,
  IsMongoId,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  Min,
} from 'class-validator';

export class CreatePaymentRequestDto {
  @IsNotEmpty()
  @IsMongoId()
  invoice_id: string;

  @IsNotEmpty()
  @IsIn(['BANK_TRANSFER', 'CASH'])
  payment_method: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount?: number;
}
