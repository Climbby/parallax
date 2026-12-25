# PARALLAX launch kit (drafts)

Play: https://parallax.guessitgame.me

## Before posting

- [ ] **English players still see Portuguese.** Level names, subtitles, in-level hints and several menu strings are hardcoded in Portuguese, starting on level 1. Fix this before any English post.
- [ ] Update the `og:image` width, height (1200×630) and alt text in `index.html`, deploy, then re-scrape the link (platforms cache the old card).
- [ ] Check "240 FPS" on a 240 Hz screen. The game draws once per display refresh; this number is on the card but has not been measured.
- [ ] Size: about 60 KB gzipped for the game's own HTML, CSS and JS (measured 25 Dec 2026). Web fonts and the report widget are extra. Re-measure after big changes.

---

## 1. Show HN

**Title**

```
Show HN: Parallax – a puzzle game where you move by zooming toward your cursor
```

**URL:** `https://parallax.guessitgame.me`

**First comment**

```
There are no movement keys. You zoom in toward the cursor to be pulled that way, and zoom out to be pushed away. Left click or scroll up pulls, right click or scroll down pushes. On touch, one finger pulls and two push.

The part I like is that zoom is also your size. Your dot is a fixed size on screen, so zooming in makes you smaller in the world and you can fit through narrow gaps, or go inside a wall to find a lock hidden in it. A fast zoom gives you enough speed to break crystal. Some levels have eyes that see you only while they are on your screen, so zooming in also hides you.

Technically: the camera is the player, held in ordinary JS doubles. The cursor's world point stays pinned to the same pixel during a zoom (position is linear in 1/zoom), and motion is replayed in substeps so a fast zoom can't tunnel through a thin wall. TypeScript and canvas, zero runtime npm dependencies, about 60 KB gzipped before web fonts and a small feedback widget. It draws once per display refresh, so it follows a 240 Hz screen.

30 levels in 6 chapters (pars are set with a margin over a solver), a level editor, and a community hub on Cloudflare Workers + D1. You have to beat your own level before the game lets you publish it.

I'd like to know where you got stuck, and whether the controls made sense in the first minute.
```

---

## 2. Reddit

Post one sub at a time, a few days apart, and check each sub's self-promotion rules first.

### r/WebGames

**Title**

```
PARALLAX: a free browser puzzle where zooming is the only way to move
```

**Post**

```
https://parallax.guessitgame.me

Zoom toward your cursor to move there, zoom out to back away. Zooming in also makes you smaller, so you can slip through gaps or go inside walls.

30 levels, no install, no account. There's also a level editor and community levels. Mouse and touch both work.

I made it, so tell me which level made you quit.
```

### r/puzzlevideogames

**Title**

```
I made a puzzle game where your zoom level is also your size
```

**Post**

```
In PARALLAX you don't walk. You zoom toward the cursor to move, and the closer you zoom the smaller you are.

That one rule gives the puzzles: gaps you only fit through up close, crystal that only breaks at speed, eyes that can't see you while they're off screen, and keys inside locks inside walls.

30 handmade levels in 6 chapters, free in the browser: https://parallax.guessitgame.me

I'm most interested in which idea you'd want to see pushed further.
```

### r/gamedev

**Title**

```
Using zoom as the only movement: what it took to make collision behave
```

**Post**

```
My browser puzzle PARALLAX has no movement keys. The camera is the player: zooming toward a point pulls you to it. The player has a fixed radius on screen, so its world radius is 14 / zoom.

Things that mattered:

1. Pivot locking. To keep the point under the cursor on the same pixel for the whole smoothed zoom, position has to be interpolated linearly in 1/zoom, not in time.

2. Log-space smoothing. Zoom eases exponentially toward a target in log space, so quick taps stack instead of being swallowed.

3. Substeps. A single zoom can cross a whole wall, and your radius changes while it happens. Each frame's motion is replayed in steps shorter than half the player radius, with a cap on the log-zoom change per step.

4. Getting stuck in gaps. If you're too big to fit but still shrinking, you wait at the mouth and slide in once small enough. If you're growing, you stop at the last size that fits.

5. Speed with a soft release. Velocity rises instantly and decays slowly, so hitting crystal just after the peak still breaks it.

TypeScript + canvas, no runtime npm dependencies. Playable: https://parallax.guessitgame.me

Happy to go into any of these.
```

