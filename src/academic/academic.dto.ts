import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayNotEmpty, IsArray, IsBoolean, IsEnum, IsInt, IsMongoId,
  IsNumber, IsString, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested,
} from 'class-validator';
import { AttendanceStatus } from './class-session.schema';

export const datePattern = /^\d{4}-\d{2}-\d{2}$/;
export const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export class ScheduleRangeDto {
  @Matches(datePattern)
  from: string;

  @Matches(datePattern)
  to: string;
}

export class ChangeSessionDto {
  @IsInt()
  @Min(0)
  revision: number;

  @IsBoolean()
  cancelled: boolean;

  @Matches(datePattern)
  date: string;

  @Matches(timePattern)
  start_time: string;

  @Matches(timePattern)
  end_time: string;

  @IsString()
  @MaxLength(120)
  room: string;

  @IsString()
  @MaxLength(500)
  note: string;
}

class AttendanceEntryDto {
  @IsMongoId()
  enrollment_id: string;

  @IsEnum(AttendanceStatus)
  status: AttendanceStatus;
}

export class SaveAttendanceDto {
  @IsInt()
  @Min(0)
  revision: number;

  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => AttendanceEntryDto)
  entries: AttendanceEntryDto[];
}

export class SaveGradeDto {
  @IsInt()
  @Min(0)
  revision: number;

  @ValidateIf((_, value) => value !== null)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(10)
  midterm: number | null;

  @ValidateIf((_, value) => value !== null)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(10)
  final: number | null;

  @IsString()
  @MaxLength(1000)
  note: string;

  @IsBoolean()
  published: boolean;
}
