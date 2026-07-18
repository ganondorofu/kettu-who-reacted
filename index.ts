// Kettu / Bunny "vendetta-compat" plugin body.
// This file's contents get wrapped by build.mjs into:
//   (function(vendetta){ <transpiled body> return { onLoad, onUnload }; })(vendetta)
// which is exactly what Kettu's legacy single-plugin installer expects at
// `<repoUrl>/index.js` (see src/core/vendetta/plugins.ts: evalPlugin).
//
// Port of Vencord's WhoReacted, adapted for mobile: since there's no hover
// state on a touchscreen (the thing WhoReacted improves on desktop), this
// instead shows reactor names as a small text line under each message's
// reaction row at all times, without needing to tap anything.
declare const vendetta: any;

const PLUGIN_VERSION = "1.0.0";

const logger = vendetta.logger;
const React = vendetta.metro.common.React;
const ReactNative = vendetta.metro.common.ReactNative;
const { findInReactTree } = vendetta.utils;

const debugLog: string[] = [];
function debug(msg: string) {
    debugLog.push(msg);
    if (debugLog.length > 80) debugLog.shift();
    logger?.log(`[WhoReacted] ${msg}`);
}

let unregisterDebugCommand: (() => void) | null = null;
let unregisterSniffCommand: (() => void) | null = null;

// A from-scratch, no-guessing way to find real component names: patch the
// raw JSX-runtime `jsx`/`jsxs` functions (the same low-level primitive
// `window.bunny.api.react.jsx.onJsxCreate` is built on) to record every
// distinct component name actually rendered, then query the results with
// `/wrsniff <filter>`. This is what actually nailed down the right target in
// this project's sibling plugin (kettu-user-voice-show) after guessing
// several plausible names failed — so it's used here from the start instead
// of guessing first and debugging later.
const seenComponentNames = new Set<string>();
let unpatchSniffer: (() => void) | null = null;

function patchComponentSniffer() {
    const jsxRuntime = vendetta.metro.findByProps("jsx", "jsxs");
    if (!jsxRuntime) {
        debug("jsx runtime (findByProps('jsx','jsxs')) NOT found — /wrsniff unavailable");
        return;
    }
    const record = (args: any[]) => {
        const Component = args[0];
        const name = typeof Component === "function" ? Component.name
            : typeof Component === "string" ? `<${Component}>`
                : undefined;
        if (name) seenComponentNames.add(name);
    };
    const unpatchJsx = typeof jsxRuntime.jsx === "function" ? vendetta.patcher.after("jsx", jsxRuntime, record) : null;
    const unpatchJsxs = typeof jsxRuntime.jsxs === "function" ? vendetta.patcher.after("jsxs", jsxRuntime, record) : null;
    if (!unpatchJsx && !unpatchJsxs) return;
    debug("component sniffer active — view a message with reactions, then run /wrsniff <filter>");
    unpatchSniffer = () => { unpatchJsx?.(); unpatchJsxs?.(); };
}

function registerDebugCommand() {
    const messageUtil = vendetta.metro.findByProps("sendBotMessage");
    if (!messageUtil?.sendBotMessage || typeof vendetta.commands?.registerCommand !== "function") return;

    unregisterDebugCommand = vendetta.commands.registerCommand({
        name: "wrdebug",
        description: "Show WhoReacted's debug log",
        execute(_args: any[], ctx: any) {
            const body = debugLog.length ? debugLog.join("\n") : "(no debug entries yet)";
            messageUtil.sendBotMessage(ctx.channel.id, `WhoReacted v${PLUGIN_VERSION}\n${body}`);
        },
    });

    unregisterSniffCommand = vendetta.commands.registerCommand({
        name: "wrsniff",
        description: "List rendered React component names matching a filter (case-insensitive substring)",
        options: [{ name: "filter", type: 3 /* STRING */, description: "e.g. react, emoji, pill", required: false }],
        execute(args: any[], ctx: any) {
            const filter = (args[0]?.value ?? "").toString().toLowerCase();
            const names = [...seenComponentNames].filter(n => !filter || n.toLowerCase().includes(filter)).sort();
            const body = names.length
                ? `${names.length} match(es) out of ${seenComponentNames.size} seen:\n${names.join(", ")}`
                : `No matches out of ${seenComponentNames.size} component names seen so far. View a message with reactions first, then retry.`;
            messageUtil.sendBotMessage(ctx.channel.id, `WhoReacted v${PLUGIN_VERSION} — /wrsniff ${filter || "(all)"}\n${body}`);
        },
    });
}

// --- Fetching reactor names ------------------------------------------------
//
// Discord doesn't include the full reactor list in a message payload, only
// counts — the actual usernames have to be fetched on demand. There's no
// verified-working reference for the exact REST call's export name on this
// build, so this tries several plausible candidates via findByProps and logs
// which (if any) worked, following the same "try several, log everything"
// approach that successfully found other components in this project's
// sibling plugin (kettu-user-voice-show).
let reactionModule: any = null;
let reactionFnName: string | null = null;

function resolveReactionModule() {
    const candidates = ["getReactions", "fetchReactions", "fetchReaction"];
    for (const name of candidates) {
        const mod = vendetta.metro.findByProps(name);
        if (mod && typeof mod[name] === "function") {
            reactionModule = mod;
            reactionFnName = name;
            debug(`reaction fetch fn found: findByProps("${name}").${name}`);
            return;
        }
        debug(`findByProps("${name}") -> ${mod ? "module found but not a function" : "null"}`);
    }
    debug("no reaction fetch function found — names will stay unavailable");
}

const reactorCache = new Map<string, string[] | "pending" | "failed">();

