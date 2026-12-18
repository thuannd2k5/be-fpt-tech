import { Controller, Get, Post, Body, Patch, Param, Delete, Query } from '@nestjs/common';
import { IsMongoId } from 'class-validator';
import { LeadsService } from './leads.service';
import { CreateLeadDto } from './dto/create-lead.dto';
import { UpdateLeadDto } from './dto/update-lead.dto';
import { Public, ResponseMessage, SkipCheckPermission, User } from '../decorator/customize';
import { IUser } from '../users/user.interface';

class ConvertLeadDto {
  @IsMongoId()
  class_id: string;
}

@Controller('leads')
export class LeadsController {
  constructor(private readonly leadsService: LeadsService) { }

  @Post()
  @Public()
  @ResponseMessage('Create new lead')
  create(@Body() createLeadDto: CreateLeadDto, @User() user: IUser) {
    return this.leadsService.create(createLeadDto, user);
  }

  @Post('mine')
  @SkipCheckPermission()
  createMine(@Body() data: CreateLeadDto, @User() user: IUser) {
    return this.leadsService.createMine(data, user);
  }

  @Get('mine')
  @SkipCheckPermission()
  findMine(@User() user: IUser) {
    return this.leadsService.findMine(user);
  }

  @Post('staff')
  @SkipCheckPermission()
  createForStaff(@Body() data: CreateLeadDto, @User() user: IUser) {
    return this.leadsService.createForStaff(data, user);
  }

  @Post(':id/claim')
  @SkipCheckPermission()
  claim(@Param('id') id: string, @User() user: IUser) {
    return this.leadsService.claim(id, user);
  }

  @Post(':id/enroll')
  @SkipCheckPermission()
  convert(@Param('id') id: string, @Body() data: ConvertLeadDto, @User() user: IUser) {
    return this.leadsService.convert(id, data.class_id, user);
  }

  @Get()
  @ResponseMessage('Get all leads')
  findAll(@Query('current') page: string, @Query('pageSize') limit: string, @Query() qs: string, @User() user: IUser) {
    return this.leadsService.findAll(+page, +limit, qs, user);
  }

  @Get('assigned-to-me')
  @SkipCheckPermission()
  @ResponseMessage('Get leads assigned to me')
  findAssignedToMe(@User() user: IUser) {
    return this.leadsService.findAssignedToMe(user);
  }

  @Get('consultant-inbox')
  @SkipCheckPermission()
  @ResponseMessage('Get assigned and new leads for consultant')
  findConsultantInbox(@User() user: IUser) {
    return this.leadsService.findConsultantInbox(user);
  }

  @Get(':id')
  @ResponseMessage('Get lead by id')
  findOne(@Param('id') id: string, @User() user: IUser) {
    return this.leadsService.findOne(id, user);
  }

  @Patch(':id')
  @ResponseMessage('Update lead')
  update(@Param('id') id: string, @Body() updateLeadDto: UpdateLeadDto, @User() user: IUser) {
    return this.leadsService.update({ ...updateLeadDto, _id: id }, user);
  }

  @Delete(':id')
  @ResponseMessage('Delete lead')
  remove(@Param('id') id: string, @User() user: IUser) {
    return this.leadsService.remove(id, user);
  }
}
