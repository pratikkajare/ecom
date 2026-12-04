import { Body, Controller, Inject, Post } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import { AttemptsService } from './attempts.service';
import { parseRecordAttempt, recordAttemptBody } from './dto/record-attempt.dto';

@ApiTags('Mock payments')
@Controller('attempts')
export class AttemptsController {
  constructor(@Inject(AttemptsService) private readonly attempts: AttemptsService) {}

  @Post()
  @ApiBody(recordAttemptBody)
  async record(@Body() body: unknown) {
    return this.attempts.record(parseRecordAttempt(body));
  }
}