function emojiParam(emoji: any): string {
    return emoji?.id ? `${emoji.name}:${emoji.id}` : emoji?.name ?? "";
}

async function fetchReactorNames(channelId: string, messageId: string, emoji: any): Promise<string[] | null> {
    const key = `${messageId}:${emojiParam(emoji)}`;
    const cached = reactorCache.get(key);
    if (cached === "pending" || cached === "failed") return null;
    if (cached) return cached;

    if (!reactionModule || !reactionFnName) return null;

    reactorCache.set(key, "pending");
    try {
        const users = await reactionModule[reactionFnName](channelId, messageId, emojiParam(emoji));
        const names: string[] = (Array.isArray(users) ? users : users?.users ?? [])
            .map((u: any) => u?.globalName ?? u?.global_name ?? u?.username)
            .filter(Boolean);
        reactorCache.set(key, names);
        debug(`fetched ${names.length} reactor name(s) for ${key}`);
        return names;
    } catch (e) {
        reactorCache.set(key, "failed");
        debug(`fetch failed for ${key}: ${e}`);
        return null;
    }
}

function formatNames(names: string[]): string {
    if (names.length === 0) return "";
    if (names.length <= 3) return `${names.join(", ")} reacted`;
    return `${names.slice(0, 3).join(", ")} and ${names.length - 3} other${names.length - 3 === 1 ? "" : "s"} reacted`;
}

// --- UI ---------------------------------------------------------------
//
// A small component using its own state so it can re-render once the async
// fetch resolves, without needing to touch/rewrap the outer message
// component's own state.
function ReactorNamesLine({ channelId, messageId, emoji }: { channelId: string; messageId: string; emoji: any; }) {
    const [names, setNames] = React.useState<string[] | null>(() => {
        const cached = reactorCache.get(`${messageId}:${emojiParam(emoji)}`);
        return Array.isArray(cached) ? cached : null;
    });

    React.useEffect(() => {
        let cancelled = false;
        if (!names) {
            fetchReactorNames(channelId, messageId, emoji).then(result => {
                if (!cancelled && result) setNames(result);
            });
        }
        return () => { cancelled = true; };
    }, [messageId, emojiParam(emoji)]);

    if (!names || names.length === 0) return null;

    return React.createElement(
        ReactNative.Text,
        { style: { fontSize: 12, color: "#949BA4", marginTop: 2, marginLeft: 4 } },
        formatNames(names),
    );
}

// --- Patching the message reaction row ---------------------------------
//
// The tap-to-view reaction list opens via Kettu/Bunny's shared
// `LazyActionSheet` with key "MessageReactions" (confirmed real by another
// published plugin, Stealmoji — aliernfrog/vd-plugins — which patches that
// exact sheet). That's the *tap* interaction though; this plugin wants an
// always-visible line, so it instead needs the row of reaction pills
// rendered directly under each message. That component's real name on this
// build is unverified, so several plausible candidates are tried via
// `findByTypeNameAll` (the search that has actually worked for finding
// per-message-row components in this project's sibling plugin, unlike
// findByProps/findByName which repeatedly came back empty for similarly
// nested components).
const REACTIONS_ROW_CANDIDATES = ["Reactions", "MessageReactions", "ReactionsBar", "ReactionsRow"];

const unpatchers: Array<() => void> = [];

function injectReactorLines(ret: any, message: any) {
    if (!message?.reactions?.length) return;
    if (!Array.isArray(ret?.props?.children)) return;

    for (const reaction of message.reactions) {
        ret.props.children.push(React.createElement(ReactorNamesLine, {
            key: `who-reacted-${emojiParam(reaction.emoji)}`,
            channelId: message.channel_id,
            messageId: message.id,
            emoji: reaction.emoji,
        }));
    }
}

function patchReactionsRow() {
    let found = 0;
    for (const name of REACTIONS_ROW_CANDIDATES) {
        const components: any[] = vendetta.metro.findByTypeNameAll?.(name) ?? [];
        const unique = [...new Set<any>(components)];
        debug(`findByTypeNameAll("${name}") -> ${unique.length} match(es)`);

        for (const component of unique) {
            found++;
            unpatchers.push(vendetta.patcher.after("type", component, (args: any[], ret: any) => {
                const message = args[0]?.message;
                if (!message) return;
                try {
                    injectReactorLines(ret, message);
                } catch (e) {
                    debug(`inject threw: ${e}`);
                }
            }));
        }
    }
    if (found === 0) debug("no reaction-row component found from any candidate — nothing will be shown");
}

function onLoad() {
    try {
        resolveReactionModule();
    } catch (e) {
        debug(`resolveReactionModule threw: ${e}`);
    }

    try {
        patchReactionsRow();
    } catch (e) {
        logger?.error("[WhoReacted] failed to patch reactions row:", e);
        debug(`patchReactionsRow threw: ${e}`);
    }

    try {
        patchComponentSniffer();
    } catch (e) {
        logger?.error("[WhoReacted] failed to patch component sniffer:", e);
        debug(`sniffer patch threw: ${e}`);
    }

    try {
        registerDebugCommand();
    } catch (e) {
        logger?.error("[WhoReacted] failed to register /wrdebug:", e);
    }
}

function onUnload() {
    unpatchers.splice(0).forEach(u => u());
    reactorCache.clear();
    unpatchSniffer?.();
    unpatchSniffer = null;
    seenComponentNames.clear();
    unregisterDebugCommand?.();
    unregisterDebugCommand = null;
    unregisterSniffCommand?.();
    unregisterSniffCommand = null;
    debugLog.length = 0;
}
