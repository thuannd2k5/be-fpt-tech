import { Type } from 'class-transformer';
import { ArrayUnique, IsArray, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';

export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
export const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export class AdviceCriteriaDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  topic?: string;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(WEEKDAYS, { each: true })
  days?: string[];

  @IsOptional()
  @Matches(timePattern)
  earliest?: string;

  @IsOptional()
  @Matches(timePattern)
  latest?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000000000)
  maxFee?: number;
}

export class CourseAdviceDto {
  @IsOptional()
  @IsString()
  @MaxLength(350)
  query?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => AdviceCriteriaDto)
  criteria?: AdviceCriteriaDto;
}
