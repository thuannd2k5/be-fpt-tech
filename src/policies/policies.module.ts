import { Body, Controller, Get, Module, Param, Patch, Post } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { GeminiModule } from '../ai/gemini.module';
import { SkipCheckPermission, User } from '../decorator/customize';
import { IUser } from '../users/user.interface';
import { AskPolicyDto, SavePolicyDto } from './policies.dto';
import { PoliciesService } from './policies.service';
import { PolicyArticle, PolicyArticleSchema } from './policy.schema';

@Controller('policies')
@SkipCheckPermission()
class PoliciesController {
  constructor(private readonly policies: PoliciesService) {}

  @Get()
  list(@User() user: IUser) {
    return this.policies.list(user);
  }

  @Post()
  create(@Body() input: SavePolicyDto, @User() user: IUser) {
    return this.policies.save(input, user);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() input: SavePolicyDto, @User() user: IUser) {
    return this.policies.save(input, user, id);
  }

  @Post('ask')
  ask(@Body() input: AskPolicyDto, @User() user: IUser) {
    return this.policies.ask(input.question, user);
  }
}

@Module({
  imports: [GeminiModule, MongooseModule.forFeature([{ name: PolicyArticle.name, schema: PolicyArticleSchema }])],
  providers: [PoliciesService],
  controllers: [PoliciesController],
})
export class PoliciesModule {}
