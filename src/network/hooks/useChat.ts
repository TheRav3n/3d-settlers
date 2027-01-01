/**
 * useChat - chat messages for the current room.
 *
 * Messages are only added when the room echoes them back, so everybody sees
 * them in the same order.
 */

import { useCallback, useMemo } from 'react';
import { useSelector } from 'react-redux';
import type { ChatMessage, PlayerColor } from '@/types';
import { selectChat } from '@/game/state/slices/logSlice';
import { partyClient } from '../partyClient';

export interface ChatMessageDisplay {
  id: string;
  playerId: string;
  playerName: string;
  playerColor: PlayerColor;
  message: string;
  timestamp: number;
  isLocal: boolean;
}

export interface UseChatReturn {
  messages: ChatMessage[];
  recentMessages: ChatMessage[];
  sendMessage: (text: string) => void;
  isAvailable: boolean;
}

export function useChat(): UseChatReturn {
  const messages = useSelector(selectChat);
  const recentMessages = useMemo(() => messages.slice(-50), [messages]);

  const sendMessage = useCallback((text: string) => {
    if (text.trim() && partyClient.isConnected) {
      partyClient.send({ type: 'CHAT_MESSAGE', text: text.trim() } as never);
    }
  }, []);

  return { messages, recentMessages, sendMessage, isAvailable: partyClient.isConnected };
}

export default useChat;
