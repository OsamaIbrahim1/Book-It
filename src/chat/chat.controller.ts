import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Role } from '@prisma/client';
import { AuthUser, CurrentUser, Roles } from '../common/decorators';
import { ChatGateway } from './chat.gateway';
import { ChatService } from './chat.service';
import {
  ConversationDto,
  ListMessagesDto,
  MessageDto,
  MessagesPageDto,
  SendMessageDto,
  StartConversationDto,
} from './dto/chat.dto';

@ApiTags('chat')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Missing or invalid access token' })
@Roles(Role.CUSTOMER, Role.PROVIDER)
@Controller('chat')
export class ChatController {
  constructor(
    private readonly chat: ChatService,
    private readonly gateway: ChatGateway,
  ) {}

  @Roles(Role.CUSTOMER)
  @Post('conversations')
  @ApiOperation({
    summary: 'Start (or reopen) a conversation with a provider (customer only)',
    description: 'There is one conversation per customer and provider, so calling this twice returns the same one.',
  })
  @ApiCreatedResponse({ type: ConversationDto })
  @ApiNotFoundResponse({ description: 'Provider not found' })
  start(@CurrentUser() user: AuthUser, @Body() dto: StartConversationDto) {
    return this.chat.startConversation(user.id, dto.providerId);
  }

  @Get('conversations')
  @ApiOperation({ summary: 'My conversations, most recent first, with unread counts' })
  @ApiOkResponse({ type: [ConversationDto] })
  list(@CurrentUser() user: AuthUser) {
    return this.chat.listConversations(user);
  }

  @Get('unread')
  @ApiOperation({ summary: 'Number of unread messages across all my conversations' })
  @ApiOkResponse({ schema: { properties: { count: { type: 'number' } } } })
  unread(@CurrentUser() user: AuthUser) {
    return this.chat.unreadCount(user);
  }

  @Get('conversations/:id/messages')
  @ApiOperation({
    summary: 'Messages of one conversation (oldest first)',
    description: 'Returns the latest `limit` messages. Pass `before` (a message id) to load an older page.',
  })
  @ApiOkResponse({ type: MessagesPageDto })
  @ApiNotFoundResponse({ description: 'Not found, or not your conversation' })
  messages(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListMessagesDto,
  ) {
    return this.chat.listMessages(user, id, query.before, query.limit);
  }

  @Post('conversations/:id/messages')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Send a message',
    description: 'Same as sending over the WebSocket; use this when the socket is not connected.',
  })
  @ApiCreatedResponse({ type: MessageDto })
  @ApiBadRequestResponse({ description: 'Empty or too long' })
  @ApiNotFoundResponse({ description: 'Not found, or not your conversation' })
  @ApiTooManyRequestsResponse({ description: 'Sending too fast' })
  async send(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SendMessageDto,
  ) {
    const { message, recipients } = await this.chat.send(user, id, dto.body);
    this.gateway.publish(message, recipients);
    return message;
  }

  @Patch('conversations/:id/read')
  @ApiOperation({
    summary: 'Mark the other person\'s messages as read',
    description: 'The other person is told live (event `messages:read`), so they see "Seen" under their messages.',
  })
  @ApiOkResponse({ schema: { properties: { updated: { type: 'number' } } } })
  @ApiNotFoundResponse({ description: 'Not found, or not your conversation' })
  async read(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const { updated, seen } = await this.chat.markRead(user, id);
    if (seen) {
      this.gateway.publishRead(
        { conversationId: seen.conversationId, readerId: seen.readerId, readAt: seen.readAt },
        seen.otherUserId,
      );
    }
    return { updated };
  }
}
