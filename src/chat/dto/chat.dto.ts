import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';

export const MAX_MESSAGE_LENGTH = 2000;

export class StartConversationDto {
  @ApiProperty({ description: 'The provider profile id (the provider.id shown on a service).' })
  @IsUUID()
  providerId!: string;
}

export class SendMessageDto {
  @ApiProperty({ maxLength: MAX_MESSAGE_LENGTH, example: 'Hi, do you work on Fridays?' })
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_MESSAGE_LENGTH)
  body!: string;
}

export class ListMessagesDto {
  @ApiPropertyOptional({ description: 'Message id: return the messages sent before this one (older page).' })
  @IsOptional()
  @IsUUID()
  before?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 50;
}

// ---- Response shapes (documentation only) ----

export class MessageDto {
  @ApiProperty() id!: string;
  @ApiProperty() conversationId!: string;
  @ApiProperty() senderId!: string;
  @ApiProperty() body!: string;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt!: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) readAt!: string | null;
}

export class ConversationDto {
  @ApiProperty() id!: string;
  @ApiProperty({ description: 'Provider profile id of this conversation.' }) providerId!: string;
  @ApiProperty() customerId!: string;
  @ApiProperty({ description: 'Name of the other person in the conversation.' }) otherName!: string;
  @ApiProperty({ type: MessageDto, nullable: true }) lastMessage!: MessageDto | null;
  @ApiProperty() unreadCount!: number;
  @ApiProperty({ type: String, format: 'date-time' }) lastMessageAt!: string;
}

export class MessagesPageDto {
  @ApiProperty({ type: [MessageDto], description: 'Oldest first.' }) items!: MessageDto[];
  @ApiProperty({ description: 'True when older messages exist; pass the first item id as `before`.' })
  hasMore!: boolean;
}
