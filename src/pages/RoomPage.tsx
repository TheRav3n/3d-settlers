/**
 * RoomPage - everything behind a room code: joining, the lobby and the game.
 *
 * Joining a code nobody uses creates the room, so there is only one way in.
 */

import { useCallback, useEffect, useRef } from 'react';
import { tr } from '@/i18n';
import { useParams } from 'react-router-dom';
import { useAppSelector, useGameNavigation } from '@/hooks';
import { usePartyConnection } from '@/network/hooks';
import { partyClient } from '@/network/partyClient';
import { getPlayerName } from '@/network/session';
import { selectGameStarted, selectLobbyPlayers } from '@/game/state';
import { GamePage } from './GamePage';
import { LobbyPage } from './LobbyPage';
import styles from './RoomPage.module.css';

const VALID_ROOM_CODE = /^[A-Z]{1,6}$/;

const pick = (list: string[]) => list[Math.floor(Math.random() * list.length)];
const randomName = () =>
  pick([tr('Swift'), tr('Brave'), tr('Clever'), tr('Mighty'), tr('Noble'), tr('Bold'), tr('Wise'), tr('Happy'), tr('Lucky'), tr('Calm')]) +
  pick([tr('Settler'), tr('Builder'), tr('Trader'), tr('Explorer'), tr('Pioneer'), tr('Farmer'), tr('Sailor'), tr('Ranger')]);

export function RoomPage() {
  const code = (useParams<{ code: string }>().code ?? '').toUpperCase();
  const valid = VALID_ROOM_CODE.test(code);
  const { goToLanding } = useGameNavigation();
  const { joinRoom, isConnected, isConnecting, error } = usePartyConnection();
  const gameStarted = useAppSelector(selectGameStarted);
  const players = useAppSelector(selectLobbyPlayers);
  const joined = useRef<string | null>(null);

  const join = useCallback(() => {
    // The reason for a failure ends up in `error`
    joinRoom(code, getPlayerName() || randomName()).catch(() => {});
  }, [code, joinRoom]);

  useEffect(() => {
    if (!valid || joined.current === code) return;
    joined.current = code;
    // The create and join pages have already connected
    if (partyClient.isConnected && partyClient.roomCode === code) return;
    join();
  }, [code, valid, join]);

  if (!valid) {
    return (
      <div className={styles.errorContainer}>
        <h1>404</h1>
        <p>{tr('Room codes are 1–6 letters, without numbers.')}</p>
        <button onClick={goToLanding} className={styles.homeButton}>{tr('Back to start')}</button>
      </div>
    );
  }
  if (error && !isConnected && !isConnecting) {
    return (
      <div className={styles.errorContainer}>
        <h2>{tr(`Couldn’t stay in ${code}`)}</h2>
        <p>{tr(error)}</p>
        <button onClick={join} className={styles.homeButton}>{tr('Try again')}</button>
        <button onClick={goToLanding} className={styles.homeButton}>{tr('Back to start')}</button>
      </div>
    );
  }
  if (gameStarted) return <GamePage />;
  if (players.length > 0) return <LobbyPage />;
  return (
    <div className={styles.loadingContainer}>
      <div className={styles.spinner} />
      <p>{tr(`Joining ${code}…`)}</p>
    </div>
  );
}

export default RoomPage;
