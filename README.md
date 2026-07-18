# kettu-who-reacted

A [Kettu](https://github.com/C0C0B01/Kettu) plugin inspired by Vencord's [WhoReacted](https://vencord.dev/plugins/WhoReacted). Vencord's version improves the desktop hover tooltip over a reaction; since there's no hover on a touchscreen, this instead shows reactor names as a small line under each message's reaction row, all the time, with no tap required.

## How it works

- **Finding the reaction row** — `findByTypeNameAll` (matches by the *rendered element's* type name, not a module export key) is tried against several plausible candidate names (`Reactions`, `MessageReactions`, `ReactionsBar`, `ReactionsRow`) since the real one isn't verified for every Discord build. Whichever matches gets patched with `after("type", ...)`, and a small `ReactorNamesLine` component is appended to its rendered children for each reaction on the message.
- **Fetching names** — Discord doesn't include the full reactor list in a message payload, only counts, so names are fetched on demand and cached per message+emoji. The REST call's real export name isn't verified either, so `findByProps` tries a few candidates (`getReactions`, `fetchReactions`, `fetchReaction`).
- **Rendering** — `ReactorNamesLine` is its own small component using `useState`/`useEffect`, so it can re-render itself once the async name fetch resolves without needing to touch the outer message component's own state.

## Status: unverified on-device

Both the reaction-row component name and the reactor-fetch API name are best-effort guesses tried in sequence with fallbacks — none of this has been confirmed against a live Discord build yet.

To pin down the real names *without guessing*, run **`/wrsniff [filter]`** after viewing a message with reactions — it patches the raw JSX-runtime `jsx`/`jsxs` functions (the same primitive `onJsxCreate` is built on) to record every distinct component name actually rendered, no react-devtools connection needed. Try `/wrsniff react` or `/wrsniff pill` or `/wrsniff emoji` (or no filter for everything seen) to find the real reaction-row component name. This is the same technique that successfully nailed down the right target in [kettu-user-voice-show](https://github.com/ganondorofu/kettu-user-voice-show) after guessing several plausible names failed.

Run **`/wrdebug`** to see which of the guessed candidates matched (or didn't) and whether names were fetched successfully.

## Building

```bash
npm install
npm run build
```

Transpiles `index.ts` and wraps it into `index.js` as a single JS expression consumed by Kettu's single-plugin installer (see [kettu-anti-bracket-freeze](https://github.com/ganondorofu/kettu-anti-bracket-freeze) for the full explanation of this format). The build script also (re)computes `manifest.json`'s `hash` field.

## Installing in Kettu

1. Push this repo to GitHub so `manifest.json` and `index.js` are served at the root, e.g.
   `https://raw.githubusercontent.com/ganondorofu/kettu-who-reacted/master/`
2. In Kettu, go to Plugins → install/add a plugin, and paste that base URL **with a trailing slash**.
3. Enable **WhoReacted**.

## License

MIT
