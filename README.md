# 3D Settlers

The board game you know, now online and in 3D. Make a room, send the link to your friends and play in the browser: 2–6 players, no accounts and nothing to install.

| 3D | 2D |
|:--:|:--:|
| ![The island in 3D](docs/3d.jpg) | ![The same island from above](docs/2d.jpg) |
| **The lobby** | **Trading** |
| ![Choosing island and rules](docs/lobby.jpg) | ![Trading with the other players](docs/trade.jpg) |

## What it has

- **The full base game**: trading with players, the bank and ports, development cards, the robber, longest road and largest army.
- **Four islands**: *Duel* for 2 players, *Standard* for 2–4, *Expansion* for up to 6, and *Custom*, where the host draws the island.
- **Your own rules**: points to win (5–15), turn timer, hand limit, friendly robber, hidden bank, random turn order, and a *blind island* where nobody sees the land until everybody has placed.
- **3D and 2D**: turn the board as you like, or look at it straight from above.
- **Trades the way you talk**: make an offer, ask for cards without saying what you give, send a counter-offer, and choose who you trade with.
- **Undo** for your last move, keyboard shortcuts you can change, sounds and game statistics.
- **Phone, tablet and computer**, and you can come back to a game after closing the page.
- **Seven languages**: Dansk, Deutsch, English, Español, Français, Norsk and Svenska. Every player picks their own.

## Host it yourself

The page and the game rooms are one program, so there is one thing to run. Pick one of these.

### Docker

```bash
git clone https://github.com/TheRav3n/3d-settlers.git
cd 3d-settlers
docker compose up -d --build
```

Open `http://localhost:8080`, or the address of the computer from other devices on your network.

- Another port: `PORT=9000 docker compose up -d --build`
- Another standard language: `DEFAULT_LANGUAGE=da docker compose up -d --build` (`da`, `de`, `en`, `es`, `fr`, `no` or `sv`). It is used when a player's browser doesn't ask for one of the other languages.
- Update: `git pull`, then the same command again. Ongoing games are kept in the volume `games`.

To play over the internet, put it behind a reverse proxy with HTTPS (Caddy, Traefik, nginx, Nginx Proxy Manager or a Cloudflare Tunnel). The proxy has to let WebSockets through. In Caddy this is all it takes:

```
settlers.example.com {
    reverse_proxy localhost:8080
}
```

### Cloudflare

One Worker serves both the page and the rooms.

```bash
npm install
npx wrangler login
npm run deploy
```

Wrangler prints the address when it is done. To deploy on every push instead, connect the repository under **Workers & Pages** with the build command `npm run build` and the deploy command `npx wrangler deploy`. The Worker's name is set in [`wrangler.jsonc`](wrangler.jsonc).

### Your own computer, without Docker

Needs [Node.js](https://nodejs.org) 22 or newer.

```bash
npm install
npm start
```

Open `http://localhost:8080`. Others on your network use your computer's address instead of `localhost`.

## Development

```bash
npm install
npm run dev         # the page, on http://localhost:5173
npm run party:dev   # the rooms, in a second terminal
npm run test:run    # the tests
```

| Folder | What is in it |
|--------|---------------|
| `src/components` | The screens; the board itself is in `board3d` |
| `src/game` | Rules and state |
| `src/network` | The connection, and `hostManager.ts`, which runs the game |
| `src/languages` | One file of texts per language |
| `party` | The rooms: a Cloudflare Durable Object that passes messages between the players |

The browser of the player who made the room runs the rules and sends the result to the others. If that player leaves, another one takes over.

### Add a language

1. Copy a file in [`src/languages`](src/languages), for example to `it.ts`, and translate the right-hand side. `{}` and `{w}` stand for names, numbers and cards, and have to stay in the same order.
2. Add the language at the top of [`src/i18n.ts`](src/i18n.ts).
3. Run `npm run test:run`. It tells you if a text is missing.

## Credits

Built on [OpenCatan](https://github.com/coleschaffer/OpenCatan) by Cole Schaffer. The pictures and sounds are made by the scripts in [`scripts`](scripts), except the robber's laugh: [Witch Cackle](https://opengameart.org/content/witch-cackle) (CC0).

The code is free to use under the [MIT license](LICENSE).

*CATAN is a trademark of CATAN GmbH. This is a fan-made project that is not affiliated with or endorsed by CATAN GmbH.*
