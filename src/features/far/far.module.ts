import { Module } from '@nestjs/common';
import { FarService } from './far.service';
import { FarController } from './far.controller';

@Module({
  controllers: [FarController],
  providers: [FarService],
  exports: [FarService],
})
export class FarModule {}
