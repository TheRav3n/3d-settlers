/** LobbyPage - connects the lobby to the store and the room. */

import { useCallback, useEffect } from 'react';
import { GameLobby } from '@/components/lobby';
import { useChat } from '@/network/hooks/useChat';
import { usePartyConnection } from '@/network/hooks';
import { partyClient } from '@/network/partyClient';
import { useAppDispatch, useAppSelector, useGameNavigation, useLobbySounds, useRoomCode } from '@/hooks';
import {
  selectIsHost,
  selectLobbyPlayers,
  selectLobbySettings,
  selectLocalPlayerId,
  setPlayerColor,
  setReady,
  updateLobbySettings,
} from '@/game/state';

export function LobbyPage() {
  const dispatch = useAppDispatch();
  const { goToLanding } = useGameNavigation();
  const { leaveRoom, startGame } = usePartyConnection();
  const roomCode = useRoomCode();
  const players = useAppSelector(selectLobbyPlayers);
  const playerId = useAppSelector(selectLocalPlayerId) ?? '';
  const isHost = useAppSelector(selectIsHost);
  const settings = useAppSelector(selectLobbySettings);
  const { messages, sendMessage } = useChat();
  useLobbySounds();

  // Fetch the 3D board while people get ready
  useEffect(() => {
    import('@/components/board3d/Board3D').catch(() => {});
  }, []);

  const leave = useCallback(() => {
    leaveRoom();
    goToLanding();
  }, [leaveRoom, goToLanding]);

  return (
    <GameLobby
      roomCode={roomCode ?? ''}
      players={players}
      settings={settings}
      currentPlayerId={playerId}
      isHost={isHost}
      messages={messages}
      onSendMessage={sendMessage}
      onStart={startGame}
      onLeave={leave}
      onSettingsChange={(change) => dispatch(updateLobbySettings(change))}
      onColorChange={(color) => dispatch(setPlayerColor({ playerId, color }))}
      onToggleReady={() =>
        dispatch(setReady({ playerId, isReady: !players.find((p) => p.id === playerId)?.isReady }))
      }
      onKick={(id) => partyClient.send({ type: 'KICK_PLAYER', playerId: id } as never)}
    />
  );
}

export default LobbyPage;
