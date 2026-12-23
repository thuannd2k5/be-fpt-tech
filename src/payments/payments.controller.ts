import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  Query,
  Header,
} from '@nestjs/common';
import { PaymentsService } from './payments.service';
import { CreatePaymentDto } from './dto/create-payment.dto';
import { CreatePaymentRequestDto } from './dto/create-payment-request.dto';
import { RecordRefundDto } from './dto/record-refund.dto';
import { RefundsService } from './refunds.service';
import { UpdatePaymentDto } from './dto/update-payment.dto';
import {
  ResponseMessage,
  SkipCheckPermission,
  User,
} from '../decorator/customize';
import { IUser } from '../users/user.interface';
import { ReceivingAccountService, SaveReceivingAccountDto } from './receiving-account';

@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly paymentsService: PaymentsService,
    private readonly refunds: RefundsService,
    private readonly receivingAccount: ReceivingAccountService,
  ) {}

  @Get('receiving-account')
  @SkipCheckPermission()
  @Header('Cache-Control', 'no-store')
  getReceivingAccount(@User() user: IUser) {
    return this.receivingAccount.get(user);
  }

  @Patch('receiving-account')
  @SkipCheckPermission()
  saveReceivingAccount(@Body() input: SaveReceivingAccountDto, @User() user: IUser) {
    return this.receivingAccount.save(input, user);
  }

  @Post('refunds')
  @SkipCheckPermission()
  recordRefund(@Body() input: RecordRefundDto, @User() user: IUser) {
    return this.refunds.record(input, user);
  }

  @Get('refunds')
  @SkipCheckPermission()
  listRefunds(@Query('current') current: string, @User() user: IUser) {
    return this.refunds.listStaff(+current, user);
  }

  @Get('refunds/me')
  @SkipCheckPermission()
  listMyRefunds(@Query('current') current: string, @User() user: IUser) {
    return this.refunds.listMine(+current, user);
  }

  @Post('request')
  @SkipCheckPermission()
  @ResponseMessage('Request payment for own invoice')
  requestForSelf(
    @Body() createPaymentRequestDto: CreatePaymentRequestDto,
    @User() user: IUser,
  ) {
    return this.paymentsService.requestForSelf(createPaymentRequestDto, user);
  }

  @Post()
  @ResponseMessage('Create new payment')
  create(@Body() createPaymentDto: CreatePaymentDto, @User() user: IUser) {
    return this.paymentsService.create(createPaymentDto, user);
  }

  @Get()
  @ResponseMessage('Get all payments')
  findAll(
    @Query('current') page: string,
    @Query('pageSize') limit: string,
    @Query() qs: string,
  ) {
    return this.paymentsService.findAll(+page, +limit, qs);
  }

  @Get('me')
  @SkipCheckPermission()
  @ResponseMessage('Get my payments')
  findMine(@User() user: IUser) {
    return this.paymentsService.findMine(user);
  }

  @Get(':id')
  @ResponseMessage('Get payment by id')
  findOne(@Param('id') id: string) {
    return this.paymentsService.findOne(id);
  }

  @Patch(':id')
  @ResponseMessage('Update payment')
  update(
    @Body() updatePaymentDto: UpdatePaymentDto,
    @User() user: IUser,
  ): Promise<unknown> {
    return this.paymentsService.update(updatePaymentDto, user);
  }

  @Delete(':id')
  @ResponseMessage('Delete payment')
  remove(@Param('id') id: string, @User() user: IUser) {
    return this.paymentsService.remove(id, user);
  }
}
