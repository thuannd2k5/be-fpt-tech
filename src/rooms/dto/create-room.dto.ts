import { IsBoolean, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class CreateRoomDto {
  @IsNotEmpty({ message: 'Tên phòng học không được để trống' })
  @IsString()
  name: string;

  @IsOptional()
  @IsBoolean()
  isAvailable?: boolean;
}
