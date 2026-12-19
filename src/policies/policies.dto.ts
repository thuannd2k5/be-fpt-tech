import { IsBoolean, IsString, MaxLength } from 'class-validator';

export class SavePolicyDto {
  @IsString()
  @MaxLength(120)
  title: string;

  @IsString()
  @MaxLength(120)
  section: string;

  @IsString()
  @MaxLength(6000)
  body: string;

  @IsBoolean()
  published: boolean;
}

export class AskPolicyDto {
  @IsString()
  @MaxLength(350)
  question: string;
}
