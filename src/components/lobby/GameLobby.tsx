/** GameLobby - who is playing, on which map and with which rules. */

import { useEffect, useMemo, useRef, useState } from 'react';
import { copyText } from '@/utils/clipboard';
import { tr } from '@/i18n';
import { COLOR_CONFIG, PLAYER_COLORS } from '@/types';
import type { ChatMessage, PlayerColor } from '@/types';
import type { LobbySettings } from '@/game/state/slices/lobbySlice';
import { customBoardProblem } from '@/utils/boardSetup';
import { PlayerList, type LobbyPlayerInfo } from './PlayerList';
import { ColorPicker } from './ColorPicker';
import { MapEditor, starterBoard } from './MapEditor';
import styles from './GameLobby.module.css';

interface GameLobbyProps {
  roomCode: string;
  players: LobbyPlayerInfo[];
  settings: LobbySettings;
  currentPlayerId: string;
  isHost: boolean;
  messages: ChatMessage[];
  onSendMessage: (text: string) => void;
  onStart: () => void;
  onLeave: () => void;
  onSettingsChange: (change: Partial<LobbySettings>) => void;
  onColorChange: (color: PlayerColor) => void;
  onToggleReady: () => void;
  onKick: (playerId: string) => void;
}

const MAPS = [
  { id: 'duel', label: tr('Duel'), description: tr('14 tiles, 2 players') },
  { id: 'random', label: tr('Standard'), description: tr('19 tiles, 2–4 players') },
  { id: 'expansion', label: tr('Expansion'), description: tr('30 tiles, up to 6 players') },
  { id: 'custom', label: tr('Custom'), description: tr('Draw your own island') },
];
const PREVIEW: Record<string, number[]> = {
  duel: [2, 3, 4, 3, 2],
  random: [3, 4, 5, 4, 3],
  expansion: [3, 4, 5, 6, 5, 4, 3],
  custom: [2, 4, 3, 5, 2],
};
const PREVIEW_COLORS = ['#4a9a62', '#e9b949', '#8fc765', '#c9734c', '#8792a5'];

function MapPreview({ id }: { id: string }) {
  const rows = PREVIEW[id];
  return (
    <svg viewBox="-36 -34 72 68" aria-hidden="true">
      {rows.flatMap((count, r) =>
        Array.from({ length: count }, (_, i) => {
          const x = (i - (count - 1) / 2) * 11;
          const y = (r - (rows.length - 1) / 2) * 9.4;
          return (
            <polygon
              key={`${r}-${i}`}
              transform={`translate(${x} ${y})`}
              points="0,-6 5.2,-3 5.2,3 0,6 -5.2,3 -5.2,-3"
              fill={PREVIEW_COLORS[(r * 2 + i * 3) % 5]}
            />
          );
        })
      )}
    </svg>
  );
}

const RULES: { id: 'friendlyRobber' | 'randomTurnOrder' | 'hideBankCards'; label: string; hint: string }[] = [
  { id: 'friendlyRobber', label: tr('Friendly robber'), hint: tr('Leaves players with few points alone') },
  { id: 'randomTurnOrder', label: tr('Random turn order'), hint: tr('Shuffled when the game starts') },
  { id: 'hideBankCards', label: tr('Hidden bank'), hint: tr('Nobody sees what the bank has left') },
];

const SLIDERS = [
  { id: 'playerCount', label: tr('Max players'), min: 2, max: 6, step: 1, unit: '' },
  { id: 'victoryPoints', label: tr('Points to win'), min: 5, max: 15, step: 1, unit: '' },
  { id: 'turnTimer', label: tr('Turn timer'), min: 30, max: 300, step: 15, unit: ' s' },
  { id: 'discardLimit', label: tr('Safe hand size'), min: 5, max: 12, step: 1, unit: '' },
] as const;

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={styles.copy}
      onClick={() => {
        void copyText(text).then((ok) => {
          if (!ok) return;
          setCopied(true);
          setTimeout(() => setCopied(false), 1800);
        });
      }}
    >
      {copied ? tr('Copied') : label}
    </button>
  );
}

