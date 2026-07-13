# Evolution Arena promo video

Run the full capture and render pipeline from the repository root:

```bash
npm run video:promo
```

The script opens a visible Chrome window because WebGL runs at full speed there, captures the real game at 1280×720 with Playwright, and uses FFmpeg to add an original ambient sound bed and encode a web-ready H.264 MP4.

To re-render an existing raw capture without opening the game again, run `EVOLUTION_ARENA_SKIP_CAPTURE=1 npm run video:promo`.

Generated files:

- `evolution-arena-overview.mp4` — final captioned video
- `evolution-arena-overview-poster.png` — companion poster frame
- `.work/evolution-arena-source.webm` — temporary raw capture, ignored by Git
