import { IsIn, IsMongoId, IsOptional, IsString, MaxLength } from 'class-validator';

export class RequestTransferDto {
  @IsMongoId()
  enrollment_id: string;

  @IsMongoId()
  to_class: string;

  @IsString()
  @MaxLength(500)
  reason: string;
}

export class ReviewTransferDto {
  @IsIn(['approve', 'reject'])
  decision: 'approve' | 'reject';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
