import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsInt, IsString, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';

export class QuizMaterialDto {
  @IsString()
  @MaxLength(120)
  title: string;

  @IsString()
  @MinLength(30)
  @MaxLength(8000)
  material: string;
}

export class QuestionDto {
  @IsString()
  @MinLength(5)
  @MaxLength(280)
  prompt: string;

  @IsString()
  @MinLength(2)
  @MaxLength(80)
  topic: string;

  @IsArray()
  @ArrayMinSize(4)
  @ArrayMaxSize(4)
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  choices: string[];

  @IsInt()
  @Min(0)
  @Max(3)
  answer: number;

  @IsString()
  @MaxLength(500)
  explanation: string;

  @IsString()
  @MinLength(8)
  @MaxLength(400)
  quote: string;
}

export class SaveQuizDto extends QuizMaterialDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @Type(() => QuestionDto)
  @ValidateNested({ each: true })
  questions: QuestionDto[];

  @IsBoolean()
  published: boolean;

  @IsInt()
  @Min(0)
  revision: number;
}

export class SubmitQuizDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(3, { each: true })
  answers: number[];
}
