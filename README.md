# Farshore

Mobile colony sim. You found the colony, you build the chains, you win your independence — or you stay loyal and raise a palace.

Play it: [rivendale.github.io/farshore](https://rivendale.github.io/farshore/)

Touch-first, portrait. Land on Haven Isle, raise a hut, farm, and lumber camp, mill planks, build a dock. Name a fortune — the island staffs it — and send your ship to run it to Europe. Map Kaneska, Iron Cape, and Cinder Cay, then walk their interiors out of the fog. Pay the King, or don’t.

## Play

- Four nations (England, France, Spain, United Provinces)
- Tile placement, extract → refine chains, house upgrades
- Colonists with jobs: laborer, farmer, lumberjack, miner, artisan, soldier, statesman, petty criminal. School and on-the-job training.
- One to three caravels: load by hand, or set a looping route (Haven cane → distillery → Europe)
- Expeditions: send a colonist, or land a ship's crew, to march inland or walk the shore. Fogged ground cannot be built on until someone has walked it. A leader's trade matters: lumberjacks find the way sooner, farmers forage, miners prospect, statesmen give no offense.
- The Seven Hearths: what an older island people left behind. Leave each one standing for prestige, trust and morale, or sell its relics for gold and lose your neighbors' goodwill.
- The supply ship: calls every few weeks with the cargo you asked for, news of what Europe is short of (it sells for about a third more), and an order you can fill for gold and Crown favor.
- Accords with your neighbors: Safe Passage, a Barter Accord, and a Hunting Grounds Pledge. They hold while trust does.
- Morale with its reasons listed, charter policies, and a charter rank that improves the supply ship and barter
- Native gifts, trade, settlement, teachers, hidden veins, and raids if you chop too close
- A rival flag (Spain’s San Isidro, or Fort Orange if you fly Spain) that can take Iron Cape, dump ore in Europe, and row a company onto your beach. Sail there and raid their cape.
- Townhouse fork: Merchant Manor (Tory gold) or Patriot Hall (bells). The split is a real choice.
- Hosts land on the beach. A stockade cuts the host. Soldiers in a barracks walk onto the sand. Send companies, then stand and fight.
- Founding fathers, militia, punitive raid or revolution
- Two endings: free republic, or a Governor’s Palace charter
- Local save; idle catch-up while you’re away

### Keys

`1` to `4` switch views, `E` opens expeditions, `Esc` closes a sheet, `P` pauses. On the island, arrows or `WASD` pan, `+` and `-` zoom, `Home` recenters. On the map, left and right walk the ports.

## Stack

React 19, TanStack Start, Zustand, Tailwind v4. Game state lives in `src/game/`; the island / chart / hold / crown views are in `src/components/game/`.

```bash
npm install
npm run dev
```

`npm run build` and `npm run typecheck` are the gates. `npm run build:pages` emits a static GitHub Pages build.

## License

The source code is under the [MIT License](LICENSE).

The MIT License does **not** cover these images:
- the art under `public/game/` (buildings, icons, props, tiles, islands, scenes);
- `public/og.jpg`, `public/x-banner.jpg`, `public/favicon.svg` and `public/__grok/icon-180.png`;
- `attachments/image.png`, a screenshot of the game.

They were generated for this project or captured from it; none is third-party. Ask before reusing them.

Not distributed here: the Fraunces and Source Sans 3 fonts load from Google Fonts under their own license (SIL Open Font License). npm dependencies keep their own licenses.