---

## 3. itch.io

**Title:** `PARALLAX`

**Tagline:** `Move by zooming toward your cursor.`

**Description**

```
There are no movement keys.

Zoom toward the cursor to be pulled there. Zoom away to be pushed back. The closer you zoom, the smaller you are.

Squeeze through gaps, break crystal with speed, hide from eyes by putting them off screen, and dive inside walls to find the key.

• 30 levels across 6 chapters
• Level editor
• Community levels: beat yours, then publish it
• Mouse and touch
```

**Controls**

| Action | Mouse / keyboard | Touch |
|---|---|---|
| Pull (zoom in) | Left click or hold, scroll up | 1 finger |
| Push (zoom out) | Right click or hold, scroll down | 2 fingers |
| Restart | R | On-screen button |
| Map | Tab (Esc also works, but leaves fullscreen) | On-screen button |
| Next level | Space / Enter | On-screen button |
| Sound | M | On-screen button |

**Tags:** `puzzle`, `zoom`, `minimalist`, `physics`, `level-editor`, `singleplayer`, `mouse-only`, `touch-friendly`, `short`, `html5`

**Settings**

- Kind of project: HTML
- Upload: a zip of the *contents* of `dist/` after `npm run build`, "This file will be played in the browser"
- Embed: in page, viewport **1280 × 720**
- Fullscreen button: **on**
- Mobile friendly: **on**, orientation landscape
- Scrollbars: off
- Price: free

**Known issue, fix before uploading:** "Share link" builds the URL from the page it runs on (`src/editor/codec.ts`), so on itch.io it points at itch's embed host, not parallax.guessitgame.me.

**Test on the draft page before publishing:** community hub loading and publishing, and the report button (its server may refuse the itch.io origin).

---

## 4. X / TikTok / YouTube Shorts (15 s)

Record with sound on. Vertical 9:16 for TikTok and Shorts, 16:9 or 1:1 for X. Keep the cursor visible, since it explains the game.

| Time | Shot | Level | What happens | On-screen text (EN) | On-screen text (PT) |
|---|---|---|---|---|---|
| 0–4 s | Shrink-gap | 1-2 Fenda | Cursor on the slit, zoom in past 2.4×, slide through | `No movement keys.` | `Não há teclas para andar.` |
| 4–8 s | Crystal shatter | 1-3 Estilhaço | Cursor far ahead, one hard burst, the crystal explodes | `Zoom fast. Break things.` | `Zoom rápido. Parte tudo.` |
| 8–15 s | 40× lock dive | 3-5 Abismo, third lock | One continuous dive past 40× into the wall, hit the switch, pull out to show the door open | `The key is inside the wall.` | `A chave está dentro da parede.` |

End on the open door for one second with `parallax.guessitgame.me`.

### Captions

**X (EN)**

```
I made a puzzle game with no movement keys. You move by zooming toward your cursor.

Free in the browser: https://parallax.guessitgame.me
```

**X (PT)**

```
Fiz um jogo de puzzles sem teclas para andar. Mexes-te a fazer zoom na direção do cursor.

Grátis no browser: https://parallax.guessitgame.me
```

**TikTok / Shorts (EN)**

```
Title: The key is inside the wall
Caption: Zoom in to get smaller. Zoom fast to break things. Free in your browser. #puzzlegame #indiegame #webgame #gamedev
```

**TikTok / Shorts (PT)**

```
Title: A chave está dentro da parede
Caption: Aproxima para encolher. Acelera para partir. Grátis no browser. #puzzle #jogoindie #gamedev #portugal
```
