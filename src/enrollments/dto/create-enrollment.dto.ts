import { IsDateString, IsEnum, IsMongoId, IsNotEmpty, IsOptional } from 'class-validator';
import { EnrollmentStatus } from '../schemas/enrollment.schema';

export class CreateEnrollmentDto {
    @IsNotEmpty()
    @IsMongoId()
    student_id: string;

    @IsNotEmpty()
    @IsMongoId()
    class_id: string;

    @IsOptional()
    @IsDateString()
    register_date?: string;

    @IsOptional()
    @IsEnum(EnrollmentStatus)
    status?: EnrollmentStatus;
}
