# Evolution Arena

A procedural WebGL survival game about adaptation, tradeoffs, and natural selection.

## Run locally

```bash
npm install
npm run dev
```

Open the local URL printed by Vite. For a production build:

```bash
npm run build
npm run preview
```

## Controls

- `W` `A` `S` `D` — move
- `Shift` — sprint
- `Space` — leap or glide
- `E` — bite nearby predators
- `Esc` — pause

Touch controls appear automatically on mobile and tablet devices.

## Game loop

Gather luminous food, manage energy and warmth, evade predators, and use caves or forests as shelter. Once the organism has both survived long enough and stored enough reproductive energy, return to the glowing nest and choose a mutation for the next generation.

Rotating side instincts (roam, leap, brave the river, endure the night, and more) appear beneath the main objective. Completing one grants a bonus — extra reproduction energy, restored vitals, or a shorter maturation timer — so pursuing them is the fastest route to the next evolution.

Every mutation changes the creature model and its survival mechanics. Adaptations stack across generations, while costs such as extra energy use, reduced mobility, or weaker recovery prevent a single strategy from dominating every habitat.

## Tech stack

- [Three.js](https://threejs.org/) for real-time WebGL rendering
- [Vite](https://vitejs.dev/) for the dev server and production build
- No backend — the entire game runs client-side

## Promo assets

The [`promo/`](promo/) directory contains a capture-and-render pipeline that records the live game and encodes a web-ready overview video. See [`promo/README.md`](promo/README.md) for details.

## License

Released under the [MIT License](LICENSE). Copyright © 2026 TensorSpace AI.