function Slider({ slider, value, disabled, onCommit }: {
  slider: (typeof SLIDERS)[number];
  value: number;
  disabled: boolean;
  onCommit: (value: number) => void;
}) {
  // Follow the finger locally and tell the room when it lets go
  const [draft, setDraft] = useState<number | null>(null);
  const shown = draft ?? value;
  const commit = () => {
    if (draft !== null && draft !== value) onCommit(draft);
    setDraft(null);
  };
  return (
    <label className={styles.slider}>
      <span>{slider.label}</span>
      <input
        type="range"
        min={slider.min}
        max={slider.max}
        step={slider.step}
        value={shown}
        disabled={disabled}
        onChange={(e) => setDraft(Number(e.target.value))}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
      <b>{shown}{slider.unit}</b>
    </label>
  );
}

export function GameLobby({
  roomCode,
  players,
  settings,
  currentPlayerId,
  isHost,
  messages,
  onSendMessage,
  onStart,
  onLeave,
  onSettingsChange,
  onColorChange,
  onToggleReady,
  onKick,
}: GameLobbyProps) {
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [messages.length]);

  const me = players.find((p) => p.id === currentPlayerId);
  const freeColors = useMemo(() => {
    const taken = new Set(players.filter((p) => p.id !== currentPlayerId).map((p) => p.color));
    return PLAYER_COLORS.filter((c) => !taken.has(c));
  }, [players, currentPlayerId]);

  const { mapType, playerCount } = settings;
  const mapProblem = mapType === 'custom' ? customBoardProblem(settings.customBoard, playerCount) : null;
  const waiting = players.filter((p) => !p.isReady || !p.color);
  const blocker =
    players.length < 2
      ? tr('You need at least one more player')
      : (mapProblem && tr(mapProblem)) ??
        (waiting.length ? tr(`Waiting for ${waiting.map((p) => p.name).join(', ')}`) : null);

  const chooseMap = (id: string) => {
    if (!isHost || id === mapType) return;
    const change: Partial<LobbySettings> = { mapType: id };
    if (id === 'duel') change.playerCount = 2;
    if (id === 'expansion') change.playerCount = 6;
    if (id === 'random') change.playerCount = Math.max(players.length, Math.min(4, playerCount));
    if (id === 'custom' && !settings.customBoard?.length) {
      change.customBoard = starterBoard(playerCount > 4);
    }
    onSettingsChange(change);
  };

  const changeSlider = (id: (typeof SLIDERS)[number]['id'], value: number) => {
    if (id !== 'playerCount') return onSettingsChange({ [id]: value });
    const count = Math.max(value, players.length);
    const change: Partial<LobbySettings> = { playerCount: count };
    if (count > 2 && mapType === 'duel') change.mapType = 'random';
    // Five and six players don't fit on the standard island
    if (count > 4 && ['duel', 'random'].includes(mapType)) change.mapType = 'expansion';
    onSettingsChange(change);
  };

  return (
    <div className={styles.lobby}>
      <header className={styles.header}>
        <button type="button" className={styles.leave} onClick={onLeave}>{tr('Leave')}</button>
        <div className={styles.code}>
          <span>{tr('Room')}</span>
          <strong>{roomCode}</strong>
        </div>
        <div className={styles.copies}>
          <CopyButton text={roomCode} label={tr('Copy code')} />
          <CopyButton text={`${window.location.origin}/join/${roomCode}`} label={tr('Copy link')} />
        </div>
      </header>

      <main className={styles.grid}>
        <section className={styles.panel}>
          <h2>{tr('Players')} <small>{tr(`${players.length} of ${playerCount}`)}</small></h2>
          <PlayerList
            players={players}
            currentPlayerId={currentPlayerId}
            maxPlayers={Math.max(playerCount, players.length)}
            isHost={isHost}
            onKick={isHost ? onKick : undefined}
          />
          <h3>{tr('Your colour')}</h3>
          <ColorPicker selectedColor={me?.color ?? null} availableColors={freeColors} onChange={onColorChange} />
        </section>

        <section className={`${styles.panel} ${styles.setup}`}>
          <h2>{tr('Island')} {!isHost && <small>{tr('The host decides')}</small>}</h2>
          <div className={styles.maps}>
            {MAPS.map((map) => {
              const tooSmall = (map.id === 'random' && players.length > 4) || (map.id === 'duel' && players.length > 2);
              return (
                <button
                  key={map.id}
                  type="button"
                  data-active={mapType === map.id}
                  aria-pressed={mapType === map.id}
                  disabled={!isHost || tooSmall}
                  onClick={() => chooseMap(map.id)}
                >
                  <MapPreview id={map.id} />
                  <b>{map.label}</b>
                  <span>{map.description}</span>
                </button>
              );
            })}
          </div>
          {mapType === 'custom' && (
            <MapEditor
              tiles={settings.customBoard ?? []}
              maxPlayers={playerCount}
              editable={isHost}
              onChange={(customBoard) => onSettingsChange({ customBoard })}
            />
          )}

          <h2>{tr('Rules')}</h2>
          <div className={styles.sliders}>
            {SLIDERS.map((s) => (
              <Slider
                key={s.id}
                slider={s}
                value={settings[s.id]}
                disabled={!isHost || (s.id === 'turnTimer' && settings.turnTimer === 0)}
                onCommit={(v) => changeSlider(s.id, v)}
              />
            ))}
          </div>
          <div className={styles.rules}>
            <label>
              <input
                type="checkbox"
                checked={settings.blind}
                disabled={!isHost}
                onChange={(e) => onSettingsChange({ blind: e.target.checked })}
              />
              <span>
                <b>{tr('Blind island')}</b>
                {mapType === 'custom'
                  ? tr('Your tiles are shuffled and stay hidden until everybody has placed')
                  : tr('Tiles and numbers stay hidden until everybody has placed')}
              </span>
            </label>
            {RULES.map((rule) => (
              <label key={rule.id}>
                <input
                  type="checkbox"
                  checked={settings[rule.id]}
                  disabled={!isHost}
                  onChange={(e) => onSettingsChange({ [rule.id]: e.target.checked })}
                />
                <span><b>{rule.label}</b>{rule.hint}</span>
              </label>
            ))}
            <label>
              <input
                type="checkbox"
                checked={settings.turnTimer === 0}
                disabled={!isHost}
                onChange={(e) => onSettingsChange({ turnTimer: e.target.checked ? 0 : 90 })}
              />
              <span><b>{tr('No turn timer')}</b>{tr('Take all the time you want')}</span>
            </label>
          </div>
        </section>

        <section className={`${styles.panel} ${styles.chat}`}>
          <h2>{tr('Chat')}</h2>
          <div className={styles.messages}>
            {messages.length === 0 && <p className={styles.empty}>{tr('Say hello to the others')}</p>}
            {messages.map((m) => (
              <p key={m.id}>
                <b style={{ color: COLOR_CONFIG[m.playerColor]?.hex }}>{m.playerName}</b> {m.message}
              </p>
            ))}
            <div ref={end} />
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onSendMessage(text);
              setText('');
            }}
          >
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={300}
              placeholder={tr('Write a message')}
              aria-label={tr('Chat message')}
            />
            <button type="submit" disabled={!text.trim()}>{tr('Send')}</button>
          </form>
        </section>
      </main>

      <footer className={styles.footer}>
        <p>{me && !me.color ? tr('Pick a colour to get ready') : blocker ?? tr('Everybody is ready')}</p>
        <button
          type="button"
          className={styles.ready}
          data-ready={!!me?.isReady}
          onClick={onToggleReady}
          disabled={!me?.color}
        >
          {me?.isReady ? tr('Ready ✓') : tr('I’m ready')}
        </button>
        {isHost && (
          <button type="button" className={styles.start} onClick={onStart} disabled={blocker !== null}>
            {tr('Start game')}
          </button>
        )}
      </footer>
    </div>
  );
}

export default GameLobby;
