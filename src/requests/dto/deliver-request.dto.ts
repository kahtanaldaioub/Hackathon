import { IsString } from 'class-validator';

export class DeliverRequestDto {
  @IsString()
  deliveryCode!: string;
}
