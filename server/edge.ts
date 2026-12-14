/**
 * Supabase Edge Function entry for the always-on Telegram sender.
 * Called once a minute by pg_cron. Holds no exchange keys and never places orders.
 *
 * Bot token: the TELEGRAM_BOT_TOKEN secret if set, otherwise the bot_token column of the
 * locked state row. Never in code or in the repository.
 * State and chat id live in public.sama_trading_bot_state (RLS on, no policies: service role only).
 * The caller must present the row's cron_secret, so nobody else can trigger runs.
 */
import { handleCommand, publicView } from "../src/server/commands";
import { parseState, runOnce } from "../src/server/runner";

declare const Deno: {
	env: { get(name: string): string | undefined };
	serve(handler: (req: Request) => Promise<Response>): void;
};

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), {
		status,
		headers: {
			"content-type": "application/json",
			// The public feed is read by the page on GitHub Pages.
			"access-control-allow-origin": "*",
			"cache-control": "no-store",
		},
	});

Deno.serve(async (req) => {
	const url = Deno.env.get("SUPABASE_URL");
	const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
	if (!url || !key) return json({ error: "server not configured" }, 500);
	const table = `${url}/rest/v1/sama_trading_bot_state`;
	const headers = {
		apikey: key,
		authorization: `Bearer ${key}`,
		"content-type": "application/json",
	};

	// Market-data relay for phones that cannot reach Binance directly (some networks and VPNs).
	// Only these public, read-only endpoints, only for gold. No keys are involved.
	const u = new URL(req.url);
	const path = u.searchParams.get("binance");
	if (req.method === "GET" && path !== null) {
		const allowed = [
			"/fapi/v1/klines",
			"/fapi/v1/time",
			"/fapi/v1/ticker/price",
			"/fapi/v1/exchangeInfo",
		];
		if (!allowed.includes(path)) return json({ error: "path not allowed" }, 400);
		const q = new URLSearchParams(u.searchParams);
		q.delete("binance");
		const symbol = q.get("symbol");
		if (symbol !== null && symbol !== "XAUUSDT") return json({ error: "symbol not allowed" }, 400);
		const upstream = await fetch(`https://fapi.binance.com${path}${q.size ? `?${q}` : ""}`);
		let body = await upstream.text();
		if (path === "/fapi/v1/exchangeInfo" && upstream.ok) {
			// Only the gold contract: the full list is over 1 MB.
			const info = JSON.parse(body) as { symbols?: Array<{ symbol: string }> };
			body = JSON.stringify({
				symbols: (info.symbols ?? []).filter((s) => s.symbol === "XAUUSDT"),
			});
		}
		return new Response(body, {
			status: upstream.status,
			headers: {
				"content-type": "application/json",
				"access-control-allow-origin": "*",
				"cache-control": "no-store",
			},
		});
	}

	// Public, read-only feed for the page: signals and decisions only, never secrets.
	if (req.method === "GET" || req.method === "OPTIONS") {
		const pub = (await (
			await fetch(`${table}?id=eq.1&select=state,updated_at`, { headers })
		).json()) as Array<{
			state: unknown;
			updated_at: string;
		}>;
		const r = pub[0];
		if (!r) return json({ error: "state row missing" }, 500);
		return json(publicView(parseState(r.state), Date.now(), r.updated_at));
	}

	const rows = (await (
		await fetch(`${table}?id=eq.1&select=state,chat_id,cron_secret,bot_token,settings`, { headers })
	).json()) as Array<{
		state: unknown;
		chat_id: string;
		cron_secret: string;
		bot_token: string | null;
		settings: unknown;
	}>;
	const row = rows[0];
	if (!row) return json({ error: "state row missing" }, 500);
	const fromTelegram = req.headers.get("x-telegram-bot-api-secret-token") === row.cron_secret;
	if (!fromTelegram && req.headers.get("x-cron-secret") !== row.cron_secret)
		return json({ error: "unauthorized" }, 401);

	const token = Deno.env.get("TELEGRAM_BOT_TOKEN") || row.bot_token;
	if (!token) return json({ error: "bot token not set" }, 503);
	// Settings have their own column, written only here by commands.
	const state = {
		...parseState(row.state),
		settings: parseState({ settings: row.settings }).settings,
	};

	const send = async (text: string): Promise<boolean> => {
		try {
			const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					chat_id: row.chat_id,
					text,
					parse_mode: "HTML",
					disable_web_page_preview: true,
				}),
			});
			const body = (await res.json()) as { ok?: boolean };
			return body.ok === true;
		} catch {
			return false;
		}
	};

	// Telegram webhook: a command is answered the moment it is sent. Only the user's chat.
	if (fromTelegram) {
		const update = (await req.json().catch(() => ({}))) as {
			message?: { chat?: { id?: number }; text?: string };
		};
		const chat = String(update.message?.chat?.id ?? "");
		if (chat !== row.chat_id) return json({ ok: true });
		const out = await handleCommand(update.message?.text ?? "", {
			state,
			now: Date.now(),
			fetchFn: (u, init) => fetch(u, init),
		});
		await send(out.reply);
		if (out.settings !== state.settings) {
			await fetch(`${table}?id=eq.1`, {
				method: "PATCH",
				headers: { ...headers, prefer: "return=minimal" },
				body: JSON.stringify({ settings: out.settings }),
			});
		}
		return json({ ok: true });
	}

	const result = await runOnce(state, {
		fetchFn: (u, init) => fetch(u, init),
		now: () => Date.now(),
		send,
	});
	await fetch(`${table}?id=eq.1`, {
		method: "PATCH",
		headers: { ...headers, prefer: "return=minimal" },
		body: JSON.stringify({
			state: result.state,
			last_log: result.log,
			updated_at: new Date().toISOString(),
		}),
	});
	return json({ ok: true, log: result.log });
});
