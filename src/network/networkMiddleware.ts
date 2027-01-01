/**
 * Sends lobby choices to the room as they are made. The room answers with the
 * full lobby state, so everybody ends up with the same picture.
 *
 * Game actions don't go through here - see useGameActions.
 */

import type { Middleware } from '@reduxjs/toolkit';
import { partyClient } from './partyClient';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toRoomMessage(action: any) {
  const { type, payload } = action;
  switch (type) {
    case 'lobby/setPlayerColor':
      return { type: 'SELECT_COLOR', color: payload.color };
    case 'lobby/setReady':
      return { type: payload.isReady ? 'MARK_READY' : 'UNMARK_READY' };
    case 'lobby/setSettings': {
      const { playerCount, ...settings } = payload;
      return {
        type: 'UPDATE_SETTINGS',
        settings: playerCount === undefined ? settings : { ...settings, maxPlayers: playerCount },
      };
    }
    default:
      return null;
  }
}

export const networkMiddleware: Middleware = () => (next) => (action) => {
  const result = next(action);
  const message = partyClient.isConnected ? toRoomMessage(action) : null;
  if (message) partyClient.send(message as never);
  return result;
};

export default networkMiddleware;
